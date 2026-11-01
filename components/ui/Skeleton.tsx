import type { CSSProperties } from 'react';
import { cn } from '@/lib/utils';

/**
 * 骨架块：尺寸由调用方用 className / style 控制。
 * 用法上刻意不内置间距，方便 loading.tsx 复刻真实布局的尺寸，避免加载完成时跳版。
 */
export function Skeleton({ className, style }: { className?: string; style?: CSSProperties }) {
  return <div aria-hidden className={cn('animate-pulse rounded-lg bg-ink-900/[0.06]', className)} style={style} />;
}

/** 一行文字的骨架，h 默认按正文行高 */
export function SkeletonLine({ className }: { className?: string }) {
  return <Skeleton className={cn('h-2.5 rounded-full', className)} />;
}

/** 卡片骨架：与 Card 同规格，内部两行占位 */
export function SkeletonCard({ className, lines = 2 }: { className?: string; lines?: number }) {
  return (
    <div className={cn('rounded-2xl bg-white/55 p-4 hairline', className)}>
      <SkeletonLine className="w-1/3" />
      <div className="mt-3 space-y-2">
        {Array.from({ length: lines }).map((_, i) => (
          <SkeletonLine key={i} className={i === lines - 1 ? 'w-2/3 opacity-70' : 'w-full opacity-70'} />
        ))}
      </div>
    </div>
  );
}
