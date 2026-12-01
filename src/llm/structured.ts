import type Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { fallbackParams, makeClient } from './client';
import { openAiConfig, openAiStructured, type OpenAiConfig } from './openai';
import type { Effort, Settings } from '../settings';
import { tr } from '../i18n';
import { base64ToBytes, hasText, pdfToText } from '../pdfText';

// 所有 AI 功能(识别字段、提取资料、写问答)都从这里要结构化结果。
// 两种方式:直接调 Claude API;或者「复制粘贴」——把请求变成一段提示,用户贴到 Claude.ai / ChatGPT,
// 再把回复贴回来。后者用的是用户自己的订阅,插件不经手任何账号。

export interface ManualAttachment {
  name: string;
  kind: 'pdf' | 'image';
  /** base64 */
  data: string;
  mime: string;
}

export interface ManualRequest {
  /** 给用户看的标题,如 "Draft: Why NUS?" */
  title: string;
  /** 要复制到对话里的完整提示 */
  prompt: string;
  /** 要用户在对话里另外附上的文件(PDF、图片) */
  attachments: ManualAttachment[];
  /** 检查粘贴回来的内容,合格返回 null,否则返回给用户看的说明 */
  validate: (reply: string) => string | null;
}

/** 界面实现:弹出复制粘贴对话框,返回用户贴回来且已通过检查的回复;用户取消时抛错 */
export type ManualBridge = (req: ManualRequest) => Promise<string>;

export type Llm =
  | { kind: 'api'; client: Anthropic; model: string; effort: Effort }
  | { kind: 'openai'; cfg: OpenAiConfig }
  | { kind: 'manual'; bridge: ManualBridge };

/** 按设置选 API 或复制粘贴;复制粘贴需要界面提供 bridge */
export function makeLlm(s: Settings, bridge: ManualBridge | null, opts: { maxRetries?: number } = {}): Llm {
  if (s.authMode === 'manual') {
    if (!bridge) throw new Error(tr('Copy & paste mode is not available here', '这里不能用复制粘贴方式'));
    return { kind: 'manual', bridge };
  }
  if (s.authMode === 'openai') return { kind: 'openai', cfg: openAiConfig(s, opts) };
  return { kind: 'api', client: makeClient(s, opts), model: s.model, effort: s.effort };
}

export interface StructuredRequest<S extends z.ZodTypeAny> {
  title: string;
  system: string;
  messages: Anthropic.Beta.BetaMessageParam[];
  schema: S;
  maxTokens?: number;
  /** API 方式下被拒答或输出被截断时给用户看的说明 */
  errors?: { refusal?: string; maxTokens?: string };
}

export async function askStructured<S extends z.ZodTypeAny>(llm: Llm, req: StructuredRequest<S>): Promise<z.infer<S>> {
  if (llm.kind === 'openai') return openAiStructured(llm.cfg, req);
  if (llm.kind === 'api' && !isClaudeModel(llm.model)) return textOnlyStructured(llm, req);
  if (llm.kind === 'api') {
    const res = await llm.client.beta.messages.parse({
      model: llm.model,
      max_tokens: req.maxTokens ?? 16000,
      ...fallbackParams(llm.model),
      output_config: { format: betaZodOutputFormat(req.schema), effort: llm.effort },
      system: req.system,
      messages: req.messages,
    });
    if (res.stop_reason === 'refusal') throw new Error(req.errors?.refusal ?? tr('The model refused this request', '模型拒绝处理这次请求'));
    if (res.stop_reason === 'max_tokens') throw new Error(req.errors?.maxTokens ?? tr('The model output was cut off', '模型输出被截断'));
    if (!res.parsed_output) throw new Error(tr('The model returned a result in the wrong format', '模型返回的结果格式不对'));
    return res.parsed_output as z.infer<S>;
  }
  const { prompt, attachments } = manualPrompt(req);
  const reply = await llm.bridge({
    title: req.title,
    prompt,
    attachments,
    validate: (text) => {
      const r = parseReply(text, req.schema);
      return r.ok ? null : r.error;
    },
  });
  const r = parseReply(reply, req.schema);
  if (!r.ok) throw new Error(r.error);
  return r.value;
}

type JsonSchema = { type?: string | string[]; properties?: Record<string, JsonSchema>; items?: JsonSchema; anyOf?: JsonSchema[] };

const jsonSchemaOf = (schema: z.ZodTypeAny) => z.toJSONSchema(schema, { io: 'input' }) as JsonSchema & Record<string, unknown>;

