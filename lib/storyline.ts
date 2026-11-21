import { getDb } from './db';
import type { Storyline, StorylineNode, StorylineWithNodes } from './types';

/**
 * 故事线台账。
 *
 * 设计取舍（对应方案 6.5）：故事线只表达「事件 / 冲突推进 / 章节映射」，
 * 不画人物关系网——人物关系在 GraphTab，这里刻意不建人物连线。
 *
 * 全部为纯数据库与规则计算：不调用模型、不消耗积分，
 * 因此可以在工作台默认渲染，也可以作为生成前的硬约束来源。
 */

export const STORYLINE_TYPE_LABEL: Record<Storyline['type'], string> = {
  main: '主线',
  sub: '支线',
};

export const STORYLINE_STATUS_LABEL: Record<Storyline['status'], string> = {
  active: '进行中',
  paused: '暂停',
  done: '已完结',
  dropped: '已放弃',
};

export const NODE_KIND_LABEL: Record<StorylineNode['kind'], string> = {
  setup: '开端',
  progress: '推进',
  twist: '转折',
  payoff: '回收',
};

export const NODE_STATUS_LABEL: Record<StorylineNode['status'], string> = {
  planned: '未开始',
  progress: '推进中',
  done: '已完成',
  paused: '暂停',
  dropped: '已废弃',
};

const TYPES: Storyline['type'][] = ['main', 'sub'];
const STORYLINE_STATUSES: Storyline['status'][] = ['active', 'paused', 'done', 'dropped'];
const KINDS: StorylineNode['kind'][] = ['setup', 'progress', 'twist', 'payoff'];
const NODE_STATUSES: StorylineNode['status'][] = ['planned', 'progress', 'done', 'paused', 'dropped'];

export interface StorylineStats {
  main: number;
  sub: number;
  nodes: number;
  done: number;
  open: number;
  /** 没有回收节点的支线数：长篇里最容易烂尾的指标 */
  unreturned: number;
  /** 节点完成率（0—100），按 done/total 计算，草稿状态不算完成 */
  progress: number;
}

export type IssueLevel = 'error' | 'warn' | 'info';

export interface StorylineIssue {
  id: string;
  level: IssueLevel;
  title: string;
  detail: string;
  storylineId?: number;
  nodeId?: number;
  chapter?: number;
}

export interface StorylineDiagnostics {
  score: number;
  issues: StorylineIssue[];
}

