import { getDb } from './db';

/**
 * 大纲改动影响预览（T-01）。
 *
 * 设计原则：
 * - **纯规则**：不调用模型、不写库，只比较改动前后的文本；
 * - 影响面来自已有台账：已写章节、伏笔、故事线节点、人物/地点/物品；
 * - 只有「真的可能让作者回头改正文」的情况才算影响，避免每次保存都弹窗。
 *
 * 这里同时提供 `loadOutlineImpactContext()` 便于服务端一次取齐上下文；
 * 计算函数本身不碰数据库，单测可直接喂快照。
 */

/** 卷纲里会影响正文的字段（target_words 只影响进度条，不算内容改动）。 */
export const VOLUME_TEXT_FIELDS = [
  'title',
  'start_state',
  'core_conflict',
  'end_state',
  'main_events',
  'key_characters',
  'hook',
] as const;

/** 章节卡里会影响正文的字段（任务类型、节奏、钩子类型属于调度标签，不单独触发影响提示）。 */
export const CHAPTER_TEXT_FIELDS = ['title', 'task_card', 'outline'] as const;

export const OUTLINE_FIELD_LABEL: Record<string, string> = {
  title: '标题',
  start_state: '起点状态',
  core_conflict: '核心冲突',
  end_state: '终点状态',
  main_events: '主要事件',
  key_characters: '出场人物',
  hook: '卷末钩子',
  task_card: '任务卡',
  outline: '细纲',
};

export interface VolumeSnapshot {
  id: number;
  idx: number;
  title: string;
  start_state: string;
  core_conflict: string;
  end_state: string;
  main_events: string;
  key_characters: string;
  hook: string;
}

export interface ChapterSnapshot {
  id: number;
  volume_id: number;
  idx: number;
  title: string;
  task_card: string;
  outline: string;
  word_count: number;
  status: string;
  /** 1 / 0：是否已有正文（draft 或 final 非空） */
  has_body: number;
}

export interface ForeshadowSnapshot {
  id: number;
  title: string;
  planted_chapter: number;
  due_chapter: number;
}

export interface StorylineNodeSnapshot {
  id: number;
  title: string;
  start_chapter: number;
  end_chapter: number;
  storyline: string;
}

export interface EntitySnapshot {
  type: string;
  name: string;
}

export interface OutlineImpactContext {
  chapters: ChapterSnapshot[];
  foreshadowings: ForeshadowSnapshot[];
  storylineNodes: StorylineNodeSnapshot[];
  entities: EntitySnapshot[];
}

export interface OutlineImpactChapter {
  id: number;
  idx: number;
  title: string;
  word_count: number;
}

export interface OutlineImpactForeshadow {
  id: number;
  title: string;
  planted_chapter: number;
  due_chapter: number;
}

export interface OutlineImpactNode {
  id: number;
  title: string;
  start_chapter: number;
  end_chapter: number;
  storyline: string;
}

export interface OutlineImpactEntity {
  type: string;
  name: string;
}

export interface OutlineImpact {
  /** volume = 卷纲改动，chapter = 章节卡改动 */
  kind: 'volume' | 'chapter';
  /** 被改对象的可读名称，用于标题与台账 */
  target: string;
  /** 真正变化了的字段（英文 key）与中文名 */
  changedFields: string[];
  changedLabels: string[];
  /** 受影响的已写章节 */
  chapters: OutlineImpactChapter[];
  foreshadowings: OutlineImpactForeshadow[];
  storylineNodes: OutlineImpactNode[];
  /** 本次改动文本里提到的既有实体（人物/地点/物品/组织） */
  entities: OutlineImpactEntity[];
  /** 是否值得在保存前提醒 */
  hasImpact: boolean;
  /** 一句话摘要，例如「将影响 3 章正文 / 1 条伏笔」 */
  text: string;
}

export interface OutlineReviewIssueInput {
  category: string;
  severity: string;
  title: string;
  detail: string;
  evidence: string;
  position: string;
  suggestion: string;
  chapterId: number | null;
}

