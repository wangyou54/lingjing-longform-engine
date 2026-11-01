import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dbPath = path.join(root, 'data', 'lingjing.db');
const outDir = path.join(root, 'data', 'backups');

if (!fs.existsSync(dbPath)) {
  console.error(`找不到数据库：${dbPath}`);
  process.exit(1);
}

fs.mkdirSync(outDir, { recursive: true });
const now = new Date();
const pad = (n) => String(n).padStart(2, '0');
const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
const dest = path.join(outDir, `lingjing-${stamp}.db`);

const db = new Database(dbPath);
try {
  // 备份前先把 WAL 收并回主库，避免备份期间 WAL 继续膨胀
  db.pragma('wal_checkpoint(TRUNCATE)');
  await db.backup(dest);
  const size = fs.statSync(dest).size;
  console.log(`备份完成：${path.relative(root, dest)}（${(size / 1024).toFixed(1)} KB）`);
} catch (error) {
  console.error('备份失败：', error instanceof Error ? error.message : error);
  process.exit(1);
} finally {
  db.close();
}