function textOf(raw: unknown, fallback = '', max = 200) {
  const s = String(raw ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  return (s || fallback).slice(0, max);
}

function intOf(raw: unknown, fallback: number, min: number, max: number) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function pick<T extends string>(raw: unknown, allowed: T[], fallback: T): T {
  const s = String(raw ?? '') as T;
  return allowed.includes(s) ? s : fallback;
}

/** 读取作品下全部故事线，节点按章节顺序挂载 */
export function listStorylines(workId: number): StorylineWithNodes[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT * FROM storylines WHERE work_id = ?
       ORDER BY CASE type WHEN 'main' THEN 0 ELSE 1 END, sort, id`
    )
    .all(workId) as Storyline[];
  const nodes = db
    .prepare(`SELECT * FROM storyline_nodes WHERE work_id = ? ORDER BY start_chapter, sort, id`)
    .all(workId) as StorylineNode[];
  const byId = new Map<number, StorylineWithNodes>();
  for (const row of rows) byId.set(row.id, { ...row, nodes: [] });
  for (const node of nodes) byId.get(node.storyline_id)?.nodes.push(node);
  return Array.from(byId.values());
}

export function storylineStats(rows: StorylineWithNodes[]): StorylineStats {
  let main = 0;
  let sub = 0;
  let nodes = 0;
  let done = 0;
  let unreturned = 0;

  for (const story of rows) {
    if (story.type === 'main') main += 1;
    else sub += 1;
    nodes += story.nodes.length;
    done += story.nodes.filter((n) => n.status === 'done').length;
    if (story.type === 'sub' && story.status !== 'done' && story.status !== 'dropped') {
      const returned = story.nodes.some((n) => n.kind === 'payoff' && n.status === 'done');
      if (!returned) unreturned += 1;
    }
  }

  return {
    main,
    sub,
    nodes,
    done,
    open: nodes - done,
    unreturned,
    progress: nodes ? Math.round((done / nodes) * 100) : 0,
  };
}

/**
 * 规则体检：只报结构性问题，不改任何数据，也不判断文学质量。
 * 评分口径与长线健康度一致：100 起扣，error -15 / warn -6 / info -2。
 */
export function storylineDiagnostics(
  workId: number,
  rows?: StorylineWithNodes[]
): StorylineDiagnostics {
  const stories = rows ?? listStorylines(workId);
  const db = getDb();
  const chapters = db
    .prepare(
      `SELECT idx, status,
              CASE WHEN TRIM(COALESCE(NULLIF(final, ''), draft, '')) <> '' THEN 1 ELSE 0 END AS has_body
       FROM chapters WHERE work_id = ? ORDER BY idx`
    )
    .all(workId) as { idx: number; status: string; has_body: number }[];

  const issues: StorylineIssue[] = [];
  const totalChapters = chapters.reduce((max, c) => Math.max(max, c.idx), 0);
  const writtenMax = chapters.filter((c) => c.has_body).reduce((max, c) => Math.max(max, c.idx), 0);

  const mainlines = stories.filter((s) => s.type === 'main');
  if (!mainlines.length) {
    issues.push({
      id: 'main-missing',
      level: 'error',
      title: '还没有主线',
      detail: '主线是判断章节是否跑偏的基准。可以手动新建，或点「从大纲生成骨架」按卷自动铺开。',
    });
  } else if (mainlines.length > 1) {
    issues.push({
      id: 'main-multiple',
      level: 'warn',
      title: `存在 ${mainlines.length} 条主线`,
      detail: '方案建议主线只保留一条，把阶段变化放在同一条线的节点里，避免生成时无法判断以哪条为准。',
    });
  }

  for (const story of stories) {
    const sorted = [...story.nodes].sort((a, b) => a.start_chapter - b.start_chapter);

    for (const node of sorted) {
      if (node.end_chapter < node.start_chapter) {
        issues.push({
          id: `node-range-${node.id}`,
          level: 'error',
          title: `节点区间倒置：${node.title}`,
          detail: `起始第 ${node.start_chapter} 章晚于结束第 ${node.end_chapter} 章，生成时无法定位。`,
          storylineId: story.id,
          nodeId: node.id,
          chapter: node.start_chapter,
        });
      }
      if (totalChapters > 0 && node.end_chapter > totalChapters) {
        issues.push({
          id: `node-overrun-${node.id}`,
          level: 'warn',
          title: `节点超出章节范围：${node.title}`,
          detail: `节点写到第 ${node.end_chapter} 章，但当前作品只有 ${totalChapters} 章。先补章节，或把区间收回到现有范围。`,
          storylineId: story.id,
          nodeId: node.id,
          chapter: Math.min(node.end_chapter, totalChapters),
        });
      }
    }

    if (story.type === 'sub' && story.status !== 'done' && story.status !== 'dropped') {
      if (!sorted.length) {
        issues.push({
          id: `sub-empty-${story.id}`,
          level: 'warn',
          title: `支线没有节点：${story.title}`,
          detail: '支线至少要有开始与回收两个节点，否则无法判断它是否已经烂尾。',
          storylineId: story.id,
        });
      } else {
        const returned = sorted.some((n) => n.kind === 'payoff' && n.status === 'done');
        if (!returned) {
          issues.push({
            id: `sub-unreturned-${story.id}`,
            level: 'warn',
            title: `支线未回收：${story.title}`,
            detail: '这条支线还没有已完成的「回收」节点。可以补一个回收节点，或把支线标记为已放弃。',
            storylineId: story.id,
          });
        }
      }
    }

    // 支线长时间没有推进：按已写到的章节往前推 10 章判断
    if (story.type === 'sub' && story.status === 'active' && writtenMax > 0 && sorted.length) {
      const lastEnd = sorted.reduce((max, n) => Math.max(max, n.end_chapter), 0);
      if (lastEnd > 0 && writtenMax - lastEnd >= 10) {
        const returned = sorted.some((n) => n.kind === 'payoff' && n.status === 'done');
        if (!returned) {
          issues.push({
            id: `sub-stall-${story.id}`,
            level: 'warn',
            title: `支线停滞 ${writtenMax - lastEnd} 章：${story.title}`,
            detail: `最后一个节点止于第 ${lastEnd} 章，正文已经写到第 ${writtenMax} 章。要么推进它，要么明确暂停。`,
            storylineId: story.id,
            chapter: lastEnd,
          });
        }
      }
    }

    // 主线空档：相邻节点之间超过 3 章没有任何规划
    if (story.type === 'main' && sorted.length >= 2) {
      for (let i = 0; i < sorted.length - 1; i++) {
        const gapStart = sorted[i].end_chapter + 1;
        const gapEnd = sorted[i + 1].start_chapter - 1;
        const gap = gapEnd - gapStart + 1;
        if (gap >= 3) {
          issues.push({
            id: `main-gap-${sorted[i].id}-${sorted[i + 1].id}`,
            level: gap >= 8 ? 'warn' : 'info',
            title: `主线空档 ${gap} 章`,
            detail: `第 ${gapStart}—${gapEnd} 章没有主线节点。长篇中段最容易在这里失去推进感。`,
            storylineId: story.id,
            nodeId: sorted[i].id,
            chapter: gapStart,
          });
        }
      }
    }
  }

  const errors = issues.filter((i) => i.level === 'error').length;
  const warns = issues.filter((i) => i.level === 'warn').length;
  const infos = issues.filter((i) => i.level === 'info').length;
  const score = Math.max(0, Math.min(100, 100 - errors * 15 - warns * 6 - infos * 2));

  const rank: Record<IssueLevel, number> = { error: 0, warn: 1, info: 2 };
  issues.sort((a, b) => rank[a.level] - rank[b.level]);

  return { score, issues };
}

/** 把一段章节区间均匀切成 parts 段，用于单卷作品铺开端/推进/回收 */
function splitRange(min: number, max: number, parts: number) {
  const total = max - min + 1;
  const size = Math.max(1, Math.ceil(total / parts));
  const out: { start: number; end: number }[] = [];
  for (let i = 0; i < parts; i++) {
    const start = min + i * size;
    if (start > max) break;
    out.push({ start, end: Math.min(max, start + size - 1) });
  }
  return out;
}

export interface SkeletonResult {
  ok: boolean;
  created: number;
  updated: number;
  storylineId?: number;
  error?: string;
}

/**
 * 从现有卷/章大纲生成故事线骨架。
 *
 * - 只新增/更新带 source_key 的骨架节点，不动用户手写的节点
 * - 已有节点只补空摘要、只在「未开始」时跟随章节状态，避免覆盖人工标记
 * - 幂等：重复点击不会灌重复数据
 */
export function buildStorylineSkeleton(workId: number): SkeletonResult {
  const db = getDb();
  const volumes = db
    .prepare(`SELECT id, idx, title, core_conflict, main_events FROM volumes WHERE work_id = ? ORDER BY idx`)
    .all(workId) as { id: number; idx: number; title: string; core_conflict: string; main_events: string }[];
  const chapters = db
    .prepare(
      `SELECT idx, volume_id, status,
              CASE WHEN TRIM(COALESCE(NULLIF(final, ''), draft, '')) <> '' THEN 1 ELSE 0 END AS has_body
       FROM chapters WHERE work_id = ? ORDER BY idx`
    )
    .all(workId) as { idx: number; volume_id: number; status: string; has_body: number }[];

  if (!chapters.length) {
    return { ok: false, created: 0, updated: 0, error: '还没有章节。先生成卷章大纲，再来铺故事线骨架。' };
  }

  const mainline = db
    .prepare(`SELECT goal, act1, act2, act3 FROM mainlines WHERE work_id = ?`)
    .get(workId) as { goal: string; act1: string; act2: string; act3: string } | undefined;

  let story = db
    .prepare(`SELECT id FROM storylines WHERE work_id = ? AND type = 'main' ORDER BY id LIMIT 1`)
    .get(workId) as { id: number } | undefined;
  if (!story) {
    const summary = textOf(mainline?.goal || mainline?.act1 || '', '全书主线，按卷推进。', 200);
    const info = db
      .prepare(
        `INSERT INTO storylines (work_id, type, title, summary, status, sort)
         VALUES (?, 'main', '主线', ?, 'active', 0)`
      )
      .run(workId, summary);
    story = { id: Number(info.lastInsertRowid) };
  }
  const storylineId = story.id;

  type Draft = {
    key: string;
    title: string;
    summary: string;
    kind: StorylineNode['kind'];
    start: number;
    end: number;
    sort: number;
    status: StorylineNode['status'];
  };
  const drafts: Draft[] = [];
  const statusFor = (start: number, end: number): StorylineNode['status'] => {
    const seg = chapters.filter((c) => c.idx >= start && c.idx <= end);
    if (!seg.length) return 'planned';
    if (seg.every((c) => c.status === 'final')) return 'done';
    return seg.some((c) => c.has_body) ? 'progress' : 'planned';
  };

  const withChapters = volumes.filter((v) => chapters.some((c) => c.volume_id === v.id));
  if (withChapters.length >= 2) {
    withChapters.forEach((vol, i) => {
      const seg = chapters.filter((c) => c.volume_id === vol.id);
      const start = seg.reduce((min, c) => Math.min(min, c.idx), Number.MAX_SAFE_INTEGER);
      const end = seg.reduce((max, c) => Math.max(max, c.idx), 0);
      if (!seg.length || start === Number.MAX_SAFE_INTEGER) return;
      const kind: StorylineNode['kind'] =
        i === 0 ? 'setup' : i === withChapters.length - 1 ? 'payoff' : 'progress';
      drafts.push({
        key: `volume:${vol.id}`,
        title: vol.title || `第 ${vol.idx} 卷`,
        summary: textOf(vol.core_conflict || vol.main_events, '', 160),
        kind,
        start,
        end,
        sort: i * 10,
        status: statusFor(start, end),
      });
    });
  } else {
    const min = chapters.reduce((m, c) => Math.min(m, c.idx), Number.MAX_SAFE_INTEGER);
    const max = chapters.reduce((m, c) => Math.max(m, c.idx), 0);
    const kinds: StorylineNode['kind'][] = ['setup', 'progress', 'payoff'];
    splitRange(min, max, 3).forEach((range, i) => {
      drafts.push({
        key: `segment:${i + 1}`,
        title: i === 0 ? '开篇立局' : i === 2 ? '阶段回收' : '中段推进',
        summary: '',
        kind: kinds[i] ?? 'progress',
        start: range.start,
        end: range.end,
        sort: i * 10,
        status: statusFor(range.start, range.end),
      });
    });
  }

  if (!drafts.length) {
    return { ok: false, created: 0, updated: 0, error: '卷里还没有章节，先把章节挂到卷上再生成骨架。' };
  }

  let created = 0;
  let updated = 0;
  snapshotStorylines(workId, '从大纲生成骨架');
  const tx = db.transaction(() => {
    for (const draft of drafts) {
      const existing = db
        .prepare(`SELECT id FROM storyline_nodes WHERE work_id = ? AND source_key = ?`)
        .get(workId, draft.key) as { id: number } | undefined;
      if (existing) {
        db.prepare(
          `UPDATE storyline_nodes
              SET storyline_id = ?, title = ?, start_chapter = ?, end_chapter = ?, kind = ?,
                  summary = CASE WHEN TRIM(summary) = '' THEN ? ELSE summary END,
                  status = CASE WHEN status = 'planned' THEN ? ELSE status END,
                  updated_at = datetime('now','localtime')
            WHERE id = ?`
        ).run(
          storylineId,
          draft.title,
          draft.start,
          draft.end,
          draft.kind,
          draft.summary,
          draft.status,
          existing.id
        );
        updated += 1;
      } else {
        db.prepare(
          `INSERT INTO storyline_nodes
             (work_id, storyline_id, title, summary, kind, start_chapter, end_chapter, status, sort, source_key)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          workId,
          storylineId,
          draft.title,
          draft.summary,
          draft.kind,
          draft.start,
          draft.end,
          draft.status,
          draft.sort,
          draft.key
        );
        created += 1;
      }
    }
  });
  tx();

  return { ok: true, created, updated, storylineId };
}

