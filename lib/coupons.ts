import { getDb } from './db';
import { localDate } from './utils';
import { PERMANENT_PACKS, PLAN_INFO, RESET_CARDS, SUBSCRIPTION_PLANS, VIP_PLANS } from './pricing';
import { applySubscriptionTierInTx, applyVipTierInTx, grantUserCard } from './subscription';
import type { CouponKind, Plan, SubTier, User, VipTier } from './types';

export type Coupon = {
  id: number;
  code: string;
  kind: CouponKind;
  points: number;
  plan_tier: 'vip' | 'svip' | null;
  plan_days: number;
  sku_key?: string;
  max_claims: number;
  claimed: number;
  note: string;
  expires_at: string | null;
  enabled: number;
  created_by: number | null;
  created_at: string;
};

export type CouponClaim = {
  id: number;
  coupon_id: number;
  user_id: number;
  kind: string;
  points: number;
  plan_tier: string | null;
  plan_days: number;
  sku_key?: string;
  created_at: string;
};

export function normalizeCode(code: string): string {
  return code.trim().toUpperCase();
}

function couponError(reason: string): string {
  switch (reason) {
    case 'not_found':
      return '兑换码不存在，请检查输入';
    case 'disabled':
      return '该兑换码已停用';
    case 'expired':
      return '该兑换码已过兑换截止时间';
    case 'sold_out':
      return '该兑换码已被领完';
    case 'duplicate':
      return '你已经兑换过这个码了';
    default:
      return '兑换失败';
  }
}

export interface RedeemResult {
  kind: CouponKind;
  points: number;
  planTier: Plan | null;
  planDays: number;
  skuKey: string;
  summary: string;
}

/**
 * 兑换优惠券 / 订单卡密。所有校验与发放放在同一个 IMMEDIATE 事务里，
 * 并发兑换同一个限量码时靠 SQLite 写锁 + claimed 条件更新兜住，不会超发。
 * 支持：points / plan / vip_plan / sub_plan / pack / quota_reset / points_reset / lottery_ticket。
 */
