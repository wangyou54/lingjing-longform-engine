import test from 'node:test';
import assert from 'node:assert/strict';
import { getDb } from '../lib/db';
import { creditPackSummary, listCreditPacks, purchaseCreditPack } from '../lib/credit-packs';
import type { User } from '../lib/types';

const db = getDb();
const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

function makeUser(points = 0, quota = 0): User {
  return db
    .prepare(
      `INSERT INTO users (email, password_hash, name, role, plan, points, quota_points)
       VALUES (?, 'x', ?, 'user', 'free', ?, ?) RETURNING *`
    )
    .get(`pack-${uniq()}@test.local`, 'pack', points, quota) as User;
}

test('计量包目录：默认配置存在且按排序返回', () => {
  const packs = listCreditPacks();
  assert.ok(packs.length >= 4);
  assert.equal(packs[0].key, 'pack_5k');
  assert.ok(packs.every((p) => p.points > 0 && p.price > 0 && p.validity_days > 0));
});

test('购买计量包：额度并入额度池，记录面额、到期与流水', () => {
  const user = makeUser(1000, 0);
  const res = purchaseCreditPack(user, 'pack_5k');
  assert.equal(res.added, 5250);
  assert.ok(res.expiresAt);

  const row = db.prepare(`SELECT quota_points FROM users WHERE id = ?`).get(user.id) as { quota_points: number };
  assert.equal(row.quota_points, 5250);

  const packs = db.prepare(`SELECT * FROM user_credit_packs WHERE user_id = ?`).all(user.id) as any[];
  assert.equal(packs.length, 1);
  assert.equal(packs[0].points, 5250);
  assert.equal(packs[0].pack_key, 'pack_5k');
  assert.ok(packs[0].expires_at);

  const tx = db
    .prepare(`SELECT * FROM transactions WHERE user_id = ? AND kind = 'pack_purchase'`)
    .get(user.id) as any;
  assert.ok(tx);
  assert.equal(tx.amount, 5250);

  const summary = creditPackSummary(user.id);
  assert.equal(summary.active, 1);
  assert.equal(summary.totalPoints, 5250);
});

test('重复购买累加额度；无效或下架的包拒绝购买', () => {
  const user = makeUser(0, 0);
  purchaseCreditPack(user, 'pack_5k');
  purchaseCreditPack(user, 'pack_5k');

  const row = db.prepare(`SELECT quota_points FROM users WHERE id = ?`).get(user.id) as { quota_points: number };
  assert.equal(row.quota_points, 10500);
  assert.equal(creditPackSummary(user.id).active, 2);

  assert.throws(() => purchaseCreditPack(user, 'not-exists'), /不存在|下架/);

  db.prepare(`UPDATE credit_packs SET enabled = 0 WHERE key = 'pack_100k'`).run();
  assert.throws(() => purchaseCreditPack(user, 'pack_100k'), /不存在|下架/);
  db.prepare(`UPDATE credit_packs SET enabled = 1 WHERE key = 'pack_100k'`).run();
});

test('额度优先于充值积分：购买只加 quota，不动 points', () => {
  const user = makeUser(800, 100);
  purchaseCreditPack(user, 'pack_20k');
  const row = db.prepare(`SELECT points, quota_points FROM users WHERE id = ?`).get(user.id) as {
    points: number;
    quota_points: number;
  };
  assert.equal(row.points, 800);
  // pack_20k = 20000 + 1200 赠送，叠加原有 100 额度
  assert.equal(row.quota_points, 21300);
});
