import { NextRequest, NextResponse } from 'next/server';
import { rateLimit } from '@/lib/rate-limit';
import { isSameOrigin } from '@/lib/csrf';

const COOKIE = 'lj_session';

const AI_API_PREFIX = ['/api/generate', '/api/chat', '/api/cowrite'];
const WRITE_API_PREFIX = [
  '/api/generate',
  '/api/chat',
  '/api/cowrite',
  '/api/covers/upload',
  '/api/skills/upload',
  '/api/admin',
];

function clientIp(req: NextRequest): string {
  // 只有部署在自管反向代理之后、且显式设置 LJ_TRUST_PROXY=1 时才信任转发头，
  // 并取链尾（最近一跳，反代看到的真实对端）。X-Forwarded-For 链首由客户端完全
  // 可控，直接取首值等于没有限流；直连部署一律按本机处理。
  if (process.env.LJ_TRUST_PROXY === '1') {
    const forwarded = req.headers.get('x-forwarded-for');
    if (forwarded) {
      const hops = forwarded
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      if (hops.length) return hops[hops.length - 1];
    }
    return req.headers.get('x-real-ip') || 'local';
  }
  return 'local';
}

function isWriteMethod(method: string) {
  return method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS';
}

function limited(key: string, limit: number, windowMs: number, message: string) {
  const result = rateLimit(key, limit, windowMs);
  if (result.allowed) return null;
  return NextResponse.json(
    { ok: false, error: message },
    { status: 429, headers: { 'Retry-After': String(result.retryAfter) } }
  );
}

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const method = req.method;
  const hasSession = !!req.cookies.get(COOKIE)?.value;

  const isProtectedPage = pathname === '/app' || pathname.startsWith('/app/') || pathname === '/admin' || pathname.startsWith('/admin/');
  const isLoginPage = pathname === '/login' || pathname === '/register';
  const isApi = pathname.startsWith('/api/');

  // 统一写操作同源校验（Server Actions 与 API 都覆盖）
  if (isWriteMethod(method) && (isProtectedPage || isLoginPage || isApi) && !isSameOrigin(req.headers)) {
    return NextResponse.json({ ok: false, error: '请求来源校验失败，请刷新页面后重试' }, { status: 403 });
  }

  // 登录 / 注册限流：防暴力破解
  if (isLoginPage && method === 'POST') {
    const blocked = limited(`auth:${clientIp(req)}`, 10, 5 * 60_000, '登录尝试过于频繁，请 5 分钟后再试');
    if (blocked) return blocked;
  }

  // AI 生成类接口：按会话优先、IP 兜底限流
  if (AI_API_PREFIX.some((p) => pathname.startsWith(p)) && method === 'POST') {
    const token = req.cookies.get(COOKIE)?.value;
    const blocked = limited(`ai:${token ? `u:${token.slice(0, 16)}` : `ip:${clientIp(req)}`}`, 30, 60_000, '生成请求过于频繁，请稍后再试');
    if (blocked) return blocked;
  }

  // 其他写 API 的宽松限流，避免单客户端刷爆
  if (isApi && isWriteMethod(method) && !AI_API_PREFIX.some((p) => pathname.startsWith(p))) {
    const blocked = limited(`api:${clientIp(req)}`, 120, 60_000, '请求过于频繁，请稍后再试');
    if (blocked) return blocked;
  }

  if (isProtectedPage && !hasSession) {
    const login = new URL('/login', req.url);
    login.searchParams.set('next', pathname);
    return NextResponse.redirect(login);
  }

  const needsSessionApi = WRITE_API_PREFIX.some((p) => pathname.startsWith(p));
  if (needsSessionApi && !hasSession) {
    return NextResponse.json({ ok: false, error: '请先登录' }, { status: 401 });
  }

  return NextResponse.next();
}

export const config = {
  matcher: ['/app/:path*', '/admin/:path*', '/login', '/register', '/api/:path*'],
};
