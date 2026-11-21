import { getCurrentUser, workRoleFor } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { mapState, readerView } from '@/lib/map';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/maps/:id
 *
 * 方案 6.44.9 的读取接口：一次返回地图与所有图层。
 * `?view=reader` 按读者视图过滤秘密地点/隐藏路线/未公开势力；
 * `?chapter=30` 时附带该章生效的控制关系，供外部工具做时间点回放。
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: '请先登录' }, { status: 401 });

  const { id } = await ctx.params;
  const mapId = Number(id);
  if (!Number.isFinite(mapId)) return Response.json({ error: '地图 ID 无效' }, { status: 400 });

  const url = new URL(req.url);
  const chapterParam = url.searchParams.get('chapter');
  const wantReader = url.searchParams.get('view') === 'reader';

  // 先确认这张地图存在并拿到 work_id，再按作品权限校验
  const row = getDb().prepare(`SELECT work_id FROM map_projects WHERE id = ?`).get(mapId) as { work_id: number } | undefined;
  if (!row) return Response.json({ error: '地图不存在' }, { status: 404 });
  const role = workRoleFor(row.work_id, user);
  if (!role) return Response.json({ error: '无权访问该作品' }, { status: 403 });

  let state = mapState(row.work_id, mapId);
  // 只读成员与读者视图一律过滤秘密内容，避免越权看到未公开设定
  if (wantReader || role === 'viewer') state = readerView(state);

  const chapter = chapterParam ? Number(chapterParam) : null;
  const controlsAtChapter =
    chapter === null
      ? undefined
      : state.controls.filter((c) => c.from_chapter_idx <= chapter && (c.to_chapter_idx === null || c.to_chapter_idx >= chapter));

  return Response.json({
    format: 'lingjing-map',
    version: 1,
    view: wantReader || role === 'viewer' ? 'reader' : 'author',
    map: state.map,
    locations: state.locations,
    regions: state.regions,
    routes: state.routes,
    factions: state.factions,
    controls: state.controls,
    relations: state.relations,
    events: state.events,
    ...(controlsAtChapter ? { chapter, controlsAtChapter } : {}),
  });
}
