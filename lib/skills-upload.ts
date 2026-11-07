import type Database from 'better-sqlite3';
import { buildSkillPackage, parseFrontmatter, readZip, slugify, type SkillPackage } from './skill-package';

/**
 * 技能包上传：文件类型/大小校验、包内结构校验、同名同版本检测与覆盖/新版本写入。
 *
 * 这里只做「解析 + 校验 + 落库」，不处理 HTTP 与身份，便于测试。
 * 失败一律抛 SkillUploadError：调用方据此返回可操作提示，且不会产生任何数据库写入。
 */

export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
const MAX_FILE_PREVIEW = 60 * 1024;
const MAX_TOTAL_PREVIEW = 2 * 1024 * 1024;
const MAX_SKILL_NAME = 60;
const MAX_SKILL_VERSION = 20;

export type UploadMode = 'upload' | 'overwrite' | 'new-version';

export class SkillUploadError extends Error {
  code: string;
  status: number;
  detail: Record<string, unknown>;

  constructor(code: string, message: string, status = 400, detail: Record<string, unknown> = {}) {
    super(message);
    this.name = 'SkillUploadError';
    this.code = code;
    this.status = status;
    this.detail = detail;
  }
}

export interface ParsedSkillUpload {
  name: string;
  version: string;
  description: string;
  skillMd: string;
  files: { path: string; size: number; content?: string }[];
  totalBytes: number;
}

export interface UploadActor {
  id: number;
  name?: string | null;
  role?: string;
}

export interface DuplicateSkill {
  id: number;
  key: string;
  name: string;
  version: string;
  status: string;
  source: string;
  owner_id: number | null;
}

export interface SaveUploadOptions {
  mode?: UploadMode;
  existingKey?: string;
}

export interface SaveUploadResult {
  key: string;
  name: string;
  version: string;
  status: 'pending';
  fileCount: number;
  totalBytes: number;
  overwritten: boolean;
  autoBumped: boolean;
}

/** 上传入口只接受 zip；扩展名与 zip 结构双重校验，避免把其他压缩格式当技能包 */
export function validateUploadFileName(fileName: string): void {
  if (!/\.zip$/i.test(String(fileName || '').trim())) {
    throw new SkillUploadError(
      'BAD_TYPE',
      `只支持 .zip 技能包（当前文件：${fileName || '未命名'}）。请把 SKILL.md 与参考资料打包成 zip 后再上传。`,
      400
    );
  }
}

export function validateUploadSize(bytes: number): void {
  if (!bytes) throw new SkillUploadError('EMPTY_FILE', '上传文件为空，请选择有效的 zip 技能包。', 400);
  if (bytes > MAX_UPLOAD_BYTES) {
    throw new SkillUploadError(
      'TOO_LARGE',
      `压缩包 ${(bytes / 1024 / 1024).toFixed(1)}MB，超过 ${MAX_UPLOAD_BYTES / 1024 / 1024}MB 上限。请删除大文件或压缩后重试。`,
      413
    );
  }
}

function fieldExample(field: string): string {
  if (field === 'name') return 'name: 你的技能名';
  if (field === 'version') return 'version: 1.0.0';
  return 'description: 一句话说明技能用途';
}

/** 解析 zip 并校验 SKILL.md 清单字段；所有错误都指到具体文件与字段 */
export function parseSkillUpload(buffer: Buffer): ParsedSkillUpload {
  let pkg: SkillPackage;
  try {
    pkg = buildSkillPackage(readZip(buffer));
  } catch (e) {
    throw new SkillUploadError('BAD_ARCHIVE', e instanceof Error ? e.message : '压缩包解析失败', 400);
  }

  const fm = parseFrontmatter(pkg.skillMd);
  const missing = ['name', 'version', 'description'].filter((k) => !String(fm[k] || '').trim());
  if (missing.length) {
    throw new SkillUploadError(
      'MANIFEST_INVALID',
      `SKILL.md 缺少必填字段：${missing.join('、')}。请在 SKILL.md 顶部 frontmatter 中补充：${missing
        .map(fieldExample)
        .join('；')}。`,
      400,
      { file: 'SKILL.md', missing }
    );
  }

  const name = String(fm.name).trim().slice(0, MAX_SKILL_NAME);
  const version = String(fm.version).trim();
  if (!/^[0-9A-Za-z][0-9A-Za-z._-]{0,19}$/.test(version)) {
    throw new SkillUploadError(
      'MANIFEST_INVALID',
      `SKILL.md 的 version 字段不合法（当前为「${version.slice(0, 30)}」）：请使用 1.0.0 这类字母数字与点/横线组合，长度不超过 ${MAX_SKILL_VERSION}。`,
      400,
      { file: 'SKILL.md', field: 'version' }
    );
  }
  const description = String(fm.description).trim().slice(0, 600);

  let budget = MAX_TOTAL_PREVIEW;
  const files = pkg.files.map((f) => {
    const item: { path: string; size: number; content?: string } = {
      path: f.path.startsWith(pkg.rootPrefix) ? f.path.slice(pkg.rootPrefix.length) : f.path,
      size: f.size,
    };
    if (f.content && budget > 0) {
      const slice = f.content.slice(0, Math.min(MAX_FILE_PREVIEW, budget));
      item.content = slice;
      budget -= slice.length;
    }
    return item;
  });

  return {
    name,
    version,
    description,
    skillMd: pkg.skillMd,
    files,
    totalBytes: pkg.totalBytes,
  };
}

