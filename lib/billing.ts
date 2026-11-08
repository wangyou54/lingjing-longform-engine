import { getDb } from './db';
import { AIError } from './ai/error';
import { validateImageTierConfig } from './image-tiers';
import type { ModelConfig, TaskPrice, User } from './types';

/**
 * 「已定价」的通用判定：文本必须有输入/输出双价，图片必须按张价或填了每张 tokens。
 * 不按模型名做任何特判，同步进来的模型只有管理员配置后才算可用。
 */
export const MODEL_PRICED_SQL = `(
  (kind = 'text' AND price_in > 0 AND price_out > 0)
  OR (kind = 'image' AND price_in > 0 AND (price_unit = 'per_image' OR image_tokens > 0))
)`;

/** 用户端可选 / 可调用的统一条件：已上线、已启用、已定价 */
export const MODEL_USABLE_SQL = `status = 'active' AND enabled = 1 AND (probe_status IS NULL OR probe_status <> 'failed') AND ${MODEL_PRICED_SQL}`;

/**
 * 模型列表/下拉的平铺顺序：默认优先 → 已定价优先 → 输入价升序 → 名称。
 * 不按分组分区，但保证不同入口拿到的顺序一致且稳定。
 */
export const MODEL_PICKER_ORDER_SQL = `is_default DESC, CASE WHEN price_in > 0 THEN 0 ELSE 1 END, price_in ASC, label ASC, id ASC`;

export function isModelPriced(
  m: Pick<ModelConfig, 'kind' | 'price_in' | 'price_out' | 'price_unit' | 'image_tokens'>
): boolean {
  if (m.kind === 'text') return m.price_in > 0 && m.price_out > 0;
  if (m.kind === 'image') return m.price_in > 0 && (m.price_unit === 'per_image' || m.image_tokens > 0);
  return false;
}

/** 显式调用某个模型时，给出可读的拒绝原因；可用则返回 null */
export function modelCallBlockReason(m: ModelConfig): { code: string; message: string } | null {
  if (m.kind === 'unsupported' || m.kind === 'legacy') {
    return { code: 'MODEL_UNSUPPORTED', message: '该模型类型不支持当前调用' };
  }
  if (m.status === 'retired') {
    return { code: 'MODEL_RETIRED', message: '该模型已下线，不能用于新请求' };
  }
  if (!isModelPriced(m)) {
    return { code: 'MODEL_UNPRICED', message: '该模型尚未定价，请联系管理员在运营后台确认价格' };
  }
  if (m.status !== 'active' || m.enabled !== 1) {
    return { code: 'MODEL_DISABLED', message: '该模型当前未启用，请选择其他模型' };
  }
  return null;
}

export function ensureModelUsable(m: ModelConfig) {
  const blocked = modelCallBlockReason(m);
  if (blocked) throw new AIError(blocked.message, blocked.code);
}

/** 管理员启用模型前的配置校验；返回 null 表示可以启用。分组只是可选备注，不作为启用条件 */
export function modelEnableIssue(
  m: Pick<ModelConfig, 'kind' | 'status' | 'price_in' | 'price_out' | 'price_unit' | 'image_tokens' | 'image_tiers'>
): string | null {
  if (m.kind === 'unsupported' || m.kind === 'legacy') return '不支持的能力类型（如 embedding / audio / rerank）不能启用';
  if (m.kind === 'text') {
    if (m.price_in <= 0) return '请先填写输入价（元 / 1M tokens）';
    if (m.price_out <= 0) return '请先填写输出价（元 / 1M tokens）';
  } else if (m.kind === 'image') {
    const tierIssue = validateImageTierConfig(m.image_tiers);
    if (tierIssue) return `图像模型需先配置清晰度档位：${tierIssue}`;
  } else {
    return '请先选择模型类型（文本 / 图片）';
  }
  return null;
}

