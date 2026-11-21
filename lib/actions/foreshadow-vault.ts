'use server';

import { revalidatePath } from 'next/cache';
import { assertWorkOwner, getCurrentUser, workRoleFor } from '../auth';
import { getDb } from '../db';
import {
  revealPreview,
  saveVaultItem,
  setVaultStatus,
  toggleVaultLock,
  vaultReminders,
  vaultState,
  vaultTimeline,
  type VaultInput,
  type VaultStatus,
} from '../foreshadow-vault';
import type { WorkRole } from '../auth';

async function requireUser() {
  const u = await getCurrentUser();
  if (!u) throw new Error('请先登录');
  return u;
}

function invalidate(workId: number) {
  revalidatePath(`/app/works/${workId}`);
}

function fail(e: unknown, fallback: string) {
  return { ok: false as const, error: e instanceof Error ? e.message : fallback };
}

/** 只读角色也能看保险箱（方案：伏笔台账对协作者可见，写入需授权） */
export async function vaultStateAction(workId: number) {
  try {
    const u = await requireUser();
    const role: WorkRole | null = workRoleFor(workId, u);
    if (!role) return { ok: false as const, error: '无权访问该作品' };
    return {
      ok: true as const,
      state: vaultState(workId),
      reminders: vaultReminders(workId, 0),
      timeline: vaultTimeline(workId),
    };
  } catch (e) {
    return fail(e, '读取伏笔保险箱失败');
  }
}

export async function saveVaultItemAction(workId: number, input: VaultInput) {
  try {
    const u = await requireUser();
    assertWorkOwner(workId, u);
    const r = saveVaultItem(workId, input);
    if (r.ok) invalidate(workId);
    return r;
  } catch (e) {
    return fail(e, '保存伏笔失败');
  }
}

/** 状态流转：回收必须带证据说明与章节号，且不能越权改锁定条目 */
export async function setVaultStatusAction(
  workId: number,
  id: number,
  status: VaultStatus,
  opts: { reason?: string; chapterIdx?: number; evidence?: string } = {}
) {
  try {
    const u = await requireUser();
    assertWorkOwner(workId, u);
    const r = setVaultStatus(workId, id, status, opts);
    if (r.ok) invalidate(workId);
    return r;
  } catch (e) {
    return fail(e, '更新伏笔状态失败');
  }
}

export async function toggleVaultLockAction(workId: number, id: number, locked: boolean) {
  try {
    const u = await requireUser();
    assertWorkOwner(workId, u);
    const r = toggleVaultLock(workId, id, locked);
    if (r.ok) invalidate(workId);
    return r;
  } catch (e) {
    return fail(e, '切换锁定失败');
  }
}

/** 回收预演：只产出三档候选与缺口，不改正文、不改状态 */
export async function revealPreviewAction(workId: number, id: number) {
  try {
    const u = await requireUser();
    if (!workRoleFor(workId, u)) return { ok: false as const, error: '无权访问该作品' };
    return revealPreview(workId, id);
  } catch (e) {
    return fail(e, '生成回收预演失败');
  }
}

/** 写作前提醒：注入当前章可推进 / 可回收 / 逾期 / 核心伏笔 */
export async function vaultRemindersAction(workId: number, chapterIdx: number) {
  try {
    const u = await requireUser();
    if (!workRoleFor(workId, u)) return { ok: false as const, error: '无权访问该作品' };
    return { ok: true as const, reminders: vaultReminders(workId, chapterIdx) };
  } catch (e) {
    return fail(e, '读取伏笔提醒失败');
  }
}

/** 候选采纳：AI 抽取的候选伏笔由作者确认后才成为台账事实 */
export async function acceptVaultCandidateAction(workId: number, id: number) {
  try {
    const u = await requireUser();
    assertWorkOwner(workId, u);
    const db = getDb();
    const row = db.prepare(`SELECT id, status FROM foreshadowings WHERE id = ? AND work_id = ?`).get(id, workId) as
      | { id: number; status: string }
      | undefined;
    if (!row) return { ok: false as const, error: '伏笔不存在' };
    if (row.status !== 'candidate') return { ok: false as const, error: '只有候选伏笔需要确认' };
    db.prepare(
      `UPDATE foreshadowings SET status = 'pending', updated_at = datetime('now','localtime') WHERE id = ? AND work_id = ?`
    ).run(id, workId);
    invalidate(workId);
    return { ok: true as const };
  } catch (e) {
    return fail(e, '确认候选失败');
  }
}
