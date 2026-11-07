import Database from 'better-sqlite3';
import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import { randomBytes } from 'crypto';
import { getCurrentUser } from '@/lib/auth';
import { getDb } from '@/lib/db';

/**
 * 管理员只读导出：SQLite 在线备份快照（.db 文件，含 WAL 已合并数据）。
 * 下载副本会清空 models.api_key，避免「拿到备份 = 拿到全部密钥」；
 * 恢复后需在运营后台重新配置模型 Key。
 */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return Response.json({ ok: false, error: '请先登录' }, { status: 401 });
  if (user.role !== 'admin') return Response.json({ ok: false, error: '仅管理员可下载备份' }, { status: 403 });

  const target = path.join(os.tmpdir(), `lingjing-backup-${randomBytes(6).toString('hex')}.db`);
  try {
    await getDb().backup(target);
    // 只脱敏临时副本，不影响线上库
    const copy = new Database(target);
    try {
      copy.prepare(`UPDATE models SET api_key = NULL`).run();
      copy.pragma('wal_checkpoint(TRUNCATE)');
    } finally {
      copy.close();
    }
    const data = await fs.readFile(target);
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
    return new Response(new Uint8Array(data), {
      headers: {
        'Content-Type': 'application/vnd.sqlite3',
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(`lingjing-db-${stamp}.db`)}`,
        'Content-Length': String(data.length),
        'Cache-Control': 'no-store',
        'X-Backup-Keys': 'stripped',
      },
    });
  } catch (e) {
    return Response.json({ ok: false, error: e instanceof Error ? e.message : '备份失败' }, { status: 500 });
  } finally {
    await fs.unlink(target).catch(() => {});
  }
}
