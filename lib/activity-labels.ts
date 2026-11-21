/** 纯常量模块：客户端组件可安全导入，不引入数据库依赖 */
export type ActivityAction =
  | 'work_create'
  | 'work_update'
  | 'chapter_save'
  | 'chapter_delete'
  | 'chapter_import'
  | 'chapter_final'
  | 'chapter_reopen'
  | 'chapter_review_submit'
  | 'chapter_review_pass'
  | 'chapter_review_rework'
  | 'comment_addressed'
  | 'chat_apply'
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
  | 'long_memory'
  | 'agent_flow';

export const ACTIVITY_LABEL: Record<string, string> = {
  agent_flow: '智能体流转',
  work_create: '新建作品',
  work_update: '修改作品设置',
  chapter_save: '保存章节',
  chapter_delete: '删除章节',
  chapter_import: '批量建章',
  chapter_final: '章节定稿',
  chapter_reopen: '重新修订',
  chapter_review_submit: '提交审阅',
  chapter_review_pass: '审阅通过',
  chapter_review_rework: '退回返修',
  comment_addressed: '批注已改',
  chat_apply: '对话写入正文',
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
