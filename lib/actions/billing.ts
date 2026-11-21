'use server';

import { revalidatePath } from 'next/cache';
import { cookies } from 'next/headers';
import { getDb } from '../db';
import { COOKIE, getCurrentUser } from '../auth';
import { hashPassword, verifyPassword } from '../crypto';
import { PERMANENT_PACKS, PLAN_INFO, RECHARGE_PACKAGES, SUBSCRIPTION_PLANS, VIP_PLANS } from '../pricing';
import { purchaseCreditPack } from '../credit-packs';
import { activateMembership, setAutoRenew } from '../entitlements';
import { activateSubscriptionTier, activateVipTier, applyResetCard } from '../subscription';
import { spinLottery } from '../lottery';
import { addDays, localDate } from '../utils';
import type { BillingMode, ResetCardKind, SubTier, VipTier } from '../types';

async function user() {
  const u = await getCurrentUser();
  if (!u) throw new Error('请先登录');
  return u;
}

const CHECKIN_REWARDS = [20, 30, 40, 50, 60, 80, 100];

export async function checkInAction() {
  try {
    const u = await user();
    const db = getDb();
    const today = localDate();
    const yesterday = localDate(-1);
    const last = u.checkin_at?.slice(0, 10);
    if (last === today) return { ok: false, error: '今天已经签到过了' };

    const prevStreak = Number(u.checkin_streak ?? 0);
    const nextStreak = last === yesterday ? (prevStreak >= 7 ? 1 : prevStreak + 1) : 1;
    const rewardPoints = CHECKIN_REWARDS[(nextStreak - 1) % 7] ?? 20;
    const bonusTicket = nextStreak === 7 ? 1 : 0;
    const promoExpiry = addDays(new Date(), 7).slice(0, 10);

    db.prepare(
      `UPDATE users
       SET promo_points = promo_points + ?,
           promo_expires_at = CASE WHEN promo_expires_at IS NULL OR promo_expires_at < ? THEN ? ELSE promo_expires_at END,
           lottery_tickets = lottery_tickets + ?,
           checkin_streak = ?,
           checkin_at = datetime('now','localtime')
       WHERE id = ?`
    ).run(rewardPoints, promoExpiry, promoExpiry, bonusTicket, nextStreak, u.id);

    db.prepare(`INSERT INTO transactions (user_id, kind, amount, balance, note) VALUES (?, 'checkin', ?, ?, ?)`).run(
      u.id,
      rewardPoints,
      u.points,
      `第 ${nextStreak}/7 天连续签到 · 体验池 +${rewardPoints} 点${bonusTicket ? ' + 幸运抽奖券 ×1' : ''}（有效期至 ${promoExpiry}）`
    );
    revalidatePath('/app');
    revalidatePath('/app/billing');
    return { ok: true, points: rewardPoints, streak: nextStreak, ticket: bonusTicket };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '签到失败' };
  }
}

export async function saveBillingModeAction(mode: BillingMode) {
  try {
    const u = await user();
    const valid: BillingMode[] = ['auto', 'prefer_sub', 'prefer_vip', 'prefer_points'];
    const next: BillingMode = valid.includes(mode) ? mode : 'auto';
    getDb().prepare(`UPDATE users SET billing_mode = ? WHERE id = ?`).run(next, u.id);
    getDb().prepare(`INSERT INTO audits (user_id, action, detail) VALUES (?, '切换扣费策略', ?)`).run(u.id, next);
    revalidatePath('/app');
    revalidatePath('/app/billing');
    revalidatePath('/app/settings');
    return { ok: true as const, mode: next };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : '设置失败' };
  }
}

export async function applyResetCardAction(cardKind: ResetCardKind) {
  try {
    const u = await user();
    const result = applyResetCard(u.id, cardKind);
    revalidatePath('/app');
    revalidatePath('/app/billing');
    return { ok: true as const, added: result.added, capApplied: result.capApplied, cardKind };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : '使用重置卡失败' };
  }
}

export async function spinLotteryAction(preferTicket = true) {
  try {
    const u = await user();
    const result = spinLottery(u.id, { preferTicket });
    revalidatePath('/app');
    revalidatePath('/app/billing');
    return {
      ok: true as const,
      prizeKey: result.prize.key,
      prizeLabel: result.prize.label,
      prizeKind: result.prize.kind,
      usedTicket: result.useTicket,
      costPoints: result.costPoints,
    };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : '抽奖失败' };
  }
}

export async function subscribeVipAction(vipTier: Exclude<VipTier, 'free'>) {
  try {
    const u = await user();
    const info = VIP_PLANS[vipTier];
    if (!info) return { ok: false, error: '无效的 VIP 套餐' };
    const act = activateVipTier(u.id, vipTier, info.days, '开通 VIP');
    revalidatePath('/app');
    revalidatePath('/app/billing');
    return { ok: true as const, ...act };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : '开通失败' };
  }
}

export async function subscribePlanAction(subTier: Exclude<SubTier, 'none'>) {
  try {
    const u = await user();
    const info = SUBSCRIPTION_PLANS[subTier];
    if (!info) return { ok: false, error: '无效的订阅套餐' };
    const act = activateSubscriptionTier(u.id, subTier, info.days, '开通订阅');
    revalidatePath('/app');
    revalidatePath('/app/billing');
    return { ok: true as const, ...act };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : '订阅失败' };
  }
}

