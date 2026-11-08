/**
 * 批量生成 · 服务端续跑执行器
 *
 * 页面关闭后任务仍然推进；进程重启后会从 batch_jobs 的 cursor 继续。
 * 不维护内存队列：每一拍都从数据库读当前 running 任务，处理一章后再排下一拍；
 * 没有任务时不保留定时器，避免 Node 进程里的定时器泄漏。
 */
import { getDb } from './db';
import { workRoleFor } from './auth';
import { generateChapterStream, summarizeChapter } from './ai/chapter';
import { autoBuildPendingMemory } from './longform';
import { queueMemoryCandidates } from './memory-extract';
import { fiveStandardCheck } from './checks';
import { logActivity } from './activity';
import { confirmSummaryAction } from './actions/write';
import { countWords } from './utils';
import type { Chapter, User, Work } from './types';

export interface BatchJob {
  id: number;
  work_id: number;
  user_id: number;
  model_id: number | null;
  auto_finalize: number;
  overwrite: number;
  total: number;
  cursor: number;
  done: number;
  failed: number;
  check_fail: number;
  cost: number;
  /** 累计生成耗时（毫秒），含成功与失败章节 */
  elapsed_ms: number;
  status: 'running' | 'stopped' | 'done' | 'failed';
  stop_requested: number;
  current_idx: number | null;
  current_title: string;
  chapter_ids: string;
  last_error: string;
  started_at: string;
  updated_at: string;
  finished_at: string | null;
}

const HARD_ERRORS = new Set(['INSUFFICIENT', 'NO_MODEL', 'NO_KEY', 'NO_BASE', 'PLAN_REQUIRED']);

/** 逐章单元：与服务端执行器同一份状态，页面据此展示排队/生成中/完成/失败/跳过 */
export interface BatchUnit {
  id: number;
  job_id: number;
  work_id: number;
  chapter_id: number;
  chapter_idx: number;
  title: string;
  status: 'queued' | 'running' | 'done' | 'failed' | 'skipped';
  attempts: number;
  cost: number;
  elapsed_ms: number;
  error: string;
  started_at: string | null;
  updated_at: string;
  finished_at: string | null;
}

export function listBatchUnits(workId: number, jobId: number): BatchUnit[] {
  return getDb()
    .prepare(`SELECT * FROM batch_units WHERE job_id = ? AND work_id = ? ORDER BY chapter_idx, id`)
    .all(jobId, workId) as BatchUnit[];
}

const globalRunner = globalThis as typeof globalThis & {
  __ljBatchRunner?: { scheduled: boolean; ticking: boolean };
};

function state() {
  return (globalRunner.__ljBatchRunner ??= { scheduled: false, ticking: false });
}

