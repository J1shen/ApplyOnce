import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { cleanSettings, diagnostics, fingerprint, settingsWarnings } from '../src/settingsCheck';
import { normalizeSettings, type Settings } from '../src/settings';

const s = (over: Partial<Settings>) => normalizeSettings({ model: 'claude-opus-5-5', ...over });

describe('保存前修正常见的粘贴错误', () => {
  it('去掉从 .env 多复制的变量名、引号、export 和空格', () => {
    const { settings, fixes } = cleanSettings(
      s({ authMode: 'bearer', credential: ' ANTHROPIC_AUTH_TOKEN="pat-123" ', baseUrl: 'ANTHROPIC_BASE_URL=https://gateway.example.com/claude/v1/' }),
    );
    expect(settings.credential).toBe('pat-123');
    expect(settings.baseUrl).toBe('https://gateway.example.com/claude');
    expect(fixes.length).toBeGreaterThan(0);
    expect(cleanSettings(s({ authMode: 'openai', credential: 'export OPENAI_API_KEY=sk-abc' })).settings.credential).toBe('sk-abc');
  });

  it('地址末尾的接口路径去掉:Anthropic 去 /v1/messages,OpenAI 去 /responses', () => {
    expect(cleanSettings(s({ authMode: 'apiKey', baseUrl: 'https://api.anthropic.com/v1/messages' })).settings.baseUrl).toBe('https://api.anthropic.com');
    expect(cleanSettings(s({ authMode: 'openai', baseUrl: 'https://api.openai.com/v1/responses' })).settings.baseUrl).toBe('https://api.openai.com/v1');
  });

  it('本来就对的不动', () => {
    const { settings, fixes } = cleanSettings(s({ authMode: 'bearer', credential: 'pat-123', baseUrl: 'https://gateway.example.com/claude' }));
    expect(settings).toMatchObject({ credential: 'pat-123', baseUrl: 'https://gateway.example.com/claude' });
    expect(fixes).toEqual([]);
  });
});

describe('填的时候提示明显不对的组合', () => {
  it.each([
    [{ authMode: 'apiKey', credential: 'sk-proj-abc' }, /OpenAI/],
    [{ authMode: 'openai', credential: 'sk-ant-abc', model: 'gpt-5' }, /Anthropic/],
    [{ authMode: 'bearer', credential: 'pat', baseUrl: '' }, /网关地址/],
    [{ authMode: 'bearer', credential: 'pat', baseUrl: 'gateway.example.com/claude' }, /https:\/\//],
    [{ authMode: 'openai', credential: 'sk-abc', model: 'claude-opus-5-5' }, /Claude 的模型名/],
    [{ authMode: 'bearer', credential: 'pat', baseUrl: 'https://gateway.example.com/claude', model: 'gpt-5' }, /GPT 的模型名/],
    [{ authMode: 'apiKey', credential: '' }, /还没填/],
  ] as [Partial<Settings>, RegExp][])('%o', (over, re) => {
    expect(settingsWarnings(s(over)).join(' ')).toMatch(re);
  });

  it('设置正确、复制粘贴方式、仅规则时没有提示', () => {
    expect(settingsWarnings(s({ authMode: 'bearer', credential: 'pat', baseUrl: 'https://gateway.example.com/claude' }))).toEqual([]);
    expect(settingsWarnings(s({ authMode: 'manual' }))).toEqual([]);
    expect(settingsWarnings(s({ ruleOnly: true }))).toEqual([]);
  });
});

describe('诊断信息', () => {
  it('指纹和命令行 shasum 一致;诊断信息里没有 key 本身', async () => {
    const key = 'pat-secret-value-123';
    expect(await fingerprint(key)).toBe(createHash('sha256').update(key).digest('hex').slice(0, 10));
    const text = await diagnostics(s({ authMode: 'bearer', credential: key, baseUrl: 'https://gateway.example.com/claude' }), '0.0.1');
    expect(text).not.toContain(key);
    expect(text).toContain(await fingerprint(key));
    expect(text).toContain('"authMode": "bearer"');
  });
});
