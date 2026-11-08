import { getDb } from './db';
import { getTaskPrice } from './billing';
import { workRoleFor } from './auth';
import type { User } from './types';

/**
 * 文风画像：统计指标与模型描述分开存。
 * 统计值来自原文、可复现；模型只负责描述与写作指令，冲突时一律以统计值为准。
 */

export interface StyleStats {
  chars: number;
  paragraphs: number;
  sentences: number;
  avgSentenceLen: number;
  shortSentenceRatio: number;
  longSentenceRatio: number;
  avgParagraphLen: number;
  paragraphDistribution: { short: number; medium: number; long: number };
  dialogueRatio: number;
  punctuation: {
    comma: number;
    period: number;
    question: number;
    exclamation: number;
    ellipsis: number;
    dash: number;
  };
  person: { first: number; second: number; third: number; dominant: string };
  rhythm: string;
}

export interface StyleExample {
  quote: string;
  note: string;
}

export interface StyleProfileData {
  summary: string;
  genres: string[];
  tones: string[];
  subjects: string[];
  sentence: string;
  /** 模型自报的平均句长，仅作对照，最终会被统计值覆盖 */
  avgSentenceLen: number;
  shortLongRatio: string;
  rhythm: string;
  person: string;
  /** 模型自报的对话占比（0—1），最终会被统计值覆盖 */
  dialogueRatio: number;
  rhetoric: string[];
  vocabulary: string;
  punctuation: string;
  tone: string;
  instruction: string;
  examples: StyleExample[];
  /** 统计值覆盖模型描述时留下的标注 */
  conflicts: string[];
  /** 由统计直接生成的段落长度分布描述 */
  paragraphPattern: string;
}

export interface StyleProfileView {
  id: number;
  ownerId: number;
  ownerName: string;
  name: string;
  intro: string;
  sourceType: string;
  sourceMeta: Record<string, unknown>;
  stats: StyleStats;
  profile: StyleProfileData;
  instruction: string;
  examples: StyleExample[];
  visibility: 'private' | 'public';
  status: string;
  reviewNote: string;
  usageCount: number;
  sampleCount: number;
  createdAt: string;
  updatedAt: string;
  favorited: boolean;
}

export interface StyleProfileInput {
  name: string;
  intro?: string;
  sourceType: string;
  sourceMeta?: Record<string, unknown>;
  stats: StyleStats;
  profile: StyleProfileData;
  instruction: string;
  examples: StyleExample[];
  samples?: { title: string; content: string }[];
}

function round1(n: number) {
  return Math.round(n * 10) / 10;
}

function ratio(part: number, total: number) {
  if (!total) return 0;
  return Math.round((part / total) * 1000) / 1000;
}

function countMatches(text: string, re: RegExp) {
  return (text.match(re) || []).length;
}

const SHORT_SENTENCE = 15;
const LONG_SENTENCE = 30;