/** 有任务时排下一拍；没有任务时不再保留任何定时器 */
export function kickBatchRunner(delay = 0) {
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

export function ensureBatchRunner() {
  kickBatchRunner(0);
}

export function getBatchJob(workId: number, jobId?: number): BatchJob | undefined {
  const db = getDb();
  if (jobId) {
    return db.prepare(`SELECT * FROM batch_jobs WHERE id = ? AND work_id = ?`).get(jobId, workId) as BatchJob | undefined;
  }
  const running = db.prepare(`SELECT * FROM batch_jobs WHERE work_id = ? AND status = 'running' LIMIT 1`).get(workId) as
    | BatchJob
    | undefined;
  if (running) return running;
  return db.prepare(`SELECT * FROM batch_jobs WHERE work_id = ? ORDER BY id DESC LIMIT 1`).get(workId) as BatchJob | undefined;
}

export function startBatchJob(input: {
  workId: number;
  userId: number;
  modelId?: number | null;
  autoFinalize: boolean;
  overwrite: boolean;
  chapterIds: number[];
}): { jobId: number; total: number; reused: boolean } {
  const db = getDb();
  return db.transaction(() => {
    const existing = db
      .prepare(`SELECT * FROM batch_jobs WHERE work_id = ? AND status = 'running' LIMIT 1`)
      .get(input.workId) as BatchJob | undefined;
    if (existing) {
      let total = existing.total;
      try {
        total = JSON.parse(existing.chapter_ids).length;
      } catch {
        /* 保留旧值 */
      }
      return { jobId: existing.id, total, reused: true };
    }
    const info = db
      .prepare(
        `INSERT INTO batch_jobs (work_id, user_id, model_id, auto_finalize, overwrite, total, chapter_ids, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'running')`
      )
      .run(
        input.workId,
        input.userId,
        input.modelId ?? null,
        input.autoFinalize ? 1 : 0,
        input.overwrite ? 1 : 0,
        input.chapterIds.length,
        JSON.stringify(input.chapterIds)
      );
    const jobId = Number(info.lastInsertRowid);
    const pick = db.prepare(`SELECT idx, title FROM chapters WHERE id = ?`);
    const insUnit = db.prepare(
      `INSERT INTO batch_units (job_id, work_id, chapter_id, chapter_idx, title, status) VALUES (?, ?, ?, ?, ?, 'queued')`
    );
    for (const cid of input.chapterIds) {
      const ch = pick.get(cid) as { idx: number; title: string } | undefined;
      if (!ch) continue;
      insUnit.run(jobId, input.workId, cid, ch.idx, ch.title);
    }
    kickBatchRunner(0);
    return { jobId, total: input.chapterIds.length, reused: false };
  })();
}

/** 请求停止：只置标记，正在生成的那一章会写完再停，避免留下半成品 */
export function requestBatchStop(workId: number, jobId?: number): boolean {
  const db = getDb();
  const job = jobId
    ? (db.prepare(`SELECT id FROM batch_jobs WHERE id = ? AND work_id = ? AND status = 'running'`).get(jobId, workId) as
        | { id: number }
        | undefined)
    : (db.prepare(`SELECT id FROM batch_jobs WHERE work_id = ? AND status = 'running' LIMIT 1`).get(workId) as
        | { id: number }
        | undefined);
  if (!job) return false;
  db.prepare(`UPDATE batch_jobs SET stop_requested = 1, updated_at = datetime('now','localtime') WHERE id = ?`).run(job.id);
  kickBatchRunner(0);
  return true;
}

function finalize(jobId: number, status: 'stopped' | 'done' | 'failed', lastError = '') {
  getDb()
    .prepare(
      `UPDATE batch_jobs SET status = ?, last_error = ?, current_idx = NULL, current_title = '',
       updated_at = datetime('now','localtime'), finished_at = datetime('now','localtime')
       WHERE id = ? AND status = 'running'`
    )
    .run(status, lastError, jobId);
}

function errorCode(e: unknown) {
  const code = (e as { code?: string })?.code;
  return typeof code === 'string' ? code : 'PROVIDER_ERROR';
}

/** 老任务兼容：没有单元明细时按 chapter_ids 回填，已越过的章节视为完成 */
function ensureUnits(job: BatchJob) {
  const db = getDb();
  const n = db.prepare(`SELECT COUNT(*) AS n FROM batch_units WHERE job_id = ?`).get(job.id) as { n: number };
  if (n.n > 0) return;
  let ids: number[] = [];
  try {
    ids = JSON.parse(job.chapter_ids) as number[];
  } catch {
    return;
  }
  const pick = db.prepare(`SELECT idx, title FROM chapters WHERE id = ?`);
  const ins = db.prepare(
    `INSERT INTO batch_units (job_id, work_id, chapter_id, chapter_idx, title, status) VALUES (?, ?, ?, ?, ?, ?)`
  );
  ids.forEach((cid, i) => {
    const ch = pick.get(cid) as { idx: number; title: string } | undefined;
    if (!ch) return;
    ins.run(job.id, job.work_id, cid, ch.idx, ch.title, i < job.cursor ? 'done' : 'queued');
  });
}

function markUnit(
  unit: BatchUnit,
  status: BatchUnit['status'],
  patch: { cost?: number; elapsedMs?: number; error?: string } = {}
) {
  getDb()
    .prepare(
      `UPDATE batch_units SET status = ?, cost = ?, elapsed_ms = ?, error = ?,
       updated_at = datetime('now','localtime'), finished_at = datetime('now','localtime')
       WHERE id = ?`
    )
    .run(status, patch.cost ?? 0, patch.elapsedMs ?? 0, patch.error ?? '', unit.id);
}

/** 单条重试：只把这一章放回队列，不重跑整批 */
export function retryBatchUnit(workId: number, jobId: number, unitId: number): { ok: boolean; error?: string } {
  const db = getDb();
  const unit = db
    .prepare(`SELECT * FROM batch_units WHERE id = ? AND job_id = ? AND work_id = ?`)
    .get(unitId, jobId, workId) as BatchUnit | undefined;
  if (!unit) return { ok: false, error: '单元不存在' };
  if (unit.status !== 'failed' && unit.status !== 'skipped') return { ok: false, error: '这个单元不需要重试' };
  const other = db
    .prepare(`SELECT id FROM batch_jobs WHERE work_id = ? AND status = 'running' AND id <> ? LIMIT 1`)
    .get(workId, jobId) as { id: number } | undefined;
  if (other) return { ok: false, error: '同一作品已有批量任务在跑，等它结束再重试' };
  db.prepare(
    `UPDATE batch_units SET status = 'queued', error = '', cost = 0, elapsed_ms = 0,
     finished_at = NULL, updated_at = datetime('now','localtime') WHERE id = ?`
  ).run(unit.id);
  db.prepare(
    `UPDATE batch_jobs SET status = 'running', stop_requested = 0, last_error = '', finished_at = NULL,
     current_idx = NULL, current_title = '', updated_at = datetime('now','localtime') WHERE id = ?`
  ).run(jobId);
  kickBatchRunner(0);
  return { ok: true };
}

/** 一拍只处理一章：崩溃后最多重跑当前这一章，不会留下半成品 */
async function processOne(job: BatchJob) {
  const db = getDb();
  ensureUnits(job);
  if (job.stop_requested) {
    finalize(job.id, 'stopped', '已按你的要求停止');
    return;
  }
  const next = db
    .prepare(`SELECT * FROM batch_units WHERE job_id = ? AND status = 'queued' ORDER BY chapter_idx, id LIMIT 1`)
    .get(job.id) as BatchUnit | undefined;
  if (!next) {
    finalize(job.id, 'done');
    return;
  }
  // 领取单元：置为 running 并累加尝试次数，条件更新保证同一单元不会被两次拍同时取走
  const claimed = db
    .prepare(
      `UPDATE batch_units SET status = 'running', attempts = attempts + 1, error = '',
       started_at = datetime('now','localtime'), updated_at = datetime('now','localtime'), finished_at = NULL
       WHERE id = ? AND status = 'queued'`
    )
    .run(next.id);
  if (!claimed.changes) return;
  const unit: BatchUnit = { ...next, status: 'running', attempts: next.attempts + 1, error: '' };

  const chapterId = unit.chapter_id;
  const chapter = db.prepare(`SELECT * FROM chapters WHERE id = ?`).get(chapterId) as Chapter | undefined;
  if (!chapter) {
    markUnit(unit, 'failed', { error: '章节已不存在' });
    db.prepare(`UPDATE batch_jobs SET failed = failed + 1, cursor = ?, updated_at = datetime('now','localtime') WHERE id = ?`).run(
      unit.chapter_idx,
      job.id
    );
    return;
  }
  const user = db.prepare(`SELECT * FROM users WHERE id = ?`).get(job.user_id) as User | undefined;
  if (!user) {
    markUnit(unit, 'failed', { error: '发起任务的用户不存在' });
    finalize(job.id, 'failed', '发起任务的用户不存在');
    return;
  }
  const role = workRoleFor(job.work_id, user);
  if (!role || role === 'viewer') {
    markUnit(unit, 'failed', { error: '生成权限已被移除' });
    finalize(job.id, 'failed', '生成权限已被移除');
    return;
  }

  // 崩溃恢复：非覆盖模式下，已有正文的章节视为已完成，直接跳过避免重复扣费
  const hasBody = !!((chapter.final || '').trim() || (chapter.draft || '').trim());
  if (!job.overwrite && hasBody) {
    markUnit(unit, 'skipped', { error: '已有正文，跳过' });
    db.prepare(`UPDATE batch_jobs SET cursor = ?, updated_at = datetime('now','localtime') WHERE id = ?`).run(
      unit.chapter_idx,
      job.id
    );
    return;
  }

  const work = db.prepare(`SELECT * FROM works WHERE id = ?`).get(job.work_id) as Work | undefined;
  if (!work) {
    markUnit(unit, 'failed', { error: '作品不存在' });
    finalize(job.id, 'failed', '作品不存在');
    return;
  }

  db.prepare(
    `UPDATE batch_jobs SET current_idx = ?, current_title = ?, updated_at = datetime('now','localtime') WHERE id = ?`
  ).run(unit.chapter_idx, unit.title, job.id);

  const chapterStartedAt = Date.now();
  let cost = 0;
  let checkFail = 0;
  try {
    const r = await generateChapterStream(user, chapterId, job.model_id, () => undefined, undefined, undefined);
    cost += r.cost || 0;

    if (job.auto_finalize) {
      const fresh = db.prepare(`SELECT * FROM chapters WHERE id = ?`).get(chapterId) as Chapter;
      const content = (fresh.draft || '').trim();
      if (content) {
        const words = countWords(content);
        db.prepare(
          `UPDATE chapters SET final = ?, draft = '', word_count = ?, status = 'final', updated_at = datetime('now','localtime') WHERE id = ?`
        ).run(content, words, chapterId);
        db.prepare(`INSERT INTO chapter_versions (chapter_id, label, content) VALUES (?, '定稿 · 批量自动', ?)`).run(chapterId, content);
        logActivity(job.work_id, user.id, 'chapter_final', `第 ${chapter.idx} 章《${chapter.title}》批量自动定稿 · ${words} 字`, {
          chapterId,
          via: 'batch',
        });
        queueMemoryCandidates(job.work_id, fresh, content);
        try {
          const s = await summarizeChapter(user, chapterId, job.model_id ?? null);
          cost += s.cost || 0;
          await confirmSummaryAction(
            job.work_id,
            chapterId,
            {
              core_event: s.parsed.core_event,
              character_changes: s.parsed.character_changes || [],
              reveals: s.parsed.reveals || [],
              foreshadowing_in: (s.parsed.foreshadowing_in || []).map((title: string) => ({ title })),
              foreshadowing_out: s.parsed.foreshadowing_out || [],
            },
            user
          );
        } catch {
          // 摘要失败不影响已生成正文，后续可在长线页补摘要
        }
      }

      // 自动定稿场景下推进长线记忆；受用户单次/每日花费护栏约束
      try {
        await autoBuildPendingMemory(user, job.work_id, job.model_id ?? null);
      } catch {
        // 记忆压缩失败保留 pending，后续可手动重试
      }
    }

    try {
      const fresh = db.prepare(`SELECT * FROM chapters WHERE id = ?`).get(chapterId) as Chapter;
      const content = (fresh.final || fresh.draft || '').trim();
      if (content) {
        const items = fiveStandardCheck(work, fresh, content);
        checkFail = items.filter((x) => !x.pass).length;
      }
    } catch {
      // 校验失败不影响已生成正文
    }

    const elapsed = Date.now() - chapterStartedAt;
    markUnit(unit, 'done', { cost: Math.round(cost * 10) / 10, elapsedMs: elapsed });
    db.prepare(
      `UPDATE batch_jobs SET cursor = ?, done = done + 1, cost = ?, check_fail = check_fail + ?,
       elapsed_ms = elapsed_ms + ?, current_idx = NULL, current_title = '',
       updated_at = datetime('now','localtime') WHERE id = ?`
    ).run(unit.chapter_idx, Math.round((job.cost + cost) * 10) / 10, checkFail, elapsed, job.id);
  } catch (e) {
    const code = errorCode(e);
    const elapsed = Date.now() - chapterStartedAt;
    markUnit(unit, 'failed', { cost: Math.round(cost * 10) / 10, elapsedMs: elapsed, error: e instanceof Error ? e.message : '生成失败' });
    if (HARD_ERRORS.has(code)) {
      finalize(job.id, 'stopped', `余额或模型配置问题，批量已停止：${e instanceof Error ? e.message : code}`);
      return;
    }
    db.prepare(
      `UPDATE batch_jobs SET cursor = ?, failed = failed + 1, last_error = ?,
       elapsed_ms = elapsed_ms + ?, current_idx = NULL, current_title = '',
       updated_at = datetime('now','localtime') WHERE id = ?`
    ).run(unit.chapter_idx, e instanceof Error ? e.message : '生成失败', elapsed, job.id);
  }
}

async function tick() {
  const s = state();
  if (s.ticking) return;
  s.ticking = true;
  try {
    const db = getDb();
    const job = db.prepare(`SELECT * FROM batch_jobs WHERE status = 'running' ORDER BY id LIMIT 1`).get() as
      | BatchJob
      | undefined;
    if (job) await processOne(job);
  } catch (e) {
    // 单拍异常不应让整个执行器停摆；记录后下一拍继续
    console.error('[batch] 执行器异常', e);
  } finally {
    s.ticking = false;
  }
  try {
    const db = getDb();
    const still = db.prepare(`SELECT id FROM batch_jobs WHERE status = 'running' LIMIT 1`).get();
    if (still) kickBatchRunner(400);
  } catch {
    /* 数据库暂时不可用，等下次 kick */
  }
}
