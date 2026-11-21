'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { CalendarCheck, Gift, Loader2, Sparkles, Ticket } from 'lucide-react';
import { checkInAction, spinLotteryAction } from '@/lib/actions/billing';
import { Badge, Card, SectionHeading } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/Toast';
import { cn, timeAgo } from '@/lib/utils';

const STREAK_DAYS = [
  { day: 1, label: '第1天', pts: 20 },
  { day: 2, label: '第2天', pts: 30 },
  { day: 3, label: '第3天', pts: 40 },
  { day: 4, label: '第4天', pts: 50 },
  { day: 5, label: '第5天', pts: 60 },
  { day: 6, label: '第6天', pts: 80 },
  { day: 7, label: '第7天', pts: 100, ticket: true },
];

export function LotteryPanel({
  checkedIn,
  streak,
  tickets,
  costPoints,
  prizes,
  recentLogs,
}: {
  checkedIn: boolean;
  streak: number;
  tickets: number;
  costPoints: number;
  prizes: { key: string; label: string; kind: string; highlight?: boolean }[];
  recentLogs: { id: number; prize_label: string; used_ticket: number; cost_points: number; created_at: string }[];
}) {
  const [pending, start] = useTransition();
  const [lastWin, setLastWin] = useState<string | null>(null);
  const { toast } = useToast();
  const router = useRouter();

  const onCheckIn = () =>
    start(async () => {
      const res = await checkInAction();
      if (!res.ok) return toast(res.error || '签到失败', 'error');
      toast(
        `第 ${res.streak}/7 天签到成功：+${res.points} 体验点${res.ticket ? ' + 免费抽奖券 ×1' : ''}`,
        'success'
      );
      router.refresh();
    });

  const onSpin = (preferTicket: boolean) =>
    start(async () => {
      const res = await spinLotteryAction(preferTicket);
      if (!res.ok) return toast(res.error || '抽奖失败', 'error');
      setLastWin(res.prizeKey);
      toast(`恭喜抽中：${res.prizeLabel}！`, 'success');
      router.refresh();
    });

  return (
    <Card>
      <SectionHeading
        title="7 日连签与幸运抽奖转盘"
        desc="连续签到领 7 天有效体验积分，第 7 天额外赠送免费抽奖券；抽奖仅耗券或 VIP/永久算力（不耗体验点）。"
        action={
          <div className="flex items-center gap-1.5">
            <Badge tone="green">连签 {streak}/7 天</Badge>
            <Badge tone="amber">抽奖券 {tickets} 张</Badge>
          </div>
        }
      />

      <div className="grid gap-4 lg:grid-cols-2">
        {/* 7日签到阶梯 */}
        <div className="rounded-2xl border border-ink-900/[0.07] bg-white/75 p-4">
          <div className="mb-3 flex items-center justify-between gap-2">
            <p className="flex items-center gap-1.5 text-[12px] font-medium text-ink-900">
              <CalendarCheck size={14} className="text-jade-600" /> 每日签到日历（7天体验池）
            </p>
            <button
              type="button"
              onClick={onCheckIn}
              disabled={checkedIn || pending}
              className={checkedIn ? 'btn-secondary !px-3 !py-1 !text-[10.5px]' : 'btn-primary !px-3 !py-1 !text-[10.5px]'}
            >
              {pending ? <Loader2 size={11} className="animate-spin" /> : null}
              {checkedIn ? '今日已签' : '立即签到'}
            </button>
          </div>

          <div className="grid grid-cols-7 gap-1.5">
            {STREAK_DAYS.map((d) => {
              const done = streak >= d.day;
              const isNext = !checkedIn && streak + 1 === d.day;
              return (
                <div
                  key={d.day}
                  className={cn(
                    'rounded-xl border px-1.5 py-2 text-center transition',
                    done
                      ? 'border-jade-400/50 bg-jade-50/70 text-jade-800'
                      : isNext
                        ? 'border-[#c9a14a] bg-[#fbf3e4]/70 text-ink-900'
                        : 'border-ink-900/[0.07] bg-white text-ink-400'
                  )}
                >
                  <p className="text-[9px]">{d.label}</p>
                  <p className="num mt-1 text-[11px] font-semibold">+{d.pts}</p>
                  {d.ticket ? (
                    <span className="mt-1 inline-block rounded bg-[#c9a14a]/20 px-1 text-[8px] font-medium text-[#8a6417]">
                      +1券
                    </span>
                  ) : (
                    <span className="mt-1 block text-[8px] opacity-60">体验点</span>
                  )}
                </div>
              );
            })}
          </div>
          <p className="mt-2.5 text-[9.5px] text-ink-400">
            体验池积分 7 天内有效，仅限免费/经济模型优先扣减，助您低门槛体验长篇写作与大纲构建。
          </p>
        </div>

        {/* 幸运抽奖转盘 */}
        <div className="rounded-2xl border border-ink-900/[0.07] bg-white/75 p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <p className="flex items-center gap-1.5 text-[12px] font-medium text-ink-900">
              <Gift size={14} className="text-[#c9a14a]" /> 幸运转盘奖池
            </p>
            <div className="flex items-center gap-1.5">
              {tickets > 0 && (
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => onSpin(true)}
                  className="btn-primary !px-3 !py-1 !text-[10.5px]"
                >
                  {pending ? <Loader2 size={11} className="animate-spin" /> : <Ticket size={11} />}
                  用券抽 1 次 ({tickets})
                </button>
              )}
              <button
                type="button"
                disabled={pending}
                onClick={() => onSpin(false)}
                className="btn-secondary !px-3 !py-1 !text-[10.5px]"
              >
                {pending ? <Loader2 size={11} className="animate-spin" /> : <Sparkles size={11} />}
                {costPoints} 点抽 1 次
              </button>
            </div>
          </div>

          <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-7">
            {prizes.map((p) => {
              const hit = lastWin === p.key;
              return (
                <div
                  key={p.key}
                  className={cn(
                    'rounded-xl border px-1.5 py-2 text-center transition',
                    hit
                      ? 'border-[#c9a14a] bg-[#fbf3e4] ring-2 ring-[#c9a14a]/40'
                      : p.highlight
                        ? 'border-amber-300/60 bg-amber-50/40'
                        : 'border-ink-900/[0.07] bg-white'
                  )}
                >
                  <p className={cn('text-[10px] font-medium', p.highlight ? 'text-[#8a6417]' : 'text-ink-700')}>
                    {p.label}
                  </p>
                  <p className="mt-0.5 text-[8.5px] text-ink-400">
                    {p.kind === 'promo' ? '体验池' : p.kind === 'points' ? '永久池' : '周卡特等奖'}
                  </p>
                </div>
              );
            })}
          </div>

          {recentLogs.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-1.5 border-t border-ink-900/[0.05] pt-2.5 text-[9.5px] text-ink-500">
              <span className="text-ink-400">近期中奖：</span>
              {recentLogs.slice(0, 4).map((l) => (
                <span key={l.id} className="rounded-full bg-ink-900/[0.04] px-2 py-0.5">
                  {l.prize_label}（{timeAgo(l.created_at)}）
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}
