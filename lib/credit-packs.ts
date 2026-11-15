import { getDb } from './db';
import type { User } from './types';

/**
 * 计量包（Credit Packs，对应方案 6.36）。
 *
 * 与「充值包」的区别：计量包是带有效期的大额额度包。
 * 购买后点数并入 users.quota_points，沿用现有「会员额度先于充值积分消耗」的顺序，
 * 因此不需要改动扣费主链路；user_credit_packs 负责记录面额、价格与到期日。
 *
 * 已知边界：额度并入共享池后无法精确追踪「某一包还剩多少」，
 * 到期也不自动回收未用部分（与会员额度同规则）。页面展示面额与到期，不虚构剩余。
 */

export interface CreditPack {
  id: number;
  key: string;
  name: string;
  points: number;
  bonus: number;
  price: number;
  validity_days: number;
  description: string;
  enabled: number;
  sort: number;
}

export interface UserCreditPack {
  id: number;
  user_id: number;
  pack_key: string;
  name: string;
  points: number;
  price: number;
  expires_at: string;
  status: string;
  created_at: string;
}

export function listCreditPacks(): CreditPack[] {
  return getDb()
    .prepare(`SELECT * FROM credit_packs WHERE enabled = 1 ORDER BY sort, id`)
    .all() as CreditPack[];
}

export function listUserCreditPacks(userId: number, limit = 12): UserCreditPack[] {
  return getDb()
    .prepare(`SELECT * FROM user_credit_packs WHERE user_id = ? ORDER BY id DESC LIMIT ?`)
    .all(userId, Math.max(1, Math.min(50, limit))) as UserCreditPack[];
}

function daysUntil(date: string): number {
  const target = new Date(`${date.slice(0, 10)}T00:00:00`).getTime();
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return Math.ceil((target - today) / 86400000);
}

export interface PackSummary {
  active: number;
  expiringSoon: number;
  totalPoints: number;
  expired: number;
}

export function creditPackSummary(userId: number): PackSummary {
  const rows = listUserCreditPacks(userId, 50);
  const active = rows.filter((r) => r.status === 'active' && daysUntil(r.expires_at) >= 0);
  return {
    active: active.length,
    expiringSoon: active.filter((r) => daysUntil(r.expires_at) <= 14).length,
    totalPoints: active.reduce((sum, r) => sum + r.points, 0),
    expired: rows.filter((r) => daysUntil(r.expires_at) < 0).length,
  };
}

export interface PurchaseResult {
  id: number;
  added: number;
  expiresAt: string;
  name: string;
}

/** 购买计量包：额度入池、写购买记录、流水与审计，全部在一个事务里 */
export function purchaseCreditPack(user: User, key: string): PurchaseResult {
  const db = getDb();
  const pack = db
    .prepare(`SELECT * FROM credit_packs WHERE key = ? AND enabled = 1`)
    .get(key) as CreditPack | undefined;
  if (!pack) throw new Error('计量包不存在或已下架');

  const added = pack.points + pack.bonus;
  if (added <= 0) throw new Error('计量包额度配置异常');

  const tx = db.transaction(() => {
    const row = db.prepare(`SELECT points FROM users WHERE id = ?`).get(user.id) as { points: number } | undefined;
    if (!row) throw new Error('账号不存在');

    const expires = db
      .prepare(`SELECT date('now','localtime', ?) AS d`)
      .get(`+${Math.max(1, pack.validity_days)} days`) as { d: string };

    db.prepare(`UPDATE users SET quota_points = quota_points + ? WHERE id = ?`).run(added, user.id);
    const info = db
      .prepare(
        `INSERT INTO user_credit_packs (user_id, pack_key, name, points, price, expires_at, status)
         VALUES (?, ?, ?, ?, ?, ?, 'active')`
      )
      .run(user.id, pack.key, pack.name, added, pack.price, expires.d);

    db.prepare(`INSERT INTO transactions (user_id, kind, amount, balance, note) VALUES (?, 'pack_purchase', ?, ?, ?)`).run(
      user.id,
      added,
      row.points,
      `计量包 ${pack.name} ¥${pack.price}（${pack.points}${pack.bonus ? ` + ${pack.bonus} 赠送` : ''}，有效 ${pack.validity_days} 天）`
    );
    db.prepare(`INSERT INTO audits (user_id, action, detail) VALUES (?, '计量包', ?)`).run(
      user.id,
      `${pack.key} · ¥${pack.price}`
    );

    return { id: Number(info.lastInsertRowid), added, expiresAt: expires.d, name: pack.name };
  });

  return tx.immediate();
}
