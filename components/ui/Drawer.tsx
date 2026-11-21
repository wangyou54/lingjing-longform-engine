'use client';

import { useEffect, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { useExitMount } from './useExitMount';
import { cn } from '@/lib/utils';

/**
 * 右侧滑出检查器抽屉（V5 §5.3）：
 * - 支持 320 / 420 两档宽度；
 * - 支持 Esc 关闭与遮罩点击关闭；
 * - 纸面 / 深空双域适配。
 */
export function Drawer({
  open,
  onClose,
  title,
  subtitle,
  width = 320,
  dark = false,
  children,
  footer,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  subtitle?: ReactNode;
  width?: 320 | 420;
  dark?: boolean;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const mounted = useExitMount(open, 240);
  const exiting = !open;

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!mounted) return null;

  return (
    <div
      className={cn(
        'fixed inset-0 z-[65] flex justify-end transition-opacity duration-200',
        exiting ? 'opacity-0' : 'opacity-100'
      )}
      role="presentation"
    >
      <div
        className="absolute inset-0 bg-[#05060b]/55 backdrop-blur-[2px]"
        onClick={onClose}
        aria-hidden
      />
      <aside
        role="dialog"
        aria-modal="true"
        className={cn(
          'relative flex h-full max-w-[92vw] flex-col transition-transform duration-200 ease-out',
          width === 420 ? 'w-[420px]' : 'w-[320px]',
          dark
            ? 'spatial-hud !rounded-none !rounded-l-3xl text-white'
            : 'border-l border-ink-900/10 bg-[#fbfbfa] text-ink-900 shadow-2xl',
          exiting ? 'translate-x-full' : 'translate-x-0'
        )}
      >
        <div
          className={cn(
            'flex items-start justify-between gap-3 border-b px-5 py-4',
            dark ? 'border-white/10' : 'border-ink-900/[0.07]'
          )}
        >
          <div className="min-w-0">
            <h2 className="truncate text-[14px] font-medium tracking-tight">{title}</h2>
            {subtitle && (
              <p className={cn('mt-0.5 truncate text-[11px]', dark ? 'text-white/45' : 'text-ink-400')}>
                {subtitle}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭抽屉"
            className={cn(
              'rounded-full p-1.5 transition',
              dark ? 'text-white/50 hover:bg-white/10 hover:text-white' : 'text-ink-400 hover:bg-ink-900/[0.06] hover:text-ink-900'
            )}
          >
            <X size={15} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>

        {footer && (
          <div
            className={cn(
              'border-t px-5 py-3',
              dark ? 'border-white/10' : 'border-ink-900/[0.07]'
            )}
          >
            {footer}
          </div>
        )}
      </aside>
    </div>
  );
}
