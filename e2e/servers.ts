import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { emptyEducation, emptyProfile, emptyRecommender } from '../src/profile/schema';

// 端到端测试用的两个本地服务:测试表单页面,和一个假的 Claude Messages API。

export async function serveFixtures(dir: string) {
  const server = http.createServer(async (req, res) => {
    try {
      const file = path.join(dir, path.basename(new URL(req.url ?? '/', 'http://x').pathname));
      const data = await readFile(file);
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(data);
    } catch {
      res.writeHead(404).end('not found');
    }
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, close: () => server.close() };
}

interface FieldIn {
  id: string;
  label: string;
}

export interface MockRequest {
  authorization: string | undefined;
  apiKey: string | undefined;
  beta: string | undefined;
  body: { model: string; fallbacks?: unknown; output_config?: { effort?: string; format?: unknown }; messages: { content: string }[] };
  fields: FieldIn[];
}

interface Block {
  type: string;
  title?: string;
  text?: string;
  cache_control?: unknown;
}

function reply(res: http.ServerResponse, model: string, payload: unknown) {
  res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
  res.end(
    JSON.stringify({
      id: 'msg_test',
      type: 'message',
      role: 'assistant',
      model,
      content: [{ type: 'text', text: JSON.stringify(payload) }],
      stop_reason: 'end_turn',
      stop_sequence: null,
      usage: { input_tokens: 10, output_tokens: 10 },
    }),
  );
}

/** 假 AI:Hometown → 出生城市,"How did you hear" → 需本人回答,其余跳过;问答题按资料文件名起草 */
export async function mockAnthropic() {
  const requests: MockRequest[] = [];
  const suggestRequests: { content: Block[]; messages: { role: string; content: unknown }[] }[] = [];
  const extractRequests: { content: Block[] }[] = [];
  const openaiRequests: { authorization: string | undefined; body: Record<string, any> }[] = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      if (req.method === 'OPTIONS') {
        res.writeHead(204, {
          'access-control-allow-origin': '*',
          'access-control-allow-headers': '*',
          'access-control-allow-methods': 'POST, OPTIONS',
        });
        res.end();
        return;
      }
      const body = JSON.parse(raw);
      // 模拟忙碌的网关:立刻返回 429
      if (req.headers['authorization'] === 'Bearer busy-token') {
        res.writeHead(429, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
        res.end(JSON.stringify({ type: 'error', error: { type: 'rate_limit_error', message: "your session's Claude account is momentarily busy" } }));
        return;
      }
      // 模拟慢网关:2.5 秒后才回复(测试连接时用)
      if (req.headers['authorization'] === 'Bearer slow-token') {
        setTimeout(() => {
          res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
          res.end(
            JSON.stringify({
              id: 'msg_slow',
              type: 'message',
              role: 'assistant',
              model: body.model,
              content: [{ type: 'text', text: '正常' }],
              stop_reason: 'end_turn',
              stop_sequence: null,
              usage: { input_tokens: 5, output_tokens: 2 },
            }),
          );
        }, 2500);
        return;
      }
      // OpenAI Responses API:测试连接回 "正常";识别字段时 Hometown → 出生城市
      if (req.url?.endsWith('/responses')) {
        openaiRequests.push({ authorization: req.headers['authorization'] as string | undefined, body });
        const send = (text: string) => {
          res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
          res.end(JSON.stringify({ id: 'resp_test', object: 'response', model: body.model, status: 'completed', output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }] }));
        };
        if (typeof body.input === 'string') return send('正常');
        const text = (body.input[0].content as { type: string; text?: string }[]).find((c) => c.type === 'input_text')?.text ?? '{}';
        const fields: FieldIn[] = JSON.parse(text).fields ?? [];
        const mappings = fields.map((f) =>
          f.label === 'Hometown'
            ? { fieldId: f.id, action: 'fill', profilePath: 'personal.cityOfBirth', format: 'raw', optionValue: null, confidence: 'high', reason: 'GPT:家乡即出生城市' }
            : { fieldId: f.id, action: 'skip', profilePath: null, format: null, optionValue: null, confidence: 'low', reason: '档案里没有' },
        );
        return send(JSON.stringify({ mappings }));
      }
      // 资料提取:按文件名给出固定结果(两次请求:档案主体 / 推荐人和紧急联系人)
      if (typeof body.system === 'string' && body.system.startsWith('You extract')) {
        // 只认文字的模型(DeepSeek 等)发来的是一整段文字:文件名在 "=== File: x ===" 里
        const raw = body.messages[0].content as Block[] | string;
        const content: Block[] = typeof raw === 'string' ? [{ type: 'text', text: raw }] : raw;
        extractRequests.push({ content });
        const titles =
          typeof raw === 'string'
            ? [...raw.matchAll(/=== File: (.+?) ===\n/g)].map((m) => m[1])
            : content.flatMap((b, i) =>
                b.type === 'document' ? [b.title!] : b.type === 'image' ? [String(content[i - 1]?.text ?? '').replace(/^File: /, '')] : [],
              );
        const ask = String(content.at(-1)?.text ?? '');
        const p = emptyProfile();
        // 单独要推荐人的请求(分两次的退路);一次要全部时下面返回合并的结果
        if (/referees/.test(ask) && !/profile fields/.test(ask)) {
          reply(res, body.model, {
            recommenders: [{ ...emptyRecommender(), salutation: 'Prof.', firstName: 'Ming', lastName: 'Zhou', email: 'zhou.ming@example.edu', yearsKnown: '3' }],
            nextOfKin: { ...p.nextOfKin, firstName: 'Guoqiang', lastName: 'Lin', relationship: 'Father', phone: '+86 139 0000 5678' },
          });
          return;
        }
        reply(res, body.model, {
          recommenders: [{ ...emptyRecommender(), salutation: 'Prof.', firstName: 'Ming', lastName: 'Zhou', email: 'zhou.ming@example.edu', yearsKnown: '3' }],
          nextOfKin: { ...p.nextOfKin, firstName: 'Guoqiang', lastName: 'Lin', relationship: 'Father', phone: '+86 139 0000 5678' },
          personal: { ...p.personal, firstName: 'Yutong', lastName: 'Lin', passportName: 'LIN Yutong', email: 'lin.yutong@example.com' },
          address: { ...p.address, city: 'Chengdu', country: 'China' },
          education: [
            { ...emptyEducation(), institution: 'Sichuan University', degree: 'Bachelor of Engineering in Software Engineering', gpa: '3.78', gpaScale: '4.0', rank: '12/180' },
          ],
          tests: [{ test: 'toefl', total: '105', reading: '28', listening: '27', speaking: '24', writing: '26', verbal: '', quant: '', date: '2024-09-21', registrationNumber: '' }],
          experience: [],
          documents: titles.map((title) => ({ title, type: /toefl/i.test(title) ? 'test_report' : /transcript/i.test(title) ? 'transcript' : /recommendation/i.test(title) ? 'recommendation' : /notes/i.test(title) ? 'essay' : 'resume' })),
          notes: [],
        });
        return;
      }
      // 问答草稿:内容是资料文档 + 档案 + 问题组成的数组
      if (Array.isArray(body.messages[0].content)) {
        const content = body.messages[0].content as Block[];
        const messages = body.messages as { role: string; content: unknown }[];
        suggestRequests.push({ content, messages });
        const docs = content.filter((b) => b.type === 'document').map((b) => b.title);
        // 改写:回显最新一条要求,方便测试核对
        if (messages.length > 1) {
          const ask = String(messages.at(-1)!.content).match(/<request>\n([\s\S]*?)\n<\/request>/)?.[1] ?? '';
          reply(res, body.model, { answer: `Revised (round ${(messages.length - 1) / 2}): ${ask}`, basis: '按你的要求改写', missing: [] });
          return;
        }
        reply(res, body.model, {
          answer: `My interest in reliable machine learning comes from the projects in ${docs.join(' and ')}. [add: why this programme]`,
          basis: `用了 ${docs.join('、')}`,
          missing: ['为什么选这个项目'],
        });
        return;
      }
      const payload = JSON.parse(body.messages[0].content);
      const fields: FieldIn[] = payload.fields;
      requests.push({
        authorization: req.headers['authorization'] as string | undefined,
        apiKey: req.headers['x-api-key'] as string | undefined,
        beta: req.headers['anthropic-beta'] as string | undefined,
        body,
        fields,
      });
      const mappings = fields.map((f) => {
        const base = { fieldId: f.id, format: null, optionValue: null, confidence: 'high', reason: '测试' };
        if (f.label === 'Hometown') return { ...base, action: 'fill', profilePath: 'personal.cityOfBirth', format: 'raw', reason: '家乡即出生城市' };
        if (/hear about/i.test(f.label)) return { ...base, action: 'needs_user', profilePath: null, reason: '需要本人回答' };
        return { ...base, action: 'skip', profilePath: null, reason: '档案里没有' };
      });
      reply(res, body.model, { mappings });
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, requests, suggestRequests, extractRequests, openaiRequests, close: () => server.close() };
}
