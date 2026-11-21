import { getCurrentUser, workRoleFor } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { FACTION_STATUS_LABEL, timelineTicks } from '@/lib/map';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/maps/:id/timeline
 *
 * 方案 6.44.9 / 6.44.7：势力控制时间线。
 * 返回每个势力在「卷起点」与「每次控制变化」处的状态，前端时间滑块直接消费。
 * 隐藏势力与秘密控制（目标为隐藏地点/区域）对只读成员不可见。
 */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: '请先登录' }, { status: 401 });

  const { id } = await ctx.params;
  const mapId = Number(id);
  if (!Number.isFinite(mapId)) return Response.json({ error: '地图 ID 无效' }, { status: 400 });

  const db = getDb();
  const map = db.prepare(`SELECT id, work_id, title, level FROM map_projects WHERE id = ?`).get(mapId) as
    | { id: number; work_id: number; title: string; level: string }
    | undefined;
  if (!map) return Response.json({ error: '地图不存在' }, { status: 404 });
  const role = workRoleFor(map.work_id, user);
  if (!role) return Response.json({ error: '无权访问该作品' }, { status: 403 });

  const readerMode = role === 'viewer';
  const factions = db
    .prepare(`SELECT * FROM factions WHERE work_id = ? ${readerMode ? 'AND hidden = 0' : ''} ORDER BY id`)
    .all(map.work_id) as { id: number; name: string; color: string; status: string; strength: number }[];
  const controls = db
    .prepare(`SELECT * FROM faction_controls WHERE work_id = ? ORDER BY from_chapter_idx ASC, id ASC`)
    .all(map.work_id) as {
    id: number;
    faction_id: number;
    target_type: string;
    target_id: number;
    control: string;
    strength: number;
    from_chapter_idx: number;
    to_chapter_idx: number | null;
    evidence: string;
  }[];
  const events = db
    .prepare(`SELECT id, chapter_idx, title, kind ${readerMode ? '' : ', hidden'} FROM map_events WHERE work_id = ? ORDER BY COALESCE(chapter_idx, 99999)`)
    .all(map.work_id) as { id: number; chapter_idx: number | null; title: string; kind: string; hidden?: number }[];

  const visibleEvents = readerMode ? events : events.filter((e) => !(e as { hidden?: number }).hidden);
  const chapters = (db.prepare(`SELECT COUNT(*) AS n FROM chapters WHERE work_id = ?`).get(map.work_id) as { n: number }).n;

  return Response.json({
    format: 'lingjing-map-timeline',
    version: 1,
    map,
    chapterCount: chapters,
    ticks: timelineTicks(map.work_id),
    factions: factions.map((f) => ({
      ...f,
      statusLabel: FACTION_STATUS_LABEL[f.status as keyof typeof FACTION_STATUS_LABEL] || f.status,
      changes: controls
        .filter((c) => c.faction_id === f.id)
        .map((c) => ({
          id: c.id,
          targetType: c.target_type,
          targetId: c.target_id,
          control: c.control,
          strength: c.strength,
          fromChapterIdx: c.from_chapter_idx,
          toChapterIdx: c.to_chapter_idx,
          hasEvidence: Boolean(c.evidence),
        })),
    })),
    events: visibleEvents,
  });
}
