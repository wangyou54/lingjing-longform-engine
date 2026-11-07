import type Database from 'better-sqlite3';
import { getDb } from './db';
import { BUILTIN_SKILLS } from './skills-data';

/**
 * 技能包：一份 SKILL.md 作为「方法论正文」注入生成提示词，
 * 附带若干参考资料（references/、scripts/）供广场详情页浏览。
 *
 * 内置技能与上传技能共用一张 skills 表，只有 source 不同（builtin / upload）。
 */

export interface SkillDef {
  key: string;
  name: string;
  desc: string;
  tag: string;
  instruction: string;
}

/** 内置技能常量：保留给 seed 与后端校验，运行时以数据库为准 */
export const SKILLS: SkillDef[] = BUILTIN_SKILLS.map((s) => ({
  key: s.key,
  name: s.name,
  desc: s.desc,
  tag: s.tag,
  instruction: s.instruction,
}));

export const SKILL_KEYS = SKILLS.map((s) => s.key);

export interface SkillRecord {
  id: number;
  key: string;
  name: string;
  version: string;
  description: string;
  category: string;
  tags: string[];
  author_name: string;
  source: 'builtin' | 'upload';
  owner_id: number | null;
  content: string;
  files: { path: string; size: number; content?: string }[];
  file_count: number;
  total_bytes: number;
  usage_count: number;
  status: string;
  review_note?: string;
  created_at: string;
}

function rowToSkill(row: any, withContent = true): SkillRecord {
  return {
    id: row.id,
    key: row.key,
    name: row.name,
    version: row.version,
    description: row.description,
    category: row.category,
    tags: (() => {
      try {
        const v = JSON.parse(row.tags || '[]');
        return Array.isArray(v) ? v.map(String) : [];
      } catch {
        return [];
      }
    })(),
    author_name: row.author_name,
    source: row.source,
    owner_id: row.owner_id ?? null,
    content: withContent ? row.content || '' : '',
    files: (() => {
      try {
        const v = JSON.parse(row.files || '[]');
        return Array.isArray(v) ? v : [];
      } catch {
        return [];
      }
    })(),
    file_count: row.file_count || 0,
    total_bytes: row.total_bytes || 0,
    usage_count: row.usage_count || 0,
    status: row.status,
    created_at: row.created_at,
  };
}

/** 广场列表：不返回 SKILL.md 正文，避免列表页一次拉几百 KB */
export function listSkills(): SkillRecord[] {
  const rows = getDb()
    .prepare(
      `SELECT id, key, name, version, description, category, tags, author_name, source,
              files, file_count, total_bytes, usage_count, status, created_at
       FROM skills WHERE status = 'published'
       ORDER BY (source = 'builtin') DESC, usage_count DESC, id ASC`
    )
    .all() as any[];
  return rows.map((r) => rowToSkill(r, false));
}

export function getSkill(key: string): SkillRecord | null {
  const row = getDb().prepare(`SELECT * FROM skills WHERE key = ? AND status = 'published'`).get(key) as any;
  return row ? rowToSkill(row) : null;
}

/** 不限状态读取：审核页与「我的提交」要用，调用方必须自己校验权限 */
export function getSkillAnyStatus(key: string): SkillRecord | null {
  const row = getDb().prepare(`SELECT * FROM skills WHERE key = ?`).get(key) as any;
  return row ? rowToSkill(row) : null;
}

/** 待审队列：管理员用 */
export function listPendingSkills(): SkillRecord[] {
  const rows = getDb()
    .prepare(
      `SELECT id, key, name, version, description, category, tags, author_name, source,
              files, file_count, total_bytes, usage_count, status, created_at
       FROM skills WHERE status = 'pending' ORDER BY created_at ASC`
    )
    .all() as any[];
  return rows.map((r) => rowToSkill(r, false));
}

/** 我上传的技能（含待审与被拒），让作者知道卡在哪 */
export function listMySubmissions(ownerId: number): SkillRecord[] {
  const rows = getDb()
    .prepare(
      `SELECT id, key, name, version, description, category, tags, author_name, source,
              files, file_count, total_bytes, usage_count, status, review_note, created_at
       FROM skills WHERE owner_id = ? AND source = 'upload' ORDER BY id DESC LIMIT 50`
    )
    .all(ownerId) as any[];
  return rows.map((r) => ({ ...rowToSkill(r, false), review_note: r.review_note || '' }));
}

/** 去掉 YAML frontmatter，只留正文 */
function stripFrontmatter(md: string): string {
  const text = (md || '').trim();
  if (!text.startsWith('---')) return text;
  const end = text.indexOf('\n---', 3);
  if (end < 0) return text;
  return text.slice(end + 4).trim();
}

const PER_SKILL_LIMIT = 2000;
const TOTAL_LIMIT = 6000;

/**
 * 生成注入文本。
 * 技能包的价值在方法论，但整份 SKILL.md + references 动辄上千字，
 * 全量塞进每章 prompt 会让上下文预算被挤占，因此单条截断、总量封顶。
 */
export function skillBlockFor(keys: string[]): string {
  if (!keys.length) return '';
  const db = getDb();
  const placeholders = keys.map(() => '?').join(',');
  const rows = db
    .prepare(`SELECT key, name, content FROM skills WHERE key IN (${placeholders}) AND status = 'published'`)
    .all(...keys) as { key: string; name: string; content: string }[];
  if (!rows.length) return '';

  // 按传入顺序输出，保证 prompt 稳定、便于命中缓存
  const ordered = keys.map((k) => rows.find((r) => r.key === k)).filter(Boolean) as typeof rows;

  let used = 0;
  const parts: string[] = [];
  for (const r of ordered) {
    const body = stripFrontmatter(r.content || '').replace(/\n{3,}/g, '\n\n');
    if (!body) continue;
    const room = TOTAL_LIMIT - used;
    if (room < 120) break;
    const slice = body.slice(0, Math.min(PER_SKILL_LIMIT, room));
    parts.push(`- 【${r.name}】${slice}${slice.length < body.length ? '…' : ''}`);
    used += slice.length;
  }
  if (!parts.length) return '';
  return `【专项技能约束】\n${parts.join('\n')}`;
}

export type SkillReviewDecision = 'approve' | 'reject';

export interface SkillReviewResult {
  key: string;
  status: 'published' | 'rejected';
  note: string;
}

/**
 * 管理端审核流转：通过→上架；驳回→必须填写原因，并保留给作者看。
 * 提取成纯函数便于测试状态机，服务端动作只负责权限与审计。
 */
export function applySkillReview(
  db: Database.Database,
  key: string,
  decision: SkillReviewDecision,
  note: string,
  reviewerId: number
): SkillReviewResult {
  const row = db.prepare(`SELECT id, key, status FROM skills WHERE key = ?`).get(key) as
    | { id: number; key: string; status: string }
    | undefined;
  if (!row) throw new Error('技能包不存在或已被删除');
  const reason = String(note || '').trim().slice(0, 300);
  if (decision === 'reject' && !reason) throw new Error('驳回必须填写原因，作者会看到这段说明');

  const status: SkillReviewResult['status'] = decision === 'approve' ? 'published' : 'rejected';
  db.prepare(
    `UPDATE skills SET status = ?, review_note = ?, reviewed_by = ?, reviewed_at = datetime('now','localtime'),
       updated_at = datetime('now','localtime')
     WHERE id = ?`
  ).run(status, decision === 'reject' ? reason : '', reviewerId, row.id);
  return { key: row.key, status, note: decision === 'reject' ? reason : '' };
}
