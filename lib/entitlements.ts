import { getDb } from './db';
import {
  ENTITLEMENTS,
  type EntitlementKey,
  type EntitlementLedgerRow,
  type EntitlementSnapshot,
  type MembershipSnapshot,
} from './entitlement-meta';
import type { ModelConfig, Plan, User } from './types';

// 类型与标签统一从 entitlement-meta 再导出，调用方仍然只 import '@/lib/entitlements'
export * from './entitlement-meta';

/**
 * 权益中心（方案 6.35.5 Entitlement Service）。
 *
 * 存在的意义：把「这个用户能不能做这件事、还剩多少」收敛到一个地方。
 * 以前判断散落在 PLAN_INFO.discount、chapterLimit、quota_points、queue 等各处，
 * 加一个等级就要改很多文件；这里统一成 key → 数值，业务只问 key。
 *
 * 会员等级只决定能力边界，实际消耗仍由模型用量决定（6.35 设计原则）。
 */

export const PLAN_RANK: Record<Plan, number> = { free: 0, vip: 1, svip: 2 };
export const PLAN_LABEL: Record<Plan, string> = { free: '免费', vip: 'VIP', svip: 'SVIP' };

/** 各等级的权益基线。数值可被后台调整，这里只保证代码有确定默认值 */
const MATRIX: Record<Plan, Record<EntitlementKey, number>> = {
  free: {
    text_quota: 0,
    image_count: 3,
    max_chapter_cost: 150,
    batch_concurrency: 1,
    memory_chapters: 30,
    queue_priority: 0,
    review_scope: 0,
    advanced_models: 0,
    export_formats: 2,
  },
  vip: {
    text_quota: 1800,
    image_count: 30,
    max_chapter_cost: 400,
    batch_concurrency: 3,
    memory_chapters: 30,
    queue_priority: 1,
    review_scope: 1,
    advanced_models: 1,
    export_formats: 4,
  },
  svip: {
    text_quota: 7500,
    image_count: 120,
    max_chapter_cost: 900,
    batch_concurrency: 6,
    memory_chapters: 30,
    queue_priority: 2,
    review_scope: 2,
    advanced_models: 1,
    export_formats: 5,
  },
};

function today(): string {
  return new Date().toLocaleDateString('sv-SE');
}

function addDays(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toLocaleDateString('sv-SE');
}

