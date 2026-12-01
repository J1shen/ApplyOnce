import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import type Anthropic from '@anthropic-ai/sdk';
import { docxToText, draftMaterials, intake, toBase64, type Material } from '../src/materials';
import { materialBlocks } from '../src/llm/blocks';
import { describeMerge, extractProfile, mergeImported } from '../src/profile/importCv';
import { emptyEducation, emptyProfile, emptyRecommender } from '../src/profile/schema';
import { sampleProfile } from './sample-profile';

const here = path.dirname(fileURLToPath(import.meta.url));
let n = 0;
const id = () => `m${++n}`;
const file = (name: string, bytes: Uint8Array, type = '') => ({ name, type, bytes });

const docx = (body: string) =>
  zipSync({
    '[Content_Types].xml': strToU8('<Types/>'),
    'word/document.xml': strToU8(`<w:document><w:body>${body}</w:body></w:document>`),
  });

describe('上传文件识别', () => {
  it('压缩包:解开子文件夹,跳过 __MACOSX 和 .DS_Store', () => {
    const zip = readFileSync(path.join(here, '..', 'fixtures', 'sample-applicant-pack.zip'));
    const { materials, skipped } = intake([file('pack.zip', new Uint8Array(zip))], id);
    expect(materials.map((m) => [m.name, m.kind])).toEqual([
      ['sample-applicant.pdf', 'pdf'],
      ['transcript.pdf', 'pdf'],
      ['recommendation letter - Prof Zhou.pdf', 'pdf'],
      ['TOEFL score.png', 'image'],
      ['notes.md', 'text'],
    ]);
    expect(materials[3].mime).toBe('image/png');
    expect(materials[4].data).toContain('Lin Yutong');
    expect(skipped).toEqual([]);
  });

  it('Word 转成文字:段落换行,表格用制表符', () => {
    const bytes = docx(
      '<w:p><w:r><w:t>Lin Yutong</w:t></w:r></w:p><w:p><w:r><w:t xml:space="preserve">GPA 3.78 &amp; rank </w:t></w:r><w:r><w:t>12/180</w:t></w:r></w:p>' +
        '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>TOEFL</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>105</w:t></w:r></w:p></w:tc></w:tr></w:tbl>',
    );
    expect(docxToText(bytes)).toBe('Lin Yutong\nGPA 3.78 & rank 12/180\nTOEFL\n\t105');
    const { materials } = intake([file('cv.docx', bytes)], id);
    expect(materials[0]).toMatchObject({ name: 'cv.docx', kind: 'text' });
  });

  it('不支持的格式说明原因', () => {
    const { materials, skipped } = intake(
      [file('IMG_0001.HEIC', new Uint8Array([1])), file('old.doc', new Uint8Array([1])), file('slides.key', new Uint8Array([1])), file('empty.txt', new Uint8Array())],
      id,
    );
    expect(materials).toEqual([]);
    expect(skipped.map((s) => s.name)).toEqual(['IMG_0001.HEIC', 'old.doc', 'slides.key', 'empty.txt']);
    expect(skipped[0].reason).toMatch(/JPG 或 PNG/);
  });

  it('图片超过接口上限不收', () => {
    const { skipped } = intake([file('scan.jpg', new Uint8Array(5 * 1024 * 1024 + 1))], id);
    expect(skipped[0].reason).toMatch(/图片超过/);
  });

  it('base64 编码和 Node 一致', () => {
    const bytes = new Uint8Array(70000).map((_, i) => i % 251);
    expect(toBase64(bytes)).toBe(Buffer.from(bytes).toString('base64'));
  });
});

const mat = (over: Partial<Material>): Material => ({ id: 'x', name: 'x.pdf', kind: 'pdf', data: 'JVBE', size: 4, addedAt: 0, ...over });

describe('资料发给 AI 的方式', () => {
  it('图片前面带文件名,PDF 和文字是文档', () => {
    const blocks = materialBlocks([mat({ name: 'TOEFL.png', kind: 'image', mime: 'image/png' }), mat({ name: 'cv.pdf' }), mat({ name: 'n.md', kind: 'text', data: 'hi' })]);
    expect(blocks.map((b) => b.type)).toEqual(['text', 'image', 'document', 'document']);
    expect(blocks[0]).toMatchObject({ text: 'File: TOEFL.png' });
  });

  it('写问答时不带证件和考试成绩,成绩单和简历带上;手动勾选优先', () => {
    const files = [
      mat({ id: 'a', docType: 'identity' }),
      mat({ id: 'b', docType: 'test_report' }),
      mat({ id: 'c', docType: 'transcript' }),
      mat({ id: 'r', docType: 'recommendation' }),
      mat({ id: 'd', docType: 'resume', forDrafts: false }),
      mat({ id: 'e' }),
    ];
    expect(draftMaterials({ files, notes: '' }).map((f) => f.id)).toEqual(['c', 'e']);
  });
});

