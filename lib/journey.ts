import { getDb } from './db';
import type {
  Chapter,
  CreationJourney,
  GoldenGate,
  JourneyApproval,
  JourneyStage,
  Mainline,
  Volume,
  Work,
} from './types';

/**
 * 慢速创作旅程（方案 6.46/6.47）。
 * 阶段完成度全部由规则派生，不调用模型、不消耗积分；
 * 用户确认只是「闸门放行」，没有确认时下游阶段的生成入口会被拦截。
 */
export const JOURNEY_STAGES: { key: JourneyStage; label: string; goal: string; requires: JourneyStage | null }[] = [
  { key: 'S0', label: '创作意图', goal: '明确题材、读者与创作边界', requires: null },
  { key: 'S1', label: '故事定位', goal: '主角动机与核心冲突成立', requires: 'S0' },
  { key: 'S2', label: '全书大纲', goal: '主线三幕与结局方向', requires: 'S1' },
  { key: 'S3', label: '分卷大纲', goal: '至少一卷：目标、冲突、结尾', requires: 'S2' },
  { key: 'S4', label: '卷内章纲', goal: '当前章有章纲', requires: 'S3' },
  { key: 'S5', label: '章节准备', goal: '确认章名与本章执行卡', requires: 'S4' },
  { key: 'S6', label: '正文创作', goal: '生成本章正文（草稿）', requires: 'S5' },
  { key: 'S7', label: '状态回写', goal: '确认章节摘要与记忆', requires: 'S6' },
  { key: 'S8', label: '下一章', goal: '循环回章节准备，写下一章', requires: 'S7' },
];

const STAGE_ORDER = JOURNEY_STAGES.map((s) => s.key);

export const JOURNEY_STAGE_LABEL: Record<JourneyStage, string> = Object.fromEntries(
  JOURNEY_STAGES.map((s) => [s.key, s.label])
) as Record<JourneyStage, string>;

function nextStage(stage: JourneyStage): JourneyStage {
  // S8（下一章）确认后循环回 S5（章节准备），进入下一章；其余顺序前进
  if (stage === 'S8') return 'S5';
  const i = STAGE_ORDER.indexOf(stage);
  return STAGE_ORDER[(i + 1) % STAGE_ORDER.length] as JourneyStage;
}

export function getOrCreateJourney(workId: number): CreationJourney {
  const db = getDb();
  const existing = db.prepare(`SELECT * FROM creation_journeys WHERE work_id = ?`).get(workId) as
    | CreationJourney
    | undefined;
  if (existing) return existing;
  db.prepare(`INSERT OR IGNORE INTO creation_journeys (work_id) VALUES (?)`).run(workId);
  return db.prepare(`SELECT * FROM creation_journeys WHERE work_id = ?`).get(workId) as CreationJourney;
}

export function getGoldenGate(workId: number): GoldenGate {
  const db = getDb();
  const existing = db.prepare(`SELECT * FROM golden_gate WHERE work_id = ?`).get(workId) as GoldenGate | undefined;
  if (existing) return existing;
  db.prepare(`INSERT OR IGNORE INTO golden_gate (work_id) VALUES (?)`).run(workId);
  return db.prepare(`SELECT * FROM golden_gate WHERE work_id = ?`).get(workId) as GoldenGate;
}

function loadTarget(workId: number): { work: Work; volumes: Volume[]; mainline: Mainline | null; target: (Chapter & { has_body: boolean }) | null; confirmedSummary: boolean } {
  const db = getDb();
  const work = db.prepare(`SELECT * FROM works WHERE id = ?`).get(workId) as Work;
  const mainline = (db.prepare(`SELECT * FROM mainlines WHERE work_id = ?`).get(workId) as Mainline) ?? null;
  const volumes = db.prepare(`SELECT * FROM volumes WHERE work_id = ? ORDER BY idx`).all(workId) as Volume[];
  const journey = getOrCreateJourney(workId);
  const focusIdx = journey.focus_chapter_idx || 0;
  const target =
    (db
      .prepare(
        `SELECT id, work_id, volume_id, idx, title, task_card, hook_type, outline, draft, final, word_count, status,
                CASE WHEN TRIM(COALESCE(final, '')) <> '' OR TRIM(COALESCE(draft, '')) <> ''
                     THEN 1 ELSE 0 END AS has_body
         FROM chapters WHERE work_id = ? AND status <> 'final' AND idx >= ? ORDER BY idx LIMIT 1`
      )
      .get(workId, focusIdx) as (Chapter & { has_body: number }) | undefined) ?? null;
  const confirmedSummary = target
    ? !!db
        .prepare(`SELECT 1 FROM summaries WHERE chapter_id = ? AND confirmed = 1 LIMIT 1`)
        .get(target.id)
    : false;
  return {
    work,
    volumes,
    mainline,
    target: target ? { ...target, has_body: !!target.has_body } : null,
    confirmedSummary,
  };
}