/** 纯统计：任何模型输出都不能改写这些值 */
export function computeStyleStats(rawText: string): StyleStats {
  const text = (rawText || '').replace(/\r\n/g, '\n').trim();
  const compact = text.replace(/\s/g, '');
  const chars = compact.length;
  const paragraphs = text
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const sentences = text
    .split(/[。！？!?…]+|\n+/)
    .map((s) => s.replace(/\s+/g, ''))
    .filter(Boolean);
  const sentenceLens = sentences.map((s) => s.length);
  const avgSentenceLen = sentences.length
    ? round1(sentenceLens.reduce((a, b) => a + b, 0) / sentences.length)
    : 0;
  const shortSentenceRatio = ratio(sentenceLens.filter((n) => n <= SHORT_SENTENCE).length, sentences.length);
  const longSentenceRatio = ratio(sentenceLens.filter((n) => n >= LONG_SENTENCE).length, sentences.length);
  const paragraphLens = paragraphs.map((p) => p.replace(/\s/g, '').length);
  const avgParagraphLen = paragraphs.length
    ? round1(paragraphLens.reduce((a, b) => a + b, 0) / paragraphs.length)
    : 0;
  const paragraphDistribution = {
    short: paragraphLens.filter((n) => n <= 100).length,
    medium: paragraphLens.filter((n) => n > 100 && n <= 250).length,
    long: paragraphLens.filter((n) => n > 250).length,
  };

  // 对话占比：只算引号内的字符，括号与引号本身不计
  const quoted = text.match(/“[^”]*”|「[^」]*」|『[^』]*』|"[^"]*"/g) || [];
  const dialogueChars = quoted.reduce((sum, q) => sum + q.slice(1, -1).replace(/\s/g, '').length, 0);
  const dialogueRatio = ratio(dialogueChars, chars);

  const per1000 = (n: number) => (chars ? round1((n / chars) * 1000) : 0);
  const punctuation = {
    comma: per1000(countMatches(text, /[，,]/g)),
    period: per1000(countMatches(text, /[。.]/g)),
    question: per1000(countMatches(text, /[？?]/g)),
    exclamation: per1000(countMatches(text, /[！!]/g)),
    ellipsis: per1000(countMatches(text, /[…]+|\.{3,}/g)),
    dash: per1000(countMatches(text, /——|—|-{2,}/g)),
  };

  const thirdText = text.replace(/其他/g, '');
  const first = countMatches(text, /我/g);
  const second = countMatches(text, /你/g);
  const third = countMatches(thirdText, /[他她]/g);
  let dominant = '无法判断';
  if (first + second + third > 0) {
    if (first >= third * 1.5 && first >= second) dominant = '第一人称';
    else if (second > first && second > third) dominant = '第二人称';
    else if (third > 0) dominant = '第三人称';
    else dominant = '第一人称';
  }

  const rhythm =
    avgSentenceLen > 0 && avgSentenceLen <= 14
      ? '短促凌厉'
      : avgSentenceLen <= 24
        ? '张弛均衡'
        : '舒缓绵长';

  return {
    chars,
    paragraphs: paragraphs.length,
    sentences: sentences.length,
    avgSentenceLen,
    shortSentenceRatio,
    longSentenceRatio,
    avgParagraphLen,
    paragraphDistribution,
    dialogueRatio,
    punctuation,
    person: { first, second, third, dominant },
    rhythm,
  };
}

/** 给模型看的统计硬指标：提示词里必须先看到这些数字 */
export function formatStatsForPrompt(stats: StyleStats): string {
  return [
    `总字数 ${stats.chars}；段落 ${stats.paragraphs}；句子 ${stats.sentences}。`,
    `平均句长 ${stats.avgSentenceLen} 字；短句（≤${SHORT_SENTENCE} 字）占比 ${(stats.shortSentenceRatio * 100).toFixed(1)}%；长句（≥${LONG_SENTENCE} 字）占比 ${(stats.longSentenceRatio * 100).toFixed(1)}%；统计节奏：${stats.rhythm}。`,
    `对话占比 ${(stats.dialogueRatio * 100).toFixed(1)}%；平均段长 ${stats.avgParagraphLen} 字（短段 ${stats.paragraphDistribution.short} / 中段 ${stats.paragraphDistribution.medium} / 长段 ${stats.paragraphDistribution.long}）。`,
    `人称计数：第一人称 ${stats.person.first} / 第二人称 ${stats.person.second} / 第三人称 ${stats.person.third}（统计主导：${stats.person.dominant}）。`,
    `标点（每千字）：逗号 ${stats.punctuation.comma}，句号 ${stats.punctuation.period}，问号 ${stats.punctuation.question}，感叹号 ${stats.punctuation.exclamation}，省略号 ${stats.punctuation.ellipsis}，破折号 ${stats.punctuation.dash}。`,
  ].join('\n');
}

function asString(v: unknown): string {
  return typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim();
}

function asStringArray(v: unknown, limit = 12): string[] {
  if (Array.isArray(v)) return v.map(asString).filter(Boolean).slice(0, limit);
  if (typeof v === 'string' && v.trim()) {
    return v
      .split(/[、,，;；\s]+/)
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, limit);
  }
  return [];
}

function asNumber(v: unknown): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  const n = Number(String(v ?? '').replace(/[^\d.-]/g, ''));
  return Number.isFinite(n) ? n : 0;
}

function normalizeDialogueRatio(v: unknown): number {
  const n = asNumber(v);
  if (n > 1 && n <= 100) return Math.round((n / 100) * 1000) / 1000;
  return Math.max(0, Math.min(1, Math.round(n * 1000) / 1000));
}

