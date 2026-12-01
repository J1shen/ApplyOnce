import { strToU8, zipSync } from 'fflate';
import profile from '../templates/ApplyOnce-template/profile.md?raw';
import essayNotes from '../templates/ApplyOnce-template/essay-notes.md?raw';

// 空白资料模板:用户填好、把简历成绩单等放进同一个文件夹,整个压缩后上传。
// 源文件在 templates/ApplyOnce-template/,scripts/make-template.mjs 会打出同样的 zip。

export const TEMPLATE_FILES: Record<string, string> = {
  'ApplyOnce-template/profile.md': profile,
  'ApplyOnce-template/essay-notes.md': essayNotes,
};

export const templateZip = (): Uint8Array =>
  zipSync(Object.fromEntries(Object.entries(TEMPLATE_FILES).map(([name, text]) => [name, strToU8(text)])));
