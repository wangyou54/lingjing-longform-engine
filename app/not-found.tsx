import Link from 'next/link';
import { LogoMark } from '@/components/Logo';

export default function NotFound() {
  return (
    <div className="relative flex min-h-screen items-center justify-center px-6">
      <div className="ambient" aria-hidden />
      <div className="relative w-full max-w-md text-center">
        <div className="mb-7 flex justify-center">
          <LogoMark className="h-11 w-11" />
        </div>
        <p className="text-[10px] font-medium uppercase tracking-[0.22em] text-ink-400">404 · Page not found</p>
        <h1 className="mt-3 text-[27px] font-light tracking-[-0.03em] text-ink-900">这一页没有写进稿子里。</h1>
        <p className="mt-3 text-[12px] leading-relaxed text-ink-500">
          链接可能已经失效，或者作品已被删除。回到工作台，从上一章继续。
        </p>
        <div className="mt-7 flex justify-center gap-2">
          <Link href="/app" className="btn-primary">回到工作台</Link>
          <Link href="/" className="btn-secondary">访问首页</Link>
        </div>
      </div>
    </div>
  );
}
