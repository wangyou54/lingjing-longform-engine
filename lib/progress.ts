import { getDb } from './db';
import { listStorylines, storylineStats, type StorylineStats } from './storyline';
import type { StorylineWithNodes } from './types';

/**
 * 多层进度快照（对应方案 6.25）。
 *
 * 与「写作统计」的区别：统计看速度，这里看结构完成度——
 * 章节阶段分布、每卷推进、故事线节点、伏笔回收、记忆沉淀、后台任务。
 * 全部为即时聚合，不新建快照表，避免出现「快照与真实数据不一致」。
 */

export interface VolumeProgressRow {
  id: number;
  idx: number;
  title: string;
  chapters: number;
  final: number;
  drafted: number;
  words: number;
  targetWords: number;
  percent: number;
}

export interface ChapterProgressRow {
  id: number;
  idx: number;
  title: string;
  status: string;
  words: number;
  volumeId: number;
}

export interface WorkProgress {
  total: {
    chapters: number;
    final: number;
    words: number;
    targetWords: number;
    percent: number;
  };
  stageCounts: Record<string, number>;
  volumes: VolumeProgressRow[];
  chapters: ChapterProgressRow[];
  storyline: StorylineStats;
  foreshadow: { pending: number; resolved: number; overdue: number };
  memory: { summaries: number; confirmed: number; arcs: number; volumes: number; book: number; canon: number };
  tasks: { batchRunning: number; planRunning: number };
}

export const STAGE_KEYS = ['empty', 'outline', 'draft', 'review', 'generated', 'rework', 'final'] as const;

export function emptyProgress(): WorkProgress {
  return {
    total: { chapters: 0, final: 0, words: 0, targetWords: 0, percent: 0 },
    stageCounts: Object.fromEntries(STAGE_KEYS.map((k) => [k, 0])),
    volumes: [],
    chapters: [],
    storyline: { main: 0, sub: 0, nodes: 0, done: 0, open: 0, unreturned: 0, progress: 0 },
    foreshadow: { pending: 0, resolved: 0, overdue: 0 },
    memory: { summaries: 0, confirmed: 0, arcs: 0, volumes: 0, book: 0, canon: 0 },
    tasks: { batchRunning: 0, planRunning: 0 },
  };
}

export function workProgress(workId: number, storylineRows?: StorylineWithNodes[]): WorkProgress {
  const db = getDb();
  const out = emptyProgress();

  const work = db.prepare(`SELECT total_words, chapter_words FROM works WHERE id = ?`).get(workId) as
    | { total_words: number; chapter_words: number }
    | undefined;
  out.total.targetWords = work?.total_words || 0;

  const chapters = db
    .prepare(
      `SELECT id, idx, title, status, word_count, volume_id,
              LENGTH(TRIM(COALESCE(NULLIF(final, ''), draft, ''))) AS body_chars
         FROM chapters WHERE work_id = ? ORDER BY idx`
    )
    .all(workId) as {
    id: number;
    idx: number;
    title: string;
    status: string;
    word_count: number;
    volume_id: number;
    body_chars: number;
  }[];

  let writtenMax = 0;
  for (const c of chapters) {
    const words = c.word_count || c.body_chars || 0;
    out.total.words += words;
    if (words > 0) writtenMax = Math.max(writtenMax, c.idx);
    out.stageCounts[c.status] = (out.stageCounts[c.status] || 0) + 1;
    if (c.status === 'final') out.total.final += 1;
    out.chapters.push({
      id: c.id,
      idx: c.idx,
      title: c.title,
      status: c.status,
      words,
      volumeId: c.volume_id,
    });
  }
  out.total.chapters = chapters.length;
  out.total.percent = out.total.targetWords
    ? Math.min(100, Math.round((out.total.words / out.total.targetWords) * 100))
    : 0;

  const volumes = db
    .prepare(`SELECT id, idx, title, target_words FROM volumes WHERE work_id = ? ORDER BY idx`)
    .all(workId) as { id: number; idx: number; title: string; target_words: number }[];

  const chapterWords = work?.chapter_words || 3000;
  for (const v of volumes) {
    const seg = out.chapters.filter((c) => c.volumeId === v.id);
    const words = seg.reduce((sum, c) => sum + c.words, 0);
    const target = v.target_words || seg.length * chapterWords || chapterWords;
    out.volumes.push({
      id: v.id,
      idx: v.idx,
      title: v.title,
      chapters: seg.length,
      final: seg.filter((c) => c.status === 'final').length,
      drafted: seg.filter((c) => c.words > 0).length,
      words,
      targetWords: target,
      percent: target ? Math.min(100, Math.round((words / target) * 100)) : 0,
    });
  }

  const stories = storylineRows ?? listStorylines(workId);
  out.storyline = storylineStats(stories);

  const fores = db.prepare(`SELECT status, due_chapter FROM foreshadowings WHERE work_id = ?`).all(workId) as {
    status: string;
    due_chapter: number;
  }[];
  for (const f of fores) {
    if (f.status === 'resolved') out.foreshadow.resolved += 1;
    else if (f.status === 'pending') {
      out.foreshadow.pending += 1;
      if (writtenMax > 0 && f.due_chapter > 0 && f.due_chapter < writtenMax) out.foreshadow.overdue += 1;
    }
  }

  const summary = db
    .prepare(`SELECT COUNT(*) AS total, COALESCE(SUM(confirmed), 0) AS confirmed FROM summaries WHERE work_id = ?`)
    .get(workId) as { total: number; confirmed: number };
  out.memory.summaries = summary.total;
  out.memory.confirmed = summary.confirmed;

  const arcs = db
    .prepare(`SELECT level, COUNT(*) AS n FROM arc_summaries WHERE work_id = ? GROUP BY level`)
    .all(workId) as { level: string; n: number }[];
  for (const a of arcs) {
    if (a.level === 'arc') out.memory.arcs = a.n;
    else if (a.level === 'volume') out.memory.volumes = a.n;
    else if (a.level === 'book') out.memory.book = a.n;
  }
  out.memory.canon = (db.prepare(`SELECT COUNT(*) AS n FROM canon_facts WHERE work_id = ?`).get(workId) as { n: number }).n;

  out.tasks.batchRunning = (
    db.prepare(`SELECT COUNT(*) AS n FROM batch_jobs WHERE work_id = ? AND status = 'running'`).get(workId) as { n: number }
  ).n;
  out.tasks.planRunning = (
    db.prepare(`SELECT COUNT(*) AS n FROM plan_jobs WHERE work_id = ? AND status = 'running'`).get(workId) as { n: number }
  ).n;

  return out;
}