export interface StorylineInput {
  type?: string;
  title?: string;
  summary?: string;
  status?: string;
  color?: string;
}

export function createStoryline(workId: number, input: StorylineInput) {
  const db = getDb();
  snapshotStorylines(workId, '新建故事线');
  const type = pick(input.type, TYPES, 'sub');
  const title = textOf(input.title, type === 'main' ? '主线' : '新支线', 60);
  const summary = textOf(input.summary, '', 240);
  const status = pick(input.status, STORYLINE_STATUSES, 'active');
  const color = textOf(input.color, type === 'main' ? '#1f2937' : '#2563eb', 24);
  const row = db
    .prepare(`SELECT COALESCE(MAX(sort), -1) + 1 AS next FROM storylines WHERE work_id = ?`)
    .get(workId) as { next: number };
  const info = db
    .prepare(
      `INSERT INTO storylines (work_id, type, title, summary, status, color, sort)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(workId, type, title, summary, status, color, row.next);
  return { id: Number(info.lastInsertRowid) };
}

export function updateStoryline(workId: number, id: number, patch: StorylineInput) {
  const db = getDb();
  snapshotStorylines(workId, '编辑故事线');
  const sets: string[] = [];
  const values: unknown[] = [];
  if (patch.title !== undefined) {
    sets.push('title = ?');
    values.push(textOf(patch.title, '未命名故事线', 60));
  }
  if (patch.summary !== undefined) {
    sets.push('summary = ?');
    values.push(textOf(patch.summary, '', 240));
  }
  if (patch.status !== undefined) {
    sets.push('status = ?');
    values.push(pick(patch.status, STORYLINE_STATUSES, 'active'));
  }
  if (patch.type !== undefined) {
    sets.push('type = ?');
    values.push(pick(patch.type, TYPES, 'sub'));
  }
  if (patch.color !== undefined) {
    sets.push('color = ?');
    values.push(textOf(patch.color, '#2563eb', 24));
  }
  if (!sets.length) return;
  db.prepare(
    `UPDATE storylines SET ${sets.join(', ')}, updated_at = datetime('now','localtime')
      WHERE id = ? AND work_id = ?`
  ).run(...(values as any[]), id, workId);
}

export function deleteStoryline(workId: number, id: number) {
  const db = getDb();
  snapshotStorylines(workId, '删除故事线');
  db.transaction(() => {
    db.prepare(`DELETE FROM storyline_nodes WHERE storyline_id = ? AND work_id = ?`).run(id, workId);
    db.prepare(`DELETE FROM storylines WHERE id = ? AND work_id = ?`).run(id, workId);
  })();
}

export interface NodeInput {
  title?: string;
  summary?: string;
  kind?: string;
  start_chapter?: number;
  end_chapter?: number;
  status?: string;
  foreshadowing_id?: number | null;
  notes?: string;
}

export function createNode(workId: number, storylineId: number, input: NodeInput) {
  const db = getDb();
  const owner = db
    .prepare(`SELECT id FROM storylines WHERE id = ? AND work_id = ?`)
    .get(storylineId, workId) as { id: number } | undefined;
  if (!owner) throw new Error('故事线不存在');
  snapshotStorylines(workId, '新建节点');

  const start = intOf(input.start_chapter, 1, 1, 9999);
  const end = Math.max(start, intOf(input.end_chapter, start, 1, 9999));
  const row = db
    .prepare(`SELECT COALESCE(MAX(sort), -1) + 1 AS next FROM storyline_nodes WHERE storyline_id = ?`)
    .get(storylineId) as { next: number };

  const info = db
    .prepare(
      `INSERT INTO storyline_nodes
         (work_id, storyline_id, title, summary, kind, start_chapter, end_chapter, status, foreshadowing_id, notes, sort)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      workId,
      storylineId,
      textOf(input.title, '新节点', 60),
      textOf(input.summary, '', 400),
      pick(input.kind, KINDS, 'progress'),
      start,
      end,
      pick(input.status, NODE_STATUSES, 'planned'),
      input.foreshadowing_id ? Number(input.foreshadowing_id) : null,
      textOf(input.notes, '', 400),
      row.next
    );
  return { id: Number(info.lastInsertRowid) };
}

