import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { OpenAiError, openAiStructured, outputText, responsesUrl, strictSchema, testOpenAi, toResponsesInput } from '../src/llm/openai';
import { askStructured, makeLlm } from '../src/llm/structured';
import { describeError } from '../src/llm/client';
import { SuggestionSchema } from '../src/llm/suggest';
import { DEFAULT_SETTINGS, defaultModelFor, normalizeSettings } from '../src/settings';
import { setLang } from '../src/i18n';

const cfg = { apiKey: 'sk-test', baseUrl: '', model: 'gpt-5', effort: 'medium' as const, maxRetries: 0 };

/** 假 fetch:记下请求,按顺序返回给定的回复 */
function mockFetch(...replies: (object | [number, object])[]) {
  const calls: { url: string; init: RequestInit; body: Record<string, any> }[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    calls.push({ url, init, body: JSON.parse(String(init.body)) });
    const r = replies.shift()!;
    const [status, json] = Array.isArray(r) ? r : [200, r];
    return new Response(JSON.stringify(json), { status });
  });
  return calls;
}

const message = (text: string) => ({ model: 'gpt-5-2026', status: 'completed', output: [{ type: 'reasoning' }, { type: 'message', content: [{ type: 'output_text', text }] }] });

afterEach(() => vi.unstubAllGlobals());

describe('OpenAI 请求格式', () => {
  it('接口地址:留空用官方,只写域名时补 /v1', () => {
    expect(responsesUrl('')).toBe('https://api.openai.com/v1/responses');
    expect(responsesUrl('https://api.openai.com')).toBe('https://api.openai.com/v1/responses');
    expect(responsesUrl('https://proxy.example.com/openai/v1/')).toBe('https://proxy.example.com/openai/v1/responses');
  });

  it('PDF 转 input_file,图片转 input_image,文字资料直接放进去;之前的回复按 assistant 发', () => {
    const input = toResponsesInput([
      {
        role: 'user',
        content: [
          { type: 'document', title: 'cv.pdf', source: { type: 'base64', media_type: 'application/pdf', data: 'JVBE' } },
          { type: 'document', title: 'notes.md', source: { type: 'text', media_type: 'text/plain', data: 'hello' } },
          { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBO' } },
          { type: 'text', text: 'Question' },
        ],
      },
      { role: 'assistant', content: '{"answer":"v1"}' },
      { role: 'user', content: 'Shorter' },
    ]);
    expect(input[0]).toEqual({
      role: 'user',
      content: [
        { type: 'input_file', filename: 'cv.pdf', file_data: 'data:application/pdf;base64,JVBE' },
        { type: 'input_text', text: '=== File: notes.md ===\nhello\n=== End of notes.md ===' },
        { type: 'input_image', image_url: 'data:image/png;base64,iVBO' },
        { type: 'input_text', text: 'Question' },
      ],
    });
    expect(input[1]).toEqual({ role: 'assistant', content: '{"answer":"v1"}' });
    expect(input[2]).toEqual({ role: 'user', content: [{ type: 'input_text', text: 'Shorter' }] });
  });

  it('严格模式:每层对象都列全 required、不许多余字段,去掉 $schema', () => {
    const s = strictSchema(z.object({ a: z.string(), list: z.array(z.object({ x: z.string(), y: z.string().nullable() })) })) as any;
    expect(s.$schema).toBeUndefined();
    expect(s.additionalProperties).toBe(false);
    expect(s.required).toEqual(['a', 'list']);
    expect(s.properties.list.items.additionalProperties).toBe(false);
    expect(s.properties.list.items.required).toEqual(['x', 'y']);
  });
});

describe('OpenAI 调用', () => {
  it('结构化结果:带 json_schema、推理强度和系统提示,解析 message 里的文字', async () => {
    const calls = mockFetch(message('{"answer":"Hi","basis":"b","missing":[]}'));
    const out = await openAiStructured(cfg, { system: 'SYS', messages: [{ role: 'user', content: 'Q' }], schema: SuggestionSchema, maxTokens: 8000 });
    expect(out).toEqual({ answer: 'Hi', basis: 'b', missing: [] });
    const { url, init, body } = calls[0];
    expect(url).toBe('https://api.openai.com/v1/responses');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer sk-test');
    expect(body).toMatchObject({ model: 'gpt-5', instructions: 'SYS', max_output_tokens: 8000, reasoning: { effort: 'medium' }, store: false });
    expect(body.text.format).toMatchObject({ type: 'json_schema', strict: true, name: 'result' });
  });

  it('不是推理模型时不带 reasoning', async () => {
    const calls = mockFetch(message('{"answer":"x","basis":"","missing":[]}'));
    await openAiStructured({ ...cfg, model: 'gpt-4.1' }, { system: 'S', messages: [{ role: 'user', content: 'Q' }], schema: SuggestionSchema });
    expect(calls[0].body.reasoning).toBeUndefined();
  });

  it('拒答、截断、格式不对都报出来', () => {
    expect(() => outputText({ output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'no' }] }] })).toThrow(OpenAiError);
    expect(() => outputText({ status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } })).toThrow(/max_output_tokens/);
  });

  it('429 重试一次后成功;401 直接报认证失败', async () => {
    mockFetch([429, { error: { message: 'Rate limit reached' } }], message('{"answer":"ok","basis":"","missing":[]}'));
    const out = await openAiStructured({ ...cfg, maxRetries: 1 }, { system: 'S', messages: [{ role: 'user', content: 'Q' }], schema: SuggestionSchema });
    expect(out.answer).toBe('ok');

    setLang('en');
    mockFetch([401, { error: { message: 'Incorrect API key provided' } }]);
    const err = await openAiStructured(cfg, { system: 'S', messages: [{ role: 'user', content: 'Q' }], schema: SuggestionSchema }).catch((e) => e);
    expect(describeError(err)).toMatch(/OpenAI authentication failed.*Incorrect API key/);
    setLang('zh');
  });

  it('设置里选 OpenAI 时走 OpenAI;测试连接不重试', async () => {
    const s = normalizeSettings({ authMode: 'openai', credential: 'sk-test', model: 'gpt-5' });
    expect(makeLlm(s, null).kind).toBe('openai');
    const calls = mockFetch(message('{"answer":"a","basis":"","missing":[]}'));
    await askStructured(makeLlm(s, null), { title: 'T', system: 'S', messages: [{ role: 'user', content: 'Q' }], schema: SuggestionSchema });
    expect(calls).toHaveLength(1);

    mockFetch(message('正常'));
    expect(await testOpenAi(s)).toContain('连接成功');
    mockFetch([429, { error: { message: 'busy' } }]);
    await expect(testOpenAi(s)).rejects.toThrow('busy');
  });
});

describe('换接口类型时换模型', () => {
  it('Claude 模型名换成 GPT,反过来也一样;自定义的保留', () => {
    expect(defaultModelFor('openai', 'claude-opus-5-5')).toBe('gpt-5');
    expect(defaultModelFor('apiKey', 'gpt-5')).toBe(DEFAULT_SETTINGS.model);
    expect(defaultModelFor('openai', 'gpt-4.1')).toBe('gpt-4.1');
    expect(defaultModelFor('bearer', 'claude-sonnet-5-5')).toBe('claude-sonnet-5-5');
  });
});
