import { getDb } from '@/lib/db';
import { PageHeader, Card, SectionHeading } from '@/components/ui/primitives';
import { PriceManager } from '@/components/admin/PriceManager';
import { PurchaseUrlManager } from '@/components/admin/PurchaseUrlManager';
import { getPurchaseUrlsConfig } from '@/lib/purchase-urls';
import { listPriceVersions } from '@/lib/pricing-center';
import { POINTS_PER_YUAN, SUBSCRIPTION_PLANS, VIP_PLANS } from '@/lib/pricing';
import { fmt, timeAgo } from '@/lib/utils';

export default async function AdminPricingPage() {
  const db = getDb();
  const models = db
    .prepare(
      `SELECT id, model_id, label, kind, provider, price_in, price_out, price_unit, group_name, image_tokens,
              image_tiers, enabled, is_default, vendor, min_plan, cost_in, cost_out,
              context_tier_threshold, price_in_long, price_out_long,
              price_cache_write, price_cache_read, peak_multiplier
       FROM models WHERE kind IN ('text', 'image') ORDER BY kind, is_default DESC, id`
    )
    .all() as any[];
  const purchaseUrls = getPurchaseUrlsConfig();
  const priceVersions = listPriceVersions(6);
  const textCount = models.filter((m) => m.kind === 'text').length;
  const imageCount = models.filter((m) => m.kind === 'image').length;

  return (
    <div>
      <PageHeader
        eyebrow="Pricing"
        title="模型价目与发卡跳转配置"
        desc="所有模型均由 API 同步/手动接入，滑轨支持双向快速涨降价（-80%~+300%）。外链商店网址配置后，计费页「立即购买」即时生效。"
        actions={
          <span className="chip">
            {textCount} 个文本 · {imageCount} 个图片 · 1 元 = {POINTS_PER_YUAN} 点
          </span>
        }
      />

      <Card className="mb-4 !p-4">
        <SectionHeading
          title="外链发卡 / 商店购买链接配置"
          desc="用户点击会员/算力包/重置卡「立即购买」时新窗口跳转，并在站内输入卡密兑换生效。"
        />
        <PurchaseUrlManager initial={purchaseUrls} />
      </Card>

      <Card className="!p-4">
        <PriceManager models={models} />
      </Card>

      {imageCount === 0 ? (
        <div className="mt-3 rounded-xl border border-amber-300/50 bg-amber-50/70 px-3.5 py-3">
          <p className="text-[11px] font-medium text-amber-900">当前没有图像模型</p>
          <p className="mt-1 text-[10px] leading-relaxed text-amber-800">
            封面 AI 出图会保持引导态并禁用出图按钮，不会伪造可用。请先到
            <a href="/admin/models" className="mx-1 underline decoration-dotted underline-offset-2">
              模型与网关
            </a>
            接入 kind=image 的供应商，再回到本页按实际报价填写。
          </p>
        </div>
      ) : null}

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card>
          <SectionHeading title="轨道一 · VIP 算力卡（高性价比）" desc="低门槛、便宜且给周期算力与折扣。" />
          <div className="space-y-2">
            {Object.values(VIP_PLANS).map((info) => (
              <div key={info.key} className="flex items-center justify-between rounded-lg bg-white/55 px-3 py-2 hairline">
                <div>
                  <p className="text-[11px] font-medium text-ink-800">{info.name}</p>
                  <p className="text-[8.5px] text-ink-400">
                    ¥{info.price}/{info.days}天 · {fmt(info.quota)} 点
                  </p>
                </div>
                <span className="num text-[11px] text-ink-800">{Math.round(info.discount * 100)} 折</span>
              </div>
            ))}
          </div>
        </Card>

        <Card>
          <SectionHeading title="轨道二 · 滚动窗口订阅" desc="参考 GPT 3h / Claude 5h 滚动刷新 + 7 天周上限护航。" />
          <div className="space-y-2">
            {Object.values(SUBSCRIPTION_PLANS).map((info) => (
              <div key={info.key} className="flex items-center justify-between rounded-lg bg-white/55 px-3 py-2 hairline">
                <div>
                  <p className="text-[11px] font-medium text-ink-800">{info.name}</p>
                  <p className="text-[8.5px] text-ink-400">
                    ¥{info.price}/月 · 每 {info.windowHours}h 刷新 {fmt(info.dailyQuota)} 点
                  </p>
                </div>
                <span className="num text-[10.5px] text-ink-700">周上限 {fmt(info.weeklyCap)}</span>
              </div>
            ))}
          </div>
        </Card>

        <Card>
          <SectionHeading title="防亏损与开放上下文原则" desc="全面开放上下文窗口，使用越多算力消耗越大。" />
          <div className="space-y-2">
            {[
              ['四层池消耗顺序', '① 体验池(7天/限经济模型) → ② 订阅日刷新 → ③ VIP周期池 → ④ 永久算力'],
              ['长上下文阶梯', '配置 context_tier_threshold 后，超过阈值自动切换长上下文输入/输出单价'],
              ['独立缓存写读', '支持配置 price_cache_write 与 price_cache_read（未设则按 0.3× 输入）'],
              ['重置卡防套利封顶', '额度卡单张最高 +1000点，积分卡最高补至 1400点且月限 3 张'],
            ].map(([t, d]) => (
              <div key={t} className="rounded-lg bg-white/55 px-3 py-2 hairline">
                <p className="text-[10px] font-medium text-ink-700">{t}</p>
                <p className="mt-0.5 text-[9px] text-ink-400">{d}</p>
              </div>
            ))}
          </div>
        </Card>
      </div>

      {priceVersions.length > 0 && (
        <Card className="mt-4">
          <SectionHeading title="已发布价格快照版本" desc="调价后在表格右上角点「发布价格快照」即可固化版本供对账。" />
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {priceVersions.map((v) => (
              <div key={v.id} className="flex items-center justify-between rounded-lg bg-white/60 px-3 py-2 text-[10px] hairline">
                <span className="font-medium text-ink-800">
                  v{v.id} · {v.label}
                </span>
                <span className="text-ink-400">
                  {v.model_count} 模型 · {timeAgo(v.created_at)}
                </span>
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}
