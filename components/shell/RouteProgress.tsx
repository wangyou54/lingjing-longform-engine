'use client';

import { useEffect, useState } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';

/**
 * 顶部路由进度条。
 *
 * 为什么需要它：工作台的 14 个 Tab 靠 `?tab=` 切换，属于同一路由段内的
 * searchParams 变化，`loading.tsx` 不会重新显示，用户点完 Tab 只能干等。
 * 这里在站内链接点击时立刻给出 2px 进度反馈，路由变化完成即隐藏。
 */
export function RouteProgress() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [active, setActive] = useState(false);

  // 路由落地（含 searchParams 变化）即收起
  useEffect(() => {
    setActive(false);
  }, [pathname, searchParams]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;

    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0) return;
      const anchor = (event.target as HTMLElement | null)?.closest('a');
      if (!anchor) return;
      if (anchor.target === '_blank' || anchor.hasAttribute('download')) return;

      const href = anchor.getAttribute('href');
      if (!href || href.startsWith('#') || href.startsWith('javascript:')) return;

      try {
        const url = new URL(href, window.location.href);
        if (url.origin !== window.location.origin) return;
        // 同一个地址不显示，避免点了没反应时误判
        if (url.pathname === window.location.pathname && url.search === window.location.search) return;
      } catch {
        return;
      }

      setActive(true);
      // 兜底：服务端动作阻塞或导航被取消时，不让进度条一直挂着
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => setActive(false), 8000);
    };

    document.addEventListener('click', onClick);
    return () => {
      document.removeEventListener('click', onClick);
      if (timer) clearTimeout(timer);
    };
  }, []);

  if (!active) return null;

  return (
    <div className="pointer-events-none fixed inset-x-0 top-0 z-[120] h-[2px] overflow-hidden" aria-hidden>
      <div className="h-full w-full origin-left bg-ink-900/45" style={{ animation: 'routeGrow 2.6s cubic-bezier(.16,1,.3,1) forwards' }} />
    </div>
  );
}
