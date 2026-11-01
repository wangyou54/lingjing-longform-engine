import { getDb } from './db';
import type { WorkActivity } from './types';

export type ActivityAction =
  | 'work_create'
  | 'work_update'
  | 'chapter_save'
  | 'chapter_final'
  | 'chapter_reopen'
  | 'summary_confirm'
  | 'comment_add'
  | 'comment_resolve'
  | 'member_add'
  | 'member_role'
  | 'member_remove'
  | 'task_assign'
  | 'task_status'
  | 'task_delete'
  | 'export'
  | 'memory_accept'
  | 'long_memory';

export const ACTIVITY_LABEL: Record<string, string> = {
  work_create: '新建作品',
  work_update: '修改作品设置',
  chapter_save: '保存章节',
  chapter_final: '章节定稿',
  chapter_reopen: '重新修订',
  summary_confirm: '确认摘要',
  comment_add: '添加批注',
  comment_resolve: '解决批注',
  member_add: '邀请成员',
  member_role: '调整成员权限',
  member_remove: '移除成员',
  task_assign: '指派任务',
  task_status: '更新任务状态',
  task_delete: '删除任务',
  export: '导出作品',
  memory_accept: '采纳记忆候选',
  long_memory: '长线记忆',
};

export function logActivity(
  workId: number,
  userId: number | null,
  action: ActivityAction,
  detail: string,
  meta: Record<string, unknown> = {}
) {
  try {
    getDb()
      .prepare(`INSERT INTO work_activities (work_id, user_id, action, detail, meta) VALUES (?, ?, ?, ?, ?)`)
      .run(workId, userId, action, detail, JSON.stringify(meta));
  } catch {
    // 动态属于辅助信息，写入失败不应阻断主流程
  }
}

/** 自动保存较频繁，同一成员在同一章 10 分钟内只记一条 */
export function logSaveActivity(workId: number, userId: number, chapterId: number, detail: string) {
  try {
    const db = getDb();
    const recent = db
      .prepare(
        `SELECT id FROM work_activities
         WHERE work_id = ? AND user_id = ? AND action = 'chapter_save'
           AND created_at > datetime('now','localtime','-10 minutes')
           AND meta LIKE ?
         LIMIT 1`
      )
      .get(workId, userId, `%"chapterId":${chapterId}%`);
    if (recent) return;
    logActivity(workId, userId, 'chapter_save', detail, { chapterId });
  } catch {
    // 忽略
  }
}

export function getWorkActivities(workId: number, limit = 40): WorkActivity[] {
  return getDb()
    .prepare(
      `SELECT a.*, u.name AS user_name
       FROM work_activities a LEFT JOIN users u ON u.id = a.user_id
       WHERE a.work_id = ? ORDER BY a.id DESC LIMIT ?`
    )
    .all(workId, limit) as WorkActivity[];
}

export function hasWorkActivity(workId: number, userId: number, action: ActivityAction) {
  return !!getDb().prepare(`SELECT 1 FROM work_activities WHERE work_id = ? AND user_id = ? AND action = ? LIMIT 1`).get(
    workId,
    userId,
    action
  );
}
