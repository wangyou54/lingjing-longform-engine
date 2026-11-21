'use client';

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useExitMount } from './useExitMount';

export interface SelectOption {
  value: string;
  label: string;
  /** 次要说明，显示在选项右侧（例如"仅会员"、"已停用"） */
  hint?: string;
  disabled?: boolean;
  /** 分组标题：相邻同组选项上方显示组名 */
  group?: string;
}

interface SelectProps {
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  placeholder?: string;
  disabled?: boolean;
  /** 透传给触发按钮，用来控制宽度/字号，例如 "!w-auto !py-1.5 !text-[11px]" */
  className?: string;
  /** 面板最小宽度（默认 180px） */
  menuWidth?: number;
  /** 面板最大宽度（默认 420px） */
  menuMaxWidth?: number;
  ariaLabel?: string;
  /** field：标准表单样式；ghost：胶囊内联样式 */
  variant?: 'field' | 'ghost';
  /** 搜索框：true 强制、false 禁用、数字表示达到该数量时自动出现（默认 12） */
  searchable?: boolean | number;
  /** 移动端是否改为底部面板（默认 true） */
  mobileSheet?: boolean;
}

const ITEM_H = 36;
const MAX_VISIBLE = 80;

function isNarrowScreen() {
  return typeof window !== 'undefined' && window.matchMedia('(max-width: 640px)').matches;
}

/** 当前焦点元素的下一个/上一个可聚焦元素，用于 Tab 关闭后继续前进 */
function focusSibling(from: HTMLElement, dir: 1 | -1) {
  const nodes = Array.from(
    document.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )
  ).filter((el) => el.offsetParent !== null);
  const i = nodes.indexOf(from);
  const next = nodes[i + dir];
  next?.focus();
}

/**
 * 全站唯一下拉组件。
 *
 * 不用原生 <select>：展开面板由浏览器绘制，CSS 管不到，在自定义主题里必然违和。
 * 面板用 createPortal + position: fixed，避免被卡片 overflow-hidden / transform 裁剪。
 *
 * 键盘：Space/Enter/↑ 打开；↑↓ 移动；Home/End 首尾；字母跳转；Esc 关闭；Tab 关闭并前进。
 * 焦点与选中分离：高亮（键盘/悬停）用深色底，选中用浅色底 + 勾选。
 */