function normalizeExamples(v: unknown): StyleExample[] {
  const list = Array.isArray(v) ? v : [];
  return list
    .map((item) => {
      if (typeof item === 'string') return { quote: item.trim().slice(0, 80), note: '' };
      const obj = item as Record<string, unknown>;
      return {
        quote: asString(obj?.quote ?? obj?.text).slice(0, 80),
        note: asString(obj?.note ?? obj?.feature).slice(0, 80),
      };
    })
    .filter((e) => e.quote.length > 0)
    .slice(0, 5);
}

/** 去掉代码围栏、截取首个 JSON 对象；解析失败抛出可读错误 */
export function parseStyleProfile(raw: string): StyleProfileData {
  let text = (raw || '').trim();
  text = text.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('模型未返回可解析的文风画像（缺少 JSON 对象）');
  let obj: Record<string, unknown>;
  try {
    obj = JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    throw new Error('模型返回的文风画像不是合法 JSON，本次不计费');
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    throw new Error('模型返回的文风画像结构不正确，本次不计费');
  }
  const instruction = asString(obj.instruction).slice(0, 600);
  if (!instruction) throw new Error('模型返回的文风画像缺少写作指令（instruction），本次不计费');
  const examples = normalizeExamples(obj.examples);
  if (!examples.length) throw new Error('模型返回的文风画像缺少原文例证，本次不计费');

  return {
    summary: asString(obj.summary ?? obj.overview) || asString(obj.sentence).slice(0, 80),
    genres: asStringArray(obj.genres, 4),
    tones: asStringArray(obj.tones ?? obj.tone_tags, 4),
    subjects: asStringArray(obj.subjects, 4),
    sentence: asString(obj.sentence),
    avgSentenceLen: asNumber(obj.avg_sentence_len ?? obj.avgSentenceLen),
    shortLongRatio: asString(obj.short_long_ratio ?? obj.shortLongRatio),
    rhythm: asString(obj.rhythm),
    person: asString(obj.person),
    dialogueRatio: normalizeDialogueRatio(obj.dialogue_ratio ?? obj.dialogueRatio),
    rhetoric: asStringArray(obj.rhetoric, 8),
    vocabulary: asString(obj.vocabulary),
    punctuation: asString(obj.punctuation),
    tone: asString(obj.tone),
    instruction,
    examples,
    conflicts: [],
    paragraphPattern: '',
  };
}

function pct(n: number): string {
  return `${(n * 100).toFixed(1)}%`;
}

function percentageFromText(text: string): number | null {
  const m = text.match(/(\d+(?:\.\d+)?)\s*%/);
  return m ? Number(m[1]) : null;
}

/**
 * 统计校验：模型描述与统计冲突时覆盖并标注。
 * 覆盖的是数字类字段，描述性文字（修辞偏好等）保留模型判断。
 */
export function validateAgainstStats(
  profile: StyleProfileData,
  stats: StyleStats
): { profile: StyleProfileData; notes: string[] } {
  const notes: string[] = [];
  const next: StyleProfileData = { ...profile, conflicts: [] };

  if (profile.avgSentenceLen > 0 && Math.abs(profile.avgSentenceLen - stats.avgSentenceLen) > Math.max(2, stats.avgSentenceLen * 0.2)) {
    notes.push(`模型称平均句长 ${profile.avgSentenceLen} 字，统计值为 ${stats.avgSentenceLen} 字，已以统计为准`);
  }
  next.avgSentenceLen = stats.avgSentenceLen;

  if (profile.dialogueRatio > 0 && Math.abs(profile.dialogueRatio - stats.dialogueRatio) > 0.05) {
    notes.push(`模型称对话占比 ${pct(profile.dialogueRatio)}，统计值为 ${pct(stats.dialogueRatio)}，已以统计为准`);
  }
  next.dialogueRatio = stats.dialogueRatio;

  const computedRatio = `短句 ${pct(stats.shortSentenceRatio)} / 长句 ${pct(stats.longSentenceRatio)}`;
  const claimed = percentageFromText(profile.shortLongRatio);
  if (claimed != null && Math.abs(claimed / 100 - stats.shortSentenceRatio) > 0.08) {
    notes.push(`模型称${profile.shortLongRatio}，统计值为${computedRatio}，已以统计为准`);
  }
  next.shortLongRatio = computedRatio;

  const paragraphPattern = `平均每段 ${stats.avgParagraphLen} 字（短段 ${stats.paragraphDistribution.short} 段 / 中段 ${stats.paragraphDistribution.medium} 段 / 长段 ${stats.paragraphDistribution.long} 段）`;
  const claimedParagraph = asNumber(profile.paragraphPattern);
  if (claimedParagraph > 0 && Math.abs(claimedParagraph - stats.avgParagraphLen) > Math.max(20, stats.avgParagraphLen * 0.3)) {
    notes.push(`模型称段长约 ${claimedParagraph} 字，统计值为 ${stats.avgParagraphLen} 字，已以统计为准`);
  }
  next.paragraphPattern = paragraphPattern;

  const dominant = stats.person.dominant;
  if (dominant !== '无法判断') {
    const label = dominant.replace('人称', '');
    if (profile.person && !profile.person.includes(label)) {
      notes.push(`模型称「${profile.person}」，统计主导为${dominant}，已以统计为准`);
      next.person = `${dominant}（统计判定）`;
    } else if (!profile.person) {
      next.person = `${dominant}（统计判定）`;
    }
  }

  if (profile.instruction.length < 300) {
    notes.push(`写作指令仅 ${profile.instruction.length} 字，建议补足到 300—600 字`);
  } else if (profile.instruction.length > 600) {
    notes.push('写作指令超过 600 字，已截断');
    next.instruction = profile.instruction.slice(0, 600);
  }

  next.conflicts = notes;
  return { profile: next, notes };
}

