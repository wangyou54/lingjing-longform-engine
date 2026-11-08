import type Database from 'better-sqlite3';
import { getDb } from './db';
import { MODEL_PICKER_ORDER_SQL, MODEL_USABLE_SQL, MODEL_PRICED_SQL } from './billing';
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
  /** 驳回后重提的次数；0 表示从未重提 */
  resubmit_count: number;
  /** 上一版（被驳回时）的 SKILL.md 正文，审核端用于查看改动 */
  previous_content: string;
  /** 上一版被驳回的原因，重提后仍保留给审核端 */
  previous_review_note: string;
  resubmitted_at: string | null;
  created_at: string;
}

function rowToSkill(row: any, withContent = true, withFileContent = withContent): SkillRecord {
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
        if (!Array.isArray(v)) return [];
        // 列表场景只保留文件清单与体积；正文按需在详情页单独读取，避免列表一次性传输上百 KB
        return withFileContent ? v : v.map((f: any) => ({ path: f.path, size: f.size }));
      } catch {
        return [];
      }
    })(),
    file_count: row.file_count || 0,
    total_bytes: row.total_bytes || 0,
    usage_count: row.usage_count || 0,
    status: row.status,
    review_note: row.review_note || '',
    resubmit_count: row.resubmit_count || 0,
    previous_content: row.previous_content || '',
    previous_review_note: row.previous_review_note || '',
    resubmitted_at: row.resubmitted_at ?? null,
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
              files, file_count, total_bytes, usage_count, status, resubmit_count, previous_review_note,
              resubmitted_at, created_at
       FROM skills WHERE status = 'pending' ORDER BY resubmitted_at DESC, created_at ASC`
    )
    .all() as any[];
  // 审核页要预览包内文件正文，保留 files.content
  return rows.map((r) => rowToSkill(r, false, true));
}

/** 我上传的技能（含待审与被拒），让作者知道卡在哪 */
export function listMySubmissions(ownerId: number): SkillRecord[] {
  const rows = getDb()
    .prepare(
      `SELECT id, key, name, version, description, category, tags, author_name, source,
              files, file_count, total_bytes, usage_count, status, review_note,
              resubmit_count, previous_review_note, resubmitted_at, created_at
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

export interface SkillInjectionEntry {
  key: string;
  name: string;
  status: string;
  sourceChars: number;
  injectedChars: number;
  truncated: boolean;
  /** 未注入时的人类可读原因；已注入则为空 */
  reason: string;
}

/** 生成时真实注入了什么：给前端「本次生效技能」证据，而不是只显示『已挂载』 */
export interface SkillInjectionReport {
  entries: SkillInjectionEntry[];
  injected: { key: string; name: string; chars: number; truncated: boolean }[];
  totalChars: number;
  perSkillLimit: number;
  totalLimit: number;
}

/**
 * 拼装技能块并同时返回逐条明细。
 * 技能正文以「专项技能约束」追加进提示词；未上架、正文为空、总预算用尽都会记录原因。
 */
