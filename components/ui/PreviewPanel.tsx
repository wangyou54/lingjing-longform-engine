'use client';

import type { ReactNode } from 'react';
import { ArrowRight, Sparkles } from 'lucide-react';
import { Card, EmptyState } from './primitives';
import { cn, wordDiff } from '@/lib/utils';

/** 统一预览面板：桌面为右侧栏，移动端由调用方放进全屏抽屉 */
export function PreviewPanel({
  title,
  subtitle,
  meta,
  actions,
  empty,
  children,
  className,
}: {
  title: string;
  subtitle?: string;
  meta?: ReactNode;
  actions?: ReactNode;
  empty?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Card className={cn('!flex !flex-col !p-0 overflow-hidden', className)}>
      <div className="border-b border-ink-900/[0.06] px-4 py-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="flex items-center gap-1.5 text-[12.5px] font-semibold text-ink-900">
              <Sparkles size={13} className="text-seal-500" />
              {title}
            </h3>
            {subtitle && <p className="mt-0.5 text-[10px] leading-relaxed text-ink-400">{subtitle}</p>}
          </div>
          {meta}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        {empty ? <EmptyState icon={<Sparkles size={18} />} title="还没有生成结果" desc="在上方选择步骤与要求后生成，结果会先进入这里，确认后才写入作品。" /> : children}
      </div>
      {actions && <div className="border-t border-ink-900/[0.06] px-4 py-3">{actions}</div>}
    </Card>
  );
}

/** 行级差异：桌面左右对照，移动端上下对照；只用于「覆盖已有内容」的场景 */
export function DiffView({
  before,
  after,
  beforeLabel = '现有内容',
  afterLabel = '生成内容',
}: {
  before: string;
  after: string;
  beforeLabel?: string;
  afterLabel?: string;
}) {
  const rows = wordDiff(before, after);
  return (
    <div className="overflow-hidden rounded-lg border border-ink-900/[0.07] bg-white/60">
      <div className="grid grid-cols-2 border-b border-ink-900/[0.06] text-[9.5px] font-medium text-ink-400">
        <span className="px-3 py-1.5">{beforeLabel}</span>
        <span className="border-l border-ink-900/[0.06] px-3 py-1.5">{afterLabel}</span>
      </div>
      <div className="max-h-[320px] overflow-y-auto">
        {rows.length === 0 && <p className="px-3 py-4 text-[10.5px] text-ink-400">两侧内容一致，无需覆盖。</p>}
        {rows.map((r, i) => (
          <div key={i} className="grid grid-cols-2 border-b border-ink-900/[0.03] last:border-0">
            <div
              className={cn(
                'whitespace-pre-wrap px-3 py-1.5 text-[10.5px] leading-[1.7]',
                r.type === 'del' ? 'bg-red-50/70 text-red-700' : 'text-ink-400'
              )}
            >
              {r.type === 'add' ? '' : r.text}
            </div>
            <div
              className={cn(
                'whitespace-pre-wrap border-l border-ink-900/[0.06] px-3 py-1.5 text-[10.5px] leading-[1.7]',
                r.type === 'add' ? 'bg-jade-50/70 text-jade-700' : 'text-ink-400'
              )}
            >
              {r.type === 'del' ? '' : r.text}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** 预览里的单条切换：用于「部分采纳」 */
export function PreviewPick({
  checked,
  onChange,
  title,
  hint,
  children,
  actions,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  title: string;
  hint?: string;
  children: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className={cn('rounded-lg border p-2.5 transition', checked ? 'border-seal-500/30 bg-white' : 'border-ink-900/[0.07] bg-ink-900/[0.015]')}>
      <div className="flex items-start gap-2">
        <input
          type="checkbox"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          className="mt-1 h-3.5 w-3.5 shrink-0 accent-seal-500"
          aria-label={`采纳 ${title}`}
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <p className="truncate text-[11.5px] font-medium text-ink-800">{title}</p>
            {actions}
          </div>
          {hint && <p className="mt-0.5 text-[9.5px] leading-relaxed text-ink-400">{hint}</p>}
          <div className="mt-1.5">{children}</div>
        </div>
      </div>
    </div>
  );
}

export function PreviewArrow() {
  return <ArrowRight size={12} className="text-ink-300" />;
}
