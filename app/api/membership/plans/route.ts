import { getCurrentUser } from '@/lib/auth';
import { ENTITLEMENTS, membershipSnapshot } from '@/lib/entitlements';
import { PLAN_INFO } from '@/lib/pricing';
import type { Plan } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/membership/plans
 *
 * 方案 6.35.9：套餐、周期、价格与权益边界。
 * 只给「能力边界」，具体额度与价格以后台配置为准，避免把运营数字写死在前端。
 */
export async function GET() {
  const user = await getCurrentUser();

  const plans = (['free', 'vip', 'svip'] as Plan[]).map((key) => {
    const info = PLAN_INFO[key];
    return {
      plan: key,
      name: info.name,
      priceMonthly: info.price,
      discount: info.discount,
      quota: info.quota,
      tagline: info.tagline,
      perks: info.perks,
      chapterLimit: info.chapterLimit,
    };
  });

  return Response.json({
    format: 'lingjing-membership-plans',
    version: 1,
    plans,
    entitlements: ENTITLEMENTS,
    cycles: [
      { key: 'monthly', label: '月付', months: 1 },
      { key: 'quarterly', label: '季付', months: 3 },
      { key: 'yearly', label: '年付', months: 12 },
    ],
    current: user ? membershipSnapshot(user) : null,
  });
}
