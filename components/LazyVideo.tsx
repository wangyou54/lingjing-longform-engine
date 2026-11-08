'use client';

import Image from 'next/image';
import { useEffect, useRef, useState } from 'react';

type LazyVideoProps = {
  src: string;
  poster: string;
  width: number;
  height: number;
  label: string;
  /** 循环自动播放（首屏主视觉）；否则保留原生 controls 由用户点播 */
  loop?: boolean;
  className?: string;
};

export function LazyVideo({ src, poster, width, height, label, loop = false, className = '' }: LazyVideoProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [active, setActive] = useState(false);

  useEffect(() => {
    // 首屏循环视频在移动端与「减少动态效果」下只保留封面，不下载视频
    if (
      loop &&
      (window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
        window.matchMedia('(max-width: 767px)').matches)
    ) {
      return;
    }
    const el = wrapRef.current;
    if (!el) return;
    if (!('IntersectionObserver' in window)) {
      setActive(true);
      return;
    }
    // 接近视口才挂载 video：海报由 img 延迟加载，避免视频/封面抢占首屏带宽
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setActive(true);
          io.disconnect();
        }
      },
      { rootMargin: '200px 0px' }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [loop]);

  useEffect(() => {
    if (active && loop) void videoRef.current?.play().catch(() => {});
  }, [active, loop]);

  return (
    <div ref={wrapRef} className={`relative overflow-hidden bg-[#080b12] ${className}`} style={{ aspectRatio: `${width} / ${height}` }}>
      <Image src={poster} alt="" fill sizes="(min-width: 1024px) 900px, 100vw" className="object-cover" />
      {active && (
        <video
          ref={videoRef}
          src={src}
          width={width}
          height={height}
          muted
          loop={loop}
          playsInline
          preload="none"
          controls={!loop}
          aria-label={loop ? undefined : label}
          aria-hidden={loop || undefined}
          className="absolute inset-0 h-full w-full object-cover"
        />
      )}
    </div>
  );
}
