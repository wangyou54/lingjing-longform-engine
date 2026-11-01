'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface SelectOption {
  value: string;
  label: string;
  /** 次要说明，显示在选项右侧（例如"仅会员"、"已停用"） */
  hint?: string;
  disabled?: boolean;
}

interface SelectProps {
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  placeholder?: string;
  disabled?: boolean;
  /** 透传给触发按钮，用来控制宽度/字号，例如 "!w-auto !py-1.5 !text-[11px]" */
  className?: string;
  /** 面板最小宽度（默认与触发器同宽） */
  menuWidth?: number;
  ariaLabel?: string;
  /** field：标准表单样式；ghost：无边框，用于胶囊/工具栏里的内联选择 */
  variant?: 'field' | 'ghost';
}

/**
 * 自建下拉。
 *
 * 为什么不用原生 <select>：展开后的选项面板由浏览器绘制，CSS 完全管不到，
 * 在自定义主题里必然是系统默认样式，这也是"下拉栏没做美化"的真实原因。
 * 换掉原生箭头只是遮住了触发器，展开那一层仍然违和。
 *
 * 面板用 createPortal 挂到 body + position: fixed：
 * 页面里大量卡片带 overflow-hidden / transform，普通绝对定位会被裁掉或错位。
 */
export function Select({
  value,
  onChange,
  options,
  placeholder = '请选择',
  disabled = false,
  className,
  menuWidth,
  ariaLabel,
  variant = 'field',
}: SelectProps) {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [pos, setPos] = useState({ top: 0, left: 0, width: 0 });
  const [activeIndex, setActiveIndex] = useState(-1);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => setMounted(true), []);

  const current = options.find((o) => o.value === value);
  const selectedIndex = options.findIndex((o) => o.value === value && !o.disabled);

  const place = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const width = menuWidth ?? Math.max(r.width, 160);
    // 空间不够就往上弹，避免面板被视口底部截断
    const menuHeight = Math.min(options.length * 38 + 10, 280);
    const below = window.innerHeight - r.bottom;
    const top = below < menuHeight && r.top > menuHeight ? r.top - menuHeight - 6 : r.bottom + 6;
    setPos({ top, left: Math.min(r.left, window.innerWidth - width - 12), width });
  }, [menuWidth, options.length]);

  const openMenu = () => {
    if (disabled) return;
    place();
    setActiveIndex(selectedIndex);
    setOpen(true);
  };

  // 打开时锁定位置来源，避免父级滚动后错位；滚动与窗口变化直接收起
  useEffect(() => {
    if (!open) return;
    const onScroll = () => setOpen(false);
    const onResize = () => place();
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (triggerRef.current?.contains(t) || menuRef.current?.contains(t)) return;
      setOpen(false);
    };
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    document.addEventListener('mousedown', onDown);
    return () => {
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
      document.removeEventListener('mousedown', onDown);
    };
  }, [open, place]);

  // 面板挂载后再校正一次，防止首帧尺寸为 0 导致位置跳动
  useLayoutEffect(() => {
    if (open) place();
  }, [open, place]);

  const pick = (opt: SelectOption) => {
    if (opt.disabled) return;
    onChange(opt.value);
    setOpen(false);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (disabled) return;
    if (!open) {
      if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown') {
        e.preventDefault();
        openMenu();
      }
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const dir = e.key === 'ArrowDown' ? 1 : -1;
      let next = activeIndex;
      for (let i = 0; i < options.length; i++) {
        next = (next + dir + options.length) % options.length;
        if (!options[next].disabled) break;
      }
      setActiveIndex(next);
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      const opt = options[activeIndex];
      if (opt) pick(opt);
    }
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={() => (open ? setOpen(false) : openMenu())}
        onKeyDown={onKeyDown}
        className={cn(
          'group flex w-full items-center justify-between gap-2 text-left text-ink-900 outline-none transition',
          variant === 'field'
            ? 'rounded-xl border border-ink-900/10 bg-white/70 px-3.5 py-2.5 text-[13.5px] hover:border-ink-900/20 hover:bg-white focus-visible:border-ink-900/25 focus-visible:bg-white focus-visible:ring-4 focus-visible:ring-ink-900/[0.04]'
            : 'rounded-md px-1 py-0.5 text-[10.5px] hover:bg-ink-900/[0.05]',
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
        open &&
        createPortal(
          <div
            ref={menuRef}
            role="listbox"
            style={{ top: pos.top, left: pos.left, width: pos.width }}
            className="fixed z-[100] max-h-[280px] overflow-y-auto rounded-xl border border-ink-900/10 bg-white/95 p-1 shadow-lift backdrop-blur-xl animate-fadeIn"
          >
            {options.map((opt, i) => {
              const on = opt.value === value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={on}
                  disabled={opt.disabled}
                  onMouseEnter={() => setActiveIndex(i)}
                  onClick={() => pick(opt)}
                  className={cn(
                    'flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[12.5px] transition',
                    opt.disabled
                      ? 'cursor-not-allowed text-ink-300'
                      : on
                        ? 'bg-ink-900 text-white'
                        : i === activeIndex
                          ? 'bg-ink-900/[0.06] text-ink-900'
                          : 'text-ink-600'
                  )}
                >
                  <span className="min-w-0 flex-1 truncate">{opt.label}</span>
                  {opt.hint && (
                    <span className={cn('shrink-0 text-[9.5px]', on ? 'text-white/60' : 'text-ink-400')}>{opt.hint}</span>
                  )}
                  {on && <Check size={12} className="shrink-0" />}
                </button>
              );
            })}
            {!options.length && <p className="px-2.5 py-3 text-center text-[11px] text-ink-400">没有可选项</p>}
          </div>,
          document.body
        )}
    </>
  );
}
