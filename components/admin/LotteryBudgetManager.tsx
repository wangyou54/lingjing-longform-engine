'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Gift, Loader2, Save } from 'lucide-react';
import { adminSaveLotteryBudget } from '@/lib/actions/admin';
import { useToast } from '@/components/ui/Toast';
import { fmt } from '@/lib/utils';

export function LotteryBudgetManager({
  dailyBudget,
  todaySpins,
  todaySpent,
  expectedValue,
  drawCost,
}: {
  dailyBudget: number;
  todaySpins: number;
  todaySpent: number;
  expectedValue: number;
  drawCost: number;
}) {
  const [budget, setBudget] = useState(String(dailyBudget));
  const [pending, start] = useTransition();
  const { toast } = useToast();
  const router = useRouter();

  const save = () =>
    start(async () => {
      const res = await adminSaveLotteryBudget(Number(budget));
      if (!res.ok) return toast(res.error || '保存失败', 'error');
      toast(`每日抽奖熔断预算已设为 ${fmt(res.budget)} 点`, 'success');
      router.refresh();
    });

  const usedPct = Math.min(100, Math.round((todaySpent / Math.max(1, dailyBudget)) * 100));

  return (
    <div className="rounded-xl border border-ink-900/[0.06] bg-white/70 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="flex items-center gap-1.5 text-[11.5px] font-medium text-ink-900">
            <Gift size={13} className="text-[#c9a14a]" /> 幸运转盘日预算熔断护栏
          </p>
          <p className="mt-0.5 text-[9.5px] text-ink-400">
            单抽成本 {drawCost} 点 · 平台期望赔付 ≈ {expectedValue} 点（正期望约{' '}
            {Math.round(((drawCost - expectedValue) / drawCost) * 100)}% 盈余）。超出日预算后自动降级为安慰体验积分。
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="text-right text-[10px]">
            <span className="text-ink-400">今日抽奖 {todaySpins} 次 · 已派奖 </span>
            <span className="num font-semibold text-ink-800">
              {fmt(todaySpent)} / {fmt(dailyBudget)} 点 ({usedPct}%)
            </span>
          </div>
          <input
            type="number"
            min={100}
            max={1000000}
            value={budget}
            onChange={(e) => setBudget(e.target.value)}
            aria-label="每日抽奖派奖熔断上限"
            className="w-24 rounded-lg border border-ink-900/10 bg-white px-2.5 py-1.5 text-right font-mono text-[11px] outline-none focus:border-ink-400"
          />
          <button type="button" onClick={save} disabled={pending} className="btn-secondary !px-3 !py-1.5 !text-[10.5px]">
            {pending ? <Loader2 size={11} className="animate-spin" /> : <Save size={11} />} 保存预算
          </button>
        </div>
      </div>
    </div>
  );
}
