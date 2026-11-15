/**
 * 热榜风向 · 封面代理。
 *
 * GET /api/rankscan/cover?k=<listKey>&r=<名次>：
 * 地址不进客户端参数（防开放代理），按当前用户最新快照反查该书的封面地址，
 * 服务端抓取后按文件头校验图片再回给浏览器。取不到回 404，界面画文字封面。
 */

import { NextRequest } from 'next/server';
import { getCurrentUser } from '@/lib/auth';
import { latestSnapshot } from '@/lib/rankscan/store';
import { safeFetchImage, SafeFetchError } from '@/lib/rankscan/safe-fetch';

export const maxDuration = 30;

export async function GET(req: NextRequest) {
  const u = await getCurrentUser();
  if (!u) return new Response('未登录', { status: 401 });

  const listKey = String(req.nextUrl.searchParams.get('k') || '').slice(0, 200);
  const rank = Math.round(Number(req.nextUrl.searchParams.get('r') || 0));
  if (!listKey || !rank) return new Response('参数不对', { status: 400 });

  const snap = latestSnapshot(u.id, listKey);
  const book = snap?.books.find((b) => b.rank === rank);
  if (!book?.cover) return new Response('没有封面', { status: 404 });

  try {
    const image = await safeFetchImage(book.cover, { signal: req.signal, timeoutMs: 8000 });
    return new Response(new Uint8Array(image.bytes), {
      headers: {
        'Content-Type': image.contentType,
        'Cache-Control': 'private, max-age=86400',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (e) {
    if (e instanceof SafeFetchError && e.kind === 'forbidden') return new Response('地址不允许', { status: 400 });
    return new Response('封面取不到', { status: 404 });
  }
}
