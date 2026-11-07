'use server';

import { revalidatePath } from 'next/cache';
import { getDb } from '../db';
import { assertWorkCommenter, getCurrentUser, workRoleFor } from '../auth';
import { logActivity } from '../activity';
import type { CommentWithUser, User } from '../types';

async function user() {
  const u = await getCurrentUser();
  if (!u) throw new Error('请先登录');
  return u;
}

function assertChapter(chapterId: number, u: User) {
  const db = getDb();
  const chapter = db.prepare(`SELECT * FROM chapters WHERE id = ?`).get(chapterId) as
    | { id: number; work_id: number; idx: number; title: string }
    | undefined;
  if (!chapter) throw new Error('章节不存在');
  const role = workRoleFor(chapter.work_id, u);
  if (!role) throw new Error('无权访问该作品');
  if (role === 'viewer') throw new Error('只读成员不能添加批注');
  return chapter;
}

function invalidate(workId: number) {
  revalidatePath(`/app/works/${workId}`);
  revalidatePath(`/app/works/${workId}/chapters/*`);
}

export async function addCommentAction(chapterId: number, paragraphIndex: number, quote: string, content: string) {
  try {
    const u = await user();
    const chapter = assertChapter(chapterId, u);
    const text = content.trim();
    if (!text) return { ok: false, error: '批注内容不能为空' };
    if (text.length > 2000) return { ok: false, error: '批注过长，请精简到 2000 字以内' };
    const id = Number(
      getDb()
        .prepare(
          `INSERT INTO comments (work_id, chapter_id, user_id, parent_id, paragraph_index, quote, content)
           VALUES (?, ?, ?, NULL, ?, ?, ?)`
        )
        .run(chapter.work_id, chapterId, u.id, Math.max(0, paragraphIndex), quote.slice(0, 240), text).lastInsertRowid
    );
    logActivity(chapter.work_id, u.id, 'comment_add', `第 ${chapter.idx} 章新增批注`, { chapterId, commentId: id });
    invalidate(chapter.work_id);
    return { ok: true, id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '批注失败' };
  }
}

export async function replyCommentAction(workId: number, parentId: number, content: string) {
  try {
    const u = await user();
    const db = getDb();
    assertWorkCommenter(workId, u);
    const parent = db.prepare(`SELECT * FROM comments WHERE id = ? AND work_id = ?`).get(parentId, workId) as CommentWithUser | undefined;
    if (!parent) return { ok: false, error: '批注不存在' };
    const text = content.trim();
    if (!text) return { ok: false, error: '回复内容不能为空' };
    db.prepare(
      `INSERT INTO comments (work_id, chapter_id, user_id, parent_id, paragraph_index, quote, content)
       VALUES (?, ?, ?, ?, ?, '', ?)`
    ).run(workId, parent.chapter_id, u.id, parentId, parent.paragraph_index, text.slice(0, 2000));
    db.prepare(`UPDATE comments SET resolved = 0 WHERE id = ?`).run(parentId);
    invalidate(workId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '回复失败' };
  }
}

export async function setCommentResolvedAction(workId: number, commentId: number, resolved: boolean) {
  try {
    const u = await user();
    const db = getDb();
    const role = workRoleFor(workId, u);
    if (!role) throw new Error('无权访问该作品');
    if (role === 'viewer') throw new Error('只读成员不能处理批注');
    const comment = db.prepare(`SELECT * FROM comments WHERE id = ? AND work_id = ?`).get(commentId, workId) as
      | { chapter_id: number; user_id: number }
      | undefined;
    if (!comment) return { ok: false, error: '批注不存在' };
    if (role !== 'owner' && role !== 'reviewer' && comment.user_id !== u.id) {
      return { ok: false, error: '只有批注提出者或审阅成员可以标记解决' };
    }
    db.prepare(`UPDATE comments SET resolved = ? WHERE id = ?`).run(resolved ? 1 : 0, commentId);
    if (resolved) logActivity(workId, u.id, 'comment_resolve', '解决一条批注', { commentId });
    invalidate(workId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '更新失败' };
  }
}

export async function deleteCommentAction(workId: number, commentId: number) {
  try {
    const u = await user();
    const db = getDb();
    const comment = db.prepare(`SELECT * FROM comments WHERE id = ? AND work_id = ?`).get(commentId, workId) as
      | { user_id: number }
      | undefined;
    if (!comment) return { ok: false, error: '批注不存在' };
    const role = workRoleFor(workId, u);
    if (!role) throw new Error('无权访问该作品');
    if (role === 'viewer') throw new Error('只读成员不能删除批注');
    if (role !== 'owner' && comment.user_id !== u.id) throw new Error('只能删除自己的批注');
    db.prepare(`DELETE FROM comments WHERE id = ? OR parent_id = ?`).run(commentId, commentId);
    invalidate(workId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '删除失败' };
  }
}
