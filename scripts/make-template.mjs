// 把 templates/ApplyOnce-template/ 打成 templates/ApplyOnce-template.zip(和插件里「下载空白模板」给的是同一份)
// 用法:node scripts/make-template.mjs
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipSync } from 'fflate';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'templates');
const folder = 'ApplyOnce-template';
const files = Object.fromEntries(
  readdirSync(path.join(dir, folder))
    .filter((f) => !f.startsWith('.'))
    .map((f) => [`${folder}/${f}`, new Uint8Array(readFileSync(path.join(dir, folder, f)))]),
);
writeFileSync(path.join(dir, `${folder}.zip`), zipSync(files));
console.log(`wrote templates/${folder}.zip: ${Object.keys(files).join(', ')}`);
