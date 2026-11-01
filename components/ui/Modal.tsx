'use client';

import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';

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

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    document.addEventListener('keydown', onKey);
    // 锁住背景滚动，避免弹窗内滚动时页面跟着动
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [open]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-ink-900/25 px-4 py-4 backdrop-blur-sm animate-fadeIn sm:items-center">
      <div className="absolute inset-0" onClick={onClose} aria-hidden />
      <div className={cn('glass-strong relative max-h-[90vh] w-full overflow-hidden rounded-[1.6rem] animate-popIn', width)}>
        <div className="flex items-start justify-between gap-4 border-b border-ink-900/[0.07] px-6 py-5">
          <div>
            <h3 className="text-[17px] font-semibold tracking-tight text-ink-900">{title}</h3>
            {desc && <p className="mt-1 text-[12px] text-ink-500">{desc}</p>}
          </div>
          <button onClick={onClose} className="rounded-full p-2 text-ink-400 transition hover:bg-ink-900/5 hover:text-ink-700" aria-label="关闭">
            <X size={16} />
          </button>
        </div>
        <div className="max-h-[70vh] overflow-y-auto px-6 py-5">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-ink-900/[0.07] px-6 py-4">{footer}</div>}
      </div>
    </div>
  );
}

export function ConfirmButton({
  onConfirm,
  children,
  className,
  confirmText = '确认删除？',
}: {
  onConfirm: () => void;
  children: React.ReactNode;
  className?: string;
  confirmText?: string;
}) {
  const [armed, setArmed] = useState(false);
  return (
    <button
      type="button"
      className={className}
      onClick={() => {
        if (!armed) {
          setArmed(true);
          setTimeout(() => setArmed(false), 3000);
        } else {
          setArmed(false);
          onConfirm();
        }
      }}
    >
      {armed ? confirmText : children}
    </button>
  );
}
