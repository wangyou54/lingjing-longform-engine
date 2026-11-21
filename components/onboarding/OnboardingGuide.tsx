'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { ArrowRight, BookOpen, Check, ChevronRight, Loader2, Sparkles, X } from 'lucide-react';
import { completeOnboardingAction } from '@/lib/actions/onboarding';
import { cn } from '@/lib/utils';
import { useExitMount } from '@/components/ui/useExitMount';

export interface OnboardingStep {
  key: string;
  title: string;
  desc: string;
  done: boolean;
  href: string;
  action: string;
}

export default function OnboardingGuide({
  name,
  steps,
  defaultOpen,
  allDone,
}: {
  name: string;
  steps: OnboardingStep[];
  defaultOpen: boolean;
  allDone: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [pending, start] = useTransition();
  const router = useRouter();
  const doneCount = steps.filter((s) => s.done).length;
  // 关闭先播退场（veilOut + popOut），动画结束才卸载
  const show = useExitMount(open, 200);

  if (!show) return null;

  const finish = () =>
    start(async () => {
      const res = await completeOnboardingAction();
      if (res.ok) {
        setOpen(false);
        router.refresh();
      }
    });

  return (
    <div
      className={cn(
        'fixed inset-0 z-[75] flex items-end justify-center bg-ink-900/25 p-4 backdrop-blur-sm sm:items-center',
        !open && 'pointer-events-none'
      )}
    >
      <div className={cn('absolute inset-0', open ? 'animate-fadeIn' : 'anim-veil-out')} onClick={() => setOpen(false)} aria-hidden />
      <div
        className={cn(
          'glass-strong relative w-full max-w-2xl overflow-hidden rounded-[1.6rem]',
          open ? 'animate-popIn' : 'anim-pop-out'
        )}
      >
        <div className="flex items-start justify-between gap-4 border-b border-ink-900/[0.07] px-6 py-5">
          <div>
            <p className="text-[9.5px] font-medium uppercase tracking-[0.18em] text-ink-400">First book</p>
            <h2 className="mt-1.5 text-[19px] font-semibold tracking-tight text-ink-900">从第一本书开始，五步进入写作状态</h2>
            <p className="mt-1 text-[11px] leading-relaxed text-ink-500">
              {name}，每一步都可以跳过。完成引导后进入工作台，随时可以从右上角重看。
            </p>
          </div>
          <button onClick={() => setOpen(false)} className="rounded-full p-2 text-ink-400 transition hover:bg-ink-900/5 hover:text-ink-700" aria-label="关闭引导">
            <X size={15} />
          </button>
        </div>

        <div className="px-6 py-5">
          <div className="flex items-center gap-3">
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-ink-900/[0.07]">
              <div className="h-full rounded-full bg-ink-900 transition-all duration-500" style={{ width: `${Math.max(2, (doneCount / steps.length) * 100)}%` }} />
            </div>
            <span className="num text-[10px] text-ink-400">{doneCount} / {steps.length}</span>
          </div>

          <div className="mt-4 space-y-1.5">
            {steps.map((step, index) => (
              <Link
                key={step.key}
                href={step.href}
                onClick={() => setOpen(false)}
                className={cn(
                  'group flex items-center gap-3 rounded-xl px-3 py-2.5 transition',
                  step.done ? 'bg-jade-50/50 hairline' : 'bg-white/50 hairline hover:bg-white'
                )}
              >
                <span
                  className={cn(
                    'flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[10px]',
                    step.done ? 'bg-jade-500 text-white' : 'bg-ink-900/[0.06] text-ink-500'
                  )}
                >
                  {step.done ? <Check size={11} /> : index + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <p className={cn('text-[11.5px] font-medium', step.done ? 'text-jade-700' : 'text-ink-800')}>{step.title}</p>
                  <p className="mt-0.5 text-[9.5px] leading-relaxed text-ink-400">{step.desc}</p>
                </div>
                <span className="shrink-0 text-[9.5px] text-ink-400 transition group-hover:text-ink-700">{step.done ? '已完成' : step.action}</span>
                <ChevronRight size={12} className="shrink-0 text-ink-300" />
              </Link>
            ))}
          </div>

          {allDone && (
            <div className="mt-3 flex items-center gap-2 rounded-xl bg-jade-50/70 px-3 py-2.5 text-[10px] text-jade-700">
              <Sparkles size={11} className="shrink-0" /> 五步都已完成，可以直接进入工作台继续写。
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-ink-900/[0.07] px-6 py-4">
          <button onClick={() => finish()} disabled={pending} className="btn-ghost !text-[10.5px]">
            跳过引导
          </button>
          <div className="flex gap-2">
            <button onClick={() => setOpen(false)} className="btn-secondary !py-2 !text-[11px]">稍后继续</button>
            <button
              onClick={() => finish()}
              disabled={pending}
              className={cn('btn-primary !py-2 !text-[11px]', !allDone && 'opacity-80')}
            >
              {pending ? <Loader2 size={12} className="animate-spin" /> : allDone ? <Check size={12} /> : <BookOpen size={12} />}
              {allDone ? '完成引导，进入工作台' : '知道了，先关闭'}
              <ArrowRight size={11} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
