import { readJsonLimited, BodyTooLargeError } from '@/lib/http-body';
import { NextRequest } from 'next/server';
import { getCurrentUser } from '@/lib/auth';
import { runAssist } from '@/lib/ai/cowrite';

export const maxDuration = 300;

/**
 * 辅助写作的流式通道。
 *
 * 辅助写作原本走 server action（非流式）：点一下要等 5—40 秒，只有一个转圈。
 * runAssist 本身支持流式，这里用 SSE 暴露出来，体验与整章生成对齐：
 * 逐字可见、可以随时停止、失败自动退款。
 */
export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return new Response('未登录', { status: 401 });

  let body: any;
  try {
    body = await readJsonLimited(req, 512_000);
  } catch (e) {
    const tooLarge = e instanceof BodyTooLargeError;
    return new Response(tooLarge ? '请求体过大' : '请求格式错误', { status: tooLarge ? 413 : 400 });
  }

  const workId = Number(body.workId);
  const chapterId = Number(body.chapterId);
  const mode = String(body.mode || '');
  if (!workId || !chapterId || !mode) return new Response('缺少参数', { status: 400 });
  // 与 AssistMode 的 AI 型分支对齐（check 是本地规则校验，不需要流式）
  const AI_MODES = ['continue', 'polish', 'options', 'proofread', 'deslop', 'screenplay', 'expand', 'condense', 'rewrite', 'from', 'custom'];
  if (!AI_MODES.includes(mode)) return new Response('不支持的辅助模式', { status: 400 });

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (data: any) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(data)}\n\n`));
      try {
        const result = await runAssist(
          user,
          workId,
          chapterId,
          mode as any,
          String(body.content ?? ''),
          body.selection && typeof body.selection === 'object' ? body.selection : null,
          typeof body.instruction === 'string' ? body.instruction.slice(0, 300) : undefined,
          Array.isArray(body.skills) ? body.skills.map(String).slice(0, 8) : undefined,
          {
            stream: true,
            signal: req.signal,
            modelId: typeof body.modelId === 'number' ? body.modelId : null,
            directions: Array.isArray(body.directions) ? body.directions.map(String).slice(0, 4) : undefined,
            targetWords: typeof body.targetWords === 'number' ? body.targetWords : undefined,
            cursor: typeof body.cursor === 'number' ? body.cursor : null,
            onDelta: (text: string) => send({ type: 'delta', text }),
          }
        );
        send({ type: 'result', ...result });
        send({ type: 'done' });
      } catch (e) {
        send({ type: 'error', error: e instanceof Error ? e.message : '辅助生成失败' });
      }
      controller.close();
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    },
  });
}
