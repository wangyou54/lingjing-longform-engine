import { readJsonLimited, BodyTooLargeError } from '@/lib/http-body';
import type { NextRequest } from 'next/server';
import { assertWorkOwner, getCurrentUser } from '@/lib/auth';
import { previewBookPlanStreamAI } from '@/lib/ai/setup';
import { resolvePlanMode } from '@/lib/ai/planbook';
import { overChatInputLimit } from '@/lib/chat';
import { failurePayload } from '@/lib/ai/failure';

export const maxDuration = 300;

/**
 * 全书规划 · 分阶段流式预览。
 * 事件：status（阶段文案）/ chunk（文本增量 + 阶段 + 卷号 + 章节区间）/ warning / meta / draft / error / done
 * 只返回规划，不写库；客户端断开时 abort 会透传到网关，进行中的调用全额退款。
 */
export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ ok: false, error: '请先登录' }, { status: 401 });

  let body: any = {};
  try {
    body = await readJsonLimited(req, 1_000_000);
  } catch (e) {
    const tooLarge = e instanceof BodyTooLargeError;
    return Response.json({ ok: false, error: tooLarge ? '请求体过大' : '请求格式错误' }, { status: tooLarge ? 413 : 400 });
  }

  const workId = Number(body.workId);
  const modelId = body.modelId ? Number(body.modelId) : null;
  const requirement = String(body.requirement || '').trim();
  const mode = resolvePlanMode(body.mode);
  if (!workId) return Response.json({ ok: false, error: '缺少作品' }, { status: 400 });
  const tooLong = overChatInputLimit(requirement);
  if (tooLong) return Response.json({ ok: false, error: tooLong }, { status: 400 });

  try {
    assertWorkOwner(workId, user);
  } catch (e) {
    return Response.json({ ok: false, error: e instanceof Error ? e.message : '没有权限' }, { status: 403 });
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      let closed = false;
      const send = (payload: unknown) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
        } catch {
          closed = true;
        }
      };

      try {
        send({ type: 'status', text: '正在读取作品设定与篇幅规划…' });
        const result = await previewBookPlanStreamAI(user, workId, requirement, modelId, mode, {
          signal: req.signal,
          onStatus: (text) => send({ type: 'status', text }),
          onDelta: (ev) => send({ type: 'chunk', stage: ev.stage, volumeIdx: ev.volumeIdx ?? null, range: ev.range ?? '', text: ev.delta }),
        });
        for (const message of result.warnings) send({ type: 'warning', message });
        send({ type: 'meta', ...result.meta });
        send({
          type: 'draft',
          data: { plan: result.plan, config: result.config, hasBody: result.hasBody, meta: result.meta },
        });
        send({ type: 'done' });
      } catch (e) {
        const code = (e as { code?: string } | undefined)?.code;
        send({
          type: 'error',
          message: e instanceof Error ? e.message : '生成失败',
          ...(typeof code === 'string' ? { code } : {}),
          ...failurePayload(typeof code === 'string' ? code : undefined),
        });
      } finally {
        closed = true;
        try {
          controller.close();
        } catch {
          // 客户端已断开
        }
      }
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
}