export async function purchaseAction(packageKey: string) {
  try {
    const u = await user();
    const pkg =
      PERMANENT_PACKS.find((p) => p.key === packageKey) ?? RECHARGE_PACKAGES.find((p) => p.key === packageKey);
    if (!pkg) return { ok: false, error: '套餐不存在' };
    const db = getDb();
    const bonus = pkg.bonus;
    const newPoints = u.points + pkg.points + bonus;
    db.prepare(`UPDATE users SET points = ? WHERE id = ?`).run(newPoints, u.id);
    db.prepare(`INSERT INTO transactions (user_id, kind, amount, balance, note) VALUES (?, 'purchase', ?, ?, ?)`).run(
      u.id,
      pkg.points + bonus,
      newPoints,
      `充值 ${pkg.name} ¥${pkg.price}（${pkg.points}${bonus ? ` + ${bonus} 赠送` : ''}）`
    );
    db.prepare(`INSERT INTO audits (user_id, action, detail) VALUES (?, '充值', ?)`).run(
      u.id,
      `${pkg.key} · ¥${pkg.price}`
    );
    revalidatePath('/app');
    revalidatePath('/app/billing');
    return { ok: true, added: pkg.points + bonus };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '充值失败' };
  }
}

/** 计量包购买（演示支付，与充值包同一套模拟链路） */
export async function purchaseCreditPackAction(packKey: string) {
  try {
    const u = await user();
    const result = purchaseCreditPack(u, packKey);
    revalidatePath('/app');
    revalidatePath('/app/billing');
    return { ok: true, added: result.added, expiresAt: result.expiresAt, name: result.name };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '购买失败' };
  }
}

export async function subscribeAction(plan: 'vip' | 'svip') {
  try {
    const u = await user();
    if (u.plan === plan) return { ok: false, error: '当前已是该会员等级' };
    if (u.plan === 'svip' && plan === 'vip') return { ok: false, error: 'SVIP 不支持降级到 VIP' };
    const db = getDb();
    const info = PLAN_INFO[plan];
    // 统一走权益中心：同步 plan_status / 到期日，并写一条权益账本（方案 6.35.4 / 6.35.5）
    const act = activateMembership(u.id, plan, 30, info.quota);
    db.prepare(`INSERT INTO transactions (user_id, kind, amount, balance, note) VALUES (?, 'subscribe', ?, ?, ?)`).run(
      u.id,
      info.quota,
      u.points,
      `订阅 ${info.name} 月度会员，发放 ${info.quota} 额度积分`
    );
    db.prepare(`INSERT INTO audits (user_id, action, detail) VALUES (?, '订阅会员', ?)`).run(u.id, `${plan} ¥${info.price}/月`);
    revalidatePath('/app');
    revalidatePath('/app/billing');
    return { ok: true, plan, quota: info.quota, expiresAt: act.expiresAt };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '订阅失败' };
  }
}

/** 自动续费开关（方案 6.35.6 续费管理）：只改标记，不改已购权益 */
export async function toggleAutoRenewAction(on: boolean) {
  try {
    const u = await user();
    setAutoRenew(u.id, on);
    getDb().prepare(`INSERT INTO audits (user_id, action, detail) VALUES (?, ?, ?)`).run(u.id, on ? '开启自动续费' : '关闭自动续费', '会员中心');
    revalidatePath('/app/billing');
    return { ok: true, on };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '操作失败' };
  }
}

/**
 * 自动记忆花费护栏：单次与每日两层上限。
 * 0 表示该层不限制；任何一层触顶都会让自动压缩停止并转为待确认。
 */
export async function saveMemoryBudgetAction(input: { enabled: boolean; singleLimit: number; dailyLimit: number }) {
  try {
    const u = await user();
    const single = Math.max(0, Math.min(5000, Math.round((Number(input.singleLimit) || 0) * 10) / 10));
    const daily = Math.max(0, Math.min(50000, Math.round((Number(input.dailyLimit) || 0) * 10) / 10));
    getDb()
      .prepare(
        `UPDATE users SET auto_memory_enabled = ?, auto_memory_single_limit = ?, auto_memory_daily_limit = ? WHERE id = ?`
      )
      .run(input.enabled ? 1 : 0, single, daily, u.id);
    revalidatePath('/app/settings');
    return { ok: true, single, daily };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '保存失败' };
  }
}

export async function saveProfile(name: string) {
  try {
    const u = await user();
    if (!name.trim()) return { ok: false, error: '昵称不能为空' };
    getDb().prepare(`UPDATE users SET name = ? WHERE id = ?`).run(name.trim(), u.id);
    revalidatePath('/app/settings');
    revalidatePath('/app');
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '保存失败' };
  }
}

/**
 * 修改密码：必须先验证当前密码，防止会话被劫持后直接改密。
 * 成功后吊销该用户的**其他**全部会话——旧设备即使持有有效 token 也会被踢下线，
 * 当前会话保留，用户不会被自己改密码改到退出。
 */
export async function changePasswordAction(current: string, next: string) {
  try {
    const u = await user();
    if (!current || !next) return { ok: false, error: '请填写当前密码与新密码' };
    if (next.length < 6) return { ok: false, error: '新密码至少 6 位' };
    if (next === current) return { ok: false, error: '新密码不能与当前密码相同' };
    const db = getDb();
    const row = db.prepare(`SELECT password_hash FROM users WHERE id = ?`).get(u.id) as { password_hash: string };
    if (!row?.password_hash) return { ok: false, error: '账号数据异常，请重新登录后再试' };
    if (!verifyPassword(current, row.password_hash)) return { ok: false, error: '当前密码不正确' };
    db.prepare(`UPDATE users SET password_hash = ? WHERE id = ?`).run(hashPassword(next), u.id);
    const token = (await cookies()).get(COOKIE)?.value;
    if (token) {
      db.prepare(`DELETE FROM sessions WHERE user_id = ? AND token <> ?`).run(u.id, token);
    } else {
      db.prepare(`DELETE FROM sessions WHERE user_id = ?`).run(u.id);
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '修改失败' };
  }
}
