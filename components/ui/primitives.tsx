import React from 'react';
import { cn } from '@/lib/utils';

export function Card({
  className,
  children,
  as: Tag = 'div',
  ...rest
}: {
  className?: string;
  children: React.ReactNode;
  as?: any;
} & Record<string, any>) {
  return (
    <Tag className={cn('card p-5', className)} {...rest}>
      {children}
    </Tag>
  );
}

export function SectionHeading({
  title,
  desc,
  action,
  className,
}: {
  title: string;
  desc?: string;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('mb-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4', className)}>
      <div className="min-w-0">
        <h2 className="text-[16px] font-semibold tracking-tight text-ink-900">{title}</h2>
        {desc && <p className="mt-1 max-w-2xl text-[12.5px] leading-relaxed text-ink-500">{desc}</p>}
      </div>
      {action && <div className="flex shrink-0 flex-wrap items-center gap-2 max-sm:w-full">{action}</div>}
    </div>
  );
}

type BadgeTone = 'default' | 'ink' | 'red' | 'green' | 'amber' | 'glass';

export function Badge({ children, tone = 'default', className }: { children: React.ReactNode; tone?: BadgeTone; className?: string }) {
  const tones: Record<BadgeTone, string> = {
    default: 'bg-ink-900/[0.05] text-ink-600',
    ink: 'bg-ink-900 text-white',
    red: 'bg-seal-50 text-seal-600',
    green: 'bg-jade-50 text-jade-700',
    amber: 'bg-[#fbf3e4] text-[#8a6417]',
    glass: 'bg-white/70 text-ink-600 border border-white/80',
  };
  return <span className={cn('pill', tones[tone], className)}>{children}</span>;
}

export function Progress({ value, max = 100, tone = 'dark', className }: { value: number; max?: number; tone?: 'dark' | 'jade' | 'seal'; className?: string }) {
  const p = max > 0 ? Math.max(2, Math.min(100, Math.round((value / max) * 100))) : 0;
  const colors = { dark: 'bg-ink-900', jade: 'bg-jade-500', seal: 'bg-seal-500' };
  // 用 scaleX 推进，只走合成器，不触发布局
  return (
    <div className={cn('h-1.5 w-full overflow-hidden rounded-full bg-ink-900/[0.07]', className)}>
      <div
        className={cn('h-full origin-left rounded-full transition-transform duration-500 ease-out', colors[tone])}
        style={{ transform: `scaleX(${p / 100})` }}
      />
    </div>
  );
}

export function Stat({
  label,
  value,
  hint,
  className,
}: {
  label: string;
  value: React.ReactNode;
  hint?: string;
  className?: string;
}) {
  return (
    <div className={cn('rounded-2xl bg-white/55 p-4 hairline', className)}>
      <div className="num text-[24px] font-light tracking-tight text-ink-900">{value}</div>
      <div className="mt-1 text-[11.5px] text-ink-500">{label}</div>
      {hint && <div className="mt-1 text-[10.5px] text-ink-400">{hint}</div>}
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  desc,
  action,
  className,
}: {
  icon?: React.ReactNode;
  title: string;
  desc?: string;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('flex flex-col items-center justify-center rounded-2xl border border-dashed border-ink-900/10 bg-white/40 px-6 py-12 text-center animate-fadeUp', className)}>
      {icon && <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-white/80 text-ink-400 hairline">{icon}</div>}
      <p className="text-[13.5px] font-medium text-ink-700">{title}</p>
      {desc && <p className="mt-1.5 max-w-sm text-[12px] leading-relaxed text-ink-400">{desc}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function PageHeader({
  eyebrow,
  title,
  desc,
  actions,
  children,
}: {
  eyebrow?: string;
  title: string;
  desc?: string;
  actions?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <header className="mb-7 flex flex-wrap items-end justify-between gap-4">
      <div>
        {eyebrow && <p className="mb-2 text-[11px] font-medium uppercase tracking-[0.18em] text-ink-400">{eyebrow}</p>}
        <h1 className="text-[28px] font-light leading-tight tracking-[-0.03em] text-ink-900">{title}</h1>
        {desc && <p className="mt-2 max-w-2xl text-[13px] leading-relaxed text-ink-500">{desc}</p>}
        {children}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

export function Divider({ className }: { className?: string }) {
  return <div className={cn('h-px w-full bg-ink-900/[0.07]', className)} />;
}

export function KeyValue({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2 text-[13px]">
      <span className="shrink-0 text-ink-400">{label}</span>
      <span className="text-right text-ink-700">{value}</span>
    </div>
  );
}
