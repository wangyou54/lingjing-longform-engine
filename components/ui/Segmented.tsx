'use client';

import { cn } from '@/lib/utils';

export interface SegmentedOption<T extends string = string> {
  value: T;
  label: string;
}

/**
 * 分段控件（V5 §5.1 / §8.6）：支持键盘左右方向键切换。
 */
export function Segmented<T extends string = string>({
  options,
  value,
  onChange,
  dark = false,
  ariaLabel = '分段切换',
  className,
}: {
  options: SegmentedOption<T>[];
  value: T;
  onChange: (next: T) => void;
  dark?: boolean;
  ariaLabel?: string;
  className?: string;
}) {
  const onKeyDown = (e: React.KeyboardEvent, idx: number) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const nextIdx =
      e.key === 'ArrowRight' ? (idx + 1) % options.length : (idx - 1 + options.length) % options.length;
    onChange(options[nextIdx].value);
  };

  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className={cn(
        'inline-flex items-center gap-0.5 rounded-full p-1',
        dark ? 'border border-white/10 bg-white/[0.05]' : 'border border-ink-900/[0.08] bg-ink-900/[0.04]',
        className
      )}
    >
      {options.map((opt, idx) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={active}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(opt.value)}
            onKeyDown={(e) => onKeyDown(e, idx)}
            className={cn(
              'rounded-full px-3 py-1 text-[11.5px] font-medium transition active:scale-[0.98]',
              active
                ? dark
                  ? 'bg-white text-ink-900 shadow-sm'
                  : 'bg-white text-ink-900 shadow-sm'
                : dark
                  ? 'text-white/55 hover:text-white/85'
                  : 'text-ink-500 hover:text-ink-900'
            )}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