export function daysBetween(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00`);
  const b = Date.parse(`${to}T00:00:00`);
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.round((b - a) / 86400000);
}

type UserLike = Pick<User, 'plan'> & {
  plan_expires_at?: string | null;
  plan_status?: string | null;
  plan_auto_renew?: number | null;
  plan_grace_until?: string | null;
};

/** 到期与宽限期的判定完全按日期算，不依赖定时任务改库，避免「任务没跑权益就错」 */
export function membershipSnapshot(user: UserLike): MembershipSnapshot {
  const plan = (user.plan || 'free') as Plan;
  const expiresAt = user.plan_expires_at ?? null;
  const graceUntil = user.plan_grace_until ?? null;
  const autoRenew = !!user.plan_auto_renew;
  const t = today();

  if (plan === 'free') {
    return { status: 'free', plan, effectivePlan: 'free', expiresAt, daysLeft: 0, graceUntil, autoRenew, restricted: false };
  }
  if (!expiresAt) {
    // 没有到期日视为长期有效（运营手动开通的场景）
    return { status: 'active', plan, effectivePlan: plan, expiresAt, daysLeft: 0, graceUntil, autoRenew, restricted: false };
  }
  const daysLeft = daysBetween(t, expiresAt);
  if (daysLeft >= 0) {
    // 不自动续费不等于失效：已购权益仍到到期日，只是到期后不再延长
    return {
      status: 'active',
      plan,
      effectivePlan: plan,
      expiresAt,
      daysLeft,
      graceUntil,
      autoRenew,
      restricted: false,
    };
  }
  if (graceUntil && daysBetween(t, graceUntil) >= 0) {
    return { status: 'grace', plan, effectivePlan: plan, expiresAt, daysLeft, graceUntil, autoRenew, restricted: true };
  }
  return { status: 'expired', plan, effectivePlan: 'free', expiresAt, daysLeft, graceUntil, autoRenew, restricted: true };
}

/** 解析后的权益表：宽限期保留核心权益但砍掉高成本能力 */
export function entitlementsFor(user: UserLike): Record<EntitlementKey, number> {
  const snap = membershipSnapshot(user);
  const base = { ...MATRIX[snap.effectivePlan] };
  if (snap.restricted) {
    base.advanced_models = 0;
    base.batch_concurrency = 1;
    base.review_scope = 0;
  }
  return base;
}

export interface EntitlementCheck {
  ok: boolean;
  key: EntitlementKey;
  limit: number;
  remaining: number;
  message: string;
}

/** 判断某项权益是否够用；need 省略时只判断是否>0（flag 语义） */
export function checkEntitlement(user: UserLike, key: EntitlementKey, need = 1): EntitlementCheck {
  const table = entitlementsFor(user);
  const limit = table[key] ?? 0;
  const def = ENTITLEMENTS.find((e) => e.key === key);
  const label = def?.label || key;
  if (limit >= need) return { ok: true, key, limit, remaining: limit - need, message: '' };

  const snap = membershipSnapshot(user);
  const hint =
    snap.status === 'expired'
      ? '会员已到期，续费后恢复该权益'
      : snap.status === 'grace'
        ? '当前处于宽限期，高成本能力会受限，续费后立即恢复'
        : '升级会员可获得更高额度';
  return { ok: false, key, limit, remaining: 0, message: `${label}不足（需要 ${need}${def?.unit || ''}，当前 ${limit}${def?.unit || ''}）。${hint}。` };
}

export function assertEntitlement(user: UserLike, key: EntitlementKey, need = 1) {
  const r = checkEntitlement(user, key, need);
  if (!r.ok) throw new Error(r.message);
  return r;
}

/** 模型访问策略（方案 6.35.5）：按 models.min_plan 判断，不在业务代码里写死模型名 */
export function modelAccess(user: UserLike, model: Pick<ModelConfig, 'min_plan' | 'whitelist_only'>) {
  const snap = membershipSnapshot(user);
  const need = (model.min_plan || 'free') as Plan;
  const needRank = PLAN_RANK[need] ?? 0;
  const haveRank = PLAN_RANK[snap.effectivePlan] ?? 0;
  if (!entitlementsFor(user).advanced_models && needRank > 0) {
    return { ok: false, reason: `该模型需要 ${PLAN_LABEL[need]} 及以上权限，当前等级不可用` };
  }
  if (haveRank < needRank) {
    return { ok: false, reason: `该模型需要 ${PLAN_LABEL[need]} 及以上权限，当前为 ${PLAN_LABEL[snap.effectivePlan]}` };
  }
  return { ok: true, reason: '' };
}

// ── 权益账本 ────────────────────────────────────────────────────────────

export function recordEntitlement(input: {
  userId: number;
  key: EntitlementKey;
  operation: EntitlementLedgerRow['operation'];
  delta: number;
  balance: number;
  taskId?: string;
  reason?: string;
}): number {
  const info = getDb()
    .prepare(
      `INSERT INTO entitlement_ledger (user_id, key, operation, delta, balance, task_id, reason) VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      input.userId,
      input.key,
      input.operation,
      input.delta,
      input.balance,
      String(input.taskId || '').slice(0, 80),
      String(input.reason || '').slice(0, 200)
    );
  return Number(info.lastInsertRowid);
}

export function listEntitlementLedger(userId: number, limit = 20): EntitlementLedgerRow[] {
  return getDb()
    .prepare(`SELECT * FROM entitlement_ledger WHERE user_id = ? ORDER BY id DESC LIMIT ?`)
    .all(userId, limit) as EntitlementLedgerRow[];
}

