/**
 * 章节回收站保留策略：快照会随删除持续增长，这里统一做上限与过期清理。
 *
 * 规则（都不影响「彻底删除」的即时语义）：
 * - 每部作品最多保留 20 条未恢复快照，超出部分删除最旧的；
 * - 未恢复快照超过 30 天自动过期；
 * - 已恢复快照保留 7 天，避免恢复后仍长期占用正文体积。
 *
 * 清理只在删除章节后与打开回收站时触发，不额外维护定时任务。
 */
import { getDb } from './db';

export const CHAPTER_TRASH_MAX_PER_WORK = 20;
export const CHAPTER_TRASH_TTL_DAYS = 30;
export const CHAPTER_TRASH_RESTORED_TTL_DAYS = 7;

/** 清理一个作品或全部作品的过期/超额快照，返回实际删除条数 */
export function pruneChapterTrash(workId?: number): number {
  const db = getDb();
  const workIds = workId
    ? [workId]
    : (db.prepare(`SELECT DISTINCT work_id FROM chapter_trash`).all() as { work_id: number }[]).map((r) => r.work_id);

  const removeRestored = db.prepare(
    `DELETE FROM chapter_trash
     WHERE restored_at IS NOT NULL
       AND restored_at < datetime('now','localtime', ?)`
  );
  const removeExpired = db.prepare(
    `DELETE FROM chapter_trash
     WHERE work_id = ? AND restored_at IS NULL
       AND created_at < datetime('now','localtime', ?)`
  );
  const removeOverflow = db.prepare(
    `DELETE FROM chapter_trash
     WHERE work_id = ? AND restored_at IS NULL
       AND id NOT IN (
         SELECT id FROM chapter_trash
         WHERE work_id = ? AND restored_at IS NULL
         ORDER BY id DESC LIMIT ?
       )`
  );

  let removed = 0;
  removed += removeRestored.run(`-${CHAPTER_TRASH_RESTORED_TTL_DAYS} days`).changes;
  for (const id of workIds) {
    removed += removeExpired.run(id, `-${CHAPTER_TRASH_TTL_DAYS} days`).changes;
    removed += removeOverflow.run(id, id, CHAPTER_TRASH_MAX_PER_WORK).changes;
  }
  return removed;
}
