#!/usr/bin/env node
/**
 * 构建 / 重启一致性守卫。
 *
 * 背景：`next start` 启动时会把路由与 chunk 清单读进内存。之后如果重新 `next build`
 * 覆盖 .next，旧进程仍按旧清单渲染页面，引用的 chunk 文件已经不存在，
 * 浏览器抛 ChunkLoadError，用户看到整页错误边界（且刷新无效，只能重启）。
 *
 * 用法：
 *   node scripts/restart.mjs --check   只检查端口上是否有旧进程，打印提醒后退出（npm run build 后自动执行）
 *   node scripts/restart.mjs           停止旧进程并启动新的 next start
 *   node scripts/restart.mjs 3100      指定端口
 */
import { execFileSync, spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const checkOnly = args.includes('--check');
const stopOnly = args.includes('--stop');
const portArg = args.find((a) => /^\d+$/.test(a));
const port = Number(process.env.PORT || portArg || 3000);

function listeners() {
  try {
    if (process.platform === 'win32') {
      const out = execFileSync(
        'powershell',
        [
          '-NoProfile',
          '-Command',
          `Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess`,
        ],
        { encoding: 'utf8' }
      );
      return [...new Set(out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean).map(Number))].filter((n) => n > 0);
    }
    const out = execFileSync('sh', ['-c', `lsof -ti tcp:${port} -sTCP:LISTEN || true`], { encoding: 'utf8' });
    return [...new Set(out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean).map(Number))].filter((n) => n > 0);
  } catch {
    return [];
  }
}

function commandLine(pid) {
  try {
    if (process.platform === 'win32') {
      const out = execFileSync(
        'powershell',
        ['-NoProfile', '-Command', `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`],
        { encoding: 'utf8' }
      );
      return out.trim();
    }
    return execFileSync('ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
}

// --stop 允许清理本仓库的 next start / next dev / next-server；--check 与常规重启仅识别 next start
const nextMatcher = stopOnly
  ? /next[\\/].*(start|dev)|next-server|\bnext\b.*(start|dev)/i
  : /next[\\/].*start|\bnext\b.*start/i;
const pids = listeners().filter((pid) => {
  const cmd = commandLine(pid);
  if (!nextMatcher.test(cmd)) return false;
  if (stopOnly && cmd.toLowerCase().includes(root.toLowerCase())) return true;
  return !stopOnly || /next-server/i.test(cmd);
});

if (!pids.length) {
  if (!checkOnly) console.log(`[restart] 端口 ${port} 没有正在运行的 next start 进程。`);
  process.exit(0);
}

if (checkOnly) {
  console.log('');
  console.log(`[restart] ⚠ 端口 ${port} 仍有旧的服务进程在运行（PID ${pids.join('、')}）。`);
  console.log('[restart] 构建产物已更新，但旧进程引用的 chunk 已被删除，用户会看到「这一页暂时没能渲染出来」。');
  console.log('[restart] 请执行：npm run restart');
  console.log('');
  process.exit(0);
}

for (const pid of pids) {
  console.log(`[restart] 停止旧进程 ${pid} …`);
  try {
    if (process.platform === 'win32') {
      execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
    } else {
      process.kill(pid, 'SIGTERM');
    }
  } catch (e) {
    console.error(`[restart] 停止 ${pid} 失败：`, e?.message || e);
  }
}

const deadline = Date.now() + 15_000;
while (Date.now() < deadline && listeners().length) {
  await new Promise((r) => setTimeout(r, 300));
}
if (listeners().length) {
  console.error(`[restart] 端口 ${port} 仍被占用，取消启动。请手动检查残留进程。`);
  process.exit(1);
}

if (stopOnly) {
  console.log(`[restart] 端口 ${port} 旧服务已停止。`);
  process.exit(0);
}

console.log(`[restart] 启动新进程：next start -p ${port}`);
const child = spawn(
  process.execPath,
  [path.join(root, 'node_modules', 'next', 'dist', 'bin', 'next'), 'start', '-p', String(port)],
  { cwd: root, stdio: 'inherit', windowsHide: true }
);
child.on('exit', (code) => process.exit(code ?? 0));
