import test from 'node:test';
import assert from 'node:assert/strict';
import { getDb } from '../lib/db';
import { debitUser, isPromoEligibleModel, refundUser } from '../lib/billing';
import { buildQuotaPool } from '../lib/quota-pool';
import { resolveTextPricePoints, RESET_CARDS, SUBSCRIPTION_PLANS, VIP_PLANS } from '../lib/pricing';
import {
  activateSubscriptionTier,
  activateVipTier,
  applyResetCard,
  grantUserCard,
  syncUserLifecycle,
} from '../lib/subscription';
import { expectedLotteryValue, LOTTERY_COST_POINTS, spinLottery } from '../lib/lottery';
import { normalizeCode, redeemCoupon } from '../lib/coupons';
import { resolveSkuPurchaseUrl, sanitizePurchaseUrl, savePurchaseUrlsConfig } from '../lib/purchase-urls';
import { createTestCaptchaChallenge, verifyAuthChallenge } from '../lib/captcha';
import type { ModelConfig, User } from '../lib/types';

const db = getDb();
const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

function localDateOffset(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function createTestUser(patch: Partial<Record<string, any>> = {}): User {
  const id = (
    db
      .prepare(
        `INSERT INTO users (
           email, password_hash, name, role, plan, plan_expires_at,
           vip_tier, sub_tier, sub_expires_at, sub_quota_points, sub_quota_cap, sub_refresh_date,
           promo_points, promo_expires_at, quota_points, points, lottery_tickets
         ) VALUES (?, 'x', '测试员', 'user', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`
      )
      .get(
        `v3-${uniq()}@test.local`,
        patch.plan ?? 'free',
        patch.plan_expires_at ?? null,
        patch.vip_tier ?? 'free',
        patch.sub_tier ?? 'none',
        patch.sub_expires_at ?? null,
        patch.sub_quota_points ?? 0,
        patch.sub_quota_cap ?? 0,
        patch.sub_refresh_date ?? null,
        patch.promo_points ?? 0,
        patch.promo_expires_at ?? null,
        patch.quota_points ?? 0,
        patch.points ?? 0,
        patch.lottery_tickets ?? 0
      ) as { id: number }
  ).id;
  return db.prepare(`SELECT * FROM users WHERE id = ?`).get(id) as User;
}

test('v3.2 四层额度池：按 体验 -> 订阅日刷新 -> VIP周期 -> 永久算力 顺序扣费与按原路退回', () => {
  const u = createTestUser({
    plan: 'vip',
    plan_expires_at: localDateOffset(20),
    vip_tier: 'vip',
    sub_tier: 'sub_lite',
    sub_expires_at: localDateOffset(20),
    sub_quota_points: 200,
    sub_quota_cap: 260,
    sub_refresh_date: localDateOffset(0),
    promo_points: 100,
    promo_expires_at: localDateOffset(5),
    quota_points: 300,
    points: 400,
  });

  const pool = buildQuotaPool({
    plan: u.plan,
    vipTier: u.vip_tier,
    subTier: u.sub_tier,
    promoPoints: u.promo_points,
    subQuotaPoints: u.sub_quota_points,
    subQuotaCap: u.sub_quota_cap,
    quotaPoints: u.quota_points,
    permanentPoints: u.points,
  });
  assert.equal(pool.totalRemaining, 1000);
  assert.equal(pool.promoSharePct, 10);
  assert.equal(pool.subQuotaSharePct, 20);
  assert.equal(pool.quotaSharePct, 30);
  assert.equal(pool.permanentSharePct, 40);

  // 扣 650：100(promo) + 200(subQuota) + 300(quota) + 50(points)
  const charged = debitUser(u, 650, '四池顺位扣费');
  assert.equal(charged.promoUsed, 100);
  assert.equal(charged.subQuotaUsed, 200);
  assert.equal(charged.quotaUsed, 300);
  assert.equal(charged.pointsUsed, 50);
  assert.equal(charged.newPromo, 0);
  assert.equal(charged.newSubQuota, 0);
  assert.equal(charged.newQuota, 0);
  assert.equal(charged.newPoints, 350);

  // 原路退回全部 4 个池
  refundUser(u.id, charged, '失败退回四池');
  const after = db.prepare(`SELECT promo_points, sub_quota_points, quota_points, points FROM users WHERE id = ?`).get(u.id) as any;
  assert.equal(after.promo_points, 100);
  assert.equal(after.sub_quota_points, 200);
  assert.equal(after.quota_points, 300);
  assert.equal(after.points, 400);

  // 高阶模型禁止体验池（allowPromo = false）
  assert.equal(isPromoEligibleModel({ min_plan: 'svip', price_out: 10, kind: 'text' }), false);
  const skipPromo = debitUser(u, 250, '跳过体验池扣费', { allowPromo: false });
  assert.equal(skipPromo.promoUsed, 0);
  assert.equal(skipPromo.subQuotaUsed, 200);
  assert.equal(skipPromo.quotaUsed, 50);
});

test('v3.2 轨道二订阅每日零点刷新（不结转）与到期清理保留永久积分', () => {
  const u = createTestUser({ points: 500 });
  const act = activateSubscriptionTier(u.id, 'sub_pro', 30, '测试订阅');
  assert.equal(act.dailyQuota, SUBSCRIPTION_PLANS.sub_pro.dailyQuota);

  // 消耗到 120 点并模拟跨天（昨天刷新）
  db.prepare(`UPDATE users SET sub_quota_points = 120, sub_refresh_date = ? WHERE id = ?`).run(localDateOffset(-1), u.id);
  const refreshed = syncUserLifecycle(db.prepare(`SELECT * FROM users WHERE id = ?`).get(u.id) as User);
  assert.equal(refreshed.sub_quota_points, SUBSCRIPTION_PLANS.sub_pro.dailyQuota, '跨天后应重置为日上限且不累加');
  assert.equal(refreshed.sub_refresh_date, localDateOffset(0));

  // 到期清零订阅池但保留永久 points
  db.prepare(`UPDATE users SET sub_expires_at = ? WHERE id = ?`).run(localDateOffset(-1), u.id);
  const expired = syncUserLifecycle(db.prepare(`SELECT * FROM users WHERE id = ?`).get(u.id) as User);
  assert.equal(expired.sub_tier, 'none');
  assert.equal(expired.sub_quota_points, 0);
  assert.equal(expired.points, 500);
});

test('v3.2 重置卡防套利封顶：Ultra 额度重置封顶 1000 点 & VIP 积分重置封顶 1400 点且月限 3 张', () => {
  // Ultra 订阅上限 2300 点，消耗清零后用额度重置卡只能补 1000 点
  const ultraUser = createTestUser();
  activateSubscriptionTier(ultraUser.id, 'sub_ultra', 30, 'Ultra 测试');
  db.prepare(`UPDATE users SET sub_quota_points = 0 WHERE id = ?`).run(ultraUser.id);

  // Ultra 自带 1 张额度重置卡
  const r1 = applyResetCard(ultraUser.id, 'quota_reset');
  assert.equal(r1.added, RESET_CARDS.quota_reset.maxCap);
  assert.equal(r1.added, 1000);
  const afterUltra = db.prepare(`SELECT sub_quota_points FROM users WHERE id = ?`).get(ultraUser.id) as { sub_quota_points: number };
  assert.equal(afterUltra.sub_quota_points, 1000);

  // SVIP 周期基线 3600，用积分重置卡单张最多补至 1400 点，且每月限用 3 张
  const svipUser = createTestUser();
  activateVipTier(svipUser.id, 'svip', 30, 'SVIP 测试');
  assert.equal(VIP_PLANS.svip.quota, 3600);
  grantUserCard(svipUser.id, 'points_reset', 5, '测试卡包');

  for (let i = 1; i <= 3; i++) {
    db.prepare(`UPDATE users SET quota_points = 0 WHERE id = ?`).run(svipUser.id);
    const res = applyResetCard(svipUser.id, 'points_reset');
    assert.equal(res.added, 1400, `第 ${i} 次使用应严格封顶 1400 点`);
  }
  db.prepare(`UPDATE users SET quota_points = 0 WHERE id = ?`).run(svipUser.id);
  assert.throws(() => applyResetCard(svipUser.id, 'points_reset'), /3 张使用上限/);
});

test('v3.2 高级文本计价：长上下文阈值翻倍、独立缓存读价与 DeepSeek 高峰时段 2× 倍率', () => {
  const model: ModelConfig = {
    id: 999,
    tier: 'unified',
    provider: 'test',
    model_id: 'test-long',
    label: 'LongCtx',
    input_rate: 0.2,
    output_rate: 0.8,
    per1000: 0.72,
    enabled: 1,
    is_default: 0,
    whitelist_only: 0,
    api_base: null,
    api_key: null,
    notes: '',
    kind: 'text',
    price_in: 2,
    price_out: 8,
    price_unit: 'per_1m_tokens',
    currency: 'CNY',
    group_name: '',
    vendor: 'test',
    official_ref: '',
    recharge_price: '',
    subscription_price: '',
    multiplier_in: 1,
    multiplier_out: 1,
    tags: '',
    image_tiers: '[]',
    image_tokens: 0,
    min_plan: 'free',
    cost_in: 1,
    cost_out: 4,
    context_tier_threshold: 32768,
    price_in_long: 4,
    price_out_long: 16,
    price_cache_write: 2.5,
    price_cache_read: 0.2,
    peak_multiplier: 2,
    pricing_note: '',
    source: 'manual',
    status: 'active',
    discovered_at: null,
    retired_at: null,
    capabilities: '[]',
    supports_temperature: 1,
    token_field: 'max_tokens',
  };

  // 非高峰北京时间 10:00 (02:00 UTC) + 短上下文 (10000 in, 5000 out)
  // 10k/1M*2 + 5k/1M*8 = 0.02 + 0.04 = 0.06元 = 6点
  const offPeak = new Date('2026-11-21T02:00:00Z');
  const shortCost = resolveTextPricePoints(model, {
    inputTokens: 10000,
    outputTokens: 5000,
    plan: 'free',
    atDate: offPeak,
  });
  assert.equal(shortCost, 6);

  // 超 32k 阈值切换长上下文价 (50000 in, 5000 out)
  // 50k/1M*4 + 5k/1M*16 = 0.20 + 0.08 = 0.28元 = 28点
  const longCost = resolveTextPricePoints(model, {
    inputTokens: 50000,
    outputTokens: 5000,
    plan: 'free',
    atDate: offPeak,
  });
  assert.equal(longCost, 28);

  // 高峰时段北京时间 20:00 (12:00 UTC) 叠加 2× 倍率 -> 28 * 2 = 56点
  const peakTime = new Date('2026-11-21T12:00:00Z');
  const peakLongCost = resolveTextPricePoints(model, {
    inputTokens: 50000,
    outputTokens: 5000,
    plan: 'free',
    atDate: peakTime,
  });
  assert.equal(peakLongCost, 56);
});

test('v3.2 幸运转盘：正期望 (<50点) 验证、禁耗体验池规则与每日预算熔断', () => {
  const ev = expectedLotteryValue();
  assert.ok(ev < LOTTERY_COST_POINTS, `转盘期望 ${ev} 必须小于消耗 ${LOTTERY_COST_POINTS}`);

  // 只有体验积分但无永久/VIP算力与抽奖券 -> 不可抽奖
  const promoOnly = createTestUser({ promo_points: 500, points: 0, quota_points: 0, lottery_tickets: 0 });
  assert.throws(() => spinLottery(promoOnly.id), /余额不足/);

  // 使用免费抽奖券抽中 100 永久点（固定 rng 命中）
  const ticketUser = createTestUser({ lottery_tickets: 1, points: 0 });
  const res = spinLottery(ticketUser.id, { rng: () => 0.94, preferTicket: true });
  assert.equal(res.useTicket, true);
  const after = db.prepare(`SELECT points, lottery_tickets FROM users WHERE id = ?`).get(ticketUser.id) as any;
  assert.equal(after.lottery_tickets, 0);
  assert.ok(after.points >= 0);

  // 预算熔断：设每日预算极低（10点），即使随机 0.99 也只能落入低保体验奖
  db.prepare(`INSERT OR REPLACE INTO meta (k, v) VALUES ('lottery_daily_budget', '10')`).run();
  try {
    const rich = createTestUser({ points: 500 });
    const fallbackRes = spinLottery(rich.id, { rng: () => 0.995, preferTicket: false });
    assert.ok(fallbackRes.prize.key === 'pts_15' || fallbackRes.prize.key === 'pts_25');
  } finally {
    db.prepare(`DELETE FROM meta WHERE k = 'lottery_daily_budget'`).run();
  }
});

test('v3.2 多种类卡密兑换 & 外链购买网址消毒与回退拼接', () => {
  const u = createTestUser({ points: 0 });

  const makeCode = (kind: string, skuKey: string, points = 0, planDays = 30) => {
    const code = `V3-${kind.toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    db.prepare(
      `INSERT INTO coupons (code, kind, points, plan_days, sku_key, max_claims, enabled)
       VALUES (?, ?, ?, ?, ?, 5, 1)`
    ).run(normalizeCode(code), kind, points, planDays, skuKey);
    return code;
  };

  const cVip = makeCode('vip_plan', 'vip_mini', 0, 30);
  const rVip = redeemCoupon(u, cVip);
  assert.equal(rVip.skuKey, 'vip_mini');

  const cSub = makeCode('sub_plan', 'sub_lite', 0, 30);
  const rSub = redeemCoupon(u, cSub);
  assert.equal(rSub.skuKey, 'sub_lite');

  const cPack = makeCode('pack', 'p780', 780, 0);
  const rPack = redeemCoupon(u, cPack);
  assert.equal(rPack.points, 780);

  const cCard = makeCode('quota_reset', 'quota_reset', 2, 0);
  redeemCoupon(u, cCard);
  const cards = db.prepare(`SELECT SUM(remaining) AS c FROM user_cards WHERE user_id = ? AND card_kind = 'quota_reset'`).get(u.id) as { c: number };
  assert.equal(cards.c, 2);

  // 购买链接保存与消毒
  assert.equal(sanitizePurchaseUrl('javascript:alert(1)'), '');
  const saved = savePurchaseUrlsConfig({
    globalUrl: 'https://shop.example.com/pay',
    skuUrls: { vip_mini: 'https://vip.example.com/99', bad: 'javascript:void(0)' },
  });
  assert.equal(saved.skuUrls.bad, undefined);
  assert.equal(resolveSkuPurchaseUrl(saved, 'vip_mini'), 'https://vip.example.com/99');
  assert.equal(resolveSkuPurchaseUrl(saved, 'sub_lite'), 'https://shop.example.com/pay?sku=sub_lite');
  db.prepare(`DELETE FROM meta WHERE k = 'purchase_urls'`).run();
});

test('v3.2 用户自选扣费策略：可切换优先消耗订阅额度 / VIP额度 / 永久算力积分', () => {
  const u = createTestUser({
    plan: 'vip',
    plan_expires_at: localDateOffset(20),
    vip_tier: 'vip',
    sub_tier: 'sub_lite',
    sub_expires_at: localDateOffset(20),
    sub_quota_points: 150,
    sub_quota_cap: 150,
    sub_refresh_date: localDateOffset(0),
    sub_window_reset_at: '2099-01-01 00:00:00',
    sub_weekly_reset_at: '2099-01-08 00:00:00',
    sub_weekly_cap: 2200,
    promo_points: 100,
    promo_expires_at: localDateOffset(5),
    quota_points: 200,
    points: 300,
  });

  // 1) prefer_points：先扣永久算力池
  db.prepare(`UPDATE users SET billing_mode = 'prefer_points' WHERE id = ?`).run(u.id);
  const cPts = debitUser(u, 80, '优先永久算力');
  assert.equal(cPts.pointsUsed, 80);
  assert.equal(cPts.quotaUsed, 0);
  assert.equal(cPts.subQuotaUsed, 0);
  assert.equal(cPts.promoUsed, 0);
  refundUser(u.id, cPts, '恢复');

  // 2) prefer_vip：先扣 VIP 周期池
  db.prepare(`UPDATE users SET billing_mode = 'prefer_vip' WHERE id = ?`).run(u.id);
  const cVip = debitUser(u, 80, '优先VIP额度');
  assert.equal(cVip.quotaUsed, 80);
  assert.equal(cVip.pointsUsed, 0);
  assert.equal(cVip.subQuotaUsed, 0);
  refundUser(u.id, cVip, '恢复');

  // 3) prefer_sub：先扣订阅滚动窗口池并累入周消耗，高阶模型禁止消耗体验池
  db.prepare(`UPDATE users SET billing_mode = 'prefer_sub' WHERE id = ?`).run(u.id);
  const cSub = debitUser(u, 180, '优先订阅额度(含顺延)', { allowPromo: false });
  assert.equal(cSub.subQuotaUsed, 150);
  assert.equal(cSub.promoUsed, 0, '高阶模型跳过体验池');
  assert.equal(cSub.quotaUsed, 30);
});

test('v3.2 GPT/Claude 滚动窗口刷新与周额度上限钳制', () => {
  const u = createTestUser();
  activateSubscriptionTier(u.id, 'sub_max', 30, 'GPT 3h窗口测试');
  const maxCap = SUBSCRIPTION_PLANS.sub_max.dailyQuota; // 500
  const weeklyCap = SUBSCRIPTION_PLANS.sub_max.weeklyCap; // 9000

  // 消耗 200 点后模拟 3h 窗口到期但本周仍有余量
  debitUser(u, 200, '窗口消耗', { mode: 'prefer_sub' });
  db.prepare(`UPDATE users SET sub_window_reset_at = '2000-01-01 00:00:00' WHERE id = ?`).run(u.id);
  const afterWindow = syncUserLifecycle(db.prepare(`SELECT * FROM users WHERE id = ?`).get(u.id) as User);
  assert.equal(afterWindow.sub_quota_points, maxCap);
  assert.equal(afterWindow.sub_weekly_used, 200);

  // 模拟本周累计接近周上限（还剩 120 点空间），再次过窗时只能补充至周剩余 120 点
  db.prepare(
    `UPDATE users SET sub_weekly_used = ?, sub_window_reset_at = '2000-01-01 00:00:00' WHERE id = ?`
  ).run(weeklyCap - 120, u.id);
  const clamped = syncUserLifecycle(db.prepare(`SELECT * FROM users WHERE id = ?`).get(u.id) as User);
  assert.equal(clamped.sub_quota_points, 120, '滚动窗口刷新不得超过周上限剩余空间');
});

test('v3.2 登录/注册图片验证码 + 人机滑块核验与防重放', () => {
  const ch = createTestCaptchaChallenge();
  assert.ok(ch.imageDataUrl.startsWith('data:image/svg+xml;base64,'));
  const validProof = JSON.stringify({ nonce: ch.nonce, elapsedMs: 360, steps: 12, ratio: 0.99 });

  // 1) 未滑动 / 耗时过短的机器人请求被拒绝
  const botFail = verifyAuthChallenge({
    captchaToken: ch.token,
    captchaCode: ch.code,
    humanProof: JSON.stringify({ nonce: ch.nonce, elapsedMs: 20, steps: 2, ratio: 0.99 }),
  });
  assert.equal(botFail.ok, false);

  // 2) 错误图片字符被拒绝
  const wrongCode = verifyAuthChallenge({
    captchaToken: ch.token,
    captchaCode: 'ZZZZ',
    humanProof: validProof,
  });
  assert.equal(wrongCode.ok, false);

  // 3) 篡改签名凭证被拒绝
  const tampered = verifyAuthChallenge({
    captchaToken: `${ch.token}tamper`,
    captchaCode: ch.code,
    humanProof: validProof,
  });
  assert.equal(tampered.ok, false);

  // 4) 合法一次通过（大小写不敏感）
  const pass = verifyAuthChallenge({
    captchaToken: ch.token,
    captchaCode: ch.code.toLowerCase(),
    humanProof: validProof,
  });
  assert.equal(pass.ok, true);

  // 5) 同一已验证凭证禁止重放攻击
  const replay = verifyAuthChallenge({
    captchaToken: ch.token,
    captchaCode: ch.code,
    humanProof: validProof,
  });
  assert.equal(replay.ok, false);
});