export function getTaskPrice(taskKey: string): TaskPrice | undefined {
  return getDb().prepare(`SELECT * FROM task_prices WHERE task_key = ? AND enabled = 1`).get(taskKey) as TaskPrice | undefined;
}

/** 所有可用的文本模型；图片模型单独走 getImageModels，不支持/遗留类型一律不参与计费 */
export function getModels(): ModelConfig[] {
  const db = getDb();
  return db
    .prepare(`SELECT * FROM models WHERE kind = 'text' AND ${MODEL_USABLE_SQL} ORDER BY ${MODEL_PICKER_ORDER_SQL}`)
    .all() as ModelConfig[];
}

export function getModelById(id: number): ModelConfig | undefined {
  return getDb().prepare(`SELECT * FROM models WHERE id = ?`).get(id) as ModelConfig | undefined;
}

/** 优先使用作品锁定的模型，否则使用全局默认模型 */
export function pickModel(lockedModel?: string | null): ModelConfig | undefined {
  const models = getModels();
  if (lockedModel) {
    const locked = getDb()
      .prepare(`SELECT * FROM models WHERE id = ? AND kind = 'text' AND ${MODEL_USABLE_SQL}`)
      .get(Number(lockedModel)) as ModelConfig | undefined;
    if (locked) return locked;
  }
  return models.find((m) => m.is_default === 1) ?? models[0];
}

/** 图像模型：封面生成用，与对话模型分开配置（kind = 'image'） */
export function getImageModels(): ModelConfig[] {
  return getDb()
    .prepare(`SELECT * FROM models WHERE kind = 'image' AND ${MODEL_USABLE_SQL} ORDER BY ${MODEL_PICKER_ORDER_SQL}`)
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
  // IMMEDIATE 事务 + 条件更新：并发下由 SQLite 串行化，避免读—算—写交错导致少扣
  const tx = db.transaction(() => {
    const row = db.prepare(`SELECT points, quota_points FROM users WHERE id = ?`).get(user.id) as
      | { points: number; quota_points: number }
      | undefined;
    if (!row) throw new Error('账号不存在');
    const quotaUsed = Math.min(row.quota_points, cost);
    const pointsUsed = Math.max(0, cost - quotaUsed);
    if (pointsUsed > row.points) throw new Error('积分不足，请充值或升级会员');
    const updated = db
      .prepare(
        `UPDATE users SET quota_points = quota_points - ?, points = points - ?
         WHERE id = ? AND quota_points >= ? AND points >= ?`
      )
      .run(quotaUsed, pointsUsed, user.id, quotaUsed, pointsUsed);
    if (updated.changes !== 1) throw new Error('积分不足，请充值或升级会员');
    const newQuota = row.quota_points - quotaUsed;
    const newPoints = row.points - pointsUsed;
    if (pointsUsed > 0) {
      db.prepare(`INSERT INTO transactions (user_id, kind, amount, balance, note) VALUES (?, 'consume', ?, ?, ?)`).run(
        user.id,
        -pointsUsed,
        newPoints,
        note
      );
    }
    return { quotaUsed, pointsUsed, newPoints, newQuota };
  });
  return tx.immediate();
}

export function refundUser(userId: number, quotaUsed: number, pointsUsed: number, note: string) {
  if (quotaUsed + pointsUsed <= 0) return;
  const db = getDb();
  const tx = db.transaction(() => {
    const updated = db
      .prepare(`UPDATE users SET points = points + ?, quota_points = quota_points + ? WHERE id = ?`)
      .run(pointsUsed, quotaUsed, userId);
    if (updated.changes !== 1) throw new Error('退款失败：账号不存在');
    const after = db.prepare(`SELECT points FROM users WHERE id = ?`).get(userId) as { points: number };
    db.prepare(`INSERT INTO transactions (user_id, kind, amount, balance, note) VALUES (?, 'refund', ?, ?, ?)`).run(
      userId,
      pointsUsed + quotaUsed,
      after.points,
      note
    );
  });
  tx.immediate();
}
