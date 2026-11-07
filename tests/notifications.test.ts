import test from 'node:test';
import assert from 'node:assert/strict';
import { getDb } from '../lib/db';
import { listNotifications, markNotificationsRead, notifyUser, unreadNotificationCount } from '../lib/notifications';
import { loadWorkspace } from '../lib/workspace';
import type { Work } from '../lib/types';

const db = getDb();
const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2)}`;

function makeUser(name: string) {
  return db
    .prepare(
      `INSERT INTO users (email, password_hash, name, role, plan, points) VALUES (?, 'x', ?, 'user', 'free', 0) RETURNING id`
    )
    .get(`${name}-${uniq()}@test.local`, name) as { id: number };
}

function makeWork(userId: number) {
  return db
    .prepare(`INSERT INTO works (user_id, title, chapter_words, total_words) VALUES (?, ?, 3000, 300000) RETURNING *`)
    .get(userId, `提醒测试-${uniq()}`) as Work;
}

test('站内提醒：写入后可列出、未读计数正确，单条与全部已读生效', () => {
  const u = makeUser('notify');
  const w = makeWork(u.id);
  notifyUser({ userId: u.id, workId: w.id, kind: 'assignment', title: '新任务：补第 3 章', body: '截止 2026-11-10' });
  notifyUser({ userId: u.id, workId: w.id, kind: 'review_result', title: '审阅打回：第 2 章', body: '请补冲突' });

  const rows = listNotifications(u.id);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].work_id, w.id);
  assert.equal(unreadNotificationCount(u.id), 2);

  markNotificationsRead(u.id, [rows[0].id]);
  assert.equal(unreadNotificationCount(u.id), 1);

  markNotificationsRead(u.id);
  assert.equal(unreadNotificationCount(u.id), 0);
});

test('作品装载：只带本人的未结任务与未读提醒，逾期任务被标记', () => {
  const owner = makeUser('owner');
  const mate = makeUser('mate');
  const w = makeWork(owner.id);
  db.prepare(
    `INSERT INTO chapter_assignments (work_id, chapter_id, assignee_id, title, note, status, due_date, created_by)
     VALUES (?, NULL, ?, '整理人物小传', '', 'doing', '2000-01-01', ?)`
  ).run(w.id, mate.id, owner.id);
  notifyUser({ userId: mate.id, workId: w.id, kind: 'assignment', title: '新任务：整理人物小传' });

  const mine = loadWorkspace(w.id, 'overview', mate.id);
  assert.equal(mine.myAssignments.length, 1);
  assert.equal(mine.myAssignments[0].overdue, true);
  assert.equal(mine.unreadNotifications, 1);

  // 另一个协作者看不到不属于自己的待办
  const ownerView = loadWorkspace(w.id, 'overview', owner.id);
  assert.equal(ownerView.myAssignments.length, 0);
});