function norm(value: unknown): string {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function fieldDiff(before: object, after: object, fields: readonly string[]): string[] {
  const b = before as Record<string, unknown>;
  const a = after as Record<string, unknown>;
  return fields.filter((key) => norm(b[key]) !== norm(a[key]));
}

function chapterRange(chapters: { idx: number }[]): { min: number; max: number } | null {
  if (!chapters.length) return null;
  let min = Infinity;
  let max = -Infinity;
  for (const c of chapters) {
    const idx = Number(c.idx) || 0;
    if (!idx) continue;
    if (idx < min) min = idx;
    if (idx > max) max = idx;
  }
  return Number.isFinite(min) && Number.isFinite(max) ? { min, max } : null;
}

function inRange(idx: number, range: { min: number; max: number }): boolean {
  const n = Number(idx) || 0;
  return n >= range.min && n <= range.max;
}

function overlaps(start: number, end: number, range: { min: number; max: number }): boolean {
  const s = Math.min(Number(start) || 0, Number(end) || 0);
  const e = Math.max(Number(start) || 0, Number(end) || 0);
  return e >= range.min && s <= range.max;
}

/** 名称命中：只认 2 字以上，避免单字造成的噪声。 */
function matchEntities(text: string, entities: EntitySnapshot[]): OutlineImpactEntity[] {
  if (!text) return [];
  const seen = new Set<string>();
  const out: OutlineImpactEntity[] = [];
  for (const item of entities) {
    const name = norm(item.name);
    if (name.length < 2) continue;
    if (!text.includes(name)) continue;
    const type = norm(item.type) || 'other';
    const key = `${type}|${name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ type, name });
    if (out.length >= 24) break;
  }
  return out;
}

function describeImpact(chapters: number, foreshadowings: number, nodes: number): string {
  const parts: string[] = [];
  if (chapters > 0) parts.push(`${chapters} 章正文`);
  if (foreshadowings > 0) parts.push(`${foreshadowings} 条伏笔`);
  if (nodes > 0) parts.push(`${nodes} 个故事线节点`);
  return parts.length ? `将影响 ${parts.join(' / ')}` : '无影响';
}

function emptyImpact(
  kind: 'volume' | 'chapter',
  target: string,
  changedFields: string[]
): OutlineImpact {
  return {
    kind,
    target,
    changedFields,
    changedLabels: changedFields.map((f) => OUTLINE_FIELD_LABEL[f] || f),
    chapters: [],
    foreshadowings: [],
    storylineNodes: [],
    entities: [],
    hasImpact: false,
    text: '无影响',
  };
}

/** 卷纲改动 → 影响面 */
export function computeVolumeImpact(
  before: VolumeSnapshot,
  after: VolumeSnapshot,
  ctx: OutlineImpactContext
): OutlineImpact {
  const target = norm(after.title) || norm(before.title) || `第 ${before.idx} 卷`;
  const changedFields = fieldDiff(before, after, VOLUME_TEXT_FIELDS);
  if (!changedFields.length) return emptyImpact('volume', target, []);

  const volumeChapters = ctx.chapters.filter((c) => Number(c.volume_id) === Number(before.id));
  const range = chapterRange(volumeChapters);
  const written = volumeChapters.filter((c) => Number(c.has_body) > 0 || Number(c.word_count) > 0);

  const foreshadowings = range
    ? ctx.foreshadowings.filter((f) => inRange(f.planted_chapter, range) || inRange(f.due_chapter, range))
    : [];
  const storylineNodes = range
    ? ctx.storylineNodes.filter((n) => overlaps(n.start_chapter, n.end_chapter, range))
    : [];

  const changedText = VOLUME_TEXT_FIELDS.map((key) =>
    norm(before[key]) === norm(after[key]) ? '' : `${norm(before[key])}\n${norm(after[key])}`
  ).join('\n');
  const entities = matchEntities(changedText, ctx.entities);

  const chapters: OutlineImpactChapter[] = written.map((c) => ({
    id: Number(c.id),
    idx: Number(c.idx) || 0,
    title: norm(c.title) || `第 ${c.idx} 章`,
    word_count: Number(c.word_count) || 0,
  }));

  const hasImpact = chapters.length > 0 || foreshadowings.length > 0 || storylineNodes.length > 0;

  return {
    kind: 'volume',
    target,
    changedFields,
    changedLabels: changedFields.map((f) => OUTLINE_FIELD_LABEL[f] || f),
    chapters,
    foreshadowings: foreshadowings.map((f) => ({
      id: Number(f.id),
      title: norm(f.title),
      planted_chapter: Number(f.planted_chapter) || 0,
      due_chapter: Number(f.due_chapter) || 0,
    })),
    storylineNodes: storylineNodes.map((n) => ({
      id: Number(n.id),
      title: norm(n.title),
      start_chapter: Number(n.start_chapter) || 0,
      end_chapter: Number(n.end_chapter) || 0,
      storyline: norm(n.storyline),
    })),
    entities,
    hasImpact,
    text: describeImpact(chapters.length, foreshadowings.length, storylineNodes.length),
  };
}

/** 章节卡改动 → 影响面（只有本章） */
export function computeChapterImpact(
  before: ChapterSnapshot,
  after: ChapterSnapshot,
  ctx: OutlineImpactContext
): OutlineImpact {
  const target = norm(after.title) || norm(before.title) || `第 ${before.idx} 章`;
  const changedFields = chapterFieldDiff(before, after);
  if (!changedFields.length) return emptyImpact('chapter', target, []);

  const idx = Number(before.idx) || 0;
  const written = Number(before.has_body) > 0 || Number(before.word_count) > 0;
  const chapters: OutlineImpactChapter[] = written
    ? [
        {
          id: Number(before.id),
          idx,
          title: norm(before.title) || `第 ${idx} 章`,
          word_count: Number(before.word_count) || 0,
        },
      ]
    : [];

  const foreshadowings = idx
    ? ctx.foreshadowings.filter((f) => Number(f.planted_chapter) === idx || Number(f.due_chapter) === idx)
    : [];
  const storylineNodes = idx
    ? ctx.storylineNodes.filter((n) => overlaps(n.start_chapter, n.end_chapter, { min: idx, max: idx }))
    : [];

  const changedText = CHAPTER_TEXT_FIELDS.map((key) =>
    norm(before[key]) !== norm(after[key]) ? `${norm(before[key])}\n${norm(after[key])}` : ''
  ).join('\n');
  const entities = matchEntities(changedText, ctx.entities);

  const hasImpact = chapters.length > 0 || foreshadowings.length > 0 || storylineNodes.length > 0;

  return {
    kind: 'chapter',
    target,
    changedFields,
    changedLabels: changedFields.map((f) => OUTLINE_FIELD_LABEL[f] || f),
    chapters,
    foreshadowings: foreshadowings.map((f) => ({
      id: Number(f.id),
      title: norm(f.title),
      planted_chapter: Number(f.planted_chapter) || 0,
      due_chapter: Number(f.due_chapter) || 0,
    })),
    storylineNodes: storylineNodes.map((n) => ({
      id: Number(n.id),
      title: norm(n.title),
      start_chapter: Number(n.start_chapter) || 0,
      end_chapter: Number(n.end_chapter) || 0,
      storyline: norm(n.storyline),
    })),
    entities,
    hasImpact,
    text: describeImpact(chapters.length, foreshadowings.length, storylineNodes.length),
  };
}

function chapterFieldDiff(before: ChapterSnapshot, after: ChapterSnapshot): string[] {
  return fieldDiff(before, after, CHAPTER_TEXT_FIELDS);
}

/**
 * 把影响面转成一条质量台账问题。
 * 只做「提醒」，不改正文；选择「存并标记需复查」时才写入。
 */
export function buildOutlineReviewIssues(
  impact: OutlineImpact,
  label: string,
  chapterId: number | null = null
): OutlineReviewIssueInput[] {
  if (!impact.hasImpact) return [];
  const lines: string[] = [];
  if (impact.chapters.length) {
    lines.push(
      `受影响正文：${impact.chapters
        .slice(0, 12)
        .map((c) => `第 ${c.idx} 章《${c.title}》`)
        .join('、')}${impact.chapters.length > 12 ? ` 等 ${impact.chapters.length} 章` : ''}`
    );
  }
  if (impact.foreshadowings.length) {
    lines.push(
      `关联伏笔：${impact.foreshadowings
        .slice(0, 8)
        .map((f) => `${f.title}（第 ${f.planted_chapter} 章埋 → 第 ${f.due_chapter} 章回收）`)
        .join('、')}`
    );
  }
  if (impact.storylineNodes.length) {
    lines.push(
      `关联故事线：${impact.storylineNodes
        .slice(0, 8)
        .map((n) => `${n.storyline ? `${n.storyline} · ` : ''}${n.title}（第 ${n.start_chapter}—${n.end_chapter} 章）`)
        .join('、')}`
    );
  }
  if (impact.entities.length) {
    lines.push(`涉及人物/地点/物品：${impact.entities.slice(0, 12).map((e) => e.name).join('、')}`);
  }
  lines.push(`改动字段：${impact.changedLabels.join('、') || '—'}`);

  const sorted = [...impact.chapters].map((c) => c.idx).sort((a, b) => a - b);
  const position = sorted.length
    ? sorted[0] === sorted[sorted.length - 1]
      ? `第 ${sorted[0]} 章`
      : `第 ${sorted[0]}—${sorted[sorted.length - 1]} 章`
    : '';

  return [
    {
      category: '大纲变更',
      severity: 'low',
      title: `${label}：${impact.text}`.slice(0, 160),
      detail: lines.join('\n').slice(0, 800),
      evidence: '',
      position: position.slice(0, 80),
      suggestion: '对照本次大纲改动，复核受影响章节的正文、人物状态与伏笔回收；确认无误后可在质量台账标记已修复。',
      chapterId: chapterId ?? (impact.kind === 'chapter' ? impact.chapters[0]?.id ?? null : null),
    },
  ];
}

/**
 * 一次取齐影响计算所需的上下文（只读）。
 * 只拿必要列，正文用「是否非空」派生，不把百万字正文读进内存。
 */
export function loadOutlineImpactContext(workId: number): OutlineImpactContext {
  const db = getDb();
  const chapters = db
    .prepare(
      `SELECT id, volume_id, idx, title, task_card, outline, word_count, status,
              CASE WHEN TRIM(COALESCE(final, '')) <> '' OR TRIM(COALESCE(draft, '')) <> ''
                   THEN 1 ELSE 0 END AS has_body
       FROM chapters WHERE work_id = ? ORDER BY idx`
    )
    .all(workId) as ChapterSnapshot[];
  const foreshadowings = db
    .prepare(`SELECT id, title, planted_chapter, due_chapter FROM foreshadowings WHERE work_id = ? ORDER BY due_chapter`)
    .all(workId) as ForeshadowSnapshot[];
  const storylineNodes = db
    .prepare(
      `SELECT n.id, n.title, n.start_chapter, n.end_chapter, COALESCE(s.title, '') AS storyline
       FROM storyline_nodes n LEFT JOIN storylines s ON s.id = n.storyline_id
       WHERE n.work_id = ? ORDER BY n.start_chapter, n.id`
    )
    .all(workId) as StorylineNodeSnapshot[];
  const characters = db.prepare(`SELECT name FROM characters WHERE work_id = ?`).all(workId) as { name: string }[];
  const entities = db.prepare(`SELECT type, name FROM story_entities WHERE work_id = ?`).all(workId) as EntitySnapshot[];

  return {
    chapters,
    foreshadowings,
    storylineNodes,
    entities: [...characters.map((c) => ({ type: 'character', name: c.name })), ...entities],
  };
}
