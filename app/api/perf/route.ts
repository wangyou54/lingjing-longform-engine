import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * 轻量 RUM 指标接收端点（V5 §9.3）：
 * 仅接收聚合后的 Web Vitals 数值（LCP/INP/CLS/TTFB/FCP），不记录任何用户敏感内容。
 */
export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => null)) as {
      name?: unknown;
      value?: unknown;
      rating?: unknown;
      route?: unknown;
    } | null;

    if (
      !body ||
      typeof body.name !== 'string' ||
      typeof body.value !== 'number' ||
      !Number.isFinite(body.value)
    ) {
      return NextResponse.json({ ok: false }, { status: 400 });
    }

    if (process.env.NODE_ENV === 'development') {
      const route = typeof body.route === 'string' ? body.route.slice(0, 80) : '-';
      console.debug(`[perf] ${body.name}=${Math.round(body.value * 100) / 100} (${String(body.rating || '')}) ${route}`);
    }
    return new NextResponse(null, { status: 204 });
  } catch {
    return new NextResponse(null, { status: 204 });
  }
}