function findSameNameVersion(db: Database.Database, name: string, version: string): DuplicateSkill | undefined {
  return db
    .prepare(
      `SELECT id, key, name, version, status, source, owner_id FROM skills
       WHERE lower(trim(name)) = lower(trim(?)) AND version = ?
       ORDER BY id DESC LIMIT 1`
    )
    .get(name, version) as DuplicateSkill | undefined;
}

function keyExists(db: Database.Database, key: string): boolean {
  return !!db.prepare(`SELECT 1 FROM skills WHERE key = ?`).get(key);
}

/** 同名不同版本时用 name-version 作为 key；仍冲突则追加序号，避免静默覆盖别人 */
function allocateKey(db: Database.Database, name: string, version: string): string {
  const base = slugify(name);
  if (!keyExists(db, base)) return base;
  const versioned = slugify(`${name}-v${version}`);
  if (!keyExists(db, versioned)) return versioned;
  let n = 2;
  while (n <= 50 && keyExists(db, `${versioned}-${n}`)) n += 1;
  if (n > 50) throw new SkillUploadError('KEY_EXHAUSTED', '同名技能过多，请修改技能名后重试。', 400);
  return `${versioned}-${n}`;
}

function bumpPatch(version: string): string {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (!m) return `${version}-1`.slice(0, MAX_SKILL_VERSION);
  return `${m[1]}.${m[2]}.${Number(m[3]) + 1}`;
}

function audit(db: Database.Database, userId: number, action: string, detail: string) {
  db.prepare(`INSERT INTO audits (user_id, action, detail) VALUES (?, ?, ?)`).run(userId, action, detail);
}

function insertSkill(
  db: Database.Database,
  actor: UploadActor,
  parsed: ParsedSkillUpload,
  key: string,
  version: string
): number {
  const result = db
    .prepare(
      `INSERT INTO skills (key, name, version, description, category, tags, author_name, source, owner_id,
                           content, files, file_count, total_bytes, status)
       VALUES (?, ?, ?, ?, '写作方法', '[]', ?, 'upload', ?, ?, ?, ?, ?, 'pending')`
    )
    .run(
      key,
      parsed.name,
      version,
      parsed.description,
      actor.name || '匿名作者',
      actor.id,
      parsed.skillMd,
      JSON.stringify(parsed.files),
      parsed.files.length,
      parsed.totalBytes
    );
  return Number(result.lastInsertRowid);
}

/**
 * 写入上传结果：
 * - upload：同名同版本已存在时返回 409，并要求前端选择覆盖或新版本；
 * - overwrite：仅作者本人、且版本/名称一致时可覆盖，覆盖后重新进入待审；
 * - new-version：保留原技能，自动递增补丁版本并新建一条待审记录。
 */
