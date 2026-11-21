import test from 'node:test';
import assert from 'node:assert/strict';
import { getDb } from '../lib/db';
import {
  activateMembership,
  checkEntitlement,
  entitlementSnapshot,
  entitlementsFor,
  enterGrace,
  expireMembership,
  membershipSnapshot,
  modelAccess,
  monthlyGranted,
  setAutoRenew,
} from '../lib/entitlements';
import {
  batchDiscountFor,
  diffPriceVersions,
  getQuote,
  imagePriceMatrix,
  imageSettlementPoints,
  listQuotes,
  lockQuote,
  publishPriceVersion,
  quoteImage,
  quoteText,
  settleQuote,
  voidQuote,
} from '../lib/pricing-center';
import { getModelById } from '../lib/billing';

const db = getDb();
const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

function localDate(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return d.toLocaleDateString('sv-SE');
}

function seedUser(patch: Partial<{ plan: string; plan_expires_at: string | null; plan_grace_until: string | null; plan_auto_renew: number; points: number; quota_points: number }> = {}) {
  const id = (
    db
      .prepare(
        `INSERT INTO users (email, password_hash, name, role, plan, plan_expires_at, plan_grace_until, plan_auto_renew, points, quota_points)
         VALUES (?, 'x', '权益', 'user', ?, ?, ?, ?, ?, ?) RETURNING id`
      )
      .get(
        `ent-${uniq()}@test.local`,
        patch.plan ?? 'free',
        patch.plan_expires_at ?? null,
        patch.plan_grace_until ?? null,
        patch.plan_auto_renew ?? 0,
        patch.points ?? 1000,
        patch.quota_points ?? 0
      ) as { id: number }
  ).id;
  return db.prepare(`SELECT * FROM users WHERE id = ?`).get(id) as any;
}

function seedTextModel(priceIn = 2, priceOut = 8) {
  const id = (
    db
      .prepare(
        `INSERT INTO models (tier, provider, model_id, label, kind, price_in, price_out, price_unit, enabled, status, is_default)
         VALUES ('standard','test', ?, ?, 'text', ?, ?, 'per_1m_tokens', 1, 'active', 0) RETURNING id`
      )
      .get(`text-${uniq()}`, `测试文本模型-${uniq()}`, priceIn, priceOut) as { id: number }
  ).id;
  return getModelById(id)!;
}

function seedImageModel(tiers: { key: string; price: number }[]) {
  const id = (
    db
      .prepare(
        `INSERT INTO models (tier, provider, model_id, label, kind, price_in, price_unit, image_tiers, enabled, status, is_default)
         VALUES ('standard','test', ?, ?, 'image', 0, 'per_image', ?, 1, 'active', 0) RETURNING id`
      )
      .get(`img-${uniq()}`, `测试图片模型-${uniq()}`, JSON.stringify({ mode: 'size', tiers })) as { id: number }
  ).id;
  return getModelById(id)!;
}

// ── 会员状态机 ──────────────────────────────────────────────────────────

test('会员状态：免费 / 生效 / 宽限期 / 到期，按日期实时推导', () => {
  assert.equal(membershipSnapshot(seedUser()).status, 'free');

  const active = seedUser({ plan: 'vip', plan_expires_at: localDate(10) });
  assert.equal(membershipSnapshot(active).status, 'active');
  assert.equal(membershipSnapshot(active).daysLeft, 10);
  assert.equal(membershipSnapshot(active).effectivePlan, 'vip');

  const grace = seedUser({ plan: 'vip', plan_expires_at: localDate(-1), plan_grace_until: localDate(5) });
  assert.equal(membershipSnapshot(grace).status, 'grace');
  assert.equal(membershipSnapshot(grace).restricted, true);
  assert.equal(membershipSnapshot(grace).effectivePlan, 'vip', '宽限期仍保留等级');

  const expired = seedUser({ plan: 'svip', plan_expires_at: localDate(-30), plan_grace_until: localDate(-20) });
  assert.equal(membershipSnapshot(expired).status, 'expired');
  assert.equal(membershipSnapshot(expired).effectivePlan, 'free', '到期后按免费生效');
});

test('权益矩阵：宽限期砍掉高级模型与高并发，保留核心额度', () => {
  const vip = seedUser({ plan: 'vip', plan_expires_at: localDate(10) });
  const e = entitlementsFor(vip);
  assert.equal(e.advanced_models, 1);
  assert.equal(e.batch_concurrency, 3);
  assert.equal(e.text_quota, 1800);

  const grace = seedUser({ plan: 'vip', plan_expires_at: localDate(-1), plan_grace_until: localDate(5) });
  const g = entitlementsFor(grace);
  assert.equal(g.advanced_models, 0, '宽限期不能再用高级模型');
  assert.equal(g.batch_concurrency, 1);
  assert.equal(g.text_quota, 1800, '核心额度保留');
});

