/**
 * 长篇记忆引擎 · 百万字连续性保障
 *
 * 问题背景：原实现靠「逐章摘要线性回放」撑长线记忆，实测在 334 章的百万字作品里，
 * 长线回放被 2600 字预算从头截断，只覆盖到第 245 章——最近 85 章（约 25 万字）完全失忆，
 * 而且每 4 章抽 1 条，中间细节全丢。
 *
 * 方案：分层压缩（arc → volume → book）+ 事实台账（canon）。
 * 每层的上下文占用都是常数，不随总章数增长：
 *   近章（逐章）  → 段落 arc（每 10 章）→ 卷 volume → 全书 book → 事实 canon
 * 装配时按「从最新往回」分配字数预算，超限先丢最旧的，保证最近的内容永远在。
 */
import { getDb } from './db';
import { generate } from './ai/gateway';
import { extractJSON, parseJSON } from './utils';
import { resolveBookPlan, wordLabel } from './plan';
import type { User, Work } from './types';

/** 每个 arc 段覆盖的章数：10 章约 3 万字，压缩后约 300—400 字，是细节与成本的折中 */
export const ARC_SPAN = 10;

export type MemoryLevel = 'arc' | 'volume' | 'book';

export interface ArcSummary {
  id: number;
  work_id: number;
  level: MemoryLevel;
  start_idx: number;
  end_idx: number;
  volume_id: number | null;
  title: string;
  content: string;
  key_events: string;
  character_changes: string;
  reveals: string;
  open_threads: string;
  source_count: number;
  confirmed: number;
  created_at: string;
  updated_at: string;
}

export interface CanonFact {
  id: number;
  work_id: number;
  kind: string;
  fact: string;
  source_chapter: number;
  created_at: string;
}

export interface PendingSegment {
  level: MemoryLevel;
  startIdx: number;
  endIdx: number;
  volumeId: number | null;
  title: string;
  sourceCount: number;
}

// ─────────────────────────── 读取 ───────────────────────────

export function listArcSummaries(workId: number, level?: MemoryLevel): ArcSummary[] {
  const db = getDb();
  const sql = level
    ? `SELECT * FROM arc_summaries WHERE work_id = ? AND level = ? ORDER BY start_idx`
    : `SELECT * FROM arc_summaries WHERE work_id = ? ORDER BY CASE level WHEN 'book' THEN 0 WHEN 'volume' THEN 1 ELSE 2 END, start_idx`;
  const params: any[] = level ? [workId, level] : [workId];
  return db.prepare(sql).all(...params) as ArcSummary[];
}

export function getBookSummary(workId: number): ArcSummary | null {
  return (
    (getDb()
      .prepare(`SELECT * FROM arc_summaries WHERE work_id = ? AND level = 'book' ORDER BY id DESC LIMIT 1`)
      .get(workId) as ArcSummary) ?? null
  );
}

export function listCanonFacts(workId: number, limit = 40): CanonFact[] {
  return getDb()
    .prepare(`SELECT * FROM canon_facts WHERE work_id = ? ORDER BY source_chapter DESC, id DESC LIMIT ?`)
    .all(workId, limit) as CanonFact[];
}

interface ConfirmedRow {
  idx: number;
  volume_id: number | null;
  title: string;
  core_event: string;
  character_changes: string;
  reveals: string;
  foreshadowing_in: string;
  foreshadowing_out: string;
}

/** 已确认的章节摘要，按章号升序 */
export function confirmedSummaries(workId: number): ConfirmedRow[] {
  return getDb()
    .prepare(
      `SELECT c.idx, c.volume_id, c.title, s.core_event, s.character_changes, s.reveals,
              s.foreshadowing_in, s.foreshadowing_out
       FROM summaries s JOIN chapters c ON c.id = s.chapter_id
       WHERE s.work_id = ? AND s.confirmed = 1 ORDER BY c.idx`
    )
    .all(workId) as ConfirmedRow[];
}

// ─────────────────────────── 待压缩段 ───────────────────────────

const segKey = (level: MemoryLevel, s: number, e: number) => `${level}:${s}:${e}`;

/** 待压缩段与已落库记录字段名不同（camelCase vs snake_case），统一取值避免到处断言 */
function segRange(seg: PendingSegment | ArcSummary) {
  const s = seg as PendingSegment & Partial<ArcSummary>;
  return {
    start: s.startIdx ?? s.start_idx ?? 0,
    end: s.endIdx ?? s.end_idx ?? 0,
    volumeId: s.volumeId ?? s.volume_id ?? null,
    sourceCount: s.sourceCount ?? s.source_count ?? 0,
  };
}

/**
 * 计算「材料已齐但还没压缩」的段。
 * arc 段必须满 ARC_SPAN 章才压缩，避免尾巴段反复重算；
 * volume 段要求本卷所有章都出过摘要，且卷末章不超过当前进度。
 */
