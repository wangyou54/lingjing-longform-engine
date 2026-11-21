import { getDb } from './db';
import {
  CONTROL_LABEL,
  MAP_LEVELS,
  MAP_SPAN,
  contestedTargets,
  type ControlType,
  type Faction,
  type FactionControl,
  type FactionRelation,
  type FactionRelationRow,
  type FactionStatus,
  type LocationKind,
  type MapCheck,
  type MapEvent,
  type MapEventKind,
  type MapLevel,
  type MapLocation,
  type MapProject,
  type MapRegion,
  type MapRoute,
  type MapState,
  type MapStatus,
} from './map-meta';

/**
 * 地图与势力的读写与校验（服务端）。
 * 类型、常量与纯工具放在 lib/map-meta.ts，客户端组件从那里取，避免把数据库带进浏览器包。
 */

// 常量与类型统一从 map-meta 再导出，调用方仍然只 import '@/lib/map'
export * from './map-meta';

// ── 读取 ────────────────────────────────────────────────────────────────

export function listMaps(workId: number): MapProject[] {
  return getDb()
    .prepare(`SELECT * FROM map_projects WHERE work_id = ? ORDER BY id ASC`)
    .all(workId) as MapProject[];
}

/** 首次进入地图时给一张空白世界地图，避免用户面对空面板不知道从哪开始 */
export function ensureDefaultMap(workId: number): MapProject {
  const db = getDb();
  const existing = db
    .prepare(`SELECT * FROM map_projects WHERE work_id = ? ORDER BY (level = 'world') DESC, id ASC LIMIT 1`)
    .get(workId) as MapProject | undefined;
  if (existing) return existing;
  const work = db.prepare(`SELECT title FROM works WHERE id = ?`).get(workId) as { title: string } | undefined;
  const info = db
    .prepare(`INSERT INTO map_projects (work_id, level, title, status) VALUES (?, 'world', ?, 'draft')`)
    .run(workId, `${work?.title || '作品'}·世界地图`);
  return db.prepare(`SELECT * FROM map_projects WHERE id = ?`).get(Number(info.lastInsertRowid)) as MapProject;
}

export function mapState(workId: number, mapId?: number | null): MapState {
  const db = getDb();
  const maps = listMaps(workId);
  const active = maps.find((m) => m.id === mapId) || maps[0] || null;
  const chapterCount = (db.prepare(`SELECT COUNT(*) AS n FROM chapters WHERE work_id = ?`).get(workId) as { n: number }).n;

  const map = active ? active : null;
  const locations = map
    ? (db.prepare(`SELECT * FROM map_locations WHERE work_id = ? AND map_id = ? ORDER BY id ASC`).all(workId, map.id) as MapLocation[])
    : [];
  const regions = map
    ? (db.prepare(`SELECT * FROM map_regions WHERE work_id = ? AND map_id = ? ORDER BY id ASC`).all(workId, map.id) as MapRegion[])
    : [];
  const routes = map
    ? (db.prepare(`SELECT * FROM map_routes WHERE work_id = ? AND map_id = ? ORDER BY id ASC`).all(workId, map.id) as MapRoute[])
    : [];
  // 势力是作品级的：跨地图共用一套，控制权再指向区域/地点
  const factions = db.prepare(`SELECT * FROM factions WHERE work_id = ? ORDER BY id ASC`).all(workId) as Faction[];
  const controls = db
    .prepare(`SELECT * FROM faction_controls WHERE work_id = ? ORDER BY from_chapter_idx ASC, id ASC`)
    .all(workId) as FactionControl[];
  const relations = db
    .prepare(`SELECT * FROM faction_relations WHERE work_id = ? ORDER BY id ASC`)
    .all(workId) as FactionRelationRow[];
  const events = db
    .prepare(`SELECT * FROM map_events WHERE work_id = ? ORDER BY COALESCE(chapter_idx, 99999) ASC, id ASC`)
    .all(workId) as MapEvent[];

  const state: MapState = { maps, map, locations, regions, routes, factions, controls, relations, events, chapterCount, checks: [] };
  state.checks = runMapChecks(state);
  return state;
}

// ── 写入 ────────────────────────────────────────────────────────────────

function touch(mapId: number) {
  getDb().prepare(`UPDATE map_projects SET updated_at = datetime('now','localtime') WHERE id = ?`).run(mapId);
}

export function createMap(
  workId: number,
  input: { level?: MapLevel; title?: string; parentId?: number | null; status?: MapStatus }
): { ok: boolean; id?: number; error?: string } {
  const level = input.level && MAP_LEVELS.some((l) => l.key === input.level) ? input.level : 'region';
  if (!String(input.title || '').trim()) return { ok: false, error: '地图要有名称' };
  const label = MAP_LEVELS.find((l) => l.key === level)!.label;
  const info = getDb()
    .prepare(`INSERT INTO map_projects (work_id, parent_id, level, title, status) VALUES (?, ?, ?, ?, ?)`)
    .run(workId, input.parentId ?? null, level, String(input.title).trim().slice(0, 60) || label, input.status || 'draft');
  return { ok: true, id: Number(info.lastInsertRowid) };
}

