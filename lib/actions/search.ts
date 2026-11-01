'use server';

import { getCurrentUser, workRoleFor } from '../auth';
import { searchWork } from '../search';

/** 作品内全文检索：覆盖章节正文、人物卡、世界规则、伏笔与章节摘要 */
export async function searchWorkAction(workId: number, query: string) {
  try {
    const u = await getCurrentUser();
    if (!u) return { ok: false as const, error: '请先登录' };
    if (!workRoleFor(workId, u)) return { ok: false as const, error: '无权访问该作品' };
    const res = searchWork(workId, query);
    return { ok: true as const, ...res };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : '搜索失败' };
  }
}
