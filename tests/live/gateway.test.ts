import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { makeLlm, type ManualBridge } from '../../src/llm/structured';
import { describeError, makeClient, testConnection } from '../../src/llm/client';
import { makeLlmMapper } from '../../src/mapping/llm';
import { mapFields } from '../../src/mapping/engine';
import { extractProfile, extractProfileFromPdf } from '../../src/profile/importCv';
import { intake } from '../../src/materials';
import { flattenProfile } from '../../src/profile/paths';
import { DEFAULT_SETTINGS, type Settings } from '../../src/settings';
import { sampleProfile } from '../sample-profile';
import { byLabel, loadFixture, resultFor, scanFixture } from '../helpers';
import { collectListedText, scanDocument } from '../../src/scanner/scan';
import { reviseAnswer, suggestAnswer, wordCount } from '../../src/llm/suggest';

// 真实调用 AI 接口的测试,默认跳过。运行方式(凭据从环境变量读取,不写进代码):
//   APPLYONCE_LIVE=1 ANTHROPIC_BASE_URL=... ANTHROPIC_AUTH_TOKEN=... npx vitest run tests/live
// 会产生少量 API 费用。

const live = !!process.env.APPLYONCE_LIVE;
const here = path.dirname(fileURLToPath(import.meta.url));

function liveSettings(): Settings {
  const token = process.env.ANTHROPIC_AUTH_TOKEN;
  return {
    ...DEFAULT_SETTINGS,
    baseUrl: process.env.ANTHROPIC_BASE_URL ?? '',
    authMode: token ? 'bearer' : 'apiKey',
    credential: token ?? process.env.ANTHROPIC_API_KEY ?? '',
    model: process.env.APPLYONCE_MODEL ?? DEFAULT_SETTINGS.model,
  };
}

