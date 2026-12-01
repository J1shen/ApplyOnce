import { unzipSync } from 'fflate';
import { tr } from './i18n';

// 申请资料库:简历、成绩单、语言成绩、证书、文书草稿、补充说明等。只存在本机。
// 上传时发给 AI 提取档案信息;点「AI 建议」时,标了「写问答时用」的资料会随问题一起发给 AI。

export const DOC_TYPES = ['resume', 'transcript', 'test_report', 'certificate', 'identity', 'essay', 'recommendation', 'other'] as const;
export type DocType = (typeof DOC_TYPES)[number];

/** 文件类型的显示名,跟随当前界面语言 */
export const docTypeLabels = (): Record<DocType, string> => ({
  resume: tr('Resume', '简历'),
  transcript: tr('Transcript', '成绩单'),
  test_report: tr('Test scores', '考试成绩'),
  certificate: tr('Certificate', '证书'),
  identity: tr('ID document', '证件'),
  essay: tr('Essay', '文书'),
  recommendation: tr('Recommendation letter', '推荐信'),
  other: tr('Other', '其他'),
});

/** 写问答用不上、或者不该到处发的资料:默认不随「AI 建议」发送。推荐信一般是保密的,也不拿来写文书 */
const NOT_FOR_DRAFTS = new Set<DocType>(['identity', 'test_report', 'certificate', 'recommendation']);
export const defaultForDrafts = (t: DocType) => !NOT_FOR_DRAFTS.has(t);

export interface Material {
  id: string;
  name: string;
  /** pdf、image 存 base64;text 存原文(Word 文件会先转成文字) */
  kind: 'pdf' | 'text' | 'image';
  data: string;
  /** 图片的类型,如 image/png */
  mime?: string;
  /** 原始文件字节数 */
  size: number;
  addedAt: number;
  /** AI 识别出的文件类型 */
  docType?: DocType;
  /** 点「AI 建议」时是否带上这份资料 */
  forDrafts?: boolean;
}

export interface Materials {
  files: Material[];
  /** 自由填写的要点,可以用中文:申请动机、职业规划、想强调的经历… */
  notes: string;
}

export const emptyMaterials = (): Materials => ({ files: [], notes: '' });

/** 单个文件和总量上限:Claude 接口单次请求最大 32MB,base64 会变大三分之一;单张图片接口上限 5MB */
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_TOTAL_BYTES = 20 * 1024 * 1024;

const IMAGE_MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };

export const ACCEPT = '.pdf,.txt,.md,.markdown,.docx,.png,.jpg,.jpeg,.gif,.webp,.zip';

const ext = (name: string) => name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? '';
const baseName = (p: string) => p.split('/').pop() ?? p;

export function materialKind(file: { name: string; type: string }): Material['kind'] | null {
  const e = ext(file.name);
  if (file.type === 'application/pdf' || e === 'pdf') return 'pdf';
  if (IMAGE_MIME[e] || /^image\/(png|jpeg|gif|webp)$/.test(file.type)) return 'image';
  if (file.type.startsWith('text/') || ['txt', 'md', 'markdown', 'docx'].includes(e)) return 'text';
  return null;
}

export function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

