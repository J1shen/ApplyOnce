import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { base64ToBytes, hasText, pdfToText } from '../src/pdfText';

const fx = (f: string) => path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', f);

describe('PDF 取文字', () => {
  it('成绩单:课程、累计 GPA、排名都取得到', async () => {
    const text = await pdfToText(new Uint8Array(readFileSync(fx('sample-transcript.pdf'))));
    expect(text).toMatch(/--- page 1 ---/);
    expect(text).toMatch(/Database Systems/);
    expect(text).toMatch(/Cumulative GPA: 3\.78 \/ 4\.00/);
    expect(text).toMatch(/Class rank: 12 of 180/);
    expect(hasText(text)).toBe(true);
  });

  it('推荐信:落款里的邮箱和电话', async () => {
    const text = await pdfToText(base64ToBytes(readFileSync(fx('sample-recommendation-letter.pdf')).toString('base64')));
    expect(text).toMatch(/zhou\.ming@example\.edu/);
    expect(text).toMatch(/known her for\s+three years/);
  });

  it('只有页码标记算没有文字(扫描件)', () => {
    expect(hasText('--- page 1 ---\n\n--- page 2 ---')).toBe(false);
  });
});
