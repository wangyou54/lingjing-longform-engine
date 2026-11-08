import { getCurrentUser } from '@/lib/auth';
import { getDb } from '@/lib/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * 用户自助导出：只导出当前账号自己拥有的作品与核心数据，返回 JSON。
 * 不提供「上传恢复」：恢复会覆盖线上数据，必须走运维停机校验，避免误操作毁库。
 */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: '请先登录' }, { status: 401 });

  const db = getDb();
  const works = db.prepare(`SELECT * FROM works WHERE user_id = ? ORDER BY id`).all(user.id) as Record<string, unknown>[];
  const workIds = works.map((w) => Number(w.id));
  const pickAll = (sql: string) => (workIds.length ? db.prepare(sql).all(...workIds) : []);
  const placeholders = workIds.map(() => '?').join(',');
  const scoped = (table: string) => (workIds.length ? pickAll(`SELECT * FROM ${table} WHERE work_id IN (${placeholders})`) : []);

  const payload = {
    format: 'lingjing-account-export',
    version: 1,
    exportedAt: new Date().toISOString(),
    account: { id: user.id, email: user.email, name: user.name },
    works,
    volumes: scoped('volumes'),
    chapters: scoped('chapters'),
    characters: scoped('characters'),
    world_rules: scoped('world_rules'),
    timeline: scoped('timeline'),
    foreshadowings: scoped('foreshadowings'),
    summaries: scoped('summaries'),
    chapter_assignments: scoped('chapter_assignments'),
    comments: scoped('comments'),
  };

  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  return new Response(JSON.stringify(payload), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="lingjing-user-${user.id}-${stamp}.json"`,
      'Cache-Control': 'no-store',
    },
  });
}