export function redeemCoupon(user: User, rawCode: string): RedeemResult {
  const db = getDb();
  const code = normalizeCode(rawCode);
  if (!code) throw new Error('请输入兑换码');

  const claim = db.transaction((): RedeemResult => {
    const coupon = db.prepare(`SELECT * FROM coupons WHERE code = ?`).get(code) as Coupon | undefined;
    if (!coupon) throw new Error(couponError('not_found'));
    if (!coupon.enabled) throw new Error(couponError('disabled'));
    if (coupon.expires_at && coupon.expires_at.slice(0, 10) < localDate(0)) throw new Error(couponError('expired'));
    if (coupon.claimed >= coupon.max_claims) throw new Error(couponError('sold_out'));
    const dup = db.prepare(`SELECT id FROM coupon_claims WHERE coupon_id = ? AND user_id = ?`).get(coupon.id, user.id);
    if (dup) throw new Error(couponError('duplicate'));

    const skuKey = String(coupon.sku_key ?? '').trim();

    if (coupon.kind === 'points' || coupon.kind === 'pack') {
      const pack = coupon.kind === 'pack' ? PERMANENT_PACKS.find((p) => p.key === skuKey) : undefined;
      const grantPoints = coupon.points > 0 ? coupon.points : pack ? pack.points + pack.bonus : 0;
      if (grantPoints <= 0) throw new Error('兑换码积分配置异常');

      db.prepare(`UPDATE users SET points = points + ? WHERE id = ?`).run(grantPoints, user.id);
      const after = db.prepare(`SELECT points FROM users WHERE id = ?`).get(user.id) as { points: number } | undefined;
      db.prepare(`INSERT INTO coupon_claims (coupon_id, user_id, kind, points, sku_key) VALUES (?, ?, ?, ?, ?)`).run(
        coupon.id,
        user.id,
        coupon.kind,
        grantPoints,
        skuKey
      );
      db.prepare(`UPDATE coupons SET claimed = claimed + 1 WHERE id = ? AND claimed < max_claims`).run(coupon.id);
      db.prepare(`INSERT INTO transactions (user_id, kind, amount, balance, note) VALUES (?, 'grant', ?, ?, ?)`).run(
        user.id,
        grantPoints,
        after?.points ?? 0,
        `兑换码 ${coupon.code}${pack ? ` · ${pack.name}` : ''}${coupon.note ? ` · ${coupon.note}` : ''}`
      );
      db.prepare(`INSERT INTO audits (user_id, action, detail) VALUES (?, '优惠券兑换', ?)`).run(
        user.id,
        `${coupon.code} → +${grantPoints} 永久算力`
      );
      return {
        kind: coupon.kind,
        points: grantPoints,
        planTier: null,
        planDays: 0,
        skuKey,
        summary: `已到账 ${grantPoints} 永久算力积分`,
      };
    }

    if (coupon.kind === 'vip_plan') {
      const vipKey = (skuKey && skuKey in VIP_PLANS ? skuKey : coupon.plan_tier === 'svip' ? 'svip' : 'vip') as Exclude<
        VipTier,
        'free'
      >;
      const info = VIP_PLANS[vipKey];
      const days = coupon.plan_days > 0 ? coupon.plan_days : info.days;
      const act = applyVipTierInTx(user.id, vipKey, days, `卡密 ${coupon.code}`);
      db.prepare(
        `INSERT INTO coupon_claims (coupon_id, user_id, kind, points, plan_tier, plan_days, sku_key) VALUES (?, ?, 'vip_plan', ?, ?, ?, ?)`
      ).run(coupon.id, user.id, act.addedQuota, act.plan, days, vipKey);
      db.prepare(`UPDATE coupons SET claimed = claimed + 1 WHERE id = ? AND claimed < max_claims`).run(coupon.id);
      return {
        kind: 'vip_plan',
        points: act.addedQuota,
        planTier: act.plan,
        planDays: days,
        skuKey: vipKey,
        summary: `${info.name}已开通（${days}天），到账 ${act.addedQuota} 点 VIP 周期算力`,
      };
    }

    if (coupon.kind === 'sub_plan') {
      const subKey = (skuKey && skuKey in SUBSCRIPTION_PLANS ? skuKey : 'sub_lite') as Exclude<SubTier, 'none'>;
      const info = SUBSCRIPTION_PLANS[subKey];
      const days = coupon.plan_days > 0 ? coupon.plan_days : info.days;
      const act = applySubscriptionTierInTx(user.id, subKey, days, `卡密 ${coupon.code}`);
      db.prepare(
        `INSERT INTO coupon_claims (coupon_id, user_id, kind, points, plan_tier, plan_days, sku_key) VALUES (?, ?, 'sub_plan', ?, ?, ?, ?)`
      ).run(coupon.id, user.id, act.dailyQuota, info.mappedPlan, days, subKey);
      db.prepare(`UPDATE coupons SET claimed = claimed + 1 WHERE id = ? AND claimed < max_claims`).run(coupon.id);
      return {
        kind: 'sub_plan',
        points: act.dailyQuota,
        planTier: info.mappedPlan,
        planDays: days,
        skuKey: subKey,
        summary: `${info.name}已激活（${days}天），每日刷新 ${info.dailyQuota} 点`,
      };
    }

    if (coupon.kind === 'quota_reset' || coupon.kind === 'points_reset') {
      const count = Math.max(1, Math.round(coupon.points || 1));
      grantUserCard(user.id, coupon.kind, count, `卡密 ${coupon.code}`);
      db.prepare(
        `INSERT INTO coupon_claims (coupon_id, user_id, kind, points, sku_key) VALUES (?, ?, ?, ?, ?)`
      ).run(coupon.id, user.id, coupon.kind, count, skuKey || coupon.kind);
      db.prepare(`UPDATE coupons SET claimed = claimed + 1 WHERE id = ? AND claimed < max_claims`).run(coupon.id);
      db.prepare(`INSERT INTO audits (user_id, action, detail) VALUES (?, '优惠券兑换', ?)`).run(
        user.id,
        `${coupon.code} → ${RESET_CARDS[coupon.kind].name} ×${count}`
      );
      return {
        kind: coupon.kind,
        points: count,
        planTier: null,
        planDays: 0,
        skuKey: coupon.kind,
        summary: `${RESET_CARDS[coupon.kind].name} ×${count} 已放入您的卡包`,
      };
    }

    if (coupon.kind === 'lottery_ticket') {
      const count = Math.max(1, Math.round(coupon.points || 1));
      db.prepare(`UPDATE users SET lottery_tickets = lottery_tickets + ? WHERE id = ?`).run(count, user.id);
      db.prepare(
        `INSERT INTO coupon_claims (coupon_id, user_id, kind, points, sku_key) VALUES (?, ?, 'lottery_ticket', ?, ?)`
      ).run(coupon.id, user.id, count, skuKey);
      db.prepare(`UPDATE coupons SET claimed = claimed + 1 WHERE id = ? AND claimed < max_claims`).run(coupon.id);
      db.prepare(`INSERT INTO audits (user_id, action, detail) VALUES (?, '优惠券兑换', ?)`).run(
        user.id,
        `${coupon.code} → 幸运抽奖券 ×${count}`
      );
      return {
        kind: 'lottery_ticket',
        points: count,
        planTier: null,
        planDays: 0,
        skuKey,
        summary: `幸运抽奖券 ×${count} 已到账`,
      };
    }

    // 兼容旧版 plan 券（VIP / SVIP）
    const tier = (coupon.plan_tier ?? 'vip') as Plan;
    const current = user.plan_expires_at && user.plan_expires_at.slice(0, 10) > localDate(0) ? user.plan_expires_at.slice(0, 10) : localDate(0);
    const [y, m, d] = current.split('-').map(Number);
    const base = new Date(y, m - 1, d);
    base.setDate(base.getDate() + coupon.plan_days);
    const pad = (n: number) => String(n).padStart(2, '0');
    const newExpiry = `${base.getFullYear()}-${pad(base.getMonth() + 1)}-${pad(base.getDate())}`;
    const quota = PLAN_INFO[tier]?.quota ?? 0;
    db.prepare(`UPDATE users SET plan = ?, plan_expires_at = ?, quota_points = quota_points + ? WHERE id = ?`).run(
      tier,
      newExpiry,
      quota,
      user.id
    );
    db.prepare(`INSERT INTO coupon_claims (coupon_id, user_id, kind, plan_tier, plan_days) VALUES (?, ?, 'plan', ?, ?)`).run(
      coupon.id,
      user.id,
      tier,
      coupon.plan_days
    );
    db.prepare(`UPDATE coupons SET claimed = claimed + 1 WHERE id = ? AND claimed < max_claims`).run(coupon.id);
    if (quota > 0) {
      db.prepare(`INSERT INTO transactions (user_id, kind, amount, balance, note) VALUES (?, 'subscribe', ?, ?, ?)`).run(
        user.id,
        quota,
        user.points,
        `兑换码 ${coupon.code} 发放 ${PLAN_INFO[tier]?.name ?? tier} ${coupon.plan_days} 天额度`
      );
    }
    db.prepare(`INSERT INTO audits (user_id, action, detail) VALUES (?, '优惠券兑换', ?)`).run(
      user.id,
      `${coupon.code} → ${tier.toUpperCase()} ${coupon.plan_days} 天`
    );
    return {
      kind: 'plan',
      points: 0,
      planTier: tier,
      planDays: coupon.plan_days,
      skuKey: tier,
      summary: `${(tier ?? 'vip').toUpperCase()} 会员已延长 ${coupon.plan_days} 天`,
    };
  });

  try {
    return claim.immediate();
  } catch (e) {
    // 业务校验错误原样抛出；并发写锁冲突（SQLITE_BUSY）转成可操作文案
    const msg = e instanceof Error ? e.message : '';
    if (msg.includes('SQLITE_BUSY')) throw new Error('当前兑换人数过多，请稍后再试');
    throw e;
  }
}

export function listCouponsForAdmin(): Array<Coupon & { redeem_count: number }> {
  const db = getDb();
  return db
    .prepare(
      `SELECT c.*, (SELECT COUNT(*) FROM coupon_claims cc WHERE cc.coupon_id = c.id) AS redeem_count
       FROM coupons c ORDER BY c.id DESC LIMIT 200`
    )
    .all() as Array<Coupon & { redeem_count: number }>;
}

export function listUserClaims(userId: number): Array<CouponClaim & { code: string }> {
  const db = getDb();
  return db
    .prepare(
      `SELECT cc.*, c.code FROM coupon_claims cc JOIN coupons c ON c.id = cc.coupon_id
       WHERE cc.user_id = ? ORDER BY cc.id DESC LIMIT 20`
    )
    .all(userId) as Array<CouponClaim & { code: string }>;
}
