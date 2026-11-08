import { countWords } from '../utils';

/**
 * TXT / Word 批量建章的切分规则。
 *
 * 只按「章节标题行」切分，规则用正则表达式的多行模式；默认覆盖常见网文标题：
 * - 第 1 章 / 第1章 / 第 一回 / 第三节 / 第 12 篇
 * - Chapter 12
 * 标题行之后到下一个标题行之前的所有内容，就是该章正文。
 */

export const DEFAULT_CHAPTER_PATTERN =
  '^[\\t ]*(第[\\s\\t]*[0-9０-９一二三四五六七八九十百千零〇两]+[\\s\\t]*[章回节篇][^\\n]*|Chapter[ \\t]+[0-9]+[^\\n]*)[\\t ]*$';

/** 单次导入上限：超过时提示先拆分文件，避免一次写入几百章把页面与库都拖垮 */
export const MAX_IMPORT_CHAPTERS = 400;

export interface ParsedChapter {
  title: string;
  content: string;
  words: number;
}

export interface ParseResult {
  chapters: ParsedChapter[];
  /** 第一个标题之前被忽略的字数（前言、版权声明等） */
  ignoredChars: number;
  pattern: string;
}

export function normalizePattern(input?: string | null) {
  const value = (input || '').trim();
  return value || DEFAULT_CHAPTER_PATTERN;
}

/** 校验用户输入的正则，返回可读错误 */
export function validatePattern(pattern: string) {
  try {
    new RegExp(pattern, 'gmi');
    return null;
  } catch (e) {
    return `切分规则不是合法的正则表达式：${e instanceof Error ? e.message : '无法解析'}`;
  }
}

/**
 * 按章节标题切分正文。
 * 标题行识别不到时抛错，让用户在预览里调整规则，而不是把整本书塞成一章。
 */
export function parseChapters(rawText: string, patternInput?: string | null): ParseResult {
  const pattern = normalizePattern(patternInput);
  const invalid = validatePattern(pattern);
  if (invalid) throw new Error(invalid);

  const text = (rawText || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (!text.trim()) throw new Error('文件内容为空');

  const re = new RegExp(pattern, 'gmi');
  const heads = [...text.matchAll(re)].filter((m) => m.index !== undefined && m[0].trim().length > 0);
  if (!heads.length) throw new Error('没有识别到章节标题，请调整切分规则或确认文件格式');
  if (heads.length > MAX_IMPORT_CHAPTERS) {
    throw new Error(`识别到 ${heads.length} 个章节标题，超过单次 ${MAX_IMPORT_CHAPTERS} 章上限，请先拆分文件`);
  }

  const chapters: ParsedChapter[] = [];
  for (let i = 0; i < heads.length; i++) {
    const head = heads[i];
    const start = head.index!;
    const headEnd = start + head[0].length;
    const end = i + 1 < heads.length ? heads[i + 1].index! : text.length;
    const title = head[0].trim().replace(/\s+/g, ' ');
    const content = text.slice(headEnd, end).replace(/^\n+/, '').replace(/\s+$/, '');
    chapters.push({ title, content, words: countWords(content) });
  }

  const ignoredChars = countWords(text.slice(0, heads[0].index!));
  return { chapters, ignoredChars, pattern };
}
