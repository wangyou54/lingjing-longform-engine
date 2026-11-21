'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { SpaceBackdrop } from '@/components/shell/SpaceBackdrop';
import type { SpatialLayer, SpatialSceneController } from './SpatialScene';

export function resolveSpatialLayer(pathname: string | null): SpatialLayer {
  const p = pathname || '/app';
  if (/^\/app\/works\/[^/]+\/chapters\//.test(p)) return 'cabin';
  if (/^\/app\/works\/[^/]+/.test(p)) return 'orbit';
  if (p === '/app' || p === '/app/' || p === '/login' || p === '/register') return 'galaxy';
  return 'station';
}

/**
 * 全局持久化 3D 宏观宇宙舞台：
 * - 桌面端启用单一 Three.js WebGL 上下文，随路由切换平滑推拉相机；
 * - 监听 lj:spatial-hover 与 lj:spatial-pulse 实现宏观-微观交互联动；
 * - 降动效（prefers-reduced-motion）或 WebGL 不可用时自动退回轻量 2D 星野。
 */
export function SpatialStage() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const ctrlRef = useRef<SpatialSceneController | null>(null);
  const pathname = usePathname();
  const [fallback2D, setFallback2D] = useState(false);

  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const isNarrow = window.innerWidth < 768;
    if (reduced || isNarrow) {
      setFallback2D(true);
      return;
    }

    let alive = true;
    const canvas = canvasRef.current;
    if (!canvas) return;

    import('./SpatialScene').then(({ createSpatialScene }) => {
      if (!alive || !canvasRef.current) return;
      const ctrl = createSpatialScene(canvasRef.current);
      if (!ctrl) {
        setFallback2D(true);
        return;
      }
      ctrlRef.current = ctrl;
      ctrl.setLayer(resolveSpatialLayer(window.location.pathname));
    });

    const onVisibility = () => ctrlRef.current?.setPaused(document.hidden);
    const onHover = (e: Event) => {
      const detail = (e as CustomEvent<{ active?: boolean }>).detail;
      ctrlRef.current?.setHover(Boolean(detail?.active));
    };
    const onPulse = (e: Event) => {
      const detail = (e as CustomEvent<{ kind?: 'ai' | 'warn' | 'ok' }>).detail;
      ctrlRef.current?.pulse(detail?.kind);
    };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('lj:spatial-hover', onHover);
    window.addEventListener('lj:spatial-pulse', onPulse);

    return () => {
      alive = false;
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('lj:spatial-hover', onHover);
      window.removeEventListener('lj:spatial-pulse', onPulse);
      ctrlRef.current?.dispose();
      ctrlRef.current = null;
    };
  }, []);

  useEffect(() => {
    ctrlRef.current?.setLayer(resolveSpatialLayer(pathname));
  }, [pathname]);

  if (fallback2D) {
    return <SpaceBackdrop />;
  }

  return (
    <>
      <canvas ref={canvasRef} className="pointer-events-none fixed inset-0 -z-10 h-full w-full" aria-hidden />
      <div
        className="pointer-events-none fixed inset-0 -z-10 bg-[radial-gradient(ellipse_at_top,rgba(124,156,255,0.08),transparent_55%),linear-gradient(to_top,#06070d_0%,transparent_28%)]"
        aria-hidden
      />
    </>
  );
}