/* ---------------------------------- 权限与读取 ---------------------------------- */

function parseJSONSafe<T>(raw: string, fallback: T): T {
  try {
    const v = JSON.parse(raw || '');
    return (v ?? fallback) as T;
  } catch {
    return fallback;
  }
}

interface StyleRow {
  id: number;
  owner_id: number;
  name: string;
  intro: string;
  source_type: string;
  source_meta: string;
  stats: string;
  profile: string;
  instruction: string;
  examples: string;
  visibility: string;
  status: string;
  review_note: string;
  usage_count: number;
  created_at: string;
  updated_at: string;
  owner_name?: string;
  favorited?: number;
  sample_count?: number;
}

const SAMPLE_COUNT_SQL = `(SELECT COUNT(*) FROM style_profile_samples s WHERE s.profile_id = p.id) AS sample_count`;

function rowToView(row: StyleRow): StyleProfileView {
  return {
    id: row.id,
    ownerId: row.owner_id,
    ownerName: row.owner_name || '用户',
    name: row.name,
    intro: row.intro,
    sourceType: row.source_type,
    sourceMeta: parseJSONSafe<Record<string, unknown>>(row.source_meta, {}),
    stats: parseJSONSafe<StyleStats>(row.stats, computeStyleStats('')),
    profile: parseJSONSafe<StyleProfileData>(row.profile, { ...emptyProfile(), instruction: row.instruction }),
    instruction: row.instruction,
    examples: parseJSONSafe<StyleExample[]>(row.examples, []),
    visibility: row.visibility === 'public' ? 'public' : 'private',
    status: row.status,
    reviewNote: row.review_note || '',
    usageCount: row.usage_count || 0,
    sampleCount:
      row.sample_count ??
      (getDb().prepare(`SELECT COUNT(*) AS n FROM style_profile_samples WHERE profile_id = ?`).get(row.id) as { n: number }).n,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    favorited: !!row.favorited,
  };
}

export function emptyProfile(): StyleProfileData {
  return {
    summary: '',
    genres: [],
    tones: [],
    subjects: [],
    sentence: '',
    avgSentenceLen: 0,
    shortLongRatio: '',
    rhythm: '',
    person: '',
    dialogueRatio: 0,
    rhetoric: [],
    vocabulary: '',
    punctuation: '',
    tone: '',
    instruction: '',
    examples: [],
    conflicts: [],
    paragraphPattern: '',
  };
}

export function canViewStyleProfile(row: { owner_id: number; visibility: string; status: string }, user: User): boolean {
  if (user.role === 'admin') return true;
  if (row.owner_id === user.id) return true;
  return row.visibility === 'public' && row.status === 'published';
}

const FAVORITE_JOIN = `LEFT JOIN style_favorites f ON f.profile_id = p.id AND f.user_id = ?`;

