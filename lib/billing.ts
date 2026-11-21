import { getDb } from './db';
import { AIError } from './ai/error';
import { validateImageTierConfig } from './image-tiers';
import { effectiveUserDiscount } from './pricing';
import { ensureDailySubscriptionRefresh } from './subscription';
import type { BillingMode, ModelConfig, TaskPrice, User } from './types';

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

export function getPlanDiscount(plan: User['plan'], vipTier?: User['vip_tier']): number {
  return effectiveUserDiscount({ plan, vip_tier: vipTier });
}

export interface DebitBreakdown {
  promoUsed: number;
  subQuotaUsed: number;
  quotaUsed: number;
  pointsUsed: number;
  newPromo: number;
  newSubQuota: number;
  newQuota: number;
  newPoints: number;
}

/** 体验池仅限免费/经济模型（min_plan 为空或 free）使用；若调用高阶模型或强制跳过体验池则不计入体验池 */
export function isPromoEligibleModel(model?: Pick<ModelConfig, 'min_plan' | 'price_out' | 'kind'>): boolean {
  if (!model) return true;
  if (model.min_plan && model.min_plan !== 'free') return false;
  if (model.kind === 'text' && Number(model.price_out ?? 0) > 15) return false;
  return true;
}

export function getUserSpendableBalance(userId: number, opts?: { allowPromo?: boolean }): {
  promo: number;
  subQuota: number;
  quota: number;
  points: number;
  total: number;
} {
  ensureDailySubscriptionRefresh(userId);
  const row = getDb()
    .prepare(`SELECT promo_points, sub_quota_points, quota_points, points FROM users WHERE id = ?`)
    .get(userId) as
    | { promo_points: number; sub_quota_points: number; quota_points: number; points: number }
    | undefined;
  if (!row) return { promo: 0, subQuota: 0, quota: 0, points: 0, total: 0 };
  const allowPromo = opts?.allowPromo !== false;
  const promo = allowPromo ? Math.max(0, Number(row.promo_points ?? 0)) : 0;
  const subQuota = Math.max(0, Number(row.sub_quota_points ?? 0));
  const quota = Math.max(0, Number(row.quota_points ?? 0));
  const points = Math.max(0, Number(row.points ?? 0));
  return { promo, subQuota, quota, points, total: promo + subQuota + quota + points };
}

type PoolKey = 'promo' | 'sub' | 'vip' | 'points';

export function poolOrderForMode(mode?: BillingMode): PoolKey[] {
  switch (mode) {
    case 'prefer_sub':
      return ['sub', 'promo', 'vip', 'points'];
    case 'prefer_vip':
      return ['vip', 'promo', 'sub', 'points'];
    case 'prefer_points':
      return ['points', 'vip', 'sub', 'promo'];
    case 'auto':
    default:
      return ['promo', 'sub', 'vip', 'points'];
  }
}

/**
 * 4层额度池按用户选择的扣费优先级原子扣费：
 * 默认(auto)：① promo_points（限时体验池）→ ② sub_quota_points（订阅滑动窗口池）→ ③ quota_points（VIP周期池）→ ④ points（永久算力池）
 * 用户可切换 prefer_sub / prefer_vip / prefer_points，将对应池提至最前。
 */
