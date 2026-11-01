'use server';

import { revalidatePath } from 'next/cache';
import { getDb } from '../db';
import { getCurrentUser } from '../auth';

async function user() {
  const u = await getCurrentUser();
  if (!u) throw new Error('请先登录');
  return u;
}

/** 完成或跳过新手引导后不再自动弹出；仍可从工作台的“新手引导”重看 */
export async function completeOnboardingAction() {
  try {
    const u = await user();
    getDb().prepare(`UPDATE users SET onboarding_done = 1 WHERE id = ?`).run(u.id);
    revalidatePath('/app');
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '更新失败' };
  }
}

export async function resetOnboardingAction() {
  try {
    const u = await user();
    getDb().prepare(`UPDATE users SET onboarding_done = 0 WHERE id = ?`).run(u.id);
    revalidatePath('/app');
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '更新失败' };
  }
}
