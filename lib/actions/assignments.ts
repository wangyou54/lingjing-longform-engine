'use server';

import { revalidatePath } from 'next/cache';
import { getDb } from '../db';
import { assertWorkOwner, getCurrentUser, workRoleFor } from '../auth';
import { logActivity } from '../activity';

async function user() {
  const u = await getCurrentUser();
  if (!u) throw new Error('请先登录');
  return u;
}

function invalidate(workId: number) {
  revalidatePath(`/app/works/${workId}`);
  revalidatePath('/app');
}

function validAssignee(workId: number, assigneeId: number) {
  const db = getDb();
  const work = db.prepare(`SELECT user_id FROM works WHERE id = ?`).get(workId) as { user_id: number } | undefined;
  if (!work) throw new Error('作品不存在');
  if (assigneeId === work.user_id) return true;
  return !!db.prepare(`SELECT 1 FROM work_members WHERE work_id = ? AND user_id = ?`).get(workId, assigneeId);
}

export async function saveAssignmentAction(
  workId: number,
  data: { id?: number; chapterId: number | null; assigneeId: number; title: string; note?: string; dueDate?: string | null }
) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    if (!data.title?.trim()) return { ok: false, error: '请填写任务标题' };
    if (!validAssignee(workId, data.assigneeId)) return { ok: false, error: '只能指派给作品所有者或协作成员' };
    const db = getDb();
    if (data.chapterId) {
      const chapter = db.prepare(`SELECT id FROM chapters WHERE id = ? AND work_id = ?`).get(data.chapterId, workId);
      if (!chapter) return { ok: false, error: '章节不属于该作品' };
    }
    const due = data.dueDate?.trim() || null;
    if (data.id) {
      const existing = db.prepare(`SELECT * FROM chapter_assignments WHERE id = ? AND work_id = ?`).get(data.id, workId) as
        | { assignee_id: number }
        | undefined;
      if (!existing) return { ok: false, error: '任务不存在' };
      db.prepare(
        `UPDATE chapter_assignments SET chapter_id = ?, assignee_id = ?, title = ?, note = ?, due_date = ?,
         updated_at = datetime('now','localtime') WHERE id = ? AND work_id = ?`
      ).run(data.chapterId || null, data.assigneeId, data.title.trim(), data.note || '', due, data.id, workId);
      if (existing.assignee_id !== data.assigneeId) {
        logActivity(workId, u.id, 'task_assign', `改派任务「${data.title.trim()}」`, { assignmentId: data.id, assigneeId: data.assigneeId });
      }
    } else {
      const id = Number(
        db
          .prepare(
            `INSERT INTO chapter_assignments (work_id, chapter_id, assignee_id, title, note, due_date, created_by)
             VALUES (?, ?, ?, ?, ?, ?, ?)`
          )
          .run(workId, data.chapterId || null, data.assigneeId, data.title.trim(), data.note || '', due, u.id).lastInsertRowid
      );
      logActivity(workId, u.id, 'task_assign', `指派任务「${data.title.trim()}」`, {
        assignmentId: id,
        assigneeId: data.assigneeId,
      });
    }
    invalidate(workId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '指派失败' };
  }
}

export async function setAssignmentStatusAction(workId: number, id: number, status: 'todo' | 'doing' | 'done') {
  try {
    const u = await user();
    const role = workRoleFor(workId, u);
    if (!role) throw new Error('无权访问该作品');
    if (role === 'viewer') throw new Error('只读成员不能更新任务状态');
    if (!['todo', 'doing', 'done'].includes(status)) return { ok: false, error: '未知任务状态' };
    const db = getDb();
    const assignment = db.prepare(`SELECT * FROM chapter_assignments WHERE id = ? AND work_id = ?`).get(id, workId) as
      | { assignee_id: number; title: string; status: string }
      | undefined;
    if (!assignment) return { ok: false, error: '任务不存在' };
    db.prepare(
      `UPDATE chapter_assignments SET status = ?, updated_at = datetime('now','localtime') WHERE id = ? AND work_id = ?`
    ).run(status, id, workId);
    const label = status === 'done' ? '完成' : status === 'doing' ? '开始处理' : '重新打开';
    logActivity(workId, u.id, 'task_status', `${label}任务「${assignment.title}」`, { assignmentId: id, status });
    invalidate(workId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '更新失败' };
  }
}

export async function deleteAssignmentAction(workId: number, id: number) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    const db = getDb();
    const assignment = db.prepare(`SELECT title FROM chapter_assignments WHERE id = ? AND work_id = ?`).get(id, workId) as
      | { title: string }
      | undefined;
    if (!assignment) return { ok: false, error: '任务不存在' };
    db.prepare(`DELETE FROM chapter_assignments WHERE id = ? AND work_id = ?`).run(id, workId);
    logActivity(workId, u.id, 'task_delete', `删除任务「${assignment.title}」`, { assignmentId: id });
    invalidate(workId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '删除失败' };
  }
}