export function updateMap(
  workId: number,
  id: number,
  patch: { title?: string; status?: MapStatus; note?: string; locked?: boolean; parentId?: number | null; base_image?: string }
): { ok: boolean; error?: string } {
  const db = getDb();
  const row = db.prepare(`SELECT * FROM map_projects WHERE id = ? AND work_id = ?`).get(id, workId) as MapProject | undefined;
  if (!row) return { ok: false, error: '地图不存在' };
  if (patch.parentId === id) return { ok: false, error: '地图不能挂在自己下面' };
  db.prepare(
    `UPDATE map_projects SET title = COALESCE(?, title), status = COALESCE(?, status), note = COALESCE(?, note),
            locked = COALESCE(?, locked), parent_id = COALESCE(?, parent_id), base_image = COALESCE(?, base_image),
            updated_at = datetime('now','localtime')
     WHERE id = ?`
  ).run(
    patch.title !== undefined ? String(patch.title).slice(0, 60) : null,
    patch.status ?? null,
    patch.note ?? null,
    patch.locked === undefined ? null : patch.locked ? 1 : 0,
    patch.parentId === undefined ? null : patch.parentId,
    patch.base_image ?? null,
    id
  );
  return { ok: true };
}

export function deleteMap(workId: number, id: number): { ok: boolean; error?: string } {
  const db = getDb();
  const row = db.prepare(`SELECT * FROM map_projects WHERE id = ? AND work_id = ?`).get(id, workId) as MapProject | undefined;
  if (!row) return { ok: false, error: '地图不存在' };
  const children = db.prepare(`SELECT COUNT(*) AS n FROM map_projects WHERE parent_id = ?`).get(id) as { n: number };
  if (children.n > 0) return { ok: false, error: '这张地图下还有子地图，先删子地图' };
  db.prepare(`DELETE FROM map_locations WHERE map_id = ? AND work_id = ?`).run(id, workId);
  db.prepare(`DELETE FROM map_regions WHERE map_id = ? AND work_id = ?`).run(id, workId);
  db.prepare(`DELETE FROM map_routes WHERE map_id = ? AND work_id = ?`).run(id, workId);
  db.prepare(`DELETE FROM map_projects WHERE id = ?`).run(id);
  return { ok: true };
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export function saveLocation(
  workId: number,
  input: {
    id?: number;
    mapId: number;
    name?: string;
    kind?: LocationKind;
    x?: number;
    y?: number;
    regionId?: number | null;
    chapterId?: number | null;
    description?: string;
    status?: string;
    hidden?: boolean;
  }
): { ok: boolean; id?: number; error?: string } {
  const db = getDb();
  const map = db.prepare(`SELECT * FROM map_projects WHERE id = ? AND work_id = ?`).get(input.mapId, workId) as MapProject | undefined;
  if (!map) return { ok: false, error: '地图不存在' };
  if (map.locked) return { ok: false, error: '地图已锁定，请先解锁再改地点' };
  const x = input.x === undefined ? 500 : clamp(Number(input.x) || 0, 0, MAP_SPAN);
  const y = input.y === undefined ? 500 : clamp(Number(input.y) || 0, 0, MAP_SPAN);

  if (input.id) {
    const row = db.prepare(`SELECT * FROM map_locations WHERE id = ? AND work_id = ?`).get(input.id, workId) as MapLocation | undefined;
    if (!row) return { ok: false, error: '地点不存在' };
    if (row.locked) return { ok: false, error: '地点已锁定' };
    db.prepare(
      `UPDATE map_locations SET name = COALESCE(?, name), kind = COALESCE(?, kind), x = ?, y = ?,
              region_id = COALESCE(?, region_id), chapter_id = COALESCE(?, chapter_id),
              description = COALESCE(?, description), status = COALESCE(?, status), hidden = COALESCE(?, hidden)
       WHERE id = ?`
    ).run(
      input.name !== undefined ? String(input.name).trim().slice(0, 60) : null,
      input.kind ?? null,
      x,
      y,
      input.regionId === undefined ? null : input.regionId,
      input.chapterId === undefined ? null : input.chapterId,
      input.description ?? null,
      input.status ?? null,
      input.hidden === undefined ? null : input.hidden ? 1 : 0,
      input.id
    );
    touch(input.mapId);
    return { ok: true, id: input.id };
  }

  const name = String(input.name || '').trim();
  if (!name) return { ok: false, error: '地点要有名称' };
  const info = db
    .prepare(
      `INSERT INTO map_locations (work_id, map_id, name, kind, x, y, region_id, chapter_id, description, status, hidden)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      workId,
      input.mapId,
      name.slice(0, 60),
      input.kind || 'city',
      x,
      y,
      input.regionId ?? null,
      input.chapterId ?? null,
      String(input.description || '').slice(0, 2000),
      input.status || 'normal',
      input.hidden ? 1 : 0
    );
  touch(input.mapId);
  return { ok: true, id: Number(info.lastInsertRowid) };
}

export function deleteLocation(workId: number, id: number): { ok: boolean; error?: string } {
  const db = getDb();
  const row = db.prepare(`SELECT * FROM map_locations WHERE id = ? AND work_id = ?`).get(id, workId) as MapLocation | undefined;
  if (!row) return { ok: false, error: '地点不存在' };
  if (row.locked) return { ok: false, error: '地点已锁定' };
  db.prepare(`DELETE FROM map_locations WHERE id = ?`).run(id);
  // 挂在它上面的路线与控制权一起清掉，避免出现悬空引用
  db.prepare(`DELETE FROM map_routes WHERE work_id = ? AND (from_id = ? OR to_id = ?)`).run(workId, id, id);
  db.prepare(`DELETE FROM faction_controls WHERE work_id = ? AND target_type = 'location' AND target_id = ?`).run(workId, id);
  return { ok: true };
}

export function saveRegion(
  workId: number,
  input: {
    id?: number;
    mapId: number;
    name: string;
    terrain?: string;
    climate?: string;
    resources?: string;
    safety?: number;
    boundary?: [number, number][];
    hidden?: boolean;
  }
): { ok: boolean; id?: number; error?: string } {
  const db = getDb();
  const map = db.prepare(`SELECT * FROM map_projects WHERE id = ? AND work_id = ?`).get(input.mapId, workId) as MapProject | undefined;
  if (!map) return { ok: false, error: '地图不存在' };
  if (map.locked) return { ok: false, error: '地图已锁定，请先解锁再改区域' };
  const name = String(input.name || '').trim();
  if (!name) return { ok: false, error: '区域要有名称' };
  const boundary = JSON.stringify(input.boundary ?? []);

  if (input.id) {
    const row = db.prepare(`SELECT * FROM map_regions WHERE id = ? AND work_id = ?`).get(input.id, workId) as MapRegion | undefined;
    if (!row) return { ok: false, error: '区域不存在' };
    if (row.locked) return { ok: false, error: '区域已锁定' };
    db.prepare(
      `UPDATE map_regions SET name = ?, terrain = COALESCE(?, terrain), climate = COALESCE(?, climate),
              resources = COALESCE(?, resources), safety = COALESCE(?, safety), boundary = ?,
              hidden = COALESCE(?, hidden)
       WHERE id = ?`
    ).run(
      name.slice(0, 60),
      input.terrain ?? null,
      input.climate ?? null,
      input.resources ?? null,
      input.safety ?? null,
      boundary,
      input.hidden === undefined ? null : input.hidden ? 1 : 0,
      input.id
    );
    touch(input.mapId);
    return { ok: true, id: input.id };
  }

  const info = db
    .prepare(
      `INSERT INTO map_regions (work_id, map_id, name, terrain, climate, resources, safety, boundary, hidden)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      workId,
      input.mapId,
      name.slice(0, 60),
      String(input.terrain || '').slice(0, 200),
      String(input.climate || '').slice(0, 200),
      String(input.resources || '').slice(0, 200),
      clamp(Number(input.safety ?? 3) || 3, 1, 5),
      boundary,
      input.hidden ? 1 : 0
    );
  touch(input.mapId);
  return { ok: true, id: Number(info.lastInsertRowid) };
}

export function deleteRegion(workId: number, id: number): { ok: boolean; error?: string } {
  const db = getDb();
  const row = db.prepare(`SELECT * FROM map_regions WHERE id = ? AND work_id = ?`).get(id, workId) as MapRegion | undefined;
  if (!row) return { ok: false, error: '区域不存在' };
  if (row.locked) return { ok: false, error: '区域已锁定' };
  db.prepare(`UPDATE map_locations SET region_id = NULL WHERE work_id = ? AND region_id = ?`).run(workId, id);
  db.prepare(`DELETE FROM faction_controls WHERE work_id = ? AND target_type = 'region' AND target_id = ?`).run(workId, id);
  db.prepare(`DELETE FROM map_regions WHERE id = ?`).run(id);
  return { ok: true };
}

export function saveRoute(
  workId: number,
  input: {
    id?: number;
    mapId: number;
    fromId: number;
    toId: number;
    distanceKm?: number;
    days?: number;
    transport?: string;
    danger?: number;
    open?: boolean;
    hidden?: boolean;
    note?: string;
  }
): { ok: boolean; id?: number; error?: string } {
  const db = getDb();
  if (input.fromId === input.toId) return { ok: false, error: '起点和终点不能是同一个地点' };
  const map = db.prepare(`SELECT * FROM map_projects WHERE id = ? AND work_id = ?`).get(input.mapId, workId) as MapProject | undefined;
  if (!map) return { ok: false, error: '地图不存在' };
  if (map.locked) return { ok: false, error: '地图已锁定，请先解锁再改路线' };
  const okBoth =
    db.prepare(`SELECT COUNT(*) AS n FROM map_locations WHERE work_id = ? AND id IN (?, ?)`).get(workId, input.fromId, input.toId) as { n: number };
  if (okBoth.n !== 2) return { ok: false, error: '路线的两端必须都是本作品地图上的地点' };

  if (input.id) {
    const row = db.prepare(`SELECT * FROM map_routes WHERE id = ? AND work_id = ?`).get(input.id, workId) as MapRoute | undefined;
    if (!row) return { ok: false, error: '路线不存在' };
    db.prepare(
      `UPDATE map_routes SET from_id = ?, to_id = ?, distance_km = COALESCE(?, distance_km), days = COALESCE(?, days),
              transport = COALESCE(?, transport), danger = COALESCE(?, danger), open = COALESCE(?, open),
              hidden = COALESCE(?, hidden), note = COALESCE(?, note)
       WHERE id = ?`
    ).run(
      input.fromId,
      input.toId,
      input.distanceKm ?? null,
      input.days ?? null,
      input.transport ?? null,
      input.danger ?? null,
      input.open === undefined ? null : input.open ? 1 : 0,
      input.hidden === undefined ? null : input.hidden ? 1 : 0,
      input.note ?? null,
      input.id
    );
    touch(input.mapId);
    return { ok: true, id: input.id };
  }

  const info = db
    .prepare(
      `INSERT INTO map_routes (work_id, map_id, from_id, to_id, distance_km, days, transport, danger, open, hidden, note)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      workId,
      input.mapId,
      input.fromId,
      input.toId,
      Math.max(0, Math.round(Number(input.distanceKm || 0))),
      Math.max(0, Number(input.days || 0)),
      String(input.transport || '步行').slice(0, 20),
      clamp(Number(input.danger ?? 1) || 1, 1, 5),
      input.open === false ? 0 : 1,
      input.hidden ? 1 : 0,
      String(input.note || '').slice(0, 500)
    );
  touch(input.mapId);
  return { ok: true, id: Number(info.lastInsertRowid) };
}

export function deleteRoute(workId: number, id: number): { ok: boolean; error?: string } {
  const r = getDb().prepare(`DELETE FROM map_routes WHERE id = ? AND work_id = ?`).run(id, workId);
  return r.changes ? { ok: true } : { ok: false, error: '路线不存在' };
}

export function saveFaction(
  workId: number,
  input: {
    id?: number;
    name?: string;
    kind?: string;
    color?: string;
    publicGoal?: string;
    secretGoal?: string;
    resources?: string;
    status?: FactionStatus;
    strength?: number;
    influence?: Record<string, number>;
    firstChapterIdx?: number | null;
    hidden?: boolean;
  }
): { ok: boolean; id?: number; error?: string } {
  const db = getDb();
  if (input.id) {
    const row = db.prepare(`SELECT * FROM factions WHERE id = ? AND work_id = ?`).get(input.id, workId) as Faction | undefined;
    if (!row) return { ok: false, error: '势力不存在' };
    if (row.locked) return { ok: false, error: '势力已锁定' };
    db.prepare(
      `UPDATE factions SET name = COALESCE(?, name), kind = COALESCE(?, kind), color = COALESCE(?, color),
              public_goal = COALESCE(?, public_goal), secret_goal = COALESCE(?, secret_goal),
              resources = COALESCE(?, resources), status = COALESCE(?, status),
              strength = COALESCE(?, strength), influence = COALESCE(?, influence),
              first_chapter_idx = COALESCE(?, first_chapter_idx), hidden = COALESCE(?, hidden),
              updated_at = datetime('now','localtime')
       WHERE id = ?`
    ).run(
      input.name !== undefined ? String(input.name).trim().slice(0, 60) : null,
      input.kind ?? null,
      input.color ?? null,
      input.publicGoal ?? null,
      input.secretGoal ?? null,
      input.resources ?? null,
      input.status ?? null,
      input.strength === undefined ? null : clamp(Number(input.strength) || 0, 0, 100),
      input.influence ? JSON.stringify(input.influence) : null,
      input.firstChapterIdx === undefined ? null : input.firstChapterIdx,
      input.hidden === undefined ? null : input.hidden ? 1 : 0,
      input.id
    );
    return { ok: true, id: input.id };
  }

  const name = String(input.name || '').trim();
  if (!name) return { ok: false, error: '势力要有名称' };
  const info = db
    .prepare(
      `INSERT INTO factions (work_id, name, kind, color, public_goal, secret_goal, resources, status, strength, influence, first_chapter_idx, hidden)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      workId,
      name.slice(0, 60),
      input.kind || 'sect',
      input.color || '#8a6417',
      String(input.publicGoal || '').slice(0, 2000),
      String(input.secretGoal || '').slice(0, 2000),
      String(input.resources || '').slice(0, 500),
      input.status || 'expanding',
      clamp(Number(input.strength ?? 50) || 50, 0, 100),
      JSON.stringify(input.influence || {}),
      input.firstChapterIdx ?? null,
      input.hidden ? 1 : 0
    );
  return { ok: true, id: Number(info.lastInsertRowid) };
}

export function deleteFaction(workId: number, id: number): { ok: boolean; error?: string } {
  const db = getDb();
  const row = db.prepare(`SELECT * FROM factions WHERE id = ? AND work_id = ?`).get(id, workId) as Faction | undefined;
  if (!row) return { ok: false, error: '势力不存在' };
  if (row.locked) return { ok: false, error: '势力已锁定' };
  db.prepare(`DELETE FROM faction_controls WHERE faction_id = ?`).run(id);
  db.prepare(`DELETE FROM faction_relations WHERE a_id = ? OR b_id = ?`).run(id, id);
  db.prepare(`UPDATE map_events SET faction_id = NULL WHERE work_id = ? AND faction_id = ?`).run(workId, id);
  db.prepare(`DELETE FROM factions WHERE id = ?`).run(id);
  return { ok: true };
}

/** 记录一次控制变化；同一目标同一势力的旧区间不会被删除，时间轴靠区间命中取值 */
export function setControl(
  workId: number,
  input: {
    factionId: number;
    targetType: 'region' | 'location';
    targetId: number;
    control: ControlType;
    strength?: number;
    fromChapterIdx: number;
    toChapterIdx?: number | null;
    evidence?: string;
    eventId?: number | null;
  }
): { ok: boolean; id?: number; error?: string } {
  const db = getDb();
  const f = db.prepare(`SELECT id FROM factions WHERE id = ? AND work_id = ?`).get(input.factionId, workId);
  if (!f) return { ok: false, error: '势力不存在' };
  const table = input.targetType === 'region' ? 'map_regions' : 'map_locations';
  const t = db.prepare(`SELECT id FROM ${table} WHERE id = ? AND work_id = ?`).get(input.targetId, workId);
  if (!t) return { ok: false, error: '控制目标不存在' };
  const from = Math.max(1, Math.round(Number(input.fromChapterIdx) || 1));
  const to = input.toChapterIdx === null || input.toChapterIdx === undefined ? null : Math.max(from, Math.round(Number(input.toChapterIdx)));
  const info = db
    .prepare(
      `INSERT INTO faction_controls (work_id, faction_id, target_type, target_id, control, strength, from_chapter_idx, to_chapter_idx, evidence, event_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      workId,
      input.factionId,
      input.targetType,
      input.targetId,
      input.control,
      clamp(Number(input.strength ?? 50) || 50, 0, 100),
      from,
      to,
      String(input.evidence || '').slice(0, 500),
      input.eventId ?? null
    );
  return { ok: true, id: Number(info.lastInsertRowid) };
}

export function deleteControl(workId: number, id: number): { ok: boolean; error?: string } {
  const r = getDb().prepare(`DELETE FROM faction_controls WHERE id = ? AND work_id = ?`).run(id, workId);
  return r.changes ? { ok: true } : { ok: false, error: '控制记录不存在' };
}

export function setRelation(
  workId: number,
  input: { aId: number; bId: number; relation: FactionRelation; note?: string; fromChapterIdx?: number }
): { ok: boolean; error?: string } {
  const db = getDb();
  if (input.aId === input.bId) return { ok: false, error: '势力不能和自己建关系' };
  const n = db
    .prepare(`SELECT COUNT(*) AS n FROM factions WHERE work_id = ? AND id IN (?, ?)`)
    .get(workId, input.aId, input.bId) as { n: number };
  if (n.n !== 2) return { ok: false, error: '两个势力都必须属于本作品' };
  const [a, b] = input.aId < input.bId ? [input.aId, input.bId] : [input.bId, input.aId];
  const existed = db
    .prepare(`SELECT id FROM faction_relations WHERE work_id = ? AND a_id = ? AND b_id = ?`)
    .get(workId, a, b) as { id: number } | undefined;
  if (existed) {
    db.prepare(`UPDATE faction_relations SET relation = ?, note = COALESCE(?, note), from_chapter_idx = COALESCE(?, from_chapter_idx) WHERE id = ?`).run(
      input.relation,
      input.note ?? null,
      input.fromChapterIdx ?? null,
      existed.id
    );
    return { ok: true };
  }
  db.prepare(`INSERT INTO faction_relations (work_id, a_id, b_id, relation, note, from_chapter_idx) VALUES (?, ?, ?, ?, ?, ?)`).run(
    workId,
    a,
    b,
    input.relation,
    String(input.note || '').slice(0, 300),
    Math.max(1, Math.round(Number(input.fromChapterIdx) || 1))
  );
  return { ok: true };
}

export function saveEvent(
  workId: number,
  input: {
    id?: number;
    mapId?: number | null;
    factionId?: number | null;
    locationId?: number | null;
    regionId?: number | null;
    chapterIdx?: number | null;
    title: string;
    kind?: MapEventKind;
    content?: string;
    timeLabel?: string;
    affects?: string;
    hidden?: boolean;
  }
): { ok: boolean; id?: number; error?: string } {
  const db = getDb();
  const title = String(input.title || '').trim();
  if (!title) return { ok: false, error: '事件要有标题' };
  if (input.id) {
    const row = db.prepare(`SELECT id FROM map_events WHERE id = ? AND work_id = ?`).get(input.id, workId);
    if (!row) return { ok: false, error: '事件不存在' };
    db.prepare(
      `UPDATE map_events SET title = ?, kind = COALESCE(?, kind), content = COALESCE(?, content),
              chapter_idx = COALESCE(?, chapter_idx), time_label = COALESCE(?, time_label),
              affects = COALESCE(?, affects), hidden = COALESCE(?, hidden),
              faction_id = COALESCE(?, faction_id), location_id = COALESCE(?, location_id), region_id = COALESCE(?, region_id)
       WHERE id = ?`
    ).run(
      title.slice(0, 80),
      input.kind ?? null,
      input.content ?? null,
      input.chapterIdx === undefined ? null : input.chapterIdx,
      input.timeLabel ?? null,
      input.affects ?? null,
      input.hidden === undefined ? null : input.hidden ? 1 : 0,
      input.factionId === undefined ? null : input.factionId,
      input.locationId === undefined ? null : input.locationId,
      input.regionId === undefined ? null : input.regionId,
      input.id
    );
    return { ok: true, id: input.id };
  }
  const info = db
    .prepare(
      `INSERT INTO map_events (work_id, map_id, faction_id, location_id, region_id, chapter_idx, title, kind, content, time_label, affects, hidden)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      workId,
      input.mapId ?? null,
      input.factionId ?? null,
      input.locationId ?? null,
      input.regionId ?? null,
      input.chapterIdx ?? null,
      title.slice(0, 80),
      input.kind || 'war',
      String(input.content || '').slice(0, 2000),
      String(input.timeLabel || '').slice(0, 40),
      String(input.affects || '').slice(0, 300),
      input.hidden ? 1 : 0
    );
  return { ok: true, id: Number(info.lastInsertRowid) };
}

export function deleteEvent(workId: number, id: number): { ok: boolean; error?: string } {
  const r = getDb().prepare(`DELETE FROM map_events WHERE id = ? AND work_id = ?`).run(id, workId);
  return r.changes ? { ok: true } : { ok: false, error: '事件不存在' };
}

// ── 时间线 / 视图 ────────────────────────────────────────────────────────



/** 时间轴刻度：按卷边界给出可读标签，没有卷就按每 10 章 */
export function timelineTicks(workId: number): { chapterIdx: number; label: string }[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT MIN(c.idx) AS start_idx, v.title AS title FROM chapters c JOIN volumes v ON v.id = c.volume_id
       WHERE c.work_id = ? GROUP BY v.id ORDER BY start_idx ASC`
    )
    .all(workId) as { start_idx: number; title: string }[];
  if (rows.length) return rows.map((r) => ({ chapterIdx: r.start_idx, label: r.title || `第 ${r.start_idx} 章` }));
  return [];
}

export interface LocationDossier {
  location: MapLocation;
  chapterIdx: number | null;
  chapterTitle: string;
  region: MapRegion | null;
  routes: { route: MapRoute; other: MapLocation | null }[];
  controls: { control: FactionControl; faction: Faction | null }[];
  events: MapEvent[];
}

/** 右侧属性面板：一个地点被点开后要知道「出现在哪章、谁控制、连着哪条路、发生过什么」 */
export function locationDossier(workId: number, locationId: number, chapterIdx?: number): LocationDossier | null {
  const db = getDb();
  const location = db.prepare(`SELECT * FROM map_locations WHERE id = ? AND work_id = ?`).get(locationId, workId) as MapLocation | undefined;
  if (!location) return null;
  const chapter = location.chapter_id
    ? (db.prepare(`SELECT idx, title FROM chapters WHERE id = ?`).get(location.chapter_id) as { idx: number; title: string } | undefined)
    : undefined;
  const region = location.region_id
    ? (db.prepare(`SELECT * FROM map_regions WHERE id = ?`).get(location.region_id) as MapRegion | undefined)
    : undefined;
  const routes = db
    .prepare(`SELECT * FROM map_routes WHERE work_id = ? AND (from_id = ? OR to_id = ?)`)
    .all(workId, locationId, locationId) as MapRoute[];
  const controls = db
    .prepare(`SELECT * FROM faction_controls WHERE work_id = ? AND target_type = 'location' AND target_id = ? ORDER BY from_chapter_idx ASC`)
    .all(workId, locationId) as FactionControl[];
  const events = db
    .prepare(`SELECT * FROM map_events WHERE work_id = ? AND location_id = ? ORDER BY COALESCE(chapter_idx, 99999) ASC`)
    .all(workId, locationId) as MapEvent[];
  const factions = db.prepare(`SELECT * FROM factions WHERE work_id = ?`).all(workId) as Faction[];

  return {
    location,
    chapterIdx: chapter?.idx ?? null,
    chapterTitle: chapter?.title ?? '',
    region: region ?? null,
    routes: routes.map((route) => {
      const otherId = route.from_id === locationId ? route.to_id : route.from_id;
      const other = db.prepare(`SELECT * FROM map_locations WHERE id = ?`).get(otherId) as MapLocation | undefined;
      return { route, other: other ?? null };
    }),
    controls: controls
      .filter((c) => chapterIdx === undefined || c.from_chapter_idx <= chapterIdx)
      .map((control) => ({ control, faction: factions.find((f) => f.id === control.faction_id) || null })),
    events,
  };
}

// ── 质量检查（纯规则，零成本）────────────────────────────────────────────

/** 一天走 800 公里以上，除非写明传送/飞行，否则按「旅行不合理」提示 */
const MAX_KM_PER_DAY = 800;

export function runMapChecks(state: MapState): MapCheck[] {
  const out: MapCheck[] = [];
  const { locations, regions, routes, factions, controls, events, chapterCount } = state;
  const locById = new Map(locations.map((l) => [l.id, l]));
  const facById = new Map(factions.map((f) => [f.id, f]));

  // 1. 同名地点
  const nameCount = new Map<string, number>();
  for (const l of locations) nameCount.set(l.name, (nameCount.get(l.name) || 0) + 1);
  for (const [name, n] of nameCount) {
    if (n > 1) out.push({ code: 'loc_dup_name', level: 'warn', title: `地点重名：${name}`, detail: `同一张地图上有 ${n} 个「${name}」，读者会分不清。` });
  }

  // 2. 地点是否挂章节
  const orphan = locations.filter((l) => !l.chapter_id);
  if (orphan.length) {
    out.push({
      code: 'loc_no_chapter',
      level: 'info',
      title: `${orphan.length} 个地点还没有关联章节`,
      detail: `关联章节后才能在地图上点回原文：${orphan.slice(0, 5).map((l) => l.name).join('、')}${orphan.length > 5 ? ' 等' : ''}。`,
      target: { type: 'location', id: orphan[0].id },
    });
  }

  // 3. 路线端点缺失
  for (const r of routes) {
    if (!locById.has(r.from_id) || !locById.has(r.to_id)) {
      out.push({
        code: 'route_broken',
        level: 'error',
        title: '路线断裂',
        detail: '这条路线有一端的地点已被删除，距离与耗时不再可信。',
        target: { type: 'route', id: r.id },
      });
      continue;
    }
    // 4. 旅行合理性
    if (r.days > 0 && r.distance_km / r.days > MAX_KM_PER_DAY) {
      out.push({
        code: 'route_speed',
        level: 'warn',
        title: `行程过快：${locById.get(r.from_id)!.name} → ${locById.get(r.to_id)!.name}`,
        detail: `${r.distance_km} 公里只用了 ${r.days} 天（约 ${Math.round(r.distance_km / r.days)} 公里/天），正文里的赶路时间会对不上。`,
        target: { type: 'route', id: r.id },
      });
    }
    if (r.distance_km === 0) {
      out.push({
        code: 'route_no_distance',
        level: 'info',
        title: '路线缺距离',
        detail: `${locById.get(r.from_id)!.name} → ${locById.get(r.to_id)!.name} 没填距离，无法校验章节时间连续性。`,
        target: { type: 'route', id: r.id },
      });
    }
  }

  // 5. 控制权重叠：同一目标同一章被两个势力直接控制
  for (let idx = 1; idx <= Math.max(chapterCount, 1); idx++) {
    for (const c of contestedTargets(controls, idx)) {
      const names = c.ids.map((id) => facById.get(id)?.name || `#${id}`).join(' vs ');
      const targetName =
        c.targetType === 'region'
          ? regions.find((r) => r.id === c.targetId)?.name
          : locById.get(c.targetId)?.name;
      out.push({
        code: 'control_overlap',
        level: 'error',
        title: `控制权冲突：${targetName || `#${c.targetId}`}`,
        detail: `第 ${idx} 章同时有 ${names} 在控制这里，但没有一条写明「争议」。`,
        target: { type: 'control', id: c.ids[0] },
      });
    }
  }

  // 6. 控制变化缺证据
  for (const c of controls) {
    if (!c.evidence && !c.event_id) {
      const f = facById.get(c.faction_id);
      const targetName = c.target_type === 'region' ? regions.find((r) => r.id === c.target_id)?.name : locById.get(c.target_id)?.name;
      out.push({
        code: 'control_no_evidence',
        level: 'warn',
        title: `控制变化没有来源：${f?.name || '势力'} → ${targetName || `#${c.target_id}`}`,
        detail: `第 ${c.from_chapter_idx} 章起变成「${CONTROL_LABEL[c.control] || c.control}」，但没写证据事件，读者会觉得是凭空易主。`,
        target: { type: 'control', id: c.id },
      });
    }
    if (chapterCount > 0 && c.from_chapter_idx > chapterCount) {
      out.push({
        code: 'control_out_of_range',
        level: 'info',
        title: '控制时间超出章节范围',
        detail: `控制从第 ${c.from_chapter_idx} 章开始，但作品目前只有 ${chapterCount} 章，属于未来规划。`,
        target: { type: 'control', id: c.id },
      });
    }
  }

  // 7. 事件章节越界
  for (const e of events) {
    if (e.chapter_idx !== null && chapterCount > 0 && e.chapter_idx > chapterCount) {
      out.push({
        code: 'event_out_of_range',
        level: 'info',
        title: `事件在第 ${e.chapter_idx} 章，超出当前进度`,
        detail: `「${e.title}」属于大纲规划中的事件，尚未写到的章节不要当既成事实引用。`,
        target: { type: 'event', id: e.id },
      });
    }
  }

  // 8. 势力有控制却不知道首次出场
  for (const f of factions) {
    const has = controls.some((c) => c.faction_id === f.id);
    if (has && f.first_chapter_idx === null) {
      out.push({
        code: 'faction_no_first_chapter',
        level: 'warn',
        title: `势力缺首次出场：${f.name}`,
        detail: '已经在地图上控制区域，但没写首次出场章节，写作时无法判断该不该提到它。',
        target: { type: 'faction', id: f.id },
      });
    }
  }

  // 9. 秘密对象泄漏：隐藏地点被公开路线连接
  const openRoutes = routes.filter((r) => !r.hidden && r.open);
  for (const r of openRoutes) {
    const from = locById.get(r.from_id);
    const to = locById.get(r.to_id);
    if (from?.hidden || to?.hidden) {
      const secret = from?.hidden ? from : to;
      out.push({
        code: 'secret_leak',
        level: 'error',
        title: `秘密地点可能泄漏：${secret!.name}`,
        detail: '它被一条公开路线连着，读者视图导出时会把位置暴露出来。',
        target: { type: 'location', id: secret!.id },
      });
    }
  }

  return out;
}

