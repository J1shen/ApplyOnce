import { describe, expect, it, vi } from 'vitest';
import { fieldKeys, mapFields, userOverride, type HostCache, type LlmDecision, type LlmMapper } from '../src/mapping/engine';
import { sampleProfile } from './sample-profile';
import { byLabel, resultFor, scanFixture } from './helpers';

// 用假的 AI 测引擎的校验逻辑:AI 说什么都要过一遍,不能编造

const decide = (fieldId: string, d: Partial<LlmDecision>): LlmDecision => ({
  fieldId,
  action: 'fill',
  profilePath: null,
  format: 'raw',
  optionValue: null,
  confidence: 'high',
  reason: '测试',
  ...d,
});

describe('AI 兜底与校验', () => {
  const { fields } = scanFixture('messy.html');
  const hometown = byLabel(fields, 'Hometown');
  const hear = byLabel(fields, 'How did you hear about our program?');
  const reason = byLabel(fields, 'Reason for leaving');
  const prev = byLabel(fields, 'Have you previously applied to this university?');

  it('只把规则认不出的字段交给 AI', async () => {
    const llm = vi.fn<LlmMapper>(async () => []);
    await mapFields(fields, sampleProfile, { cache: {}, llm });
    const sent = llm.mock.calls[0][0].map((f) => f.label).sort();
    expect(sent).toEqual([hear.label, prev.label, hometown.label, reason.label].sort());
  });

  it('接受合法映射,拒绝不存在的档案路径和不存在的选项', async () => {
    const llm: LlmMapper = async () => [
      decide(hometown.id, { profilePath: 'personal.cityOfBirth' }),
      decide(reason.id, { profilePath: 'personal.salary' }),
      decide(hear.id, { action: 'needs_user', reason: '需要本人回答' }),
      decide(prev.id, { profilePath: 'personal.citizenship', optionValue: 'MAYBE' }),
    ];
    const out = await mapFields(fields, sampleProfile, { cache: {}, llm });
    expect(resultFor(out.results, hometown)).toMatchObject({ status: 'fill', source: 'llm', value: 'Hangzhou' });
    expect(resultFor(out.results, reason).status).toBe('skip');
    expect(resultFor(out.results, reason).reason).toContain('不存在');
    expect(resultFor(out.results, hear).status).toBe('needs_user');
    // 选项值不存在 → 丢弃 AI 的选项,本地再对一次;"China" 对不上 Yes/No → 不填
    expect(resultFor(out.results, prev).status).toBe('skip');
    // 只缓存填写和"需本人处理",不缓存跳过
    expect(Object.keys(out.newCache)).toHaveLength(2);
  });

  it('第二次扫描同一页面直接用缓存,不再调用 AI', async () => {
    const first = await mapFields(fields, sampleProfile, {
      cache: {},
      llm: async () => [
        decide(hometown.id, { profilePath: 'personal.cityOfBirth' }),
        decide(hear.id, { action: 'needs_user' }),
        decide(reason.id, { action: 'skip' }),
        decide(prev.id, { action: 'needs_user' }),
      ],
    });
    const llm = vi.fn<LlmMapper>(async () => []);
    const second = await mapFields(fields, sampleProfile, { cache: first.newCache, llm });
    expect(resultFor(second.results, hometown)).toMatchObject({ status: 'fill', source: 'cache', value: 'Hangzhou' });
    expect(llm).toHaveBeenCalledTimes(1);
    expect(llm.mock.calls[0][0].map((f) => f.id)).toEqual([reason.id]);
  });

  it('AI 出错时退回规则结果并给出原因', async () => {
    const out = await mapFields(fields, sampleProfile, {
      cache: {},
      llm: async () => {
        throw new Error('认证失败');
      },
    });
    expect(out.llmError).toBe('认证失败');
    expect(resultFor(out.results, hometown).reason).toContain('认证失败');
    expect(resultFor(out.results, byLabel(fields, 'Given name(s)')).status).toBe('fill');
  });
});

describe('手动修正优先', () => {
  const { fields } = scanFixture('basic.html');
  const keys = fieldKeys(fields);

  it('覆盖规则结果,并能标记"自己填"', async () => {
    const preferred = byLabel(fields, 'First Name');
    const city = byLabel(fields, 'City');
    const cache: HostCache = {
      [keys.get(preferred.id)!]: userOverride({ profilePath: 'personal.preferredName', format: 'raw' }, 'fill'),
      [keys.get(city.id)!]: userOverride(null, 'needs_user'),
    };
    const { results } = await mapFields(fields, sampleProfile, { cache, llm: null });
    expect(resultFor(results, preferred)).toMatchObject({ status: 'fill', source: 'user', value: 'Sam' });
    expect(resultFor(results, city)).toMatchObject({ status: 'needs_user', source: 'user' });
  });

  it('相同标签的字段 key 不冲突', () => {
    const a = byLabel(fields, 'Institution Name', 0);
    const b = byLabel(fields, 'Institution Name', 1);
    expect(keys.get(a.id)).not.toBe(keys.get(b.id));
  });
});
