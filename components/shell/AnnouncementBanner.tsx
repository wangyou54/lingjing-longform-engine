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

const STYLES_DARK: Record<string, { wrap: string; icon: typeof Info; text: string }> = {
  info: { wrap: 'bg-white/[0.06] text-white/75 ring-1 ring-white/10', icon: Info, text: 'text-white/90' },
  warning: { wrap: 'bg-[#c9a14a]/12 text-[#f0d9a6] ring-1 ring-[#c9a14a]/25', icon: AlertTriangle, text: 'text-[#f0d9a6]' },
  critical: { wrap: 'bg-[#c9563a]/16 text-[#f2b7a3] ring-1 ring-[#c9563a]/30', icon: BellRing, text: 'text-[#f2b7a3]' },
};

const STORAGE_PREFIX = 'lj_announcement_dismissed_';

export function AnnouncementBanner({ items, dark = false }: { items: Announcement[]; dark?: boolean }) {
  const [hidden, setHidden] = useState<Record<number, boolean>>({});
  const styles = dark ? STYLES_DARK : STYLES;
  // 关闭先播退场（上浮消散），动画结束再真正从列表移除
  const [leaving, setLeaving] = useState<Record<number, boolean>>({});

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
    setLeaving((prev) => ({ ...prev, [id]: true }));
    window.setTimeout(() => setHidden((prev) => ({ ...prev, [id]: true })), 190);
  };

  return (
    <div className="mb-4 space-y-2">
      {visible.map((item) => {
        const style = styles[item.level] || styles.info;
        const Icon = style.icon;
        return (
          <div
            key={item.id}
            className={cn(
              'flex items-start gap-2.5 rounded-xl px-3.5 py-2.5 animate-fadeUp',
              style.wrap,
              leaving[item.id] && 'anim-collapse-out'
            )}
          >
            <Icon size={13} className="mt-0.5 shrink-0" />
            <div className="min-w-0 flex-1">
              <p className={cn('text-[11px] font-medium', style.text)}>{item.title}</p>
              {item.body && <p className="mt-0.5 whitespace-pre-wrap text-[10px] leading-relaxed opacity-80">{item.body}</p>}
            </div>
            <button onClick={() => dismiss(item.id)} className="shrink-0 rounded-full p-1 opacity-50 transition hover:opacity-100 hover:bg-white/10" aria-label="收起公告">
              <X size={11} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