/** 模型常会漏掉没有内容的键:按 JSON Schema 补上空字符串、空列表 */
function fillMissing(value: unknown, s: JsonSchema): unknown {
  if (Array.isArray(value)) return s.items ? value.map((v) => fillMissing(v, s.items!)) : value;
  if (value && typeof value === 'object' && s.properties) {
    const out: Record<string, unknown> = { ...(value as Record<string, unknown>) };
    for (const [k, sub] of Object.entries(s.properties)) {
      if (out[k] === undefined || out[k] === null) {
        const t = Array.isArray(sub.type) ? sub.type[0] : sub.type;
        if (t === 'string') out[k] = '';
        else if (t === 'array') out[k] = [];
        else if (t === 'object') out[k] = fillMissing({}, sub);
      } else out[k] = fillMissing(out[k], sub);
    }
    return out;
  }
  return value;
}

/** 解析贴回来的回复:允许带 ```json 代码块、前后有说明文字;漏掉的键补空;再按 schema 校验 */
export function parseReply<S extends z.ZodTypeAny>(text: string, schema: S): { ok: true; value: z.infer<S> } | { ok: false; error: string } {
  const trimmed = text.trim();
  if (!trimmed) return { ok: false, error: tr('Paste the reply first.', '请先把回复粘贴进来。') };
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/)?.[1];
  const body = fenced ?? trimmed;
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start < 0 || end <= start) {
    return { ok: false, error: tr('No JSON found in the reply. Ask the chat to "reply with the JSON only" and paste again.', '回复里没有找到 JSON。请在对话里让它「只回复 JSON」,再粘贴一次。') };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(body.slice(start, end + 1));
  } catch {
    return { ok: false, error: tr("The JSON in the reply isn't valid (it may be cut off). Copy the whole reply and try again.", '回复里的 JSON 格式不对(可能没复制全)。请完整复制回复再试。') };
  }
  const res = schema.safeParse(fillMissing(raw, jsonSchemaOf(schema)));
  if (res.success) return { ok: true, value: res.data };
  const issue = res.error.issues[0];
  const where = issue?.path.join('.') || tr('(top level)', '(最外层)');
  return { ok: false, error: tr(`The reply doesn't match the expected format at "${where}": ${issue?.message}`, `回复的格式和要求不符(位置「${where}」):${issue?.message}`) };
}

type Block = Anthropic.Beta.BetaContentBlockParam;

/** 把一次 API 请求变成可以贴进聊天窗口的一段文字;PDF 和图片列成附件 */
export function manualPrompt(req: Pick<StructuredRequest<z.ZodTypeAny>, 'system' | 'messages' | 'schema'>): { prompt: string; attachments: ManualAttachment[] } {
  const attachments: ManualAttachment[] = [];
  const render = (content: string | Block[]): string => {
    if (typeof content === 'string') return content;
    const parts: string[] = [];
    content.forEach((b, i) => {
      if (b.type === 'text') {
        // 图片前面那行 "File: xxx" 由下面的图片一起处理
        if (content[i + 1]?.type === 'image' && /^File: /.test(b.text)) return;
        parts.push(b.text);
      } else if (b.type === 'document') {
        const title = b.title ?? `document-${i + 1}`;
        if (b.source.type === 'text') parts.push(`=== File: ${title} ===\n${b.source.data}\n=== End of ${title} ===`);
        else if (b.source.type === 'base64') {
          attachments.push({ name: title, kind: 'pdf', data: b.source.data, mime: 'application/pdf' });
          parts.push(`[Attached file: ${title}]`);
        }
      } else if (b.type === 'image' && b.source.type === 'base64') {
        const prev = content[i - 1];
        const name = prev?.type === 'text' ? prev.text.replace(/^File: /, '') : `image-${i + 1}`;
        attachments.push({ name, kind: 'image', data: b.source.data, mime: b.source.media_type });
        parts.push(`[Attached image: ${name}]`);
      }
    });
    return parts.join('\n\n');
  };

  const convo = req.messages.map((m, i) => {
    const text = render(m.content as string | Block[]);
    if (req.messages.length === 1) return text;
    return m.role === 'assistant' ? `--- Your previous reply ---\n${text}` : i === 0 ? text : `--- My follow-up ---\n${text}`;
  });
  const { $schema: _ignored, ...schema } = jsonSchemaOf(req.schema);
  const prompt = [
    req.system,
    attachments.length ? `I have attached these files to this chat: ${attachments.map((a) => a.name).join(', ')}. They are the documents referred to below.` : '',
    ...convo,
    `Reply with one JSON object and nothing else. It must match this JSON Schema; include every key, using "" or [] when something is unknown:\n${JSON.stringify(schema)}`,
  ]
    .filter(Boolean)
    .join('\n\n');
  return { prompt, attachments };
}


