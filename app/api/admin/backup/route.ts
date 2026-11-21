import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { getCurrentUser } from '@/lib/auth';
import { getDb } from '@/lib/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** 管理员下载一份数据库快照（只读导出，不修改线上库；副本不含模型 Key） */
export async function GET() {
  const user = await getCurrentUser();
  if (!user || user.role !== 'admin') {
    return Response.json({ error: '仅管理员可下载数据库备份' }, { status: 403 });
  }

  const dir = mkdtempSync(join(tmpdir(), 'lingjing-backup-'));
  const dest = join(dir, 'lingjing.db');
  try {
    // VACUUM INTO 生成一致性快照，不阻塞普通读取
    getDb().prepare(`VACUUM INTO ?`).run(dest);
    // 副本会经浏览器下载，清空模型 Key（线上库不动）；恢复后在后台重新配置即可
    const snapshot = new Database(dest);
    try {
      snapshot.prepare(`UPDATE models SET api_key = '' WHERE api_key <> ''`).run();
    } finally {
      snapshot.close();
    }
    const body = readFileSync(dest);
    const stamp = new Date()
      .toISOString()
      .replace(/-|:|T/g, '')
      .slice(0, 14);
    return new Response(body, {
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': `attachment; filename="lingjing-backup-${stamp}.db"`,
        'Content-Length': String(body.byteLength),
        'Cache-Control': 'no-store',
      },
    });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : '备份失败' }, { status: 500 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
