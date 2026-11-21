import { readJsonLimited, BodyTooLargeError } from '@/lib/http-body';
import { NextRequest } from 'next/server';
import { getCurrentUser, workRoleFor } from '@/lib/auth';
import { runChatCommand } from '@/lib/actions/chat';

export const maxDuration = 300;

/**
 * 对话即创作的流式通道。
 *
 * 指令解析返回的是 JSON（reply + actions），不能直接当正文展示。
 * 前端做一件事：维护累计文本，用前缀状态机实时抠出 reply 字段的内容，
 * 在解析过程中就能看到 AI 正在回什么；result 事件带完整动作供落盘后的卡片渲染。
 */
export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return new Response('未登录', { status: 401 });

  let body: any;
  try {
    body = await readJsonLimited(req, 1_000_000);
  } catch (e) {
    const tooLarge = e instanceof BodyTooLargeError;
    return new Response(tooLarge ? '请求体过大' : '请求格式错误', { status: tooLarge ? 413 : 400 });
  }

  const workId = Number(body.workId);
  const message = String(body.message || '');
  if (!workId || !message.trim()) return new Response('缺少参数', { status: 400 });

  const role = workRoleFor(workId, user);
  if (!role) return new Response('无权访问该作品', { status: 403 });
  if (role !== 'owner' && role !== 'editor')
    return new Response(role === 'reviewer' ? '审阅成员不能执行对话指令' : '只读成员不能执行对话指令', { status: 403 });

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (data: any) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(data)}\n\n`));
      try {
        const result = await runChatCommand(user, workId, message, {
          stream: true,
          signal: req.signal,
          onDelta: (text: string) => send({ type: 'delta', text }),
          intent: body.intent,
          assistMode: body.assistMode,
          chapterId: body.chapterId ? Number(body.chapterId) : null,
          selection:
            body.selection && Number.isFinite(Number(body.selection.start)) && Number.isFinite(Number(body.selection.end))
              ? { start: Number(body.selection.start), end: Number(body.selection.end) }
              : null,
          modelId: body.modelId ? Number(body.modelId) : null,
        });
        send({ type: 'result', ...result });
        send({ type: 'done' });
      } catch (e) {
        send({ type: 'error', error: e instanceof Error ? e.message : '指令解析失败' });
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
