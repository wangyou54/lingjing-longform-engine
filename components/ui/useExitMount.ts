'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * 关闭先播退场动画、动画结束后再真正卸载。
 *
 * open=true 立即渲染；open=false 延迟 ms 后卸载，期间组件加 `anim-*-out`
 * 类播放退场。与 globals.css 的全局 prefers-reduced-motion 规则双层兜底：
 * CSS 把动画时长归零的同时，这里跳过等待立即卸载。
 */
export function useExitMount(open: boolean, ms = 200) {
  const [render, setRender] = useState(open);
  const renderRef = useRef(render);
  renderRef.current = render;

  useEffect(() => {
    if (open) {
      setRender(true);
      return;
    }
    if (!renderRef.current) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const timer = window.setTimeout(() => setRender(false), reduce ? 0 : ms);
    return () => window.clearTimeout(timer);
  }, [open, ms]);

  return render;
}
