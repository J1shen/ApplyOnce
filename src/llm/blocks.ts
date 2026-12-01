import type Anthropic from '@anthropic-ai/sdk';
import type { Material } from '../materials';

type ImageMime = 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp';

/** 资料转成请求内容:PDF 和文字用 document(标题是文件名),图片前面加一行文件名,方便模型按文件名指代 */
export function materialBlocks(files: Material[]): Anthropic.Beta.BetaContentBlockParam[] {
  return files.flatMap((m): Anthropic.Beta.BetaContentBlockParam[] => {
    if (m.kind === 'image') {
      return [
        { type: 'text', text: `File: ${m.name}` },
        { type: 'image', source: { type: 'base64', media_type: (m.mime ?? 'image/png') as ImageMime, data: m.data } },
      ];
    }
    return [
      {
        type: 'document',
        title: m.name,
        context: "The applicant's own material",
        source: m.kind === 'pdf' ? { type: 'base64', media_type: 'application/pdf', data: m.data } : { type: 'text', media_type: 'text/plain', data: m.data },
      },
    ];
  });
}
