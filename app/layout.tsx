import type { Metadata, Viewport } from 'next';
import './globals.css';
import { ToastProvider } from '@/components/ui/Toast';
import { WebVitals } from '@/components/perf/WebVitals';

export const metadata: Metadata = {
  title: '灵境 · 长文引擎 | AI 长篇小说写作工作台',
  description: '人定方向，AI 出力，外置记忆库保稳定。面向长篇网文与严肃小说的 AI 协作写作工作台。',
};

// 键盘弹出时压缩布局视口（而不是只推视觉视口），底部抽屉里的输入框和按钮才不会被键盘盖住
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  interactiveWidget: 'resizes-content',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <body className="min-h-screen antialiased">
        <ToastProvider>
          {children}
          <WebVitals />
        </ToastProvider>
      </body>
    </html>
  );
}