/** 广场：仅公开且审核通过的画像 */
export function listPublicStyleProfiles(userId?: number): StyleProfileView[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT p.*, ${SAMPLE_COUNT_SQL}, u.name AS owner_name, ${userId ? 'f.id AS favorited' : '0 AS favorited'}
       FROM style_profiles p LEFT JOIN users u ON u.id = p.owner_id ${userId ? FAVORITE_JOIN : ''}
       WHERE p.visibility = 'public' AND p.status = 'published'
       ORDER BY p.usage_count DESC, p.id DESC LIMIT 200`
    )
    .all(...(userId ? [userId] : [])) as StyleRow[];
  return rows.map(rowToView);
}

export function listMyStyleProfiles(ownerId: number): StyleProfileView[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT p.*, ${SAMPLE_COUNT_SQL}, u.name AS owner_name, f.id AS favorited
       FROM style_profiles p LEFT JOIN users u ON u.id = p.owner_id
       ${FAVORITE_JOIN}
       WHERE p.owner_id = ? ORDER BY p.id DESC LIMIT 200`
    )
    .all(ownerId, ownerId) as StyleRow[];
  return rows.map(rowToView);
}

/** 我的收藏：自己的画像或已发布公开画像，避免公开后又被下架的内容继续露出 */
export function listFavoriteStyleProfiles(userId: number): StyleProfileView[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT p.*, ${SAMPLE_COUNT_SQL}, u.name AS owner_name, 1 AS favorited
       FROM style_favorites f JOIN style_profiles p ON p.id = f.profile_id
       LEFT JOIN users u ON u.id = p.owner_id
       WHERE f.user_id = ? AND (p.owner_id = ? OR (p.visibility = 'public' AND p.status = 'published'))
       ORDER BY f.id DESC LIMIT 200`
    )
    .all(userId, userId) as StyleRow[];
  return rows.map(rowToView);
}

export function getStyleProfileRow(id: number) {
  return getDb().prepare(`SELECT * FROM style_profiles WHERE id = ?`).get(id) as StyleRow | undefined;
}

/** 供编辑页/预览使用：越权直接抛错，调用方不需要自己再判一次 */
export function getStyleProfileForUser(id: number, user: User): StyleProfileView {
  const row = getStyleProfileRow(id);
  if (!row) throw new Error('文风画像不存在');
  if (!canViewStyleProfile(row, user)) throw new Error('无权访问该文风画像');
  return rowToView(row);
}

export function listPendingStyleProfiles(): StyleProfileView[] {
  const rows = getDb()
    .prepare(
      `SELECT p.*, ${SAMPLE_COUNT_SQL}, u.name AS owner_name, 0 AS favorited
       FROM style_profiles p LEFT JOIN users u ON u.id = p.owner_id
       WHERE p.status = 'pending' ORDER BY p.id ASC LIMIT 200`
    )
    .all() as StyleRow[];
  return rows.map(rowToView);
}

export function listPublishedStyleProfilesAdmin(): StyleProfileView[] {
  const rows = getDb()
    .prepare(
      `SELECT p.*, ${SAMPLE_COUNT_SQL}, u.name AS owner_name, 0 AS favorited
       FROM style_profiles p LEFT JOIN users u ON u.id = p.owner_id
       WHERE p.visibility = 'public' AND p.status = 'published' ORDER BY p.usage_count DESC, p.id DESC LIMIT 200`
    )
    .all() as StyleRow[];
  return rows.map(rowToView);
}

/** 可挂载文风的作品：自己拥有的 + 被授权为编辑的 */
export function listEditableWorks(user: User): { id: number; title: string }[] {
  const db = getDb();
  if (user.role === 'admin') {
    return db.prepare(`SELECT id, title FROM works ORDER BY updated_at DESC LIMIT 200`).all() as { id: number; title: string }[];
  }
  return db
    .prepare(
      `SELECT w.id, w.title FROM works w
       WHERE w.user_id = ?
          OR EXISTS (SELECT 1 FROM work_members m WHERE m.work_id = w.id AND m.user_id = ? AND m.role <> 'viewer')
       ORDER BY w.updated_at DESC LIMIT 200`
    )
    .all(user.id, user.id) as { id: number; title: string }[];
}

/* ---------------------------------- 写操作 ---------------------------------- */

function audit(userId: number | null, action: string, detail: string) {
  getDb().prepare(`INSERT INTO audits (user_id, action, detail) VALUES (?, ?, ?)`).run(userId, action, detail);
}

export function createStyleProfile(ownerId: number, input: StyleProfileInput): StyleProfileView {
  const name = input.name.trim().slice(0, 60);
  if (!name) throw new Error('请先给文风画像命名');
  const instruction = input.instruction.trim().slice(0, 600);
  if (!instruction) throw new Error('文风画像缺少写作指令，不能保存');
  const db = getDb();
  const tx = db.transaction(() => {
    const res = db
      .prepare(
        `INSERT INTO style_profiles (owner_id, name, intro, source_type, source_meta, stats, profile, instruction, examples)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        ownerId,
        name,
        (input.intro || '').trim().slice(0, 240),
        input.sourceType,
        JSON.stringify({
          ...(input.sourceMeta || {}),
          // 蒸馏初版快照：后续编辑可一键回到这里，不再依赖模型原始返回
          distilled: {
            instruction,
            examples: input.examples.slice(0, 5),
            genres: input.profile.genres,
            tones: input.profile.tones,
            subjects: input.profile.subjects,
          },
        }),
        JSON.stringify(input.stats),
        JSON.stringify({ ...input.profile, instruction }),
        instruction,
        JSON.stringify(input.examples.slice(0, 5))
      );
    const id = Number(res.lastInsertRowid);
    const ins = db.prepare(
      `INSERT INTO style_profile_samples (profile_id, idx, title, content, chars) VALUES (?, ?, ?, ?, ?)`
    );
    (input.samples || []).forEach((s, i) =>
      ins.run(id, i, (s.title || `样本 ${i + 1}`).slice(0, 80), s.content, s.content.replace(/\s/g, '').length)
    );
    return id;
  });
  const id = tx();
  audit(ownerId, '创建文风画像', `#${id} ${name}`);
  return rowToView(getStyleProfileRow(id)!);
}

