import type { Chapter, Work } from '../types';
import { convertScript, type ScriptMode } from './script';

export interface CommentExportRow {
  chapter_id: number;
  parent_id: number | null;
  paragraph_index: number;
  quote: string;
  content: string;
  resolved: number;
  created_at: string;
  author: string;
}

/**
 * 批注导出为 Markdown：按章节、段落顺序列出，回复用引用缩进。
 * 段落号按界面口径从 1 开始；繁简转换同时作用于原文摘录与批注正文。
 */
export function buildCommentsMarkdown(
  work: Work,
  chapters: Chapter[],
  rows: CommentExportRow[],
  script: ScriptMode = 'original'
): string {
  const allowed = new Map(chapters.map((c) => [c.id, c]));
  const list = rows.filter((r) => allowed.has(r.chapter_id));
  const lines: string[] = [`# 《${work.title}》批注`, ''];
  if (!list.length) {
    lines.push('这部作品还没有批注。');
  } else {
    const open = list.filter((r) => !r.resolved).length;
    lines.push(`> 共 ${list.length} 条批注，未解决 ${open} 条，已解决 ${list.length - open} 条。`, '');
    let currentChapter = -1;
    for (const r of list) {
      if (r.chapter_id !== currentChapter) {
        currentChapter = r.chapter_id;
        const ch = allowed.get(r.chapter_id)!;
        lines.push(`## 第 ${ch.idx} 章 ${ch.title}`, '');
      }
      const indent = r.parent_id ? '> ' : '';
      const quote = convertScript(r.quote.replace(/\s+/g, ' ').trim(), script);
      const content = convertScript(r.content.replace(/\s+/g, ' ').trim(), script);
      const status = r.resolved ? '已解决' : '未解决';
      lines.push(
        `${indent}- **第 ${r.paragraph_index + 1} 段** · ${status} · ${r.author} · ${r.created_at}`,
        quote ? `${indent}  > 原文：${quote.slice(0, 160)}` : '',
        `${indent}  ${content}`,
        ''
      );
    }
  }
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
}
