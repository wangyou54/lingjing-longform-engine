import { PLAN_INFO, SUBSCRIPTION_PLANS, VIP_PLANS } from './pricing';
import type { BillingMode, Plan, SubTier, VipTier } from './types';

export interface QuotaPoolInput {
  plan: Plan;
  billingMode?: BillingMode;
  vipTier?: VipTier;
  subTier?: SubTier;
  promoPoints?: number;
  promoExpiresAt?: string | null;
  subQuotaPoints?: number;
  subQuotaCap?: number;
  subExpiresAt?: string | null;
  subWindowResetAt?: string | null;
  subWeeklyUsed?: number;
  subWeeklyCap?: number;
  subWeeklyResetAt?: string | null;
  quotaPoints: number;
  permanentPoints: number;
  quotaCapacity?: number;
  expiresAt?: string | null;
}

export interface QuotaPoolSnapshot {
  plan: Plan;
  billingMode: BillingMode;
  planName: string;
  vipTier: VipTier;
  vipName: string;
  subTier: SubTier;
  subName: string | null;
  expiresAt: string | null;
  subExpiresAt: string | null;
  subWindowHours: number;
  subWindowResetAt: string | null;
  subWeeklyUsed: number;
  subWeeklyCap: number;
  subWeeklyResetAt: string | null;
  promoExpiresAt: string | null;
  /** 池 1：限时体验积分（签到/注册/抽奖，7天有效，优先消耗） */
  promoRemaining: number;
  promoCapacity: number;
  promoPct: number;
  /** 池 2：订阅每日刷新额度（次优先消耗，当日不结转） */
  subQuotaRemaining: number;
  subQuotaCapacity: number;
  subQuotaPct: number;
  /** 池 3：VIP / 计量包周期额度（第三顺位） */
  quotaRemaining: number;
  quotaCapacity: number;
  quotaPct: number;
  /** 池 4：永久算力积分（永不过期，兜底消耗） */
  permanentRemaining: number;
  permanentBaseline: number;
  permanentPct: number;
  /** 总可用算力 */
  totalRemaining: number;
  /** 四池在总可用量中的占比（%） */
  promoSharePct: number;
  subQuotaSharePct: number;
  quotaSharePct: number;
  permanentSharePct: number;
  lowQuota: boolean;
}

/**
 * 构建统一的 4 层「额度池」视图快照（纯函数，无 DB 依赖，服务端与客户端均可调用）。
 *
 * 扣费顺序（docs/monetization-plan.md v3.2）：
 * ① 限时体验池（promo_points）
 * ② 订阅每日刷新池（sub_quota_points）
 * ③ VIP / 计量包周期池（quota_points）
 * ④ 永久算力积分池（points）
 */
export function buildQuotaPool(input: QuotaPoolInput): QuotaPoolSnapshot {
  const promoRemaining = Math.max(0, Number(input.promoPoints || 0));
  const subQuotaRemaining = Math.max(0, Number(input.subQuotaPoints || 0));
  const quotaRemaining = Math.max(0, Number(input.quotaPoints || 0));
  const permanentRemaining = Math.max(0, Number(input.permanentPoints || 0));

  const vipTier = (input.vipTier || input.plan || 'free') as VipTier;
  const subTier = (input.subTier || 'none') as SubTier;

  const vipInfo = vipTier !== 'free' && vipTier in VIP_PLANS ? VIP_PLANS[vipTier as Exclude<VipTier, 'free'>] : null;
  const subInfo = subTier !== 'none' && subTier in SUBSCRIPTION_PLANS ? SUBSCRIPTION_PLANS[subTier as Exclude<SubTier, 'none'>] : null;

  const planQuota = vipInfo?.quota ?? PLAN_INFO[input.plan]?.quota ?? 0;
  const quotaCapacity = Math.max(Number(input.quotaCapacity || 0), planQuota, quotaRemaining);
  const quotaPct = quotaCapacity > 0 ? Math.min(100, Math.round((quotaRemaining / quotaCapacity) * 100)) : 0;

  const subQuotaCapacity = Math.max(Number(input.subQuotaCap || 0), subInfo?.dailyQuota ?? 0, subQuotaRemaining);
  const subQuotaPct =
    subQuotaCapacity > 0 ? Math.min(100, Math.round((subQuotaRemaining / subQuotaCapacity) * 100)) : 0;

  const promoCapacity = Math.max(500, promoRemaining);
  const promoPct = promoCapacity > 0 ? Math.min(100, Math.round((promoRemaining / promoCapacity) * 100)) : 0;

  const permanentBaseline = Math.max(2000, permanentRemaining);
  const permanentPct =
    permanentBaseline > 0 ? Math.min(100, Math.round((permanentRemaining / permanentBaseline) * 100)) : 0;

  const totalRemaining = promoRemaining + subQuotaRemaining + quotaRemaining + permanentRemaining;
  const denom = Math.max(1, totalRemaining);
  const promoSharePct = totalRemaining > 0 ? Math.round((promoRemaining / denom) * 100) : 0;
  const subQuotaSharePct = totalRemaining > 0 ? Math.round((subQuotaRemaining / denom) * 100) : 0;
  const quotaSharePct = totalRemaining > 0 ? Math.round((quotaRemaining / denom) * 100) : 0;
  const permanentSharePct =
    totalRemaining > 0 ? Math.max(0, 100 - promoSharePct - subQuotaSharePct - quotaSharePct) : 0;

  const vipName = vipInfo?.name ?? PLAN_INFO[input.plan]?.name ?? '免费版';
  const subName = subInfo?.name ?? null;
  const planName = subName ? (vipInfo ? `${subName} · ${vipName}` : subName) : vipName;

  return {
    plan: input.plan,
    billingMode: input.billingMode ?? 'auto',
    planName,
    vipTier,
    vipName,
    subTier,
    subName,
    expiresAt: input.expiresAt ?? null,
    subExpiresAt: input.subExpiresAt ?? null,
    subWindowHours: subInfo?.windowHours ?? 0,
    subWindowResetAt: input.subWindowResetAt ?? null,
    subWeeklyUsed: Math.max(0, Number(input.subWeeklyUsed ?? 0)),
    subWeeklyCap: Math.max(0, Number(input.subWeeklyCap ?? subInfo?.weeklyCap ?? 0)),
    subWeeklyResetAt: input.subWeeklyResetAt ?? null,
    promoExpiresAt: input.promoExpiresAt ?? null,
    promoRemaining,
    promoCapacity,
    promoPct,
    subQuotaRemaining,
    subQuotaCapacity,
    subQuotaPct,
    quotaRemaining,
    quotaCapacity,
    quotaPct,
    permanentRemaining,
    permanentBaseline,
    permanentPct,
    totalRemaining,
    promoSharePct,
    subQuotaSharePct,
    quotaSharePct,
    permanentSharePct,
    lowQuota: totalRemaining < 300,
  };
}