/** 读者视图：隐藏对象与其相关路线一并剔除（6.44.5 权限可见性） */
export function readerView(state: MapState): MapState {
  const locations = state.locations.filter((l) => !l.hidden);
  const locIds = new Set(locations.map((l) => l.id));
  const regions = state.regions.filter((r) => !r.hidden);
  const regionIds = new Set(regions.map((r) => r.id));
  const factions = state.factions.filter((f) => !f.hidden);
  const facIds = new Set(factions.map((f) => f.id));
  return {
    ...state,
    locations,
    regions,
    factions,
    routes: state.routes.filter((r) => !r.hidden && locIds.has(r.from_id) && locIds.has(r.to_id)),
    controls: state.controls.filter((c) => facIds.has(c.faction_id) && (c.target_type === 'region' ? regionIds.has(c.target_id) : locIds.has(c.target_id))),
    relations: state.relations.filter((r) => facIds.has(r.a_id) && facIds.has(r.b_id)),
    events: state.events.filter((e) => !e.hidden),
    checks: [],
  };
}

/**
 * 从已有设定生成地图草稿（本地规则，不调模型、不扣积分）。
 * 来源：story_entities 的 place → 地点，org → 势力；正文里出现的地点优先排前。
 * 结果一律落到候选区（status='candidate'），用户采纳后才成为正式草稿。
 */
