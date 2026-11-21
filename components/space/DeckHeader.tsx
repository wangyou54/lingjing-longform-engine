import React from 'react';

/**
 * 舱段页头：标题区 + 行动按钮。
 * （原右侧星座舷窗已按需求移除；保留独立组件以便各页统一页头层级。）
 */
export function DeckHeader({
  eyebrow,
  title,
  desc,
  actions,
}: {
  eyebrow?: string;
  title: string;
  desc?: string;
  actions?: React.ReactNode;
}) {
  return (
    <header className="deck-in mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        {eyebrow && <p className="mb-2 text-[11px] font-medium uppercase tracking-[0.18em] text-ink-400">{eyebrow}</p>}
        <h1 className="text-[28px] font-light leading-tight tracking-[-0.03em] text-ink-900">{title}</h1>
        {desc && <p className="mt-2 max-w-2xl text-[13px] leading-relaxed text-ink-500">{desc}</p>}
        {actions && <div className="mt-4 flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </header>
  );
}
