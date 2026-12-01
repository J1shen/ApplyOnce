import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { askStructured, manualPrompt, parseReply, type ManualBridge, type ManualRequest } from '../src/llm/structured';
import { SuggestionSchema, suggestAnswer } from '../src/llm/suggest';
import { extractProfile } from '../src/profile/importCv';
import { makeLlmMapper } from '../src/mapping/llm';
import { emptyProfile } from '../src/profile/schema';
import type { FieldDescriptor } from '../src/types';
import type { Material } from '../src/materials';
import { sampleProfile } from './sample-profile';

/** 假的复制粘贴:记下请求,依次贴回给定的回复(先过一遍 validate,和真实对话框一样) */
function fakeBridge(replies: string[]) {
  const requests: ManualRequest[] = [];
  const rejected: string[] = [];
  const bridge: ManualBridge = async (req) => {
    requests.push(req);
    for (;;) {
      const reply = replies.shift();
      if (reply === undefined) throw new Error('没有更多回复');
      const err = req.validate(reply);
      if (!err) return reply;
      rejected.push(err);
    }
  };
  return { bridge, requests, rejected };
}

describe('解析贴回来的回复', () => {
  it('接受 ```json 代码块和前后的说明文字', () => {
    const r = parseReply('Sure! Here it is:\n```json\n{"answer":"Hi","basis":"b","missing":[]}\n```\nLet me know.', SuggestionSchema);
    expect(r).toEqual({ ok: true, value: { answer: 'Hi', basis: 'b', missing: [] } });
  });

  it('漏掉的键补成空值,包括列表里的对象', () => {
    const schema = z.object({ a: z.string(), list: z.array(z.object({ x: z.string(), y: z.string() })), nested: z.object({ k: z.string() }) });
    const r = parseReply('{"list":[{"x":"1"}]}', schema);
    expect(r).toEqual({ ok: true, value: { a: '', list: [{ x: '1', y: '' }], nested: { k: '' } } });
  });

  it('不合格时说明原因', () => {
    expect(parseReply('', SuggestionSchema)).toMatchObject({ ok: false });
    expect(parseReply('I could not do that.', SuggestionSchema)).toMatchObject({ ok: false, error: expect.stringMatching(/JSON/) });
    expect(parseReply('{"answer": "cut off', SuggestionSchema)).toMatchObject({ ok: false });
    expect(parseReply('{"answer": 3, "basis": "", "missing": []}', SuggestionSchema)).toMatchObject({ ok: false, error: expect.stringContaining('answer') });
  });
});

describe('把请求变成一段提示', () => {
  const schema = z.object({ answer: z.string() });

  it('文字资料直接放进提示,PDF 和图片列成附件', () => {
    const { prompt, attachments } = manualPrompt({
      system: 'SYSTEM RULES',
      schema,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'document', title: 'notes.md', source: { type: 'text', media_type: 'text/plain', data: 'I like data systems.' } },
            { type: 'document', title: 'cv.pdf', source: { type: 'base64', media_type: 'application/pdf', data: 'JVBE' } },
            { type: 'text', text: 'File: TOEFL.png' },
            { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBO' } },
            { type: 'text', text: 'Draft an answer.' },
          ],
        },
      ],
    });
    expect(prompt.startsWith('SYSTEM RULES')).toBe(true);
    expect(prompt).toContain('=== File: notes.md ===\nI like data systems.');
    expect(prompt).toContain('[Attached file: cv.pdf]');
    expect(prompt).toContain('[Attached image: TOEFL.png]');
    expect(prompt).not.toContain('File: TOEFL.png\n');
    expect(prompt).toContain('I have attached these files to this chat: cv.pdf, TOEFL.png');
    expect(prompt).toMatch(/JSON Schema[\s\S]*"answer"/);
    expect(prompt).not.toContain('$schema');
    expect(attachments.map((a) => [a.name, a.kind, a.mime])).toEqual([
      ['cv.pdf', 'pdf', 'application/pdf'],
      ['TOEFL.png', 'image', 'image/png'],
    ]);
  });

  it('改写时带上之前的回复和后续要求', () => {
    const { prompt } = manualPrompt({
      system: 'S',
      schema,
      messages: [
        { role: 'user', content: 'Draft it.' },
        { role: 'assistant', content: '{"answer":"v1"}' },
        { role: 'user', content: 'Shorter please.' },
      ],
    });
    expect(prompt).toContain('--- Your previous reply ---\n{"answer":"v1"}');
    expect(prompt).toContain('--- My follow-up ---\nShorter please.');
  });
});

