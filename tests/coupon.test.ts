import test from 'node:test';
import assert from 'node:assert/strict';
import { getDb } from '../lib/db';
import { redeemCoupon, normalizeCode, listUserClaims } from '../lib/coupons';
import type { User } from '../lib/types';

const db = getDb();
const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

function makeUser(plan = 'free', points = 0, planExpiresAt: string | null = null): User {
  const id = (
    db
      .prepare(`INSERT INTO users (email, password_hash, name, role, plan, points, plan_expires_at) VALUES (?, 'x', ?, 'user', ?, ?, ?) RETURNING id`)
      .get(`coupon-${uniq()}@test.local`, '券友', plan, points, planExpiresAt) as { id: number }
  ).id;
  return db.prepare(`SELECT * FROM users WHERE id = ?`).get(id) as unknown as User;
}

function addCoupon(opts: {
  kind: 'points' | 'plan';
  points?: number;
  planTier?: string;
  planDays?: number;
  maxClaims?: number;
  enabled?: number;
  expiresAt?: string;
  note?: string;
}) {
  const code = `T${uniq().toUpperCase().replace(/-/g, '')}`.slice(0, 20);
  db.prepare(
    `INSERT INTO coupons (code, kind, points, plan_tier, plan_days, max_claims, note, expires_at, enabled)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    code,
    opts.kind,
    opts.points ?? 0,
    opts.planTier ?? null,
    opts.planDays ?? 0,
    opts.maxClaims ?? 1,
    opts.note ?? '',
    opts.expiresAt ?? null,
    opts.enabled ?? 1
  );
  return code;
}

const today = () => {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

const daysLater = (base: string, days: number) => {
  const [y, m, d] = base.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + days);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
};

test('积分券：兑换到账、写流水、计数与领取记录', () => {
  const u = makeUser('free', 100);
  const code = addCoupon({ kind: 'points', points: 500, maxClaims: 5, note: '活动' });
  const result = redeemCoupon(u, code.toLowerCase());
  assert.equal(result.kind, 'points');
  assert.equal(result.points, 500);
  const after = db.prepare(`SELECT points FROM users WHERE id = ?`).get(u.id) as { points: number };
  assert.equal(after.points, 600);
  const coupon = db.prepare(`SELECT claimed FROM coupons WHERE code = ?`).get(normalizeCode(code)) as { claimed: number };
  assert.equal(coupon.claimed, 1);
  const tx = db.prepare(`SELECT kind, amount FROM transactions WHERE user_id = ? AND kind = 'grant' ORDER BY id DESC LIMIT 1`).get(u.id) as any;
  assert.equal(tx.amount, 500);
  assert.equal(listUserClaims(u.id).length, 1);
});

test('同一用户不能重复领取同一张券', () => {
  const u = makeUser();
  const code = addCoupon({ kind: 'points', points: 100, maxClaims: 5 });
  redeemCoupon(u, code);
  assert.throws(() => redeemCoupon(u, code), /已经兑换过/);
});

test('限量码被领完后提示已领完，且不超发', () => {
  const code = addCoupon({ kind: 'points', points: 50, maxClaims: 1 });
  const u1 = makeUser();
  const u2 = makeUser();
  redeemCoupon(u1, code);
  assert.throws(() => redeemCoupon(u2, code), /已被领完/);
  const row = db
    .prepare(`SELECT claimed, (SELECT COUNT(*) FROM coupon_claims WHERE coupon_id = coupons.id) AS claims FROM coupons WHERE code = ?`)
    .get(code) as { claimed: number; claims: number };
  assert.equal(row.claimed, 1);
  assert.equal(row.claims, 1);
});

test('停用与过期券被拒绝', () => {
  const u = makeUser();
  const disabled = addCoupon({ kind: 'points', points: 10, enabled: 0 });
  assert.throws(() => redeemCoupon(u, disabled), /已停用/);
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const expired = addCoupon({ kind: 'points', points: 10, expiresAt: yesterday });
  assert.throws(() => redeemCoupon(u, expired), /已过兑换截止/);
});

test('会员券：免费用户从今天起算并发放当月额度', () => {
  const u = makeUser('free', 0, null);
  const code = addCoupon({ kind: 'plan', planTier: 'vip', planDays: 30 });
  const result = redeemCoupon(u, code);
  assert.equal(result.kind, 'plan');
  const after = db.prepare(`SELECT plan, plan_expires_at, quota_points FROM users WHERE id = ?`).get(u.id) as any;
  assert.equal(after.plan, 'vip');
  assert.equal(after.plan_expires_at.slice(0, 10), daysLater(today(), 30));
  assert.ok(Number(after.quota_points) > 0);
});

test('会员券：未到期用户从到期日续期，不重置', () => {
  const future = daysLater(today(), 10);
  const u = makeUser('vip', 0, future);
  const code = addCoupon({ kind: 'plan', planTier: 'vip', planDays: 15 });
  redeemCoupon(u, code);
  const after = db.prepare(`SELECT plan_expires_at FROM users WHERE id = ?`).get(u.id) as { plan_expires_at: string };
  assert.equal(after.plan_expires_at.slice(0, 10), daysLater(future, 15));
});

test('不存在的码给出可读错误', () => {
  const u = makeUser();
  assert.throws(() => redeemCoupon(u, 'NO-SUCH-CODE'), /不存在/);
});
