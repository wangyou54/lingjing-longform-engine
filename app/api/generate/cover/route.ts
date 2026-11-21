import { readJsonLimited, BodyTooLargeError } from '@/lib/http-body';
import type { NextRequest } from 'next/server';
import { assertWorkOwner, getCurrentUser } from '@/lib/auth';
import { generateImage } from '@/lib/ai/gateway';
import { COVER_SIZES } from '@/lib/ai/cover';

export const maxDuration = 300;

const SIZES: string[] = COVER_SIZES.map((s) => s.value);
const MAX_CANDIDATES = 4;

/**
 * 封面候选图生成（流式）。
 * 每张图单独走网关的预扣 → 结算 → 失败退款；图片只以 dataURL 回传，不落盘。
 * 用户中断时 req.signal 会中止当前上游请求并退款，已回传的候选仍然可用。
 */
export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) {
    return Response.json({ ok: false, error: '请先登录' }, { status: 401 });
  }

  let body: any = {};
  try {
    body = await readJsonLimited(req, 256_000);
  } catch (e) {
    const tooLarge = e instanceof BodyTooLargeError;
    return Response.json({ ok: false, error: tooLarge ? '请求体过大' : '请求格式错误' }, { status: tooLarge ? 413 : 400 });
  }

  const workId = Number(body.workId);
  if (!workId) return Response.json({ ok: false, error: '缺少作品' }, { status: 400 });

  try {
    assertWorkOwner(workId, user);
  } catch (e) {
    return Response.json({ ok: false, error: e instanceof Error ? e.message : '没有权限' }, { status: 403 });
  }

  const prompt = String(body.prompt || '').trim().slice(0, 1200);
  if (prompt.length < 10) {
    return Response.json({ ok: false, error: '画面描述太短，请补充后再生成' }, { status: 400 });
  }
  const count = Math.min(MAX_CANDIDATES, Math.max(1, Number(body.count) || 1));
  const size = SIZES.includes(String(body.size)) ? String(body.size) : '1024x1536';
  const tier = String(body.tier || '').trim();
  if (!tier) {
    return Response.json({ ok: false, error: '请先选择清晰度档位' }, { status: 400 });
  }
  const modelId = body.modelId ? Number(body.modelId) : null;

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

      let totalCost = 0;
      try {
        send({ type: 'status', text: `正在生成 ${count} 张候选…` });
        for (let i = 0; i < count; i++) {
          if (req.signal.aborted) break;
          try {
            const result = await generateImage(user, {
              prompt,
              size,
              tier,
              modelId,
              taskKey: 'cover_image',
              workId,
              module: '封面',
              note: `AI 生成封面候选 ${i + 1}/${count}`,
              signal: req.signal,
            });
            totalCost += result.cost;
            send({
              type: 'image',
              index: i,
              dataUrl: `data:${result.mime};base64,${result.buffer.toString('base64')}`,
              cost: result.cost,
              model: result.model,
            });
          } catch (e) {
            const code = (e as { code?: string } | undefined)?.code;
            send({
              type: 'error',
              index: i,
              message: e instanceof Error ? e.message : '图片生成失败',
              ...(typeof code === 'string' ? { code } : {}),
            });
            // 上游失败就停止继续出图，避免连续扣费
            break;
          }
        }
        send({ type: 'done', totalCost: Math.round(totalCost * 1000) / 1000 });
      } catch (e) {
        send({ type: 'error', message: e instanceof Error ? e.message : '生成失败' });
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
