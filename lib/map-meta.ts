/**
 * 地图与势力：类型、常量与纯几何/时间线工具。
 *
 * 这个文件**不引用数据库**，可以被客户端组件直接 import；
 * 需要读写的逻辑放在 lib/map.ts（服务端）。
 */

export type MapLevel = 'world' | 'region' | 'city' | 'battle' | 'dungeon' | 'time';
export type MapStatus = 'candidate' | 'draft' | 'confirmed';
export type LocationKind = 'city' | 'capital' | 'village' | 'pass' | 'sect' | 'resource' | 'secret' | 'ruin';
export type ControlType = 'direct' | 'nominal' | 'disputed' | 'occupied' | 'lost';
export type FactionStatus =
  | 'expanding'
  | 'declining'
  | 'splitting'
  | 'merging'
  | 'hiding'
  | 'exiled'
  | 'war'
  | 'truce'
  | 'dead';
export type FactionRelation = 'ally' | 'enemy' | 'vassal' | 'trade' | 'rival' | 'truce' | 'unknown';
export type MapEventKind = 'war' | 'seize' | 'ally' | 'trade' | 'migrate' | 'rebel' | 'ban' | 'resource' | 'disaster';

export const MAP_LEVELS: { key: MapLevel; label: string; desc: string }[] = [
  { key: 'world', label: '世界地图', desc: '大陆、海洋、国家与远距离路线' },
  { key: 'region', label: '区域地图', desc: '山脉、河流、城市、关隘与势力范围' },
  { key: 'city', label: '城市地图', desc: '街区、机构、市场与秘密地点' },
  { key: 'battle', label: '战场地图', desc: '阵地、推进路线、补给与控制变化' },
  { key: 'dungeon', label: '特殊空间', desc: '房间、通道、机关与探索进度' },
  { key: 'time', label: '时间地图', desc: '同一地理在不同时间点的状态' },
];

export const MAP_STATUS_LABEL: Record<MapStatus, string> = {
  candidate: '候选',
  draft: '草稿',
  confirmed: '已确认',
};

export const LOCATION_KINDS: { key: LocationKind; label: string }[] = [
  { key: 'city', label: '城市' },
  { key: 'capital', label: '都城' },
  { key: 'village', label: '村镇' },
  { key: 'pass', label: '关隘' },
  { key: 'sect', label: '宗门' },
  { key: 'resource', label: '资源点' },
  { key: 'secret', label: '秘密地点' },
  { key: 'ruin', label: '遗迹' },
];
export const LOCATION_KIND_LABEL = Object.fromEntries(LOCATION_KINDS.map((k) => [k.key, k.label])) as Record<string, string>;

export const LOCATION_STATUS_LABEL: Record<string, string> = {
  normal: '正常',
  ruined: '荒废',
  occupied: '被占',
  sealed: '封闭',
};

export const CONTROL_TYPES: { key: ControlType; label: string; tone: string }[] = [
  { key: 'direct', label: '直接控制', tone: 'green' },
  { key: 'nominal', label: '名义控制', tone: 'default' },
  { key: 'disputed', label: '争议', tone: 'amber' },
  { key: 'occupied', label: '占领', tone: 'red' },
  { key: 'lost', label: '失控', tone: 'default' },
];
export const CONTROL_LABEL = Object.fromEntries(CONTROL_TYPES.map((c) => [c.key, c.label])) as Record<string, string>;

export const FACTION_STATUS_LABEL: Record<FactionStatus, string> = {
  expanding: '扩张',
  declining: '衰落',
  splitting: '分裂',
  merging: '合并',
  hiding: '潜伏',
  exiled: '流亡',
  war: '战争',
  truce: '停战',
  dead: '灭亡',
};

export const FACTION_KINDS = [
  { key: 'nation', label: '国家' },
  { key: 'sect', label: '宗门' },
  { key: 'clan', label: '家族' },
  { key: 'guild', label: '商会' },
  { key: 'army', label: '军团' },
  { key: 'gang', label: '帮派' },
  { key: 'race', label: '种族阵营' },
  { key: 'company', label: '公司/机构' },
];
export const FACTION_KIND_LABEL = Object.fromEntries(FACTION_KINDS.map((k) => [k.key, k.label])) as Record<string, string>;

export const RELATION_LABEL: Record<FactionRelation, string> = {
  ally: '联盟',
  enemy: '敌对',
  vassal: '附属',
  trade: '贸易',
  rival: '竞争',
  truce: '停战',
  unknown: '未知',
};

export const EVENT_KINDS: { key: MapEventKind; label: string }[] = [
  { key: 'war', label: '战争' },
  { key: 'seize', label: '夺取' },
  { key: 'ally', label: '结盟' },
  { key: 'trade', label: '贸易' },
  { key: 'migrate', label: '迁移' },
  { key: 'rebel', label: '叛乱' },
  { key: 'ban', label: '禁令' },
  { key: 'resource', label: '资源争夺' },
  { key: 'disaster', label: '灾变' },
];
export const EVENT_KIND_LABEL = Object.fromEntries(EVENT_KINDS.map((k) => [k.key, k.label])) as Record<string, string>;