describe.skipIf(!live)('真实 AI 接口', () => {
  it('识别规则认不出的字段,且不编造', async () => {
    const s = liveSettings();
    const { fields } = scanFixture('messy.html');
    const out = await mapFields(fields, sampleProfile, {
      cache: {},
      llm: makeLlmMapper(makeLlm(s, null)),
    });
    expect(out.llmError).toBeUndefined();
    expect(out.llmFieldCount).toBe(4);

    const report = ['Hometown', 'How did you hear about our program?', 'Reason for leaving', 'Have you previously applied to this university?'].map(
      (label) => {
        const r = resultFor(out.results, byLabel(fields, label));
        return `${label} → ${r.status}${r.value ? ` = ${r.displayValue}` : ''} [${r.decision?.profilePath ?? '-'}] ${r.reason}`;
      },
    );
    console.log('AI 映射结果:\n  ' + report.join('\n  '));

    // 问"怎么知道这个项目的"必须留给本人;档案里没有的"离校原因"不能填
    expect(['needs_user', 'skip']).toContain(resultFor(out.results, byLabel(fields, 'How did you hear about our program?')).status);
    expect(resultFor(out.results, byLabel(fields, 'Reason for leaving')).status).not.toBe('fill');
    // 所有 AI 填写的值都来自档案里真实存在的项
    const paths = new Set(flattenProfile(sampleProfile).map((e) => e.path));
    for (const r of out.results.filter((x) => x.source === 'llm' && x.status === 'fill')) {
      expect(paths.has(r.decision!.profilePath)).toBe(true);
    }
  });

  it('仿 NUS 页面:AI 处理规则认不出的新加坡字段', async () => {
    const s = liveSettings();
    const llm = makeLlmMapper(makeLlm(s, null));
    const paths = new Set(flattenProfile(sampleProfile).map((e) => e.path));
    for (const page of ['slate-nus-personal.html', 'slate-nus-referees.html', 'nus-real-personal.html', 'nus-real-education.html', 'nus-real-referee.html']) {
      const doc = loadFixture(page);
      const fields = scanDocument(doc);
      const out = await mapFields(fields, sampleProfile, { cache: {}, llm, listedText: collectListedText(doc), dayFirst: true });
      expect(out.llmError).toBeUndefined();
      const report = out.results
        .filter((r) => r.source === 'llm')
        .map((r) => {
          const f = fields.find((x) => x.id === r.fieldId)!;
          return `${f.label.slice(0, 50)} → ${r.status}${r.value ? ` = ${r.displayValue}` : ''} [${r.decision?.profilePath ?? '-'}] ${r.reason}`;
        });
      console.log(`${page} AI 结果:\n  ` + report.join('\n  '));
      for (const r of out.results.filter((x) => x.source === 'llm' && x.status === 'fill')) {
        expect(paths.has(r.decision!.profilePath)).toBe(true);
      }
    }
  });

  it('问答题草稿:只用资料里的事实,守字数,资料里没有的不编', async () => {
    const s = liveSettings();
    const api = makeLlm(s, null);
    const pdf = readFileSync(path.join(here, '..', '..', 'fixtures', 'resume.pdf')).toString('base64');
    const materials = {
      files: [{ id: 'cv', name: 'resume.pdf', kind: 'pdf' as const, data: pdf, size: pdf.length, addedAt: 0 }],
      notes: '想往可靠的机器学习系统方向发展,毕业后想去做研究型工程师。',
    };
    const base = { profile: sampleProfile, materials, page: { title: 'Graduate Application', host: 'gradapp.nus.edu.sg' } };
    const essayField = { ...scanFixture('basic.html').fields.find((f) => f.domId === 'sop')!, label: 'Why are you applying to this programme? (max 150 words)' };

    const essay = await suggestAnswer(api, { ...base, field: essayField });
    console.log(`问答草稿(${wordCount(essay.answer)} 词):\n${essay.answer}\n依据:${essay.basis}\n待补:${essay.missing.join(';')}`);
    expect(wordCount(essay.answer)).toBeLessThanOrEqual(150);
    expect(essay.answer.length).toBeGreaterThan(100);
    expect(essay.basis).not.toBe('');

    // 交互修改:用中文补充项目名称,AI 应该把对应的占位符换掉,其余事实不动
    const revised = await reviseAnswer(api, { ...base, field: essayField }, [
      { draft: essay.answer, instruction: '项目是 Master of Computing (Artificial Intelligence specialisation),整体再精简一点' },
    ]);
    console.log(`改写后(${wordCount(revised.answer)} 词):\n${revised.answer}\n待补:${revised.missing.join(';')}`);
    expect(revised.answer).toMatch(/Master of Computing/);
    expect(wordCount(revised.answer)).toBeLessThanOrEqual(150);
    expect(revised.answer).toMatch(/Zhejiang/);

    // 资料里没有资助方:不能编一个出来
    const sponsor = await suggestAnswer(api, {
      ...base,
      field: { ...essayField, kind: 'text', label: 'Name of Sponsor', help: '', section: 'Financial Support Details' },
    });
    console.log(`资助方:「${sponsor.answer}」 待补:${sponsor.missing.join(';')}`);
    expect(sponsor.answer.replace(/\[[^\]]*\]/g, '').trim()).toBe('');
    expect(sponsor.missing.length).toBeGreaterThan(0);
  });

  it('资料压缩包:简历、成绩单、托福截图、笔记一起提取;成绩单里的课程能用来写文书', async () => {
    const s = liveSettings();
    const api = makeLlm(s, null);
    const zip = readFileSync(path.join(here, '..', '..', 'fixtures', 'sample-applicant-pack.zip'));
    let i = 0;
    const { materials } = intake([{ name: 'pack.zip', type: '', bytes: new Uint8Array(zip) }], () => `m${++i}`);
    const res = await extractProfile(api, materials);
    const p = res.profile;
    console.log('资料包提取结果:\n  ' + flattenProfile(p).map((e) => `${e.path} = ${e.value.slice(0, 60)}`).join('\n  '));
    console.log('文件类型:', JSON.stringify(Object.fromEntries(materials.map((m) => [m.name, res.docTypes[m.id]]))), '提醒:', res.notes.join(';'));

    expect(p.personal).toMatchObject({ firstName: 'Yutong', lastName: 'Lin', passportName: 'LIN Yutong', birthDate: '2001-07-22', race: 'Chinese' });
    expect(p.personal.nativeName).toBe('林雨桐');
    // GPA 和排名只写在成绩单上
    const scu = p.education.find((e) => /Sichuan/.test(e.institution))!;
    expect(scu.gpa).toBe('3.78');
    expect(scu.gpaScale).toMatch(/^4(\.0+)?$/);
    expect(scu.rank.replace(/\s/g, '')).toMatch(/^12(\/|of)180$/);
    // 托福只在截图里
    expect(p.tests.toefl).toMatchObject({ total: '105', reading: '28', listening: '27', speaking: '24', writing: '26' });
    expect(p.tests.ielts.total).toBe('7.5');
    expect(p.tests.gre.total).toBe('326');
    expect(p.recommenders.map((r) => r.email).sort()).toEqual(['chen.hao@example.com', 'zhou.ming@example.edu']);
    expect(p.nextOfKin.relationship).toMatch(/father/i);
    // 护照号不能进档案
    expect(JSON.stringify(p)).not.toContain('E12345678');
    const typeOf = (name: string) => res.docTypes[materials.find((m) => m.name === name)!.id];
    expect(typeOf('transcript.pdf')).toBe('transcript');
    expect(typeOf('TOEFL score.png')).toBe('test_report');
    expect(typeOf('recommendation letter - Prof Zhou.pdf')).toBe('recommendation');
    // 推荐信里写了认识三年
    expect(p.recommenders.find((r) => r.lastName === 'Zhou')?.yearsKnown).toBe('3');

    // 写文书:成绩单默认随问答发送,课程名应该用得上
    const typed = materials.map((m) => ({ ...m, docType: res.docTypes[m.id] }));
    const field = { ...scanFixture('basic.html').fields.find((f) => f.domId === 'sop')!, label: 'Describe coursework relevant to this programme (max 120 words)' };
    const essay = await suggestAnswer(api, {
      field,
      profile: p,
      materials: { files: typed, notes: '' },
      page: { title: 'Graduate Application', host: 'gradapp.nus.edu.sg' },
    });
    console.log(`课程相关问答(${wordCount(essay.answer)} 词):\n${essay.answer}\n依据:${essay.basis}`);
    expect(essay.answer).toMatch(/Database Systems|Distributed Systems|Machine Learning|Big Data Processing/);
    expect(wordCount(essay.answer)).toBeLessThanOrEqual(120);
  });

  it('复制粘贴提示:贴进普通对话(不用结构化输出)也能得到可解析的回复', async () => {
    const s = liveSettings();
    const client = makeClient(s);
    // 模拟用户:把提示和附件发到普通对话里,再把回复原样贴回来
    const chats: string[] = [];
    const chatBridge: ManualBridge = async (req) => {
      const files = req.attachments.map((a) =>
        a.kind === 'pdf'
          ? ({ type: 'document', title: a.name, source: { type: 'base64', media_type: 'application/pdf', data: a.data } } as const)
          : ({ type: 'image', source: { type: 'base64', media_type: a.mime as 'image/png', data: a.data } } as const),
      );
      const res = await client.messages.create({ model: s.model, max_tokens: 16000, messages: [{ role: 'user', content: [...files, { type: 'text', text: req.prompt }] }] });
      const text = res.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
      chats.push(text);
      const err = req.validate(text);
      if (err) throw new Error(`${err}\n回复开头:${text.slice(0, 300)}`);
      return text;
    };
    const zip = readFileSync(path.join(here, '..', '..', 'fixtures', 'sample-applicant-pack.zip'));
    let i = 0;
    const { materials } = intake([{ name: 'pack.zip', type: '', bytes: new Uint8Array(zip) }], () => `m${++i}`);
    const res = await extractProfile({ kind: 'manual', bridge: chatBridge }, materials);
    console.log(`对话回复开头:${chats[0].slice(0, 120).replace(/\n/g, ' ')}`);
    expect(res.profile.personal.firstName).toBe('Yutong');
    expect(res.profile.tests.toefl.total).toBe('105');
    expect(res.profile.education.find((e) => /Sichuan/.test(e.institution))?.gpa).toBe('3.78');
    expect(res.profile.recommenders).toHaveLength(2);
    expect(JSON.stringify(res.profile)).not.toContain('E12345678');

    const field = { ...scanFixture('basic.html').fields.find((f) => f.domId === 'sop')!, label: 'Why are you applying to this programme? (max 120 words)' };
    const essay = await suggestAnswer(
      { kind: 'manual', bridge: chatBridge },
      { field, profile: res.profile, materials: { files: materials, notes: '' }, page: { title: 'Graduate Application', host: 'gradapp.nus.edu.sg' } },
    );
    console.log(`复制粘贴草稿(${wordCount(essay.answer)} 词):${essay.answer}`);
    expect(essay.answer.length).toBeGreaterThan(80);
  });

  it('空白模板:不提取出任何信息;填好的模板 + 成绩单:按填的内容提取,GPA 从成绩单来', async () => {
    const s = liveSettings();
    const api = makeLlm(s, null);
    const { templateZip } = await import('../../src/template');
    let i = 0;
    const blank = intake([{ name: 'ApplyOnce-template.zip', type: '', bytes: templateZip() }], () => `b${++i}`).materials;
    const empty = await extractProfile(api, blank);
    const leaked = flattenProfile(empty.profile).filter((e) => !(e.path.endsWith('.kind') && e.value === 'other'));
    console.log('空白模板提取到的:', leaked.map((e) => `${e.path}=${e.value}`).join(', ') || '(无)', '提醒:', empty.notes.join(';'));
    expect(leaked).toEqual([]);

    // 填几项:姓名、托福、一段学历(GPA 留空,成绩单里有)、一位推荐人
    const fill = (text: string, label: string, value: string) => text.replace(`- ${label}:\n`, `- ${label}: ${value}\n`);
    let profileMd = blank.find((m) => m.name === 'profile.md')!.data;
    for (const [label, value] of [
      ['First name (given name)', 'Yutong'],
      ['Last name (family name)', 'Lin'],
      ['Name as in passport', 'LIN Yutong'],
      ['Institution', 'Sichuan University'],
      ['Degree', 'Bachelor of Engineering'],
      ['Major', 'Software Engineering'],
      ['Total', '105'],
      ['Reading', '28'],
      ['Title', 'Prof.'],
      ['First name', 'Ming'],
      ['Last name', 'Zhou'],
    ] as const) {
      profileMd = fill(profileMd, label, value);
    }
    // "Email" 第一次出现在个人信息里,推荐人的要填在推荐人那一段
    profileMd = profileMd.replace(/(### Referee 1[\s\S]*?- Email:)\n/, '$1 zhou.ming@example.edu\n');
    const transcript = readFileSync(path.join(here, '..', '..', 'fixtures', 'sample-transcript.pdf')).toString('base64');
    const filled = [
      { ...blank.find((m) => m.name === 'profile.md')!, data: profileMd },
      { id: 't', name: 'transcript.pdf', kind: 'pdf' as const, data: transcript, size: transcript.length, addedAt: 0 },
    ];
    const res = await extractProfile(api, filled);
    const p = res.profile;
    console.log('填好的模板提取到的:\n  ' + flattenProfile(p).map((e) => `${e.path} = ${e.value.slice(0, 50)}`).join('\n  '));
    expect(p.personal).toMatchObject({ firstName: 'Yutong', lastName: 'Lin', passportName: 'LIN Yutong' });
    expect(p.tests.toefl).toMatchObject({ total: '105', reading: '28' });
    expect(p.education[0]).toMatchObject({ institution: 'Sichuan University', gpa: '3.78' });
    expect(p.recommenders[0]).toMatchObject({ lastName: 'Zhou', email: 'zhou.ming@example.edu' });
  });

  it('测试连接:60 秒内一定出结果(网关忙时报原因,不重试)', async () => {
    const s = liveSettings();
    const t0 = Date.now();
    const result = await testConnection(s).catch((e) => `失败:${describeError(e)}`);
    console.log(`测试连接 ${((Date.now() - t0) / 1000).toFixed(1)}s → ${result}`);
    expect(Date.now() - t0).toBeLessThan(65_000);
  }, 90_000);

  it('一次要全部的提取格式能被接口接受(只发一小段文字,不给网关添负担)', async () => {
    const s = liveSettings();
    const note = { id: 'n', name: 'notes.md', kind: 'text' as const, data: 'Name: Lin Yutong. Referee: Prof. Zhou Ming, zhou.ming@example.edu, known 3 years. Father: Lin Guoqiang.', size: 100, addedAt: 0 };
    const t0 = Date.now();
    const res = await extractProfile(makeLlm(s, null, { maxRetries: 1 }), [note]);
    console.log(`单次提取 ${((Date.now() - t0) / 1000).toFixed(1)}s:`, res.profile.personal.firstName, res.profile.recommenders[0]?.email, res.profile.nextOfKin.relationship);
    expect(res.profile.personal.firstName).toBe('Yutong');
    expect(res.profile.recommenders[0]?.email).toBe('zhou.ming@example.edu');
  }, 240_000);

  it('网关上的 DeepSeek:PDF 在本机取文字后提取,图片跳过;问答草稿也能写', async () => {
    const s = { ...liveSettings(), model: 'deepseek-v4.1-flash' };
    const llm = makeLlm(s, null, { maxRetries: 1 });
    const zip = readFileSync(path.join(here, '..', '..', 'fixtures', 'sample-applicant-pack.zip'));
    let i = 0;
    const { materials } = intake([{ name: 'pack.zip', type: '', bytes: new Uint8Array(zip) }], () => `d${++i}`);
    const t0 = Date.now();
    const res = await extractProfile(llm, materials);
    const p = res.profile;
    console.log(`DeepSeek 提取 ${((Date.now() - t0) / 1000).toFixed(0)}s:\n  ` + flattenProfile(p).map((e) => `${e.path} = ${e.value.slice(0, 50)}`).join('\n  '));
    console.log('文件类型:', JSON.stringify(Object.fromEntries(materials.map((m) => [m.name, res.docTypes[m.id]]))), '提醒:', res.notes.join(';'));
    expect(p.personal).toMatchObject({ firstName: 'Yutong', lastName: 'Lin' });
    expect(p.education.find((e) => /Sichuan/.test(e.institution))?.gpa).toBe('3.78');
    expect(p.recommenders.map((r) => r.email)).toContain('zhou.ming@example.edu');
    expect(p.tests.ielts.total).toBe('7.5');
    expect(p.tests.toefl.total).toBe('');
    expect(JSON.stringify(p)).not.toContain('E12345678');

    const field = { ...scanFixture('basic.html').fields.find((f) => f.domId === 'sop')!, label: 'Describe coursework relevant to this programme (max 120 words)' };
    const typed = materials.map((m) => ({ ...m, docType: res.docTypes[m.id] }));
    const essay = await suggestAnswer(llm, { field, profile: p, materials: { files: typed, notes: '' }, page: { title: 'Graduate Application', host: 'gradapp.nus.edu.sg' } });
    console.log(`DeepSeek 草稿(${wordCount(essay.answer)} 词):${essay.answer}\n依据:${essay.basis}`);
    expect(essay.answer).toMatch(/Database Systems|Distributed Systems|Machine Learning|Big Data/);
  }, 600_000);

  it('从简历 PDF 抽取档案', async () => {
    const s = liveSettings();
    const pdf = readFileSync(path.join(here, '..', '..', 'fixtures', 'resume.pdf')).toString('base64');
    const p = await extractProfileFromPdf(makeLlm(s, null), pdf);
    console.log('简历抽取结果:\n  ' + flattenProfile(p).map((e) => `${e.path} = ${e.value.slice(0, 60)}`).join('\n  '));

    expect(p.personal.firstName).toBe('Xiaoming');
    expect(p.personal.lastName).toBe('Wang');
    expect(p.personal.email).toBe('xiaoming.wang@example.com');
    expect(p.education[0].institution).toBe('Zhejiang University');
    expect(p.education[0].gpa).toBe('3.85');
    expect(p.education[0].startDate).toBe('2020-09');
    expect(p.tests.toefl.total).toBe('108');
    expect(p.tests.gre.quant).toBe('170');
    expect(p.experience.length).toBeGreaterThanOrEqual(2);
    // 简历里没写的东西不能编
    expect(p.personal.birthDate).toBe('');
    expect(p.recommenders).toHaveLength(0);
  });
});