/** 本月已发放的文字额度（用于「本月还剩多少」展示，避免把充值积分混进来） */
export function monthlyGranted(userId: number): number {
  const row = getDb()
    .prepare(
      `SELECT COALESCE(SUM(delta), 0) AS n FROM entitlement_ledger
       WHERE user_id = ? AND key = 'text_quota' AND operation = 'grant'
         AND created_at >= date('now','localtime','start of month')`
    )
    .get(userId) as { n: number };
  return Number(row.n);
}

const LEVEL_TEXT: Record<string, string[]> = {
  queue_priority: ['标准', '优先', '高优先'],
  review_scope: ['章节级', '卷级', '全书级'],
};

export function entitlementSnapshot(user: UserLike & { id?: number; points?: number; quota_points?: number }): EntitlementSnapshot {
  const membership = membershipSnapshot(user);
  const table = entitlementsFor(user);
  const baseline = MATRIX[membership.effectivePlan];
  const granted = user.id ? monthlyGranted(user.id) : 0;

  return {
    membership,
    items: ENTITLEMENTS.map((e) => {
      const value = table[e.key];
      const levelLabel =
        e.kind === 'flag'
          ? value > 0
            ? '可用'
            : '不可用'
          : e.kind === 'level'
            ? LEVEL_TEXT[e.key]?.[Math.min(value, 2)] || String(value)
            : `${value}${e.unit}`;
      return { key: e.key, label: e.label, unit: e.unit, kind: e.kind, desc: e.desc, value, planValue: baseline[e.key], levelLabel };
    }),
    quota: { granted, remaining: Number(user.quota_points ?? 0), points: Number(user.points ?? 0) },
  };
}

/**
 * 续费 / 订阅后的状态落库：同时写状态、到期日与账本。
 * 统一在这里写，避免各处 UPDATE users SET plan 忘了同步 plan_status。
 */
export function activateMembership(userId: number, plan: Plan, days = 30, grantQuota = 0): { expiresAt: string; granted: number } {
  const db = getDb();
  const expiresAt = addDays(days);
  const tx = db.transaction(() => {
    db.prepare(
      `UPDATE users SET plan = ?, plan_status = 'active', plan_expires_at = ?, plan_grace_until = NULL,
              quota_points = quota_points + ? WHERE id = ?`
    ).run(plan, expiresAt, grantQuota, userId);
    if (grantQuota > 0) {
      const row = db.prepare(`SELECT quota_points FROM users WHERE id = ?`).get(userId) as { quota_points: number } | undefined;
      recordEntitlement({
        userId,
        key: 'text_quota',
        operation: 'grant',
        delta: grantQuota,
        balance: Number(row?.quota_points ?? 0),
        reason: `开通 ${PLAN_LABEL[plan]}（${days} 天）`,
      });
    }
  });
  tx();
  return { expiresAt, granted: grantQuota };
}

/** 到期处理：进入 7 天宽限期，保留作品与基础编辑，限制高成本任务 */
export function enterGrace(userId: number, graceDays = 7): string {
  const until = addDays(graceDays);
  getDb().prepare(`UPDATE users SET plan_status = 'grace', plan_grace_until = ? WHERE id = ? AND plan <> 'free'`).run(until, userId);
  return until;
}

/** 到期降级：只回收等级与额度权益，绝不删除作品/正文/记忆 */
export function expireMembership(userId: number): boolean {
  const db = getDb();
  const row = db.prepare(`SELECT plan FROM users WHERE id = ?`).get(userId) as { plan: string } | undefined;
  if (!row || row.plan === 'free') return false;
  db.prepare(`UPDATE users SET plan = 'free', plan_status = 'expired', plan_auto_renew = 0 WHERE id = ?`).run(userId);
  db.prepare(`INSERT INTO audits (user_id, action, detail) VALUES (?, '会员到期降级', ?)`).run(userId, `${row.plan} 到期，降级为免费`);
  return true;
}

export function setAutoRenew(userId: number, on: boolean): boolean {
  const r = getDb().prepare(`UPDATE users SET plan_auto_renew = ? WHERE id = ?`).run(on ? 1 : 0, userId);
  return !!r.changes;
}
