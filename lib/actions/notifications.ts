'use server';

import { revalidatePath } from 'next/cache';
import { getCurrentUser } from '../auth';
import { markNotificationsRead } from '../notifications';

/** 标记已读：不传 ids 表示全部已读；workId 用于刷新当前作品页 */
export async function markNotificationsReadAction(ids?: number[], workId?: number) {
  try {
    const u = await getCurrentUser();
    if (!u) return { ok: false, error: '请先登录' };
    markNotificationsRead(u.id, ids);
    if (workId) revalidatePath(`/app/works/${workId}`);
    revalidatePath('/app');
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '操作失败' };
  }
}
