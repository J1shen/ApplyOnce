import type Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import type { Effort, Settings } from '../settings';
import { tr } from '../i18n';

// 用 OpenAI API key 时走这里:直接 fetch Responses API(POST /v1/responses),不引入 OpenAI SDK。
// 请求内容沿用 Claude 那边的写法(document / image 块),在这里转换;结构化输出用 json_schema 严格模式。

export const OPENAI_DEFAULT_BASE = 'https://api.openai.com/v1';

/** 设置页「测试连接」最多等这么久、不重试。网关的上游账号忙时,要等 50 秒左右才回 429,太短就只能报「超时」看不到原因 */
export const TEST_TIMEOUT_MS = 60_000;
export const OPENAI_MODELS = ['gpt-5', 'gpt-5-mini'];

export interface OpenAiConfig {
  apiKey: string;
  /** 留空用 OpenAI 官方地址;兼容 Responses API 的转发地址也行 */
  baseUrl: string;
  model: string;
  effort: Effort;
  timeoutMs?: number;
  maxRetries?: number;
}

export const openAiConfig = (s: Settings, opts: Pick<OpenAiConfig, 'timeoutMs' | 'maxRetries'> = {}): OpenAiConfig => ({
  apiKey: s.credential.trim(),
  baseUrl: s.baseUrl.trim(),
  model: s.model.trim(),
  effort: s.effort,
  ...opts,
});

/** "https://api.openai.com" 和 "https://api.openai.com/v1" 都接受 */
export function responsesUrl(base: string): string {
  const b = (base || OPENAI_DEFAULT_BASE).replace(/\/+$/, '');
  try {
    const u = new URL(b);
    if (u.pathname === '' || u.pathname === '/') return `${b}/v1/responses`;
  } catch {
    /* 地址不合法时交给 fetch 报错 */
  }
  return `${b}/responses`;
}

type Kind = 'http' | 'timeout' | 'network' | 'refusal' | 'incomplete' | 'format';

export class OpenAiError extends Error {
  constructor(
    readonly status: number | null,
    message: string,
    readonly kind: Kind,
  ) {
    super(message);
    this.name = 'OpenAiError';
  }

  /** 给用户看的说明(跟随界面语言) */
  describe(): string {
    const said = this.message;
    if (this.kind === 'timeout')
      return tr('OpenAI did not reply in time; try again later or check the API address.', 'OpenAI 很久没有回复,稍后再试,或检查接口地址。');
    if (this.kind === 'network') return tr(`Can't reach the OpenAI API address; check it and your network. (${said})`, `连不上 OpenAI 接口地址,检查地址和网络。(${said})`);
    if (this.kind === 'refusal') return tr(`The model refused: ${said}`, `模型拒绝回答:${said}`);
    if (this.kind === 'incomplete') return tr(`The model's output was cut off (${said}).`, `模型输出被截断(${said})。`);
    if (this.kind === 'format') return tr(`The model returned a result in the wrong format: ${said}`, `模型返回的结果格式不对:${said}`);
    switch (this.status) {
      case 401:
        return tr(`OpenAI authentication failed: check the API key. (${said})`, `OpenAI 认证失败,检查 API key。(${said})`);
      case 403:
        return tr(`OpenAI refused access (your region, project or model permissions). (${said})`, `OpenAI 拒绝访问(地区、项目或模型权限)。(${said})`);
      case 404:
        return tr(`Wrong model name or API address (404). (${said})`, `模型名或接口地址不对(404)。(${said})`);
      case 429:
        return tr(`Rate limited or out of credit (429); try again later. (${said})`, `请求太频繁或额度用完(429),稍后再试。(${said})`);
      default:
        return tr(`OpenAI API error (${this.status}): ${said}`, `OpenAI 接口出错(${this.status}):${said}`);
    }
  }
}

type Block = Anthropic.Beta.BetaContentBlockParam;
type InputContent =
  | { type: 'input_text'; text: string }
  | { type: 'input_file'; filename: string; file_data: string }
  | { type: 'input_image'; image_url: string };
type InputItem = { role: 'user'; content: InputContent[] } | { role: 'assistant'; content: string };

/** Claude 风格的消息转成 Responses API 的 input */
export function toResponsesInput(messages: Anthropic.Beta.BetaMessageParam[]): InputItem[] {
  return messages.map((m): InputItem => {
    if (m.role === 'assistant') {
      const text = typeof m.content === 'string' ? m.content : (m.content as Block[]).map((b) => (b.type === 'text' ? b.text : '')).join('\n');
      return { role: 'assistant', content: text };
    }
    if (typeof m.content === 'string') return { role: 'user', content: [{ type: 'input_text', text: m.content }] };
    const content: InputContent[] = [];
    for (const b of m.content as Block[]) {
      if (b.type === 'text') content.push({ type: 'input_text', text: b.text });
      else if (b.type === 'document') {
        const title = b.title ?? 'document';
        if (b.source.type === 'text') content.push({ type: 'input_text', text: `=== File: ${title} ===\n${b.source.data}\n=== End of ${title} ===` });
        else if (b.source.type === 'base64') content.push({ type: 'input_file', filename: title, file_data: `data:${b.source.media_type};base64,${b.source.data}` });
      } else if (b.type === 'image' && b.source.type === 'base64') {
        content.push({ type: 'input_image', image_url: `data:${b.source.media_type};base64,${b.source.data}` });
      }
    }
    return { role: 'user', content };
  });
}

