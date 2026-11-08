'use client';

import { useEffect, useRef, useState } from 'react';

type HeroBackdropProps = {
  src: string;
  poster: string;
};

/**
 * 首屏背景：内联封面帧先随首次绘制出现，视频在 window load 之后才挂载并淡入。
 * 移动端与「减少动态效果」只保留封面帧，不下载视频；封面层不承载任何交互。
 */
export function HeroBackdrop({ src, poster }: HeroBackdropProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [mountVideo, setMountVideo] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if (!window.matchMedia('(min-width: 768px)').matches) return;
    // 首屏文本与 CTA 已经绘制完再开始拉视频，避免和 LCP 抢带宽
    let timer = setTimeout(() => setMountVideo(true), 300);
    const onLoad = () => {
      clearTimeout(timer);
      timer = setTimeout(() => setMountVideo(true), 300);
    };
    if (document.readyState !== 'complete') {
      window.addEventListener('load', onLoad, { once: true });
    }
    return () => {
      clearTimeout(timer);
      window.removeEventListener('load', onLoad);
    };
  }, []);

  useEffect(() => {
    if (mountVideo) void videoRef.current?.play().catch(() => {});
  }, [mountVideo]);

  return (
    <div className="absolute inset-0 -z-10 overflow-hidden" aria-hidden>
      {/* 封面帧用 <img> 而不是 CSS background：内联 data URI 走图片解码路径，不会产生额外的 CSS 请求错误 */}
      <img
        src={poster}
        alt=""
        decoding="async"
        fetchPriority="low"
        className="absolute inset-0 h-full w-full scale-105 object-cover"
      />
      {mountVideo && (
        <video
          ref={videoRef}
          src={src}
          muted
          loop
          playsInline
          preload="none"
          onCanPlay={() => setReady(true)}
          className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-700 ${
            ready ? 'opacity-100' : 'opacity-0'
          }`}
        />
      )}
      <div className="absolute inset-0 bg-gradient-to-b from-[#06070b]/70 via-[#06070b]/80 to-[#06070b]/96" />
    </div>
  );
}
