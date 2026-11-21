'use client';

import React, { useRef } from 'react';
import { cn } from '@/lib/utils';

/**
 * 指针跟踪的 3D 倾斜容器：rotateX/rotateY 随指针位置偏转（最大 ±max 度），
 * 移出时弹回。只写 CSS 变量 + transform（合成器路径）。
 * 「减少动态效果」时退化为普通容器。
 */
export function Tilt3D({
  children,
  className,
  max = 4.5,
}: {
  children: React.ReactNode;
  className?: string;
  max?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const disabled = useRef(false);

  React.useEffect(() => {
    disabled.current = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }, []);

  const onMove = (e: React.PointerEvent) => {
    const el = ref.current;
    if (!el || disabled.current) return;
    const r = el.getBoundingClientRect();
    const px = (e.clientX - r.left) / r.width - 0.5;
    const py = (e.clientY - r.top) / r.height - 0.5;
    el.classList.add('is-live');
    el.style.setProperty('--ry', `${(px * max * 2).toFixed(2)}deg`);
    el.style.setProperty('--rx', `${(-py * max * 2).toFixed(2)}deg`);
  };
  const onLeave = () => {
    const el = ref.current;
    if (!el) return;
    el.classList.remove('is-live');
    el.style.setProperty('--rx', '0deg');
    el.style.setProperty('--ry', '0deg');
  };

  return (
    <div ref={ref} onPointerMove={onMove} onPointerLeave={onLeave} className={cn('tilt', className)}>
      {children}
    </div>
  );
}
