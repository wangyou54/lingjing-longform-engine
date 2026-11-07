'use client';

import { useEffect } from 'react';
import './globals.css';

/**
 * 最外层兜底（根布局都失败时才会走到这里）。
 * 与 app/error.tsx 一致：把路由、错误摘要与 digest 记到服务端，避免异常被静默吞掉。
 */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    const summary = {
      route: `${location.pathname}${location.search}`,
      digest: error?.digest || '',
      name: error?.name || '',
      message: error?.message || '',
      at: new Date().toISOString(),
      scope: 'global-error',
    };
    console.error('[page-error]', summary);
    try {
      void fetch('/api/diagnostics/error', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(summary),
        keepalive: true,
      }).catch(() => {});
    } catch {
      // 上报失败不影响错误页
    }
  }, [error]);

  return (
    <html lang="zh-CN">
      <body>
        <main className="flex min-h-screen items-center justify-center bg-[#f7f6f3] px-6">
          <div className="w-full max-w-md rounded-[1.5rem] border border-ink-900/[0.06] bg-white/80 p-7 text-center shadow-sm backdrop-blur">
            <p className="text-[10px] uppercase tracking-[0.2em] text-ink-400">Lingjing error</p>
            <h1 className="mt-3 text-[22px] font-light tracking-tight text-ink-900">这一页暂时没能写下去</h1>
            <p className="mt-2 text-[12px] leading-relaxed text-ink-500">
              根布局渲染失败，通常是服务刚更新或数据暂时读不到。你的草稿与记忆库都已保存在本地，不会因为这次异常丢失。
            </p>
            {error?.digest && <p className="mt-2 text-[9.5px] text-ink-300">错误编号：{error.digest}</p>}
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              <button onClick={reset} className="btn-primary">
                重新加载页面
              </button>
              <a href="/app" className="btn-secondary">
                回到工作台
              </a>
            </div>
          </div>
        </main>
      </body>
    </html>
  );
}