const field = (over: Partial<FieldDescriptor> = {}): FieldDescriptor => ({
  id: 'f1',
  kind: 'textarea',
  name: 'q',
  domId: 'q',
  autocomplete: '',
  label: 'Why this programme? (max 10 words)',
  section: '',
  placeholder: '',
  required: false,
  options: [],
  maxLength: null,
  currentValue: '',
  sensitive: false,
  hint: '',
  help: '',
  inDialog: false,
  ...over,
});

describe('复制粘贴方式走完整流程', () => {
  it('回复不合格时留在对话框里,改对后才返回', async () => {
    const { bridge, requests, rejected } = fakeBridge(['not json', '{"answer":"ok","basis":"","missing":[]}']);
    const out = await askStructured({ kind: 'manual', bridge }, { title: 'T', system: 'S', messages: [{ role: 'user', content: 'Q' }], schema: SuggestionSchema });
    expect(out.answer).toBe('ok');
    expect(requests).toHaveLength(1);
    expect(rejected).toHaveLength(1);
  });

  it('写问答:超出字数不自动再来一轮,标出来', async () => {
    const long = 'word '.repeat(15).trim();
    const { bridge, requests } = fakeBridge([JSON.stringify({ answer: long, basis: '', missing: [] })]);
    const s = await suggestAnswer({ kind: 'manual', bridge }, { field: field(), profile: sampleProfile, materials: { files: [], notes: '' }, page: { title: 'App', host: 'x.edu' } });
    expect(requests).toHaveLength(1);
    expect(requests[0].title).toContain('Why this programme?');
    expect(s.overLimit).toBeTruthy();
  });

  it('提取档案:推荐人和紧急联系人一起要,只来回一次', async () => {
    const p = emptyProfile();
    const reply = JSON.stringify({
      personal: { firstName: 'Yutong', lastName: 'Lin' },
      education: [],
      tests: [{ test: 'toefl', total: '105' }],
      experience: [],
      documents: [{ title: 'cv.pdf', type: 'resume' }],
      notes: [],
      recommenders: [{ firstName: 'Ming', lastName: 'Zhou', email: 'zhou.ming@example.edu' }],
      nextOfKin: { ...p.nextOfKin, relationship: 'Father' },
    });
    const { bridge, requests } = fakeBridge([reply]);
    const file: Material = { id: 'c', name: 'cv.pdf', kind: 'pdf', data: 'JVBE', size: 4, addedAt: 0 };
    const res = await extractProfile({ kind: 'manual', bridge }, [file]);
    expect(requests).toHaveLength(1);
    expect(requests[0].prompt).toMatch(/referees/);
    expect(requests[0].attachments.map((a) => a.name)).toEqual(['cv.pdf']);
    expect(res.profile.personal.firstName).toBe('Yutong');
    expect(res.profile.tests.toefl.total).toBe('105');
    expect(res.profile.tests.toefl.reading).toBe('');
    expect(res.profile.recommenders[0].email).toBe('zhou.ming@example.edu');
    expect(res.profile.nextOfKin.relationship).toBe('Father');
    expect(res.docTypes).toEqual({ c: 'resume' });
  });

  it('识别字段:不分批,所有字段一次问完', async () => {
    const fields = Array.from({ length: 60 }, (_, i) => field({ id: `f${i}`, kind: 'text', label: `Q${i}` }));
    const { bridge, requests } = fakeBridge([
      JSON.stringify({ mappings: fields.map((f) => ({ fieldId: f.id, action: 'skip', profilePath: null, format: null, optionValue: null, confidence: 'low', reason: '' })) }),
    ]);
    const out = await makeLlmMapper({ kind: 'manual', bridge })(fields, sampleProfile);
    expect(requests).toHaveLength(1);
    expect(out).toHaveLength(60);
  });
});
