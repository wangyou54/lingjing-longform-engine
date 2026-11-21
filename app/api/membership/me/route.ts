import { getCurrentUser } from '@/lib/auth';
import { entitlementSnapshot, listEntitlementLedger } from '@/lib/entitlements';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/membership/me
 *
 * 方案 6.35.9：会员状态、到期时间与权益余额。
 * 到期/宽限期由日期实时推导，不依赖定时任务，所以这里读到的状态永远是最新的。
 */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: '请先登录' }, { status: 401 });

  const snap = entitlementSnapshot(user);
  return Response.json({
    format: 'lingjing-membership',
    version: 1,
    ...snap,
    ledger: listEntitlementLedger(user.id, 10),
  });
}
