import { cookies } from 'next/headers';
import { cache } from 'react';
import { getDb } from './db';
import type { User } from './types';
import { randomToken } from './crypto';

export const COOKIE = 'lj_session';

function localToday() {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export const getCurrentUser = cache(async (): Promise<User | null> => {
  const store = await cookies();
  const token = store.get(COOKIE)?.value;
  if (!token) return null;
  try {
    const db = getDb();
    const row = db
      .prepare(
        `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.token = ? AND s.expires_at > datetime('now','localtime')`
      )
      .get(token) as User | undefined;
    if (!row) return null;
    // 会员到期自动降级：保留充值积分，回收未使用的会员额度
    if (row.plan !== 'free' && row.plan_expires_at && row.plan_expires_at.slice(0, 10) <= localToday()) {
      const oldPlan = row.plan;
      const oldExpiry = row.plan_expires_at;
      db.prepare(`UPDATE users SET plan = 'free', plan_expires_at = NULL, quota_points = 0 WHERE id = ?`).run(row.id);
      db.prepare(`INSERT INTO audits (user_id, action, detail) VALUES (?, '会员到期降级', ?)`).run(
        row.id,
        `${oldPlan.toUpperCase()} 到期（${oldExpiry}），已降为免费方案；充值积分保留`
      );
      row.plan = 'free';
      row.plan_expires_at = null;
      row.quota_points = 0;
    }
    return row;
  } catch {
    return null;
  }
});

export async function createSession(userId: number) {
  const db = getDb();
  const token = randomToken();
  // 有效期交给 SQLite 按本地时间计算，与查询条件 datetime('now','localtime') 保持一致
  db.prepare(
    `INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, datetime('now','localtime','+30 days'))`
  ).run(token, userId);
  const store = await cookies();
  store.set(COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 30 * 86400,
  });
}

export async function destroySession() {
  const store = await cookies();
  const token = store.get(COOKIE)?.value;
  if (token) {
    getDb().prepare(`DELETE FROM sessions WHERE token = ?`).run(token);
  }
  store.delete(COOKIE);
}

export function isWorkMember(workId: number, userId: number) {
  return !!getDb().prepare(`SELECT 1 FROM work_members WHERE work_id = ? AND user_id = ?`).get(workId, userId);
}

/** 作品所有者、管理员与协作成员均可访问 */
export function canAccessWork(workId: number, user: User) {
  if (user.role === 'admin') return true;
  const row = getDb().prepare(`SELECT user_id FROM works WHERE id = ?`).get(workId) as { user_id: number } | undefined;
  if (!row) return false;
  return row.user_id === user.id || isWorkMember(workId, user.id);
}

/** 所有者或管理员：删除、作品设置等不可逆操作专用 */
export function assertWorkManager(workId: number, user: User) {
  const row = getDb().prepare(`SELECT user_id FROM works WHERE id = ?`).get(workId) as { user_id: number } | undefined;
  if (!row) throw new Error('作品不存在');
  if (row.user_id !== user.id && user.role !== 'admin') throw new Error('只有作品所有者可以执行此操作');
}

/** 当前用户对作品的角色：owner / editor / viewer；无权限返回 null */
export function workRoleFor(workId: number, user: User): 'owner' | 'editor' | 'viewer' | null {
  if (user.role === 'admin') return 'owner';
  const row = getDb().prepare(`SELECT user_id FROM works WHERE id = ?`).get(workId) as { user_id: number } | undefined;
  if (!row) return null;
  if (row.user_id === user.id) return 'owner';
  const member = getDb()
    .prepare(`SELECT role FROM work_members WHERE work_id = ? AND user_id = ?`)
    .get(workId, user.id) as { role: string } | undefined;
  if (!member) return null;
  return member.role === 'viewer' ? 'viewer' : 'editor';
}

/** 写操作校验：所有者、管理员或可编辑协作者；只读成员会被拒绝 */
export function assertWorkOwner(workId: number, user: User) {
  const role = workRoleFor(workId, user);
  if (!role) throw new Error('无权访问该作品');
  if (role === 'viewer') throw new Error('只读成员不能修改内容');
}
