import { getDb } from './db';
import { addDays, localDate } from './utils';
import { activateVipTier, grantPromoPoints, grantUserCard } from './subscription';

export const LOTTERY_COST_POINTS = 50;
export const DEFAULT_LOTTERY_DAILY_BUDGET = 10000;

export interface LotteryPrize {
  key: string;
  label: string;
  kind: 'promo' | 'points' | 'vip_week' | 'quota_reset';
  value: number;
  weight: number;
  budgetWeight: number;
  highlight?: boolean;
}

/**
 * 幸运转盘奖池配置（单次抽取消耗 50 点，数学期望 EV ≈ 33.4 点，平台稳定正期望）：
 * - 体验池积分仅 7 天有效且限制免费/经济模型；
 * - 每日预算熔断保护：若当日累计发放价值超预算，自动回落低保体验奖，防脚本刷池。
 */
export const LOTTERY_PRIZES: LotteryPrize[] = [
  { key: 'pts_15', label: '15 体验点', kind: 'promo', value: 15, weight: 38, budgetWeight: 10 },
  { key: 'pts_25', label: '25 体验点', kind: 'promo', value: 25, weight: 30, budgetWeight: 15 },
  { key: 'pts_40', label: '40 永久点', kind: 'points', value: 40, weight: 16, budgetWeight: 40 },
  { key: 'pts_60', label: '60 永久点', kind: 'points', value: 60, weight: 9, budgetWeight: 60 },
  { key: 'pts_100', label: '100 永久点', kind: 'points', value: 100, weight: 5, budgetWeight: 100, highlight: true },
  { key: 'pts_200', label: '200 永久点', kind: 'points', value: 200, weight: 1, budgetWeight: 200, highlight: true },
  { key: 'vip_week', label: 'VIP 体验周卡', kind: 'vip_week', value: 350, weight: 1, budgetWeight: 200, highlight: true },
];

export function expectedLotteryValue(): number {
  const totalWeight = LOTTERY_PRIZES.reduce((s, p) => s + p.weight, 0);
  const weightedSum = LOTTERY_PRIZES.reduce((s, p) => s + p.weight * p.budgetWeight, 0);
  return Math.round((weightedSum / Math.max(1, totalWeight)) * 10) / 10;
}

function getDailyBudgetLimit(): number {
  const row = getDb().prepare(`SELECT v FROM meta WHERE k = 'lottery_daily_budget'`).get() as { v: string } | undefined;
  const parsed = Number(row?.v);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_LOTTERY_DAILY_BUDGET;
}

function getTodayLotterySpent(): number {
  const today = localDate();
  const row = getDb()
    .prepare(`SELECT COALESCE(SUM(prize_value), 0) AS total FROM lottery_logs WHERE substr(created_at, 1, 10) = ?`)
    .get(today) as { total: number };
  return Number(row?.total ?? 0);
}

function pickPrize(dailyRemainingBudget: number, rng: () => number = Math.random): LotteryPrize {
  // 当日预算耗尽时触发熔断，仅发放低成本体验积分
  const candidates =
    dailyRemainingBudget < 200
      ? LOTTERY_PRIZES.filter((p) => p.key === 'pts_15' || p.key === 'pts_25')
      : LOTTERY_PRIZES;

  const totalWeight = candidates.reduce((s, p) => s + p.weight, 0);
  let r = rng() * totalWeight;
  for (const prize of candidates) {
    r -= prize.weight;
    if (r <= 0) return prize;
  }
  return candidates[0];
}

