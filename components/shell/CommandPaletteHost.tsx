'use client';

import dynamic from 'next/dynamic';
import type { SideWork } from './OrbitalDock';

// ssr:false 只能在客户端组件里用；这里做一层极薄的壳，
// 让指令面板对服务端渲染完全隐形，只在 hydration 后按需挂载。
const CommandPalette = dynamic(() => import('./CommandPalette').then((m) => m.CommandPalette), {
  ssr: false,
});

export function CommandPaletteHost({ works }: { works: SideWork[] }) {
  return <CommandPalette works={works} />;
}