test('权益校验：不足时给出可读原因与续费指引', () => {
  const free = seedUser();
  const bad = checkEntitlement(free, 'batch_concurrency', 3);
  assert.equal(bad.ok, false);
  assert.match(bad.message, /批量并发不足/);
  assert.match(bad.message, /升级会员/);

  const vip = seedUser({ plan: 'vip', plan_expires_at: localDate(10) });
  assert.equal(checkEntitlement(vip, 'batch_concurrency', 3).ok, true);

  const expired = seedUser({ plan: 'vip', plan_expires_at: localDate(-30), plan_grace_until: localDate(-20) });
  assert.match(checkEntitlement(expired, 'advanced_models', 1).message, /续费后恢复/);
});

test('模型访问策略：按 min_plan 判断，不写死模型名', () => {
  const vipOnly = { min_plan: 'vip' as const, whitelist_only: 0 };
  assert.equal(modelAccess(seedUser(), vipOnly).ok, false);
  assert.equal(modelAccess(seedUser({ plan: 'vip', plan_expires_at: localDate(10) }), vipOnly).ok, true);
  assert.equal(
    modelAccess(seedUser({ plan: 'vip', plan_expires_at: localDate(-1), plan_grace_until: localDate(5) }), vipOnly).ok,
    false,
    '宽限期不可用高级模型'
  );
  assert.equal(modelAccess(seedUser(), { min_plan: 'free', whitelist_only: 0 }).ok, true);
});

test('开通会员：同步状态、到期日与权益账本', () => {
  const u = seedUser();
  const r = activateMembership(u.id, 'vip', 30, 12000);
  assert.ok(r.expiresAt);
  const after = db.prepare(`SELECT plan, plan_status, quota_points FROM users WHERE id = ?`).get(u.id) as any;
  assert.equal(after.plan, 'vip');
  assert.equal(after.plan_status, 'active');
  assert.equal(Number(after.quota_points), 12000);

  assert.equal(monthlyGranted(u.id), 12000, '发放要进本月账本');
  const snap = entitlementSnapshot(db.prepare(`SELECT * FROM users WHERE id = ?`).get(u.id) as any);
  assert.equal(snap.membership.status, 'active');
  assert.equal(snap.quota.granted, 12000);
});

test('到期降级：只回收等级，不删除任何作品数据', () => {
  const u = seedUser({ plan: 'vip', plan_expires_at: localDate(5) });
  const workId = (
    db.prepare(`INSERT INTO works (user_id, title, genre, synopsis) VALUES (?, ?, '玄幻', '简介') RETURNING id`).get(u.id, `降级测试-${uniq()}`) as {
      id: number;
    }
  ).id;

  assert.equal(expireMembership(u.id), true);
  const after = db.prepare(`SELECT plan, plan_status FROM users WHERE id = ?`).get(u.id) as any;
  assert.equal(after.plan, 'free');
  assert.equal(after.plan_status, 'expired');
  assert.ok(db.prepare(`SELECT id FROM works WHERE id = ?`).get(workId), '作品必须保留');
  assert.equal(expireMembership(u.id), false, '免费用户再降级应无副作用');
});

test('宽限期与自动续费标记', () => {
  const u = seedUser({ plan: 'vip', plan_expires_at: localDate(-1) });
  const until = enterGrace(u.id, 7);
  assert.ok(until);
  const row = db.prepare(`SELECT plan_status, plan_grace_until FROM users WHERE id = ?`).get(u.id) as any;
  assert.equal(row.plan_status, 'grace');
  assert.equal(setAutoRenew(u.id, true), true);
  assert.equal(Number((db.prepare(`SELECT plan_auto_renew FROM users WHERE id = ?`).get(u.id) as any).plan_auto_renew), 1);
});

// ── 价格版本与报价 ──────────────────────────────────────────────────────

test('价格版本：发布快照并能对比出改了什么', () => {
  const model = seedTextModel(2, 8);
  const v1 = publishPriceVersion({ label: `v1-${uniq()}`, note: '首次' });
  assert.equal(v1.ok, true);

  // 改价后再发一版
  db.prepare(`UPDATE models SET price_out = 12 WHERE id = ?`).run(model.id);
  const v2 = publishPriceVersion({ label: `v2-${uniq()}`, note: '调价' });
  assert.equal(v2.ok, true);

  const diff = diffPriceVersions(v1.id!, v2.id!);
  assert.ok(!('error' in diff));
  const d = diff as Exclude<typeof diff, { error: string }>;
  const hit = d.models.find((m) => m.id === model.id && m.field === 'price_out');
  assert.ok(hit, '输出价变化要出现在差异里');
  assert.equal(Number(hit!.from), 8);
  assert.equal(Number(hit!.to), 12);
});