export function pendingSegments(workId: number): PendingSegment[] {
  const db = getDb();
  const done = new Set(
    (db.prepare(`SELECT level, start_idx, end_idx FROM arc_summaries WHERE work_id = ?`).all(workId) as {
      level: MemoryLevel;
      start_idx: number;
      end_idx: number;
    }[]).map((r) => segKey(r.level, r.start_idx, r.end_idx))
  );
  const rows = confirmedSummaries(workId);
  if (!rows.length) return [];
  const set = new Set(rows.map((r) => r.idx));
  const maxIdx = rows[rows.length - 1].idx;
  const out: PendingSegment[] = [];

  for (let start = 1; start + ARC_SPAN - 1 <= maxIdx; start += ARC_SPAN) {
    const end = start + ARC_SPAN - 1;
    let count = 0;
    for (let i = start; i <= end; i++) if (set.has(i)) count++;
    if (count < ARC_SPAN) continue;
    if (done.has(segKey('arc', start, end))) continue;
    out.push({ level: 'arc', startIdx: start, endIdx: end, volumeId: null, title: `第 ${start}—${end} 章`, sourceCount: count });
  }

  const volumes = db.prepare(`SELECT id, idx, title FROM volumes WHERE work_id = ? ORDER BY idx`).all(workId) as {
    id: number;
    idx: number;
    title: string;
  }[];
  for (const v of volumes) {
    const chs = db.prepare(`SELECT idx FROM chapters WHERE work_id = ? AND volume_id = ? ORDER BY idx`).all(workId, v.id) as {
      idx: number;
    }[];
    if (!chs.length) continue;
    const start = chs[0].idx;
    const end = chs[chs.length - 1].idx;
    if (end > maxIdx) continue;
    const written = chs.filter((c) => set.has(c.idx)).length;
    if (written < chs.length) continue;
    if (done.has(segKey('volume', start, end))) continue;
    out.push({
      level: 'volume',
      startIdx: start,
      endIdx: end,
      volumeId: v.id,
      title: `第 ${v.idx} 卷《${v.title}》`,
      sourceCount: written,
    });
  }
  return out;
}

// ─────────────────────────── 压缩（AI） ───────────────────────────

function segmentSource(workId: number, seg: PendingSegment | ArcSummary): string {
  const db = getDb();
  const { start, end } = segRange(seg);
  if (seg.level === 'volume') {
    // 卷摘要优先吃该卷的 arc 摘要（已经压过一轮），没有再退回逐章摘要
    const arcs = db
      .prepare(
        `SELECT * FROM arc_summaries WHERE work_id = ? AND level = 'arc' AND start_idx >= ? AND end_idx <= ? ORDER BY start_idx`
      )
      .all(workId, start, end) as ArcSummary[];
    if (arcs.length) {
      return arcs
        .map((a) => `【${a.title}】${a.content}`)
        .join('\n\n')
        .slice(0, 9000);
    }
  }
  const rows = confirmedSummaries(workId).filter((r) => r.idx >= start && r.idx <= end);
  return rows
    .map((r) => {
      const changes = parseJSON<{ name: string; state: string }[]>(r.character_changes, []);
      const reveals = parseJSON<string[]>(r.reveals, []);
      const fin = parseJSON<string[]>(r.foreshadowing_in, []);
      const fout = parseJSON<string[]>(r.foreshadowing_out, []);
      const parts = [`第 ${r.idx} 章《${r.title}》：${r.core_event}`];
      if (changes.length) parts.push(`人物变化：${changes.map((c) => `${c.name}—${c.state}`).join('；')}`);
      if (reveals.length) parts.push(`揭示：${reveals.join('；')}`);
      if (fin.length) parts.push(`新埋伏笔：${fin.join('；')}`);
      if (fout.length) parts.push(`回收伏笔：${fout.join('；')}`);
      return parts.join('\n  ');
    })
    .join('\n')
    .slice(0, 9000);
}

export function segmentPrompt(work: Work, seg: PendingSegment | ArcSummary, source: string, mainlineText: string): string {
  const isVolume = seg.level === 'volume';
  const span = seg.level === 'arc' ? `${ARC_SPAN} 章` : '一整卷';
  return `你是长篇小说的连续性编辑，负责把已经写完的正文压缩成${isVolume ? '卷级' : '段落级'}记忆。
这份记忆会在写作后续章节时喂给 AI，用来保证全书不矛盾、不忘事、不丢人。

【作品】《${work.title}》｜题材：${work.genre}｜文风：${work.tone}
【全书主线】
${mainlineText || '（尚未设定主线）'}
【待压缩范围】${seg.title}（共 ${span}）
【源材料 · 章节摘要】
${source}

【输出要求】严格输出 JSON，不要代码块、不要解释：
{
  "title": "这一段的一句话标题，含章号区间",
  "content": "300—${isVolume ? '500' : '400'} 字的连续性叙事，说清：这一段发生了什么、主角处境与代价怎么变、人物关系怎么变、留下了什么没解决。写成连贯段落，不要分条。",
  "key_events": ["关键事件 1", "关键事件 2", "...最多 5 条，每条 20 字内"],
  "character_changes": [{"name":"人物名","state":"这一段结束后的状态"}],
  "reveals": ["本段被确认为事实的揭示，后续章节不得推翻"],
  "open_threads": ["本段结束时仍未解决、后续必须交代的线索"]
}

【硬约束】
1. 只压缩源材料里真实发生过的事，不得脑补、不得提前写后面章节的内容；
2. character_changes 只写状态真正变了的人物，写变化后的结果，不写「变得更…」这种空话；
3. open_threads 是后面必须还的债，宁少勿假，没有就给空数组；
4. reveals 只写已被正文坐实的事实，传闻与猜测不写。`;
}

function mainlineText(workId: number): string {
  const m = getDb().prepare(`SELECT * FROM mainlines WHERE work_id = ?`).get(workId) as any;
  if (!m) return '';
  return [
    `主角动机：${m.motivation || '—'}`,
    `核心障碍：${m.obstacle || '—'}`,
    `最终目标：${m.goal || '—'}`,
    `必须付出的代价：${m.cost || '—'}`,
    `成长弧线：${m.growth || '—'}`,
    `第一幕：${m.act1 || '—'}`,
    `第二幕：${m.act2 || '—'}`,
    `第三幕：${m.act3 || '—'}`,
  ].join('\n');
}

interface SegmentPayload {
  title: string;
  content: string;
  key_events: string[];
  character_changes: { name: string; state: string }[];
  reveals: string[];
  open_threads: string[];
}

