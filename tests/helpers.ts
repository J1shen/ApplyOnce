import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { JSDOM } from 'jsdom';
import { scanDocument } from '../src/scanner/scan';
import type { FieldDescriptor, MappingResult } from '../src/types';

const here = path.dirname(fileURLToPath(import.meta.url));

export function loadFixture(name: string): Document {
  const html = readFileSync(path.join(here, '..', 'fixtures', name), 'utf8');
  // 不执行页面脚本:单元测试只关心 DOM 结构
  return new JSDOM(html, { url: 'https://apply.example.edu/apply' }).window.document;
}

export function scanFixture(name: string) {
  const doc = loadFixture(name);
  return { doc, fields: scanDocument(doc) };
}

export function byLabel(fields: FieldDescriptor[], label: string, nth = 0): FieldDescriptor {
  const hits = fields.filter((f) => f.label === label);
  if (!hits[nth]) throw new Error(`找不到标签为「${label}」的第 ${nth + 1} 个字段,现有:${fields.map((f) => f.label).join(' | ')}`);
  return hits[nth];
}

export function resultFor(results: MappingResult[], field: FieldDescriptor): MappingResult {
  return results.find((r) => r.fieldId === field.id)!;
}
