'use server';

import { revalidatePath } from 'next/cache';
import { getDb } from '../db';
import { assertWorkOwner, getCurrentUser, workRoleFor } from '../auth';

/**
 * 质量中心台账（方案 6.49 / 6.51）。
 * quality_runs / quality_issues 两张表此前只有 schema，没有读写入口；
 * 这里把每次规则/AI 检查落库，问题可逐条关闭或忽略，形成可追溯的质量记录。
 */
export interface QualityIssueInput {
  category?: string;
  severity?: string;
  title?: string;
  detail?: string;
  evidence?: string;
  position?: string;
  suggestion?: string;
  chapterId?: number | null;
}

export interface QualityRunRow {
  id: number;
  chapter_id: number | null;
  scope: string;
  status: string;
  summary: string;
  created_at: string;
  issues: {
    id: number;
    category: string;
    severity: string;
    title: string;
    detail: string;
    evidence: string;
    position: string;
    suggestion: string;
    status: string;
    created_at: string;
  }[];
}

function severityOf(raw?: string): string {
  const value = String(raw || '').toLowerCase();
  if (value === 'red' || value === 'blocker') return 'blocker';
  if (value === 'high') return 'high';
  if (value === 'yellow' || value === 'medium') return 'medium';
  if (value === 'green' || value === 'low') return 'low';
  return 'info';
}

function text(value: unknown, max: number): string {
  return String(value ?? '').trim().slice(0, max);
}

export async function saveQualityRunAction(
  workId: number,
  input: { chapterId?: number | null; scope?: string; summary?: string; issues: QualityIssueInput[] }
) {
  try {
    const u = await getCurrentUser();
    if (!u) throw new Error('请先登录');
    assertWorkOwner(workId, u);
    const db = getDb();
    const scope = text(input.scope || 'chapter', 20) || 'chapter';
    const list = Array.isArray(input.issues) ? input.issues.slice(0, 300) : [];
    const seen = new Set<string>();
    const rows = list
      .map((i) => {
        const category = text(i.category || '综合', 40);
        const title = text(i.title || i.detail || category, 160);
        const position = text(i.position || '', 80);
        const key = `${category}|${title}|${position}`;
        if (!title || seen.has(key)) return null;
        seen.add(key);
        return {
          category,
          severity: severityOf(i.severity),
          title,
          detail: text(i.detail || '', 800),
          evidence: text(i.evidence || '', 600),
          position,
          suggestion: text(i.suggestion || '', 600),
          chapterId: Number.isFinite(Number(i.chapterId)) ? Number(i.chapterId) : null,
        };
      })
      .filter((i): i is NonNullable<typeof i> => !!i);

    const runId = Number(
      db
        .prepare(`INSERT INTO quality_runs (work_id, chapter_id, scope, status, summary) VALUES (?, ?, ?, 'done', ?)`)
        .run(
          workId,
          input.chapterId ?? null,
          scope,
          JSON.stringify({
            note: text(input.summary || '', 200),
            count: rows.length,
            savedAt: new Date().toISOString(),
          })
        ).lastInsertRowid
    );

    const ins = db.prepare(
      `INSERT INTO quality_issues (run_id, work_id, chapter_id, category, severity, title, detail, evidence, position, suggestion)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const tx = db.transaction(() => {
      // 同一章节/范围的新一轮检查会取代上一轮未处理问题，避免重复检查后待办越滚越多
      if (input.chapterId) {
        db.prepare(
          `UPDATE quality_issues SET status = 'superseded', resolved_at = datetime('now','localtime')
           WHERE work_id = ? AND chapter_id = ? AND status = 'open'`
        ).run(workId, input.chapterId);
      } else {
        db.prepare(
          `UPDATE quality_issues SET status = 'superseded', resolved_at = datetime('now','localtime')
           WHERE work_id = ? AND chapter_id IS NULL AND status = 'open'`
        ).run(workId);
      }
      for (const row of rows) {
        ins.run(
          runId,
          workId,
          row.chapterId ?? input.chapterId ?? null,
          row.category,
          row.severity,
          row.title,
          row.detail,
          row.evidence,
          row.position,
          row.suggestion
        );
      }
    });
    tx();
    revalidatePath(`/app/works/${workId}`);
    return { ok: true as const, runId, count: rows.length };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : '保存质量记录失败' };
  }
}

export async function listQualityLedgerAction(workId: number, limit = 8) {
  try {
    const u = await getCurrentUser();
    if (!u) throw new Error('请先登录');
    if (!workRoleFor(workId, u)) return { ok: false as const, error: '无权访问该作品' };
    const db = getDb();
    const take = Math.max(1, Math.min(30, Number(limit) || 8));
    const runs = db
      .prepare(`SELECT * FROM quality_runs WHERE work_id = ? ORDER BY id DESC LIMIT ?`)
      .all(workId, take) as { id: number; chapter_id: number | null; scope: string; status: string; summary: string; created_at: string }[];
    if (!runs.length) {
      return { ok: true as const, runs: [] as QualityRunRow[], open: { blocker: 0, high: 0, medium: 0, low: 0, info: 0 } };
    }
    const placeholders = runs.map(() => '?').join(',');
    const issues = db
      .prepare(`SELECT * FROM quality_issues WHERE run_id IN (${placeholders}) ORDER BY id DESC`)
      .all(...runs.map((r) => r.id)) as QualityRunRow['issues'];
    const openRows = db
      .prepare(`SELECT severity, COUNT(*) AS n FROM quality_issues WHERE work_id = ? AND status = 'open' GROUP BY severity`)
      .all(workId) as { severity: string; n: number }[];
    const open = { blocker: 0, high: 0, medium: 0, low: 0, info: 0 } as Record<string, number>;
    for (const row of openRows) open[row.severity] = Number(row.n) || 0;
    return {
      ok: true as const,
      runs: runs.map((run) => ({ ...run, issues: issues.filter((i) => i && (i as any).run_id === run.id) })) as QualityRunRow[],
      open,
    };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : '读取质量记录失败' };
  }
}

export async function resolveQualityIssueAction(workId: number, issueId: number, status: 'resolved' | 'ignored') {
  try {
    const u = await getCurrentUser();
    if (!u) throw new Error('请先登录');
    assertWorkOwner(workId, u);
    if (status !== 'resolved' && status !== 'ignored') throw new Error('未知处理状态');
    const r = getDb()
      .prepare(`UPDATE quality_issues SET status = ?, resolved_at = datetime('now','localtime') WHERE id = ? AND work_id = ?`)
      .run(status, issueId, workId);
    if (!r.changes) return { ok: false as const, error: '问题不存在' };
    revalidatePath(`/app/works/${workId}`);
    return { ok: true as const };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : '更新问题失败' };
  }
}