/** Claude 模型名;其他(比如通过网关用的 deepseek-v4.1-flash)按「只认文字」处理 */
export const isClaudeModel = (model: string) => /^claude-/i.test(model.trim());

const pdfTextCache = new Map<string, Promise<string>>();
const pdfText = (data: string) => {
  const key = `${data.length}:${data.slice(0, 64)}:${data.slice(-64)}`;
  if (!pdfTextCache.has(key)) pdfTextCache.set(key, pdfToText(base64ToBytes(data)).catch(() => ''));
  return pdfTextCache.get(key)!;
};

/** 只认文字的模型:文字资料原样放进去,PDF 在本机取出文字,图片和扫描件说明看不了 */
export async function toTextMessages(messages: Anthropic.Beta.BetaMessageParam[]): Promise<{ role: 'user' | 'assistant'; content: string }[]> {
  const out: { role: 'user' | 'assistant'; content: string }[] = [];
  for (const m of messages) {
    const role = m.role === 'assistant' ? 'assistant' : 'user';
    if (typeof m.content === 'string') {
      out.push({ role, content: m.content });
      continue;
    }
    const blocks = m.content as Block[];
    const parts: string[] = [];
    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i];
      if (b.type === 'text') {
        if (blocks[i + 1]?.type === 'image' && /^File: /.test(b.text)) continue;
        parts.push(b.text);
      } else if (b.type === 'document') {
        const title = b.title ?? `document-${i + 1}`;
        let text = '';
        if (b.source.type === 'text') text = b.source.data;
        else if (b.source.type === 'base64') text = await pdfText(b.source.data);
        parts.push(
          hasText(text) || b.source.type === 'text'
            ? `=== File: ${title} ===\n${text}\n=== End of ${title} ===`
            : `[File ${title}: a scanned PDF with no text layer. You cannot read it; ignore it.]`,
        );
      } else if (b.type === 'image') {
        const prev = blocks[i - 1];
        const name = prev?.type === 'text' ? prev.text.replace(/^File: /, '') : `image-${i + 1}`;
        parts.push(`[Image file ${name}: you cannot see images; ignore it.]`);
      }
    }
    out.push({ role, content: parts.join('\n\n') });
  }
  return out;
}

/** 只认文字的模型多半不支持结构化输出参数:把格式写进提示,回复按复制粘贴那套宽松解析,不合格再给一次机会 */
async function textOnlyStructured<S extends z.ZodTypeAny>(llm: Extract<Llm, { kind: 'api' }>, req: StructuredRequest<S>): Promise<z.infer<S>> {
  const { $schema: _ignored, ...schema } = jsonSchemaOf(req.schema);
  const formatAsk = `Reply with one JSON object and nothing else (no code fences, no explanation). It must match this JSON Schema; include every key, using "" or [] when something is unknown:\n${JSON.stringify(schema)}`;
  const messages = await toTextMessages(req.messages);
  const last = messages[messages.length - 1];
  if (last?.role === 'user') last.content = `${last.content}\n\n${formatAsk}`;
  else messages.push({ role: 'user', content: formatAsk });

  const call = async (msgs: typeof messages) => {
    const res = await llm.client.messages.create({ model: llm.model, max_tokens: req.maxTokens ?? 16000, system: req.system, messages: msgs });
    if (res.stop_reason === 'max_tokens') throw new Error(req.errors?.maxTokens ?? tr('The model output was cut off', '模型输出被截断'));
    return res.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
  };
  const first = await call(messages);
  const r1 = parseReply(first, req.schema);
  if (r1.ok) return r1.value;
  const second = await call([
    ...messages,
    { role: 'assistant', content: first || '(empty)' },
    { role: 'user', content: `That reply could not be used: ${r1.error} Reply again with the JSON object only.` },
  ]);
  const r2 = parseReply(second, req.schema);
  if (r2.ok) return r2.value;
  throw new Error(tr(`The model did not return usable JSON: ${r2.error}`, `模型没有返回可用的 JSON:${r2.error}`));
}
