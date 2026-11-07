'use server';

import { getDb } from '../db';
import { getCurrentUser, workRoleFor } from '../auth';
import { pickModel } from '../billing';
import { estimateBatchPoints, planBatch, type BatchOptions } from '../batch';
import type { User, Work } from '../types';

export async function batchPlanAction(workId: number, opts: BatchOptions = {}) {
  try {
    const u = await getCurrentUser();
    if (!u) return { ok: false as const, error: '请先登录' };
    const role = workRoleFor(workId, u);
    if (!role) return { ok: false as const, error: '无权访问该作品' };
    if (role !== 'owner' && role !== 'editor')
      return { ok: false as const, error: role === 'reviewer' ? '审阅成员不能生成章节' : '只读成员不能生成章节' };
    const db = getDb();
    const work = db.prepare(`SELECT * FROM works WHERE id = ?`).get(workId) as Work | undefined;
    if (!work) return { ok: false as const, error: '作品不存在' };
    const model = pickModel(work.locked_model);
    const plan = planBatch(workId, opts);
    const balance = (db.prepare(`SELECT points, quota_points FROM users WHERE id = ?`).get(u.id) as
      | { points: number; quota_points: number }
      | undefined) ?? { points: 0, quota_points: 0 };
    return {
      ok: true as const,
      plan,
      estimate: {
        points: estimateBatchPoints(work, model, (u as User).plan, plan.chapters.length),
        model: model?.label ?? null,
        count: plan.chapters.length,
      },
      balance: Math.round((balance.points + balance.quota_points) * 10) / 10,
    };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : '批量计划失败' };
  }
}