export interface StyleProfilePatch {
  name?: string;
  intro?: string;
  genres?: string[];
  tones?: string[];
  subjects?: string[];
  instruction?: string;
  examples?: StyleExample[];
  profile?: StyleProfileData;
}

export function updateStyleProfile(id: number, user: User, patch: StyleProfilePatch): StyleProfileView {
  const row = getStyleProfileRow(id);
  if (!row) throw new Error('文风画像不存在');
  if (row.owner_id !== user.id && user.role !== 'admin') throw new Error('只能编辑自己的文风画像');
  const sets: string[] = [];
  const vals: unknown[] = [];
  if (patch.name !== undefined) {
    const name = patch.name.trim().slice(0, 60);
    if (!name) throw new Error('名称不能为空');
    sets.push('name = ?');
    vals.push(name);
  }
  if (patch.intro !== undefined) {
    sets.push('intro = ?');
    vals.push(patch.intro.trim().slice(0, 240));
  }
  if (patch.instruction !== undefined) {
    const instruction = patch.instruction.trim().slice(0, 600);
    if (!instruction) throw new Error('写作指令不能为空');
    sets.push('instruction = ?');
    vals.push(instruction);
  }
  const cleanExamples = patch.examples !== undefined ? normalizeExamples(patch.examples) : undefined;
  if (cleanExamples !== undefined) {
    sets.push('examples = ?');
    vals.push(JSON.stringify(cleanExamples));
  }
  if (patch.profile !== undefined) {
    sets.push('profile = ?');
    vals.push(
      JSON.stringify({
        ...patch.profile,
        genres: patch.genres ?? patch.profile.genres,
        tones: patch.tones ?? patch.profile.tones,
        subjects: patch.subjects ?? patch.profile.subjects,
        examples: cleanExamples ?? patch.profile.examples,
      })
    );
  } else if (patch.genres !== undefined || patch.tones !== undefined || patch.subjects !== undefined || cleanExamples !== undefined) {
    const prev = parseJSONSafe<StyleProfileData>(row.profile, emptyProfile());
    sets.push('profile = ?');
    vals.push(
      JSON.stringify({
        ...prev,
        genres: patch.genres ?? prev.genres,
        tones: patch.tones ?? prev.tones,
        subjects: patch.subjects ?? prev.subjects,
        examples: cleanExamples ?? prev.examples,
      })
    );
  }
  if (!sets.length) return rowToView(row);
  // 已上架画像改动了正文内容/标签后必须重新送审，避免先审后发被编辑绕过
  const contentChanged =
    patch.instruction !== undefined ||
    patch.profile !== undefined ||
    patch.genres !== undefined ||
    patch.tones !== undefined ||
    patch.subjects !== undefined ||
    patch.examples !== undefined;
  if (contentChanged && row.status === 'published') {
    sets.push(`status = 'pending'`, `review_note = ''`, `reviewed_by = NULL`, `reviewed_at = NULL`);
  }
  sets.push(`updated_at = datetime('now','localtime')`);
  getDb()
    .prepare(`UPDATE style_profiles SET ${sets.join(', ')} WHERE id = ?`)
    .run(...vals, id);
  audit(user.id, '编辑文风画像', `#${id}${contentChanged && row.status === 'published' ? '（已重新送审）' : ''}`);
  return rowToView(getStyleProfileRow(id)!);
}

