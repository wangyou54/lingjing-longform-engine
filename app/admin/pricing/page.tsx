import { getDb } from '@/lib/db';
import { PageHeader, Card, SectionHeading } from '@/components/ui/primitives';
import { PriceManager } from '@/components/admin/PriceManager';
import { PLAN_INFO, POINTS_PER_YUAN } from '@/lib/pricing';
import { fmt } from '@/lib/utils';

export default async function AdminPricingPage() {
  const db = getDb();
  const models = db
    .prepare(
      `SELECT id, model_id, label, kind, price_in, price_out, price_unit, group_name, image_tokens,
              enabled, is_default, vendor
       FROM models WHERE kind IN ('text', 'image') ORDER BY kind, is_default DESC, id`
    )
    .all() as any[];
  const textCount = models.filter((m) => m.kind === 'text').length;
  const imageCount = models.filter((m) => m.kind === 'image').length;
  return (
    <div>
      <PageHeader
        eyebrow="Pricing"
        title="模型价目表"
        desc="文本按「元 / 1M tokens」分别结算输入与输出；图片按「元 / 张」或实际 token 结算。改价后新请求立即生效。"
        actions={
          <span className="chip">
            {textCount} 个文本 · {imageCount} 个图片 · 1 元 = {POINTS_PER_YUAN} 点
          </span>
        }
      />
      <Card className="!p-4">
        <PriceManager models={models} />
      </Card>

      {imageCount === 0 ? (
        <div className="mt-3 rounded-xl border border-amber-300/50 bg-amber-50/70 px-3.5 py-3">
          <p className="text-[11px] font-medium text-amber-900">当前没有图像模型</p>
          <p className="mt-1 text-[10px] leading-relaxed text-amber-800">
            封面 AI 出图会保持引导态并禁用出图按钮，不会伪造可用。请先到
            <a href="/admin/models" className="mx-1 underline decoration-dotted underline-offset-2">模型与网关</a>
            接入 kind=image 的供应商，再回到本页按实际报价填写；缺价时不要填 0 或占位价。
          </p>
        </div>
      ) : null}

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card>
          <SectionHeading title="统一计费口径" desc="不再混用固定任务点数与模型单价。" />
          <div className="space-y-2.5 text-[10px] leading-relaxed text-ink-500">
            <p>
              <span className="font-medium text-ink-700">文本</span>：输入 tokens / 1M × 输入单价 + 输出 tokens / 1M ×
              输出单价，再按 1 元 = 100 点折算并叠加会员折扣。
            </p>
            <p>
              <span className="font-medium text-ink-700">图片</span>：按张模型 = 张数 × 每张价；按 token 报价的渠道 =
              实际输入/输出 tokens 精算，缺少 usage 时使用后台配置的每张估算 tokens。
            </p>
            <p>
              <span className="font-medium text-ink-700">结算链路</span>：请求前按预估用量预扣 → 成功后按实际用量补扣或退还差额 →
              失败 / 中断全额退款。
            </p>
          </div>
        </Card>

        <Card>
          <SectionHeading title="会员折扣" desc="折扣在最后一步折算，不改标价。" />
          <div className="space-y-2">
            {(['free', 'vip', 'svip'] as const).map((plan) => {
              const info = PLAN_INFO[plan];
              return (
                <div key={plan} className="flex items-center justify-between rounded-lg bg-white/55 px-3 py-2 hairline">
                  <div>
                    <p className="text-[11px] font-medium text-ink-800">{info.name}</p>
                    <p className="text-[8.5px] text-ink-400">¥{info.price}/月 · 额度 {fmt(info.quota)}</p>
                  </div>
                  <span className="num text-[12px] text-ink-800">{Math.round(info.discount * 10)} 折</span>
                </div>
              );
            })}
          </div>
        </Card>

        <Card>
          <SectionHeading title="成本保护" desc="四条防线，避免积分消耗失控。" />
          <div className="space-y-2">
            {[
              ['缓存命中', '输入 token × 输入单价 × 30%，输出不计费'],
              ['上下文压缩', '按相关性裁剪，优先保留行为准则与本章规则'],
              ['失败退还', '失败 / 超时 / 审核拒绝不扣费，预扣自动解冻'],
              ['单章熔断', '超过作者设置的单章上限，先征求确认'],
            ].map(([t, d]) => (
              <div key={t} className="rounded-lg bg-white/55 px-3 py-2 hairline">
                <p className="text-[10px] font-medium text-ink-700">{t}</p>
                <p className="mt-0.5 text-[9px] text-ink-400">{d}</p>
              </div>
            ))}
          </div>
        </Card>
      </div>
    </div>
  );
}
