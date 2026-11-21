#!/usr/bin/env node
/**
 * 一键启动：决定用「生产构建」还是「开发模式」。
 *
 * 背景：`next start` 只读 .next 里的构建产物。如果 .next 是旧构建，
 * 用户会看到几个月前的界面（本次「有问题」就是这个坑）。因此这里比较
 * .next/BUILD_ID 的修改时间与源码最新修改时间：
 *   - 有构建且比源码新  → 输出 start
 *   - 没有构建或已过期  → 输出 dev（开发模式按需编译，永远是最新代码）
 *
 * stdout 只输出 start/dev（供 .bat 解析），诊断信息走 stderr。
 */
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const buildId = path.join(root, '.next', 'BUILD_ID');
const log = (m) => process.stderr.write(`[launcher] ${m}\n`);

if (!fs.existsSync(buildId)) {
  log('未找到生产构建（.next/BUILD_ID）');
  console.log('dev');
  process.exit(0);
}

const buildTime = fs.statSync(buildId).mtimeMs;
const SOURCES = [
  'app',
  'components',
  'lib',
  'public',
  'middleware.ts',
  'instrumentation.ts',
  'next.config.mjs',
  'package.json',
  'tailwind.config.ts',
  'postcss.config.mjs',
  'tsconfig.json',
];
const SKIP = new Set([
  'node_modules',
  '.next',
  '.next-dev',
  '.git',
  '.tmp',
  'data',
  'coverage',
  '.vercel',
  'tests',
]);

let newest = 0;
let newestFile = '';
function walk(dir) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (!SKIP.has(e.name)) walk(p);
    } else {
      try {
        const st = fs.statSync(p);
        if (st.mtimeMs > newest) {
          newest = st.mtimeMs;
          newestFile = path.relative(root, p);
        }
      } catch {
        /* 忽略读失败的文件 */
      }
    }
  }
}

for (const s of SOURCES) {
  const p = path.join(root, s);
  if (!fs.existsSync(p)) continue;
  const st = fs.statSync(p);
  if (st.isDirectory()) walk(p);
  else if (st.mtimeMs > newest) {
    newest = st.mtimeMs;
    newestFile = s;
  }
}

const stale = newest > buildTime + 2000;
log(
  `生产构建：${new Date(buildTime).toLocaleString('zh-CN')}　最新源码：${newestFile}（${new Date(
    newest
  ).toLocaleString('zh-CN')}）`
);
log(stale ? '构建已过期 → 使用开发模式' : '构建是最新的 → 使用生产模式');
console.log(stale ? 'dev' : 'start');
