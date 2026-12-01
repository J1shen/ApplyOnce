import Anthropic from '@anthropic-ai/sdk';
import type { Settings } from '../settings';
import { tr } from '../i18n';
import { OpenAiError, TEST_TIMEOUT_MS, testOpenAi } from './openai';

// 在插件页面里直接调用 Claude API。凭据只存在本机,请求直接发往你配置的地址。

// 测试连接只等 TEST_TIMEOUT_MS、不重试:网关忙时(429)SDK 默认会重试两次、每次最多等 3 分钟,看起来像卡住
export { TEST_TIMEOUT_MS } from './openai';

export function makeClient(s: Settings, opts: { timeout?: number; maxRetries?: number } = {}): Anthropic {
  const credential = s.credential.trim();
  return new Anthropic({
    ...(s.authMode === 'bearer' ? { authToken: credential } : { apiKey: credential }),
    baseURL: s.baseUrl.trim() || undefined,
    dangerouslyAllowBrowser: true,
    maxRetries: opts.maxRetries ?? 2,
    timeout: opts.timeout ?? 180_000,
  });
}

/** 接口返回的错误原文(网关常把原因写在这里,比如 "account is momentarily busy") */
function serverMessage(e: { error?: unknown; message?: string }): string {
  const body = e.error as { error?: { message?: string }; message?: string } | undefined;
  return (body?.error?.message ?? body?.message ?? e.message ?? '').replace(/^\d{3}\s*/, '').slice(0, 200);
}

/** 这些模型支持服务端拒答兜底(fallbacks: "default"),其余模型不加这个参数 */
const FALLBACK_MODELS = /^claude-(fable-5-[12]|opus-5(-5)?|sonnet-5-5)$/;

export function fallbackParams(model: string) {
  return FALLBACK_MODELS.test(model)
    ? { betas: ['server-side-fallback-2026-07-01'] as Anthropic.Beta.AnthropicBeta[], fallbacks: 'default' as const }
    : {};
}

/** 把 SDK 的错误翻成给用户看的说明(跟随界面语言) */
export function describeError(e: unknown): string {
  if (e instanceof Anthropic.AuthenticationError)
    return tr('Authentication failed: the API key or token is wrong, or the wrong key type is selected', '认证失败:API key 或 token 不对,或认证方式选错了');
  if (e instanceof Anthropic.PermissionDeniedError) return tr('Permission denied: this key/token cannot use this model', '没有权限:这个 key/token 不能使用该模型');
  if (e instanceof Anthropic.NotFoundError) return tr('Wrong API address or model name (404)', '接口地址或模型名不对(404)');
  if (e instanceof OpenAiError) return e.describe();
  if (e instanceof Anthropic.RateLimitError)
    return tr(
      `Rate limited, out of quota, or the gateway is busy (429); try again in a minute. Server said: ${serverMessage(e)}`,
      `请求太频繁、额度不足或网关忙(429),过一会儿再试。接口原话:${serverMessage(e)}`,
    );
  if (e instanceof Anthropic.BadRequestError) return tr(`Request rejected: ${serverMessage(e)}`, `请求被拒绝:${serverMessage(e)}`);
  if (e instanceof Anthropic.APIConnectionTimeoutError)
    return tr(
      'No reply in time. The API or gateway may be busy (a gateway can put a request on an upstream account that is busy); try again in a moment. If it keeps happening, check the API address.',
      '等了很久没有回复:接口或网关可能很忙(网关可能把这次请求分到了正忙的上游账号),过一会儿再试;一直这样的话检查一下接口地址。',
    );
  if (e instanceof Anthropic.APIConnectionError) return tr("Can't reach the API address; check the address and your network", '连不上接口地址,检查地址和网络');
  if (e instanceof Anthropic.APIError)
    return tr(`API error (${e.status ?? 'unknown status'}): ${serverMessage(e)}`, `接口出错(${e.status ?? '未知状态'}):${serverMessage(e)}`);
  return e instanceof Error ? e.message : String(e);
}

export async function testConnection(s: Settings): Promise<string> {
  if (s.authMode === 'openai') return testOpenAi(s);
  const client = makeClient(s, { timeout: TEST_TIMEOUT_MS, maxRetries: 0 });
  const res = await client.messages.create({
    model: s.model,
    max_tokens: 512,
    output_config: { effort: 'low' },
    messages: [{ role: 'user', content: tr('Reply with just one word: OK', '只回复两个字:正常') }],
  });
  const text = res.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('').trim();
  return tr(`Connected. Model ${res.model} replied: ${text || '(empty)'}`, `连接成功,模型 ${res.model} 回复:${text || '(空)'}`);
}
