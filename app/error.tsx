'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { LogoMark } from '@/components/Logo';

const CHUNK_ERROR = /ChunkLoadError|Loading chunk|dynamically imported module|Unexpected token '<'/i;
const RELOAD_MARK = 'lj-chunk-reload-at';

type Health = {
  buildId?: string | null;
  staleBuild?: boolean;
  startedAt?: string;
};

/**
 * 站点级错误边界。
 *
 * 关键点：错误边界只负责「可读原因 + 可诊断信息 + 局部兜底」，不做静默吞异常。
 * - 客户端 console 打一条，服务端 /api/diagnostics/error 再统一记一条（带路由与 digest）；
 * - 通过 /api/health 判断是不是「构建更新了但服务没重启」，这类错误刷新无效，必须重启服务；
 * - 只有在服务已是新构建（说明只是浏览器拿了旧 HTML）时才做一次性整页重载。
 */
export default function PageError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const [route, setRoute] = useState('');
  const [at] = useState(() => new Date().toISOString());
  const [health, setHealth] = useState<Health | null>(null);

  useEffect(() => {
    const path = location.pathname + location.search;
    setRoute(path);

    const summary = {
      route: path,
      digest: error?.digest || '',
      name: error?.name || '',
      message: error?.message || '',
      at,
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
      // 上报失败不能影响错误页本身
    }

    let active = true;
    fetch('/api/health', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((h: Health | null) => {
        if (!active || !h) return;
        setHealth(h);
        // 构建漂移（新产物 + 旧进程）时，整页重载拿到的还是旧进程渲染的旧 HTML，
        // 刷新不可能恢复，交给用户/管理员按提示重启服务。
        if (h.staleBuild) return;
        const text = `${error?.name || ''} ${error?.message || ''}`;
        if (!CHUNK_ERROR.test(text)) return;
        // 旧 HTML 引用了已不存在的 chunk：服务端已是最新构建，整页重载一次即可换到新 chunk。
        // 60 秒内只允许一次，避免持续报错时陷入死循环。
        const last = Number(sessionStorage.getItem(RELOAD_MARK) || 0);
        if (Date.now() - last < 60_000) return;
        sessionStorage.setItem(RELOAD_MARK, String(Date.now()));
        location.reload();
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [error, at]);

  const text = `${error?.name || ''} ${error?.message || ''}`;
  const isChunk = CHUNK_ERROR.test(text);
  const stale = health?.staleBuild === true;
  const title = stale ? '服务端还在用旧构建' : isChunk ? '页面资源版本对不上' : '这一页在渲染时出错了';
  const reason = stale
    ? '服务器已经重新构建，但运行中的进程没有重启，旧进程引用的页面文件已不存在。刷新无法恢复，需要管理员执行 npm run restart 重启服务。'
    : isChunk
      ? '浏览器拿到的页面资源属于上一个版本，通常是刚更新过代码。若刷新后仍报错，请让管理员重启服务。'
      : '服务端在处理这个路径时出错。已经写好的内容都在本地数据库里，不会因此丢失。';

  return (
    <div className="relative flex min-h-screen items-center justify-center px-6">
      <div className="ambient" aria-hidden />
      <div className="relative w-full max-w-md text-center">
        <div className="mb-7 flex justify-center">
          <LogoMark className="h-11 w-11" />
        </div>
        <p className="text-[10px] font-medium uppercase tracking-[0.22em] text-ink-400">Something went wrong</p>
        <h1 className="mt-3 text-[27px] font-light tracking-[-0.03em] text-ink-900">{title}</h1>
        <p className="mt-3 text-[12px] leading-relaxed text-ink-500">{reason}</p>
        {stale && (
          <p className="mt-2 text-[11px] leading-relaxed text-ink-400">
            仅供参考：当前进程启动于 {health?.startedAt ? new Date(health.startedAt).toLocaleString('zh-CN') : '未知'}
            ，磁盘上的构建号 {health?.buildId || '未知'}。
          </p>
        )}
        {!stale && !isChunk && error?.digest && (
          <p className="mt-2 text-[9.5px] text-ink-300">错误编号 {error.digest}</p>
        )}
        <p className="mt-3 break-all text-[9.5px] text-ink-300">
          路由 {route || '（未知）'} · 时间 {new Date(at).toLocaleString('zh-CN')}
          {health?.staleBuild === false && health.buildId ? ` · 构建 ${health.buildId}` : ''}
        </p>
        <div className="mt-7 flex justify-center gap-2">
          <button onClick={reset} className="btn-primary">重试</button>
          <button onClick={() => window.location.reload()} className="btn-secondary">重新加载</button>
          <Link href="/app" className="btn-secondary">回到工作台</Link>
        </div>
      </div>
    </div>
  );
}
