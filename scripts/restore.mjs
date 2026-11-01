import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dbPath = path.join(root, 'data', 'lingjing.db');
const input = process.argv[2];

if (!input) {
  console.error('用法：npm run restore -- data/backups/lingjing-YYYYMMDD-HHmm.db');
  process.exit(1);
}

const src = path.resolve(root, input);
if (!fs.existsSync(src)) {
  console.error(`找不到备份文件：${src}`);
  process.exit(1);
}
if (path.resolve(src) === path.resolve(dbPath)) {
  console.error('备份文件不能与当前数据库相同');
  process.exit(1);
}

// 1. 校验备份文件是 SQLite，且包含核心表
try {
  const probe = new Database(src, { readonly: true, fileMustExist: true });
  const tables = probe.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all().map((r) => r.name);
  probe.close();
  const required = ['users', 'works', 'chapters', 'volumes', 'world_rules', 'characters'];
  const missing = required.filter((name) => !tables.includes(name));
  if (missing.length) {
    console.error(`备份缺少核心表：${missing.join('、')}`);
    process.exit(1);
  }
} catch (error) {
  console.error('备份文件不是有效的 SQLite 数据库：', error instanceof Error ? error.message : error);
  process.exit(1);
}

// 2. 恢复前自动生成当前库的安全快照
const outDir = path.join(root, 'data', 'backups');
fs.mkdirSync(outDir, { recursive: true });
const now = new Date();
const pad = (n) => String(n).padStart(2, '0');
const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
const safety = path.join(outDir, `pre-restore-${stamp}.db`);

if (fs.existsSync(dbPath)) {
  const current = new Database(dbPath);
  try {
    await current.backup(safety);
    console.log(`已保存恢复前快照：${path.relative(root, safety)}`);
  } finally {
    current.close();
  }
}

// 3. 替换数据库文件（务必先停止开发/生产服务）
for (const suffix of ['-wal', '-shm']) {
  const sidecar = `${dbPath}${suffix}`;
  if (fs.existsSync(sidecar)) fs.rmSync(sidecar, { force: true });
}
fs.copyFileSync(src, dbPath);
console.log(`已恢复：${path.relative(root, src)} → data/lingjing.db`);
console.log('请重启服务（npm run dev / npm run start）。若备份来自旧时间点，当前登录会话可能需要重新登录。');
