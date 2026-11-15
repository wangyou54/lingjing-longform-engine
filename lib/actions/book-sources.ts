'use server';

import { revalidatePath } from 'next/cache';
import { getCurrentUser } from '../auth';
import {
  deleteBookSource,
  fetchSourceSample,
  importBookSources,
  listBookSources,
  searchBookSource,
} from '../book-sources';

async function user() {
  const u = await getCurrentUser();
  if (!u) throw new Error('请先登录');
  return u;
}

function fail(e: unknown, fallback: string) {
  return { ok: false as const, error: e instanceof Error ? e.message : fallback };
}

export async function importBookSourcesAction(urlsText: string) {
  try {
    const u = await user();
    const res = await importBookSources(u.id, urlsText);
    revalidatePath('/app/styles/new');
    return { ok: true as const, ...res, sources: listBookSources(u.id).map((s) => ({ id: s.id, name: s.name, engine: s.engine })) };
  } catch (e) {
    return fail(e, '导入书源失败');
  }
}

export async function deleteBookSourceAction(id: number) {
  try {
    const u = await user();
    deleteBookSource(u.id, id);
    revalidatePath('/app/styles/new');
    return { ok: true as const };
  } catch (e) {
    return fail(e, '删除书源失败');
  }
}

export async function searchBookSourceAction(sourceId: number, keyword: string) {
  try {
    const u = await user();
    const hits = await searchBookSource(u.id, sourceId, keyword);
    return { ok: true as const, hits };
  } catch (e) {
    return fail(e, '搜索失败');
  }
}

export async function fetchSourceSampleAction(sourceId: number, bookUrl: string) {
  try {
    const u = await user();
    const sample = await fetchSourceSample(u.id, sourceId, bookUrl, 30, 12000);
    return { ok: true as const, sample };
  } catch (e) {
    return fail(e, '抓取正文失败');
  }
}
