import type { WorkRole } from './auth';

/**
 * 章节阶段（对应方案 6.25.2 的八态）。
 *
 * 数据库仍沿用原有 status 字段，只新增 review / rework 两个值，
 * 「已完成」不落库，由 final + 已确认摘要 派生，避免两处状态互相打架。
 */
export type ChapterStage = 'empty' | 'outline' | 'draft' | 'review' | 'generated' | 'rework' | 'final';

export type StageTone = 'default' | 'ink' | 'red' | 'green' | 'amber';

export const STAGE_META: Record<ChapterStage, { label: string; short: string; tone: StageTone; order: number }> = {
  empty: { label: '未开始', short: '未开始', tone: 'default', order: 0 },
  outline: { label: '计划中', short: '计划', tone: 'default', order: 1 },
  draft: { label: '草稿中', short: '草稿', tone: 'amber', order: 2 },
  review: { label: '审稿中', short: '审稿', tone: 'ink', order: 3 },
  generated: { label: '待确认', short: '待确认', tone: 'amber', order: 3 },
  rework: { label: '需返修', short: '返修', tone: 'red', order: 3 },
  final: { label: '已提交', short: '已提交', tone: 'green', order: 4 },
};

const STAGES: ChapterStage[] = ['empty', 'outline', 'draft', 'review', 'generated', 'rework', 'final'];

export function stageOf(status: string | null | undefined): ChapterStage {
  const s = String(status ?? '') as ChapterStage;
  return STAGES.includes(s) ? s : 'empty';
}

/** 展示用：final + 摘要已确认 = 已完成（仅前端派生，不写库） */
export function stageLabel(status: string | null | undefined, summaryConfirmed = false): string {
  if (status === 'final') return summaryConfirmed ? '已完成' : '已提交';
  return STAGE_META[stageOf(status)].label;
}

export function stageTone(status: string | null | undefined, summaryConfirmed = false): StageTone {
  if (status === 'final') return summaryConfirmed ? 'green' : 'ink';
  return STAGE_META[stageOf(status)].tone;
}

/** 送审：所有者/编辑，有正文且未定稿 */
export function canSubmitReview(role: WorkRole | null | undefined, status: string, hasBody: boolean) {
  if (role !== 'owner' && role !== 'editor') return false;
  return hasBody && status !== 'final' && status !== 'review';
}

/** 审阅通过 / 退回：所有者与审阅成员 */
export function canReviewChapter(role: WorkRole | null | undefined) {
  return role === 'owner' || role === 'reviewer';
}

/** 定稿：只有所有者（管理员在 workRoleFor 里已按 owner 处理） */
export function canFinalizeChapter(role: WorkRole | null | undefined) {
  return role === 'owner';
}

/** 章节列表/矩阵用的短标签 */
export function stageShort(status: string | null | undefined) {
  return STAGE_META[stageOf(status)].short;
}