export function debitUser(
  user: User,
  cost: number,
  note: string,
  opts?: { allowPromo?: boolean; mode?: BillingMode }
): DebitBreakdown {
  const db = getDb();
  if (cost <= 0) {
    return {
      promoUsed: 0,
      subQuotaUsed: 0,
      quotaUsed: 0,
      pointsUsed: 0,
      newPromo: Number(user.promo_points ?? 0),
      newSubQuota: Number(user.sub_quota_points ?? 0),
      newQuota: user.quota_points,
      newPoints: user.points,
    };
  }

  ensureDailySubscriptionRefresh(user.id);
  const allowPromo = opts?.allowPromo !== false;

  // IMMEDIATE 事务 + 条件更新：并发下由 SQLite 串行化，避免读—算—写交错导致少扣
  const tx = db.transaction(() => {
    const row = db
      .prepare(`SELECT promo_points, sub_quota_points, quota_points, points, billing_mode FROM users WHERE id = ?`)
      .get(user.id) as
      | { promo_points: number; sub_quota_points: number; quota_points: number; points: number; billing_mode?: string }
      | undefined;
    if (!row) throw new Error('账号不存在');

    const round3 = (v: number) => Math.round(v * 1000) / 1000;
    const avail: Record<PoolKey, number> = {
      promo: allowPromo ? Math.max(0, Number(row.promo_points ?? 0)) : 0,
      sub: Math.max(0, Number(row.sub_quota_points ?? 0)),
      vip: Math.max(0, Number(row.quota_points ?? 0)),
      points: Math.max(0, Number(row.points ?? 0)),
    };
    const totalAvail = avail.promo + avail.sub + avail.vip + avail.points;
    if (totalAvail + 1e-6 < cost) throw new Error('积分不足，请充值或升级会员');

    const mode = (opts?.mode ?? row.billing_mode ?? user.billing_mode ?? 'auto') as BillingMode;
    const order = poolOrderForMode(mode);
    const used: Record<PoolKey, number> = { promo: 0, sub: 0, vip: 0, points: 0 };
    let remaining = round3(cost);

    for (const k of order) {
      if (remaining <= 0) break;
      const take = round3(Math.min(avail[k], remaining));
      if (take > 0) {
        used[k] = take;
        remaining = round3(remaining - take);
      }
    }
    if (remaining > 1e-5) throw new Error('积分不足，请充值或升级会员');

    const promoUsed = used.promo;
    const subQuotaUsed = used.sub;
    const quotaUsed = used.vip;
    const pointsUsed = used.points;

    const updated = db
      .prepare(
        `UPDATE users
         SET promo_points = promo_points - ?,
             sub_quota_points = sub_quota_points - ?,
             sub_weekly_used = sub_weekly_used + ?,
             quota_points = quota_points - ?,
             points = points - ?
         WHERE id = ? AND promo_points >= ? AND sub_quota_points >= ? AND quota_points >= ? AND points >= ?`
      )
      .run(
        promoUsed,
        subQuotaUsed,
        subQuotaUsed,
        quotaUsed,
        pointsUsed,
        user.id,
        Math.max(0, promoUsed - 1e-6),
        Math.max(0, subQuotaUsed - 1e-6),
        Math.max(0, quotaUsed - 1e-6),
        Math.max(0, pointsUsed - 1e-6)
      );
    if (updated.changes !== 1) throw new Error('积分不足，请充值或升级会员');

    const newPromo = round3(Number(row.promo_points ?? 0) - promoUsed);
    const newSubQuota = round3(Number(row.sub_quota_points ?? 0) - subQuotaUsed);
    const newQuota = round3(Number(row.quota_points ?? 0) - quotaUsed);
    const newPoints = round3(Number(row.points ?? 0) - pointsUsed);

    if (pointsUsed > 0) {
      db.prepare(`INSERT INTO transactions (user_id, kind, amount, balance, note) VALUES (?, 'consume', ?, ?, ?)`).run(
        user.id,
        -pointsUsed,
        newPoints,
        note
      );
    }
    return { promoUsed, subQuotaUsed, quotaUsed, pointsUsed, newPromo, newSubQuota, newQuota, newPoints };
  });
  return tx.immediate();
}

export function refundUser(
  userId: number,
  quotaOrBreakdown: number | Partial<Pick<DebitBreakdown, 'promoUsed' | 'subQuotaUsed' | 'quotaUsed' | 'pointsUsed'>>,
  pointsOrNote: number | string,
  maybeNote?: string
) {
  const breakdown =
    typeof quotaOrBreakdown === 'number'
      ? {
          promoUsed: 0,
          subQuotaUsed: 0,
          quotaUsed: quotaOrBreakdown,
          pointsUsed: typeof pointsOrNote === 'number' ? pointsOrNote : 0,
        }
      : {
          promoUsed: Number(quotaOrBreakdown.promoUsed ?? 0),
          subQuotaUsed: Number(quotaOrBreakdown.subQuotaUsed ?? 0),
          quotaUsed: Number(quotaOrBreakdown.quotaUsed ?? 0),
          pointsUsed: Number(quotaOrBreakdown.pointsUsed ?? 0),
        };
  const note = typeof quotaOrBreakdown === 'number' ? (maybeNote ?? '') : String(pointsOrNote ?? '');
  const totalRefund = breakdown.promoUsed + breakdown.subQuotaUsed + breakdown.quotaUsed + breakdown.pointsUsed;
  if (totalRefund <= 0) return;

  const db = getDb();
  const tx = db.transaction(() => {
    const updated = db
      .prepare(
        `UPDATE users
         SET promo_points = promo_points + ?,
             sub_quota_points = sub_quota_points + ?,
             sub_weekly_used = MAX(0, sub_weekly_used - ?),
             quota_points = quota_points + ?,
             points = points + ?
         WHERE id = ?`
      )
      .run(breakdown.promoUsed, breakdown.subQuotaUsed, breakdown.subQuotaUsed, breakdown.quotaUsed, breakdown.pointsUsed, userId);
    if (updated.changes !== 1) throw new Error('退款失败：账号不存在');
    const after = db.prepare(`SELECT points FROM users WHERE id = ?`).get(userId) as { points: number };
    db.prepare(`INSERT INTO transactions (user_id, kind, amount, balance, note) VALUES (?, 'refund', ?, ?, ?)`).run(
      userId,
      totalRefund,
      after.points,
      note
    );
  });
  tx.immediate();
}