export function updateNode(workId: number, id: number, patch: NodeInput) {
  const db = getDb();
  const current = db
    .prepare(`SELECT * FROM storyline_nodes WHERE id = ? AND work_id = ?`)
    .get(id, workId) as StorylineNode | undefined;
  if (!current) throw new Error('节点不存在');
  snapshotStorylines(workId, '编辑节点');

  const start =
    patch.start_chapter !== undefined
      ? intOf(patch.start_chapter, current.start_chapter, 1, 9999)
      : current.start_chapter;
  let end =
    patch.end_chapter !== undefined
      ? intOf(patch.end_chapter, current.end_chapter, 1, 9999)
      : current.end_chapter;
  // 只改一端时保持区间有效，而不是报错打断用户
  end = Math.max(start, end);

  const sets: string[] = [];
  const values: unknown[] = [];
  if (patch.title !== undefined) {
    sets.push('title = ?');
    values.push(textOf(patch.title, current.title, 60));
  }
  if (patch.summary !== undefined) {
    sets.push('summary = ?');
    values.push(textOf(patch.summary, '', 400));
  }
  if (patch.kind !== undefined) {
    sets.push('kind = ?');
    values.push(pick(patch.kind, KINDS, current.kind));
  }
  if (patch.status !== undefined) {
    sets.push('status = ?');
    values.push(pick(patch.status, NODE_STATUSES, current.status));
  }
  if (patch.notes !== undefined) {
    sets.push('notes = ?');
    values.push(textOf(patch.notes, '', 400));
  }
  if (patch.foreshadowing_id !== undefined) {
    sets.push('foreshadowing_id = ?');
    values.push(patch.foreshadowing_id ? Number(patch.foreshadowing_id) : null);
  }
  sets.push('start_chapter = ?', 'end_chapter = ?');
  values.push(start, end);

  db.prepare(
    `UPDATE storyline_nodes SET ${sets.join(', ')}, updated_at = datetime('now','localtime')
      WHERE id = ? AND work_id = ?`
  ).run(...(values as any[]), id, workId);
}