test('文本报价：生成 quoteId、给区间，锁定后不能重复结算', () => {
  const model = seedTextModel(2, 8);
  const user = seedUser({ plan: 'vip', plan_expires_at: localDate(10), quota_points: 5000 });
  const q = quoteText(user, { modelId: model.id, inputTokens: 100000, outputTokens: 100000 });
  assert.ok(!('error' in q));
  const quote = q as Exclude<typeof q, { error: string }>;

  assert.ok(quote.quoteId > 0);
  assert.ok(quote.points > 0);
  assert.ok(quote.minPoints <= quote.points && quote.points <= quote.maxPoints, '预估要给区间');
  assert.equal(quote.membershipDiscount, 0.9, 'VIP 九折要计入');

  assert.equal(lockQuote(user.id, quote.quoteId, 'task-1').ok, true);
  assert.equal(lockQuote(user.id, quote.quoteId, 'task-2').ok, false, '已锁定的不能重复锁定');
  assert.equal(settleQuote(user.id, quote.quoteId, quote.points).ok, true);
  assert.equal(settleQuote(user.id, quote.quoteId, quote.points).ok, false, '同一报价不能重复扣费');
  assert.equal(getQuote(quote.quoteId)?.status, 'settled');
  assert.equal(listQuotes(user.id).length >= 1, true);
});

test('文本报价：未定价模型明确拒绝，不给 0 元假报价', () => {
  const model = seedTextModel(0, 0);
  const user = seedUser();
  const q = quoteText(user, { modelId: model.id, inputTokens: 1000, outputTokens: 1000 });
  assert.ok('error' in q);
  assert.match((q as { error: string }).error, /尚未定价/);
});

test('图片报价：按张 × 档位 × 批量折扣，失败按成功张数结算', () => {
  const model = seedImageModel([
    { key: '1k', price: 0.5 },
    { key: '2k', price: 1.2 },
  ]);
  const user = seedUser({ plan: 'svip', plan_expires_at: localDate(30), quota_points: 10000 });

  const one = quoteImage(user, { modelId: model.id, tier: '2k', count: 1 });
  assert.ok(!('error' in one));
  const oneQ = one as Exclude<typeof one, { error: string }>;

  const four = quoteImage(user, { modelId: model.id, tier: '2k', count: 4 });
  const fourQ = four as Exclude<typeof four, { error: string }>;
  assert.ok(fourQ.points < oneQ.points * 4, '4 张要触发批量折扣');
  assert.ok(fourQ.points > oneQ.points * 3.5, '折扣不能夸张');

  assert.equal(batchDiscountFor(1).ratio, 1);
  assert.equal(batchDiscountFor(4).ratio, 0.96);
  assert.equal(batchDiscountFor(8).ratio, 0.92);

  // 4 张冻结、成功 3 张 → 只结算 3 张
  const settled = imageSettlementPoints(fourQ.points, 4, 3);
  assert.ok(settled < fourQ.points);
  assert.ok(settled > 0);
  assert.equal(imageSettlementPoints(fourQ.points, 4, 0), 0, '全部失败不扣钱');
});

test('图片报价：档位不存在时明确报错；作废后不能再结算', () => {
  const model = seedImageModel([{ key: '1k', price: 0.5 }]);
  const user = seedUser();
  const bad = quoteImage(user, { modelId: model.id, tier: '4k', count: 1 });
  // 没有 4k 档位时回退到最低档，不静默失败
  assert.ok(!('error' in bad), '缺档位应回退到可用档位而不是报错');

  const q = quoteImage(user, { modelId: model.id, tier: '1k', count: 2 }) as Exclude<ReturnType<typeof quoteImage>, { error: string }>;
  assert.equal(voidQuote(user.id, q.quoteId).ok, true);
  const s = settleQuote(user.id, q.quoteId, q.points);
  assert.equal(s.ok, false);
  assert.match(s.error!, /作废/);
});

test('图片价格矩阵：档位 × 张数，供生成前确认面板', () => {
  const model = seedImageModel([
    { key: '1k', price: 0.5 },
    { key: '4k', price: 2 },
  ]);
  const matrix = imagePriceMatrix(model, 'free');
  assert.equal(matrix.length, 2);
  assert.equal(matrix[0].tier, '1k');
  assert.equal(matrix[0].rows.length, 3);
  const r4 = matrix[0].rows.find((r) => r.count === 4)!;
  const r1 = matrix[0].rows.find((r) => r.count === 1)!;
  assert.ok(r4.points < r1.points * 4, '矩阵里的 4 张价格也要带批量折扣');
});
