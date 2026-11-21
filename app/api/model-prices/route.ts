import { getCurrentUser } from '@/lib/auth';
import { allModelPriceCards, latestPriceVersionId } from '@/lib/pricing-center';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/model-prices
 *
 * 方案 6.38.8：按模型读取独立价目表。
 * 不返回 api_key / api_base 等接入字段；未定价模型也会列出，但 priced=false。
 */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: '请先登录' }, { status: 401 });

  const cards = allModelPriceCards();
  return Response.json({
    format: 'lingjing-model-prices',
    version: 1,
    priceVersion: latestPriceVersionId(),
    plan: user.plan,
    models: cards.map((c) => ({
      modelId: c.model.id,
      label: c.model.label,
      kind: c.kind,
      vendor: c.model.vendor,
      currency: c.model.currency,
      priceUnit: c.priceUnit,
      inputPrice: c.inputPrice,
      outputPrice: c.outputPrice,
      minPlan: c.minPlan,
      priced: c.kind === 'text' ? c.inputPrice > 0 && c.outputPrice > 0 : c.tiers.some((t) => t.price > 0),
      tiers: c.tiers,
      priceText: c.priceText,
      tasks: c.tasks,
    })),
  });
}