export function skillBlockReport(keys: string[]): { text: string; report: SkillInjectionReport } {
  const report: SkillInjectionReport = {
    entries: [],
    injected: [],
    totalChars: 0,
    perSkillLimit: PER_SKILL_LIMIT,
    totalLimit: TOTAL_LIMIT,
  };
  if (!keys.length) return { text: '', report };

  const db = getDb();
  const placeholders = keys.map(() => '?').join(',');
  const rows = db
    .prepare(`SELECT key, name, content, status FROM skills WHERE key IN (${placeholders})`)
    .all(...keys) as { key: string; name: string; content: string; status: string }[];

  let used = 0;
  const parts: string[] = [];
  for (const key of keys) {
    const r = rows.find((x) => x.key === key);
    if (!r) {
      report.entries.push({
        key,
        name: key,
        status: 'missing',
        sourceChars: 0,
        injectedChars: 0,
        truncated: false,
        reason: '技能不存在或已被删除',
      });
      continue;
    }
    const body = stripFrontmatter(r.content || '').replace(/\n{3,}/g, '\n\n');
    if (r.status !== 'published') {
      report.entries.push({
        key,
        name: r.name,
        status: r.status,
        sourceChars: body.length,
        injectedChars: 0,
        truncated: false,
        reason: '尚未上架，不会进入生成提示词',
      });
      continue;
    }
    if (!body) {
      report.entries.push({
        key,
        name: r.name,
        status: r.status,
        sourceChars: 0,
        injectedChars: 0,
        truncated: false,
        reason: 'SKILL.md 正文为空，挂载后不会生效',
      });
      continue;
    }
    const room = TOTAL_LIMIT - used;
    if (room < 120) {
      report.entries.push({
        key,
        name: r.name,
        status: r.status,
        sourceChars: body.length,
        injectedChars: 0,
        truncated: false,
        reason: `总预算 ${TOTAL_LIMIT} 字已用尽，未能注入`,
      });
      continue;
    }
    const slice = body.slice(0, Math.min(PER_SKILL_LIMIT, room));
    parts.push(`- 【${r.name}】${slice}${slice.length < body.length ? '…' : ''}`);
    used += slice.length;
    const truncated = slice.length < body.length;
    report.entries.push({
      key,
      name: r.name,
      status: r.status,
      sourceChars: body.length,
      injectedChars: slice.length,
      truncated,
      reason: truncated ? `已截断：正文 ${body.length} 字，仅注入 ${slice.length} 字` : '',
    });
    report.injected.push({ key, name: r.name, chars: slice.length, truncated });
  }
  report.totalChars = used;
  const text = parts.length ? `【专项技能约束】\n${parts.join('\n')}` : '';
  return { text, report };
}

/**
 * 生成注入文本。
 * 技能包的价值在方法论，但整份 SKILL.md + references 动辄上千字，
 * 全量塞进每章 prompt 会让上下文预算被挤占，因此单条截断、总量封顶。
 */
export function skillBlockFor(keys: string[]): string {
  return skillBlockReport(keys).text;
}

/**
 * 技能可用性自检：广场详情页用它回答三件事——
 * 1) 正文能不能注入、会占多少字；2) 包内文件是否真的读到了文本；3) 哪些模型能用、为什么不能用。
 * 技能以提示词追加实现，不依赖工具调用，因此所有可用文本模型都支持；图像模型不参与文本生成。
 */
export interface SkillAvailability {
  status: string;
  available: boolean;
  sourceChars: number;
  injectedChars: number;
  truncated: boolean;
  perSkillLimit: number;
  totalLimit: number;
  textModels: { id: number; label: string }[];
  modelStats: { usable: number; disabled: number; unpriced: number };
  files: { path: string; size: number; readable: boolean; previewChars: number }[];
  readableFiles: number;
  binaryFiles: number;
  blockers: string[];
}

