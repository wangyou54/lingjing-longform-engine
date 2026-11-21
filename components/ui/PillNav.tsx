'use client';

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { cn } from '@/lib/utils';

export interface PillItem {
  key: string;
  label: React.ReactNode;
  href?: string;
  icon?: React.ReactNode;
  /** 需要提醒的数字（未读 / 待办），超过 99 显示 99+ */
  badge?: number;
}

/**
 * Tab 胶囊导航（作品页 15 Tab、编辑器面板、运营后台筛选）。
 * 统一高度/圆角/激活态；横向溢出时自身横向滚动，不挤压布局。
 */
export function PillNav({
  items,
  value,
  onChange,
  ariaLabel,
  size = 'md',
  indicator = false,
  dark = false,
  className,
}: {
  items: PillItem[];
  value: string;
  onChange?: (key: string) => void;
  ariaLabel?: string;
  size?: 'sm' | 'md';
  /** 选中项除反色外再加一条下划线锚点，低对比度环境下也能看出当前页 */
  indicator?: boolean;
  /** 深空玻璃样式（用于深色背景上的独立胶囊条） */
  dark?: boolean;
  className?: string;
}) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  // 滑动式激活胶囊：量出选中项的位置，背景块用 transform 平滑滑过去，
  // 全站的作品 Tab / 编辑器面板 / 后台筛选共用这一处实现
  const [pill, setPill] = useState({ x: 0, w: 0, ready: false });
  const syncPill = useCallback(() => {
    const el = listRef.current;
    if (!el) return;
    const active = el.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!active) {
      setPill((p) => (p.ready ? { ...p, ready: false } : p));
      return;
    }
    const x = active.offsetLeft;
    const w = active.offsetWidth;
    setPill((p) => (p.x === x && p.w === w && p.ready ? p : { x, w, ready: true }));
  }, []);
  useLayoutEffect(syncPill, [syncPill, value, items]);
  // 横向溢出时用两侧渐隐提示「还能滑」，而不是让用户猜
  const [edge, setEdge] = useState({ left: false, right: false });
  const syncEdge = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    setEdge({
      left: el.scrollLeft > 2,
      right: el.scrollLeft + el.clientWidth < el.scrollWidth - 2,
    });
  }, []);
  useEffect(() => {
    syncEdge();
    const el = scrollerRef.current;
    if (!el) return;
    el.addEventListener('scroll', syncEdge, { passive: true });
    window.addEventListener('resize', syncEdge);
    return () => {
      el.removeEventListener('scroll', syncEdge);
      window.removeEventListener('resize', syncEdge);
    };
  }, [syncEdge, items.length]);

  // 当前 Tab 若在可视区外（14 个 Tab 横向滚动时很常见），进入页面后自动滚到它
  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const active = el.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!active) return;
    const a = active.getBoundingClientRect();
    const s = el.getBoundingClientRect();
    // 两侧渐隐遮罩宽 20px，留 28px 余量，选中项才不会压在半透明遮罩下面发白
    const pad = 28;
    const behavior: ScrollBehavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
    if (a.left < s.left + pad) {
      el.scrollTo({ left: el.scrollLeft + (a.left - s.left) - pad, behavior });
    } else if (a.right > s.right - pad) {
      el.scrollTo({ left: el.scrollLeft + (a.right - s.right) + pad, behavior });
    }
  }, [value]);

  // 选中项宽度随 badge / 字体变化、容器尺寸变化时都重新对位
  useEffect(() => {
    const el = listRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(syncPill);
    ro.observe(el);
    // 字体加载完成后字宽会变，补一次校准
    document.fonts?.ready.then(syncPill).catch(() => {});
    return () => ro.disconnect();
  }, [syncPill]);

  const itemClass = (active: boolean) =>
    cn(
      'relative z-[1] inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full transition',
      'max-sm:min-h-[40px] active:scale-[0.97]',
      size === 'sm' ? 'min-h-8 px-1.5 text-[11px]' : 'min-h-8 px-3.5 text-[12px]',
      active
        ? cn(
            'font-medium',
            dark ? 'text-ink-900' : 'text-white',
            indicator &&
              (dark
                ? "relative after:absolute after:inset-x-2 after:bottom-[3px] after:h-[2px] after:rounded-full after:bg-ink-900/35 after:content-['']"
                : "relative after:absolute after:inset-x-2 after:bottom-[3px] after:h-[2px] after:rounded-full after:bg-white/55 after:content-['']")
          )
        : dark
          ? 'text-white/60 hover:bg-white/[0.08] hover:text-white'
          : 'text-ink-500 hover:bg-white/60 hover:text-ink-900'
    );

  return (
    <div className={cn('relative min-w-0', className)}>
      {edge.left && (
        <span
          aria-hidden
          className={cn(
            'pointer-events-none absolute inset-y-1 left-0 z-10 w-6 rounded-l-full',
            dark
              ? 'bg-[linear-gradient(to_right,rgba(8,10,18,0.92),rgba(8,10,18,0))]'
              : 'bg-[linear-gradient(to_right,rgba(255,255,255,0.92),rgba(255,255,255,0))]'
          )}
        />
      )}
      {edge.right && (
        <span
          aria-hidden
          className={cn(
            'pointer-events-none absolute inset-y-1 right-0 z-10 w-6 rounded-r-full',
            dark
              ? 'bg-[linear-gradient(to_left,rgba(8,10,18,0.92),rgba(8,10,18,0))]'
              : 'bg-[linear-gradient(to_left,rgba(255,255,255,0.92),rgba(255,255,255,0))]'
          )}
        />
      )}
      <div ref={scrollerRef} className="overflow-x-auto py-1 no-scrollbar">
      <div
        ref={listRef}
        role="tablist"
        aria-label={ariaLabel}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home' && e.key !== 'End') return;
          const tabs = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]'));
          const i = tabs.indexOf(document.activeElement as HTMLElement);
          if (i < 0) return;
          e.preventDefault();
          const next =
            e.key === 'Home'
              ? 0
              : e.key === 'End'
                ? tabs.length - 1
                : (i + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
          tabs[next]?.focus();
        }}
        className={cn(
          'relative inline-flex min-w-full items-center gap-0.5 rounded-full p-1',
          dark ? 'spatial-hud !bg-[#0a0d16]/85' : 'glass'
        )}
      >
        <span
          aria-hidden
          className={cn(
            'pointer-events-none absolute inset-y-1 left-0 z-0 rounded-full transition-[transform,width,opacity] duration-300 [transition-timing-function:cubic-bezier(.16,1,.3,1)]',
            dark
              ? 'bg-white shadow-[0_0_20px_rgba(255,255,255,0.28)]'
              : 'bg-ink-900 shadow-[inset_0_1px_0_rgba(255,255,255,0.16),0_10px_22px_-10px_rgba(17,17,24,0.65)]'
          )}
          style={{ transform: `translateX(${pill.x}px)`, width: pill.w || 1, opacity: pill.ready ? 1 : 0 }}
        />
        {items.map((item) => {
          const active = item.key === value;
          const content = (
            <>
              {item.icon}
              {item.label}
              {item.badge ? (
                <span
                  className={cn(
                    'num ml-0.5 inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1 text-[11px] leading-none',
                    active
                      ? dark
                        ? 'bg-ink-900/12 text-ink-900'
                        : 'bg-white/25 text-white'
                      : dark
                        ? 'bg-[#c9563a]/25 text-[#ffb4a2]'
                        : 'bg-seal-500/10 text-seal-600'
                  )}
                >
                  {item.badge > 99 ? '99+' : item.badge}
                </span>
              ) : null}
            </>
          );
          return item.href ? (
            <Link key={item.key} href={item.href} role="tab" aria-selected={active} className={itemClass(active)}>
              {content}
            </Link>
          ) : (
            <button
              key={item.key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onChange?.(item.key)}
              className={itemClass(active)}
            >
              {content}
            </button>
          );
        })}
      </div>
      </div>
    </div>
  );
}
