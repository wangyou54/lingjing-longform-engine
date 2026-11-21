'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Check, Loader2, Sliders } from 'lucide-react';
import { BILLING_MODES } from '@/lib/pricing';
import { saveBillingModeAction } from '@/lib/actions/billing';
import type { BillingMode } from '@/lib/types';
import { useToast } from '@/components/ui/Toast';
import { cn } from '@/lib/utils';

const MODES = Object.values(BILLING_MODES);

export function BillingModeSelector({
  current,
  compact = false,
}: {
  current: BillingMode;
  compact?: boolean;
}) {
  const [selected, setSelected] = useState<BillingMode>(current);
  const [pending, start] = useTransition();
  const { toast } = useToast();
  const router = useRouter();

  const choose = (mode: BillingMode) => {
    if (mode === selected || pending) return;
    setSelected(mode);
    start(async () => {
      const res = await saveBillingModeAction(mode);
      if (!res.ok) {
        setSelected(current);
        return toast(res.error || '切换失败', 'error');
      }
      toast(`扣费偏好已切换为「${BILLING_MODES[mode].label}」`, 'success');
      router.refresh();
    });
  };

  return (
    <div className="rounded-2xl border border-ink-900/[0.07] bg-white/75 p-3.5">
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="flex items-center gap-1.5 text-[11.5px] font-medium text-ink-900">
            <Sliders size={13} className="text-ink-500" /> 选择优先消耗池（额度 / 算力自选）
          </p>
          <p className="mt-0.5 text-[9.5px] text-ink-400">
            AI 生成时按您选择的顺位扣费，当前选中的首选池耗尽后自动顺延下一个池。
          </p>
        </div>
        {pending && (
          <span className="inline-flex items-center gap-1 text-[10px] text-ink-500">
            <Loader2 size={11} className="animate-spin" /> 保存中
          </span>
        )}
      </div>

      <div className={cn('grid gap-2', compact ? 'sm:grid-cols-2' : 'sm:grid-cols-2 xl:grid-cols-4')}>
        {MODES.map((m) => {
          const active = selected === m.key;
          return (
            <button
              key={m.key}
              type="button"
              onClick={() => choose(m.key)}
              aria-pressed={active}
              className={cn(
                'flex flex-col rounded-xl border p-3 text-left transition',
                active
                  ? 'border-ink-900 bg-ink-900 text-white shadow-sm'
                  : 'border-ink-900/[0.08] bg-white hover:border-ink-900/25'
              )}
            >
              <div className="flex items-center justify-between gap-1.5">
                <span className="text-[11px] font-medium">{m.label}</span>
                {active ? (
                  <Check size={13} className="shrink-0 text-[#fde68a]" />
                ) : (
                  <span className="rounded-full bg-ink-900/[0.05] px-1.5 py-0.5 text-[8.5px] text-ink-500">
                    {m.badge}
                  </span>
                )}
              </div>
              <p className={cn('mt-1 text-[9.5px] leading-relaxed', active ? 'text-white/75' : 'text-ink-500')}>
                {m.order}
              </p>
              {!compact && (
                <p className={cn('mt-1.5 text-[9px] leading-relaxed', active ? 'text-white/55' : 'text-ink-400')}>
                  {m.desc}
                </p>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
