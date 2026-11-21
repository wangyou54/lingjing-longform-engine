import { readJsonLimited, BodyTooLargeError } from '@/lib/http-body';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * 错误边界的服务端日志落点。
 *
 * 之前错误边界只在浏览器 console 打一行，服务端日志里查不到「哪个路由、什么错误、
 * 哪个构建」。这里把路由、错误摘要、digest 与时间戳统一记到服务端，方便以后定位。
 * 只写日志，不落库、不做任何业务操作。
 */
function clip(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  // 去掉换行，避免伪造多行日志
  return value.replace(/[\r\n]+/g, ' ').slice(0, max);
}

export async function POST(req: Request) {
  let body: unknown = null;
  try {
    body = await readJsonLimited(req, 64_000);
  } catch (e) {
    const tooLarge = e instanceof BodyTooLargeError;
    return NextResponse.json({ ok: false, error: tooLarge ? '请求体过大' : '请求格式错误' }, { status: tooLarge ? 413 : 400 });
  }
  const raw = (body ?? {}) as Record<string, unknown>;
  const entry = {
    at: clip(raw.at, 40) || new Date().toISOString(),
    route: clip(raw.route, 300),
    digest: clip(raw.digest, 200),
    name: clip(raw.name, 100),
    message: clip(raw.message, 500),
  };
  console.error('[page-error]', JSON.stringify(entry));
  return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
}
