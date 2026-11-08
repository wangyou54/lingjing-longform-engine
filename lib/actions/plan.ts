'use server';

import { revalidatePath } from 'next/cache';
import { getDb } from '@/lib/db';
import { assertWorkOwner, getCurrentUser } from '@/lib/auth';
import {
  applyPlanJob,
  discardPlanJob,
  planSnapshot,
  requestPlanStop,
  retryPlanUnit,
  startPlanJob,
  type PlanSnapshot,
} from '@/lib/plan-runner';
import { logActivity } from '@/lib/activity';
import { CHAT_INPUT_MAX, overChatInputLimit } from '@/lib/chat';

type Mode = 'economy' | 'fast';
type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

function text(v: unknown, max = CHAT_INPUT_MAX) {
  return String(v ?? '').trim().slice(0, max);
}

/**
 * 对话即创作：从一句需求启动「全书逐卷规划」后台任务。
 * 立刻返回 jobId（不阻塞对话），进度由 plan_jobs / plan_units 持久化。
 */
export async function startPlanChatAction(
  workId: number,
  requirement: string,
  modelId: number | null,
  mode: Mode
): Promise<Result<{ jobId: number; messageId: number; reused: boolean }>> {
  try {
    const u = await getCurrentUser();
    if (!u) return { ok: false, error: '请先登录' };
    assertWorkOwner(workId, u);
    const rawReq = String(requirement ?? '').trim();
    if (!rawReq) return { ok: false, error: '先说明要规划什么样的全书' };
    const tooLong = overChatInputLimit(rawReq);
    if (tooLong) return { ok: false, error: tooLong };
    const req = text(rawReq);

    const db = getDb();
    const { jobId, reused } = startPlanJob({
      workId,
      userId: u.id,
      modelId,
      requirement: req,
      source: 'chat',
      mode,
      autoApply: false,
    });

    if (reused) {
      const exists = db
        .prepare(`SELECT id FROM chat_messages WHERE work_id = ? AND meta LIKE ? ORDER BY id DESC LIMIT 1`)
        .get(workId, `%"planJobId":${jobId}%`) as { id: number } | undefined;
      if (exists) {
        revalidatePath(`/app/works/${workId}`);
        return { ok: true, jobId, messageId: exists.id, reused: true };
      }
    }

    const meta = JSON.stringify({ target: 'outline_full', planJobId: jobId, mode });
    const userMsgId = Number(
      db
        .prepare(
          `INSERT INTO chat_messages (work_id, user_id, role, content, actions, intent, model_id, meta)
           VALUES (?, ?, 'user', ?, '[]', 'plan', ?, ?)`
        )
        .run(workId, u.id, req, modelId ?? null, meta).lastInsertRowid
    );
    const assistantId = Number(
      db
        .prepare(
          `INSERT INTO chat_messages (work_id, user_id, role, content, actions, intent, model_id, proposal, proposal_status, meta)
           VALUES (?, ?, 'assistant', ?, '[]', 'setup', ?, ?, 'pending', ?)`
        )
        .run(
          workId,
          u.id,
          `已开始全书规划：AI 在后台逐卷拆解章节。可以关掉页面，进度会保存在服务端，回来继续看。`,
          modelId ?? null,
          JSON.stringify({ target: 'outline_full', jobId, mode }),
          JSON.stringify({ target: 'outline_full', planJobId: jobId, mode, input_message_id: userMsgId })
        ).lastInsertRowid
    );
    logActivity(workId, u.id, 'chat_apply', '对话发起全书规划 · 后台逐卷生成', { jobId, mode });
    revalidatePath(`/app/works/${workId}`);
    return { ok: true, jobId, messageId: assistantId, reused: false };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '启动全书规划失败' };
  }
}

