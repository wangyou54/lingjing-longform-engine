import { NextRequest, NextResponse } from 'next/server';
import { createCaptchaChallenge } from '@/lib/captcha';
import { rateLimit } from '@/lib/rate-limit';

export async function GET(req: NextRequest) {
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'local';
  const rl = rateLimit(`captcha:${ip}`, 40, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { ok: false, error: '请求过于频繁，请稍后再试' },
      { status: 429, headers: { 'Retry-After': String(rl.retryAfter) } }
    );
  }
  const challenge = createCaptchaChallenge();
  return NextResponse.json(challenge, {
    headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate' },
  });
}