export function Select({
  value,
  onChange,
  options,
  placeholder = '请选择',
  disabled = false,
  className,
  menuWidth = 180,
  menuMaxWidth = 420,
  ariaLabel,
  variant = 'field',
  searchable = 12,
  mobileSheet = true,
}: SelectProps) {
  const listId = useId();
  const [mounted, setMounted] = useState(false);
  const [open, setOpen] = useState(false);
  // 关闭时面板先播退场（sheetOut/menuOut），动画结束才卸载
  const showPortal = useExitMount(open, 170);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(-1);
  const [pos, setPos] = useState({ top: 0, left: 0, width: 0, maxHeight: 320, sheet: false });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const typeahead = useRef({ buf: '', at: 0 });

  useEffect(() => setMounted(true), []);

  const current = options.find((o) => o.value === value);
  const withSearch = typeof searchable === 'number' ? options.length >= searchable : searchable;

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((o) => `${o.label} ${o.hint ?? ''} ${o.group ?? ''}`.toLowerCase().includes(q));
  }, [options, query]);

  const firstEnabled = rows.findIndex((o) => !o.disabled);

  const place = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    if (mobileSheet && isNarrowScreen()) {
      setPos({ top: 0, left: 0, width: vw, maxHeight: Math.min(vh * 0.7, 520), sheet: true });
      return;
    }

    const width = Math.min(menuMaxWidth, Math.max(r.width, menuWidth), vw - 24);
    const left = Math.min(Math.max(12, r.left), vw - width - 12);
    const est = Math.min(320, rows.length * ITEM_H + (withSearch ? 46 : 0) + 14);
    const below = vh - r.bottom - 12;
    const above = r.top - 12;
    const placeAbove = below < est && above > below;
    const maxHeight = Math.max(120, Math.min(320, placeAbove ? above : below));
    const top = placeAbove ? Math.max(12, r.top - Math.min(est, maxHeight) - 6) : r.bottom + 6;
    setPos({ top, left, width, maxHeight, sheet: false });
  }, [menuMaxWidth, menuWidth, rows.length, withSearch, mobileSheet]);

  const close = useCallback((refocus = true) => {
    setOpen(false);
    setQuery('');
    if (refocus) requestAnimationFrame(() => triggerRef.current?.focus());
  }, []);

  const openMenu = () => {
    if (disabled) return;
    setQuery('');
    const idx = options.findIndex((o) => o.value === value && !o.disabled);
    setActiveIndex(idx >= 0 ? idx : options.findIndex((o) => !o.disabled));
    place();
    setOpen(true);
  };

  const pick = (opt: SelectOption) => {
    if (opt.disabled) return;
    onChange(opt.value);
    close(true);
  };

  // 打开后校正位置、把选中项滚入可视区；可搜索时焦点进入搜索框
  useLayoutEffect(() => {
    if (!open) return;
    place();
    menuRef.current?.querySelector<HTMLElement>(`[data-idx="${activeIndex}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [open, place, activeIndex]);

  useEffect(() => {
    if (open && withSearch) searchRef.current?.focus();
  }, [open, withSearch]);

  // 打开期间在 body 上留标记：Modal 的 Esc/Tab 处理器据此让位，避免弹窗抢走下拉的按键
  useEffect(() => {
    if (!open) return;
    document.body.dataset.selectOpen = '1';
    const onEsc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      close(true);
    };
    document.addEventListener('keydown', onEsc);
    return () => {
      delete document.body.dataset.selectOpen;
      document.removeEventListener('keydown', onEsc);
    };
  }, [open, close]);

  useEffect(() => {
    if (!open) return;
    setActiveIndex((i) => (rows[i] && !rows[i].disabled ? i : Math.max(0, rows.findIndex((o) => !o.disabled))));
  }, [query, open, rows]);

  useEffect(() => {
    if (!open) return;
    // 页面滚动时重新定位而不是收起；面板内部滚动不受影响
    const onScroll = (e: Event) => {
      if (menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) return;
      place();
    };
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (triggerRef.current?.contains(t) || menuRef.current?.contains(t)) return;
      close(false);
    };
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', place);
    document.addEventListener('mousedown', onDown);
    return () => {
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', place);
      document.removeEventListener('mousedown', onDown);
    };
  }, [open, place, close]);

  const move = (dir: 1 | -1) => {
    if (!rows.length) return;
    let next = activeIndex;
    for (let i = 0; i < rows.length; i++) {
      next = (next + dir + rows.length) % rows.length;
      if (!rows[next].disabled) break;
    }
    setActiveIndex(next);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (disabled) return;
    if (!open) {
      if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        openMenu();
      }
      return;
    }
    switch (e.key) {
      case 'Escape':
        e.preventDefault();
        close(true);
        return;
      case 'Tab': {
        // 关闭后把焦点交还给触发器的下一个/上一个元素，Tab 顺序不中断
        e.preventDefault();
        const from = triggerRef.current;
        close(false);
        requestAnimationFrame(() => from && focusSibling(from, e.shiftKey ? -1 : 1));
        return;
      }
      case 'ArrowDown':
        e.preventDefault();
        move(1);
        return;
      case 'ArrowUp':
        e.preventDefault();
        move(-1);
        return;
      case 'Home':
        e.preventDefault();
        setActiveIndex(Math.max(0, firstEnabled));
        return;
      case 'End': {
        e.preventDefault();
        const reversed = [...rows].reverse().findIndex((o) => !o.disabled);
        setActiveIndex(reversed < 0 ? rows.length - 1 : rows.length - 1 - reversed);
        return;
      }
      case 'Enter':
        e.preventDefault();
        if (rows[activeIndex]) pick(rows[activeIndex]);
        return;
      default:
        if (!withSearch && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
          const now = Date.now();
          const buf = now - typeahead.current.at > 600 ? e.key : typeahead.current.buf + e.key;
          typeahead.current = { buf, at: now };
          const lower = buf.toLowerCase();
          const idx = rows.findIndex((o) => !o.disabled && o.label.toLowerCase().startsWith(lower));
          if (idx >= 0) setActiveIndex(idx);
        }
    }
  };

  const activeId = rows[activeIndex] ? `${listId}-${activeIndex}` : undefined;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open ? activeId : undefined}
        aria-label={ariaLabel}
        title={current ? current.label : undefined}
        onClick={() => (open ? close(false) : openMenu())}
        onKeyDown={onKeyDown}
        className={cn(
          'group flex w-full items-center justify-between gap-2 text-left text-ink-900 outline-none transition',
          'max-sm:min-h-[40px]',
          variant === 'field'
            ? 'min-h-[40px] rounded-xl border border-ink-900/10 bg-white/70 px-3.5 py-2 text-[13.5px] hover:border-ink-900/20 hover:bg-white focus-visible:border-ink-900/25 focus-visible:bg-white focus-visible:ring-4 focus-visible:ring-ink-900/[0.04]'
            : 'min-h-7 rounded-full px-2.5 py-1 text-[10.5px] hover:bg-ink-900/[0.05]',
          disabled && 'cursor-not-allowed opacity-50',
          className
        )}
      >
        <span className={cn('min-w-0 flex-1 truncate', !current && 'text-ink-400')}>
          {current ? current.label : placeholder}
        </span>
        <ChevronDown
          size={13}
          className={cn('shrink-0 opacity-55 transition-transform duration-200', open && 'rotate-180 opacity-80')}
        />
      </button>

      {mounted &&
        showPortal &&
        createPortal(
          pos.sheet ? (
            <div className="fixed inset-0 z-[100]">
              <div
                className={cn(
                  'absolute inset-0 bg-ink-900/25 backdrop-blur-sm',
                  open ? 'animate-fadeIn' : 'anim-veil-out'
                )}
                onClick={() => close(false)}
                aria-hidden
              />
              <div
                ref={menuRef}
                className={cn(
                  'glass-strong absolute inset-x-0 bottom-0 flex max-h-[80dvh] flex-col overflow-hidden rounded-t-[1.4rem] pb-[env(safe-area-inset-bottom)]',
                  open ? 'animate-sheetIn' : 'anim-sheet-out'
                )}
              >
                <div className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-ink-900/15" aria-hidden />
                <SelectBody
                  listId={listId}
                  ariaLabel={ariaLabel}
                  rows={rows}
                  query={query}
                  setQuery={setQuery}
                  withSearch={withSearch}
                  searchRef={searchRef}
                  onKeyDown={onKeyDown}
                  activeIndex={activeIndex}
                  setActiveIndex={setActiveIndex}
                  value={value}
                  pick={pick}
                  sheet
                />
              </div>
            </div>
          ) : (
            <div
              ref={menuRef}
              style={{ top: pos.top, left: pos.left, width: pos.width, maxHeight: pos.maxHeight }}
              className={cn(
                'fixed z-[100] flex flex-col overflow-hidden rounded-xl border border-ink-900/10 bg-white/95 shadow-lift backdrop-blur-xl',
                open ? 'animate-menuIn' : 'anim-menu-out'
              )}
            >
              <SelectBody
                listId={listId}
                ariaLabel={ariaLabel}
                rows={rows}
                query={query}
                setQuery={setQuery}
                withSearch={withSearch}
                searchRef={searchRef}
                onKeyDown={onKeyDown}
                activeIndex={activeIndex}
                setActiveIndex={setActiveIndex}
                value={value}
                pick={pick}
              />
            </div>
          ),
          document.body
        )}
    </>
  );
}

function SelectBody({
  listId,
  ariaLabel,
  rows,
  query,
  setQuery,
  withSearch,
  searchRef,
  onKeyDown,
  activeIndex,
  setActiveIndex,
  value,
  pick,
  sheet = false,
}: {
  listId: string;
  ariaLabel?: string;
  rows: SelectOption[];
  query: string;
  setQuery: (v: string) => void;
  withSearch: boolean;
  searchRef: React.RefObject<HTMLInputElement | null>;
  onKeyDown: (e: React.KeyboardEvent) => void;
  activeIndex: number;
  setActiveIndex: (i: number) => void;
  value: string;
  pick: (o: SelectOption) => void;
  sheet?: boolean;
}) {
  let lastGroup: string | undefined;
  // 有搜索框时先只渲染前 80 项，避免一次铺满长列表；无搜索时必须全部渲染，否则选项会不可达
  const visibleRows = withSearch ? rows.slice(0, MAX_VISIBLE) : rows;
  return (
    <div className={cn('flex min-h-0 flex-1 flex-col', sheet ? 'px-1.5 pb-1.5' : 'p-1.5')}>
      {withSearch && (
        <div className="relative mb-1 shrink-0">
          <Search size={12} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-400" />
          <input
            ref={searchRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKeyDown}
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-activedescendant={rows[activeIndex] ? `${listId}-${activeIndex}` : undefined}
            aria-label={ariaLabel ? `${ariaLabel}，搜索` : '搜索选项'}
            placeholder="搜索选项…"
            className="h-9 w-full rounded-lg border border-ink-900/10 bg-white/80 pl-7 pr-2 text-[12px] text-ink-900 outline-none placeholder:text-ink-400 focus:border-ink-900/20"
          />
        </div>
      )}
      <div
        id={listId}
        role="listbox"
        aria-label={ariaLabel}
        aria-activedescendant={rows[activeIndex] ? `${listId}-${activeIndex}` : undefined}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
      >
        {visibleRows.map((opt, i) => {
          const on = opt.value === value;
          const active = i === activeIndex;
          const header = opt.group && opt.group !== lastGroup ? opt.group : undefined;
          lastGroup = opt.group;
          return (
            <div key={opt.value}>
              {header && (
                <div className="px-2.5 pb-1 pt-2 text-[10px] font-medium uppercase tracking-wider text-ink-400">
                  {header}
                </div>
              )}
              <button
                type="button"
                id={`${listId}-${i}`}
                data-idx={i}
                role="option"
                tabIndex={-1}
                aria-selected={on}
                disabled={opt.disabled}
                title={opt.label}
                onMouseEnter={() => setActiveIndex(i)}
                onClick={() => pick(opt)}
                className={cn(
                  'flex w-full items-center gap-2 rounded-lg px-2.5 text-left text-[12.5px] transition',
                  'min-h-[40px] sm:min-h-[34px]',
                  opt.disabled
                    ? 'cursor-not-allowed text-ink-300'
                    : active
                      ? 'bg-ink-900 text-white'
                      : on
                        ? 'bg-ink-900/[0.06] font-medium text-ink-900'
                        : 'text-ink-600 hover:bg-ink-900/[0.04]'
                )}
              >
                <span className="min-w-0 flex-1 truncate">{opt.label}</span>
                {opt.hint && (
                  <span className={cn('shrink-0 text-[9.5px]', active ? 'text-white/60' : 'text-ink-400')}>{opt.hint}</span>
                )}
                {on && <Check size={12} className="shrink-0" />}
              </button>
            </div>
          );
        })}
        {withSearch && rows.length > MAX_VISIBLE && (
          <p className="px-2.5 py-2 text-center text-[10px] text-ink-400">共 {rows.length} 项，输入关键词继续筛选</p>
        )}
        {!rows.length && (
          <p className="px-2.5 py-4 text-center text-[11px] text-ink-400">
            {query ? '没有匹配的选项，换个关键词试试' : '没有可选项'}
          </p>
        )}
      </div>
    </div>
  );
}
