'use client';

import { useEffect } from 'react';

/**
 * 落地页滚动渐显触发器。
 * 只给标记了 data-reveal 的「首屏以下」内容加类，动效由 CSS 用 transform / opacity 完成；
 * 减少动态效果、或 IntersectionObserver 不可用时直接跳过，内容保持默认可见。
 */
export function RevealOnScroll() {
  useEffect(() => {
    if (typeof window === 'undefined' || !('IntersectionObserver' in window)) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const targets = Array.from(document.querySelectorAll<HTMLElement>('[data-reveal]'));
    if (!targets.length) return;
    document.documentElement.classList.add('reveal-ready');
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          entry.target.classList.add('is-revealed');
          io.unobserve(entry.target);
        }
      },
      { rootMargin: '0px 0px -8% 0px', threshold: 0.08 }
    );
    for (const el of targets) io.observe(el);
    return () => io.disconnect();
  }, []);

  return null;
}