/** 单阶段完成度与证据摘要：纯规则派生 */
function stageEvidence(stage: JourneyStage, ctx: ReturnType<typeof loadTarget>): { done: boolean; evidence: string } {
  const { work, volumes, mainline, target, confirmedSummary } = ctx;
  switch (stage) {
    case 'S0':
      return {
        done: !!work.synopsis.trim(),
        evidence: work.synopsis.trim() ? `题材 ${work.genre}｜简介 ${work.synopsis.slice(0, 24)}…` : '作品简介为空',
      };
    case 'S1':
      return {
        done: !!mainline?.motivation?.trim() && !!mainline?.goal?.trim(),
        evidence: mainline?.motivation ? `动机「${mainline.motivation.slice(0, 18)}」目标「${(mainline.goal || '').slice(0, 18)}」` : '主线动机或目标为空',
      };
    case 'S2':
      return {
        done: !!mainline?.act1?.trim() && !!mainline?.act2?.trim() && !!mainline?.act3?.trim(),
        evidence: mainline?.act1 ? `三幕 ${mainline.act1.slice(0, 10)}/${mainline.act2.slice(0, 10)}/${mainline.act3.slice(0, 10)}` : '主线三幕未填写',
      };
    case 'S3':
      return { done: volumes.length > 0, evidence: volumes.length ? `${volumes.length} 卷：「${volumes[0].title}」` : '还没有任何卷' };
    case 'S4':
      return {
        done: !!target?.outline?.trim(),
        evidence: target?.outline ? `第 ${target.idx} 章章纲 ${target.outline.slice(0, 24)}…` : target ? `第 ${target.idx} 章没有章纲` : '没有待写章节',
      };
    case 'S5':
      return {
        done: !!target?.task_card?.trim() && !!target?.title?.trim(),
        evidence: target?.task_card ? `第 ${target.idx} 章「${target.title}」任务卡就绪` : '本章执行卡为空',
      };
    case 'S6':
      return {
        done: !!target?.has_body,
        evidence: target?.has_body ? `第 ${target.idx} 章已有 ${target.word_count} 字正文` : '本章还没有正文',
      };
    case 'S7':
      return {
        done: confirmedSummary,
        evidence: confirmedSummary ? '本章摘要已确认，记忆已回写' : '本章摘要尚未确认',
      };
    case 'S8':
      return { done: true, evidence: '本章闭环完成，确认后进入下一章' };
  }
}

export interface JourneyStageState {
  stage: JourneyStage;
  label: string;
  goal: string;
  /** 数据满足（派生） */
  done: boolean;
  /** 用户已确认放行 */
  approved: boolean;
  /** 当前阶段 */
  current: boolean;
  /** 未解锁：在当前阶段之后 */
  locked: boolean;
  evidence: string;
}

export interface JourneyState {
  journey: CreationJourney;
  stages: JourneyStageState[];
  approvals: JourneyApproval[];
  target: { id: number; idx: number; title: string } | null;
  golden: GoldenGateStatus;
}

export function journeyState(workId: number): JourneyState {
  const db = getDb();
  const journey = getOrCreateJourney(workId);
  const ctx = loadTarget(workId);
  const approvals = db
    .prepare(`SELECT * FROM journey_approvals WHERE work_id = ? ORDER BY id DESC LIMIT 60`)
    .all(workId) as JourneyApproval[];
  const approvedStages = new Set(approvals.filter((a) => a.decision === 'approve' && a.stage !== 'S8').map((a) => a.stage));
  const currentIdx = STAGE_ORDER.indexOf(journey.stage);
  const stages = JOURNEY_STAGES.map((def, i) => {
    const { done, evidence } = stageEvidence(def.key, ctx);
    return {
      stage: def.key,
      label: def.label,
      goal: def.goal,
      done,
      approved: approvedStages.has(def.key),
      current: def.key === journey.stage,
      locked: i > currentIdx,
      evidence,
    };
  });
  return {
    journey,
    stages,
    approvals: approvals.slice(0, 20),
    target: ctx.target ? { id: ctx.target.id, idx: ctx.target.idx, title: ctx.target.title } : null,
    golden: goldenGateStatus(workId),
  };
}

