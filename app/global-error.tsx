'use client';

import './globals.css';

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="zh-CN">
      <body>
        <main className="flex min-h-screen items-center justify-center bg-[#f7f6f3] px-6">
          <div className="w-full max-w-md rounded-[1.5rem] border border-ink-900/[0.06] bg-white/80 p-7 text-center shadow-sm backdrop-blur">
            <p className="text-[10px] uppercase tracking-[0.2em] text-ink-400">Lingjing error</p>
            <h1 className="mt-3 text-[22px] font-light tracking-tight text-ink-900">这一页暂时没能写下去</h1>
            <p className="mt-2 text-[12px] leading-relaxed text-ink-500">
              系统刚刚遇到一个未预期的错误。你的草稿与记忆库都已保存在本地，不会因为这次异常丢失。
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              <button onClick={reset} className="btn-primary">
                重新加载页面
              </button>
              <a href="/app" className="btn-secondary">
                回到工作台
              </a>
            </div>
            {error?.digest && <p className="mt-4 text-[9px] text-ink-300">错误编号：{error.digest}</p>}
          </div>
        </main>
      </body>
    </html>
  );
}