function upsertArc(workId: number, level: MemoryLevel, start: number, end: number, volumeId: number | null, data: SegmentPayload, sourceCount: number) {
  const db = getDb();
  const existing = db
    .prepare(`SELECT id FROM arc_summaries WHERE work_id = ? AND level = ? AND start_idx = ? AND end_idx = ?`)
    .get(workId, level, start, end) as { id: number } | undefined;
  const values = [
    data.title || `第 ${start}—${end} 章`,
    data.content || '',
    JSON.stringify(data.key_events || []),
    JSON.stringify(data.character_changes || []),
    JSON.stringify(data.reveals || []),
    JSON.stringify(data.open_threads || []),
    sourceCount,
  ];
  if (existing) {
    db.prepare(
      `UPDATE arc_summaries SET title = ?, content = ?, key_events = ?, character_changes = ?, reveals = ?, open_threads = ?, source_count = ?, confirmed = 1, updated_at = datetime('now','localtime') WHERE id = ?`
    ).run(...values, existing.id);
    return existing.id;
  }
  return Number(
    db
      .prepare(
        `INSERT INTO arc_summaries (work_id, level, start_idx, end_idx, volume_id, title, content, key_events, character_changes, reveals, open_threads, source_count, confirmed)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
      )
      .run(workId, level, start, end, volumeId, ...values).lastInsertRowid
  );
}

/** 压一段（arc / volume）。返回落库的记录。 */
export async function buildSegment(user: User, workId: number, seg: PendingSegment | ArcSummary, modelId?: number | null) {
  const db = getDb();
  const work = db.prepare(`SELECT * FROM works WHERE id = ?`).get(workId) as Work;
  if (!work) throw new Error('作品不存在');
  const { start, end, volumeId, sourceCount } = segRange(seg);
  const normalized: PendingSegment = {
    level: seg.level,
    startIdx: start,
    endIdx: end,
    volumeId,
    title: seg.title,
    sourceCount,
  };
  const source = segmentSource(workId, normalized);
  if (!source.trim()) throw new Error('这一段还没有可用的章节摘要');
  const prompt = segmentPrompt(work, normalized, source, mainlineText(workId));
  const result = await generate({
    taskKey: seg.level === 'volume' ? 'volume_archive' : 'arc_summary',
    prompt,
    user,
    module: '长线记忆',
    workId,
    modelId,
    expectedOutputTokens: seg.level === 'volume' ? 600 : 450,
    maxTokens: seg.level === 'volume' ? 1400 : 1000,
    useCache: false,
  });
  const parsed = extractJSON<SegmentPayload>(result.content, {
    title: seg.title || `第 ${start}—${end} 章`,
    content: '',
    key_events: [],
    character_changes: [],
    reveals: [],
    open_threads: [],
  });
  const id = upsertArc(workId, seg.level, start, end, volumeId, parsed, sourceCount);
  syncCanonFacts(workId);
  return { id, parsed, cost: result.cost, model: result.modelLabel, title: parsed.title };
}

/** 刷新全书总纲：吃所有卷/段记忆 + 主线 + 未收伏笔，产出一份恒定的「全书现在到哪了」 */
export async function refreshBookCanon(user: User, workId: number, modelId?: number | null) {
  const db = getDb();
  const work = db.prepare(`SELECT * FROM works WHERE id = ?`).get(workId) as Work;
  if (!work) throw new Error('作品不存在');
  const volumes = listArcSummaries(workId, 'volume');
  const arcs = listArcSummaries(workId, 'arc');
  const src =
    (volumes.length ? volumes : arcs)
      .map((a) => `【${a.title}】${a.content}`)
      .join('\n\n')
      .slice(0, 12000) || '（还没有可压缩的段落记忆，请先写几章并确认摘要）';
  if (src.startsWith('（还没有')) throw new Error(src);
  const plan = resolveBookPlan(work.total_words || 300000, work.chapter_words || 3000);
  const pending = db
    .prepare(`SELECT title, planted_chapter, due_chapter FROM foreshadowings WHERE work_id = ? AND status = 'pending' ORDER BY due_chapter LIMIT 30`)
    .all(workId) as { title: string; planted_chapter: number; due_chapter: number }[];
  const facts = listCanonFacts(workId, 20);

  const prompt = `你是长篇小说的总纲编辑。下面的材料是这部作品已经写完的部分的压缩记忆。
请写出一份「全书总纲」，它会在每一次写新章节时喂给 AI，用来保证百万字长篇不跑偏、不矛盾、不忘事。

【作品】《${work.title}》｜题材：${work.genre}｜文风：${work.tone}｜视角：${work.pov}
【篇幅】全书目标 ${wordLabel(plan.totalWords)}字，预计 ${plan.totalChapters} 章 / ${plan.volumes} 卷
【全书主线】
${mainlineText(workId) || '（尚未设定主线）'}
【已确认的事实台账】
${facts.length ? facts.map((f) => `· 第 ${f.source_chapter} 章｜${f.fact}`).join('\n') : '（暂无）'}
【尚未回收的伏笔】
${pending.length ? pending.map((p) => `· ${p.title}（第 ${p.planted_chapter} 章埋，计划第 ${p.due_chapter} 章回收）`).join('\n') : '（暂无）'}
【已写完部分的压缩记忆】
${src}

【输出要求】严格输出 JSON，不要代码块、不要解释：
{
  "title": "全书总纲（截至第 X 章）",
  "content": "500—800 字的连贯总纲，必须说清四件事：①主线推进到哪一步、离最终目标还有多远；②主角当前的处境、能力与已经付出的代价；③主要人物关系的最新格局（谁和谁结盟/决裂/生死不明）；④当前最紧迫的未解决问题。写成连贯段落，不要分条。",
  "key_events": ["全书到目前为止最关键的 5 个转折点，每条 20 字内"],
  "character_changes": [{"name":"主要人物名","state":"全书当前状态"}],
  "reveals": ["全书已坐实、后续绝对不得推翻的事实"],
  "open_threads": ["后续必须交代的长线线索"]
}

【硬约束】
1. 只总结已经写完的内容，不得预告或脑补后续剧情；
2. 主角状态必须写具体（处境 + 能力层面 + 已付代价），不许写「变得更强大」这类空话；
3. open_threads 只保留真正需要后面还的债，最多 8 条。`;

  const result = await generate({
    taskKey: 'canon_update',
    prompt,
    user,
    module: '长线记忆',
    workId,
    modelId,
    expectedOutputTokens: 900,
    maxTokens: 1800,
    useCache: false,
  });
  const parsed = extractJSON<SegmentPayload>(result.content, {
    title: '全书总纲',
    content: '',
    key_events: [],
    character_changes: [],
    reveals: [],
    open_threads: [],
  });
  const rows = db
    .prepare(`SELECT MAX(c.idx) AS m FROM summaries s JOIN chapters c ON c.id = s.chapter_id WHERE s.work_id = ? AND s.confirmed = 1`)
    .get(workId) as { m: number | null };
  const end = rows.m ?? 0;
  const id = upsertArc(workId, 'book', 1, end, null, parsed, volumes.length || arcs.length);
  syncCanonFacts(workId);
  return { id, parsed, cost: result.cost, model: result.modelLabel };
}

// ─────────────────────── 自动记忆花费护栏 ───────────────────────

export type MemoryGateReason = 'disabled' | 'single' | 'daily';

export interface MemoryBudget {
  enabled: boolean;
  /** 单次自动任务上限（点）；0 = 不限制 */
  singleLimit: number;
  /** 每日长线记忆上限（点）；0 = 不限制 */
  dailyLimit: number;
  /** 今日（本地自然日）长线记忆已消耗点数 */
  dailySpent: number;
}

export interface MemoryGateRow {
  id: number;
  work_id: number;
  user_id: number;
  level: MemoryLevel;
  start_idx: number;
  end_idx: number;
  volume_id: number | null;
  title: string;
  reason: string;
  detail: string;
  status: string;
  created_at: string;
}

const DEFAULT_SINGLE_LIMIT = 20;
const DEFAULT_DAILY_LIMIT = 100;
/** 待确认项超过这个天数仍未处理则自动过期，避免长期堆积成无法辨认的旧任务 */
export const GATE_PENDING_TTL_DAYS = 30;

/** 读取用户当前的自动记忆预算与今日已消耗（只统计长线记忆模块的真实流水） */
export function memoryBudget(userId: number): MemoryBudget {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT auto_memory_enabled, auto_memory_single_limit, auto_memory_daily_limit FROM users WHERE id = ?`
    )
    .get(userId) as
    | { auto_memory_enabled?: number; auto_memory_single_limit?: number; auto_memory_daily_limit?: number }
    | undefined;
  const spent = db
    .prepare(
      `SELECT COALESCE(SUM(points), 0) AS n FROM usage_logs
       WHERE user_id = ? AND status = 'success' AND module = '长线记忆'
         AND created_at >= datetime('now','localtime','start of day')`
    )
    .get(userId) as { n: number };
  return {
    enabled: row?.auto_memory_enabled !== 0,
    singleLimit: Number(row?.auto_memory_single_limit ?? DEFAULT_SINGLE_LIMIT),
    dailyLimit: Number(row?.auto_memory_daily_limit ?? DEFAULT_DAILY_LIMIT),
    dailySpent: Math.round((spent?.n ?? 0) * 10) / 10,
  };
}

export function listMemoryGatePending(workId: number): MemoryGateRow[] {
  const db = getDb();
  // 读取前先过期：30 天前的待确认项对应的摘要上下文多半已经变化，不该再让用户面对
  db.prepare(
    `UPDATE memory_gate_pending SET status = 'expired'
     WHERE work_id = ? AND status = 'pending' AND created_at < datetime('now','localtime', ?)`
  ).run(workId, `-${GATE_PENDING_TTL_DAYS} days`);
  return db
    .prepare(`SELECT * FROM memory_gate_pending WHERE work_id = ? AND status = 'pending' ORDER BY id`)
    .all(workId) as MemoryGateRow[];
}

/** 用户手动忽略某条待确认项：只改状态，不触发任何扣费 */
export function dismissMemoryGatePending(workId: number, id: number): boolean {
  const r = getDb()
    .prepare(`UPDATE memory_gate_pending SET status = 'dismissed' WHERE id = ? AND work_id = ? AND status = 'pending'`)
    .run(id, workId);
  return r.changes > 0;
}

export function markMemoryGateExecuted(ids: number[]) {
  if (!ids.length) return;
  const stmt = getDb().prepare(
    `UPDATE memory_gate_pending SET status = 'executed', executed_at = datetime('now','localtime') WHERE id = ? AND status = 'pending'`
  );
  for (const id of ids) stmt.run(id);
}

function queueMemoryGate(
  workId: number,
  userId: number,
  segs: PendingSegment[],
  reason: MemoryGateReason,
  detail: string
): number {
  const stmt = getDb().prepare(
    `INSERT OR IGNORE INTO memory_gate_pending
     (work_id, user_id, level, start_idx, end_idx, volume_id, title, reason, detail)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  let n = 0;
  for (const s of segs) {
    const r = stmt.run(workId, userId, s.level, s.startIdx, s.endIdx, s.volumeId, s.title, reason, detail);
    if (r.changes) n++;
  }
  return n;
}

function gateDetail(reason: MemoryGateReason, budget: MemoryBudget, spent = 0): string {
  if (reason === 'disabled') return '自动记忆开关已关闭';
  if (reason === 'single') return `本次自动记忆已用 ${Math.round(spent * 10) / 10} 点，达到单次上限 ${budget.singleLimit} 点`;
  return `今日长线记忆已用 ${budget.dailySpent} 点，达到每日上限 ${budget.dailyLimit} 点`;
}

function overBudget(budget: MemoryBudget, spent: number): MemoryGateReason | null {
  if (budget.singleLimit > 0 && spent >= budget.singleLimit) return 'single';
  if (budget.dailyLimit > 0 && budget.dailySpent + spent >= budget.dailyLimit) return 'daily';
  return null;
}

/** 全书总纲的待确认占位段：确认后直接调用 refreshBookCanon，不需要 start/end */
function bookSegment(): PendingSegment {
  return { level: 'book', startIdx: 0, endIdx: 0, volumeId: null, title: '全书总纲', sourceCount: 0 };
}

// ─────────────────────────── 自动流水线 ───────────────────────────

export interface AutoMemoryResult {
  built: number;
  volumeBuilt: number;
  bookRefreshed: boolean;
  cost: number;
  remaining: number;
  failures: string[];
  /** 触顶原因；null 表示本次正常跑完 */
  halted: MemoryGateReason | null;
  /** 本次转为待确认的段数 */
  queued: number;
}

/**
 * 摘要确认后的自动压缩：先补段落（每 10 章），整卷齐了再补卷级，建出卷级后刷新全书总纲。
 * 单次与每日两层预算，任一触顶立刻停止自动扣费，剩余段写入待确认队列；
 * 用户在长线页手动确认后再执行，避免后台任务把积分烧光。
 */
export async function autoBuildPendingMemory(
  user: User,
  workId: number,
  modelId?: number | null,
  opts: { maxArcs?: number; maxVolumes?: number } = {}
): Promise<AutoMemoryResult> {
  const maxArcs = Math.max(0, opts.maxArcs ?? 2);
  const maxVolumes = Math.max(0, opts.maxVolumes ?? 1);
  const pending = pendingSegments(workId);
  const todo = [
    ...pending.filter((p) => p.level === 'arc').slice(0, maxArcs),
    ...pending.filter((p) => p.level === 'volume').slice(0, maxVolumes),
  ];
  const budget = memoryBudget(user.id);
  // 管理员不扣费，也就不需要护栏
  const unlimited = user.role === 'admin';
  let built = 0;
  let volumeBuilt = 0;
  let cost = 0;
  let bookRefreshed = false;
  let queued = 0;
  const failures: string[] = [];

  const initialReason: MemoryGateReason | null = unlimited
    ? null
    : !budget.enabled
      ? 'disabled'
      : budget.dailyLimit > 0 && budget.dailySpent >= budget.dailyLimit
        ? 'daily'
        : null;

  if (initialReason) {
    queued = queueMemoryGate(workId, user.id, todo, initialReason, gateDetail(initialReason, budget));
    return {
      built,
      volumeBuilt,
      bookRefreshed,
      cost,
      remaining: pending.length,
      failures,
      halted: initialReason,
      queued,
    };
  }

  let spent = 0;
  let halted: MemoryGateReason | null = null;
  let idx = 0;
  for (; idx < todo.length; idx++) {
    if (!unlimited) {
      const reason = overBudget(budget, spent);
      if (reason) {
        halted = reason;
        break;
      }
    }
    const seg = todo[idx];
    try {
      const r = await buildSegment(user, workId, seg, modelId);
      built++;
      if (seg.level === 'volume') volumeBuilt++;
      spent += r.cost || 0;
      cost += r.cost || 0;
    } catch (e) {
      failures.push(`${seg.title}：${e instanceof Error ? e.message : '构建失败'}`);
    }
  }
  if (halted) {
    queued = queueMemoryGate(workId, user.id, todo.slice(idx), halted, gateDetail(halted, budget, spent));
  }

  if (volumeBuilt) {
    const reason = unlimited ? null : overBudget(budget, spent);
    if (reason) {
      // 卷级已建好，但刷新总纲会继续扣费：同样转为待确认
      queued += queueMemoryGate(workId, user.id, [bookSegment()], reason, gateDetail(reason, budget, spent));
      halted = halted ?? reason;
    } else {
      try {
        const r = await refreshBookCanon(user, workId, modelId);
        bookRefreshed = true;
        spent += r.cost || 0;
        cost += r.cost || 0;
      } catch (e) {
        failures.push(`全书总纲：${e instanceof Error ? e.message : '刷新失败'}`);
      }
    }
  }
  return {
    built,
    volumeBuilt,
    bookRefreshed,
    cost: Math.round(cost * 10) / 10,
    remaining: Math.max(0, pendingSegments(workId).length),
    failures,
    halted,
    queued,
  };
}

// ─────────────────────────── 事实台账（0 成本） ───────────────────────────

/**
 * 把已确认摘要里的「揭示」沉淀成事实台账。
 * 后续章节直接读台账而不是重读几百章摘要，既省 token 又防 AI 改写已发生的事实。
 */
export function syncCanonFacts(workId: number): number {
  const db = getDb();
  const rows = confirmedSummaries(workId);
  const insert = db.prepare(`INSERT OR IGNORE INTO canon_facts (work_id, kind, fact, source_chapter) VALUES (?, 'reveal', ?, ?)`);
  let n = 0;
  for (const r of rows) {
    const reveals = parseJSON<string[]>(r.reveals, []);
    for (const raw of reveals) {
      const fact = String(raw || '').trim();
      if (fact.length < 4) continue;
      const res = insert.run(workId, fact.slice(0, 200), r.idx);
      if (res.changes) n++;
    }
  }
  return n;
}

// ─────────────────────────── 分层装配 ───────────────────────────

interface RecapSection {
  key: string;
  label: string;
  budget: number;
  /** 上层没用满时可以把额度让下来，但每层最多吃这么多，避免降级状态下逐章层一家独大 */
  max: number;
}

/**
 * 各层字数预算：总和恒定约 3900 字，与总章数无关。
 * 上层用不满时额度顺延给下层——作品还没建起分层记忆时，
 * 逐章层能吃到大部分预算，不至于只剩几百字。
 */
const RECAP_SECTIONS: RecapSection[] = [
  { key: 'canon', label: '全书事实台账（已坐实，不得推翻）', budget: 700, max: 700 },
  { key: 'book', label: '全书总纲', budget: 600, max: 600 },
  { key: 'volume', label: '卷级回放', budget: 1000, max: 1400 },
  { key: 'arc', label: '段落回放（每 10 章一段）', budget: 800, max: 1600 },
  { key: 'chapter', label: '中期逐章回放', budget: 800, max: 2600 },
];

/**
 * 从最新往回分配预算：超预算时丢的是最旧的内容。
 * 原实现用 slice(0, budget) 从头截断，把最新的记忆砍掉了，方向正好相反。
 */
function fitLines(lines: string[], budget: number): string[] {
  const out: string[] = [];
  let used = 0;
  for (let i = lines.length - 1; i >= 0; i--) {
    const len = lines[i].length + 1;
    if (used + len > budget) break;
    out.unshift(lines[i]);
    used += len;
  }
  return out;
}

export interface LayeredRecap {
  text: string;
  parts: { key: string; label: string; chars: number; lines: number }[];
  fromIdx: number;
  toIdx: number;
  counts: { arc: number; volume: number; book: number; canon: number };
}

/**
 * 分层前情回放。近端 6 章由 formatRecap 单独给全文，这里从倒数第 7 章往回补，
 * 保证「近章全量 + 中期逐章 + 段落 + 卷 + 全书 + 事实」六层无缝覆盖。
 */
export function formatLayeredRecap(workId: number, currentIdx: number): LayeredRecap {
  const db = getDb();
  const parts: LayeredRecap['parts'] = [];
  const chunks: string[] = [];
  let fromIdx = Number.MAX_SAFE_INTEGER;
  let toIdx = 0;
  const touch = (a: number, b: number) => {
    if (a) fromIdx = Math.min(fromIdx, a);
    if (b) toIdx = Math.max(toIdx, b);
  };

  const canon = listCanonFacts(workId, 40);
  const arcRows = listArcSummaries(workId, 'arc');
  const volRows = listArcSummaries(workId, 'volume');
  const book = getBookSummary(workId);
  const rows = confirmedSummaries(workId).filter((r) => r.idx < currentIdx);

  let carry = 0;
  for (const sec of RECAP_SECTIONS) {
    let lines: string[] = [];
    if (sec.key === 'canon') {
      lines = canon.map((f) => `· 第 ${f.source_chapter} 章已坐实：${f.fact}`);
    } else if (sec.key === 'book') {
      if (book?.content) lines = [`· 全书总纲（截至第 ${book.end_idx} 章）：${book.content}`];
    } else if (sec.key === 'volume') {
      lines = volRows
        .filter((v) => v.start_idx < currentIdx)
        .map((v) => `· ${v.title}（第 ${v.start_idx}—${v.end_idx} 章）：${v.content}`);
    } else if (sec.key === 'arc') {
      lines = arcRows
        .filter((a) => a.start_idx < currentIdx)
        .map((a) => `· ${a.title}：${a.content}`);
    } else if (sec.key === 'chapter') {
      // 最近 6 章由近端摘要覆盖，这里补倒数第 7 章往回的窗口
      const mid = rows.filter((r) => r.idx <= currentIdx - 7).slice(-30);
      lines = mid.map((r) => `· 第 ${r.idx} 章《${r.title}》：${(r.core_event || '').replace(/\s+/g, ' ')}`);
    }
    if (!lines.length) {
      // 该层没有材料（例如还没建起段落记忆），预算顺延给更细的层
      carry += sec.budget;
      continue;
    }
    const budget = Math.min(sec.max, sec.budget + carry);
    const fitted = fitLines(lines, budget);
    const used = fitted.reduce((s, l) => s + l.length + 1, 0);
    carry = Math.max(0, budget - used);
    if (!fitted.length) continue;
    const text = fitted.join('\n');
    parts.push({ key: sec.key, label: sec.label, chars: text.length, lines: fitted.length });
    chunks.push(`【${sec.label}】\n${text}`);
    // 记录覆盖区间
    if (sec.key === 'volume' && volRows.length) {
      const inRange = volRows.filter((v) => v.start_idx < currentIdx);
      if (inRange.length)
        touch(Math.min(...inRange.map((v) => v.start_idx)), Math.min(currentIdx - 1, Math.max(...inRange.map((v) => v.end_idx))));
    } else if (sec.key === 'arc' && arcRows.length) {
      const inRange = arcRows.filter((a) => a.start_idx < currentIdx);
      if (inRange.length)
        touch(Math.min(...inRange.map((a) => a.start_idx)), Math.min(currentIdx - 1, Math.max(...inRange.map((a) => a.end_idx))));
    } else if (sec.key === 'chapter') {
      const nums = [...text.matchAll(/第 (\d+) 章/g)].map((m) => Number(m[1]));
      if (nums.length) touch(Math.min(...nums), Math.max(...nums));
    } else if (sec.key === 'canon') {
      const nums = [...text.matchAll(/第 (\d+) 章/g)].map((m) => Number(m[1]));
      if (nums.length) touch(Math.min(...nums), Math.max(...nums));
    }
  }

  // 总纲的 end_idx 是「截至那一章」，写第 30 章时不能算作已覆盖到第 300 章
  if (book) touch(book.start_idx, Math.min(book.end_idx, currentIdx - 1));
  if (!chunks.length) {
    return { text: '（尚无已确认的前情，这是开篇章节）', parts: [], fromIdx: 0, toIdx: 0, counts: { arc: arcRows.length, volume: volRows.length, book: book ? 1 : 0, canon: canon.length } };
  }
  return {
    text: chunks.join('\n\n'),
    parts,
    fromIdx: fromIdx === Number.MAX_SAFE_INTEGER ? 0 : fromIdx,
    toIdx,
    counts: { arc: arcRows.length, volume: volRows.length, book: book ? 1 : 0, canon: canon.length },
  };
}

/** 人物弧线：把该人物在各章的状态变化串起来，用于判断人物是否立体、是否长期失联 */
export function characterArc(workId: number, characterId: number, limit = 12) {
  const db = getDb();
  const c = db.prepare(`SELECT * FROM characters WHERE id = ? AND work_id = ?`).get(characterId, workId) as
    | { id: number; name: string; tier: string; current_state: string }
    | undefined;
  if (!c) return null;
  const rows = db
    .prepare(
      `SELECT cs.state, c.idx AS chapter_idx FROM character_states cs
       JOIN chapters c ON c.id = cs.chapter_id
       WHERE cs.character_id = ? ORDER BY c.idx DESC LIMIT ?`
    )
    .all(characterId, limit) as { state: string; chapter_idx: number }[];
  const mentions = confirmedSummaries(workId)
    .filter((r) => {
      const changes = parseJSON<{ name: string; state: string }[]>(r.character_changes, []);
      return changes.some((x) => x.name === c.name);
    })
    .map((r) => r.idx);
  const lastIdx = Math.max(rows[0]?.chapter_idx ?? 0, ...mentions, 0);
  return {
    id: c.id,
    name: c.name,
    tier: c.tier,
    currentState: c.current_state || '',
    steps: rows.map((r) => ({ chapterIdx: r.chapter_idx, state: r.state })),
    mentionChapters: mentions.slice(-20),
    lastIdx,
  };
}

// ─────────────────────────── 长线体检（0 成本） ───────────────────────────

export interface HealthIssue {
  key: string;
  level: 'error' | 'warn' | 'info';
  title: string;
  detail: string;
  count: number;
  chapters?: number[];
}

export interface HealthReport {
  score: number;
  issues: HealthIssue[];
  coverage: {
    totalChapters: number;
    writtenChapters: number;
    summarized: number;
    arcSegments: number;
    volumeSegments: number;
    bookLevel: number;
    canonFacts: number;
    recallChars: number;
  };
  progress: {
    targetChapters: number;
    targetWords: number;
    writtenWords: number;
    percent: number;
    volumes: number;
  };
  overdue: { id: number; title: string; planted: number; due: number; behind: number }[];
  coldCharacters: { id: number; name: string; tier: string; lastIdx: number; behind: number }[];
  layers: { key: string; label: string; count: number }[];
}

/**
 * 规则型长线体检：不花积分，纯靠库内数据判断长篇最容易出的几类断裂。
 * AI 一致性检查留给「质量防线」，这里只负责结构性缺口。
 */
export function longformHealth(workId: number): HealthReport {
  const db = getDb();
  const work = db.prepare(`SELECT * FROM works WHERE id = ?`).get(workId) as Work;
  const plan = resolveBookPlan(work.total_words || 300000, work.chapter_words || 3000);
  const chapters = db
    .prepare(`SELECT id, idx, title, status, word_count FROM chapters WHERE work_id = ? ORDER BY idx`)
    .all(workId) as { id: number; idx: number; title: string; status: string; word_count: number }[];
  const written = chapters.filter((c) => (c.word_count || 0) > 0);
  const finalChapters = chapters.filter((c) => c.status === 'final');
  const summaries = db.prepare(`SELECT chapter_id, confirmed FROM summaries WHERE work_id = ?`).all(workId) as {
    chapter_id: number;
    confirmed: number;
  }[];
  const confirmedIds = new Set(summaries.filter((s) => s.confirmed === 1).map((s) => s.chapter_id));
  const unconfirmed = summaries.filter((s) => s.confirmed !== 1).length;
  const missingSummary = written.filter((c) => !confirmedIds.has(c.id)).map((c) => c.idx);

  const maxWrittenIdx = written.length ? written[written.length - 1].idx : 0;
  const fs = db
    .prepare(`SELECT id, title, planted_chapter, due_chapter FROM foreshadowings WHERE work_id = ? AND status = 'pending'`)
    .all(workId) as { id: number; title: string; planted_chapter: number; due_chapter: number }[];
  const overdue = fs
    .filter((f) => maxWrittenIdx - f.due_chapter > 6)
    .map((f) => ({ id: f.id, title: f.title, planted: f.planted_chapter, due: f.due_chapter, behind: maxWrittenIdx - f.due_chapter }))
    .sort((a, b) => b.behind - a.behind);

  const pending = pendingSegments(workId);
  const canonFacts = (db.prepare(`SELECT COUNT(*) c FROM canon_facts WHERE work_id = ?`).get(workId) as { c: number }).c;
  const mainline = db.prepare(`SELECT id FROM mainlines WHERE work_id = ?`).get(workId) as { id: number } | undefined;
  const timelineCount = (db.prepare(`SELECT COUNT(*) c FROM timeline WHERE work_id = ?`).get(workId) as { c: number }).c;

  const characters = db
    .prepare(`SELECT id, name, tier FROM characters WHERE work_id = ? AND tier IN ('lead','support')`)
    .all(workId) as { id: number; name: string; tier: string }[];
  const coldCharacters = characters
    .map((c) => {
      const arc = characterArc(workId, c.id, 1);
      const lastIdx = arc?.lastIdx ?? 0;
      return { id: c.id, name: c.name, tier: c.tier, lastIdx, behind: lastIdx ? maxWrittenIdx - lastIdx : maxWrittenIdx };
    })
    .filter((c) => c.behind >= 20)
    .sort((a, b) => b.behind - a.behind);

  const issues: HealthIssue[] = [];
  if (!mainline) {
    issues.push({ key: 'no_mainline', level: 'error', title: '未设定全书主线', detail: '没有三幕主线，写到中后段几乎必然跑偏。先在「大纲规划」生成主线。', count: 1 });
  }
  if (missingSummary.length) {
    issues.push({
      key: 'missing_summary',
      level: 'error',
      title: `${missingSummary.length} 章有正文但缺已确认摘要`,
      detail: '摘要是长线记忆的唯一来源。缺摘要的章节等于对后续写作不存在，会直接造成剧情断裂。',
      count: missingSummary.length,
      chapters: missingSummary.slice(0, 40),
    });
  }
  if (overdue.length) {
    const severe = overdue.filter((o) => o.behind >= 30).length;
    issues.push({
      key: 'overdue_fs',
      level: severe ? 'error' : 'warn',
      title: `${overdue.length} 条伏笔逾期未回收`,
      detail: `其中 ${severe} 条已逾期 30 章以上。长篇里悬太久的伏笔会让读者觉得作者忘了，要么尽快回收，要么明确改期。`,
      count: overdue.length,
    });
  }
  if (pending.length) {
    issues.push({
      key: 'pending_compress',
      level: 'warn',
      title: `${pending.length} 段记忆未压缩`,
      detail: '材料已齐但还没生成段落/卷级记忆，长线回放会出现空档。点「构建记忆」补齐。',
      count: pending.length,
    });
  }
  if (unconfirmed) {
    issues.push({ key: 'unconfirmed', level: 'warn', title: `${unconfirmed} 条摘要未确认`, detail: '未确认的摘要不进入长线记忆，等于白生成。', count: unconfirmed });
  }
  if (!canonFacts && written.length >= 3) {
    issues.push({ key: 'no_canon', level: 'info', title: '事实台账为空', detail: '章节摘要里还没有「揭示」内容。确认摘要时补上揭示，后续章节才不会改写已发生的事实。', count: 1 });
  }
  if (coldCharacters.length) {
    issues.push({
      key: 'cold_character',
      level: 'info',
      title: `${coldCharacters.length} 个主要角色长期未出场`,
      detail: '主角与重要配角超过 20 章没有状态更新，人物会「掉线」，读者记不住。安排一次出场或侧面交代。',
      count: coldCharacters.length,
    });
  }
  if (timelineCount < confirmedIds.size) {
    issues.push({
      key: 'timeline_gap',
      level: 'info',
      title: `${confirmedIds.size - timelineCount} 章缺时间线记录`,
      detail: '时间线缺口会让长篇的时序出现矛盾，确认摘要时带上时间跨度即可补齐。',
      count: confirmedIds.size - timelineCount,
    });
  }
  const drift = plan.totalChapters ? Math.abs(chapters.length - plan.totalChapters) / plan.totalChapters : 0;
  if (drift > 0.2 && chapters.length > 5) {
    issues.push({
      key: 'plan_drift',
      level: 'info',
      title: '章节规模与计划偏差较大',
      detail: `计划 ${plan.totalChapters} 章，实际 ${chapters.length} 章。可调整目标字数或每章字数，让进度统计回到可信区间。`,
      count: 1,
    });
  }

  let score = 100;
  for (const i of issues) score -= i.level === 'error' ? 18 : i.level === 'warn' ? 8 : 3;

  const recap = maxWrittenIdx ? formatLayeredRecap(workId, maxWrittenIdx + 1) : null;
  const writtenWords = chapters.reduce((s, c) => s + (c.word_count || 0), 0);
  const arcCount = (db.prepare(`SELECT COUNT(*) c FROM arc_summaries WHERE work_id = ? AND level = 'arc'`).get(workId) as { c: number }).c;
  const volCount = (db.prepare(`SELECT COUNT(*) c FROM arc_summaries WHERE work_id = ? AND level = 'volume'`).get(workId) as { c: number }).c;
  const bookCount = (db.prepare(`SELECT COUNT(*) c FROM arc_summaries WHERE work_id = ? AND level = 'book'`).get(workId) as { c: number }).c;

  return {
    score: Math.max(0, Math.min(100, score)),
    issues,
    coverage: {
      totalChapters: chapters.length,
      writtenChapters: written.length,
      summarized: confirmedIds.size,
      arcSegments: arcCount,
      volumeSegments: volCount,
      bookLevel: bookCount,
      canonFacts,
      recallChars: recap?.text.length ?? 0,
    },
    progress: {
      targetChapters: plan.totalChapters,
      targetWords: plan.totalWords,
      writtenWords,
      percent: Math.min(100, Math.round((writtenWords / Math.max(1, plan.totalWords)) * 100)),
      volumes: plan.volumes,
    },
    overdue: overdue.slice(0, 30),
    coldCharacters: coldCharacters.slice(0, 20),
    layers: [
      { key: 'chapter', label: '逐章摘要', count: confirmedIds.size },
      { key: 'arc', label: '段落记忆（10 章）', count: arcCount },
      { key: 'volume', label: '卷级记忆', count: volCount },
      { key: 'book', label: '全书总纲', count: bookCount },
      { key: 'canon', label: '事实台账', count: canonFacts },
    ],
  };
}
