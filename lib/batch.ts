/**
 * 批量续跑选章：不新增队列表，直接用章节自身的正文/状态做断点。
 * 规则：从 fromIdx 起，默认跳过已有正文的章节；overwrite=true 时全部重写。
 * 这样页面刷新、服务重启后再次进入，选中集合同样可推导，天然可续跑。
 */
import { getDb } from './db';
import { getTaskPrice } from './billing';
import { estimateCost, round1 } from './pricing';
import type { ModelConfig, Plan, Work } from './types';

export interface BatchOptions {
  fromIdx?: number | null;
  count?: number | null;
  overwrite?: boolean;
}

export interface BatchChapter {
  id: number;
  idx: number;
  title: string;
  hasBody: boolean;
}

export interface BatchPlan {
  chapters: BatchChapter[];
  /** fromIdx 之后已有正文、本次被跳过的章数 */
  skipped: number;
  fromIdx: number;
  overwrite: boolean;
}

export const BATCH_MAX_CHAPTERS = 30;

export function planBatch(workId: number, opts: BatchOptions = {}): BatchPlan {
  const db = getDb();
  const fromIdx = Math.max(1, Math.round(opts.fromIdx || 1));
  const count = Math.max(1, Math.min(BATCH_MAX_CHAPTERS, Math.round(opts.count || 5)));
  const overwrite = !!opts.overwrite;
  const rows = db
    .prepare(`SELECT id, idx, title, draft, final FROM chapters WHERE work_id = ? AND idx >= ? ORDER BY idx`)
    .all(workId, fromIdx) as { id: number; idx: number; title: string; draft: string | null; final: string | null }[];
  const mapped: BatchChapter[] = rows.map((r) => ({
    id: r.id,
    idx: r.idx,
    title: r.title,
    hasBody: !!((r.draft || '').trim() || (r.final || '').trim()),
  }));
  const skipped = mapped.filter((c) => c.hasBody).length;
  const chapters = (overwrite ? mapped : mapped.filter((c) => !c.hasBody)).slice(0, count);
  return { chapters, skipped, fromIdx: chapters[0]?.idx ?? fromIdx, overwrite };
}

/** 成本预估：有模型时按「单价 × 预估用量」；仅在无模型时才回退到历史任务价 */
export function estimateBatchPoints(work: Work, model: ModelConfig | undefined, plan: Plan, count: number): number {
  if (count <= 0) return 0;
  const task = model ? undefined : getTaskPrice('write_chapter');
  const output = Math.max(1200, work.chapter_words || 3000);
  const input = 4500 + output * 0.35;
  return round1(estimateCost(task, model, plan, input, output) * count);
}
