'use client';

import type { ReactNode } from 'react';

/**
 * 路由级 3D 舱门过渡：
 * - /app（指挥舱）为深空开放甲板，整页轻浮起
 * - 其余页面像亮色舱板从右后方推入（hatchIn）
 * ?tab= 等同页变化不重挂载，Tab 内部动画不受影响。
 */
export default function AppTemplate({ children }: { children: ReactNode }) {
  return <div className="spatial-enter">{children}</div>;
}
