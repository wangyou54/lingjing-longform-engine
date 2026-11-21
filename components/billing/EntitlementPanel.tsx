'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { AlertTriangle, Loader2, RefreshCw, ShieldCheck } from 'lucide-react';
import { Badge, Card, SectionHeading } from '@/components/ui/primitives';
import { Meter } from '@/components/ui/Meter';
import { useToast } from '@/components/ui/Toast';
import { cn, timeAgo } from '@/lib/utils';
import { toggleAutoRenewAction } from '@/lib/actions/billing';
import { MEMBERSHIP_STATUS_LABEL, type MembershipStatus } from '@/lib/entitlement-meta';
import type { EntitlementSnapshot, EntitlementLedgerRow } from '@/lib/entitlement-meta';

const STATUS_TONE: Record<MembershipStatus, 'default' | 'green' | 'amber' | 'red' | 'ink'> = {
  free: 'default',
  active: 'green',
  grace: 'amber',
  expired: 'red',
  paused: 'default',
};

const OP_LABEL: Record<string, string> = {
  grant: '发放',
  consume: '消耗',
  refund: '返还',
  adjust: '调整',
};

/**
 * 我的权益（方案 6.35.6 会员中心「我的权益 / 模型权限」区）。
 *
 * 只展示权益中心算出来的结果，不自己判断等级：
 * 到期与宽限期由日期实时推导，所以这里显示的状态永远和实际生效一致。
 */
