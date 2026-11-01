import type { Chapter, Work } from '../types';
import { zip } from './zip';
import { partLabel, splitByParagraphs } from './chapter-split';

function safeName(text: string): string {
  return text.replace(/[\\/:*?"<>|\r\n]/g, '_').slice(0, 40) || '未命名';
}

/** 按章切分导出：每章一个纯文本文件；超出平台字数上限的长章按段落拆成多个部分 */
export function buildChapterZip(work: Work, chapters: Chapter[], limit = 0): Buffer {
  const entries: { name: string; data: Buffer }[] = [];
  for (const chapter of chapters) {
    const content = (chapter.final || chapter.draft || '').trim();
    if (!content) continue;
    const parts = splitByParagraphs(content, limit);
    parts.forEach((part, index) => {
      const suffix = parts.length > 1 ? `_${partLabel(index, parts.length)}` : '';
      const titleSuffix = parts.length > 1 ? `（${partLabel(index, parts.length)}）` : '';
      const name = `第${String(chapter.idx).padStart(3, '0')}章_${safeName(chapter.title)}${suffix}.txt`;
      const body = `第 ${chapter.idx} 章 ${chapter.title}${titleSuffix}\n\n${part}\n`;
      entries.push({ name, data: Buffer.from(body, 'utf8') });
    });
  }
  if (!entries.length) {
    entries.push({ name: '说明.txt', data: Buffer.from(`${work.title} 还没有可导出的正文。`, 'utf8') });
  }
  return zip(entries);
}
