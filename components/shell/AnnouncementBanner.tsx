'use client';

import { useEffect, useState } from 'react';
import { AlertTriangle, BellRing, Info, X } from 'lucide-react';
import type { Announcement } from '@/lib/types';
import { cn } from '@/lib/utils';

const STYLES: Record<string, { wrap: string; icon: typeof Info; text: string }> = {
  info: { wrap: 'bg-ink-900/[0.04] text-ink-600 hairline', icon: Info, text: 'text-ink-800' },
  warning: { wrap: 'bg-[#fbf3e4]/80 text-[#8a6417]', icon: AlertTriangle, text: 'text-[#8a6417]' },
  critical: { wrap: 'bg-seal-50/90 text-seal-600', icon: BellRing, text: 'text-seal-600' },
};

const STORAGE_PREFIX = 'lj_announcement_dismissed_';

export function AnnouncementBanner({ items }: { items: Announcement[] }) {
  const [hidden, setHidden] = useState<Record<number, boolean>>({});

  useEffect(() => {
    const next: Record<number, boolean> = {};
    for (const item of items) {
      try {
        if (localStorage.getItem(STORAGE_PREFIX + item.id)) next[item.id] = true;
      } catch {
        // localStorage 不可用时忽略
      }
    }
    setHidden(next);
  }, [items]);

  const visible = items.filter((item) => !hidden[item.id]).slice(0, 3);
  if (!visible.length) return null;

  const dismiss = (id: number) => {
    try {
      localStorage.setItem(STORAGE_PREFIX + id, '1');
    } catch {
      // 忽略存储失败
    }
    setHidden((prev) => ({ ...prev, [id]: true }));
  };

  return (
    <div className="mb-4 space-y-2">
      {visible.map((item) => {
        const style = STYLES[item.level] || STYLES.info;
        const Icon = style.icon;
        return (
          <div key={item.id} className={cn('flex items-start gap-2.5 rounded-xl px-3.5 py-2.5', style.wrap)}>
            <Icon size={13} className="mt-0.5 shrink-0" />
            <div className="min-w-0 flex-1">
              <p className={cn('text-[11px] font-medium', style.text)}>{item.title}</p>
              {item.body && <p className="mt-0.5 whitespace-pre-wrap text-[10px] leading-relaxed opacity-80">{item.body}</p>}
            </div>
            <button onClick={() => dismiss(item.id)} className="shrink-0 rounded-full p-1 opacity-50 transition hover:opacity-100" aria-label="收起公告">
              <X size={11} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
