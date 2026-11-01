import { getDb } from './db';
import type { ModelConfig, TaskPrice, User } from './types';

export function getTaskPrice(taskKey: string): TaskPrice | undefined {
  return getDb().prepare(`SELECT * FROM task_prices WHERE task_key = ? AND enabled = 1`).get(taskKey) as TaskPrice | undefined;
}

/** 所有启用的模型，不再按任务分类；默认模型优先 */
export function getModels(): ModelConfig[] {
  const db = getDb();
  return db.prepare(`SELECT * FROM models WHERE enabled = 1 ORDER BY is_default DESC, id ASC`).all() as ModelConfig[];
}

/** 优先使用作品锁定的模型，否则使用全局默认模型 */
export function pickModel(lockedModel?: string | null): ModelConfig | undefined {
  const models = getModels();
  if (lockedModel) {
    const locked = getDb().prepare(`SELECT * FROM models WHERE id = ? AND enabled = 1`).get(Number(lockedModel)) as
      | ModelConfig
      | undefined;
    if (locked) return locked;
  }
  return models.find((m) => m.is_default === 1) ?? models[0];
}

/** 图像模型：封面生成用，与对话模型分开配置（kind = 'image'） */
export function getImageModels(): ModelConfig[] {
  return getDb()
    .prepare(`SELECT * FROM models WHERE enabled = 1 AND kind = 'image' ORDER BY is_default DESC, id ASC`)
    .all() as ModelConfig[];
}

export function pickImageModel(modelId?: number | null): ModelConfig | undefined {
  const list = getImageModels();
  if (modelId) {
    const hit = list.find((m) => m.id === modelId);
    if (hit) return hit;
  }
  return list.find((m) => m.is_default === 1) ?? list[0];
}

export function getPlanDiscount(plan: User['plan']): number {
  return plan === 'svip' ? 0.7 : plan === 'vip' ? 0.9 : 1;
}

export function debitUser(
  user: User,
  cost: number,
  note: string
): { quotaUsed: number; pointsUsed: number; newPoints: number; newQuota: number } {
  const db = getDb();
  if (cost <= 0) return { quotaUsed: 0, pointsUsed: 0, newPoints: user.points, newQuota: user.quota_points };
  const row = db.prepare(`SELECT points, quota_points FROM users WHERE id = ?`).get(user.id) as
    | { points: number; quota_points: number }
    | undefined;
  if (!row) throw new Error('账号不存在');
  const quotaUsed = Math.min(row.quota_points, cost);
  const pointsUsed = Math.max(0, cost - quotaUsed);
  if (pointsUsed > row.points) throw new Error('积分不足，请充值或升级会员');
  const newQuota = row.quota_points - quotaUsed;
  const newPoints = row.points - pointsUsed;
  db.prepare(`UPDATE users SET quota_points = ?, points = ? WHERE id = ?`).run(newQuota, newPoints, user.id);
  if (pointsUsed > 0) {
    db.prepare(`INSERT INTO transactions (user_id, kind, amount, balance, note) VALUES (?, 'consume', ?, ?, ?)`).run(
      user.id,
      -pointsUsed,
      newPoints,
      note
    );
  }
  return { quotaUsed, pointsUsed, newPoints, newQuota };
}

export function refundUser(userId: number, quotaUsed: number, pointsUsed: number, note: string) {
  if (quotaUsed + pointsUsed <= 0) return;
  const db = getDb();
  const before = db.prepare(`SELECT points, quota_points FROM users WHERE id = ?`).get(userId) as {
    points: number;
    quota_points: number;
    };
  const newPoints = before.points + pointsUsed;
  const newQuota = before.quota_points + quotaUsed;
  db.prepare(`UPDATE users SET points = ?, quota_points = ? WHERE id = ?`).run(newPoints, newQuota, userId);
  db.prepare(`INSERT INTO transactions (user_id, kind, amount, balance, note) VALUES (?, 'refund', ?, ?, ?)`).run(
    userId,
    pointsUsed + quotaUsed,
    newPoints,
    note
  );
}
