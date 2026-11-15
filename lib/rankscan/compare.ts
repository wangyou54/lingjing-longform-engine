/**
 * 热榜风向 · 快照对比。
 *
 * 名次「升降 / 新上榜 / 掉出榜」的粒度是 6 小时一轮：拿最近一份「已满一轮」的
 * 快照做基准，同一轮里反复刷新不制造假波动（照 WriterX Hermes 的 SNAPSHOT_ROUND_MS 设计）。
 */

import type { DroppedBook, RankBook } from './types';

/** 快照轮次间隔：6 小时 */
export const SNAPSHOT_ROUND_MS = 6 * 60 * 60 * 1000;

/** 认书的键：有链接按链接，否则书名|作者（跨快照对齐同一本书） */
export function bookKeyOf(book: { title: string; author: string; link?: string }): string {
  const link = (book.link || '').trim();
  if (link) return link;
  return `${(book.title || '').trim()}|${(book.author || '').trim()}`;
}

export interface CompareResult {
  /** 对比过之后的书目（prevRank/isNew 已填） */
  items: RankBook[];
  /** 掉出榜的书（上一轮在、这一轮不在） */
  dropped: DroppedBook[];
  /** 是否真的做了对比（false = 没有可用基准） */
  compared: boolean;
}

interface BaseSnapshot {
  books: { rank: number; title: string; author: string; link?: string }[];
  takenAt: number;
}

/**
 * 与基准快照对比。`now` 与基准时间相差不足一轮时，调用方应跳过对比
 * （用 compareWithBase 显式传基准；本函数按时间过滤）。
 */
export function compareWithBase(
  current: { title: string; author: string; link?: string; votes?: number; words?: number }[],
  base: BaseSnapshot | null
): CompareResult {
  if (!base || !Array.isArray(base.books) || base.books.length === 0) {
    return {
      items: current.map((b, i) => ({ ...b, rank: i + 1, prevRank: null, isNew: false }) as RankBook),
      dropped: [],
      compared: false,
    };
  }
  const prevRank = new Map<string, number>();
  for (const row of base.books) prevRank.set(bookKeyOf(row), row.rank);
  const currentKeys = new Set(current.map((b) => bookKeyOf(b)));
  const dropped: DroppedBook[] = base.books
    .filter((row) => row.rank <= current.length && !currentKeys.has(bookKeyOf(row)))
    .map((row) => ({ title: row.title, author: row.author, prevRank: row.rank }));
  const items = current.map((b, i) => {
    const prev = prevRank.get(bookKeyOf(b));
    return { ...b, rank: i + 1, prevRank: prev ?? null, isNew: prev === undefined } as RankBook;
  });
  return { items, dropped, compared: true };
}

/** 从历史快照里选基准：最近一份 takenAt 距 now ≥ SNAPSHOT_ROUND_MS 的 */
export function pickBase(history: { booksJson: string; createdAtMs: number }[], now: number): BaseSnapshot | null {
  for (const snap of history) {
    if (now - snap.createdAtMs < SNAPSHOT_ROUND_MS) continue;
    try {
      const books = JSON.parse(snap.booksJson) as BaseSnapshot['books'];
      if (Array.isArray(books) && books.length) {
        return { books, takenAt: snap.createdAtMs };
      }
    } catch {
      // 坏快照跳过，看更早的
    }
  }
  return null;
}