/**
 * 确认当前阶段：数据必须已满足（done），否则明确报错缺什么。
 * 确认后推进到下一阶段并留下快照；S8 确认后循环回 S5。
 */
export function approveStage(workId: number, stage: JourneyStage, note = ''): { ok: boolean; error?: string; next?: JourneyStage } {
  const db = getDb();
  const journey = getOrCreateJourney(workId);
  if (stage !== journey.stage) {
    return { ok: false, error: `当前阶段是 ${JOURNEY_STAGE_LABEL[journey.stage]}，不能直接确认 ${JOURNEY_STAGE_LABEL[stage] ?? stage}` };
  }
  const ctx = loadTarget(workId);
  const { done, evidence } = stageEvidence(stage, ctx);
  if (!done) return { ok: false, error: `${JOURNEY_STAGE_LABEL[stage]}还未完成：${evidence}` };
  const next = nextStage(stage);
  const snapshot = JSON.stringify({ stage, evidence, at: new Date().toISOString() });
  db.prepare(
    `INSERT INTO journey_approvals (work_id, stage, decision, note, snapshot) VALUES (?, ?, 'approve', ?, ?)`
  ).run(workId, stage, note.slice(0, 300), snapshot);
  // S8 是「主动进入下一章」的唯一入口：只推进旅程聚焦章，不改章节状态、不自动写正文
  const focusIdx = stage === 'S8' && ctx.target ? ctx.target.idx + 1 : journey.focus_chapter_idx;
  db.prepare(
    `UPDATE creation_journeys SET stage = ?, stage_status = 'active', snapshot = ?, focus_chapter_idx = ?, updated_at = datetime('now','localtime') WHERE id = ?`
  ).run(next, snapshot, focusIdx, journey.id);
  return { ok: true, next };
}

