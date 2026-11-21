import { getDb } from './db';
import { addDays } from './utils';
import { RESET_CARDS, SUBSCRIPTION_PLANS, VIP_PLANS } from './pricing';
import type { Plan, ResetCardKind, SubTier, User, VipTier } from './types';

function localToday(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function localMonth(): string {
  return localToday().slice(0, 7);
}

function localDateTime(offsetMs = 0): string {
  const d = new Date(Date.now() + offsetMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function parseLocalTs(ts: string | null | undefined): number {
  if (!ts) return 0;
  const iso = ts.includes('T') ? ts : ts.replace(' ', 'T');
  const t = new Date(iso).getTime();
  return Number.isNaN(t) ? 0 : t;
}

const PLAN_RANK: Record<Plan, number> = { free: 0, vip: 1, svip: 2 };
const VIP_RANK: Record<VipTier, number> = { free: 0, vip_week: 1, vip_mini: 2, vip: 3, svip: 4 };

/**
 * 惰性执行：
 * 1) 清理过期的体验池（promo_points）
 * 2) 处理 VIP 到期降级
 * 3) 处理订阅到期清理 & 订阅每日零点刷新（当日不结转）+ 月度高速生图配额刷新
 */
export function syncUserLifecycle(row: User): User {
  const db = getDb();
  const today = localToday();
  const month = localMonth();

  // 1. 限时体验积分到期回收
  if (Number(row.promo_points ?? 0) > 0 && row.promo_expires_at && row.promo_expires_at.slice(0, 10) < today) {
    db.prepare(`UPDATE users SET promo_points = 0, promo_expires_at = NULL WHERE id = ?`).run(row.id);
    row.promo_points = 0;
    row.promo_expires_at = null;
  }

  // 2. 轨道一（VIP / 周期额度池）到期自动降级
  const vipExpired =
    row.plan !== 'free' &&
    Boolean(row.plan_expires_at) &&
    row.plan_expires_at!.slice(0, 10) <= today &&
    (!row.sub_tier || row.sub_tier === 'none' || (row.sub_expires_at?.slice(0, 10) ?? '') <= today);

  if (vipExpired) {
    const oldPlan = row.plan;
    const oldExpiry = row.plan_expires_at;
    db.prepare(
      `UPDATE users SET plan = 'free', vip_tier = 'free', plan_expires_at = NULL, quota_points = 0, plan_status = 'expired' WHERE id = ?`
    ).run(row.id);
    db.prepare(`INSERT INTO audits (user_id, action, detail) VALUES (?, '会员到期降级', ?)`).run(
      row.id,
      `${oldPlan.toUpperCase()} 到期（${oldExpiry}），已降为免费方案；永久算力积分保留`
    );
    row.plan = 'free';
    row.vip_tier = 'free';
    row.plan_expires_at = null;
    row.quota_points = 0;
    row.plan_status = 'expired';
  }

  // 3. 轨道二（GPT 3h / Claude 5h 滚动窗口 + 7 天周上限）生命周期与刷新
  const subTier = (row.sub_tier || 'none') as SubTier;
  if (subTier !== 'none') {
    if (row.sub_expires_at && row.sub_expires_at.slice(0, 10) <= today) {
      db.prepare(
        `UPDATE users SET sub_tier = 'none', sub_expires_at = NULL, sub_quota_points = 0, sub_quota_cap = 0,
         sub_refresh_date = NULL, sub_window_reset_at = NULL, sub_weekly_used = 0, sub_weekly_cap = 0, sub_weekly_reset_at = NULL
         WHERE id = ?`
      ).run(row.id);
      // 若 VIP 已无有效期，回落免费等级
      if (!row.plan_expires_at || row.plan_expires_at.slice(0, 10) <= today) {
        db.prepare(`UPDATE users SET plan = 'free', vip_tier = 'free' WHERE id = ?`).run(row.id);
        row.plan = 'free';
        row.vip_tier = 'free';
      }
      db.prepare(`INSERT INTO audits (user_id, action, detail) VALUES (?, '订阅到期结束', ?)`).run(
        row.id,
        `${subTier} 订阅到期（${row.sub_expires_at}），周期刷新已停止`
      );
      row.sub_tier = 'none';
      row.sub_expires_at = null;
      row.sub_quota_points = 0;
      row.sub_quota_cap = 0;
      row.sub_refresh_date = null;
      row.sub_window_reset_at = null;
      row.sub_weekly_used = 0;
      row.sub_weekly_cap = 0;
      row.sub_weekly_reset_at = null;
    } else if (subTier in SUBSCRIPTION_PLANS) {
      const info = SUBSCRIPTION_PLANS[subTier as Exclude<SubTier, 'none'>];
      const nowMs = Date.now();
      const weeklyExpired = !row.sub_weekly_reset_at || parseLocalTs(row.sub_weekly_reset_at) <= nowMs;
      const weeklyUsed = weeklyExpired ? 0 : Math.max(0, Number(row.sub_weekly_used ?? 0));
      const nextWeeklyReset = weeklyExpired ? localDateTime(7 * 86400_000) : row.sub_weekly_reset_at!;

      const needsWindowInit = !row.sub_window_reset_at;
      const windowExpired =
        (row.sub_window_reset_at ? parseLocalTs(row.sub_window_reset_at) <= nowMs : false) ||
        row.sub_refresh_date !== today;
      const needsImageMonthRefresh = row.fast_image_month !== month;

      if (weeklyExpired || windowExpired || needsWindowInit || needsImageMonthRefresh) {
        const weeklyRoom = Math.max(0, info.weeklyCap - weeklyUsed);
        const nextWindowPoints = windowExpired
          ? Math.min(info.dailyQuota, weeklyRoom)
          : Math.min(Number(row.sub_quota_points ?? info.dailyQuota), weeklyRoom);
        const nextWindowReset =
          windowExpired || needsWindowInit ? localDateTime(info.windowHours * 3600_000) : row.sub_window_reset_at!;
        const nextImg = needsImageMonthRefresh ? info.fastImages : Number(row.fast_image_quota ?? info.fastImages);

        db.prepare(
          `UPDATE users
           SET sub_quota_points = ?, sub_quota_cap = ?, sub_refresh_date = ?,
               sub_window_reset_at = ?, sub_weekly_used = ?, sub_weekly_cap = ?, sub_weekly_reset_at = ?,
               fast_image_quota = ?, fast_image_month = ?
           WHERE id = ?`
        ).run(
          nextWindowPoints,
          info.dailyQuota,
          today,
          nextWindowReset,
          weeklyUsed,
          info.weeklyCap,
          nextWeeklyReset,
          nextImg,
          month,
          row.id
        );
        row.sub_quota_points = nextWindowPoints;
        row.sub_quota_cap = info.dailyQuota;
        row.sub_refresh_date = today;
        row.sub_window_reset_at = nextWindowReset;
        row.sub_weekly_used = weeklyUsed;
        row.sub_weekly_cap = info.weeklyCap;
        row.sub_weekly_reset_at = nextWeeklyReset;
        row.fast_image_quota = nextImg;
        row.fast_image_month = month;
      }
    }
  }

  return row;
}

/** 仅按 userId 执行订阅每日刷新并返回刷新后的用户行 */
export function ensureDailySubscriptionRefresh(userId: number): User | undefined {
  const row = getDb().prepare(`SELECT * FROM users WHERE id = ?`).get(userId) as User | undefined;
  if (!row) return undefined;
  return syncUserLifecycle(row);
}

/** 事务内部版本：发放或叠加轨道一 VIP 算力卡 */
export function applyVipTierInTx(
  userId: number,
  vipTier: Exclude<VipTier, 'free'>,
  daysOverride?: number,
  sourceNote = '开通 VIP 算力卡'
) {
  const db = getDb();
  const info = VIP_PLANS[vipTier];
  if (!info) throw new Error('无效的 VIP 套餐');
  const days = Math.max(1, Math.round(daysOverride ?? info.days));
  const today = localToday();

  const u = db.prepare(`SELECT * FROM users WHERE id = ?`).get(userId) as User | undefined;
  if (!u) throw new Error('账号不存在');
  const currentExpiry = u.plan_expires_at && u.plan_expires_at.slice(0, 10) > today ? u.plan_expires_at.slice(0, 10) : today;
  const newExpiry = addDays(new Date(`${currentExpiry}T00:00:00`), days).slice(0, 10);
  const currentVip = (u.vip_tier || 'free') as VipTier;
  const nextVip = VIP_RANK[vipTier] >= VIP_RANK[currentVip] ? vipTier : currentVip;
  const nextPlan = PLAN_RANK[info.mappedPlan] >= PLAN_RANK[u.plan] ? info.mappedPlan : u.plan;

  db.prepare(
    `UPDATE users
     SET plan = ?, vip_tier = ?, plan_expires_at = ?, plan_status = 'active', quota_points = quota_points + ?
     WHERE id = ?`
  ).run(nextPlan, nextVip, newExpiry, info.quota, userId);

  db.prepare(`INSERT INTO transactions (user_id, kind, amount, balance, note) VALUES (?, 'subscribe', ?, ?, ?)`).run(
    userId,
    info.quota,
    u.points,
    `${sourceNote} · ${info.name}（${days}天），发放 ${info.quota} 点 VIP 周期算力`
  );
  db.prepare(`INSERT INTO audits (user_id, action, detail) VALUES (?, 'VIP开通', ?)`).run(
    userId,
    `${vipTier} · ${days}天 · +${info.quota}点 · 到期 ${newExpiry}`
  );
  return { vipTier: nextVip, plan: nextPlan, expiresAt: newExpiry, addedQuota: info.quota, days };
}

/** 发放或叠加轨道一 VIP 算力卡 */
export function activateVipTier(
  userId: number,
  vipTier: Exclude<VipTier, 'free'>,
  daysOverride?: number,
  sourceNote = '开通 VIP 算力卡'
) {
  const db = getDb();
  return db.transaction(() => applyVipTierInTx(userId, vipTier, daysOverride, sourceNote)).immediate();
}

/** 事务内部版本：发放或叠加轨道二 订阅每日刷新会员 */
export function applySubscriptionTierInTx(
  userId: number,
  subTier: Exclude<SubTier, 'none'>,
  daysOverride?: number,
  sourceNote = '开通订阅'
) {
  const db = getDb();
  const info = SUBSCRIPTION_PLANS[subTier];
  if (!info) throw new Error('无效的订阅方案');
  const days = Math.max(1, Math.round(daysOverride ?? info.days));
  const today = localToday();
  const month = localMonth();

  const u = db.prepare(`SELECT * FROM users WHERE id = ?`).get(userId) as User | undefined;
  if (!u) throw new Error('账号不存在');
  const activeSameOrHigher = u.sub_tier === subTier && u.sub_expires_at && u.sub_expires_at.slice(0, 10) > today;
  const baseDate = activeSameOrHigher ? u.sub_expires_at!.slice(0, 10) : today;
  const newExpiry = addDays(new Date(`${baseDate}T00:00:00`), days).slice(0, 10);
  const nextSubQuota = Math.max(Number(u.sub_quota_points ?? 0), info.dailyQuota);
  const nextPlan = PLAN_RANK[info.mappedPlan] >= PLAN_RANK[u.plan] ? info.mappedPlan : u.plan;
  const nextWindowReset = localDateTime(info.windowHours * 3600_000);
  const nextWeeklyReset =
    activeSameOrHigher && u.sub_weekly_reset_at ? u.sub_weekly_reset_at : localDateTime(7 * 86400_000);

  db.prepare(
    `UPDATE users
     SET sub_tier = ?, sub_expires_at = ?, sub_quota_points = ?, sub_quota_cap = ?, sub_refresh_date = ?,
         sub_window_reset_at = ?, sub_weekly_used = 0, sub_weekly_cap = ?, sub_weekly_reset_at = ?,
         fast_image_quota = ?, fast_image_month = ?,
         plan = ?, plan_status = 'active',
         plan_expires_at = CASE WHEN plan_expires_at IS NULL OR plan_expires_at < ? THEN ? ELSE plan_expires_at END
     WHERE id = ?`
  ).run(
    subTier,
    newExpiry,
    nextSubQuota,
    info.dailyQuota,
    today,
    nextWindowReset,
    info.weeklyCap,
    nextWeeklyReset,
    Math.max(Number(u.fast_image_quota ?? 0), info.fastImages),
    month,
    nextPlan,
    newExpiry,
    newExpiry,
    userId
  );

  if (info.resetCardsIncluded > 0) {
    grantUserCard(userId, 'quota_reset', info.resetCardsIncluded, `${info.name} 月度附赠`);
  }

  db.prepare(`INSERT INTO transactions (user_id, kind, amount, balance, note) VALUES (?, 'subscribe', ?, ?, ?)`).run(
    userId,
    info.dailyQuota,
    u.points,
    `${sourceNote} · ${info.name}（${days}天），本窗口可用 ${nextSubQuota} 点（每 ${info.windowHours} 小时刷新 ${info.dailyQuota} 点，周上限 ${info.weeklyCap} 点）`
  );
  db.prepare(`INSERT INTO audits (user_id, action, detail) VALUES (?, '订阅开通', ?)`).run(
    userId,
    `${subTier} · ${days}天 · 日刷新${info.dailyQuota}点 · 到期 ${newExpiry}`
  );
  return {
    subTier,
    expiresAt: newExpiry,
    dailyQuota: info.dailyQuota,
    resetCardsGranted: info.resetCardsIncluded,
    days,
  };
}

/** 发放或叠加轨道二 订阅每日刷新会员 */
export function activateSubscriptionTier(
  userId: number,
  subTier: Exclude<SubTier, 'none'>,
  daysOverride?: number,
  sourceNote = '开通订阅'
) {
  const db = getDb();
  return db.transaction(() => applySubscriptionTierInTx(userId, subTier, daysOverride, sourceNote)).immediate();
}

/** 发放功能卡（额度重置卡 / 积分重置卡）到卡包 */
export function grantUserCard(userId: number, cardKind: ResetCardKind, count = 1, source = 'coupon', expiresAt: string | null = null) {
  const n = Math.max(1, Math.round(count));
  getDb()
    .prepare(`INSERT INTO user_cards (user_id, card_kind, remaining, source, expires_at) VALUES (?, ?, ?, ?, ?)`)
    .run(userId, cardKind, n, source, expiresAt);
}

/** 统计用户卡包内各类重置卡剩余可用张数 */
export function getUserCardCounts(userId: number): Record<ResetCardKind, number> {
  const today = localToday();
  const rows = getDb()
    .prepare(
      `SELECT card_kind, COALESCE(SUM(remaining), 0) AS total
       FROM user_cards
       WHERE user_id = ? AND remaining > 0 AND (expires_at IS NULL OR expires_at >= ?)
       GROUP BY card_kind`
    )
    .all(userId, today) as { card_kind: string; total: number }[];
  const counts: Record<ResetCardKind, number> = { quota_reset: 0, points_reset: 0 };
  for (const r of rows) {
    if (r.card_kind === 'quota_reset' || r.card_kind === 'points_reset') {
      counts[r.card_kind] = Number(r.total) || 0;
    }
  }
  return counts;
}

/** 本月使用 points_reset 的次数（用于防套利每月最多 3 张限制） */
export function getMonthlyPointsResetCount(userId: number): number {
  const monthPrefix = `${localMonth()}%`;
  const row = getDb()
    .prepare(`SELECT COUNT(*) AS c FROM card_usage_logs WHERE user_id = ? AND card_kind = 'points_reset' AND created_at LIKE ?`)
    .get(userId, monthPrefix) as { c: number };
  return Number(row?.c ?? 0);
}

/**
 * 使用 1 张重置卡（严格带防套利上限）：
 * - quota_reset（¥12.9）：重置/补充今日订阅额度，单卡最多补充 1,000 点（防 Ultra 2,300 点套利）
 * - points_reset（¥16.9）：重置/补充 VIP 周期池至 min(等级基线, 1,400 点)，每月限用 3 张
 */
export function applyResetCard(userId: number, cardKind: ResetCardKind) {
  const db = getDb();
  const today = localToday();
  const monthPrefix = `${localMonth()}%`;

  const tx = db.transaction(() => {
    const rawUser = db.prepare(`SELECT * FROM users WHERE id = ?`).get(userId) as User | undefined;
    if (!rawUser) throw new Error('账号不存在');
    const u = syncUserLifecycle(rawUser);

    const cardRow = db
      .prepare(
        `SELECT id, remaining FROM user_cards
         WHERE user_id = ? AND card_kind = ? AND remaining > 0 AND (expires_at IS NULL OR expires_at >= ?)
         ORDER BY CASE WHEN expires_at IS NULL THEN 1 ELSE 0 END, expires_at ASC, id ASC
         LIMIT 1`
      )
      .get(userId, cardKind, today) as { id: number; remaining: number } | undefined;
    if (!cardRow) {
      throw new Error(`卡包中暂无可用的${RESET_CARDS[cardKind].name}，请先获取或兑换`);
    }

    let added = 0;
    let capApplied = 0;

    if (cardKind === 'quota_reset') {
      const subTier = (u.sub_tier || 'none') as SubTier;
      if (subTier === 'none' || !(subTier in SUBSCRIPTION_PLANS)) {
        throw new Error('仅有效订阅用户可使用「额度重置卡」');
      }
      const info = SUBSCRIPTION_PLANS[subTier as Exclude<SubTier, 'none'>];
      const currentSubQuota = Math.max(0, Number(u.sub_quota_points ?? 0));
      const roomToDailyCap = Math.max(0, info.dailyQuota - currentSubQuota);
      capApplied = RESET_CARDS.quota_reset.maxCap; // 1000
      added = Math.min(capApplied, roomToDailyCap);
      if (added <= 0) {
        throw new Error('今日订阅额度已满，暂不需要使用额度重置卡');
      }
      db.prepare(`UPDATE users SET sub_quota_points = sub_quota_points + ? WHERE id = ?`).run(added, userId);
    } else {
      const vipTier = (u.vip_tier && u.vip_tier !== 'free' ? u.vip_tier : u.plan) as VipTier;
      if (vipTier === 'free') {
        throw new Error('仅有效 VIP/SVIP 会员可使用「积分重置卡」');
      }
      const usedThisMonth = (
        db
          .prepare(`SELECT COUNT(*) AS c FROM card_usage_logs WHERE user_id = ? AND card_kind = 'points_reset' AND created_at LIKE ?`)
          .get(userId, monthPrefix) as { c: number }
      ).c;
      if (usedThisMonth >= RESET_CARDS.points_reset.monthlyLimit) {
        throw new Error(`本月积分重置卡已达 ${RESET_CARDS.points_reset.monthlyLimit} 张使用上限`);
      }
      const baseline = vipTier in VIP_PLANS ? VIP_PLANS[vipTier as Exclude<VipTier, 'free'>].quota : 1600;
      capApplied = Math.min(baseline, RESET_CARDS.points_reset.maxCap); // min(baseline, 1400)
      const currentQuota = Math.max(0, Number(u.quota_points ?? 0));
      added = Math.max(0, capApplied - currentQuota);
      if (added <= 0) {
        throw new Error(`当前 VIP 周期池余额（${Math.round(currentQuota)}点）已高于单卡补充上限（${capApplied}点），暂不消耗重置卡`);
      }
      db.prepare(`UPDATE users SET quota_points = quota_points + ? WHERE id = ?`).run(added, userId);
    }

    db.prepare(`UPDATE user_cards SET remaining = remaining - 1 WHERE id = ?`).run(cardRow.id);
    db.prepare(
      `INSERT INTO card_usage_logs (user_id, card_kind, points_added, cap_applied, note) VALUES (?, ?, ?, ?, ?)`
    ).run(userId, cardKind, added, capApplied, `使用${RESET_CARDS[cardKind].name}，补齐 ${added} 点（封顶 ${capApplied} 点）`);
    db.prepare(`INSERT INTO transactions (user_id, kind, amount, balance, note) VALUES (?, 'grant', ?, ?, ?)`).run(
      userId,
      added,
      u.points,
      `使用${RESET_CARDS[cardKind].name}，补充 ${added} 点算力`
    );
    db.prepare(`INSERT INTO audits (user_id, action, detail) VALUES (?, '使用重置卡', ?)`).run(
      userId,
      `${cardKind} +${added}点（上限${capApplied}）`
    );
    return { cardKind, added, capApplied };
  });

  return tx.immediate();
}

/** 发放限时体验积分（7天过期，进入池1） */
export function grantPromoPoints(userId: number, amount: number, days = 7, note = '体验积分') {
  if (amount <= 0) return;
  const db = getDb();
  const expiry = addDays(new Date(), days).slice(0, 10);
  const tx = db.transaction(() => {
    const u = db.prepare(`SELECT promo_points, promo_expires_at, points FROM users WHERE id = ?`).get(userId) as
      | { promo_points: number; promo_expires_at: string | null; points: number }
      | undefined;
    if (!u) throw new Error('账号不存在');
    const nextExpiry = u.promo_expires_at && u.promo_expires_at > expiry ? u.promo_expires_at : expiry;
    db.prepare(`UPDATE users SET promo_points = promo_points + ?, promo_expires_at = ? WHERE id = ?`).run(amount, nextExpiry, userId);
    db.prepare(`INSERT INTO transactions (user_id, kind, amount, balance, note) VALUES (?, 'grant', ?, ?, ?)`).run(
      userId,
      amount,
      u.points,
      `${note}（体验池，有效期至 ${nextExpiry}）`
    );
  });
  tx.immediate();
}
