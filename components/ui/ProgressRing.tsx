'use client';

import { cn } from '@/lib/utils';

/**
 * 进度环（V5 §5.3）：SVG stroke-dashoffset 600ms 动画 + tabular-nums。
 */
export function ProgressRing({
  value,
  max = 100,
  size = 44,
  strokeWidth = 3.5,
  tone = 'ai',
  dark = false,
  label,
  className,
}: {
  value: number;
  max?: number;
  size?: number;
  strokeWidth?: number;
  tone?: 'ai' | 'gold' | 'green' | 'ink';
  dark?: boolean;
  label?: string;
  className?: string;
}) {
  const ratio = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;
  const r = (size - strokeWidth) / 2;
  const c = 2 * Math.PI * r;
  const offset = c * (1 - ratio);

  const stroke =
    tone === 'gold'
      ? '#c9a14a'
      : tone === 'green'
        ? '#6fbfa0'
        : tone === 'ink'
          ? dark
            ? '#ffffff'
            : '#17171c'
          : '#7c9cff';

  return (
    <div
      className={cn('relative inline-flex items-center justify-center', className)}
      style={{ width: size, height: size }}
      role="progressbar"
      aria-valuenow={Math.round(ratio * 100)}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <svg width={size} height={size} className="-rotate-90" aria-hidden>
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={dark ? 'rgba(255,255,255,0.1)' : 'rgba(23,23,28,0.08)'}
          strokeWidth={strokeWidth}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={stroke}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={offset}
          style={{ transition: 'stroke-dashoffset 600ms cubic-bezier(0.16, 1, 0.3, 1)' }}
        />
      </svg>
      <span
        className={cn(
          'num absolute text-[10px] font-medium',
          dark ? 'text-white/85' : 'text-ink-800'
        )}
      >
        {label ?? `${Math.round(ratio * 100)}%`}
      </span>
    </div>
  );
}