export function EntitlementPanel({
  snapshot,
  ledger,
  planLabel,
  canRenew,
}: {
  snapshot: EntitlementSnapshot;
  ledger: EntitlementLedgerRow[];
  planLabel: string;
  canRenew: boolean;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [pending, start] = useTransition();
  const [autoRenew, setAutoRenew] = useState(snapshot.membership.autoRenew);

  const { membership } = snapshot;
  const status = membership.status;

  const toggleRenew = () =>
    start(async () => {
      const res = await toggleAutoRenewAction(!autoRenew);
      if (res.ok) {
        setAutoRenew(!autoRenew);
        toast(!autoRenew ? '已开启自动续费' : '已关闭自动续费，已购权益到到期日为止', 'success');
        router.refresh();
      } else toast(res.error || '操作失败', 'error');
    });

  return (
    <Card>
      <SectionHeading
        title="我的权益"
        desc="会员等级决定能力边界，模型用量决定实际消耗。到期只回收等级与额度，作品、正文与记忆不会删除。"
        action={
          <div className="flex items-center gap-1.5">
            <Badge tone={STATUS_TONE[status]}>{MEMBERSHIP_STATUS_LABEL[status]}</Badge>
            <Badge tone="default">{planLabel}</Badge>
          </div>
        }
      />

      {(status === 'grace' || status === 'expired') && (
        <div className="mb-3 flex items-start gap-2 rounded-xl bg-[#fbf3e4]/70 px-3 py-2.5 text-[10.5px] leading-relaxed text-[#8a6417]">
          <AlertTriangle size={12} className="mt-0.5 shrink-0" />
          <span>
            {status === 'grace'
              ? `会员已到期，当前处于宽限期（至 ${membership.graceUntil}）。核心权益保留，高级模型与高并发批量任务暂时受限，续费后立即恢复。`
              : '会员已到期，已按免费方案生效。已购积分、作品与记忆完整保留，续费即可恢复会员权益。'}
          </span>
        </div>
      )}

      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_260px]">
        <div className="grid gap-1.5 sm:grid-cols-2">
          {snapshot.items.map((it) => (
            <div key={it.key} className="rounded-xl border border-ink-900/[0.07] bg-white/60 px-3 py-2" title={it.desc}>
              <div className="flex items-baseline justify-between gap-2">
                <span className="truncate text-[10px] text-ink-500">{it.label}</span>
                <span className="num shrink-0 text-[11.5px] font-medium text-ink-900">{it.levelLabel}</span>
              </div>
              {it.planValue !== it.value && (
                <p className="mt-0.5 text-[8.5px] text-[#8a6417]">宽限期受限 · 正常为 {it.planValue}{it.unit}</p>
              )}
            </div>
          ))}
        </div>

        <div className="space-y-2">
          <div className="rounded-xl bg-ink-900/[0.03] px-3 py-2.5">
            <p className="text-[9.5px] text-ink-400">本月额度</p>
            <div className="mt-1 flex items-baseline justify-between">
              <span className="num text-[15px] font-light text-ink-900">{Math.round(snapshot.quota.remaining)}</span>
              <span className="text-[9px] text-ink-400">已发放 {Math.round(snapshot.quota.granted)}</span>
            </div>
            <Meter
              className="mt-2"
              tone="ai"
              value={snapshot.quota.remaining}
              max={Math.max(1, snapshot.quota.granted, snapshot.quota.remaining)}
            />
            <div className="mt-2 flex items-baseline justify-between text-[9px] text-ink-400">
              <span>充值积分</span>
              <span className="num text-ink-700">{Math.round(snapshot.quota.points)}</span>
            </div>
          </div>

          <div className="rounded-xl border border-ink-900/[0.07] px-3 py-2.5">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1 text-[10px] text-ink-600">
                <RefreshCw size={10} /> 自动续费
              </span>
              {canRenew ? (
                <button
                  onClick={toggleRenew}
                  disabled={pending}
                  className={cn(
                    'relative h-[18px] w-8 rounded-full transition',
                    autoRenew ? 'bg-jade-600' : 'bg-ink-900/15'
                  )}
                  aria-pressed={autoRenew}
                  aria-label="切换自动续费"
                >
                  <span className={cn('absolute top-[2px] h-[14px] w-[14px] rounded-full bg-white transition-all', autoRenew ? 'left-[16px]' : 'left-[2px]')} />
                </button>
              ) : (
                <span className="text-[9px] text-ink-400">免费用户无需续费</span>
              )}
            </div>
            <p className="mt-1 text-[9px] leading-relaxed text-ink-400">
              {membership.expiresAt ? `到期日 ${membership.expiresAt}${membership.daysLeft >= 0 ? ` · 还剩 ${membership.daysLeft} 天` : ''}` : '长期有效'}
            </p>
            {pending && (
              <p className="mt-1 flex items-center gap-1 text-[9px] text-ink-400">
                <Loader2 size={9} className="animate-spin" /> 保存中…
              </p>
            )}
          </div>
        </div>
      </div>

      {ledger.length > 0 && (
        <div className="mt-3 border-t border-ink-900/[0.06] pt-2.5">
          <p className="mb-1.5 text-[9.5px] font-semibold text-ink-600">权益账本</p>
          <div className="max-h-[140px] space-y-0.5 overflow-y-auto">
            {ledger.map((row) => (
              <div key={row.id} className="flex items-center gap-1.5 text-[9px] text-ink-500">
                <span
                  className={cn(
                    'shrink-0 rounded-full px-1.5 py-0.5',
                    row.operation === 'grant'
                      ? 'bg-jade-50 text-jade-700'
                      : row.operation === 'refund'
                        ? 'bg-[#fbf3e4] text-[#8a6417]'
                        : 'bg-ink-900/[0.05] text-ink-500'
                  )}
                >
                  {OP_LABEL[row.operation] || row.operation}
                </span>
                <span className="truncate">{row.reason || row.key}</span>
                <span className={cn('num ml-auto shrink-0', row.delta >= 0 ? 'text-jade-700' : 'text-ink-600')}>
                  {row.delta >= 0 ? '+' : ''}
                  {Math.round(row.delta * 10) / 10}
                </span>
                <span className="shrink-0 text-ink-300">{timeAgo(row.created_at)}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      <p className="mt-3 flex items-center gap-1 text-[9px] text-ink-400">
        <ShieldCheck size={9} /> 到期不删除作品、正文、记忆、故事线、伏笔与封面；只回收会员等级与未使用额度。
      </p>
    </Card>
  );
}

/** 价格版本的发布时间线（后台能力，管理页与会员中心共用） */
export function PriceVersionList({ versions }: { versions: { id: number; label: string; task_count: number; model_count: number; created_at: string; note: string }[] }) {
  if (!versions.length) {
    return <p className="rounded-lg border border-dashed border-ink-900/10 px-3 py-3 text-center text-[10px] text-ink-400">还没有发布过价格版本。</p>;
  }
  return (
    <div className="space-y-1">
      {versions.map((v, i) => (
        <div key={v.id} className="flex items-center gap-2 rounded-lg border border-ink-900/[0.07] bg-white/60 px-2.5 py-1.5">
          <span className="num shrink-0 rounded-full bg-ink-900/[0.05] px-1.5 text-[9px] text-ink-600">v{v.id}</span>
          <span className="min-w-0 flex-1 truncate text-[9.5px] text-ink-700">{v.label}</span>
          <span className="shrink-0 text-[9px] text-ink-400">
            {v.task_count} 任务价 / {v.model_count} 模型
          </span>
          {i === 0 && <Badge tone="green" className="!px-1.5 !py-0 !text-[8.5px]">最新</Badge>}
          <span className="shrink-0 text-[8.5px] text-ink-300">{timeAgo(v.created_at)}</span>
        </div>
      ))}
    </div>
  );
}