export function saveSkillUpload(
  db: Database.Database,
  actor: UploadActor,
  parsed: ParsedSkillUpload,
  options: SaveUploadOptions = {}
): SaveUploadResult {
  const mode: UploadMode = options.mode ?? 'upload';
  const existingKey = String(options.existingKey || '').trim();

  const tx = db.transaction((): SaveUploadResult => {
    if (mode === 'overwrite') {
      if (!existingKey) {
        throw new SkillUploadError('MISSING_TARGET', '覆盖上传缺少目标技能包，请重新上传并选择要覆盖的技能。', 400);
      }
      const row = db
        .prepare(`SELECT id, key, name, version, status, source, owner_id FROM skills WHERE key = ?`)
        .get(existingKey) as DuplicateSkill | undefined;
      if (!row) throw new SkillUploadError('NOT_FOUND', '要覆盖的技能包不存在或已被删除，请重新上传。', 404);
      if (row.source === 'builtin') {
        throw new SkillUploadError('FORBIDDEN', '内置技能不能覆盖，请改用「作为新版本提交」。', 403);
      }
      if (row.owner_id !== actor.id) {
        throw new SkillUploadError('FORBIDDEN', '只能覆盖自己上传的技能包。', 403);
      }
      if (row.name.trim().toLowerCase() !== parsed.name.trim().toLowerCase()) {
        throw new SkillUploadError(
          'NAME_MISMATCH',
          `覆盖上传的技能名需与现有技能一致（现有「${row.name}」，上传包「${parsed.name}」）。请修改 SKILL.md 的 name，或改用「作为新版本提交」。`,
          400
        );
      }
      if (row.version !== parsed.version) {
        throw new SkillUploadError(
          'VERSION_MISMATCH',
          `覆盖上传的版本必须与现有版本一致（现有 v${row.version}，上传包 v${parsed.version}）。请改用「作为新版本提交」，或把 SKILL.md 的 version 改为 v${row.version} 后重试。`,
          400
        );
      }
      db.prepare(
        `UPDATE skills SET description = ?, content = ?, files = ?, file_count = ?, total_bytes = ?,
           status = 'pending', review_note = '', reviewed_by = NULL, reviewed_at = NULL,
           updated_at = datetime('now','localtime')
         WHERE id = ?`
      ).run(
        parsed.description,
        parsed.skillMd,
        JSON.stringify(parsed.files),
        parsed.files.length,
        parsed.totalBytes,
        row.id
      );
      audit(
        db,
        actor.id,
        '覆盖技能包',
        `${row.key} · v${row.version} · ${parsed.files.length} 个文件 · ${parsed.totalBytes} 字节 · 重新进入待审`
      );
      return {
        key: row.key,
        name: row.name,
        version: row.version,
        status: 'pending',
        fileCount: parsed.files.length,
        totalBytes: parsed.totalBytes,
        overwritten: true,
        autoBumped: false,
      };
    }

    if (mode === 'new-version') {
      const baseRow = existingKey
        ? (db
            .prepare(`SELECT id, key, name, version, status, source, owner_id FROM skills WHERE key = ?`)
            .get(existingKey) as DuplicateSkill | undefined)
        : findSameNameVersion(db, parsed.name, parsed.version);
      if (!baseRow) {
        throw new SkillUploadError(
          'MISSING_TARGET',
          '没有找到同名同版本的现有技能包，请直接使用普通上传，或先上传首个版本。',
          400
        );
      }
      let finalVersion = parsed.version;
      if (baseRow.version === parsed.version || findSameNameVersion(db, parsed.name, finalVersion)) {
        finalVersion = bumpPatch(parsed.version);
      }
      let guard = 0;
      while (findSameNameVersion(db, parsed.name, finalVersion) && guard < 20) {
        finalVersion = bumpPatch(finalVersion);
        guard += 1;
      }
      const key = allocateKey(db, parsed.name, finalVersion);
      insertSkill(db, actor, parsed, key, finalVersion);
      audit(
        db,
        actor.id,
        '上传技能包新版本',
        `${key} · v${finalVersion}（上传包 v${parsed.version}）· ${parsed.files.length} 个文件 · 待审核`
      );
      return {
        key,
        name: parsed.name,
        version: finalVersion,
        status: 'pending',
        fileCount: parsed.files.length,
        totalBytes: parsed.totalBytes,
        overwritten: false,
        autoBumped: finalVersion !== parsed.version,
      };
    }

    const duplicate = findSameNameVersion(db, parsed.name, parsed.version);
    if (duplicate) {
      throw new SkillUploadError(
        'DUPLICATE',
        `已存在同名同版本技能包《${duplicate.name}》v${duplicate.version}（${duplicate.key}）。` +
          '可选择覆盖现有内容（需二次确认），或作为新版本提交。',
        409,
        {
          duplicate,
          canOverwrite: duplicate.source === 'upload' && duplicate.owner_id === actor.id,
        }
      );
    }

    const key = allocateKey(db, parsed.name, parsed.version);
    insertSkill(db, actor, parsed, key, parsed.version);
    audit(
      db,
      actor.id,
      '上传技能包',
      `${key} · v${parsed.version} · ${parsed.files.length} 个文件 · ${parsed.totalBytes} 字节 · 待审核`
    );
    return {
      key,
      name: parsed.name,
      version: parsed.version,
      status: 'pending',
      fileCount: parsed.files.length,
      totalBytes: parsed.totalBytes,
      overwritten: false,
      autoBumped: false,
    };
  });

  return tx();
}