/** 大纲页：逐卷补全全部章节卡（完成后只填空章节，不覆盖已写正文） */
export async function startOutlinePlanAction(
  workId: number,
  requirement: string,
  modelId: number | null,
  mode: Mode,
  autoApply = false
): Promise<Result<{ jobId: number; reused: boolean }>> {
  try {
    const u = await getCurrentUser();
    if (!u) return { ok: false, error: '请先登录' };
    assertWorkOwner(workId, u);
    const { jobId, reused } = startPlanJob({
      workId,
      userId: u.id,
      modelId,
      requirement: text(requirement),
      source: 'outline',
      mode,
      autoApply,
    });
    revalidatePath(`/app/works/${workId}`);
    return { ok: true, jobId, reused };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '启动全书规划失败' };
  }
}

export async function stopPlanJobAction(workId: number, jobId: number): Promise<Result> {
  try {
    const u = await getCurrentUser();
    if (!u) return { ok: false, error: '请先登录' };
    assertWorkOwner(workId, u);
    const stopped = requestPlanStop(workId, jobId);
    if (!stopped) return { ok: false, error: '任务已经结束或不存在' };
    revalidatePath(`/app/works/${workId}`);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '停止失败' };
  }
}

export async function retryPlanUnitAction(workId: number, jobId: number, unitId: number): Promise<Result> {
  try {
    const u = await getCurrentUser();
    if (!u) return { ok: false, error: '请先登录' };
    assertWorkOwner(workId, u);
    const ok = retryPlanUnit(workId, jobId, unitId);
    if (!ok) return { ok: false, error: '这条单元不能重试（任务已采纳/丢弃或权限不足）' };
    revalidatePath(`/app/works/${workId}`);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '重试失败' };
  }
}

/** 采纳：对话场景 replace，大纲页场景 fill；同一套写库逻辑 */
export async function applyPlanJobAction(
  workId: number,
  jobId: number,
  strategy: 'replace' | 'fill',
  messageId?: number
): Promise<Result<{ volumes: number; chapters: number; note: string }>> {
  try {
    const u = await getCurrentUser();
    if (!u) return { ok: false, error: '请先登录' };
    assertWorkOwner(workId, u);
    const res = await applyPlanJob(workId, u.id, jobId, strategy);
    if (messageId) {
      getDb()
        .prepare(`UPDATE chat_messages SET proposal_status = 'applied' WHERE id = ? AND work_id = ? AND user_id = ?`)
        .run(messageId, workId, u.id);
    }
    revalidatePath(`/app/works/${workId}`);
    return { ok: true, volumes: res.volumes, chapters: res.chapters, note: res.note };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '采纳失败' };
  }
}

/** 丢弃：只改任务状态，volumes / chapters 从未被写入，不会留半成品 */
export async function discardPlanJobAction(workId: number, jobId: number, messageId?: number): Promise<Result> {
  try {
    const u = await getCurrentUser();
    if (!u) return { ok: false, error: '请先登录' };
    assertWorkOwner(workId, u);
    const ok = discardPlanJob(workId, u.id, jobId);
    if (!ok) return { ok: false, error: '任务不存在或无权操作' };
    if (messageId) {
      getDb()
        .prepare(`UPDATE chat_messages SET proposal_status = 'discarded' WHERE id = ? AND work_id = ? AND user_id = ?`)
        .run(messageId, workId, u.id);
    }
    revalidatePath(`/app/works/${workId}`);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '丢弃失败' };
  }
}

/** 读取进度（页面刷新/重启后也走这里恢复，不依赖页面内存） */
export async function getPlanSnapshotAction(workId: number, jobId: number): Promise<Result<{ snapshot: PlanSnapshot }>> {
  try {
    const u = await getCurrentUser();
    if (!u) return { ok: false, error: '请先登录' };
    assertWorkOwner(workId, u);
    const snapshot = planSnapshot(workId, jobId);
    if (!snapshot) return { ok: false, error: '任务不存在' };
    return { ok: true, snapshot };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '读取进度失败' };
  }
}
