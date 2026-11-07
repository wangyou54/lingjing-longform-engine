/**
 * 站内提醒：协作任务的指派 / 提交审阅 / 审阅结论写进 notifications，
 * 作品页总览展示未读与我的待办，协作 Tab 上带角标。
 */
import { getDb } from './db';

export interface NotificationRow {
  id: number;
  user_id: number;
  work_id: number | null;
  kind: string;
  title: string;
  body: string;
  link: string;
  read_at: string | null;
  created_at: string;
}

export function notifyUser(input: {
  userId: number;
  workId?: number | null;
  kind: string;
  title: string;
  body?: string;
  link?: string;
}) {
  if (!input.userId) return;
  try {
    getDb()
      .prepare(
        `INSERT INTO notifications (user_id, work_id, kind, title, body, link)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(input.userId, input.workId ?? null, input.kind, input.title.slice(0, 200), (input.body || '').slice(0, 500), input.link || '');
  } catch (e) {
    // 提醒失败不能影响主流程（例如指派本身已经成功）
    console.error('[notify] 写入提醒失败', e);
  }
}

export function listNotifications(userId: number, limit = 12): NotificationRow[] {
  return getDb()
    .prepare(`SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT ?`)
    .all(userId, limit) as NotificationRow[];
}

export function unreadNotificationCount(userId: number): number {
  const row = getDb()
    .prepare(`SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL`)
    .get(userId) as { n: number };
  return row?.n ?? 0;
}

export function markNotificationsRead(userId: number, ids?: number[]) {
  const db = getDb();
  if (ids?.length) {
    const stmt = db.prepare(
      `UPDATE notifications SET read_at = datetime('now','localtime') WHERE user_id = ? AND id = ? AND read_at IS NULL`
    );
    for (const id of ids) stmt.run(userId, id);
    return;
  }
  db.prepare(`UPDATE notifications SET read_at = datetime('now','localtime') WHERE user_id = ? AND read_at IS NULL`).run(userId);
}
