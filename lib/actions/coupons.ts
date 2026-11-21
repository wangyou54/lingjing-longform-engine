'use server';

import { revalidatePath } from 'next/cache';
import { randomBytes } from 'crypto';
import { getDb } from '../db';
import { getCurrentUser } from '../auth';
import { normalizeCode, redeemCoupon } from '../coupons';
import { PERMANENT_PACKS, SUBSCRIPTION_PLANS, VIP_PLANS } from '../pricing';
import type { CouponKind } from '../types';

async function user() {
  const u = await getCurrentUser();
  if (!u) throw new Error('请先登录');
  return u;
}

async function admin() {
  const u = await getCurrentUser();
  if (!u || u.role !== 'admin') throw new Error('需要运营权限');
  return u;
}

function revalidateBilling() {
  revalidatePath('/app');
  revalidatePath('/app/billing');
  revalidatePath('/admin/coupons');
}

/** 用户兑换：成功返回发放摘要 */
export async function redeemCouponAction(code: string) {
  try {
    const u = await user();
    const result = redeemCoupon(u, code);
    revalidateBilling();
    const message = result.summary || '兑换成功';
    return { ok: true as const, message, kind: result.kind, points: result.points };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : '兑换失败' };
  }
}

const CODE_RE = /^[A-Z0-9_-]{4,32}$/;

