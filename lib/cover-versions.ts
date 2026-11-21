import fs from 'node:fs';
import path from 'node:path';
import { getDb } from './db';
import { dataDir } from './data-paths';

/**
 * 封面历史版本（方案 6.20）。
 *
 * 以前换封面会直接删掉旧图，作者后悔时无路可退。现在旧图留在 data/covers，
 * 只在表里登记一条记录，最多保留 MAX_COVER_VERSIONS 张；超出上限才真正删文件。
 * 全部为本地文件与数据库操作，不调用模型、不消耗积分。
 */
export const MAX_COVER_VERSIONS = 12;

const COVER_DIR = path.join(dataDir(), 'covers');

export interface CoverVersion {
  id: number;
  url: string;
  label: string;
  created_at: string;
}

function fileNameOf(url: string | null | undefined): string | null {
  if (!url || !url.startsWith('/api/covers/')) return null;
  const name = path.basename(url);
  return /^[\w.-]+$/.test(name) ? name : null;
}

function coverFileExists(url: string | null | undefined): boolean {
  const name = fileNameOf(url);
  return !!name && fs.existsSync(path.join(COVER_DIR, name));
}

function removeCoverFile(url: string | null | undefined) {
  const name = fileNameOf(url);
  if (!name) return;
  try {
    fs.unlinkSync(path.join(COVER_DIR, name));
  } catch {
    /* 文件可能已不存在，忽略 */
  }
}

export function listCoverVersions(workId: number): CoverVersion[] {
  return getDb()
    .prepare(`SELECT id, url, label, created_at FROM cover_versions WHERE work_id = ? ORDER BY id DESC`)
    .all(workId) as CoverVersion[];
}

/** 把即将被替换的封面记入历史；同一张图不重复登记。返回新记录 id */
export function archiveCoverVersion(
  workId: number,
  url: string | null | undefined,
  label = '替换前封面'
): number | null {
  if (!fileNameOf(url)) return null;
  const db = getDb();
  const exists = db
    .prepare(`SELECT id FROM cover_versions WHERE work_id = ? AND url = ?`)
    .get(workId, url) as { id: number } | undefined;
  if (exists) return null;

  const info = db
    .prepare(`INSERT INTO cover_versions (work_id, url, label) VALUES (?, ?, ?)`)
    .run(workId, url, label.slice(0, 60));

  const extra = db
    .prepare(`SELECT id, url FROM cover_versions WHERE work_id = ? ORDER BY id DESC LIMIT -1 OFFSET ?`)
    .all(workId, MAX_COVER_VERSIONS) as CoverVersion[];
  for (const row of extra) {
    db.prepare(`DELETE FROM cover_versions WHERE id = ?`).run(row.id);
    removeCoverFile(row.url);
  }
  return Number(info.lastInsertRowid);
}

/** 回滚到历史封面：当前封面先入历史，再把选中版本设为当前 */
export function restoreCoverVersion(workId: number, versionId: number) {
  const db = getDb();
  const row = db
    .prepare(`SELECT id, url FROM cover_versions WHERE id = ? AND work_id = ?`)
    .get(versionId, workId) as { id: number; url: string } | undefined;
  if (!row) throw new Error('版本不存在或已被清理');
  if (!coverFileExists(row.url)) {
    db.prepare(`DELETE FROM cover_versions WHERE id = ?`).run(row.id);
    throw new Error('这张历史封面的文件已丢失，已从历史中移除');
  }

  const work = db.prepare(`SELECT cover_url FROM works WHERE id = ?`).get(workId) as
    | { cover_url: string | null }
    | undefined;
  if (!work) throw new Error('作品不存在');

  archiveCoverVersion(workId, work.cover_url, '回滚前封面');
  db.prepare(`DELETE FROM cover_versions WHERE id = ?`).run(row.id);
  db.prepare(`UPDATE works SET cover_url = ?, updated_at = datetime('now','localtime') WHERE id = ?`).run(
    row.url,
    workId
  );
  return { url: row.url };
}

export function deleteCoverVersion(workId: number, versionId: number) {
  const db = getDb();
  const row = db
    .prepare(`SELECT id, url FROM cover_versions WHERE id = ? AND work_id = ?`)
    .get(versionId, workId) as { id: number; url: string } | undefined;
  if (!row) return;
  db.prepare(`DELETE FROM cover_versions WHERE id = ?`).run(row.id);
  removeCoverFile(row.url);
}
