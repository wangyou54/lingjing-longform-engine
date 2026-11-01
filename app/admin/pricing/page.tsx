import { getDb } from '@/lib/db';
import { PageHeader, Card, SectionHeading } from '@/components/ui/primitives';
import { PriceManager } from '@/components/admin/PriceManager';
import { PLAN_INFO } from '@/lib/pricing';
import { fmt } from '@/lib/utils';

export default async function AdminPricingPage() {
  const db = getDb();
  const tasks = db.prepare(`SELECT * FROM task_prices ORDER BY enabled DESC, points DESC`).all() as any[];
  const total = db.prepare(`SELECT COUNT(*) AS n FROM task_prices WHERE enabled = 1`).get() as any;
  const avg = db.prepare(`SELECT AVG(points) AS n FROM task_prices WHERE enabled = 1`).get() as any;
  return (
    <div>
      <PageHeader
        eyebrow="Pricing"
        title="任务价目表"
        desc="常用任务一口价，与所选模型和 token 用量无关。价格可预期，运营按平均成本区间调整。"
        actions={<span className="chip">{total.n} 个在售任务 · 均价 {fmt(Number(avg.n), 1)} 积分</span>}
      />
      <Card className="!p-4">
        <PriceManager tasks={tasks} />
      </Card>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card>
          <SectionHeading title="三层混合计费" desc="订阅层、按次层、按量层共享同一套算力积分。" />
          <div className="space-y-2.5 text-[10px] leading-relaxed text-ink-500">
            <p><span className="font-medium text-ink-700">订阅层</span>：月费会员先发额度，额度优先于充值积分消耗。</p>
            <p><span className="font-medium text-ink-700">按次层</span>：标准任务一口价，失败与审核拒绝自动退还。</p>
            <p><span className="font-medium text-ink-700">按量层</span>：超额与自定义任务按“输入 token × 输入单价 + 输出 token × 输出单价”精算。</p>
          </div>
        </Card>

        <Card>
          <SectionHeading title="会员折扣" desc="折扣在最后一步折算，不影响一口价标价。" />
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
          <SectionHeading title="成本保护" desc="三层防线，避免积分消耗失控。" />
          <div className="space-y-2">
            {[
              ['缓存命中', '只算增量 token，不重复计费'],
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