export function skillAvailability(skill: SkillRecord): SkillAvailability {
  const entry = skillBlockReport([skill.key]).report.entries[0];
  const db = getDb();
  const models = db
    .prepare(`SELECT id, label FROM models WHERE ${MODEL_USABLE_SQL} AND kind = 'text' ORDER BY ${MODEL_PICKER_ORDER_SQL}`)
    .all() as { id: number; label: string }[];
  const counts = db
    .prepare(
      `SELECT
         SUM(CASE WHEN ${MODEL_USABLE_SQL} THEN 1 ELSE 0 END) AS usable,
         SUM(CASE WHEN status != 'active' OR enabled != 1 THEN 1 ELSE 0 END) AS disabled,
         SUM(CASE WHEN status = 'active' AND enabled = 1 AND NOT (${MODEL_PRICED_SQL}) THEN 1 ELSE 0 END) AS unpriced
       FROM models WHERE kind = 'text'`
    )
    .get() as { usable: number | null; disabled: number | null; unpriced: number | null };
  const modelStats = {
    usable: models.length,
    disabled: counts.disabled || 0,
    unpriced: counts.unpriced || 0,
  };
  const files = skill.files.map((f) => {
    const readable = typeof f.content === 'string' && f.content.length > 0;
    return {
      path: f.path,
      size: f.size,
      readable,
      previewChars: readable ? (f.content as string).length : 0,
    };
  });
  const blockers: string[] = [];
  if (skill.status !== 'published') {
    blockers.push('当前状态不是「已上架」，通过审核后才会进入生成提示词');
  }
  if (!entry || entry.sourceChars === 0) {
    blockers.push('SKILL.md 正文为空（缺少可注入的方法论内容）');
  } else if (entry.injectedChars === 0) {
    blockers.push(`本次未能注入：${entry.reason}`);
  }
  if (modelStats.usable === 0) {
    blockers.push(
      `当前没有可用文本模型（${modelStats.disabled} 个未启用/下线、${modelStats.unpriced} 个缺价），技能无法在生成中生效`
    );
  }
  return {
    status: skill.status,
    available: blockers.length === 0,
    sourceChars: entry?.sourceChars || 0,
    injectedChars: entry?.injectedChars || 0,
    truncated: entry?.truncated || false,
    perSkillLimit: PER_SKILL_LIMIT,
    totalLimit: TOTAL_LIMIT,
    textModels: models,
    modelStats,
    files,
    readableFiles: files.filter((f) => f.readable).length,
    binaryFiles: files.filter((f) => !f.readable).length,
    blockers,
  };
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

const MAX_RESUBMIT_BODY = 20000;

export interface SkillResubmitInput {
  content: string;
  description?: string;
}

export interface SkillResubmitResult {
  key: string;
  name: string;
  version: string;
  resubmitCount: number;
  sourceChars: number;
}

/**
 * 驳回后重提：作者在原技能上改正文，而不是另传一个同 key 的新版本。
 * 旧正文与驳回原因会保留在 previous_* 字段，重提后重新进入待审队列。
 */
export function applySkillResubmit(
  db: Database.Database,
  key: string,
  ownerId: number,
  input: SkillResubmitInput
): SkillResubmitResult {
  const row = db
    .prepare(
      `SELECT id, key, name, version, description, content, status, source, owner_id, review_note, resubmit_count
       FROM skills WHERE key = ?`
    )
    .get(key) as
    | {
        id: number;
        key: string;
        name: string;
        version: string;
        description: string;
        content: string;
        status: string;
        source: string;
        owner_id: number | null;
        review_note: string;
        resubmit_count: number;
      }
    | undefined;
  if (!row) throw new Error('技能包不存在或已被删除');
  if (row.source === 'builtin') throw new Error('内置技能由官方维护，不能重提');
  if (row.owner_id !== ownerId) throw new Error('只能重提自己上传的技能包');
  if (row.status !== 'rejected') {
    throw new Error(
      row.status === 'published'
        ? '技能已上架，无需重提；如需修改请先联系管理员下架'
        : '只有被驳回的技能才能重新提交，待审核中的请等待审核结果'
    );
  }

  const content = String(input.content || '').trim();
  if (!content) throw new Error('SKILL.md 正文不能为空');
  if (content.length > MAX_RESUBMIT_BODY) {
    throw new Error(`正文 ${content.length} 字，超过 ${MAX_RESUBMIT_BODY} 字上限，请精简后再提交`);
  }
  const description = input.description === undefined ? row.description : String(input.description).trim().slice(0, 600);

  db.prepare(
    `UPDATE skills SET description = ?, content = ?, status = 'pending', review_note = '',
       reviewed_by = NULL, reviewed_at = NULL, previous_content = ?, previous_review_note = ?,
       resubmit_count = resubmit_count + 1, resubmitted_at = datetime('now','localtime'),
       updated_at = datetime('now','localtime')
     WHERE id = ?`
  ).run(description, content, row.content || '', row.review_note || '', row.id);

  return {
    key: row.key,
    name: row.name,
    version: row.version,
    resubmitCount: (row.resubmit_count || 0) + 1,
    sourceChars: content.length,
  };
}
