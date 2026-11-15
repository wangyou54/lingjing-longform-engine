'use server';

import { revalidatePath } from 'next/cache';
import { getCurrentUser } from '../auth';
import { importParsedBooks } from '../insights';
import {
  deleteListSnapshots,
  latestSnapshot,
  listSourceViews,
  recentLists,
  trendOf,
  type SnapshotBook,
} from '../rankscan/store';
import type { RankSourceView } from '../rankscan/types';

async function user() {
  const u = await getCurrentUser();
  if (!u) throw new Error('请先登录');
  return u;
}

function fail(e: unknown, fallback: string) {
  return { ok: false as const, error: e instanceof Error ? e.message : fallback };
}

/** 平台/榜单视图（不含网址、选择器、UA 等抓取细节） */
export async function listRankSourcesAction(): Promise<{ ok: true; items: RankSourceView[] } | { ok: false; error: string }> {
  try {
    await user();
    return { ok: true, items: listSourceViews() };
  } catch (e) {
    return fail(e, '读取榜单来源失败');
  }
}

/** 最近看过的榜（每榜最新一份快照） */
export async function recentRankListsAction() {
  try {
    const u = await user();
    return { ok: true as const, items: recentLists(u.id) };
  } catch (e) {
    return fail(e, '读取最近榜单失败');
  }
}

/** 本机缓存的一份快照（不联网） */
export async function cachedRankListAction(listKey: string) {
  try {
    const u = await user();
    const snap = latestSnapshot(u.id, String(listKey || '').slice(0, 200));
    if (!snap) return { ok: true as const, snapshot: null };
    return { ok: true as const, snapshot: { ...snap, userId: undefined } };
  } catch (e) {
    return fail(e, '读取榜单缓存失败');
  }
}

/** 一本书的名次走势 */
export async function rankTrendAction(listKey: string, bookLink: string, title: string, author: string) {
  try {
    const u = await user();
    const key = String(listKey || '').slice(0, 200);
    const link = String(bookLink || '').trim();
    const bookKey = link || `${String(title || '').trim()}|${String(author || '').trim()}`;
    return { ok: true as const, points: trendOf(u.id, key, bookKey) };
  } catch (e) {
    return fail(e, '读取走势失败');
  }
}

/** 删除某榜的本机快照（清走势） */
export async function deleteRankSnapshotAction(listKey: string) {
  try {
    const u = await user();
    deleteListSnapshots(u.id, String(listKey || '').slice(0, 200));
    revalidatePath('/app/rankscan');
    return { ok: true as const };
  } catch (e) {
    return fail(e, '删除榜单缓存失败');
  }
}

/** 把快照（或筛选后的若干本）导入榜单库，供 AI 解读使用 */
export async function importRankBooksAction(
  listName: string,
  books: Pick<SnapshotBook, 'title' | 'author' | 'category' | 'words' | 'votes' | 'tags' | 'intro' | 'cover' | 'rank'>[]
) {
  try {
    const u = await user();
    const res = importParsedBooks(
      u.id,
      listName,
      books.map((b) => ({
        rank: b.rank,
        title: b.title,
        author: b.author,
        category: b.category,
        words: b.words,
        votes: b.votes,
        tags: b.tags,
        intro: b.intro,
        cover: b.cover,
      })),
      'rankscan'
    );
    revalidatePath('/app/insights');
    revalidatePath('/app/rankscan');
    return { ok: true as const, ...res };
  } catch (e) {
    return fail(e, '导入榜单库失败');
  }
}
