'use server';

import { getCurrentUser, workRoleFor } from '../auth';
import { runAssist, type AssistMode } from '../ai/cowrite';

const MODES: AssistMode[] = [
  'continue',
  'polish',
  'options',
  'check',
  'proofread',
  'deslop',
  'screenplay',
  'expand',
  'condense',
  'rewrite',
  'from',
];

/** 辅助写作：用户自己写，AI 只补一段/润一段/改一段/给方向/做检查 */
export async function assistWriteAction(
  workId: number,
  chapterId: number,
  mode: AssistMode,
  content: string,
  selection?: { start: number; end: number } | null,
  instruction?: string,
  skillKeys?: string[],
  options?: {
    modelId?: number | null;
    directions?: string[];
    targetWords?: number;
    cursor?: number | null;
  }
) {
  try {
    const u = await getCurrentUser();
    if (!u) throw new Error('请先登录');
    if (!MODES.includes(mode)) throw new Error('未知辅助模式');
    const role = workRoleFor(workId, u);
    if (!role) throw new Error('无权访问该作品');
    if (role !== 'owner' && role !== 'editor')
      throw new Error(role === 'reviewer' ? '审阅成员不能使用辅助写作' : '只读成员不能使用辅助写作');
    const res = await runAssist(u, workId, chapterId, mode, content, selection, instruction, skillKeys, {
      modelId: options?.modelId ?? null,
      directions: Array.isArray(options?.directions) ? options.directions.map(String).slice(0, 4) : undefined,
      targetWords: options?.targetWords,
      cursor: options?.cursor,
    });
    return { ok: true, ...res };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '辅助失败' };
  }
}
