import { countWords } from '../utils';

/** 主流平台的单章字数上限（用于导出时切分超长章节） */
export const PLATFORM_WORD_LIMITS: Record<string, number> = {
  起点中文网: 4000,
  番茄小说: 3000,
  晋江文学城: 5000,
};

export function platformLimit(platform?: string | null): number {
  return PLATFORM_WORD_LIMITS[platform || ''] ?? 0;
}

/** 按段落边界把正文切成不超过 limit 字的多段；limit <= 0 时原样返回 */
export function splitByParagraphs(content: string, limit: number): string[] {
  if (limit <= 0) return [content];
  const paragraphs = content
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (!paragraphs.length) return [content];

  const parts: string[] = [];
  let current: string[] = [];
  let words = 0;
  for (const paragraph of paragraphs) {
    const count = countWords(paragraph);
    if (current.length && words + count > limit) {
      parts.push(current.join('\n\n'));
      current = [];
      words = 0;
    }
    current.push(paragraph);
    words += count;
  }
  if (current.length) parts.push(current.join('\n\n'));
  return parts.length ? parts : [content];
}

/** 多段时的后缀：两段用上下，三段用上中下，更多用序号 */
export function partLabel(index: number, total: number): string {
  if (total === 2) return index === 0 ? '上' : '下';
  if (total === 3) return ['上', '中', '下'][index];
  return String(index + 1);
}
