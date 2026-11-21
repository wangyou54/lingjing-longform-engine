'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { useReportWebVitals } from 'next/web-vitals';

/**
 * RUM 性能观测（V5 §9.3）：
 * - 1% 采样通过 sendBeacon 上报到 /api/perf；
 * - 地址栏带 ?perf=1 时显示实时 FPS 诊断徽标。
 */
export function WebVitals() {
  const pathname = usePathname();
  const [showHud, setShowHud] = useState(false);
  const [fps, setFps] = useState<number | null>(null);

  useReportWebVitals((metric) => {
    if (Math.random() > 0.01) return;
    try {
      const payload = JSON.stringify({
        name: metric.name,
        value: metric.value,
        rating: metric.rating,
        route: pathname || '/',
      });
      if (navigator.sendBeacon) {
        navigator.sendBeacon('/api/perf', new Blob([payload], { type: 'application/json' }));
      }
    } catch {
      /* 上报失败不影响页面 */
    }
  });

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('perf') !== '1') return;
    setShowHud(true);

    let frames = 0;
    let last = performance.now();
    let raf = 0;
    const loop = (now: number) => {
      frames++;
      if (now - last >= 1000) {
        setFps(Math.round((frames * 1000) / (now - last)));
        frames = 0;
        last = now;
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  if (!showHud) return null;

  return (
    <div className="spatial-hud pointer-events-none fixed bottom-4 right-4 z-[80] rounded-full px-3 py-1 text-[10.5px] font-mono text-white/80">
      FPS: <span className="text-[#6fbfa0]">{fps ?? '--'}</span>
    </div>
  );
}
