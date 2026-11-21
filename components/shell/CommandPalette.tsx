'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { LucideIcon } from 'lucide-react';
import {
  Archive,
  BookOpen,
  ClipboardCheck,
  Home,
  LayoutDashboard,
  Package,
  Palette,
  Plus,
  Radar,
  Search,
  Settings,
  Sparkles,
  Telescope,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { emitSpatialPulse } from '@/lib/spatial-events';
import type { SideWork } from './OrbitalDock';

/**
 * 指令面板 V5（⌘K / Ctrl+K）
 *
 * - 同一入口三件事：跳页（导航）、跳作品、触发操作；
 * - 面板只做「索引 + 回车执行」，所有真实逻辑仍走各自路由，不复制业务；
 * - 通过 CommandPaletteHost 动态挂载，不参与 SSR（ssr:false 由客户端壳层提供）。
 */

type CmdGroup = '导航' | '作品' | '操作';

type CmdItem = {
  id: string;
  group: CmdGroup;
  label: string;
  hint?: string;
  icon: LucideIcon;
  run: () => void;
};

const GROUPS: CmdGroup[] = ['导航', '作品', '操作'];

export function CommandPalette({ works }: { works: SideWork[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const close = useCallback(() => setOpen(false), []);

  // 全局快捷键与自定义事件（AppTopbar 的「搜索」按钮走 lj:cmd）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen((v) => !v);
      } else if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    const onCmd = () => setOpen(true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('lj:cmd', onCmd as EventListener);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('lj:cmd', onCmd as EventListener);
    };
  }, []);

  useEffect(() => {
    if (!open) {
      setQ('');
      setActive(0);
      return;
    }
    inputRef.current?.focus();
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  const items = useMemo<CmdItem[]>(() => {
    const go = (href: string) => () => {
      close();
      router.push(href);
    };
    const nav: Array<{ href: string; label: string; icon: LucideIcon }> = [
      { href: '/app', label: '工作台', icon: LayoutDashboard },
      { href: '/app/rankscan', label: '热榜风向', icon: Radar },
      { href: '/app/insights', label: 'AI 解读', icon: Telescope },
      { href: '/app/skills', label: '技能广场', icon: Package },
      { href: '/app/styles', label: '文风广场', icon: Palette },
      { href: '/app/review', label: '随身审阅', icon: ClipboardCheck },
      { href: '/app/archive', label: '回收站', icon: Archive },
      { href: '/app/billing', label: '算力与计费', icon: Sparkles },
      { href: '/app/settings', label: '设置', icon: Settings },
    ];
    return [
      ...nav.map((n) => ({
        id: `nav:${n.href}`,
        group: '导航' as const,
        label: n.label,
        icon: n.icon,
        run: go(n.href),
      })),
      ...works.slice(0, 8).map((w) => ({
        id: `work:${w.id}`,
        group: '作品' as const,
        label: w.title,
        hint: w.genre,
        icon: BookOpen,
        run: go(`/app/works/${w.id}`),
      })),
      { id: 'act:new', group: '操作' as const, label: '新建作品', icon: Plus, run: go('/app?new=1') },
      { id: 'act:billing', group: '操作' as const, label: '查看积分与订阅', icon: Sparkles, run: go('/app/billing') },
      { id: 'act:settings', group: '操作' as const, label: '账号与偏好设置', icon: Settings, run: go('/app/settings') },
      { id: 'act:home', group: '操作' as const, label: '返回首页', icon: Home, run: go('/') },
    ];
  }, [works, router, close]);

  const filtered = useMemo(() => {
    const key = q.trim().toLowerCase();
    if (!key) return items;
    return items.filter(
      (i) => i.label.toLowerCase().includes(key) || (i.hint ?? '').toLowerCase().includes(key)
    );
  }, [items, q]);

  useEffect(() => setActive(0), [q]);

  useEffect(() => {
    setActive((a) => Math.min(a, Math.max(0, filtered.length - 1)));
  }, [filtered.length]);

  useEffect(() => {
    if (!open) return;
    listRef.current
      ?.querySelector<HTMLElement>('[data-active="true"]')
      ?.scrollIntoView({ block: 'nearest' });
  }, [active, open]);

  const onPanelKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((a) => (a + 1) % Math.max(1, filtered.length));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => (a - 1 + filtered.length) % Math.max(1, filtered.length));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      filtered[active]?.run();
    }
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-start justify-center bg-[#03040a]/70 px-4 pt-[10vh] backdrop-blur-[3px]"
      onClick={close}
      role="presentation"
    >
      <div
        className="spatial-hud spatial-enter w-full max-w-[620px] overflow-hidden rounded-[1.4rem] !bg-[#0b0e18]/92 shadow-[0_40px_120px_-24px_rgba(0,0,0,0.85)] ring-1 ring-white/15"
        data-surface="deck"
        role="dialog"
        aria-modal="true"
        aria-label="指令面板"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={onPanelKeyDown}
      >
        <div className="flex items-center gap-2.5 border-b border-white/8 px-4">
          <Search size={15} className="shrink-0 text-white/35" />
          <input
            ref={inputRef}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="搜索作品、跳转页面或新建…"
            className="h-12 min-w-0 flex-1 bg-transparent text-[13.5px] text-white/90 placeholder:text-white/30 focus:outline-none"
            role="combobox"
            aria-expanded
            aria-controls="lj-cmd-list"
            aria-activedescendant={filtered[active] ? `lj-cmd-${filtered[active].id}` : undefined}
            autoComplete="off"
            spellCheck={false}
          />
          <kbd className="kbd shrink-0">esc</kbd>
        </div>

        <div ref={listRef} id="lj-cmd-list" role="listbox" className="scroll-fade-b max-h-[min(35rem,calc(100vh-14rem))] overflow-y-auto py-2">
          {filtered.length === 0 && (
            <p className="px-4 py-8 text-center text-[12px] text-white/35">没有找到匹配项</p>
          )}
          {GROUPS.map((g) => {
            const rows = filtered.filter((i) => i.group === g);
            if (rows.length === 0) return null;
            return (
              <div key={g} className="mb-1">
                <p className="px-4 pt-2 pb-1 text-[10px] font-medium uppercase tracking-[0.14em] text-white/30">
                  {g}
                </p>
                {rows.map((item) => {
                  const idx = filtered.indexOf(item);
                  const isActive = idx === active;
                  return (
                    <div
                      key={item.id}
                      id={`lj-cmd-${item.id}`}
                      role="option"
                      aria-selected={isActive}
                      data-active={isActive}
                      onMouseEnter={() => setActive(idx)}
                      onClick={() => {
                        emitSpatialPulse('ai');
                        item.run();
                      }}
                      className={cn(
                        'mx-2 flex cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2 text-[12.5px] transition-colors',
                        isActive ? 'bg-white/[0.09] text-white' : 'text-white/60'
                      )}
                    >
                      <item.icon size={14} strokeWidth={1.8} className="shrink-0 opacity-70" />
                      <span className="min-w-0 flex-1 truncate">{item.label}</span>
                      {item.hint && <span className="shrink-0 text-[10.5px] text-white/30">{item.hint}</span>}
                      {isActive && <span className="shrink-0 text-[10px] text-white/35">↵</span>}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>

        <div className="flex items-center gap-4 border-t border-white/8 px-4 py-2.5 text-[10.5px] text-white/30">
          <span className="flex items-center gap-1.5">
            <kbd className="kbd">↑</kbd>
            <kbd className="kbd">↓</kbd> 选择
          </span>
          <span className="flex items-center gap-1.5">
            <kbd className="kbd">↵</kbd> 打开
          </span>
          <span className="ml-auto hidden items-center gap-1.5 sm:flex">
            <kbd className="kbd">esc</kbd> 关闭
          </span>
        </div>
      </div>
    </div>
  );
}
