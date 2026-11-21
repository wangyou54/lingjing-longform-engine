'use client';

import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';

/**
 * 工作台深空背景：2D canvas 星野（约 150 颗，闪烁 + 缓漂 + 偶发流星）。
 * 30fps 限帧、DPR 钳制 1.5、后台标签页停表；章节编辑器只画静态帧，避免和打字抢主线程。
 */
export function SpaceBackdrop() {
  const ref = useRef<HTMLCanvasElement>(null);
  const pathname = usePathname();
  // 章节编辑器以正文输入为主，星空只保留静态帧，避免动画和打字抢主线程
  const staticOnly = /^\/app\/works\/[^/]+\/chapters\//.test(pathname || '');

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const reduced = staticOnly || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let W = 0;
    let H = 0;
    let dpr = 1;
    let stars: Array<{ x: number; y: number; r: number; tw: number; p: number; z: number; c: string }> = [];
    const colors = ['#ffffff', '#dfe6ff', '#ffe9c9', '#cfe2df'];

    const build = () => {
      // 星点本身很小，DPR 钳到 1.5 即可；全屏 clearRect 在 2x/3x 屏上代价明显更高
      dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      W = window.innerWidth;
      H = window.innerHeight;
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const n = Math.round(Math.min(150, (W * H) / 14000));
      stars = Array.from({ length: n }, (_, i) => ({
        x: Math.random() * W,
        y: Math.random() * H,
        r: 0.4 + Math.random() * 1.1,
        tw: 0.4 + Math.random() * 1.3,
        p: Math.random() * 6.28,
        z: 0.35 + (i % 3) * 0.32,
        c: colors[i % colors.length],
      }));
    };

    // 流星：每 7~14 秒一颗
    let meteor: { x: number; y: number; vx: number; vy: number; life: number } | null = null;
    let nextMeteorAt = performance.now() + 4000 + Math.random() * 6000;
    const t0 = performance.now();

    const draw = (now: number) => {
      const t = (now - t0) / 1000;
      ctx.clearRect(0, 0, W, H);

      for (const s of stars) {
        const tw = reduced ? 0.8 : 0.55 + 0.45 * Math.sin(t * s.tw + s.p);
        ctx.globalAlpha = 0.14 + 0.5 * s.z * tw;
        ctx.fillStyle = s.c;
        const drift = reduced ? 0 : Math.sin(t * 0.05 + s.p) * 2.5 * s.z;
        if (s.r < 0.85) {
          ctx.fillRect(s.x + drift, s.y, 1.1, 1.1);
        } else {
          ctx.beginPath();
          ctx.arc(s.x + drift, s.y, s.r, 0, 7);
          ctx.fill();
        }
      }
      ctx.globalAlpha = 1;

      if (reduced) return;
      if (!meteor && now > nextMeteorAt) {
        const fromLeft = Math.random() > 0.5;
        meteor = {
          x: fromLeft ? -30 : W + 30,
          y: Math.random() * H * 0.4,
          vx: (fromLeft ? 1 : -1) * (9 + Math.random() * 5),
          vy: 3.2 + Math.random() * 2,
          life: 1,
        };
      }
      if (meteor) {
        meteor.x += meteor.vx;
        meteor.y += meteor.vy;
        meteor.life -= 0.03;
        const tail = 90;
        const g = ctx.createLinearGradient(meteor.x, meteor.y, meteor.x - meteor.vx * (tail / 10), meteor.y - meteor.vy * (tail / 10));
        g.addColorStop(0, `rgba(235,240,255,${0.75 * Math.max(meteor.life, 0)})`);
        g.addColorStop(1, 'rgba(235,240,255,0)');
        ctx.strokeStyle = g;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(meteor.x, meteor.y);
        ctx.lineTo(meteor.x - meteor.vx * (tail / 10), meteor.y - meteor.vy * (tail / 10));
        ctx.stroke();
        if (meteor.life <= 0 || meteor.x < -60 || meteor.x > W + 60) {
          meteor = null;
          nextMeteorAt = now + 7000 + Math.random() * 8000;
        }
      }
    };

    // 30fps 足够表现闪烁与流星；后台标签页彻底停表，避免持续占用主线程
    let raf = 0;
    let running = false;
    let last = 0;
    const frame = (now: number) => {
      if (!running) return;
      raf = requestAnimationFrame(frame);
      if (now - last < 1000 / 30) return;
      last = now;
      draw(now);
    };
    const start = () => {
      if (running || reduced) return;
      running = true;
      last = 0;
      raf = requestAnimationFrame(frame);
    };
    const stop = () => {
      running = false;
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    };
    const onVisibility = () => {
      if (document.hidden) stop();
      else start();
    };

    build();
    draw(performance.now());
    if (!reduced) start();
    const onResize = () => {
      build();
      draw(performance.now());
    };
    window.addEventListener('resize', onResize);
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      stop();
      window.removeEventListener('resize', onResize);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [staticOnly]);

  return (
    <>
      <canvas ref={ref} className="pointer-events-none fixed inset-0 -z-10 h-full w-full" aria-hidden />
      {/* 底部渐隐：内容区压得住星空 */}
      <div className="pointer-events-none fixed inset-x-0 bottom-0 -z-10 h-40 bg-gradient-to-t from-[#06070d] to-transparent" aria-hidden />
    </>
  );
}
