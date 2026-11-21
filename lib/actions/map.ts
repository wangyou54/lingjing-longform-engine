'use server';

import { revalidatePath } from 'next/cache';
import { assertWorkOwner, getCurrentUser, workRoleFor } from '../auth';
import {
  createMap,
  deleteControl,
  deleteEvent,
  deleteFaction,
  deleteLocation,
  deleteMap,
  deleteRegion,
  deleteRoute,
  draftFromWork,
  ensureDefaultMap,
  mapState,
  saveEvent,
  saveFaction,
  saveLocation,
  saveRegion,
  saveRoute,
  setControl,
  setRelation,
  updateMap,
  type ControlType,
  type FactionRelation,
  type FactionStatus,
  type LocationKind,
  type MapEventKind,
  type MapLevel,
  type MapStatus,
} from '../map';

function fail(e: unknown, fallback: string) {
  return { ok: false as const, error: e instanceof Error ? e.message : fallback };
}

async function guard(workId: number) {
  const u = await getCurrentUser();
  if (!u) throw new Error('请先登录');
  assertWorkOwner(workId, u);
  return u;
}

async function reader(workId: number) {
  const u = await getCurrentUser();
  if (!u) throw new Error('请先登录');
  if (!workRoleFor(workId, u)) throw new Error('无权访问该作品');
  return u;
}

function done(workId: number, mapId?: number | null) {
  revalidatePath(`/app/works/${workId}`);
  if (mapId) revalidatePath(`/app/works/${workId}?tab=map&map=${mapId}`);
}

export async function mapStateAction(workId: number, mapId?: number | null) {
  try {
    await reader(workId);
    ensureDefaultMap(workId);
    return { ok: true as const, state: mapState(workId, mapId) };
  } catch (e) {
    return fail(e, '读取地图失败');
  }
}

export async function createMapAction(workId: number, input: { level?: MapLevel; title?: string; parentId?: number | null }) {
  try {
    await guard(workId);
    const r = createMap(workId, input);
    if (r.ok) done(workId, r.id);
    return r;
  } catch (e) {
    return fail(e, '新建地图失败');
  }
}

export async function updateMapAction(
  workId: number,
  id: number,
  patch: { title?: string; status?: MapStatus; note?: string; locked?: boolean; parentId?: number | null }
) {
  try {
    await guard(workId);
    const r = updateMap(workId, id, patch);
    if (r.ok) done(workId, id);
    return r;
  } catch (e) {
    return fail(e, '更新地图失败');
  }
}

export async function deleteMapAction(workId: number, id: number) {
  try {
    await guard(workId);
    const r = deleteMap(workId, id);
    if (r.ok) done(workId);
    return r;
  } catch (e) {
    return fail(e, '删除地图失败');
  }
}

export async function saveLocationAction(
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
) {
  try {
    await guard(workId);
    const r = saveLocation(workId, input);
    if (r.ok) done(workId, input.mapId);
    return r;
  } catch (e) {
    return fail(e, '保存地点失败');
  }
}

export async function deleteLocationAction(workId: number, id: number) {
  try {
    await guard(workId);
    const r = deleteLocation(workId, id);
    if (r.ok) done(workId);
    return r;
  } catch (e) {
    return fail(e, '删除地点失败');
  }
}

export async function saveRegionAction(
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
) {
  try {
    await guard(workId);
    const r = saveRegion(workId, input);
    if (r.ok) done(workId, input.mapId);
    return r;
  } catch (e) {
    return fail(e, '保存区域失败');
  }
}

export async function deleteRegionAction(workId: number, id: number) {
  try {
    await guard(workId);
    const r = deleteRegion(workId, id);
    if (r.ok) done(workId);
    return r;
  } catch (e) {
    return fail(e, '删除区域失败');
  }
}

export async function saveRouteAction(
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
) {
  try {
    await guard(workId);
    const r = saveRoute(workId, input);
    if (r.ok) done(workId, input.mapId);
    return r;
  } catch (e) {
    return fail(e, '保存路线失败');
  }
}

export async function deleteRouteAction(workId: number, id: number) {
  try {
    await guard(workId);
    const r = deleteRoute(workId, id);
    if (r.ok) done(workId);
    return r;
  } catch (e) {
    return fail(e, '删除路线失败');
  }
}

export async function saveFactionAction(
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
) {
  try {
    await guard(workId);
    const r = saveFaction(workId, input);
    if (r.ok) done(workId);
    return r;
  } catch (e) {
    return fail(e, '保存势力失败');
  }
}

export async function deleteFactionAction(workId: number, id: number) {
  try {
    await guard(workId);
    const r = deleteFaction(workId, id);
    if (r.ok) done(workId);
    return r;
  } catch (e) {
    return fail(e, '删除势力失败');
  }
}

export async function setControlAction(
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
) {
  try {
    await guard(workId);
    const r = setControl(workId, input);
    if (r.ok) done(workId);
    return r;
  } catch (e) {
    return fail(e, '记录控制变化失败');
  }
}

export async function deleteControlAction(workId: number, id: number) {
  try {
    await guard(workId);
    const r = deleteControl(workId, id);
    if (r.ok) done(workId);
    return r;
  } catch (e) {
    return fail(e, '删除控制记录失败');
  }
}

export async function setRelationAction(
  workId: number,
  input: { aId: number; bId: number; relation: FactionRelation; note?: string; fromChapterIdx?: number }
) {
  try {
    await guard(workId);
    const r = setRelation(workId, input);
    if (r.ok) done(workId);
    return r;
  } catch (e) {
    return fail(e, '设置势力关系失败');
  }
}

export async function saveEventAction(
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
) {
  try {
    await guard(workId);
    const r = saveEvent(workId, input);
    if (r.ok) done(workId, input.mapId ?? null);
    return r;
  } catch (e) {
    return fail(e, '保存地图事件失败');
  }
}

export async function deleteEventAction(workId: number, id: number) {
  try {
    await guard(workId);
    const r = deleteEvent(workId, id);
    if (r.ok) done(workId);
    return r;
  } catch (e) {
    return fail(e, '删除事件失败');
  }
}

/** 从已有设定生成地图草稿：本地规则，不调模型、不扣积分，结果进候选区 */
export async function draftFromWorkAction(workId: number) {
  try {
    await guard(workId);
    const r = draftFromWork(workId);
    if (r.ok) done(workId, r.mapId);
    return r;
  } catch (e) {
    return fail(e, '生成地图草稿失败');
  }
}

/** 采纳候选地图：候选 → 草稿，之后才能被章节 Agent 当约束读 */
export async function adoptMapAction(workId: number, id: number) {
  try {
    await guard(workId);
    const r = updateMap(workId, id, { status: 'draft' });
    if (r.ok) done(workId, id);
    return r;
  } catch (e) {
    return fail(e, '采纳地图失败');
  }
}

/** 锁定地图：锁定后地点/区域/路线不再被随手改动 */
export async function lockMapAction(workId: number, id: number, locked: boolean) {
  try {
    await guard(workId);
    const patch = locked ? { locked: true, status: 'confirmed' as MapStatus } : { locked: false };
    const r = updateMap(workId, id, patch);
    if (r.ok) done(workId, id);
    return r;
  } catch (e) {
    return fail(e, '切换锁定失败');
  }
}