export function deleteNode(workId: number, id: number) {
  snapshotStorylines(workId, '删除节点');
  getDb().prepare(`DELETE FROM storyline_nodes WHERE id = ? AND work_id = ?`).run(id, workId);
}

/**
 * 生成前的故事线上下文：只取当前章命中的节点，不把整本故事线塞进提示词。
 * 返回空字符串表示没有可注入内容（作品还没建故事线，或当前章不在任何节点区间）。
 */
export function storylineContextForChapter(workId: number, chapterIdx: number): string {
  const rows = listStorylines(workId);
  if (!rows.length) return '';

  const lines: string[] = [];
  for (const story of rows) {
    if (story.status === 'dropped') continue;
    const hit = story.nodes.find((n) => chapterIdx >= n.start_chapter && chapterIdx <= n.end_chapter);
    if (!hit) continue;
    const label = story.type === 'main' ? '主线' : '支线';
    const parts = [
      `· [${label}] ${story.title}｜当前节点：${hit.title}（第 ${hit.start_chapter}–${hit.end_chapter} 章，${NODE_KIND_LABEL[hit.kind]}，${NODE_STATUS_LABEL[hit.status]}）`,
    ];
    if (hit.summary) parts.push(`  节点目标：${hit.summary}`);
    if (hit.notes) parts.push(`  注意：${hit.notes}`);
    lines.push(parts.join('\n'));
  }
  if (!lines.length) return '';

  const text = `【当前故事线节点】\n${lines.join('\n')}\n要求：本章必须有效推进上述主线或支线节点中的一个；未到回收节点的支线不得提前收束，也不得静默改写已确认节点。`;
  return text.length > 1200 ? `${text.slice(0, 1200)}…` : text;
}

