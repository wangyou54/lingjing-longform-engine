/**
 * 全书逐章规划 · 服务端续跑执行器
 *
 * 与 batch-runner 同一套思路：不维护内存队列，每一拍都从数据库读状态；
 * 关页不影响执行，进程重启后把「运行中但本进程没有在跑」的单元重置为排队继续。
 *
 * 数据边界：
 * - 生成过程只写 plan_jobs / plan_units（这是「已生成部分先落库」的落库位置）；
 * - 未采纳前不碰 volumes / chapters，因此丢弃不会留下半成品；
 * - 采纳由 applyPlanJob 完成：对话走整体替换，大纲页走「只补空章节」。
 */
import { getDb } from './db';
import { workRoleFor } from './auth';
import { generateBookSkeleton, generateVolumeChapters } from './ai/planbook';
import { applyBookPlanAI } from './ai/setup';
import { normalizeBookPlan, resolveBookPlan, type BookPlanDraft } from './plan';
import { CHAT_INPUT_MAX } from './chat';
import type { User, Work } from './types';

export interface PlanJob {
  id: number;
  work_id: number;
  user_id: number;
  model_id: number | null;
  mode: string;
  source: string;
  requirement: string;
  scope: string;
  auto_apply: number;
  status: 'running' | 'stopped' | 'done' | 'failed' | 'adopted' | 'discarded';
  stage: 'skeleton' | 'skeleton_running' | 'volumes' | 'merge' | 'done';
  stop_requested: number;
  total_chapters: number;
  volumes: number;
  total_units: number;
  done_units: number;
  failed_units: number;
  skipped_units: number;
  cost: number;
  skeleton: string;
  result: string;
  warnings: string;
  corrections: string;
  partial: string;
  last_error: string;
  chat_message_id: number | null;
  started_at: string;
  updated_at: string;
  finished_at: string | null;
}

export interface PlanUnit {
  id: number;
  job_id: number;
  work_id: number;
  volume_idx: number;
  title: string;
  chapter_start: number;
  chapter_end: number;
  chapter_count: number;
  status: 'queued' | 'running' | 'done' | 'failed' | 'skipped';
  attempts: number;
  cost: number;
  elapsed_ms: number;
  partial: string;
  content: string;
  error: string;
  warnings: string;
  started_at: string | null;
  updated_at: string;
  finished_at: string | null;
}

export interface PlanSnapshot {
  job: PlanJob;
  units: PlanUnit[];
  metrics: {
    totalUnits: number;
    doneUnits: number;
    runningUnits: number;
    queuedUnits: number;
    failedUnits: number;
    skippedUnits: number;
    totalChapters: number;
    doneChapters: number;
    elapsedMs: number;
    concurrency: number;
    /** 预估剩余毫秒；没有已完成样本时为 0（界面显示「估算中」） */
    etaMs: number;
  }
}

const HARD_ERRORS = new Set(['INSUFFICIENT', 'NO_MODEL', 'NO_KEY', 'NO_BASE', 'PLAN_REQUIRED']);
const STALE_MS = 45_000;

type ActiveUnit = { jobId: number; ctrl: AbortController };

const globalState = globalThis as typeof globalThis & {
  __ljPlanRunner?: {
    scheduled: boolean;
    ticking: boolean;
    units: Map<number, ActiveUnit>;
    skeletons: Map<number, AbortController>;
  };
};

function state() {
  return (globalState.__ljPlanRunner ??= { scheduled: false, ticking: false, units: new Map(), skeletons: new Map() });
}

/** 档位决定并发：极速 2 路、省钱 1 路（省钱档优先压低同时计费的调用数） */
function unitConcurrency(job: PlanJob) {
  return job.mode === 'fast' ? 2 : 1;
}

function nowText() {
  return new Date().toISOString().replace('T', ' ').slice(0, 19);
}

function msFrom(text: string | null | undefined) {
  if (!text) return 0;
  const t = new Date(text.replace(' ', 'T')).getTime();
  return Number.isFinite(t) ? t : 0;
}

function parseArray<T>(text: string): T[] {
  try {
    const v = JSON.parse(text);
    return Array.isArray(v) ? (v as T[]) : [];
  } catch {
    return [];
  }
}

