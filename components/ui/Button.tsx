'use client';

import Link from 'next/link';
import React, { useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';

/**
 * 按钮系统 V5
 *
 * 设计要点（对应 docs/immersive-v5-plan.md §5.2）：
 * - 8 个变体 × 4 个尺寸 × 5 个状态，视觉全部来自 globals.css 的 .btn-* 类，
 *   组件只负责语义、图标尺寸与 loading 定宽；
 * - 切到 loading 时把当前宽度写进 --btn-w，按钮不会因为 spinner 变窄而抖动；
 * - 深空壳层里给容器加 data-surface="deck"（或沿用 .space-deck）即自动反色；
 * - href 存在时渲染 next/link，语义从 button 变链接，键盘行为保持一致。
 */

export type ButtonVariant =
  | 'primary'
  | 'secondary'
  | 'ghost'
  | 'quiet'
  | 'danger'
  | 'danger-solid'
  | 'gold'
  | 'ai';

export type ButtonSize = 'xs' | 'sm' | 'md' | 'lg';

type IconType = React.ComponentType<{
  size?: number | string;
  strokeWidth?: number;
  className?: string;
}>;

const VARIANT_CLASS: Record<ButtonVariant, string> = {
  primary: 'btn-primary',
  secondary: 'btn-secondary',
  ghost: 'btn-ghost',
  quiet: 'btn-quiet',
  danger: 'btn-danger',
  'danger-solid': 'btn-danger-solid',
  gold: 'btn-gold',
  ai: 'btn-ai',
};

const SIZE_CLASS: Record<ButtonSize, string> = {
  xs: 'btn-xs',
  sm: 'btn-sm',
  md: '',
  lg: 'btn-lg',
};

const ICON_SIZE: Record<ButtonSize, number> = { xs: 12, sm: 14, md: 16, lg: 18 };

export interface ButtonProps
  extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'type'> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** square 只给纯图标按钮用，宽度锁死但点击区补足 */
  shape?: 'pill' | 'square';
  icon?: IconType;
  iconRight?: IconType;
  loading?: boolean;
  loadingText?: string;
  /** 键位提示，如 "⌘↵"；只做展示，不绑定事件 */
  kbd?: string;
  fullWidth?: boolean;
  href?: string;
  type?: 'button' | 'submit' | 'reset';
}

export function Button({
  variant = 'secondary',
  size = 'md',
  shape = 'pill',
  icon: Icon,
  iconRight: IconRight,
  loading = false,
  loadingText,
  kbd,
  fullWidth = false,
  className,
  children,
  href,
  disabled,
  type = 'button',
  ...rest
}: ButtonProps) {
  const ref = useRef<HTMLButtonElement | null>(null);
  const prevLoading = useRef(false);
  const [loadingWidth, setLoadingWidth] = useState<string | undefined>(undefined);

  useEffect(() => {
    // 进入 loading 前记下自然宽度，退出后清掉，保证两种态下按钮宽度一致
    if (loading && !prevLoading.current && ref.current) {
      setLoadingWidth(`${ref.current.offsetWidth}px`);
    }
    if (!loading && prevLoading.current) setLoadingWidth(undefined);
    prevLoading.current = loading;
  }, [loading]);

  const cls = cn(
    'btn group/btn',
    VARIANT_CLASS[variant],
    SIZE_CLASS[size],
    shape === 'square' && 'btn-icon',
    fullWidth && 'w-full',
    className
  );

  const iconSize = ICON_SIZE[size];
  const body = loading ? loadingText ?? children : children;

  const content = (
    <>
      {loading ? (
        <span className="spinner" aria-hidden />
      ) : Icon ? (
        <Icon size={iconSize} strokeWidth={1.8} aria-hidden />
      ) : null}
      {body !== undefined && body !== null && body !== '' ? (
        <span className="truncate">{body}</span>
      ) : null}
      {!loading && kbd ? (
        <kbd className="kbd ml-0.5 hidden shrink-0 sm:inline-flex">{kbd}</kbd>
      ) : null}
      {!loading && IconRight ? (
        <IconRight
          size={iconSize}
          strokeWidth={1.8}
          aria-hidden
          className="shrink-0 transition-transform duration-150 group-hover/btn:translate-x-0.5"
        />
      ) : null}
    </>
  );

  if (href && !disabled) {
    return (
      <Link
        href={href}
        className={cls}
        aria-busy={loading || undefined}
        style={loadingWidth ? ({ '--btn-w': loadingWidth } as React.CSSProperties) : undefined}
        {...(rest as Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, 'href'>)}
      >
        {content}
      </Link>
    );
  }

  return (
    <button
      ref={ref}
      type={type}
      className={cls}
      disabled={disabled || loading}
      aria-busy={loading || rest['aria-busy']}
      {...rest}
      style={
        loadingWidth
          ? ({ '--btn-w': loadingWidth } as React.CSSProperties)
          : (rest.style as React.CSSProperties | undefined)
      }
    >
      {content}
    </button>
  );
}

/** 纯图标按钮：必须给 aria-label，否则读屏只剩一个空按钮 */
export interface IconButtonProps extends Omit<ButtonProps, 'shape' | 'children'> {
  label: string;
  children: React.ReactNode;
}

export function IconButton({ label, children, className, size = 'md', ...rest }: IconButtonProps) {
  return (
    <Button
      {...rest}
      size={size}
      shape="square"
      aria-label={rest['aria-label'] ?? label}
      title={rest.title ?? label}
      className={className}
    >
      {children}
    </Button>
  );
}
