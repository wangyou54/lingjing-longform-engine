'use server';

import { revalidatePath } from 'next/cache';
import { assertWorkOwner, getCurrentUser, workRoleFor } from '../auth';
import { listWriteIntents, rollbackWriteIntent } from '../write-intent';

function fail(e: unknown, fallback: string) {
  return { ok: false as const, error: e instanceof Error ? e.message : fallback };
}

export async function listWriteIntentsAction(workId: number, limit = 12) {
  try {
    const u = await getCurrentUser();
    if (!u) return { ok: false as const, error: '请先登录' };
    if (!workRoleFor(workId, u)) return { ok: false as const, error: '无权访问该作品' };
    return { ok: true as const, intents: listWriteIntents(workId, limit) };
  } catch (e) {
    return fail(e, '读取写入记录失败');
  }
}

/** 撤销一次 AI 写入：只恢复该次写入涉及的字段，不动其他内容 */
export async function rollbackWriteIntentAction(workId: number, intentId: number) {
  try {
    const u = await getCurrentUser();
    if (!u) return { ok: false as const, error: '请先登录' };
    assertWorkOwner(workId, u);
    const r = rollbackWriteIntent(workId, intentId, u.id);
    if (r.ok) revalidatePath(`/app/works/${workId}`);
    return r;
  } catch (e) {
    return fail(e, '撤销写入失败');
  }
}
