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

/** 一拍只处理一章：崩溃后最多重跑当前这一章，不会留下半成品 */
async function processOne(job: BatchJob) {
  const db = getDb();
  if (job.cursor >= job.total) {
    finalize(job.id, 'done');
    return;
  }
  if (job.stop_requested) {
    finalize(job.id, 'stopped', '已按你的要求停止');
    return;
  }

  let ids: number[];
  try {
    ids = JSON.parse(job.chapter_ids) as number[];
  } catch {
    finalize(job.id, 'failed', '任务章节列表损坏');
    return;
  }
  const chapterId = ids[job.cursor];
  const chapter = db.prepare(`SELECT * FROM chapters WHERE id = ?`).get(chapterId) as Chapter | undefined;
  if (!chapter) {
    db.prepare(`UPDATE batch_jobs SET cursor = cursor + 1, failed = failed + 1, updated_at = datetime('now','localtime') WHERE id = ?`).run(
      job.id
    );
    return;
  }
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

  // 崩溃恢复：非覆盖模式下，已有正文的章节视为已完成，直接跳过避免重复扣费
  const hasBody = !!((chapter.final || '').trim() || (chapter.draft || '').trim());
  if (!job.overwrite && hasBody) {
    db.prepare(
      `UPDATE batch_jobs SET cursor = cursor + 1, done = done + 1, updated_at = datetime('now','localtime') WHERE id = ?`
    ).run(job.id);
    return;
  }

  const work = db.prepare(`SELECT * FROM works WHERE id = ?`).get(job.work_id) as Work | undefined;
  if (!work) {
    finalize(job.id, 'failed', '作品不存在');
    return;
  }

  db.prepare(
    `UPDATE batch_jobs SET current_idx = ?, current_title = ?, updated_at = datetime('now','localtime') WHERE id = ?`
  ).run(chapter.idx, chapter.title, job.id);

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

    db.prepare(
      `UPDATE batch_jobs SET cursor = cursor + 1, done = done + 1, cost = ?, check_fail = check_fail + ?,
       current_idx = NULL, current_title = '', updated_at = datetime('now','localtime') WHERE id = ?`
    ).run(Math.round((job.cost + cost) * 10) / 10, checkFail, job.id);
  } catch (e) {
    const code = errorCode(e);
    if (HARD_ERRORS.has(code)) {
      finalize(job.id, 'stopped', `余额或模型配置问题，批量已停止：${e instanceof Error ? e.message : code}`);
      return;
    }
    db.prepare(
      `UPDATE batch_jobs SET cursor = cursor + 1, failed = failed + 1, last_error = ?,
       current_idx = NULL, current_title = '', updated_at = datetime('now','localtime') WHERE id = ?`
    ).run(e instanceof Error ? e.message : '生成失败', job.id);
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
