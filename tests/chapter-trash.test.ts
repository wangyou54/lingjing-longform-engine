import test from 'node:test';
import assert from 'node:assert/strict';
import { getDb } from '../lib/db';
import {
  CHAPTER_TRASH_MAX_PER_WORK,
  CHAPTER_TRASH_TTL_DAYS,
  pruneChapterTrash,
} from '../lib/chapter-trash';

/**
 * 章节回收站列表查询依赖 SQLite JSON1（json_extract / json_array_length）。
 * 这里直接跑页面同款 SQL，确认快照能解析出正文预览、字数、版本与摘要数量，且已恢复条目不出现。
 */
const db = getDb();

function seed() {
  const tag = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const user = db
    .prepare(`INSERT INTO users (email, password_hash, name, role, plan, points) VALUES (?, 'x', 'trash', 'user', 'free', 0) RETURNING id`)
    .get(`trash-${tag}@test.local`) as { id: number };
  const work = db
    .prepare(`INSERT INTO works (user_id, title, chapter_words, total_words) VALUES (?, ?, 3000, 300000) RETURNING id`)
    .get(user.id, `回收站测试-${tag}`) as { id: number };
  return { user, work };
}

const QUERY = `SELECT t.id, t.work_id, w.title AS work_title, t.chapter_idx, t.title, t.created_at,
        SUBSTR(COALESCE(json_extract(t.payload, '$.chapter.content'), ''), 1, 900) AS excerpt,
        LENGTH(COALESCE(json_extract(t.payload, '$.chapter.content'), '')) AS body_len,
        json_array_length(COALESCE(json_extract(t.payload, '$.versions'), '[]')) AS versions,
        json_array_length(COALESCE(json_extract(t.payload, '$.summaries'), '[]')) AS summaries
 FROM chapter_trash t JOIN works w ON w.id = t.work_id
 WHERE t.restored_at IS NULL AND w.user_id = ?
 ORDER BY t.id DESC LIMIT 60`;

test('章节回收站：快照可被列表查询解析，恢复后不再出现', () => {
  const { user, work } = seed();
  const body = '第一章正文'.repeat(300); // 1500 字
  const payload = JSON.stringify({
    chapter: { id: 999001, work_id: work.id, idx: 7, title: '雪夜叩门', content: body },
    versions: [{ id: 1, content: body }, { id: 2, content: body }],
    summaries: [{ id: 1, summary: '摘要' }],
    assignments: [],
    candidates: [],
  });
  const info = db
    .prepare(`INSERT INTO chapter_trash (work_id, chapter_id, chapter_idx, title, payload, deleted_by) VALUES (?, 999001, 7, '雪夜叩门', ?, ?)`)
    .run(work.id, payload, user.id);

  const rows = db.prepare(QUERY).all(user.id) as Array<{
    id: number;
    work_title: string;
    chapter_idx: number;
    excerpt: string;
    body_len: number;
    versions: number;
    summaries: number;
  }>;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].chapter_idx, 7);
  assert.equal(rows[0].body_len, body.length);
  assert.equal(rows[0].excerpt.length, 900);
  assert.equal(rows[0].versions, 2);
  assert.equal(rows[0].summaries, 1);
  assert.match(rows[0].work_title, /回收站测试/);

  db.prepare(`UPDATE chapter_trash SET restored_at = datetime('now','localtime') WHERE id = ?`).run(info.lastInsertRowid);
  const after = db.prepare(QUERY).all(user.id) as unknown[];
  assert.equal(after.length, 0);
});

test('章节回收站：每作品最多保留固定条数，最旧的快照被清理', () => {
  const { user, work } = seed();
  const insert = db.prepare(
    `INSERT INTO chapter_trash (work_id, chapter_id, chapter_idx, title, payload, deleted_by)
     VALUES (?, 999100, ?, ?, '{}', ?)`
  );
  for (let i = 1; i <= CHAPTER_TRASH_MAX_PER_WORK + 5; i++) {
    insert.run(work.id, i, `旧章 ${i}`, user.id);
  }
  const removed = pruneChapterTrash(work.id);
  assert.equal(removed, 5);
  const rows = db
    .prepare(`SELECT chapter_idx FROM chapter_trash WHERE work_id = ? ORDER BY chapter_idx DESC`)
    .all(work.id) as { chapter_idx: number }[];
  assert.equal(rows.length, CHAPTER_TRASH_MAX_PER_WORK);
  assert.equal(rows[0].chapter_idx, CHAPTER_TRASH_MAX_PER_WORK + 5, '保留最新的一条');
});

test('章节回收站：未恢复快照按天数过期，已恢复快照更早清理', () => {
  const { user, work } = seed();
  const old = db.prepare(
    `INSERT INTO chapter_trash (work_id, chapter_id, chapter_idx, title, payload, deleted_by, created_at)
     VALUES (?, 999201, 11, '过期快照', '{}', ?, datetime('now','localtime', ?))`
  );
  old.run(work.id, user.id, `-${CHAPTER_TRASH_TTL_DAYS + 10} days`);
  const restored = db.prepare(
    `INSERT INTO chapter_trash (work_id, chapter_id, chapter_idx, title, payload, deleted_by, created_at, restored_at)
     VALUES (?, 999202, 12, '已恢复快照', '{}', ?, datetime('now','localtime', '-20 days'), datetime('now','localtime', '-9 days'))`
  );
  restored.run(work.id, user.id);
  const fresh = db.prepare(
    `INSERT INTO chapter_trash (work_id, chapter_id, chapter_idx, title, payload, deleted_by)
     VALUES (?, 999203, 13, '新鲜快照', '{}', ?)`
  );
  fresh.run(work.id, user.id);

  const removed = pruneChapterTrash(work.id);
  const rows = db.prepare(`SELECT chapter_idx FROM chapter_trash WHERE work_id = ? ORDER BY chapter_idx`).all(work.id) as {
    chapter_idx: number;
  }[];
  assert.equal(removed, 2);
  assert.deepEqual(rows.map((r) => r.chapter_idx), [13]);
});

test('章节回收站：payload 缺字段时不抛错，降级为空值', () => {
  const { user, work } = seed();
  db.prepare(`INSERT INTO chapter_trash (work_id, chapter_id, chapter_idx, title, payload, deleted_by) VALUES (?, 999002, 3, '空快照', '{}', ?)`).run(
    work.id,
    user.id
  );
  const rows = db.prepare(QUERY).all(user.id) as Array<{ excerpt: string; body_len: number | null; versions: number }>;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].excerpt, '');
  assert.equal(rows[0].versions, 0);
});