export async function adminCreateCoupon(input: {
  code: string;
  kind: CouponKind;
  points?: number;
  planTier?: 'vip' | 'svip';
  planDays?: number;
  skuKey?: string;
  maxClaims?: number;
  note?: string;
  expiresAt?: string;
}) {
  try {
    const a = await admin();
    const code = normalizeCode(input.code);
    if (!CODE_RE.test(code)) return { ok: false, error: '兑换码仅限 4–32 位大写字母、数字、- 或 _' };

    const validKinds: CouponKind[] = [
      'points',
      'plan',
      'vip_plan',
      'sub_plan',
      'pack',
      'quota_reset',
      'points_reset',
      'lottery_ticket',
    ];
    const kind: CouponKind = validKinds.includes(input.kind) ? input.kind : 'points';
    const skuKey = String(input.skuKey ?? '').trim();

    let points = Math.max(0, Math.round(Number(input.points) || 0));
    let planTier: 'vip' | 'svip' | null = null;
    let planDays = 0;

    if (kind === 'points') {
      if (points <= 0) return { ok: false, error: '积分券必须填写大于 0 的点数' };
    } else if (kind === 'pack') {
      const pack = PERMANENT_PACKS.find((p) => p.key === skuKey);
      if (!pack && points <= 0) return { ok: false, error: '请选择有效的永久算力包' };
      points = pack ? pack.points + pack.bonus : points;
    } else if (kind === 'plan') {
      planTier = input.planTier === 'svip' ? 'svip' : 'vip';
      planDays = Math.max(1, Math.round(Number(input.planDays) || 30));
    } else if (kind === 'vip_plan') {
      if (!(skuKey in VIP_PLANS)) return { ok: false, error: '请选择有效的 VIP 算力卡套餐' };
      const info = VIP_PLANS[skuKey as keyof typeof VIP_PLANS];
      planTier = info.mappedPlan === 'svip' ? 'svip' : 'vip';
      planDays = Math.max(1, Math.round(Number(input.planDays) || info.days));
    } else if (kind === 'sub_plan') {
      if (!(skuKey in SUBSCRIPTION_PLANS)) return { ok: false, error: '请选择有效的订阅套餐' };
      const info = SUBSCRIPTION_PLANS[skuKey as keyof typeof SUBSCRIPTION_PLANS];
      planTier = info.mappedPlan === 'svip' ? 'svip' : 'vip';
      planDays = Math.max(1, Math.round(Number(input.planDays) || info.days));
    } else if (kind === 'quota_reset' || kind === 'points_reset' || kind === 'lottery_ticket') {
      points = Math.max(1, Math.round(Number(input.points) || 1));
    }

    const maxClaims = Math.max(1, Math.round(Number(input.maxClaims) || 1));
    const note = (input.note ?? '').trim().slice(0, 120);
    const expiresAt = input.expiresAt?.trim() ? input.expiresAt.trim() : null;
    const db = getDb();
    const dup = db.prepare(`SELECT id FROM coupons WHERE code = ?`).get(code);
    if (dup) return { ok: false, error: '兑换码已存在，请换一个' };
    db.prepare(
      `INSERT INTO coupons (code, kind, points, plan_tier, plan_days, sku_key, max_claims, note, expires_at, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(code, kind, points, planTier, planDays, skuKey, maxClaims, note, expiresAt, a.id);
    db.prepare(`INSERT INTO audits (user_id, action, detail) VALUES (?, '创建优惠券', ?)`).run(
      a.id,
      `${code} · ${kind}${skuKey ? `(${skuKey})` : ''} · ${points || planDays} · 限 ${maxClaims} 次`
    );
    revalidateBilling();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '创建失败' };
  }
}

export async function adminBatchCreateCoupons(input: {
  prefix: string;
  count: number;
  kind: CouponKind;
  points?: number;
  planTier?: 'vip' | 'svip';
  planDays?: number;
  skuKey?: string;
  note?: string;
  expiresAt?: string;
}) {
  try {
    const a = await admin();
    const rawPrefix = normalizeCode(input.prefix).replace(/[^A-Z0-9_-]/g, '');
    if (rawPrefix.length < 2 || rawPrefix.length > 16) {
      return { ok: false as const, error: '前缀需为 2–16 位大写字母、数字、- 或 _' };
    }
    const count = Math.max(1, Math.min(100, Math.round(Number(input.count) || 1)));
    const validKinds: CouponKind[] = [
      'points',
      'plan',
      'vip_plan',
      'sub_plan',
      'pack',
      'quota_reset',
      'points_reset',
      'lottery_ticket',
    ];
    const kind: CouponKind = validKinds.includes(input.kind) ? input.kind : 'points';
    const skuKey = String(input.skuKey ?? '').trim();

    let points = Math.max(0, Math.round(Number(input.points) || 0));
    let planTier: 'vip' | 'svip' | null = null;
    let planDays = 0;

    if (kind === 'points') {
      if (points <= 0) return { ok: false as const, error: '积分券必须填写大于 0 的点数' };
    } else if (kind === 'pack') {
      const pack = PERMANENT_PACKS.find((p) => p.key === skuKey);
      if (!pack && points <= 0) return { ok: false as const, error: '请选择有效的永久算力包' };
      points = pack ? pack.points + pack.bonus : points;
    } else if (kind === 'plan') {
      planTier = input.planTier === 'svip' ? 'svip' : 'vip';
      planDays = Math.max(1, Math.round(Number(input.planDays) || 30));
    } else if (kind === 'vip_plan') {
      if (!(skuKey in VIP_PLANS)) return { ok: false as const, error: '请选择有效的 VIP 算力卡套餐' };
      const info = VIP_PLANS[skuKey as keyof typeof VIP_PLANS];
      planTier = info.mappedPlan === 'svip' ? 'svip' : 'vip';
      planDays = Math.max(1, Math.round(Number(input.planDays) || info.days));
    } else if (kind === 'sub_plan') {
      if (!(skuKey in SUBSCRIPTION_PLANS)) return { ok: false as const, error: '请选择有效的订阅套餐' };
      const info = SUBSCRIPTION_PLANS[skuKey as keyof typeof SUBSCRIPTION_PLANS];
      planTier = info.mappedPlan === 'svip' ? 'svip' : 'vip';
      planDays = Math.max(1, Math.round(Number(input.planDays) || info.days));
    } else if (kind === 'quota_reset' || kind === 'points_reset' || kind === 'lottery_ticket') {
      points = Math.max(1, Math.round(Number(input.points) || 1));
    }

    const note = (input.note ?? '').trim().slice(0, 120);
    const expiresAt = input.expiresAt?.trim() ? input.expiresAt.trim() : null;
    const db = getDb();
    const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const codes: string[] = [];

    const insertStmt = db.prepare(
      `INSERT INTO coupons (code, kind, points, plan_tier, plan_days, sku_key, max_claims, note, expires_at, created_by)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
    );
    const existsStmt = db.prepare(`SELECT 1 FROM coupons WHERE code = ?`);

    const tx = db.transaction(() => {
      for (let i = 0; i < count; i++) {
        let code = '';
        for (let attempt = 0; attempt < 20; attempt++) {
          const bytes = randomBytes(6);
          const suffix = Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join('');
          const candidate = `${rawPrefix}-${suffix}`.slice(0, 32);
          if (!existsStmt.get(candidate) && !codes.includes(candidate)) {
            code = candidate;
            break;
          }
        }
        if (!code) throw new Error('生成随机码冲突，请重试或换个前缀');
        insertStmt.run(code, kind, points, planTier, planDays, skuKey, note, expiresAt, a.id);
        codes.push(code);
      }
      db.prepare(`INSERT INTO audits (user_id, action, detail) VALUES (?, '批量生成卡密', ?)`).run(
        a.id,
        `${rawPrefix} ×${codes.length} · ${kind}${skuKey ? `(${skuKey})` : ''}`
      );
    });
    tx.immediate();
    revalidateBilling();
    return { ok: true as const, codes };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : '批量生成失败' };
  }
}

export async function adminToggleCoupon(id: number, enabled: boolean) {
  try {
    const a = await admin();
    const db = getDb();
    const row = db.prepare(`SELECT code FROM coupons WHERE id = ?`).get(id) as { code: string } | undefined;
    if (!row) return { ok: false, error: '优惠券不存在' };
    db.prepare(`UPDATE coupons SET enabled = ? WHERE id = ?`).run(enabled ? 1 : 0, id);
    db.prepare(`INSERT INTO audits (user_id, action, detail) VALUES (?, '优惠券状态', ?)`).run(
      a.id,
      `${row.code} → ${enabled ? '启用' : '停用'}`
    );
    revalidateBilling();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '操作失败' };
  }
}

export async function adminDeleteCoupon(id: number) {
  try {
    const a = await admin();
    const db = getDb();
    const row = db.prepare(`SELECT code FROM coupons WHERE id = ?`).get(id) as { code: string } | undefined;
    if (!row) return { ok: false, error: '优惠券不存在' };
    db.prepare(`DELETE FROM coupons WHERE id = ?`).run(id);
    db.prepare(`INSERT INTO audits (user_id, action, detail) VALUES (?, '删除优惠券', ?)`).run(a.id, row.code);
    revalidateBilling();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '删除失败' };
  }
}