describe('提取结果合并进档案', () => {
  it('成绩单给已有的本科补上 GPA 和排名,不重复加一条', () => {
    const current = structuredClone(sampleProfile);
    current.education[0].gpa = '';
    current.education[0].rank = '';
    const imported = emptyProfile();
    imported.education = [{ ...emptyEducation(), institution: 'Zhejiang University', degree: 'B.Eng. in Computer Science', gpa: '3.9', rank: '5/120' }];
    const merged = mergeImported(current, imported);
    expect(merged.education).toHaveLength(current.education.length);
    expect(merged.education[0]).toMatchObject({ gpa: '3.9', rank: '5/120', degree: 'Bachelor of Engineering' });
  });

  it('同一所学校的硕士是新的一条;推荐人按邮箱去重', () => {
    const current = structuredClone(sampleProfile);
    const imported = emptyProfile();
    imported.education = [{ ...emptyEducation(), institution: 'Zhejiang University', degree: 'Master of Science' }];
    imported.recommenders = [{ ...current.recommenders[0], title: '' }, { ...emptyRecommender(), firstName: 'Hao', lastName: 'Chen', email: 'chen.hao@example.com' }];
    const merged = mergeImported(current, imported);
    expect(merged.education).toHaveLength(current.education.length + 1);
    expect(merged.recommenders).toHaveLength(current.recommenders.length + 1);
    expect(describeMerge(current, merged).added).toEqual({ education: 1, recommenders: 1 });
  });
});

describe('提取请求', () => {
  const p = emptyProfile();
  const core = {
    personal: { ...p.personal, firstName: 'Yutong' },
    address: p.address,
    education: [],
    tests: [{ test: 'toefl', total: '105', reading: '28', listening: '27', speaking: '24', writing: '26', verbal: '', quant: '', date: '2024-09-21', registrationNumber: '' }],
    experience: [],
    documents: [{ title: 'TOEFL score.png', type: 'test_report' }, { title: 'transcript.pdf', type: 'transcript' }],
    notes: ['成绩单上没有写累计 GPA'],
  };
  const people = { recommenders: [{ ...emptyRecommender(), firstName: 'Ming', lastName: 'Zhou' }], nextOfKin: { ...p.nextOfKin, relationship: 'Father' } };
  const files = [mat({ id: 't', name: 'TOEFL score.png', kind: 'image', mime: 'image/png' }), mat({ id: 'r', name: 'transcript.pdf' })];

  /** 假客户端:replies 依次是每次请求的结果,Error 表示这次请求报错 */
  function client(replies: (object | Error)[]) {
    const calls: { messages: { content: { type: string; text?: string }[] }[] }[] = [];
    const c = {
      beta: {
        messages: {
          parse: async (params: (typeof calls)[number]) => {
            calls.push(params);
            const r = replies.shift()!;
            if (r instanceof Error) throw r;
            return { stop_reason: 'end_turn', parsed_output: r };
          },
        },
      },
    } as unknown as Anthropic;
    return { c, calls };
  }
  const api = (c: Anthropic) => ({ kind: 'api', client: c, model: 'claude-opus-5-5', effort: 'medium' }) as const;

  it('资料只发一次,档案、推荐人、紧急联系人一起要;按文件名记下文件类型', async () => {
    const { c, calls } = client([{ ...core, ...people }]);
    const res = await extractProfile(api(c), files);
    expect(calls).toHaveLength(1);
    expect(calls[0].messages[0].content.at(-1)!.text).toMatch(/referees/);
    expect(res.profile.personal.firstName).toBe('Yutong');
    expect(res.profile.tests.toefl.total).toBe('105');
    expect(res.profile.tests.ielts.total).toBe('');
    expect(res.profile.recommenders[0].lastName).toBe('Zhou');
    expect(res.profile.nextOfKin.relationship).toBe('Father');
    expect(res.docTypes).toEqual({ t: 'test_report', r: 'transcript' });
    expect(res.notes).toEqual(['成绩单上没有写累计 GPA']);
  });

  it('接口嫌格式太大时,退回分两次依次请求', async () => {
    const { c, calls } = client([new Error('400 compiled grammar is too large'), core, people]);
    const res = await extractProfile(api(c), files);
    expect(calls).toHaveLength(3);
    expect(res.profile.recommenders[0].lastName).toBe('Zhou');
  });

  it('别的错误(比如网关忙)直接报出来,不再多发请求', async () => {
    const { c, calls } = client([new Error("429 your session's Claude account is momentarily busy")]);
    await expect(extractProfile(api(c), files)).rejects.toThrow(/busy/);
    expect(calls).toHaveLength(1);
  });
});

describe('空白模板', () => {
  it('插件生成的 zip 和 templates/ 里的一致,上传时识别成两份文字资料', async () => {
    const { templateZip, TEMPLATE_FILES } = await import('../src/template');
    const bytes = templateZip();
    const onDisk = readFileSync(path.join(here, '..', 'templates', 'ApplyOnce-template', 'profile.md'), 'utf8');
    expect(TEMPLATE_FILES['ApplyOnce-template/profile.md']).toBe(onDisk);
    const { materials, skipped } = intake([file('ApplyOnce-template.zip', bytes)], id);
    expect(skipped).toEqual([]);
    expect(materials.map((m) => [m.name, m.kind])).toEqual([
      ['profile.md', 'text'],
      ['essay-notes.md', 'text'],
    ]);
    // 模板里不能有看起来像真实信息的示例值(会被当成申请人的信息)
    expect(onDisk).not.toMatch(/@example\.com|\+86 1\d\d/);
  });
});