export function spinLottery(
  userId: number,
  opts?: { rng?: () => number; preferTicket?: boolean }
) {
  const db = getDb();
  const budgetLimit = getDailyBudgetLimit();
  const spentToday = getTodayLotterySpent();
  const prize = pickPrize(budgetLimit - spentToday, opts?.rng);
  const promoExpiry = addDays(new Date(), 7).slice(0, 10);

  const tx = db.transaction(() => {
    const u = db
      .prepare(`SELECT id, points, quota_points, lottery_tickets FROM users WHERE id = ?`)
      .get(userId) as
      | { id: number; points: number; quota_points: number; lottery_tickets: number }
      | undefined;
    if (!u) throw new Error('账号不存在');

    const useTicket = (opts?.preferTicket !== false) && Number(u.lottery_tickets ?? 0) > 0;
    let costPoints = 0;

    if (useTicket) {
      const dec = db
        .prepare(`UPDATE users SET lottery_tickets = lottery_tickets - 1 WHERE id = ? AND lottery_tickets >= 1`)
        .run(userId);
      if (dec.changes !== 1) throw new Error('抽奖券不足');
    } else {
      // 付费抽奖仅允许消耗 VIP 周期池或永久算力池（禁用体验池与订阅日刷新池，杜绝空手套白狼）
      const quotaAvail = Math.max(0, Number(u.quota_points ?? 0));
      const quotaUse = Math.min(quotaAvail, LOTTERY_COST_POINTS);
      const ptsUse = LOTTERY_COST_POINTS - quotaUse;
      if (ptsUse > u.points + 1e-6) {
        throw new Error(`抽奖需 ${LOTTERY_COST_POINTS} 算力点或 1 张抽奖券，当前余额不足`);
      }
      const upd = db
        .prepare(
          `UPDATE users SET quota_points = quota_points - ?, points = points - ?
           WHERE id = ? AND quota_points >= ? AND points >= ?`
        )
        .run(quotaUse, ptsUse, userId, quotaUse, Math.max(0, ptsUse - 1e-6));
      if (upd.changes !== 1) throw new Error('余额扣减失败');
      costPoints = LOTTERY_COST_POINTS;
      if (ptsUse > 0) {
        db.prepare(`INSERT INTO transactions (user_id, kind, amount, balance, note) VALUES (?, 'consume', ?, ?, ?)`).run(
          userId,
          -ptsUse,
          u.points - ptsUse,
          '幸运转盘抽奖消耗'
        );
      }
    }

    // 发奖（同事务保证原子性；若发 vip_week / promo 则复用更新语句）
    if (prize.kind === 'points') {
      db.prepare(`UPDATE users SET points = points + ? WHERE id = ?`).run(prize.value, userId);
      const after = db.prepare(`SELECT points FROM users WHERE id = ?`).get(userId) as { points: number };
      db.prepare(`INSERT INTO transactions (user_id, kind, amount, balance, note) VALUES (?, 'grant', ?, ?, ?)`).run(
        userId,
        prize.value,
        after.points,
        `幸运转盘中奖：${prize.label}`
      );
    } else if (prize.kind === 'promo') {
      db.prepare(
        `UPDATE users SET promo_points = promo_points + ?,
         promo_expires_at = CASE WHEN promo_expires_at IS NULL OR promo_expires_at < ? THEN ? ELSE promo_expires_at END
         WHERE id = ?`
      ).run(prize.value, promoExpiry, promoExpiry, userId);
      db.prepare(`INSERT INTO transactions (user_id, kind, amount, balance, note) VALUES (?, 'grant', ?, ?, ?)`).run(
        userId,
        prize.value,
        u.points,
        `幸运转盘中奖：${prize.label}（体验池，7天有效）`
      );
    } else if (prize.kind === 'quota_reset') {
      grantUserCard(userId, 'quota_reset', 1, '幸运转盘中奖');
    }

    db.prepare(
      `INSERT INTO lottery_logs (user_id, cost_points, used_ticket, prize_key, prize_label, prize_kind, prize_value)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(userId, costPoints, useTicket ? 1 : 0, prize.key, prize.label, prize.kind, prize.budgetWeight);

    return { useTicket, costPoints, prize };
  });

  const result = tx.immediate();
  if (result.prize.kind === 'vip_week') {
    activateVipTier(userId, 'vip_week', 7, '幸运转盘中奖');
  }
  return result;
}

/** 查询当前抽奖状态：余券、近期中奖记录、今日已消耗奖池 */
export function getUserLotterySummary(userId: number) {
  const db = getDb();
  const userRow = db
    .prepare(`SELECT lottery_tickets FROM users WHERE id = ?`)
    .get(userId) as { lottery_tickets: number } | undefined;
  const recentLogs = db
    .prepare(
      `SELECT id, cost_points, used_ticket, prize_key, prize_label, prize_kind, prize_value, created_at
       FROM lottery_logs WHERE user_id = ? ORDER BY id DESC LIMIT 12`
    )
    .all(userId) as Array<{
    id: number;
    cost_points: number;
    used_ticket: number;
    prize_key: string;
    prize_label: string;
    prize_kind: string;
    prize_value: number;
    created_at: string;
  }>;
  return {
    tickets: Number(userRow?.lottery_tickets ?? 0),
    costPoints: LOTTERY_COST_POINTS,
    prizes: LOTTERY_PRIZES,
    recentLogs,
  };
}

/** 保持引用存在，供单元测试与后台调参读取 */
export { grantPromoPoints };
