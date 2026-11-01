import type { Metadata } from 'next';
import './globals.css';
import { ToastProvider } from '@/components/ui/Toast';

export const metadata: Metadata = {
  title: '灵境 · 长文引擎 | AI 长篇小说写作工作台',
  description: '人定方向，AI 出力，外置记忆库保稳定。面向长篇网文与严肃小说的 AI 协作写作工作台。',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <body className="min-h-screen antialiased">
        <ToastProvider>{children}</ToastProvider>
      </body>
    </html>
  );
}
