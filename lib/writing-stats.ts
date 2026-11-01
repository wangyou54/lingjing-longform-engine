import { getDb } from './db';
import type { Chapter } from './types';
import { countWords, localDate } from './utils';

export interface WritingDay {
  date: string;
  label: string;
  words: number;
}

export interface WritingStats {
  totalWords: number;
  finalWords: number;
  draftWords: number;
  totalChapters: number;
  finalChapters: number;
  avgWords: number;
  versions: number;
  todayWords: number;
  weekWords: number;
  bestDay: number;
  streak: number;
  activeDays: number;
  days: WritingDay[];
}

/**
 * 近 14 日写作量按版本净增量统计：同一章的相邻版本只计正增长，避免重写/回滚造成虚高。
 */
export function writingStats(workId: number): WritingStats {
  const db = getDb();
  const chapters = db.prepare(`SELECT * FROM chapters WHERE work_id = ? ORDER BY idx`).all(workId) as Chapter[];
  const versions = db
    .prepare(
      `SELECT v.chapter_id, v.content, v.created_at
       FROM chapter_versions v JOIN chapters c ON c.id = v.chapter_id
       WHERE c.work_id = ? ORDER BY v.chapter_id, v.id`
    )
    .all(workId) as { chapter_id: number; content: string; created_at: string }[];

  const byDay = new Map<string, number>();
  const lastWords = new Map<number, number>();
  for (const version of versions) {
    const words = countWords(version.content);
    const prev = lastWords.get(version.chapter_id) || 0;
    const delta = Math.max(0, words - prev);
    lastWords.set(version.chapter_id, words);
    const day = version.created_at.slice(0, 10);
    byDay.set(day, (byDay.get(day) || 0) + delta);
  }

  const days: WritingDay[] = [];
  for (let i = 13; i >= 0; i--) {
    const date = localDate(-i);
    days.push({
      date,
      label: Number(date.slice(5, 7)) + '月' + Number(date.slice(8, 10)) + '日',
      words: byDay.get(date) || 0,
    });
  }

  let streak = 0;
  for (let i = days.length - 1; i >= 0; i--) {
    if (days[i].words > 0) streak++;
    else break;
  }

  const totalWords = chapters.reduce((sum, c) => sum + Number(c.word_count || 0), 0);
  const finalWords = chapters
    .filter((c) => c.status === 'final')
    .reduce((sum, c) => sum + countWords(c.final || c.draft || ''), 0);
  const withContent = chapters.filter((c) => (c.final || c.draft || '').trim().length > 0);
  const today = localDate();
  const todayWords = byDay.get(today) || 0;
  const weekDays = days.slice(-7);
  const weekWords = weekDays.reduce((sum, d) => sum + d.words, 0);

  return {
    totalWords,
    finalWords,
    draftWords: Math.max(0, totalWords - finalWords),
    totalChapters: chapters.length,
    finalChapters: chapters.filter((c) => c.status === 'final').length,
    avgWords: withContent.length ? Math.round(totalWords / withContent.length) : 0,
    versions: versions.length,
    todayWords,
    weekWords,
    bestDay: Math.max(0, ...days.map((d) => d.words)),
    streak,
    activeDays: days.filter((d) => d.words > 0).length,
    days,
  };
}