export function kickPlanRunner(delay = 0) {
  const s = state();
  if (s.scheduled) return;
  s.scheduled = true;
  const timer = setTimeout(() => {
    s.scheduled = false;
    void tick();
  }, Math.max(0, delay));
  // 不阻止进程退出；进程重启后由 instrumentation / 首次访问重新拉起
  timer.unref?.();
}

export function ensurePlanRunner() {
  kickPlanRunner(0);
}

export function getPlanJob(workId: number, jobId: number): PlanJob | undefined {
  return getDb().prepare(`SELECT * FROM plan_jobs WHERE id = ? AND work_id = ?`).get(jobId, workId) as PlanJob | undefined;
}

export function listPlanUnits(jobId: number): PlanUnit[] {
  return getDb().prepare(`SELECT * FROM plan_units WHERE job_id = ? ORDER BY volume_idx`).all(jobId) as PlanUnit[];
}

export function activePlanJob(workId: number): PlanJob | undefined {
  return getDb()
    .prepare(`SELECT * FROM plan_jobs WHERE work_id = ? AND status = 'running' ORDER BY id DESC LIMIT 1`)
    .get(workId) as PlanJob | undefined;
}

/** 最近一次任务（不论状态）：页面刷新后据此恢复进度，而不是依赖页面内存 */
export function latestPlanJob(workId: number, source?: 'chat' | 'outline'): PlanJob | undefined {
  const db = getDb();
  if (source) {
    return db
      .prepare(`SELECT * FROM plan_jobs WHERE work_id = ? AND source = ? ORDER BY id DESC LIMIT 1`)
      .get(workId, source) as PlanJob | undefined;
  }
  return db.prepare(`SELECT * FROM plan_jobs WHERE work_id = ? ORDER BY id DESC LIMIT 1`).get(workId) as PlanJob | undefined;
}

export function startPlanJob(input: {
  workId: number;
  userId: number;
  modelId?: number | null;
  requirement?: string;
  source: 'chat' | 'outline';
  mode?: 'economy' | 'fast';
  autoApply?: boolean;
  chatMessageId?: number | null;
}): { jobId: number; reused: boolean } {
  const db = getDb();
  return db.transaction(() => {
    const existing = activePlanJob(input.workId);
    if (existing) return { jobId: existing.id, reused: true };
    const info = db
      .prepare(
        `INSERT INTO plan_jobs (work_id, user_id, model_id, mode, source, requirement, auto_apply, chat_message_id, status, stage)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'running', 'skeleton')`
      )
      .run(
        input.workId,
        input.userId,
        input.modelId ?? null,
        input.mode === 'fast' ? 'fast' : 'economy',
        input.source,
        String(input.requirement || '').slice(0, CHAT_INPUT_MAX),
        input.autoApply ? 1 : 0,
        input.chatMessageId ?? null
      );
    const jobId = Number(info.lastInsertRowid);
    kickPlanRunner(0);
    return { jobId, reused: false };
  })();
}

/** 中断：正在跑的调用立即 abort（网关退款）；未开始的单元在下一拍标为跳过 */
export function requestPlanStop(workId: number, jobId: number): boolean {
  const db = getDb();
  const job = db
    .prepare(`SELECT id FROM plan_jobs WHERE id = ? AND work_id = ? AND status = 'running'`)
    .get(jobId, workId) as { id: number } | undefined;
  if (!job) return false;
  db.prepare(
    `UPDATE plan_jobs SET stop_requested = 1, updated_at = datetime('now','localtime') WHERE id = ?`
  ).run(jobId);
  abortJob(jobId);
  kickPlanRunner(0);
  return true;
}

function abortJob(jobId: number) {
  const s = state();
  for (const [unitId, entry] of s.units) {
    if (entry.jobId === jobId) {
      entry.ctrl.abort();
      s.units.delete(unitId);
    }
  }
  const skeleton = s.skeletons.get(jobId);
  if (skeleton) {
    skeleton.abort();
    s.skeletons.delete(jobId);
  }
}

