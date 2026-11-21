'use server';

import { revalidatePath } from 'next/cache';
import { assertWorkOwner, getCurrentUser, workRoleFor } from '../auth';
import { microTasks, rescueDonts, rescuePlans, stallState } from '../rescue';
import { simulateChapter, simulateRecent } from '../reader-sim';
import { buildPublishPack, deletePack, getPack, listPacks, packChecks, packDiff, restorePack } from '../publish-pack';

function fail(e: unknown, fallback: string) {
  return { ok: false as const, error: e instanceof Error ? e.message : fallback };
}

async function reader(workId: number) {
  const u = await getCurrentUser();
  if (!u) throw new Error('请先登录');
  if (!workRoleFor(workId, u)) throw new Error('无权访问该作品');
  return u;
}

// ── 断更急救 ────────────────────────────────────────────────────────────

export async function rescueStateAction(workId: number) {
  try {
    await reader(workId);
    const state = stallState(workId);
    return {
      ok: true as const,
      state,
      plans: rescuePlans(workId),
      micro: microTasks(workId),
      donts: rescueDonts(state),
    };
  } catch (e) {
    return fail(e, '诊断失败');
  }
}

// ── 读者模拟器 ──────────────────────────────────────────────────────────

export async function simulateChapterAction(workId: number, chapterId: number) {
  try {
    await reader(workId);
    const r = simulateChapter(workId, chapterId);
    if ('error' in r) return { ok: false as const, error: r.error };
    return { ok: true as const, sim: r };
  } catch (e) {
    return fail(e, '模拟失败');
  }
}

export async function simulateRecentAction(workId: number, limit = 3) {
  try {
    await reader(workId);
    return { ok: true as const, sims: simulateRecent(workId, limit) };
  } catch (e) {
    return fail(e, '模拟失败');
  }
}

// ── 出版包 ──────────────────────────────────────────────────────────────

export async function packChecksAction(workId: number) {
  try {
    await reader(workId);
    return { ok: true as const, checks: packChecks(workId), packs: listPacks(workId) };
  } catch (e) {
    return fail(e, '检查失败');
  }
}

export async function buildPackAction(workId: number, label?: string, note?: string, force = false) {
  try {
    const u = await getCurrentUser();
    if (!u) throw new Error('请先登录');
    assertWorkOwner(workId, u);
    const r = buildPublishPack(workId, u.id, { label, note, force });
    if (r.ok) {
      revalidatePath(`/app/works/${workId}?tab=publish`);
      revalidatePath(`/app/works/${workId}`);
    }
    return r;
  } catch (e) {
    return fail(e, '生成出版包失败');
  }
}

export async function listPacksAction(workId: number) {
  try {
    await reader(workId);
    return { ok: true as const, packs: listPacks(workId) };
  } catch (e) {
    return fail(e, '读取出版包失败');
  }
}

export async function packDetailAction(workId: number, packId: number) {
  try {
    await reader(workId);
    const pack = getPack(workId, packId);
    if (!pack) return { ok: false as const, error: '出版包不存在' };
    const diff = packDiff(workId, packId);
    return { ok: true as const, pack, diff: 'error' in diff ? null : diff };
  } catch (e) {
    return fail(e, '读取出版包失败');
  }
}

export async function restorePackAction(workId: number, packId: number) {
  try {
    const u = await getCurrentUser();
    if (!u) throw new Error('请先登录');
    assertWorkOwner(workId, u);
    const r = restorePack(workId, packId);
    if (r.ok) revalidatePath(`/app/works/${workId}?tab=publish`);
    return r;
  } catch (e) {
    return fail(e, '回滚出版包失败');
  }
}

export async function deletePackAction(workId: number, packId: number) {
  try {
    const u = await getCurrentUser();
    if (!u) throw new Error('请先登录');
    assertWorkOwner(workId, u);
    const r = deletePack(workId, packId);
    if (r.ok) revalidatePath(`/app/works/${workId}?tab=publish`);
    return r;
  } catch (e) {
    return fail(e, '删除出版包失败');
  }
}
