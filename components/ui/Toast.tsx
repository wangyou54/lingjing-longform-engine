'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, AlertTriangle, Info } from 'lucide-react';

type ToastKind = 'success' | 'error' | 'info';
interface ToastItem {
  id: number;
  message: string;
  kind: ToastKind;
  /** 进入退场动画阶段，播完再从数组移除 */
  leaving?: boolean;
}

const ToastContext = createContext<{ toast: (message: string, kind?: ToastKind) => void }>({
  toast: () => {},
});

export function useToast() {
  return useContext(ToastContext);
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);

  // 必须保持引用稳定：调用方会把 toast 放进 useCallback / useEffect 的依赖数组，
  // 若每次渲染都新建函数，弹一次提示就会让这些 effect 全部重跑。
  // 极端情况下（例如某处请求失败 → toast → effect 重跑 → 再失败）会形成死循环。
  const toast = useCallback((message: string, kind: ToastKind = 'info') => {
    const id = Date.now() + Math.random();
    // 最多同时显示 4 条，避免连续操作时提示堆满屏幕
    setItems((prev) => [...prev, { id, message, kind }].slice(-4));
    // 先标记退场（anim-toast-out），动画播完再移除，关闭不再瞬间消失
    setTimeout(
      () => setItems((prev) => prev.map((t) => (t.id === id ? { ...t, leaving: true } : t))),
      3400
    );
    setTimeout(() => setItems((prev) => prev.filter((t) => t.id !== id)), 3640);
  }, []);

  const value = useMemo(() => ({ toast }), [toast]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        className="pointer-events-none fixed inset-x-0 bottom-6 z-[80] flex flex-col items-center gap-2 px-4"
        role="status"
        aria-live="polite"
      >
        {items.map((item) => (
          <div
            key={item.id}
            className={`glass-strong pointer-events-auto flex items-center gap-2.5 rounded-full px-4 py-2.5 text-[13px] text-ink-800 ${
              item.leaving ? 'anim-toast-out' : 'animate-popIn'
            }`}
          >
            {item.kind === 'success' && <CheckCircle2 size={15} className="text-jade-500" />}
            {item.kind === 'error' && <AlertTriangle size={15} className="text-seal-500" />}
            {item.kind === 'info' && <Info size={15} className="text-ink-400" />}
            {item.message}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useAutoToast(ok: boolean | undefined, message: string | undefined) {
  const { toast } = useToast();
  useEffect(() => {
    if (ok && message) toast(message, 'success');
  }, [ok, message, toast]);
}
