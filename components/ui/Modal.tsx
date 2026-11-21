'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useExitMount } from './useExitMount';

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

function focusableIn(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => !el.hasAttribute('disabled') && el.getAttribute('aria-hidden') !== 'true' && el.offsetParent !== null
  );
}

export function Modal({
  open,
  onClose,
  title,
  desc,
  children,
  footer,
  width = 'max-w-2xl',
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  desc?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  width?: string;
}) {
  // onClose 通常是内联箭头函数，每次渲染都是新引用；用 ref 承接，effect 只随 open 变化
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const dialogRef = useRef<HTMLDivElement>(null);
  const restoreRef = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    if (!open) return;
    // 记录打开前的焦点，关闭后还回去，键盘用户不会迷路
    restoreRef.current = document.activeElement as HTMLElement | null;

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    // 初始焦点：优先 data-autofocus（例如确认弹窗的「取消」），否则落在对话框本身，
    // 让读屏先读出标题与说明，而不是直接跳到关闭按钮。
    const timer = window.setTimeout(() => {
      const root = dialogRef.current;
      if (!root) return;
      const preferred = root.querySelector<HTMLElement>('[data-autofocus]');
      (preferred ?? root).focus();
    }, 0);

    const onKey = (e: KeyboardEvent) => {
      // 下拉面板展开时，Esc/Tab 交给 Select 自己处理，弹窗不抢焦点也不关闭
      if (document.body.dataset.selectOpen === '1') return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (e.key !== 'Tab') return;
      const root = dialogRef.current;
      if (!root) return;
      const items = focusableIn(root);
      if (!items.length) {
        e.preventDefault();
        root.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement as HTMLElement | null;
      const inside = active ? root.contains(active) : false;
      if (e.shiftKey && (!inside || active === first || active === root)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (!inside || active === last)) {
        e.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKey, true);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('keydown', onKey, true);
      document.body.style.overflow = prevOverflow;
      const restore = restoreRef.current;
      if (restore && restore.isConnected) restore.focus?.();
    };
  }, [open]);

  // 关闭时先播退场动画（veilOut + popOut），动画结束才真正卸载
  const shouldRender = useExitMount(open, 200);
  if (!shouldRender || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className={cn(
        'fixed inset-0 z-[70] flex items-end justify-center px-0 py-0 sm:items-center sm:px-4 sm:py-4',
        !open && 'pointer-events-none'
      )}
    >
      <div
        className={cn('absolute inset-0 bg-ink-900/25 backdrop-blur-sm', open ? 'animate-fadeIn' : 'anim-veil-out')}
        onClick={onClose}
        aria-hidden
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={desc ? descId : undefined}
        tabIndex={-1}
        className={cn(
          'glass-strong relative flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-[1.4rem] outline-none sm:max-h-[90vh] sm:rounded-[1.6rem]',
          width,
          open ? 'animate-popIn' : 'anim-pop-out'
        )}
      >
        <div className="flex items-start justify-between gap-4 border-b border-ink-900/[0.07] px-5 py-4 sm:px-6 sm:py-5">
          <div className="min-w-0">
            <h3 id={titleId} className="text-[17px] font-semibold tracking-tight text-ink-900">
              {title}
            </h3>
            {desc && (
              <p id={descId} className="mt-1 text-[12px] leading-relaxed text-ink-500">
                {desc}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 rounded-full p-2 text-ink-400 transition hover:bg-ink-900/5 hover:text-ink-700 active:scale-[0.96]"
            aria-label="关闭"
          >
            <X size={16} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-5 sm:px-6">{children}</div>
        {footer && (
          <div className="flex flex-col-reverse gap-2 border-t border-ink-900/[0.07] px-5 py-4 sm:flex-row sm:justify-end sm:px-6">
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}

/** 危险操作统一确认：标题 + 说明 + 取消/确认，默认焦点在「取消」。 */
export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  desc,
  confirmText = '确认删除',
  cancelText = '取消',
  requireText,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  desc?: string;
  confirmText?: string;
  cancelText?: string;
  /** 传入后必须手动输入同样内容才能确认，用于清空一类不可逆操作 */
  requireText?: string;
}) {
  const [typed, setTyped] = useState('');
  useEffect(() => {
    if (!open) setTyped('');
  }, [open]);
  const matched = !requireText || typed.trim() === requireText;
  const inputId = useId();
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      desc={desc}
      width="max-w-md"
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose} data-autofocus={requireText ? undefined : true}>
            {cancelText}
          </button>
          <button
            type="button"
            disabled={!matched}
            className="btn-danger-solid disabled:cursor-not-allowed disabled:opacity-40"
            onClick={() => {
              if (!matched) return;
              onConfirm();
              onClose();
            }}
          >
            {confirmText}
          </button>
        </>
      }
    >
      {requireText ? (
        <>
          <label htmlFor={inputId} className="text-[13px] leading-relaxed text-ink-600">
            请输入「{requireText}」以确认：
          </label>
          <input
            id={inputId}
            className="field mt-2"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            autoComplete="off"
            data-autofocus
          />
          <p className="mt-2 text-[11px] text-ink-400">输入不匹配时确认按钮不可点击。</p>
        </>
      ) : (
        <p className="text-[13px] leading-relaxed text-ink-600">
          {desc ?? '该操作不可撤销，请确认后继续。'}
        </p>
      )}
    </Modal>
  );
}

/** 轻量危险按钮：点击后弹确认框，行为与旧的「点两次」一致，但改为标准弹窗。 */
export function ConfirmButton({
  onConfirm,
  children,
  className,
  confirmText = '确认删除？',
  title,
  desc,
}: {
  onConfirm: () => void;
  children: React.ReactNode;
  className?: string;
  confirmText?: string;
  title?: string;
  desc?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className={className}
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
      >
        {children}
      </button>
      <ConfirmDialog
        open={open}
        onClose={() => setOpen(false)}
        onConfirm={onConfirm}
        title={title ?? confirmText}
        desc={desc}
        confirmText="确认删除"
      />
    </>
  );
}
