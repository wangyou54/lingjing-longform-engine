'use client';

import Link from 'next/link';
import { LogoMark } from '@/components/Logo';

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="relative flex min-h-screen items-center justify-center px-6">
      <div className="ambient" aria-hidden />
      <div className="relative w-full max-w-md text-center">
        <div className="mb-7 flex justify-center">
          <LogoMark className="h-11 w-11" />
        </div>
        <p className="text-[10px] font-medium uppercase tracking-[0.22em] text-ink-400">Something went wrong</p>
        <h1 className="mt-3 text-[27px] font-light tracking-[-0.03em] text-ink-900">这一页暂时没能渲染出来。</h1>
        <p className="mt-3 text-[12px] leading-relaxed text-ink-500">
          已经写好的内容不会丢失，可以重试一次；如果仍然报错，回到工作台继续写作。
        </p>
        {error.digest && <p className="mt-2 text-[9.5px] text-ink-300">错误编号 {error.digest}</p>}
        <div className="mt-7 flex justify-center gap-2">
          <button onClick={reset} className="btn-primary">重试</button>
          <Link href="/app" className="btn-secondary">回到工作台</Link>
        </div>
      </div>
    </div>
  );
}
