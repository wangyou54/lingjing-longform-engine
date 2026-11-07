import { NextResponse } from 'next/server';
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

function distDir() {
  return path.join(process.cwd(), process.env.NODE_ENV === 'development' ? '.next-dev' : '.next');
}

function readBuildState(): { buildId: string | null; mtimeMs: number | null } {
  try {
    const file = path.join(distDir(), 'BUILD_ID');
    return { buildId: readFileSync(file, 'utf8').trim(), mtimeMs: statSync(file).mtimeMs };
  } catch {
    return { buildId: null, mtimeMs: null };
  }
}

/**
 * 只读诊断入口：确认运行中的服务进程是否仍在用最新构建。
 *
 * `next start` 会在启动时把路由与 chunk 清单读进内存；之后如果重新 `next build`
 * 覆盖了 .next，旧进程仍按旧清单返回页面，引用的 chunk 文件已经不存在，
 * 浏览器就会抛 ChunkLoadError，落到整页错误边界。
 * BUILD_ID 的修改时间晚于进程启动时间即可判定为「构建已更新但服务没重启」。
 * 这里只读文件、不写库、不触发任何业务逻辑。
 */
export async function GET() {
  const state = readBuildState();
  const startedAtMs = Date.now() - process.uptime() * 1000;
  // 留 2 秒容差，避免构建与启动几乎同时完成时误报
  const staleBuild = state.mtimeMs != null && state.mtimeMs > startedAtMs + 2000;
  return NextResponse.json(
    {
      ok: true,
      buildId: state.buildId,
      staleBuild,
      startedAt: new Date(startedAtMs).toISOString(),
      uptimeSeconds: Math.round(process.uptime()),
      nodeEnv: process.env.NODE_ENV || '',
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
