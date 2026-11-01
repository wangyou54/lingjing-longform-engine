'use client';

import React, { createContext, useContext, useState, useEffect } from 'react';
import { CheckCircle2, AlertTriangle, Info } from 'lucide-react';

type ToastKind = 'success' | 'error' | 'info';
interface ToastItem {
  id: number;
  message: string;
  kind: ToastKind;
}

const ToastContext = createContext<{ toast: (message: string, kind?: ToastKind) => void }>({
  toast: () => {},
});

export function useToast() {
  return useContext(ToastContext);
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);

  const toast = (message: string, kind: ToastKind = 'info') => {
    const id = Date.now() + Math.random();
    setItems((prev) => [...prev, { id, message, kind }]);
    setTimeout(() => setItems((prev) => prev.filter((t) => t.id !== id)), 3600);
  };

  return (
    <ToastContext.Provider value={{ toast }}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-6 z-[80] flex flex-col items-center gap-2 px-4">
        {items.map((item) => (
          <div
            key={item.id}
            className="glass-strong animate-fadeUp pointer-events-auto flex items-center gap-2.5 rounded-full px-4 py-2.5 text-[13px] text-ink-800"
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
