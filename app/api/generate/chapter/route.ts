import { NextRequest } from 'next/server';
import { getCurrentUser } from '@/lib/auth';
import { generateChapterContent } from '@/lib/ai/chapter';

export const maxDuration = 300;

export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) {
    return Response.json({ ok: false, error: '请先登录' }, { status: 401 });
  }
  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return Response.json({ ok: false, error: '请求格式错误' }, { status: 400 });
  }
  const chapterId = Number(body.chapterId);
  const modelId = body.modelId ? Number(body.modelId) : null;
  if (!chapterId) return Response.json({ ok: false, error: '缺少章节' }, { status: 400 });

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (payload: unknown) => {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
      };
      try {
        send({ type: 'status', text: '正在按需检索记忆库…' });
        const result = await generateChapterContent(user, chapterId, modelId);
        send({
          type: 'meta',
          model: result.modelLabel,
          via: result.via,
          cost: result.cost,
          inputTokens: result.inputTokens,
          outputTokens: result.outputTokens,
          files: result.stats.files,
          tokens: result.stats.tokens,
        });
        send({ type: 'status', text: '正在生成整章正文…' });
        const content = result.content;
        const chunks = content.match(/[\s\S]{1,90}/g) || [content];
        for (const chunk of chunks) {
          send({ type: 'chunk', text: chunk });
          await new Promise((r) => setTimeout(r, 22));
        }
        send({ type: 'done' });
      } catch (e) {
        send({ type: 'error', message: e instanceof Error ? e.message : '生成失败' });
      } finally {
        controller.close();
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