/** 单条重试：只把该卷放回排队，其余单元保持原状态，不整批重跑 */
export function retryPlanUnit(workId: number, jobId: number, unitId: number): boolean {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT u.id, j.status AS job_status FROM plan_units u JOIN plan_jobs j ON j.id = u.job_id
       WHERE u.id = ? AND u.job_id = ? AND u.work_id = ?`
    )
    .get(unitId, jobId, workId) as { id: number; job_status: string } | undefined;
  if (!row) return false;
  if (row.job_status === 'adopted' || row.job_status === 'discarded') return false;
  db.transaction(() => {
    db.prepare(
      `UPDATE plan_units SET status = 'queued', error = '', content = '', partial = '',
       updated_at = datetime('now','localtime'), finished_at = NULL WHERE id = ?`
    ).run(unitId);
    db.prepare(
      `UPDATE plan_jobs SET status = 'running', stop_requested = 0, stage = 'volumes', last_error = '',
       finished_at = NULL, updated_at = datetime('now','localtime') WHERE id = ?`
    ).run(jobId);
    recount(db, jobId);
  })();
  kickPlanRunner(0);
  return true;
}

function recount(db = getDb(), jobId: number) {
  const rows = db.prepare(`SELECT status, COUNT(1) AS n FROM plan_units WHERE job_id = ? GROUP BY status`).all(jobId) as {
    status: string;
    n: number;
  }[];
  const get = (s: string) => rows.find((r) => r.status === s)?.n ?? 0;
  db.prepare(
    `UPDATE plan_jobs SET done_units = ?, failed_units = ?, skipped_units = ?, updated_at = datetime('now','localtime') WHERE id = ?`
  ).run(get('done'), get('failed'), get('skipped'), jobId);
}

function finalize(jobId: number, status: PlanJob['status'], lastError = '') {
  getDb()
    .prepare(
      `UPDATE plan_jobs SET status = ?, stage = 'done', last_error = ?, updated_at = datetime('now','localtime'),
       finished_at = datetime('now','localtime') WHERE id = ? AND status = 'running'`
    )
    .run(status, lastError, jobId);
}

/** 停止：未开始的标跳过，已完成的保留，生成中的已在 requestPlanStop 里 abort */
function stopJob(jobId: number, reason: string) {
  const db = getDb();
  abortJob(jobId);
  db.transaction(() => {
    db.prepare(
      `UPDATE plan_units SET status = 'skipped', content = '', partial = '', error = '已停止，未写入半成品',
       updated_at = datetime('now','localtime'), finished_at = datetime('now','localtime')
       WHERE job_id = ? AND status IN ('queued','running')`
    ).run(jobId);
    db.prepare(
      `UPDATE plan_jobs SET status = 'stopped', stage = 'done', last_error = ?, partial = '',
       updated_at = datetime('now','localtime'), finished_at = datetime('now','localtime')
       WHERE id = ? AND status = 'running'`
    ).run(reason, jobId);
    recount(db, jobId);
  })();
}

/** 把骨架 JSON 落成单元（一卷一条），并计算每卷章节起始号；须在事务内调用 */
function insertUnits(job: PlanJob, plan: BookPlanDraft, defaultCount: number) {
  const db = getDb();
  const insert = db.prepare(
    `INSERT INTO plan_units (job_id, work_id, volume_idx, title, chapter_start, chapter_end, chapter_count, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'queued')`
  );
  let cursor = 1;
  for (const v of plan.volumes) {
    const raw = Number(v.chapter_count);
    const count = Number.isFinite(raw) && raw > 0 ? Math.min(60, Math.max(1, Math.round(raw))) : defaultCount;
    const title = String(v.title || `第 ${v.idx} 卷`).slice(0, 80);
    insert.run(job.id, job.work_id, v.idx, title, cursor, cursor + count - 1, count);
    cursor += count;
  }
  return cursor - 1;
}

/**
 * 合并 + 校验：章节号连续、章数符合骨架、主线节点有落点；
 * 缺章用占位卡补齐（保持顺序，避免后续按序写入时章节错位），并记录修正项。
 */
function mergePlan(jobId: number) {
  const db = getDb();
  const job = db.prepare(`SELECT * FROM plan_jobs WHERE id = ?`).get(jobId) as PlanJob;
  const units = listPlanUnits(jobId);
  const corrections: string[] = [];
  const warnings = parseArray<string>(job.warnings);
  let skeleton: any = null;
  try {
    skeleton = JSON.parse(job.skeleton || '{}');
  } catch {
    skeleton = null;
  }
  if (!Array.isArray(skeleton?.volumes) || !skeleton.volumes.length) {
    db.prepare(
      `UPDATE plan_jobs SET status = 'failed', stage = 'done', last_error = '骨架数据丢失，请重新发起规划'
       WHERE id = ?`
    ).run(jobId);
    return;
  }
  const work = db.prepare(`SELECT * FROM works WHERE id = ?`).get(job.work_id) as Work | undefined;
  if (!work) {
    db.prepare(`UPDATE plan_jobs SET status = 'failed', stage = 'done', last_error = '作品不存在' WHERE id = ?`).run(jobId);
    return;
  }
  const config = resolveBookPlan(work.total_words || 300000, work.chapter_words || 3000);

  const volumes = (skeleton.volumes as any[]).map((v, i) => {
    const idx = Number(v.idx) || i + 1;
    const unit = units.find((u) => u.volume_idx === idx);
    const chapter_count = Math.min(60, Math.max(1, Number(v.chapter_count) || config.chapterPerVolume));
    const core = String(v.core_conflict || '');
    const chapters: { idx: number; title: string; task_card: string }[] = [];

    if (unit) {
      const expected = unit.chapter_end - unit.chapter_start + 1;
      if (unit.status === 'done' && unit.content) {
        const rows = parseArray<any>(unit.content);
        const byIdx = new Map<number, { idx: number; title: string; task_card: string }>();
        for (const c of rows) {
          const n = Number(c?.idx);
          if (!Number.isFinite(n) || n < unit.chapter_start || n > unit.chapter_end) continue;
          if (byIdx.has(n)) continue;
          byIdx.set(n, {
            idx: n,
            title: String(c?.title || `第 ${n} 章 · 待定`).slice(0, 80),
            task_card: String(c?.task_card || '').slice(0, 200),
          });
        }
        let missing = 0;
        for (let n = unit.chapter_start; n <= unit.chapter_end; n++) {
          const hit = byIdx.get(n);
          if (hit) {
            chapters.push(hit);
            continue;
          }
          missing++;
          chapters.push({
            idx: n,
            title: `第 ${n} 章 · 待定`,
            task_card: (`推进本卷核心冲突：${core || '对手开始反击'}；结束时主角的判断或处境发生一次变化。`).slice(0, 200),
          });
        }
        if (missing > 0) {
          corrections.push(`第 ${idx} 卷有 ${missing} 章未拿到任务卡，已用占位卡补齐；可单卷重试后重新采纳`);
        }
      } else if (unit.status === 'failed') {
        warnings.push(`第 ${idx} 卷生成失败：${unit.error || '未知错误'}，可单条重试`);
      } else if (unit.status === 'skipped') {
        warnings.push(`第 ${idx} 卷已跳过，章节将使用占位卡`);
      }
      if (chapters.length !== expected) {
        corrections.push(`第 ${idx} 卷章节数由 ${chapters.length} 校正为 ${expected}`);
      }
    } else {
      warnings.push(`第 ${idx} 卷没有任务单元，章节将使用占位卡`);
    }

    return {
      idx,
      title: String(v.title || `第 ${idx} 卷`).slice(0, 80),
      start_state: String(v.start_state || ''),
      core_conflict: core,
      end_state: String(v.end_state || ''),
      chapter_count,
      chapters,
    };
  });

  for (const key of ['act1', 'act2', 'act3'] as const) {
    if (!String(skeleton.mainline?.[key] || '').trim()) corrections.push(`主线节点 ${key} 为空，已保留占位`);
  }

  const merged = normalizeBookPlan(
    { mainline: skeleton.mainline || {}, volumes, notes: String(skeleton.notes || '') },
    config
  );
  if (!merged) {
    db.prepare(`UPDATE plan_jobs SET status = 'failed', stage = 'done', last_error = '合并后的规划无法解析' WHERE id = ?`).run(
      jobId
    );
    return;
  }
  db.prepare(
    `UPDATE plan_jobs SET result = ?, corrections = ?, warnings = ?, stage = 'merge',
     updated_at = datetime('now','localtime') WHERE id = ?`
  ).run(JSON.stringify(merged), JSON.stringify(corrections), JSON.stringify(warnings), jobId);
}

async function runSkeleton(job: PlanJob) {
  const db = getDb();
  const user = db.prepare(`SELECT * FROM users WHERE id = ?`).get(job.user_id) as User | undefined;
  if (!user) {
    finalize(job.id, 'failed', '发起任务的用户不存在');
    return;
  }
  const role = workRoleFor(job.work_id, user);
  if (!role || role === 'viewer') {
    finalize(job.id, 'failed', '生成权限已被移除');
    return;
  }

  const s = state();
  const ctrl = new AbortController();
  s.skeletons.set(job.id, ctrl);
  let partial = '';
  let lastFlush = 0;
  try {
    // 逐章任务只取「骨架 + 卷细节」，章节由单元并行生成；因此骨架固定用分阶段形态
    const res = await generateBookSkeleton(user, job.work_id, job.requirement, job.model_id, 'fast', {
      signal: ctrl.signal,
      onCall: (meta) => {
        db.prepare(`UPDATE plan_jobs SET cost = cost + ?, updated_at = datetime('now','localtime') WHERE id = ?`).run(
          meta.cost,
          job.id
        );
      },
      onStatus: (text) => {
        partial = text.slice(0, 300);
        db.prepare(`UPDATE plan_jobs SET partial = ?, updated_at = datetime('now','localtime') WHERE id = ?`).run(
          partial,
          job.id
        );
      },
      onDelta: (ev) => {
        partial = (partial + ev.delta).slice(-2000);
        const now = Date.now();
        if (now - lastFlush < 1200) return;
        lastFlush = now;
        db.prepare(`UPDATE plan_jobs SET partial = ?, updated_at = datetime('now','localtime') WHERE id = ?`).run(
          partial,
          job.id
        );
      },
    });

    const warnings = parseArray<string>(job.warnings);
    db.transaction(() => {
      const total = insertUnits(job, res.plan, res.config.chapterPerVolume);
      db.prepare(
        `UPDATE plan_jobs SET skeleton = ?, partial = '', volumes = ?, total_units = ?, total_chapters = ?,
         warnings = ?, stage = 'volumes', updated_at = datetime('now','localtime') WHERE id = ?`
      ).run(
        JSON.stringify(res.plan),
        res.plan.volumes.length,
        res.plan.volumes.length,
        total,
        JSON.stringify(warnings.concat(res.warnings || [])),
        job.id
      );
    })();
  } finally {
    s.skeletons.delete(job.id);
  }
}

async function processUnit(job: PlanJob, unit: PlanUnit) {
  const db = getDb();
  const user = db.prepare(`SELECT * FROM users WHERE id = ?`).get(job.user_id) as User | undefined;
  if (!user) return;

  let skeleton: any = null;
  try {
    skeleton = JSON.parse(job.skeleton || '{}');
  } catch {
    skeleton = null;
  }
  const detail = Array.isArray(skeleton?.volumes)
    ? (skeleton.volumes as any[]).find((v) => Number(v.idx) === unit.volume_idx)
    : undefined;

  const s = state();
  const ctrl = new AbortController();
  s.units.set(unit.id, { jobId: job.id, ctrl });
  const startedAt = Date.now();
  let lastFlush = 0;
  let partial = '';

  try {
    const res = await generateVolumeChapters(
      user,
      job.work_id,
      {
        idx: unit.volume_idx,
        title: detail?.title || unit.title,
        start_state: detail?.start_state,
        core_conflict: detail?.core_conflict,
        end_state: detail?.end_state,
        chapter_count: unit.chapter_count,
        chapter_start: unit.chapter_start,
      },
      job.requirement,
      job.model_id,
      {
        signal: ctrl.signal,
        onCall: (meta) => {
          db.prepare(
            `UPDATE plan_units SET cost = cost + ?, updated_at = datetime('now','localtime') WHERE id = ?`
          ).run(meta.cost, unit.id);
          db.prepare(`UPDATE plan_jobs SET cost = cost + ?, updated_at = datetime('now','localtime') WHERE id = ?`).run(
            meta.cost,
            job.id
          );
        },
        onStatus: (text) => {
          partial = text.slice(0, 300);
          db.prepare(`UPDATE plan_units SET partial = ?, updated_at = datetime('now','localtime') WHERE id = ?`).run(
            partial,
            unit.id
          );
        },
        onDelta: (ev) => {
          partial = (partial + ev.delta).slice(-1500);
          const now = Date.now();
          if (now - lastFlush < 1200) return;
          lastFlush = now;
          db.prepare(`UPDATE plan_units SET partial = ?, updated_at = datetime('now','localtime') WHERE id = ?`).run(
            partial,
            unit.id
          );
        },
      }
    );
    db.prepare(
      `UPDATE plan_units SET status = 'done', content = ?, elapsed_ms = ?, partial = '', error = '',
       warnings = ?, updated_at = datetime('now','localtime'), finished_at = datetime('now','localtime') WHERE id = ?`
    ).run(
      JSON.stringify(res.chapters),
      Date.now() - startedAt,
      JSON.stringify(res.warnings),
      unit.id
    );
  } catch (e) {
    const aborted = ctrl.signal.aborted;
    const code = (e as { code?: string })?.code;
    const message = e instanceof Error ? e.message : '生成失败';
    if (aborted) {
      db.prepare(
        `UPDATE plan_units SET status = 'skipped', content = '', partial = '', error = '已停止，未写入半成品',
         elapsed_ms = ?, updated_at = datetime('now','localtime'), finished_at = datetime('now','localtime') WHERE id = ?`
      ).run(Date.now() - startedAt, unit.id);
    } else {
      db.prepare(
        `UPDATE plan_units SET status = 'failed', error = ?, partial = '', elapsed_ms = ?,
         updated_at = datetime('now','localtime'), finished_at = datetime('now','localtime') WHERE id = ?`
      ).run(message.slice(0, 300), Date.now() - startedAt, unit.id);
      if (HARD_ERRORS.has(String(code))) {
        // 余额/配置类错误：继续跑只会让后续单元连续失败，先停止，保留已完成部分
        db.prepare(
          `UPDATE plan_jobs SET last_error = ?, stop_requested = 1, updated_at = datetime('now','localtime') WHERE id = ?`
        ).run(message.slice(0, 300), job.id);
      }
    }
  } finally {
    s.units.delete(unit.id);
    recount(db, job.id);
    kickPlanRunner(0);
  }
}

async function tick() {
  const s = state();
  if (s.ticking) return;
  s.ticking = true;
  try {
    const db = getDb();
    // 进程重启恢复：运行中但本进程没有在跑、且超过 45 秒没有心跳的单元回到排队
    const running = db.prepare(`SELECT id, updated_at FROM plan_units WHERE status = 'running'`).all() as {
      id: number;
      updated_at: string;
    }[];
    for (const u of running) {
      if (s.units.has(u.id)) continue;
      if (Date.now() - msFrom(u.updated_at) > STALE_MS) {
        db.prepare(`UPDATE plan_units SET status = 'queued' WHERE id = ?`).run(u.id);
      }
    }
    db.prepare(`UPDATE plan_jobs SET stage = 'skeleton' WHERE status = 'running' AND stage = 'skeleton_running'`).run();

    const jobs = db.prepare(`SELECT * FROM plan_jobs WHERE status = 'running' ORDER BY id LIMIT 3`).all() as PlanJob[];
    for (const job of jobs) {
      if (job.stop_requested) {
        stopJob(job.id, '已按你的要求停止');
        continue;
      }

      if (job.stage === 'skeleton' || job.stage === 'skeleton_running') {
        const claimed = db
          .prepare(
            `UPDATE plan_jobs SET stage = 'skeleton_running', updated_at = datetime('now','localtime') WHERE id = ? AND stage = 'skeleton'`
          )
          .run(job.id);
        if (claimed.changes === 0) continue;
        try {
          await runSkeleton(job);
        } catch (e) {
          if (job.stop_requested) continue;
          const aborted = (e as { name?: string })?.name === 'AbortError';
          if (aborted) continue;
          finalize(job.id, 'failed', e instanceof Error ? e.message : '骨架生成失败');
        }
        continue;
      }

      if (job.stage !== 'volumes') continue;

      const limit = unitConcurrency(job);
      const activeForJob = [...s.units.values()].filter((v) => v.jobId === job.id).length;
      const free = Math.max(0, limit - activeForJob);
      if (free > 0) {
        const candidates = db
          .prepare(
            `SELECT * FROM plan_units WHERE job_id = ? AND status = 'queued' ORDER BY volume_idx LIMIT ?`
          )
          .all(job.id, free) as PlanUnit[];
        for (const unit of candidates) {
          const claimed = db
            .prepare(
              `UPDATE plan_units SET status = 'running', started_at = datetime('now','localtime'),
               attempts = attempts + 1, updated_at = datetime('now','localtime') WHERE id = ? AND status = 'queued'`
            )
            .run(unit.id);
          if (claimed.changes === 0) continue;
          void processUnit(job, { ...unit, status: 'running' }).catch((e) => {
            console.error('[plan] 单元执行异常', e);
          });
        }
      }

      const pending = db
        .prepare(`SELECT COUNT(1) AS n FROM plan_units WHERE job_id = ? AND status IN ('queued','running')`)
        .get(job.id) as { n: number };
      if (pending.n > 0) continue;

      mergePlan(job.id);
      const fresh = db.prepare(`SELECT * FROM plan_jobs WHERE id = ?`).get(job.id) as PlanJob;
      if (fresh.status !== 'running') continue;

      const done = db.prepare(`SELECT COUNT(1) AS n FROM plan_units WHERE job_id = ? AND status = 'done'`).get(job.id) as {
        n: number;
      };
      if (done.n === 0) {
        finalize(job.id, 'failed', '全部卷生成失败，请检查模型或余额后单条重试');
        continue;
      }
      finalize(job.id, 'done');
      if (fresh.auto_apply) {
        try {
          await applyPlanJob(job.work_id, job.user_id, job.id, 'fill');
        } catch (e) {
          db.prepare(
            `UPDATE plan_jobs SET last_error = ?, updated_at = datetime('now','localtime') WHERE id = ?`
          ).run(e instanceof Error ? e.message : '自动写入失败', job.id);
        }
      }
    }
  } catch (e) {
    console.error('[plan] 执行器异常', e);
  } finally {
    s.ticking = false;
  }
  try {
    const db = getDb();
    const still = db.prepare(`SELECT id FROM plan_jobs WHERE status = 'running' LIMIT 1`).get();
    if (still) kickPlanRunner(500);
  } catch {
    /* 等下次 kick */
  }
}

/**
 * 采纳规划：
 * - replace：对话场景，整体写入 volumes/chapters（与大纲页同一条应用逻辑）；
 * - fill：大纲页场景，只补空章节，不覆盖用户已写/已定稿的章节；作品还没有章节时自动退化为 replace。
 */
export async function applyPlanJob(
  workId: number,
  userId: number,
  jobId: number,
  strategy: 'replace' | 'fill'
) {
  const db = getDb();
  const job = db.prepare(`SELECT * FROM plan_jobs WHERE id = ? AND work_id = ?`).get(jobId, workId) as PlanJob | undefined;
  if (!job) throw new Error('规划任务不存在');
  const user = db.prepare(`SELECT * FROM users WHERE id = ?`).get(userId) as User | undefined;
  if (!user) throw new Error('用户不存在');
  const plan = JSON.parse(job.result || '{}') as BookPlanDraft;
  if (!plan?.volumes?.length) throw new Error('规划尚未完成，暂不能采纳');

  const chapterTotal = (
    db.prepare(`SELECT COUNT(1) AS n FROM chapters WHERE work_id = ?`).get(workId) as { n: number }
  ).n;
  if (strategy === 'fill' && chapterTotal === 0) strategy = 'replace';

  if (strategy === 'replace') {
    const res = await applyBookPlanAI(user, workId, plan, { fillFirstVolume: false });
    if (res.applied !== 'full') {
      throw new Error(res.note || '作品已有正文，无法整体替换卷章结构；请改用「只补空章节」');
    }
    db.prepare(
      `UPDATE plan_jobs SET status = 'adopted', updated_at = datetime('now','localtime'), finished_at = datetime('now','localtime') WHERE id = ?`
    ).run(jobId);
    return { strategy, volumes: res.volumes, chapters: res.chapters, note: '' };
  }

  const update = db.prepare(
    `UPDATE chapters SET title = ?, task_card = ?, updated_at = datetime('now','localtime')
     WHERE work_id = ? AND idx = ? AND draft = '' AND final = ''`
  );
  let filled = 0;
  db.transaction(() => {
    // 规划里的章节按卷内顺序排列（缺章已用占位卡补齐），这里按卷内序号累加全局章节号
    let cursor = 1;
    for (const v of plan.volumes) {
      const count = Math.min(60, Math.max(1, v.chapter_count));
      for (let i = 0; i < count; i++) {
        const c = v.chapters?.[i];
        if (!c) continue;
        const r = update.run(c.title, c.task_card, workId, cursor + i);
        filled += r.changes;
      }
      cursor += count;
    }
    db.prepare(
      `UPDATE plan_jobs SET status = 'adopted', updated_at = datetime('now','localtime'), finished_at = datetime('now','localtime') WHERE id = ?`
    ).run(jobId);
  })();
  return {
    strategy,
    volumes: plan.volumes.length,
    chapters: filled,
    note: filled === 0 ? '没有可补的空章节（已写或已定稿的章节不会被覆盖）' : '',
  };
}

export function discardPlanJob(workId: number, userId: number, jobId: number): boolean {
  const db = getDb();
  const job = db
    .prepare(`SELECT id FROM plan_jobs WHERE id = ? AND work_id = ? AND user_id = ?`)
    .get(jobId, workId, userId) as { id: number } | undefined;
  if (!job) return false;
  abortJob(jobId);
  const r = db.transaction(() => {
    db.prepare(
      `UPDATE plan_units SET status = 'skipped', content = '', partial = '',
       updated_at = datetime('now','localtime') WHERE job_id = ? AND status IN ('queued','running')`
    ).run(jobId);
    return db
      .prepare(
        `UPDATE plan_jobs SET status = 'discarded', stop_requested = 1, partial = '',
         updated_at = datetime('now','localtime'), finished_at = datetime('now','localtime') WHERE id = ?`
      )
      .run(jobId);
  })();
  return r.changes > 0;
}

/** 统一出口：三处入口（对话、大纲页、批量卡片）都用它取进度，保证口径一致 */
export function planSnapshot(workId: number, jobId: number): PlanSnapshot | null {
  const job = getPlanJob(workId, jobId);
  if (!job) return null;
  const units = listPlanUnits(job.id);
  const totalUnits = units.length;
  const doneUnits = units.filter((u) => u.status === 'done').length;
  const runningUnits = units.filter((u) => u.status === 'running').length;
  const queuedUnits = units.filter((u) => u.status === 'queued').length;
  const failedUnits = units.filter((u) => u.status === 'failed').length;
  const skippedUnits = units.filter((u) => u.status === 'skipped').length;
  const totalChapters = units.reduce((n, u) => n + Math.max(0, u.chapter_count), 0);
  const doneChapters = units
    .filter((u) => u.status === 'done')
    .reduce((n, u) => n + Math.max(0, u.chapter_count), 0);

  const end = msFrom(job.finished_at) || Date.now();
  const elapsedMs = Math.max(0, end - (msFrom(job.started_at) || end));

  const finished = units.filter((u) => u.status === 'done' && u.elapsed_ms > 0);
  const avgUnitMs = finished.length
    ? finished.reduce((n, u) => n + u.elapsed_ms, 0) / finished.length
    : 0;
  const remaining = totalUnits - doneUnits - failedUnits - skippedUnits;
  const conc = Math.max(1, unitConcurrency(job));
  const etaMs = avgUnitMs > 0 && remaining > 0 ? Math.round((avgUnitMs * remaining) / conc) : 0;

  return {
    job,
    units,
    metrics: {
      totalUnits,
      doneUnits,
      runningUnits,
      queuedUnits,
      failedUnits,
      skippedUnits,
      totalChapters,
      doneChapters,
      elapsedMs,
      concurrency: conc,
      etaMs,
    },
  };
}