export function draftFromWork(workId: number): { ok: boolean; mapId?: number; locations: number; factions: number; error?: string } {
  const db = getDb();
  const work = db.prepare(`SELECT id FROM works WHERE id = ?`).get(workId);
  if (!work) return { ok: false, locations: 0, factions: 0, error: '作品不存在' };

  const places = db
    .prepare(`SELECT name FROM story_entities WHERE work_id = ? AND type = 'place' ORDER BY COALESCE(first_chapter, 9999) ASC LIMIT 40`)
    .all(workId) as { name: string }[];
  const orgs = db
    .prepare(`SELECT name FROM story_entities WHERE work_id = ? AND type = 'org' ORDER BY COALESCE(first_chapter, 9999) ASC LIMIT 20`)
    .all(workId) as { name: string }[];
  if (!places.length && !orgs.length) {
    return { ok: false, locations: 0, factions: 0, error: '还没有已确认的地点或组织，先在记忆库里定稿几章，或手动加地点' };
  }

  const created = createMap(workId, { level: 'world', title: '设定生成草稿', status: 'candidate' });
  if (!created.ok || !created.id) return { ok: false, locations: 0, factions: 0, error: created.error };
  const mapId = created.id;

  // 黄金角螺旋排布：避免所有点叠在中心
  const n = places.length;
  places.forEach((p, i) => {
    const angle = i * 2.399963; // 黄金角
    const radius = MAP_SPAN * 0.4 * Math.sqrt((i + 0.5) / Math.max(1, n));
    saveLocation(workId, {
      mapId,
      name: p.name,
      kind: /宗|门|殿|阁|寺|观/.test(p.name) ? 'sect' : /关|隘/.test(p.name) ? 'pass' : 'city',
      x: 500 + radius * Math.cos(angle),
      y: 500 + radius * Math.sin(angle),
    });
  });

  const palette = ['#8a6417', '#2f6f52', '#7a3b52', '#3b5a7a', '#6b4a7a', '#7a5a2f'];
  orgs.forEach((o, i) => {
    saveFaction(workId, { name: o.name, kind: 'sect', color: palette[i % palette.length], strength: 50 });
  });

  return { ok: true, mapId, locations: places.length, factions: orgs.length };
}