const XML_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** Word(.docx)转纯文字:段落换行,表格单元格用制表符隔开 */
export function docxToText(bytes: Uint8Array): string {
  const files = unzipSync(bytes, { filter: (f) => f.name === 'word/document.xml' });
  const xml = files['word/document.xml'];
  if (!xml) throw new Error(tr('Not a valid Word file', '不是有效的 Word 文件'));
  return new TextDecoder()
    .decode(xml)
    .replace(/<w:tab\/>/g, '\t')
    .replace(/<w:br[^>]*\/>/g, '\n')
    .replace(/<\/w:tc>/g, '\t')
    .replace(/<\/w:p>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(amp|lt|gt|quot|apos);/g, (_, e: string) => XML_ENTITIES[e])
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export interface IncomingFile {
  name: string;
  type: string;
  bytes: Uint8Array;
}

export interface Skipped {
  name: string;
  reason: string;
}

/** 压缩包里 macOS 自动加的文件、隐藏文件、文件夹 */
const junk = (p: string) => p.endsWith('/') || p.startsWith('__MACOSX/') || baseName(p).startsWith('.');

/** 把上传的文件(含 zip 里的)转成资料条目;不支持的格式和超出大小的列进 skipped */
export function intake(files: IncomingFile[], newId: () => string, now = Date.now()): { materials: Material[]; skipped: Skipped[] } {
  const materials: Material[] = [];
  const skipped: Skipped[] = [];
  const add = (f: IncomingFile, inZip: boolean) => {
    const e = ext(f.name);
    if (e === 'zip') {
      if (inZip) return skipped.push({ name: f.name, reason: tr('Unpack zip files inside the zip first', '压缩包里的压缩包请先解开') });
      let entries: Record<string, Uint8Array>;
      try {
        entries = unzipSync(f.bytes, { filter: (x) => !junk(x.name) });
      } catch {
        return skipped.push({ name: f.name, reason: tr("Can't open the zip (it may be damaged or password-protected)", '压缩包打不开(可能损坏或加了密码)') });
      }
      for (const [p, bytes] of Object.entries(entries)) add({ name: baseName(p), type: '', bytes }, true);
      return;
    }
    if (e === 'heic' || e === 'heif') return skipped.push({ name: f.name, reason: tr('Convert iPhone HEIC photos to JPG or PNG first', 'iPhone 的 HEIC 照片请先转成 JPG 或 PNG') });
    if (e === 'doc') return skipped.push({ name: f.name, reason: tr('Save old Word files (.doc) as .docx or PDF first', '旧版 Word(.doc)请另存为 .docx 或 PDF') });
    const kind = materialKind(f);
    if (!kind) return skipped.push({ name: f.name, reason: tr('Unsupported format (supported: PDF, images, Word, TXT, Markdown, zip)', '不支持这种格式(支持 PDF、图片、Word、TXT、Markdown、zip)') });
    if (f.bytes.length > MAX_FILE_BYTES) return skipped.push({ name: f.name, reason: tr(`Larger than ${formatBytes(MAX_FILE_BYTES)}`, `超过 ${formatBytes(MAX_FILE_BYTES)}`) });
    if (kind === 'image' && f.bytes.length > MAX_IMAGE_BYTES) return skipped.push({ name: f.name, reason: tr(`Image larger than ${formatBytes(MAX_IMAGE_BYTES)}`, `图片超过 ${formatBytes(MAX_IMAGE_BYTES)}`) });
    let data: string;
    try {
      data = kind === 'text' ? (e === 'docx' ? docxToText(f.bytes) : new TextDecoder().decode(f.bytes)) : toBase64(f.bytes);
    } catch (err) {
      return skipped.push({ name: f.name, reason: err instanceof Error ? err.message : tr("Couldn't read the content", '读不出内容') });
    }
    if (kind === 'text' && !data.trim()) return skipped.push({ name: f.name, reason: tr('The file is empty', '文件是空的') });
    materials.push({
      id: newId(),
      name: f.name,
      kind,
      data,
      ...(kind === 'image' ? { mime: IMAGE_MIME[e] ?? f.type } : {}),
      size: f.bytes.length,
      addedAt: now,
    });
  };
  for (const f of files) add(f, false);
  return { materials, skipped };
}

export function normalizeMaterials(x: unknown): Materials {
  const m = (x ?? {}) as Partial<Materials>;
  const files = Array.isArray(m.files)
    ? m.files.filter((f): f is Material => !!f && typeof f.data === 'string' && ['pdf', 'text', 'image'].includes(f.kind))
    : [];
  return { files, notes: typeof m.notes === 'string' ? m.notes : '' };
}

/** 把改写时补充的信息追加到补充说明里,以后别的问题也能用 */
export function appendNote(notes: string, text: string): string {
  const line = `- ${text.trim().replace(/\s*\n\s*/g, ' ')}`;
  return notes.trim() ? `${notes.trimEnd()}\n${line}` : line;
}

export const totalBytes = (m: { files: Material[] }) => m.files.reduce((n, f) => n + f.size, 0);

/** 写问答时带上哪些资料:没识别类型的默认带 */
export const draftMaterials = (m: Materials) => m.files.filter((f) => f.forDrafts ?? (f.docType ? defaultForDrafts(f.docType) : true));

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
