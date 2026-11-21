import { readJsonLimited, BodyTooLargeError } from '@/lib/http-body';
import type { NextRequest } from 'next/server';
import { assertWorkOwner, getCurrentUser } from '@/lib/auth';
import { generatePrepDraft, type PrepInput, type PrepKind } from '@/lib/ai/prep';
import { failurePayload } from '@/lib/ai/failure';

export const maxDuration = 300;

const KINDS: PrepKind[] = ['world', 'characters', 'power', 'volume', 'chapters'];

/**
 * 前期准备结构化生成（流式）。
 * 只返回草稿与元信息，不写库；客户端中断时 abort 信号会透传到网关并触发全额退款。
 */
export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) {
    return Response.json({ ok: false, error: '请先登录' }, { status: 401 });
  }

  let body: any = {};
  try {
    body = await readJsonLimited(req, 1_000_000);
  } catch (e) {
    const tooLarge = e instanceof BodyTooLargeError;
    return Response.json({ ok: false, error: tooLarge ? '请求体过大' : '请求格式错误' }, { status: tooLarge ? 413 : 400 });
  }

  const workId = Number(body.workId);
  const kind = String(body.kind || '') as PrepKind;
  const modelId = body.modelId ? Number(body.modelId) : null;
  if (!workId) return Response.json({ ok: false, error: '缺少作品' }, { status: 400 });
  if (!KINDS.includes(kind)) return Response.json({ ok: false, error: '不支持的生成类型' }, { status: 400 });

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
        send({ type: 'status', text: '正在读取大纲与记忆库…' });
        let announced = false;
        const pushDelta = (delta: string) => {
          if (!announced) {
            announced = true;
            send({ type: 'status', text: '正在生成结构化草稿…' });
          }
          send({ type: 'chunk', text: delta });
        };

        const result = await generatePrepDraft(
          user,
          workId,
          kind,
          (body.input || {}) as PrepInput,
          modelId,
          pushDelta,
          req.signal
        );
        send({ type: 'meta', ...result.meta });
        send({ type: 'draft', data: result.draft });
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
