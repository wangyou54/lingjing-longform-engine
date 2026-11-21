'use client';

import Link from 'next/link';
import { ArrowRight, Flame, Gift, Infinity as InfinityIcon, Layers, RefreshCw, Sparkles, Timer } from 'lucide-react';
import { Meter } from '@/components/ui/Meter';
import { Badge, Card, SectionHeading } from '@/components/ui/primitives';
import { BillingModeSelector } from '@/components/billing/BillingModeSelector';
import type { QuotaPoolSnapshot } from '@/lib/quota-pool';
import { cn, fmt } from '@/lib/utils';

function formatCountdown(resetAt: string | null | undefined): string {
  if (!resetAt) return '';
  const target = new Date(resetAt.includes('T') ? resetAt : resetAt.replace(' ', 'T')).getTime();
  if (Number.isNaN(target)) return '';
  const diff = Math.max(0, target - Date.now());
  const mins = Math.ceil(diff / 60000);
  if (mins <= 0) return '即将刷新';
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h > 0 ? `${h} 小时 ${m} 分钟后重置` : `${m} 分钟后重置`;
}

/**
 * 四段式分段额度条（按真实扣费顺序从左到右排列）：
 * - 绿/碧色（#34d399）：① 限时体验池（优先消耗）
 * - 靛紫（#a78bfa）：② 订阅每日刷新池
 * - 蓝段（#7c9cff）：③ VIP / 计量包周期池
 * - 金段（#c9a14a）：④ 永久算力积分池（永不过期，兜底接力）
 */
export function QuotaStackedBar({
  pool,
  dark = true,
  compact = false,
  className,
}: {
  pool: QuotaPoolSnapshot;
  dark?: boolean;
  compact?: boolean;
  className?: string;
}) {
  const empty = pool.totalRemaining <= 0;
  return (
    <div
      className={cn(
        'w-full overflow-hidden rounded-full',
        compact ? 'h-1.5' : 'h-2.5',
        dark ? 'bg-white/10' : 'bg-ink-900/[0.08]',
        className
      )}
      role="img"
      aria-label={`总可用算力 ${fmt(Math.round(pool.totalRemaining))} 点`}
    >
      {!empty && (
        <div className="flex h-full w-full">
          {pool.promoSharePct > 0 && (
            <div
              className="h-full bg-[#34d399] transition-all duration-500 ease-out"
              style={{ width: `${pool.promoSharePct}%` }}
              title={`① 体验池 ${Math.round(pool.promoRemaining)} 点`}
            />
          )}
          {pool.subQuotaSharePct > 0 && (
            <div
              className="h-full bg-[#a78bfa] transition-all duration-500 ease-out"
              style={{ width: `${pool.subQuotaSharePct}%` }}
              title={`② 订阅日刷新池 ${Math.round(pool.subQuotaRemaining)} 点`}
            />
          )}
          {pool.quotaSharePct > 0 && (
            <div
              className="h-full bg-[#7c9cff] transition-all duration-500 ease-out"
              style={{ width: `${pool.quotaSharePct}%` }}
              title={`③ VIP周期池 ${Math.round(pool.quotaRemaining)} 点`}
            />
          )}
          {pool.permanentSharePct > 0 && (
            <div
              className="h-full bg-[#c9a14a] transition-all duration-500 ease-out"
              style={{ width: `${pool.permanentSharePct}%` }}
              title={`④ 永久算力池 ${Math.round(pool.permanentRemaining)} 点`}
            />
          )}
        </div>
      )}
    </div>
  );
}

/**
 * 完整 4 层额度池与额度条面板：
 * 展示体验池 / 订阅每日刷新池 / VIP 周期池 / 永久算力池的余量、比例、失效规则与重置卡入口。
 */
