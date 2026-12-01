// 在本机把 PDF 里的文字取出来,给读不了 PDF 的模型(比如通过网关用的 DeepSeek)用。
// 扫描件、纯图片的 PDF 没有文字层,取出来是空的。pdf.js 比较大,用到时才加载。

let loading: Promise<typeof import('pdfjs-dist/legacy/build/pdf.mjs')> | null = null;

async function pdfjs() {
  loading ??= (async () => {
    // 不开 Web Worker:插件页面对 worker 有限制;把 worker 的处理函数挂到全局,pdf.js 会在主线程里跑
    const worker = await import('pdfjs-dist/legacy/build/pdf.worker.mjs');
    (globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = worker;
    return import('pdfjs-dist/legacy/build/pdf.mjs');
  })();
  return loading;
}

export const MAX_PDF_PAGES = 40;

/** 每页一段,页之间标出页码;超过 MAX_PDF_PAGES 页的部分不取 */
export async function pdfToText(bytes: Uint8Array): Promise<string> {
  const lib = await pdfjs();
  const task = lib.getDocument({ data: bytes.slice(), disableFontFace: true, useWorkerFetch: false });
  const doc = await task.promise;
  try {
    const pages: string[] = [];
    for (let i = 1; i <= Math.min(doc.numPages, MAX_PDF_PAGES); i++) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      let line = '';
      const lines: string[] = [];
      for (const item of content.items) {
        if (!('str' in item)) continue;
        line += item.str;
        if (item.hasEOL) {
          lines.push(line);
          line = '';
        } else if (item.str && !line.endsWith(' ')) line += ' ';
      }
      if (line.trim()) lines.push(line);
      pages.push(`--- page ${i} ---\n${lines.map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n')}`);
    }
    if (doc.numPages > MAX_PDF_PAGES) pages.push(`--- (${doc.numPages - MAX_PDF_PAGES} more pages not included) ---`);
    return pages.join('\n\n').trim();
  } finally {
    await task.destroy();
  }
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** 有没有真正的文字(扫描件只有页码标记) */
export const hasText = (t: string) => t.replace(/--- page \d+ ---/g, '').trim().length > 20;
