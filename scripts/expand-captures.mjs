// 把 fixtures/captures/*.src.html(真实网申页面结构,下拉选项单独存放)展开成可直接测试的 fixtures/nus-real-*.html。
// 用法:node scripts/expand-captures.mjs
//
// 选项来源:<select data-ao-opts="名字">,先找同一文件里的 <template data-ao-set="名字">,再找 captures/sets/名字.txt。
// 每行一个选项:"文字<TAB>值",没有值就是值等于文字,值为 # 的是原页面上的随机编号(换成 名字-序号)。
// 指令:@from 另一个列表 / @remove 文字 / @rename 旧 => 新 / @range 起 止 [pad2] / @sort
// data-ao-sel="序号" 或 data-ao-value="值" 表示页面打开时已选中的选项(Slate 的地址国家默认是 Singapore)。

import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures');
const capDir = path.join(root, 'captures');

function parseSet(name, text, local) {
  let lines = text.split('\n');
  if (lines.length > 1 && lines[lines.length - 1] === '') lines = lines.slice(0, -1);
  let entries = [];
  for (const line of lines) {
    if (line.startsWith('@from ')) entries = loadSet(line.slice(6).trim(), local).map((e) => [...e]);
    else if (line.startsWith('@remove ')) {
      const t = line.slice(8);
      entries = entries.filter(([text]) => text !== t);
    } else if (line === '@remove') entries = entries.filter(([text]) => text !== '');
    else if (line.startsWith('@rename ')) {
      const [from, to] = line.slice(8).split(' => ');
      for (const e of entries) if (e[0] === from) e[0] = to;
    } else if (line.startsWith('@range ')) {
      const [a, b, pad] = line.slice(7).trim().split(/\s+/);
      const step = Number(b) >= Number(a) ? 1 : -1;
      for (let n = Number(a); step > 0 ? n <= Number(b) : n >= Number(b); n += step) {
        entries.push([String(n), pad === 'pad2' ? String(n).padStart(2, '0') : String(n)]);
      }
    } else if (line === '@sort') {
      const blank = entries.filter(([t]) => t === '');
      entries = [...blank, ...entries.filter(([t]) => t !== '').sort((x, y) => x[0].localeCompare(y[0], 'en'))];
    } else {
      const tab = line.indexOf('\t');
      entries.push(tab < 0 ? [line, line] : [line.slice(0, tab), line.slice(tab + 1)]);
    }
  }
  return entries.map(([t, v], i) => [t, v === '#' ? `${name}-${i}` : v]);
}

function loadSet(name, local) {
  if (local.has(name)) return parseSet(name, local.get(name), local);
  return parseSet(name, readFileSync(path.join(capDir, 'sets', `${name}.txt`), 'utf8'), local);
}

for (const file of readdirSync(capDir).filter((f) => f.endsWith('.src.html'))) {
  const dom = new JSDOM(readFileSync(path.join(capDir, file), 'utf8'));
  const doc = dom.window.document;
  const local = new Map();
  doc.querySelectorAll('template[data-ao-set]').forEach((t) => {
    local.set(t.getAttribute('data-ao-set'), t.content.textContent);
    t.remove();
  });
  doc.querySelectorAll('select[data-ao-opts]').forEach((sel) => {
    const entries = loadSet(sel.getAttribute('data-ao-opts'), local);
    const selIdx = sel.getAttribute('data-ao-sel');
    const selVal = sel.getAttribute('data-ao-value');
    entries.forEach(([text, value], i) => {
      const o = doc.createElement('option');
      o.value = value;
      o.textContent = text;
      if ((selIdx !== null && Number(selIdx) === i) || (selVal !== null && selVal === value)) o.setAttribute('selected', 'selected');
      sel.append(o);
    });
    for (const a of ['data-ao-opts', 'data-ao-sel', 'data-ao-value']) sel.removeAttribute(a);
  });
  // Slate 的样式表里 .hidden 是 display:none;条件题、隐藏字段都靠它
  const style = doc.createElement('style');
  style.textContent = '.hidden { display: none; }';
  doc.head.append(style);
  const out = path.join(root, file.replace(/^nus-/, 'nus-real-').replace('.src.html', '.html'));
  writeFileSync(out, '<!doctype html>\n' + doc.documentElement.outerHTML + '\n');
  console.log(`${path.relative(root, out)}: ${doc.querySelectorAll('select').length} 个下拉,${doc.querySelectorAll('option').length} 个选项`);
}
