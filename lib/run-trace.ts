import { getDb } from './db';

/**
 * 生成执行轨迹（对应方案 6.24 / 6.26）。
 *
 * 只记录「可审计的动作」：读了什么、用了哪个模型、写了什么、花了多少，
 * 不保存模型隐式思维链。所有写入都吞异常——轨迹是辅助信息，不能影响生成。
 */

export type RunStatus = 'running' | 'success' | 'failed' | 'cancelled';
export type StepStatus = 'running' | 'done' | 'failed' | 'skipped';

export interface RunInput {
  workId: number;
  chapterId?: number | null;
  taskKey: string;
  module: string;
}

export interface StepInput {
  name: string;
  owner?: string;
  status?: StepStatus;
  inputSummary?: string;
  outputSummary?: string;
  operation?: string;
  latencyMs?: number;
}

export interface RunStep {
  id: number;
  run_id: number;
  sequence: number;
  name: string;
  owner: string;
  status: StepStatus;
  input_summary: string;
  output_summary: string;
  operation: string;
  latency_ms: number;
  created_at: string;
}

export interface RunTrace {
  id: number;
  work_id: number;
  chapter_id: number | null;
  task_key: string;
  module: string;
  status: RunStatus;
  model: string;
  input_tokens: number;
  output_tokens: number;
  points: number;
  latency_ms: number;
  error_code: string;
  error_message: string;
  started_at: string;
  finished_at: string | null;
  steps: RunStep[];
}

export function startRun(input: RunInput): number | null {
  try {
    const info = getDb()
      .prepare(
        `INSERT INTO ai_runs (work_id, chapter_id, task_key, module, status)
         VALUES (?, ?, ?, ?, 'running')`
      )
      .run(input.workId, input.chapterId ?? null, input.taskKey, input.module);
    return Number(info.lastInsertRowid);
  } catch {
    return null;
  }
}

export function addRunStep(runId: number | null, step: StepInput) {
  if (!runId) return;
  try {
    const db = getDb();
    const row = db.prepare(`SELECT COALESCE(MAX(sequence), 0) + 1 AS next FROM ai_run_steps WHERE run_id = ?`).get(runId) as {
      next: number;
    };
    db.prepare(
      `INSERT INTO ai_run_steps
         (run_id, sequence, name, owner, status, input_summary, output_summary, operation, latency_ms)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      runId,
      row.next,
      step.name.slice(0, 80),
      (step.owner || 'system').slice(0, 40),
      step.status || 'done',
      (step.inputSummary || '').slice(0, 400),
      (step.outputSummary || '').slice(0, 400),
      (step.operation || '').slice(0, 120),
      Math.max(0, Math.round(step.latencyMs || 0))
    );
  } catch {
    // 轨迹写入失败不影响生成
  }
}

export function finishRun(
  runId: number | null,
  patch: {
    status: RunStatus;
    model?: string;
    inputTokens?: number;
    outputTokens?: number;
    points?: number;
    latencyMs?: number;
    errorCode?: string;
    errorMessage?: string;
  }
) {
  if (!runId) return;
  try {
    getDb()
      .prepare(
        `UPDATE ai_runs
            SET status = ?, model = ?, input_tokens = ?, output_tokens = ?, points = ?,
                latency_ms = ?, error_code = ?, error_message = ?,
                finished_at = datetime('now','localtime')
          WHERE id = ?`
      )
      .run(
        patch.status,
        (patch.model || '').slice(0, 120),
        Math.max(0, Math.round(patch.inputTokens || 0)),
        Math.max(0, Math.round(patch.outputTokens || 0)),
        Number.isFinite(patch.points) ? Number(patch.points) : 0,
        Math.max(0, Math.round(patch.latencyMs || 0)),
        (patch.errorCode || '').slice(0, 60),
        (patch.errorMessage || '').slice(0, 400),
        runId
      );
  } catch {
    // 同上
  }
}

/** 章节编辑器右栏「执行」面板用：最近若干次生成及步骤 */
export function listChapterRuns(chapterId: number, limit = 6): RunTrace[] {
  try {
    const db = getDb();
    const runs = db
      .prepare(`SELECT * FROM ai_runs WHERE chapter_id = ? ORDER BY id DESC LIMIT ?`)
      .all(chapterId, Math.max(1, Math.min(20, limit))) as RunTrace[];
    if (!runs.length) return [];
    const steps = db
      .prepare(
        `SELECT * FROM ai_run_steps
          WHERE run_id IN (${runs.map(() => '?').join(',')})
          ORDER BY run_id DESC, sequence ASC`
      )
      .all(...runs.map((r) => r.id)) as RunStep[];
    const byRun = new Map<number, RunStep[]>();
    for (const step of steps) {
      const list = byRun.get(step.run_id) || [];
      list.push(step);
      byRun.set(step.run_id, list);
    }
    return runs.map((run) => ({ ...run, steps: byRun.get(run.id) || [] }));
  } catch {
    return [];
  }
}
