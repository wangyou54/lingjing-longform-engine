'use server';

import { revalidatePath } from 'next/cache';
import { getDb } from '../db';
import { getCurrentUser } from '../auth';
import { PLAN_INFO, RECHARGE_PACKAGES } from '../pricing';
import { localDate } from '../utils';
import type { User } from '../types';

async function user() {
  const u = await getCurrentUser();
  if (!u) throw new Error('请先登录');
  return u;
}

export async function checkInAction() {
  try {
    const u = await user();
    const db = getDb();
    const today = localDate();
    const last = u.checkin_at?.slice(0, 10);
    if (last === today) return { ok: false, error: '今天已经签到过了' };
    const newPoints = u.points + 120;
    db.prepare(`UPDATE users SET points = ?, checkin_at = datetime('now','localtime') WHERE id = ?`).run(newPoints, u.id);
    db.prepare(`INSERT INTO transactions (user_id, kind, amount, balance, note) VALUES (?, 'checkin', 120, ?, '每日签到')`).run(
      u.id,
      newPoints
    );
    revalidatePath('/app');
    revalidatePath('/app/billing');
    return { ok: true, points: 120 };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '签到失败' };
  }
}

export async function purchaseAction(packageKey: string) {
  try {
    const u = await user();
    const pkg = RECHARGE_PACKAGES.find((p) => p.key === packageKey);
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

export async function subscribeAction(plan: 'vip' | 'svip') {
  try {
    const u = await user();
    if (u.plan === plan) return { ok: false, error: '当前已是该会员等级' };
    if (u.plan === 'svip' && plan === 'vip') return { ok: false, error: 'SVIP 不支持降级到 VIP' };
    const db = getDb();
    const info = PLAN_INFO[plan];
    const expires = localDate(30);
    db.prepare(`UPDATE users SET plan = ?, plan_expires_at = ?, quota_points = quota_points + ? WHERE id = ?`).run(
      plan,
      expires,
      info.quota,
      u.id
    );
    db.prepare(`INSERT INTO transactions (user_id, kind, amount, balance, note) VALUES (?, 'subscribe', ?, ?, ?)`).run(
      u.id,
      info.quota,
      u.points,
      `订阅 ${info.name} 月度会员，发放 ${info.quota} 额度积分`
    );
    db.prepare(`INSERT INTO audits (user_id, action, detail) VALUES (?, '订阅会员', ?)`).run(u.id, `${plan} ¥${info.price}/月`);
    revalidatePath('/app');
    revalidatePath('/app/billing');
    return { ok: true, plan, quota: info.quota };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '订阅失败' };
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