export function deleteStyleProfile(id: number, user: User): void {
  const row = getStyleProfileRow(id);
  if (!row) throw new Error('文风画像不存在');
  if (row.owner_id !== user.id && user.role !== 'admin') throw new Error('只能删除自己的文风画像');
  getDb().prepare(`DELETE FROM style_profiles WHERE id = ?`).run(id);
  audit(user.id, '删除文风画像', `#${id} ${row.name}`);
}

/** 发布自己的画风：先进入待审，管理员通过后才出现在广场 */
export function submitStyleProfileForReview(id: number, user: User): StyleProfileView {
  const row = getStyleProfileRow(id);
  if (!row) throw new Error('文风画像不存在');
  if (row.owner_id !== user.id && user.role !== 'admin') throw new Error('只能发布自己的文风画像');
  if (!row.instruction.trim()) throw new Error('画像缺少写作指令，不能发布');
  if (row.owner_id !== user.id) throw new Error('管理员不能代替作者提交审核');
  getDb()
    .prepare(
      `UPDATE style_profiles SET visibility = 'public', status = 'pending', review_note = '',
         reviewed_by = NULL, reviewed_at = NULL, updated_at = datetime('now','localtime') WHERE id = ?`
    )
    .run(id);
  audit(user.id, '提交文风审核', `#${id} ${row.name}`);
  return rowToView(getStyleProfileRow(id)!);
}

export function unpublishStyleProfile(id: number, user: User): StyleProfileView {
  const row = getStyleProfileRow(id);
  if (!row) throw new Error('文风画像不存在');
  if (row.owner_id !== user.id && user.role !== 'admin') throw new Error('只能撤回自己的文风画像');
  getDb()
    .prepare(
      `UPDATE style_profiles SET visibility = 'private', status = 'draft', updated_at = datetime('now','localtime') WHERE id = ?`
    )
    .run(id);
  audit(user.id, '撤回文风画像', `#${id} ${row.name}`);
  return rowToView(getStyleProfileRow(id)!);
}

/** 审核：approve → published；reject 必须写原因；hide 用于已发布内容下架 */
export function reviewStyleProfile(
  id: number,
  admin: User,
  decision: 'approve' | 'reject' | 'hide',
  note = ''
): StyleProfileView {
  if (admin.role !== 'admin') throw new Error('仅管理员可审核文风画像');
  const row = getStyleProfileRow(id);
  if (!row) throw new Error('文风画像不存在');
  const cleanNote = note.trim().slice(0, 300);
  if (decision === 'reject' && !cleanNote) throw new Error('拒绝时请填写原因');
  const status = decision === 'approve' ? 'published' : decision === 'reject' ? 'rejected' : 'hidden';
  const db = getDb();
  const tx = db.transaction(() => {
    db.prepare(
      `UPDATE style_profiles SET status = ?, visibility = ?, review_note = ?, reviewed_by = ?,
         reviewed_at = datetime('now','localtime'), updated_at = datetime('now','localtime') WHERE id = ?`
    ).run(status, decision === 'approve' ? 'public' : row.visibility, cleanNote, admin.id, id);
    // 驳回/下架直接解绑：保存记录无法区分「审核停用」与「作者手动取消」，
    // 重新上架若自动恢复会带来意外的文风切换，因此让作者重新确认应用。
    if (decision !== 'approve') {
      db.prepare(`DELETE FROM work_style_profiles WHERE profile_id = ?`).run(id);
    }
  });
  tx();
  audit(admin.id, decision === 'approve' ? '文风审核通过' : decision === 'reject' ? '文风审核拒绝' : '文风下架', `#${id} ${row.name}${cleanNote ? `｜${cleanNote}` : ''}`);
  return rowToView(getStyleProfileRow(id)!);
}