/**
 * 确认摘要后推进故事线：只把命中且「未开始」的节点改为推进中。
 * 不自动标记完成或回收——回收必须由用户在故事线页确认。
 */
export function advanceStorylineNodes(workId: number, chapterIdx: number): number {
  try {
    const info = getDb()
      .prepare(
        `UPDATE storyline_nodes
            SET status = 'progress', updated_at = datetime('now','localtime')
          WHERE work_id = ? AND status = 'planned'
            AND start_chapter <= ? AND end_chapter >= ?`
      )
      .run(workId, chapterIdx, chapterIdx);
    return info.changes;
  } catch {
    return 0;
  }
}

/** 整段平移节点（左右各一章），不改变区间长度 */
export function moveNode(workId: number, id: number, delta: number) {
  const db = getDb();
  const row = db
    .prepare(`SELECT start_chapter, end_chapter FROM storyline_nodes WHERE id = ? AND work_id = ?`)
    .get(id, workId) as { start_chapter: number; end_chapter: number } | undefined;
  if (!row) return;
  snapshotStorylines(workId, '平移节点');
  const step = delta >= 0 ? 1 : -1;
  const start = Math.max(1, row.start_chapter + step);
  const end = Math.max(start, row.end_chapter + step);
  db.prepare(
    `UPDATE storyline_nodes SET start_chapter = ?, end_chapter = ?, updated_at = datetime('now','localtime')
      WHERE id = ? AND work_id = ?`
  ).run(start, end, id, workId);
}

/**
 * 把一个节点在 atChapter 处拆成两段：前段保留原标题，后段加「（续）」。
 * 两侧都必须至少有一章，否则不是拆分而是改区间或删除。
 */
export function splitNode(workId: number, id: number, atChapter: number) {
  const db = getDb();
  const node = db
    .prepare(`SELECT * FROM storyline_nodes WHERE id = ? AND work_id = ?`)
    .get(id, workId) as StorylineNode | undefined;
  if (!node) throw new Error('节点不存在');

  const at = intOf(atChapter, 0, 1, 9999);
  if (at <= node.start_chapter || at >= node.end_chapter) {
    throw new Error('拆分点要落在节点区间内部，前后两段都至少保留一章');
  }

  snapshotStorylines(workId, `拆分节点：${node.title}`);
  const nextSort = (
    db
      .prepare(`SELECT COALESCE(MAX(sort), -1) + 1 AS next FROM storyline_nodes WHERE storyline_id = ?`)
      .get(node.storyline_id) as { next: number }
  ).next;

  const tx = db.transaction(() => {
    db.prepare(
      `UPDATE storyline_nodes SET end_chapter = ?, updated_at = datetime('now','localtime')
        WHERE id = ? AND work_id = ?`
    ).run(at, id, workId);
    db.prepare(
      `INSERT INTO storyline_nodes
         (work_id, storyline_id, title, summary, kind, start_chapter, end_chapter, status,
          foreshadowing_id, notes, sort, source_key)
       VALUES (?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?, '')`
    ).run(
      workId,
      node.storyline_id,
      textOf(`${node.title}（续）`, '续', 60),
      node.kind,
      at + 1,
      node.end_chapter,
      node.status,
      node.foreshadowing_id,
      '',
      nextSort
    );
  });
  tx();
  return { id, start: node.start_chapter, end: at };
}