/** 严格模式要求每个对象都列全 required、不许多余字段 */
export function strictSchema(schema: z.ZodTypeAny): Record<string, unknown> {
  const { $schema: _ignored, ...js } = z.toJSONSchema(schema, { io: 'output' }) as Record<string, unknown>;
  const walk = (n: unknown) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) return n.forEach(walk);
    const o = n as Record<string, unknown>;
    if (o.type === 'object' && o.properties && typeof o.properties === 'object') {
      o.additionalProperties = false;
      o.required = Object.keys(o.properties);
    }
    Object.values(o).forEach(walk);
  };
  walk(js);
  return js;
}

/** gpt-5 和 o 系列是推理模型,才能带 reasoning.effort */
const isReasoningModel = (model: string) => /^(gpt-5|o\d)/.test(model);

interface ResponsesReply {
  model?: string;
  status?: string;
  incomplete_details?: { reason?: string } | null;
  output?: { type: string; content?: { type: string; text?: string; refusal?: string }[] }[];
}

async function post(cfg: OpenAiConfig, body: unknown): Promise<ResponsesReply> {
  const retries = cfg.maxRetries ?? 2;
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(responsesUrl(cfg.baseUrl), {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.apiKey}` },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(cfg.timeoutMs ?? 180_000),
      });
    } catch (e) {
      const timeout = e instanceof DOMException && (e.name === 'TimeoutError' || e.name === 'AbortError');
      if (!timeout && attempt < retries) {
        await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
        continue;
      }
      throw new OpenAiError(null, e instanceof Error ? e.message : String(e), timeout ? 'timeout' : 'network');
    }
    if (res.ok) return (await res.json()) as ResponsesReply;
    const text = await res.text();
    let message = text.slice(0, 200);
    try {
      message = (JSON.parse(text) as { error?: { message?: string } }).error?.message ?? message;
    } catch {
      /* 不是 JSON 就用原文 */
    }
    if ((res.status === 429 || res.status >= 500) && attempt < retries) {
      await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
      continue;
    }
    throw new OpenAiError(res.status, message, 'http');
  }
}

/** 取出回复文字;被拒答、被截断时报错 */
export function outputText(reply: ResponsesReply): string {
  if (reply.status === 'incomplete') throw new OpenAiError(null, reply.incomplete_details?.reason ?? 'incomplete', 'incomplete');
  const parts: string[] = [];
  for (const item of reply.output ?? []) {
    if (item.type !== 'message') continue;
    for (const c of item.content ?? []) {
      if (c.type === 'refusal') throw new OpenAiError(null, c.refusal ?? '', 'refusal');
      if (c.type === 'output_text' && c.text) parts.push(c.text);
    }
  }
  return parts.join('');
}

export async function openAiStructured<S extends z.ZodTypeAny>(
  cfg: OpenAiConfig,
  req: { system: string; messages: Anthropic.Beta.BetaMessageParam[]; schema: S; maxTokens?: number },
): Promise<z.infer<S>> {
  const reply = await post(cfg, {
    model: cfg.model,
    instructions: req.system,
    input: toResponsesInput(req.messages),
    max_output_tokens: req.maxTokens ?? 16000,
    text: { format: { type: 'json_schema', name: 'result', strict: true, schema: strictSchema(req.schema) } },
    ...(isReasoningModel(cfg.model) ? { reasoning: { effort: cfg.effort } } : {}),
    store: false,
  });
  const text = outputText(reply);
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new OpenAiError(null, text.slice(0, 120), 'format');
  }
  const parsed = req.schema.safeParse(raw);
  if (!parsed.success) throw new OpenAiError(null, parsed.error.issues[0]?.message ?? '', 'format');
  return parsed.data;
}

/** 设置页「测试连接」:等不到回复就报错,不重试 */
export async function testOpenAi(s: Settings): Promise<string> {
  const cfg = openAiConfig(s, { timeoutMs: TEST_TIMEOUT_MS, maxRetries: 0 });
  const reply = await post(cfg, {
    model: cfg.model,
    input: tr('Reply with just one word: OK', '只回复两个字:正常'),
    max_output_tokens: 512,
    ...(isReasoningModel(cfg.model) ? { reasoning: { effort: 'low' } } : {}),
    store: false,
  });
  const text = outputText(reply).trim();
  return tr(`Connected. Model ${reply.model ?? cfg.model} replied: ${text || '(empty)'}`, `连接成功,模型 ${reply.model ?? cfg.model} 回复:${text || '(空)'}`);
}
