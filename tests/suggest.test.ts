import { describe, expect, it } from 'vitest';
import type Anthropic from '@anthropic-ai/sdk';
import {
  buildContent,
  checkLength,
  lengthLimit,
  reviseAnswer,
  revisionMessages,
  suggestAnswer,
  suggestable,
  type SuggestInput,
} from '../src/llm/suggest';
import { appendNote, materialKind, normalizeMaterials } from '../src/materials';
import type { FieldDescriptor, MappingResult } from '../src/types';
import { sampleProfile } from './sample-profile';

const field = (over: Partial<FieldDescriptor> = {}): FieldDescriptor => ({
  id: 'f1',
  kind: 'textarea',
  name: 'sop',
  domId: 'sop',
  autocomplete: '',
  label: 'Describe your research interests',
  section: 'Statement',
  placeholder: '',
  required: true,
  options: [],
  maxLength: null,
  currentValue: '',
  sensitive: false,
  hint: '',
  help: '',
  inDialog: false,
  ...over,
});

const result = (status: MappingResult['status']): MappingResult => ({
  fieldId: 'f1',
  status,
  source: null,
  decision: null,
  value: '',
  displayValue: '',
  confidence: 'high',
  reason: '',
});

describe('长度限制', () => {
  it.each([
    ['Why NUS? (max 300 words)', '', null, { maxWords: 300, maxChars: null }],
    ['Personal statement', 'Please write 250-500 words.', null, { maxWords: 500, maxChars: null }],
    ['Career goals', 'Limit: 1,500 characters including spaces', null, { maxWords: null, maxChars: 1500 }],
    ['Career goals (2000 characters)', '', 4000, { maxWords: null, maxChars: 2000 }],
    ['Describe your research interests', '', 4000, { maxWords: null, maxChars: 4000 }],
    ['Anything else?', '', null, { maxWords: null, maxChars: null }],
  ])('%s %s', (label, help, maxLength, expected) => {
    expect(lengthLimit({ label, help, placeholder: '', maxLength })).toEqual(expected);
  });

  it('超出时给出中英文说明', () => {
    expect(checkLength('one two three', { maxWords: 2, maxChars: null })?.zh).toBe('3 个词,超过上限 2');
    expect(checkLength('abcdef', { maxWords: null, maxChars: 5 })?.en).toContain('the limit is 5 characters');
    expect(checkLength('ok', { maxWords: 2, maxChars: 5 })).toBeNull();
  });
});

describe('哪些字段可以让 AI 起草', () => {
  it('没填上的问答题可以;已填的、证件号、签名、勾选框不行', () => {
    expect(suggestable(field(), result('needs_user'))).toBe(true);
    expect(suggestable(field({ kind: 'text', label: 'Name of Sponsor' }), result('skip'))).toBe(true);
    expect(suggestable(field(), result('fill'))).toBe(false);
    expect(suggestable(field({ sensitive: true, label: 'Passport Number' }), result('sensitive'))).toBe(false);
    expect(suggestable(field({ kind: 'text', label: 'Electronic signature' }), result('needs_user'))).toBe(false);
    expect(suggestable(field({ kind: 'checkbox', label: 'I agree' }), result('needs_user'))).toBe(false);
  });
});

