'use server';

import { revalidatePath } from 'next/cache';
import { getDb } from '../db';
import { getCurrentUser } from '../auth';

const LEVELS = ['info', 'warning', 'critical'];

async function admin() {
  const u = await getCurrentUser();
  if (!u || u.role !== 'admin') throw new Error('需要管理员权限');
  return u;
}

function refresh() {
  revalidatePath('/admin/announcements');
  revalidatePath('/app');
}

export async function createAnnouncement(data: { title: string; body: string; level: string }) {
  try {
    const a = await admin();
    const title = data.title.trim();
    if (!title) return { ok: false, error: '请填写公告标题' };
    if (title.length > 60) return { ok: false, error: '标题请控制在 60 字以内' };
    if (!LEVELS.includes(data.level)) return { ok: false, error: '未知公告级别' };
    const db = getDb();
    const id = Number(
      db
        .prepare(`INSERT INTO announcements (title, body, level, active, created_by) VALUES (?, ?, ?, 1, ?)`)
        .run(title, data.body.trim().slice(0, 400), data.level, a.id).lastInsertRowid
    );
    db.prepare(`INSERT INTO audits (user_id, action, detail) VALUES (?, '发布公告', ?)`).run(a.id, `#${id} ${title}`);
    refresh();
    return { ok: true, id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '发布失败' };
  }
}

export async function toggleAnnouncement(id: number) {
  try {
    const a = await admin();
    const db = getDb();
    const row = db.prepare(`SELECT title, active FROM announcements WHERE id = ?`).get(id) as
      | { title: string; active: number }
      | undefined;
    if (!row) return { ok: false, error: '公告不存在' };
    db.prepare(`UPDATE announcements SET active = ? WHERE id = ?`).run(row.active ? 0 : 1, id);
    db.prepare(`INSERT INTO audits (user_id, action, detail) VALUES (?, ?, ?)`).run(
      a.id,
      row.active ? '下线公告' : '上线公告',
      `#${id} ${row.title}`
    );
    refresh();
    return { ok: true, active: !row.active };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '操作失败' };
  }
}

export async function deleteAnnouncement(id: number) {
  try {
    const a = await admin();
    const db = getDb();
    const row = db.prepare(`SELECT title FROM announcements WHERE id = ?`).get(id) as { title: string } | undefined;
    if (!row) return { ok: false, error: '公告不存在' };
    db.prepare(`DELETE FROM announcements WHERE id = ?`).run(id);
    db.prepare(`INSERT INTO audits (user_id, action, detail) VALUES (?, '删除公告', ?)`).run(a.id, `#${id} ${row.title}`);
    refresh();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '删除失败' };
  }
}
