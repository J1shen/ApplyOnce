import { afterEach, describe, expect, it, vi } from 'vitest';
import Anthropic from '@anthropic-ai/sdk';
import { getLang, outputLanguage, setLang, tr } from '../src/i18n';
import { DEFAULT_SETTINGS, normalizeSettings } from '../src/settings';
import { needsUser } from '../src/mapping/heuristics';
import { mapFields } from '../src/mapping/engine';
import { systemPrompt } from '../src/mapping/llm';
import { describeError } from '../src/llm/client';
import { checkLength } from '../src/llm/suggest';
import { labelForPath } from '../src/profile/paths';
import { statusLabels } from '../src/tracker/types';
import { docTypeLabels, intake } from '../src/materials';
import { sampleProfile } from './sample-profile';
import { byLabel, resultFor, scanFixture } from './helpers';
import type { FieldDescriptor } from '../src/types';

// 界面语言:默认英文,可切到中文。tests/setup.ts 默认把语言设成中文,这里的用例自己切换。

const CJK = /[一-鿿]/;

const essay: FieldDescriptor = {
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
};

afterEach(() => setLang('zh'));

describe('默认语言', () => {
  it('新加载的 i18n 模块默认英文', async () => {
    vi.resetModules();
    const fresh = await import('../src/i18n');
    expect(fresh.getLang()).toBe('en');
    expect(fresh.tr('Scan this page', '扫描本页')).toBe('Scan this page');
    expect(fresh.outputLanguage()).toBe('English');
  });

  it('tr 按当前语言选文字', () => {
    setLang('en');
    expect(tr('Scan this page', '扫描本页')).toBe('Scan this page');
    expect(outputLanguage()).toBe('English');
    setLang('zh');
    expect(getLang()).toBe('zh');
    expect(tr('Scan this page', '扫描本页')).toBe('扫描本页');
    expect(outputLanguage()).toBe('Simplified Chinese');
  });

  it('设置里的界面语言默认英文,未知值也回到英文', () => {
    expect(DEFAULT_SETTINGS.lang).toBe('en');
    expect(normalizeSettings(undefined).lang).toBe('en');
    expect(normalizeSettings({ model: 'x' }).lang).toBe('en');
    expect(normalizeSettings({ lang: 'fr' }).lang).toBe('en');
    expect(normalizeSettings({ lang: 'zh', ruleOnly: true })).toMatchObject({ lang: 'zh', ruleOnly: true });
  });
});

describe('英文界面', () => {
  it('需本人处理的原因、错误说明、长度说明都是英文', () => {
    setLang('en');
    expect(needsUser(essay)).toBe('Open-ended question or essay; you need to write it yourself');
    expect(describeError(new Anthropic.APIConnectionError({ message: 'boom' }))).toBe("Can't reach the API address; check the address and your network");
    expect(checkLength('one two three', { maxWords: 2, maxChars: null })?.zh).toBe('3 words, over the limit of 2');
    expect(labelForPath('education[1].institution')).toBe('Education #2 · School');
    expect(labelForPath('tests.toefl.total')).toBe('TOEFL Total');
    expect(statusLabels().planning).toBe('Planning');
    expect(docTypeLabels().transcript).toBe('Transcript');
    expect(intake([{ name: 'a.doc', type: '', bytes: new Uint8Array([1]) }], () => 'id').skipped[0].reason).toBe(
      'Save old Word files (.doc) as .docx or PDF first',
    );
  });

  it('同一个调用切到中文后返回原来的中文', () => {
    setLang('zh');
    expect(needsUser(essay)).toBe('开放式问答或文书,需要你自己写');
    expect(describeError(new Anthropic.APIConnectionError({ message: 'boom' }))).toBe('连不上接口地址,检查地址和网络');
    expect(labelForPath('education[1].institution')).toBe('教育经历 #2 · 学校');
  });

  it('映射结果的原因和提示不含中文', async () => {
    setLang('en');
    const { fields } = scanFixture('basic.html');
    const out = await mapFields(fields, sampleProfile, { cache: {}, llm: null });
    for (const r of out.results) {
      expect(r.reason).not.toMatch(CJK);
      expect(r.note ?? '').not.toMatch(CJK);
    }
    expect(resultFor(out.results, byLabel(fields, 'Passport Number')).reason).toMatch(/^Sensitive information/);
  });

  it('AI 提示词要求按界面语言写 reason', () => {
    setLang('en');
    expect(systemPrompt()).toContain('reason: one short sentence in English');
    setLang('zh');
    expect(systemPrompt()).toContain('reason: one short sentence in Simplified Chinese');
  });
});