/** 绘图坐标系固定 0–1000，与视口缩放解耦 */
export const MAP_SPAN = 1000;

export interface MapProject {
  id: number;
  work_id: number;
  parent_id: number | null;
  level: MapLevel;
  title: string;
  status: MapStatus;
  base_image: string;
  note: string;
  locked: number;
  created_at: string;
  updated_at: string;
}

export interface MapLocation {
  id: number;
  work_id: number;
  map_id: number;
  name: string;
  kind: LocationKind;
  x: number;
  y: number;
  region_id: number | null;
  chapter_id: number | null;
  description: string;
  status: string;
  hidden: number;
  locked: number;
  created_at: string;
}

export interface MapRegion {
  id: number;
  work_id: number;
  map_id: number;
  name: string;
  terrain: string;
  climate: string;
  resources: string;
  safety: number;
  boundary: string;
  hidden: number;
  locked: number;
  created_at: string;
}

export interface MapRoute {
  id: number;
  work_id: number;
  map_id: number;
  from_id: number;
  to_id: number;
  distance_km: number;
  days: number;
  transport: string;
  danger: number;
  open: number;
  hidden: number;
  note: string;
  created_at: string;
}

export interface Faction {
  id: number;
  work_id: number;
  name: string;
  kind: string;
  color: string;
  public_goal: string;
  secret_goal: string;
  resources: string;
  status: FactionStatus;
  strength: number;
  influence: string;
  first_chapter_idx: number | null;
  hidden: number;
  locked: number;
  created_at: string;
  updated_at: string;
}

export interface FactionControl {
  id: number;
  work_id: number;
  faction_id: number;
  target_type: 'region' | 'location';
  target_id: number;
  control: ControlType;
  strength: number;
  from_chapter_idx: number;
  to_chapter_idx: number | null;
  evidence: string;
  event_id: number | null;
  created_at: string;
}

export interface FactionRelationRow {
  id: number;
  work_id: number;
  a_id: number;
  b_id: number;
  relation: FactionRelation;
  note: string;
  from_chapter_idx: number;
  created_at: string;
}

export interface MapEvent {
  id: number;
  work_id: number;
  map_id: number | null;
  faction_id: number | null;
  location_id: number | null;
  region_id: number | null;
  chapter_idx: number | null;
  title: string;
  kind: MapEventKind;
  content: string;
  time_label: string;
  affects: string;
  hidden: number;
  created_at: string;
}

export type MapCheckLevel = 'error' | 'warn' | 'info';

export interface MapCheck {
  code: string;
  level: MapCheckLevel;
  title: string;
  detail: string;
  /** 点击后要定位的对象 */
  target?: { type: 'location' | 'region' | 'route' | 'faction' | 'control' | 'event'; id: number };
}

export interface MapState {
  maps: MapProject[];
  map: MapProject | null;
  locations: MapLocation[];
  regions: MapRegion[];
  routes: MapRoute[];
  factions: Faction[];
  controls: FactionControl[];
  relations: FactionRelationRow[];
  events: MapEvent[];
  /** 作品章节总数，时间轴上限 */
  chapterCount: number;
  checks: MapCheck[];
}

const EMPTY_STATE: MapState = {
  maps: [],
  map: null,
  locations: [],
  regions: [],
  routes: [],
  factions: [],
  controls: [],
  relations: [],
  events: [],
  chapterCount: 0,
  checks: [],
};

export function emptyMapState(): MapState {
  return { ...EMPTY_STATE };
}

function jsonArr(raw: string): [number, number][] {
  try {
    const v = JSON.parse(raw || '[]');
    return Array.isArray(v) ? v.filter((p) => Array.isArray(p) && p.length >= 2).map((p) => [Number(p[0]), Number(p[1])] as [number, number]) : [];
  } catch {
    return [];
  }
}

export function regionPolygon(region: MapRegion): [number, number][] {
  return jsonArr(region.boundary);
}

// ── 时间点工具（纯函数，客户端时间轴也用）───────────────────────────────
/** 某章正在生效的控制关系（from ≤ 章 ≤ to，to 为空表示至今） */
export function controlsAt(controls: FactionControl[], chapterIdx: number): FactionControl[] {
  return controls.filter((c) => c.from_chapter_idx <= chapterIdx && (c.to_chapter_idx === null || c.to_chapter_idx >= chapterIdx));
}

/** 同一目标在某章可能被多方控制——用来生成「争议」提示，而不是悄悄取最后一条 */
export function contestedTargets(controls: FactionControl[], chapterIdx: number): { targetType: string; targetId: number; ids: number[] }[] {
  const active = controlsAt(controls, chapterIdx);
  const byTarget = new Map<string, number[]>();
  for (const c of active) {
    if (c.control === 'lost') continue;
    const key = `${c.target_type}:${c.target_id}`;
    byTarget.set(key, [...(byTarget.get(key) || []), c.faction_id]);
  }
  return [...byTarget.entries()]
    .filter(([, ids]) => new Set(ids).size > 1)
    .map(([key, ids]) => {
      const [targetType, targetId] = key.split(':');
      return { targetType, targetId: Number(targetId), ids: [...new Set(ids)] };
    });
}
