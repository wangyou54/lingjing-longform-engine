import { readJsonLimited, BodyTooLargeError } from '@/lib/http-body';
import { NextRequest } from 'next/server';
import { getCurrentUser } from '@/lib/auth';
import { generateChapterSegments, generateChapterStream } from '@/lib/ai/chapter';
import { failurePayload } from '@/lib/ai/failure';

export const maxDuration = 300;

/**
 * 整章流式生成。
 *
 * 与旧实现的区别：以前是先等上游把整章写完，再把结果切片「假装」流式播出来，
 * 用户仍要干等 60—150 秒；现在直接转发上游的增量，首字节通常在 1—3 秒内到达。
 * 事件协议保持不变（status / meta / chunk / done / error），前端无需改动。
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
  const chapterId = Number(body.chapterId);
  const modelId = body.modelId ? Number(body.modelId) : null;
  const segments = body.mode === 'segments';
  // 本次生成临时选择的技能包；不传则沿用作品挂载的
  const skillKeys = Array.isArray(body.skills) ? body.skills.map(String).slice(0, 8) : undefined;
  if (!chapterId) return Response.json({ ok: false, error: '缺少章节' }, { status: 400 });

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
        send({ type: 'status', text: '正在按需检索记忆库…' });
        let announced = false;
        const pushDelta = (delta: string) => {
          if (!announced) {
            announced = true;
            send({ type: 'status', text: '正在生成整章正文…' });
          }
          send({ type: 'chunk', text: delta });
        };

        if (segments) {
          const result = await generateChapterSegments(
            user,
            chapterId,
            modelId,
            pushDelta,
            (text) => send({ type: 'status', text }),
            req.signal,
            skillKeys
          );
          send({
            type: 'meta',
            model: result.modelLabel,
            cost: result.cost,
            inputTokens: result.inputTokens,
            outputTokens: result.outputTokens,
            files: result.stats.files,
            tokens: result.stats.tokens,
            words: result.words,
            segments: result.segments,
            skills: result.skillReport,
            interrupted: result.interrupted,
            failReason: result.failReason,
          });
        } else {
          const result = await generateChapterStream(
            user,
            chapterId,
            modelId,
            pushDelta,
            (info) => send({ type: 'status', text: `使用模型 ${info.model} 正在生成…` }),
            req.signal,
            skillKeys
          );
          send({
            type: 'meta',
            model: result.modelLabel,
            via: result.via,
            cost: result.cost,
            inputTokens: result.inputTokens,
            outputTokens: result.outputTokens,
            files: result.stats.files,
            tokens: result.stats.tokens,
            words: result.words,
            skills: result.skillReport,
          });
        }
        send({ type: 'done' });
      } catch (e) {
        // 错误码用于前端给出可操作入口（充值 / 切换模型 / 重试），message 保持原样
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
          // 客户端已断开时 close 会抛错，忽略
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