export function QuotaPoolPanel({
  pool,
  packCount = 0,
  packExpiringSoon = 0,
  cards,
  actionsSlot,
}: {
  pool: QuotaPoolSnapshot;
  packCount?: number;
  packExpiringSoon?: number;
  cards?: { quota_reset: number; points_reset: number };
  actionsSlot?: React.ReactNode;
}) {
  return (
    <Card>
      <SectionHeading
        title="4 层额度池与消耗顺序"
        desc="系统严格按「① 限时体验 → ② 订阅日刷新 → ③ VIP 周期池 → ④ 永久算力」顺序扣费，最大限度保护您的永久资产。"
        action={
          <div className="flex flex-wrap items-center gap-1.5">
            {pool.lowQuota && <Badge tone="amber">余额偏低</Badge>}
            {cards && (cards.quota_reset > 0 || cards.points_reset > 0) && (
              <Badge tone="green">
                卡包 {cards.quota_reset + cards.points_reset} 张
              </Badge>
            )}
            <Badge tone="ink">总可用 {fmt(Math.round(pool.totalRemaining))} 点</Badge>
          </div>
        }
      />

      {/* 总览分段额度条 */}
      <div className="mb-4 rounded-2xl border border-ink-900/[0.07] bg-ink-900/[0.025] p-4">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <span className="flex items-center gap-1.5 font-medium text-ink-800">
            <Layers size={13} className="text-ink-500" /> 四池算力总览
          </span>
          <div className="flex flex-wrap items-center gap-3 text-[10.5px] text-ink-500">
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-[#34d399]" />
              ① 体验 <span className="num font-medium text-ink-800">{pool.promoSharePct}%</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-[#a78bfa]" />
              ② 订阅刷新 <span className="num font-medium text-ink-800">{pool.subQuotaSharePct}%</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-[#7c9cff]" />
              ③ VIP 周期 <span className="num font-medium text-ink-800">{pool.quotaSharePct}%</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-[#c9a14a]" />
              ④ 永久算力 <span className="num font-medium text-ink-800">{pool.permanentSharePct}%</span>
            </span>
          </div>
        </div>
        <QuotaStackedBar pool={pool} dark={false} />
      </div>

      {/* 四池独立进度条 */}
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        {/* 池 1：限时体验池 */}
        <div className="rounded-2xl border border-ink-900/[0.08] bg-white/80 p-3.5">
          <div className="mb-1.5 flex items-start justify-between gap-1.5">
            <div>
              <p className="flex items-center gap-1.5 text-[12px] font-medium text-ink-900">
                <Gift size={13} className="text-[#10b981]" /> ① 限时体验池
              </p>
              <p className="mt-0.5 text-[10px] text-ink-400">
                {pool.promoExpiresAt ? `至 ${pool.promoExpiresAt} 过期` : '签到/抽奖赠点，7天有效'}
              </p>
            </div>
            <Badge tone="green">最优先</Badge>
          </div>
          <div className="my-2.5 flex items-baseline justify-between">
            <span className="num text-[22px] font-light tracking-tight text-ink-900">
              {fmt(Math.round(pool.promoRemaining))}
            </span>
            <span className="num text-[10px] text-ink-400">仅限经济/免费模型</span>
          </div>
          <Meter value={pool.promoRemaining} max={Math.max(1, pool.promoCapacity)} tone="green" />
        </div>

        {/* 池 2：GPT/Claude 滚动窗口订阅池 */}
        <div className="rounded-2xl border border-ink-900/[0.08] bg-white/80 p-3.5">
          <div className="mb-1.5 flex items-start justify-between gap-1.5">
            <div>
              <p className="flex items-center gap-1.5 text-[12px] font-medium text-ink-900">
                <RefreshCw size={13} className="text-[#8b5cf6]" /> ② 订阅滚动窗池
              </p>
              <p className="mt-0.5 text-[10px] text-ink-400">
                {pool.subName
                  ? `${pool.subName} · 每${pool.subWindowHours || 5}小时刷新`
                  : '参考 GPT 3h / Claude 5h 滚动重置'}
              </p>
            </div>
            <Badge tone="ink">{pool.subWindowHours ? `${pool.subWindowHours}h 滚动` : '滚动刷新'}</Badge>
          </div>
          <div className="my-2.5 flex items-baseline justify-between">
            <span className="num text-[22px] font-light tracking-tight text-ink-900">
              {fmt(Math.round(pool.subQuotaRemaining))}
            </span>
            <span className="num text-[10px] text-ink-400">
              窗口 {fmt(Math.round(pool.subQuotaCapacity))} ({pool.subQuotaPct}%)
            </span>
          </div>
          <Meter value={pool.subQuotaRemaining} max={Math.max(1, pool.subQuotaCapacity)} tone="ai" />
          <div className="mt-2 space-y-0.5 text-[9.5px] text-ink-400">
            {pool.subWindowResetAt && (
              <p className="text-[#6d28d9]">{formatCountdown(pool.subWindowResetAt)}</p>
            )}
            {pool.subWeeklyCap > 0 && (
              <p className="num">
                本周已用 {fmt(Math.round(pool.subWeeklyUsed))} / {fmt(pool.subWeeklyCap)}
              </p>
            )}
            {pool.subExpiresAt && <p>订阅至 {pool.subExpiresAt}</p>}
          </div>
        </div>

        {/* 池 3：VIP 周期额度 */}
        <div className="rounded-2xl border border-ink-900/[0.08] bg-white/80 p-3.5">
          <div className="mb-1.5 flex items-start justify-between gap-1.5">
            <div>
              <p className="flex items-center gap-1.5 text-[12px] font-medium text-ink-900">
                <Timer size={13} className="text-[#7c9cff]" /> ③ VIP 周期池
              </p>
              <p className="mt-0.5 text-[10px] text-ink-400">
                {pool.expiresAt ? `有效期至 ${pool.expiresAt}` : '开通 VIP/周卡 或计量包发放'}
              </p>
            </div>
            <Badge tone="default">高性价比</Badge>
          </div>
          <div className="my-2.5 flex items-baseline justify-between">
            <span className="num text-[22px] font-light tracking-tight text-ink-900">
              {fmt(Math.round(pool.quotaRemaining))}
            </span>
            <span className="num text-[10px] text-ink-400">
              基线 {fmt(Math.round(pool.quotaCapacity))} ({pool.quotaPct}%)
            </span>
          </div>
          <Meter value={pool.quotaRemaining} max={Math.max(1, pool.quotaCapacity)} tone="ai" />
          {packCount > 0 && (
            <p className="mt-2 text-[9.5px] text-ink-500">
              含 {packCount} 个计量包{packExpiringSoon > 0 ? `（${packExpiringSoon}个快到期）` : ''}
            </p>
          )}
        </div>

        {/* 池 4：永久算力积分 */}
        <div className="rounded-2xl border border-ink-900/[0.08] bg-white/80 p-3.5">
          <div className="mb-1.5 flex items-start justify-between gap-1.5">
            <div>
              <p className="flex items-center gap-1.5 text-[12px] font-medium text-ink-900">
                <InfinityIcon size={13} className="text-[#c9a14a]" /> ④ 永久算力池
              </p>
              <p className="mt-0.5 text-[10px] text-ink-400">算力包/兑换码所得，永不过期</p>
            </div>
            <Badge tone="amber">兜底保留</Badge>
          </div>
          <div className="my-2.5 flex items-baseline justify-between">
            <span className="num text-[22px] font-light tracking-tight text-ink-900">
              {fmt(Math.round(pool.permanentRemaining))}
            </span>
            <span className="num text-[10px] text-ink-400">参考水位 {fmt(Math.round(pool.permanentBaseline))}</span>
          </div>
          <Meter value={pool.permanentRemaining} max={Math.max(1, pool.permanentBaseline)} tone="gold" />
          <div className="mt-2 flex items-center justify-between text-[9.5px] text-ink-400">
            <span>前面消耗完自动接力</span>
            <Link href="#packs" className="inline-flex items-center gap-0.5 text-ink-700 hover:text-ink-900">
              <Sparkles size={10} /> 购算力 <ArrowRight size={9} />
            </Link>
          </div>
        </div>
      </div>

      <div className="mt-3.5">
        <BillingModeSelector current={pool.billingMode} />
      </div>

      {actionsSlot ? (
        <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 border-t border-ink-900/[0.06] pt-3">
          <span className="inline-flex items-center gap-1.5 text-[10.5px] text-ink-500">
            <Flame size={12} className="text-[#c9a14a]" />
            单日爆肝不够用？使用「重置卡」即时回血（含防套利安全封顶）。
          </span>
          {actionsSlot}
        </div>
      ) : null}
    </Card>
  );
}
