'use client';

import { cn } from '@/lib/utils';

/**
 * 算力 / 字数进度条（V5 §5.3）：
 * 使用 transform: scaleX(...) 在合成层做动画，避免 width 重排。
 */
export function Meter({
  value,
  max = 100,
  tone = 'ink',
  label,
  hint,
  dark = false,
  className,
}: {
  value: number;
  max?: number;
  tone?: 'ink' | 'ai' | 'gold' | 'green' | 'amber' | 'red';
  label?: string;
  hint?: string;
  dark?: boolean;
  className?: string;
}) {
  const ratio = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;
  const barColor =
    tone === 'ai'
      ? 'bg-[#7c9cff]'
      : tone === 'gold'
        ? 'bg-[#c9a14a]'
        : tone === 'green'
          ? 'bg-[#6fbfa0]'
          : tone === 'amber'
            ? 'bg-[#e2c07f]'
            : tone === 'red'
              ? 'bg-[#c9563a]'
              : dark
                ? 'bg-white'
                : 'bg-ink-900';

  return (
    <div className={cn('space-y-1.5', className)}>
      {(label || hint) && (
        <div className="flex items-center justify-between gap-2 text-[11px]">
          {label && <span className={dark ? 'text-white/65' : 'text-ink-600'}>{label}</span>}
          {hint && <span className={cn('num', dark ? 'text-white/45' : 'text-ink-400')}>{hint}</span>}
        </div>
      )}
      <div
        role="progressbar"
        aria-valuenow={Math.round(value)}
        aria-valuemin={0}
        aria-valuemax={max}
        className={cn(
          'h-1.5 w-full overflow-hidden rounded-full',
          dark ? 'bg-white/10' : 'bg-ink-900/[0.08]'
        )}
      >
        <div
          className={cn(
            'h-full w-full origin-left rounded-full transition-transform duration-500 ease-out',
            barColor
          )}
          style={{ transform: `scaleX(${ratio})` }}
        />
      </div>
    </div>
  );
}