export function toggleStyleFavorite(profileId: number, user: User): boolean {
  const row = getStyleProfileRow(profileId);
  if (!row) throw new Error('文风画像不存在');
  if (!canViewStyleProfile(row, user)) throw new Error('无权访问该文风画像');
  const db = getDb();
  const existing = db
    .prepare(`SELECT id FROM style_favorites WHERE user_id = ? AND profile_id = ?`)
    .get(user.id, profileId) as { id: number } | undefined;
  if (existing) {
    db.prepare(`DELETE FROM style_favorites WHERE id = ?`).run(existing.id);
    return false;
  }
  db.prepare(`INSERT OR IGNORE INTO style_favorites (user_id, profile_id) VALUES (?, ?)`).run(user.id, profileId);
  return true;
}

/** 应用：同一作品只保留一条 active；viewer 不能改 */
export function applyStyleProfileToWork(workId: number, profileId: number, user: User) {
  const role = workRoleFor(workId, user);
  if (!role) throw new Error('无权访问该作品');
  if (role !== 'owner' && role !== 'editor') throw new Error(role === 'reviewer' ? '审阅成员不能修改文风画像' : '只读成员不能修改文风画像');
  const row = getStyleProfileRow(profileId);
  if (!row) throw new Error('文风画像不存在');
  if (!canViewStyleProfile(row, user)) throw new Error('无权访问该文风画像');
  const db = getDb();
  const tx = db.transaction(() => {
    const active = db
      .prepare(`SELECT profile_id FROM work_style_profiles WHERE work_id = ? AND active = 1`)
      .get(workId) as { profile_id: number } | undefined;
    db.prepare(`UPDATE work_style_profiles SET active = 0 WHERE work_id = ?`).run(workId);
    db.prepare(
      `INSERT INTO work_style_profiles (work_id, profile_id, active) VALUES (?, ?, 1)
       ON CONFLICT(work_id, profile_id) DO UPDATE SET active = 1`
    ).run(workId, profileId);
    if (!active || active.profile_id !== profileId) {
      db.prepare(`UPDATE style_profiles SET usage_count = usage_count + 1 WHERE id = ?`).run(profileId);
    }
  });
  tx();
  audit(user.id, '应用文风画像', `work#${workId} ← profile#${profileId} ${row.name}`);
  return true;
}

export function clearWorkStyleProfile(workId: number, user: User) {
  const role = workRoleFor(workId, user);
  if (!role) throw new Error('无权访问该作品');
  if (role !== 'owner' && role !== 'editor') throw new Error(role === 'reviewer' ? '审阅成员不能修改文风画像' : '只读成员不能修改文风画像');
  getDb().prepare(`UPDATE work_style_profiles SET active = 0 WHERE work_id = ?`).run(workId);
  audit(user.id, '取消应用文风画像', `work#${workId}`);
}

/**
 * 章节生成注入用：只返回 active 且当前仍可用的画像。
 * 公开画像必须处于已发布；作者私有的画像仅排除被驳回/下架的状态。
 */
export function activeStyleProfileForWork(workId: number): { id: number; name: string; instruction: string } | null {
  const row = getDb()
    .prepare(
      `SELECT p.id, p.name, p.instruction FROM work_style_profiles w
       JOIN style_profiles p ON p.id = w.profile_id
       WHERE w.work_id = ? AND w.active = 1
         AND (
           (p.visibility = 'public' AND p.status = 'published')
           OR (p.visibility = 'private' AND p.status NOT IN ('rejected', 'hidden'))
         )
       ORDER BY w.id DESC LIMIT 1`
    )
    .get(workId) as { id: number; name: string; instruction: string } | undefined;
  if (!row) return null;
  return { id: row.id, name: row.name, instruction: row.instruction || '' };
}

/**
 * 蒸馏计费前置校验：价目不存在/禁用或 task 模式单价为 0 时明确报错，绝不按 0 计费。
 */
export function assertStyleDistillPriced(): void {
  const task = getTaskPrice('style.distill');
  if (!task) throw new Error('文风蒸馏计费项未配置，请联系管理员在任务价目表中启用 style.distill');
  if (task.pricing_mode === 'task' && task.points <= 0) {
    throw new Error('文风蒸馏计费项价格未配置（当前积分单价为 0），请管理员在任务价目表中设置后再使用');
  }
}