/**
 * 合并同一条故事线上的多个节点：区间取并集，标题/类型沿用最早的那个。
 * 仅当所有节点都已完成时才标记完成，避免把未写的章节算成已完成。
 */
export function mergeNodes(workId: number, ids: number[]) {
  const db = getDb();
  const unique = Array.from(new Set(ids.map((n) => Number(n)).filter((n) => Number.isFinite(n) && n > 0)));
  if (unique.length < 2) throw new Error('至少选择两个节点才能合并');

  const holes = unique.map(() => '?').join(',');
  const rows = db
    .prepare(
      `SELECT * FROM storyline_nodes WHERE work_id = ? AND id IN (${holes})
        ORDER BY start_chapter, sort, id`
    )
    .all(workId, ...unique) as StorylineNode[];
  if (rows.length !== unique.length) throw new Error('部分节点不存在或已被删除');
  if (new Set(rows.map((r) => r.storyline_id)).size > 1) throw new Error('只能合并同一条故事线下的节点');

  const [keep, ...rest] = rows;
  const start = rows.reduce((min, r) => Math.min(min, r.start_chapter), keep.start_chapter);
  const end = rows.reduce((max, r) => Math.max(max, r.end_chapter), keep.end_chapter);
  const notes = Array.from(new Set(rows.map((r) => r.notes).filter(Boolean))).join('；').slice(0, 400);
  const status: StorylineNode['status'] = rows.every((r) => r.status === 'done') ? 'done' : keep.status;

  snapshotStorylines(workId, `合并节点：${keep.title}`);
  const restIds = rest.map((r) => r.id);
  const tx = db.transaction(() => {
    db.prepare(
      `UPDATE storyline_nodes
          SET start_chapter = ?, end_chapter = ?, notes = ?, status = ?,
              summary = CASE WHEN TRIM(summary) = '' THEN ? ELSE summary END,
              updated_at = datetime('now','localtime')
        WHERE id = ? AND work_id = ?`
    ).run(start, end, notes, status, rest.find((r) => r.summary)?.summary || '', keep.id, workId);
    if (restIds.length) {
      db.prepare(
        `DELETE FROM storyline_nodes WHERE work_id = ? AND id IN (${restIds.map(() => '?').join(',')})`
      ).run(workId, ...restIds);
    }
  });
  tx();
  return { id: keep.id, start, end };
}

/** 快照保留上限：方案 6.5 建议至少 20 版 */
export const MAX_STORYLINE_VERSIONS = 20;

export interface StorylineVersionMeta {
  id: number;
  label: string;
  storyline_count: number;
  node_count: number;
  created_at: string;
}

interface StorylineSnapshot {
  storylines: Array<Pick<Storyline, 'id' | 'type' | 'title' | 'summary' | 'status' | 'color' | 'sort'>>;
  nodes: Array<
    Pick<
      StorylineNode,
      | 'id'
      | 'storyline_id'
      | 'title'
      | 'summary'
      | 'kind'
      | 'start_chapter'
      | 'end_chapter'
      | 'status'
      | 'foreshadowing_id'
      | 'notes'
      | 'sort'
      | 'source_key'
    >
  >;
}

function readSnapshot(workId: number): StorylineSnapshot {
  const db = getDb();
  const storylines = db
    .prepare(`SELECT id, type, title, summary, status, color, sort FROM storylines WHERE work_id = ? ORDER BY id`)
    .all(workId) as StorylineSnapshot['storylines'];
  const nodes = db
    .prepare(
      `SELECT id, storyline_id, title, summary, kind, start_chapter, end_chapter, status,
              foreshadowing_id, notes, sort, source_key
         FROM storyline_nodes WHERE work_id = ? ORDER BY id`
    )
    .all(workId) as StorylineSnapshot['nodes'];
  return { storylines, nodes };
}

