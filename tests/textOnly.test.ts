import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type Anthropic from '@anthropic-ai/sdk';
import { askStructured, isClaudeModel, toTextMessages } from '../src/llm/structured';
import { SuggestionSchema } from '../src/llm/suggest';

const pdf = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'sample-transcript.pdf')).toString('base64');

describe('只认文字的模型(网关上的 DeepSeek 等)', () => {
  it('按模型名区分', () => {
    expect(isClaudeModel('claude-opus-5-5')).toBe(true);
    expect(isClaudeModel('deepseek-v4.1-flash')).toBe(false);
  });

  it('PDF 在本机取文字,文字资料原样放,图片说明看不了', async () => {
    const [m] = await toTextMessages([
      {
        role: 'user',
        content: [
          { type: 'document', title: 'transcript.pdf', source: { type: 'base64', media_type: 'application/pdf', data: pdf } },
          { type: 'document', title: 'notes.md', source: { type: 'text', media_type: 'text/plain', data: 'I like data systems.' } },
          { type: 'text', text: 'File: TOEFL.png' },
          { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBO' } },
          { type: 'text', text: 'Extract.' },
        ],
      },
    ]);
    expect(m.content).toMatch(/=== File: transcript\.pdf ===[\s\S]*Cumulative GPA: 3\.78/);
    expect(m.content).toContain('=== File: notes.md ===\nI like data systems.');
    expect(m.content).toContain('[Image file TOEFL.png: you cannot see images; ignore it.]');
    expect(m.content).not.toContain('File: TOEFL.png\n');
  });

  it('不发结构化输出参数,格式写进提示;回复不合格时带着原因再要一次', async () => {
    const calls: Record<string, any>[] = [];
    const replies = ['Sure, here you go: the answer is great', '```json\n{"answer":"OK","basis":"b","missing":[]}\n```'];
    const client = {
      messages: {
        create: async (p: Record<string, any>) => {
          calls.push(p);
          return { stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '...' }, { type: 'text', text: replies.shift() }] };
        },
      },
    } as unknown as Anthropic;
    const out = await askStructured(
      { kind: 'api', client, model: 'deepseek-v4.1-flash', effort: 'medium' },
      { title: 'T', system: 'SYS', messages: [{ role: 'user', content: 'Question' }], schema: SuggestionSchema },
    );
    expect(out).toEqual({ answer: 'OK', basis: 'b', missing: [] });
    expect(calls).toHaveLength(2);
    expect(calls[0].output_config).toBeUndefined();
    expect(calls[0].system).toBe('SYS');
    expect(calls[0].messages[0].content).toMatch(/Question[\s\S]*JSON Schema[\s\S]*"answer"/);
    expect(calls[1].messages.at(-1).content).toMatch(/could not be used/);
  });
});