/** 回退到指定阶段重做：只允许回退，不允许跳级前进 */
export function redoStage(workId: number, stage: JourneyStage, note = ''): { ok: boolean; error?: string } {
  const db = getDb();
  const journey = getOrCreateJourney(workId);
  const targetIdx = STAGE_ORDER.indexOf(stage);
  const currentIdx = STAGE_ORDER.indexOf(journey.stage);
  if (targetIdx < 0) return { ok: false, error: '未知阶段' };
  if (targetIdx > currentIdx) return { ok: false, error: '不能跳级前进，只能逐阶段确认' };
  db.prepare(
    `INSERT INTO journey_approvals (work_id, stage, decision, note, snapshot) VALUES (?, ?, 'redo', ?, '{}')`
  ).run(workId, stage, note.slice(0, 300));
  db.prepare(
    `UPDATE creation_journeys SET stage = ?, stage_status = 'active', updated_at = datetime('now','localtime') WHERE id = ?`
  ).run(stage, journey.id);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// 黄金三章闸门（方案 6.18.3 / 6.31.2）
// ---------------------------------------------------------------------------

export interface GoldenGateCheck {
  idx: number;
  title: string;
  pass: boolean;
  detail: string;
}

export interface GoldenGateStatus {
  gate: GoldenGate;
  checks: GoldenGateCheck[];
  allPass: boolean;
  /** 前三章全部定稿（历史作品自动放行的依据） */
  settled: boolean;
  blocked: boolean;
}

export function goldenGateStatus(workId: number): GoldenGateStatus {
  const db = getDb();
  const gate = getGoldenGate(workId);
  const chapters = db
    .prepare(`SELECT * FROM chapters WHERE work_id = ? AND idx <= 3 ORDER BY idx`)
    .all(workId) as Chapter[];
  const checks: GoldenGateCheck[] = [1, 2, 3].map((idx) => {
    const ch = chapters.find((c) => c.idx === idx);
    const body = (ch?.final || ch?.draft || '').trim();
    const wordCount = body.replace(/\s/g, '').length;
    if (idx === 1) {
      const pass = !!body && wordCount >= 500 && !!ch?.hook_type?.trim();
      return { idx, title: ch?.title || `第 ${idx} 章`, pass, detail: !body ? '第一章还没有正文' : !ch?.hook_type?.trim() ? '缺少章末钩子（hook_type 为空）' : `正文 ${wordCount} 字｜钩子「${ch?.hook_type}」` };
    }
    if (idx === 2) {
      const pass = !!body && wordCount >= 500 && !!ch?.task_card?.trim();
      return { idx, title: ch?.title || `第 ${idx} 章`, pass, detail: !body ? '第二章还没有正文' : !ch?.task_card?.trim() ? '缺少章节执行卡（冲突升级目标未写）' : `正文 ${wordCount} 字｜任务「${ch?.task_card.slice(0, 18)}」` };
    }
    const pass = !!body && wordCount >= 500 && !!ch?.hook_type?.trim();
    return { idx, title: ch?.title || `第 ${idx} 章`, pass, detail: !body ? '第三章还没有正文' : !ch?.hook_type?.trim() ? '缺少长线钩子（hook_type 为空）' : `正文 ${wordCount} 字｜钩子「${ch?.hook_type}」` };
  });
  const allPass = checks.every((c) => c.pass);
  const settled = checks.every((c) => {
    const ch = chapters.find((x) => x.idx === c.idx);
    return !!ch?.final?.trim();
  });
  return {
    gate,
    checks,
    allPass,
    settled,
    blocked: gate.status === 'pending',
  };
}

/**
 * 批量连续创作的闸门（方案：前三章未确认不得批量连载）。
 * - 已 passed / skipped → 放行；
 * - pending 且前三章已全部定稿（历史作品）→ 自动放行并落一份补录报告；
 * - pending 且前三章未全部定稿 → 拦截，返回明确错误。
 */
export function assertBatchAllowed(workId: number): { ok: boolean; error?: string } {
  const db = getDb();
  const status = goldenGateStatus(workId);
  if (status.gate.status === 'passed' || status.gate.status === 'skipped') return { ok: true };
  if (status.settled) {
    db.prepare(
      `UPDATE golden_gate SET status = 'passed', report = ?, confirmed_at = datetime('now','localtime'), updated_at = datetime('now','localtime') WHERE work_id = ?`
    ).run(JSON.stringify({ auto: true, checks: status.checks }), workId);
    return { ok: true };
  }
  const missing = status.checks.filter((c) => !c.pass).map((c) => `第 ${c.idx} 章：${c.detail}`);
  return { ok: false, error: `黄金三章闸门未通过，暂不能开启批量连载。${missing.join('；')}.可先逐章完成前三章，或在质量防线里确认闸门/关闭检查。` };
}

/** 确认黄金三章：要求三项检查全部通过（不通过时给出明确缺口） */
export function confirmGoldenGate(workId: number, userId: number): { ok: boolean; error?: string } {
  const status = goldenGateStatus(workId);
  if (status.gate.status === 'passed') return { ok: true };
  if (!status.allPass) {
    const missing = status.checks.filter((c) => !c.pass).map((c) => `第 ${c.idx} 章：${c.detail}`);
    return { ok: false, error: `三章复盘未通过：${missing.join('；')}` };
  }
  getDb()
    .prepare(
      `UPDATE golden_gate SET status = 'passed', report = ?, confirmed_at = datetime('now','localtime'), confirmed_by = ?, updated_at = datetime('now','localtime') WHERE work_id = ?`
    )
    .run(JSON.stringify({ checks: status.checks, confirmedAt: new Date().toISOString() }), userId, workId);
  return { ok: true };
}

/** 显式关闭黄金三章检查（方案允许用户关闭或自定义），必须记录原因 */
export function skipGoldenGate(workId: number, userId: number, reason: string): { ok: boolean; error?: string } {
  if (!reason.trim()) return { ok: false, error: '关闭闸门需要填写原因' };
  getGoldenGate(workId); // 确保闸门行已存在，避免 UPDATE 影响 0 行
  getDb()
    .prepare(
      `UPDATE golden_gate SET status = 'skipped', report = ?, confirmed_at = datetime('now','localtime'), confirmed_by = ?, updated_at = datetime('now','localtime') WHERE work_id = ?`
    )
    .run(JSON.stringify({ skipped: true, reason: reason.slice(0, 300) }), userId, workId);
  return { ok: true };
}

/** 重置闸门（例如重写前三章后重新验收） */
export function resetGoldenGate(workId: number): void {
  getGoldenGate(workId); // 确保闸门行已存在
  getDb()
    .prepare(
      `UPDATE golden_gate SET status = 'pending', report = '{}', confirmed_at = NULL, confirmed_by = NULL, updated_at = datetime('now','localtime') WHERE work_id = ?`
    )
    .run(workId);
}