function trimVersions(workId: number) {
  const db = getDb();
  const extra = db
    .prepare(`SELECT id FROM storyline_versions WHERE work_id = ? ORDER BY id DESC LIMIT -1 OFFSET ?`)
    .all(workId, MAX_STORYLINE_VERSIONS) as { id: number }[];
  for (const row of extra) db.prepare(`DELETE FROM storyline_versions WHERE id = ?`).run(row.id);
}

/**
 * 写操作前自动留档。与最新一版内容完全相同时跳过，避免「拖一下就算一版」把 20 版名额刷满。
 * 返回新版本 id；跳过时返回 null。
 */
export function snapshotStorylines(workId: number, label: string): number | null {
  try {
    const db = getDb();
    const snap = readSnapshot(workId);
    const payload = JSON.stringify(snap);
    const latest = db
      .prepare(`SELECT payload FROM storyline_versions WHERE work_id = ? ORDER BY id DESC LIMIT 1`)
      .get(workId) as { payload: string } | undefined;
    if (latest?.payload === payload) return null;

    const info = db
      .prepare(
        `INSERT INTO storyline_versions (work_id, label, payload, storyline_count, node_count)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(workId, textOf(label, '自动留档', 60), payload, snap.storylines.length, snap.nodes.length);
    trimVersions(workId);
    return Number(info.lastInsertRowid);
  } catch {
    // 留档失败不能阻断正常编辑
    return null;
  }
}

export function listStorylineVersions(workId: number, limit = MAX_STORYLINE_VERSIONS): StorylineVersionMeta[] {
  return getDb()
    .prepare(
      `SELECT id, label, storyline_count, node_count, created_at
         FROM storyline_versions WHERE work_id = ? ORDER BY id DESC LIMIT ?`
    )
    .all(workId, Math.max(1, Math.min(limit, 50))) as StorylineVersionMeta[];
}

export function deleteStorylineVersion(workId: number, versionId: number) {
  getDb().prepare(`DELETE FROM storyline_versions WHERE id = ? AND work_id = ?`).run(versionId, workId);
}

/**
 * 回滚到某个快照：先自动留一份「恢复前」，再整体替换故事线与节点。
 * 节点 id 原样写回，避免与故事线里的引用脱节。
 */
export function restoreStorylineVersion(workId: number, versionId: number) {
  const db = getDb();
  const row = db
    .prepare(`SELECT payload FROM storyline_versions WHERE id = ? AND work_id = ?`)
    .get(versionId, workId) as { payload: string } | undefined;
  if (!row) throw new Error('版本不存在或已被清理');

  let snap: StorylineSnapshot;
  try {
    snap = JSON.parse(row.payload) as StorylineSnapshot;
  } catch {
    throw new Error('版本数据已损坏，无法恢复');
  }
  if (!Array.isArray(snap?.storylines) || !Array.isArray(snap?.nodes)) throw new Error('版本数据格式不正确');

  snapshotStorylines(workId, '恢复前自动备份');
  const insertStory = db.prepare(
    `INSERT INTO storylines (id, work_id, type, title, summary, status, color, sort)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const insertNode = db.prepare(
    `INSERT INTO storyline_nodes
       (id, work_id, storyline_id, title, summary, kind, start_chapter, end_chapter, status,
        foreshadowing_id, notes, sort, source_key)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  const tx = db.transaction(() => {
    db.prepare(`DELETE FROM storyline_nodes WHERE work_id = ?`).run(workId);
    db.prepare(`DELETE FROM storylines WHERE work_id = ?`).run(workId);
    for (const s of snap.storylines) {
      insertStory.run(
        Number(s.id),
        workId,
        pick(s.type, TYPES, 'sub'),
        textOf(s.title, '未命名故事线', 60),
        textOf(s.summary, '', 240),
        pick(s.status, STORYLINE_STATUSES, 'active'),
        textOf(s.color, '#2563eb', 24),
        intOf(s.sort, 0, -99999, 99999)
      );
    }
    for (const n of snap.nodes) {
      insertNode.run(
        Number(n.id),
        workId,
        Number(n.storyline_id),
        textOf(n.title, '节点', 60),
        textOf(n.summary, '', 400),
        pick(n.kind, KINDS, 'progress'),
        intOf(n.start_chapter, 1, 1, 9999),
        intOf(n.end_chapter, 1, 1, 9999),
        pick(n.status, NODE_STATUSES, 'planned'),
        n.foreshadowing_id ? Number(n.foreshadowing_id) : null,
        textOf(n.notes, '', 400),
        intOf(n.sort, 0, -99999, 99999),
        textOf(n.source_key, '', 120)
      );
    }
  });
  tx();
  return { storylines: snap.storylines.length, nodes: snap.nodes.length };
}