describe('资料', () => {
  it('按类型和扩展名识别', () => {
    expect(materialKind({ name: 'cv.pdf', type: 'application/pdf' })).toBe('pdf');
    expect(materialKind({ name: 'notes.md', type: '' })).toBe('text');
    expect(materialKind({ name: 'sop.txt', type: 'text/plain' })).toBe('text');
    expect(materialKind({ name: 'sop.docx', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' })).toBe('text');
    expect(materialKind({ name: 'scan.JPG', type: '' })).toBe('image');
    expect(materialKind({ name: 'slides.key', type: '' })).toBeNull();
  });

  it('存储里的旧数据或坏数据不报错', () => {
    expect(normalizeMaterials(undefined)).toEqual({ files: [], notes: '' });
    expect(normalizeMaterials({ files: [{ name: 'x' }], notes: 3 })).toEqual({ files: [], notes: '' });
  });
});

const input = (over: Partial<SuggestInput> = {}): SuggestInput => ({
  field: field({ label: 'Why NUS? (max 20 words)', kind: 'textarea' }),
  profile: sampleProfile,
  materials: {
    files: [
      { id: 'a', name: 'cv.pdf', kind: 'pdf', data: 'JVBERi0=', size: 5, addedAt: 0 },
      { id: 'b', name: 'projects.md', kind: 'text', data: '# Projects\nBuilt a campus map app.', size: 30, addedAt: 0 },
    ],
    notes: '想做可靠的机器学习系统',
  },
  page: { title: 'Graduate Application', host: 'gradapp.nus.edu.sg' },
  ...over,
});

describe('请求内容', () => {
  const content = buildContent(input());

  it('PDF 和文本资料各自作为文档发送,标题是文件名', () => {
    expect(content[0]).toMatchObject({ type: 'document', title: 'cv.pdf', source: { type: 'base64', media_type: 'application/pdf' } });
    expect(content[1]).toMatchObject({ type: 'document', title: 'projects.md', source: { type: 'text', media_type: 'text/plain' } });
  });

  it('档案和补充说明在问题前面,打上缓存标记;问题和长度限制在最后', () => {
    const bg = content[2] as { text: string; cache_control?: unknown };
    expect(bg.cache_control).toEqual({ type: 'ephemeral' });
    expect(bg.text).toContain('Zhejiang University');
    expect(bg.text).toContain('想做可靠的机器学习系统');
    const q = (content[3] as { text: string }).text;
    expect(q).toContain('Question: Why NUS? (max 20 words)');
    expect(q).toContain('Length limit: at most 20 words');
  });
});

/** 假的 API 客户端:按顺序返回给定的结果,并记下每次请求 */
function fakeClient(outputs: { answer: string; basis: string; missing: string[] }[]) {
  const calls: { messages: unknown[] }[] = [];
  const client = {
    beta: {
      messages: {
        parse: async (params: { messages: unknown[] }) => {
          calls.push(params);
          return { stop_reason: 'end_turn', parsed_output: outputs[calls.length - 1] };
        },
      },
    },
  } as unknown as Anthropic;
  return { client, calls };
}

describe('起草', () => {
  const long = 'word '.repeat(30).trim();
  const short = 'I want to build reliable ML systems at NUS. [add: specific lab]';

  it('超出字数时让模型按同样的事实缩写一次', async () => {
    const { client, calls } = fakeClient([
      { answer: long, basis: '用了简历', missing: [] },
      { answer: short, basis: '用了简历', missing: ['想加入的实验室'] },
    ]);
    const s = await suggestAnswer({ kind: 'api', client, model: 'claude-opus-5-5', effort: 'medium' }, input());
    expect(calls).toHaveLength(2);
    expect(JSON.stringify(calls[1].messages.at(-1))).toContain('30 words; the limit is 20 words');
    expect(s.answer).toBe(short);
    expect(s.overLimit).toBeUndefined();
  });

  it('缩写后还超出就标出来,交给用户改', async () => {
    const { client } = fakeClient([
      { answer: long, basis: '', missing: [] },
      { answer: long, basis: '', missing: [] },
    ]);
    const s = await suggestAnswer({ kind: 'api', client, model: 'claude-opus-5-5', effort: 'medium' }, input());
    expect(s.overLimit).toBe('30 个词,超过上限 20');
  });

  it('改写:每轮的草稿(含手动修改)和要求交替发送,最新要求在最后', () => {
    const msgs = revisionMessages(input(), [
      { draft: 'v1 edited by hand', instruction: '项目是 MSc Data Science' },
      { draft: 'v2', instruction: 'Make it more concise' },
    ]);
    expect(msgs.map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant', 'user']);
    expect(msgs[1].content).toBe(JSON.stringify({ answer: 'v1 edited by hand' }));
    expect(msgs[2].content).toContain('<request>\n项目是 MSc Data Science\n</request>');
    expect(msgs[4].content).toContain('Make it more concise');
    expect(msgs[4].content).toContain('keep their wording');
  });

  it('改写记录太长时只带最近几轮', () => {
    const turns = Array.from({ length: 10 }, (_, i) => ({ draft: `v${i}`, instruction: `ask ${i}` }));
    const msgs = revisionMessages(input(), turns);
    expect(msgs).toHaveLength(1 + 6 * 2);
    expect(msgs[1].content).toBe(JSON.stringify({ answer: 'v4' }));
  });

  it('改写结果同样守长度限制', async () => {
    const { client, calls } = fakeClient([
      { answer: long, basis: '', missing: [] },
      { answer: short, basis: '', missing: [] },
    ]);
    const s = await reviseAnswer({ kind: 'api', client, model: 'claude-opus-5-5', effort: 'medium' }, input(), [{ draft: 'v1', instruction: '多写一点科研' }]);
    expect(calls).toHaveLength(2);
    expect(s.answer).toBe(short);
  });

  it('补充说明追加一行', () => {
    expect(appendNote('', '项目是 MSc Data Science')).toBe('- 项目是 MSc Data Science');
    expect(appendNote('想做机器学习系统\n', '看中\n课程')).toBe('想做机器学习系统\n- 看中 课程');
  });

  it('单行输入框里不留换行', async () => {
    const { client } = fakeClient([{ answer: 'Line one\nline two', basis: '', missing: [] }]);
    const s = await suggestAnswer({ kind: 'api', client, model: 'claude-opus-5-5', effort: 'medium' }, input({ field: field({ kind: 'text', label: 'Career goal' }) }));
    expect(s.answer).toBe('Line one line two');
  });
});
