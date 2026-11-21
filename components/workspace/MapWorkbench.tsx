'use client';

import { useEffect, useMemo, useRef, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Eye,
  EyeOff,
  Info,
  Layers,
  Link2,
  Loader2,
  Lock,
  MapPin,
  Plus,
  Shield,
  Sparkles,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import type { WorkspaceData } from '@/lib/workspace';
import {
  CONTROL_TYPES,
  CONTROL_LABEL,
  EVENT_KINDS,
  EVENT_KIND_LABEL,
  FACTION_KINDS,
  FACTION_KIND_LABEL,
  FACTION_STATUS_LABEL,
  LOCATION_KINDS,
  LOCATION_STATUS_LABEL,
  MAP_LEVELS,
  MAP_SPAN,
  MAP_STATUS_LABEL,
  RELATION_LABEL,
  controlsAt,
  regionPolygon,
  type Faction,
  type FactionControl,
  type FactionRelation,
  type FactionStatus,
  type LocationKind,
  type MapEvent,
  type MapLocation,
  type MapRegion,
  type MapRoute,
} from '@/lib/map-meta';
import {
  adoptMapAction,
  createMapAction,
  deleteControlAction,
  deleteEventAction,
  deleteFactionAction,
  deleteLocationAction,
  deleteRegionAction,
  deleteRouteAction,
  draftFromWorkAction,
  lockMapAction,
  saveEventAction,
  saveFactionAction,
  saveLocationAction,
  saveRegionAction,
  saveRouteAction,
  setControlAction,
  setRelationAction,
} from '@/lib/actions/map';
import { Badge, Card, EmptyState, SectionHeading } from '@/components/ui/primitives';
import { ConfirmButton } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import { cn } from '@/lib/utils';

const LAYERS = [
  { key: 'terrain', label: '地形/区域', icon: Layers },
  { key: 'locations', label: '地点', icon: MapPin },
  { key: 'routes', label: '路线', icon: Link2 },
  { key: 'factions', label: '势力控制', icon: Shield },
  { key: 'events', label: '事件', icon: Sparkles },
  { key: 'secrets', label: '秘密层', icon: EyeOff },
] as const;
type LayerKey = (typeof LAYERS)[number]['key'];

type Selection = { type: 'location' | 'region' | 'route' | 'faction' | 'event'; id: number } | null;

const LEVEL_ICON: Record<string, string> = {
  world: '世界',
  region: '区域',
  city: '城市',
  battle: '战场',
  dungeon: '空间',
  time: '时间',
};

function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return (
    <label className="block">
      <span className="text-[9.5px] font-medium text-ink-500">{label}</span>
      {children}
      {hint && <span className="mt-0.5 block text-[8.5px] leading-relaxed text-ink-400">{hint}</span>}
    </label>
  );
}

const inputCls =
  'mt-1 w-full rounded-lg border border-ink-900/10 bg-white px-2 py-1.5 text-[11px] text-ink-800 outline-none transition focus:border-ink-900/30';

export default function MapWorkbench({ data }: { data: WorkspaceData }) {
  const { work, chapters } = data;
  const state = data.map;
  const canEdit = data.workRole === 'owner' || data.workRole === 'editor';
  const router = useRouter();
  const { toast } = useToast();
  const [pending, start] = useTransition();

  const [mapId, setMapId] = useState<number | null>(state.map?.id ?? null);
  const [sel, setSel] = useState<Selection>(null);
  const [atChapter, setAtChapter] = useState<number>(Math.max(1, state.chapterCount));
  const [reader, setReader] = useState(false);
  const [layers, setLayers] = useState<Record<LayerKey, boolean>>({
    terrain: true,
    locations: true,
    routes: true,
    factions: true,
    events: true,
    secrets: true,
  });
  const [focusFaction, setFocusFaction] = useState<number | null>(null);
  /** 绘制区域：点上若干个点后点「完成」落盘 */
  const [drawing, setDrawing] = useState<[number, number][] | null>(null);
  /** 连线模式：依次点两个地点 */
  const [linking, setLinking] = useState<number[] | null>(null);
  const [showChecks, setShowChecks] = useState(false);
  const svgRef = useRef<SVGSVGElement>(null);

  useEffect(() => {
    if (state.map?.id && !mapId) setMapId(state.map.id);
  }, [state.map?.id, mapId]);

  const locations = useMemo(
    () => (reader ? state.locations.filter((l) => !l.hidden) : state.locations),
    [state.locations, reader]
  );
  const regions = useMemo(() => (reader ? state.regions.filter((r) => !r.hidden) : state.regions), [state.regions, reader]);
  const factions = useMemo(() => (reader ? state.factions.filter((f) => !f.hidden) : state.factions), [state.factions, reader]);
  const routes = useMemo(() => {
    const ids = new Set(locations.map((l) => l.id));
    return state.routes.filter((r) => ids.has(r.from_id) && ids.has(r.to_id) && (reader ? !r.hidden : true));
  }, [state.routes, locations, reader]);
  const activeControls = useMemo(() => controlsAt(state.controls, atChapter), [state.controls, atChapter]);
  const locById = useMemo(() => new Map(locations.map((l) => [l.id, l])), [locations]);
  const facById = useMemo(() => new Map(factions.map((f) => [f.id, f])), [factions]);

  const checks = state.checks;
  const errors = checks.filter((c) => c.level === 'error').length;

  /** 某地点在当前时间点的控制方（决定圆点描边与配色） */
  const controlOf = (targetType: 'location' | 'region', targetId: number): FactionControl | null => {
    const rows = activeControls.filter((c) => c.target_type === targetType && c.target_id === targetId && c.control !== 'lost');
    if (focusFaction) {
      const hit = rows.find((c) => c.faction_id === focusFaction);
      if (hit) return hit;
    }
    // 争议优先展示，其次直接控制
    return rows.find((c) => c.control === 'disputed') || rows.find((c) => c.control === 'occupied') || rows[0] || null;
  };

  const toSvg = (e: React.MouseEvent | React.PointerEvent): [number, number] => {
    const svg = svgRef.current;
    if (!svg) return [500, 500];
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const m = svg.getScreenCTM();
    if (!m) return [500, 500];
    const p = pt.matrixTransform(m.inverse());
    return [Math.max(0, Math.min(MAP_SPAN, p.x)), Math.max(0, Math.min(MAP_SPAN, p.y))];
  };

  const onCanvasClick = (e: React.MouseEvent) => {
    if (!canEdit) return;
    if (!drawing && !linking) return;
    const [x, y] = toSvg(e);
    if (drawing) setDrawing([...drawing, [x, y]]);
  };

  const finishDrawing = () => {
    if (!drawing || drawing.length < 3 || !state.map) {
      toast('区域边界至少要 3 个点', 'error');
      return;
    }
    start(async () => {
      const res = await saveRegionAction(work.id, {
        mapId: state.map!.id,
        name: `新区域 ${state.regions.length + 1}`,
        boundary: drawing,
      });
      if (res.ok && res.id) {
        setSel({ type: 'region', id: res.id });
        setDrawing(null);
        toast('区域已创建，记得补地形与资源', 'success');
        router.refresh();
      } else toast(res.error || '保存区域失败', 'error');
    });
  };

  const addLocationAt = (x: number, y: number) => {
    if (!state.map) return;
    start(async () => {
      const res = await saveLocationAction(work.id, { mapId: state.map!.id, name: '新地点', x, y });
      if (res.ok && res.id) {
        setSel({ type: 'location', id: res.id });
        toast('地点已添加，右侧补名称与章节', 'success');
        router.refresh();
      } else toast(res.error || '添加失败', 'error');
    });
  };

  const addLocation = () => addLocationAt(420 + Math.random() * 160, 420 + Math.random() * 160);

  const clickLocation = (id: number) => {
    if (linking) {
      const next = [...linking, id];
      if (next.length === 2) {
        const [fromId, toId] = next;
        setLinking(null);
        if (fromId === toId) {
          toast('起点和终点不能是同一个地点', 'error');
          return;
        }
        start(async () => {
          const res = await saveRouteAction(work.id, { mapId: state.map!.id, fromId, toId, distanceKm: 0, days: 0 });
          if (res.ok && res.id) {
            setSel({ type: 'route', id: res.id });
            toast('路线已连接，右侧填距离与耗时', 'success');
            router.refresh();
          } else toast(res.error || '连线失败', 'error');
        });
        return;
      }
      setLinking(next);
      return;
    }
    setSel({ type: 'location', id });
  };

  /** 拖动地点：过程中只改本地，松手才落盘 */
  const [dragPos, setDragPos] = useState<Record<number, [number, number]>>({});
  const dragging = useRef<{ id: number; moved: boolean } | null>(null);

  const onLocationPointerDown = (e: React.PointerEvent, l: MapLocation) => {
    if (!canEdit || l.locked || linking || drawing) return;
    e.stopPropagation();
    (e.target as Element).setPointerCapture?.(e.pointerId);
    dragging.current = { id: l.id, moved: false };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!dragging.current) return;
    const [x, y] = toSvg(e);
    dragging.current.moved = true;
    setDragPos((p) => ({ ...p, [dragging.current!.id]: [x, y] }));
  };
  const onPointerUp = () => {
    const d = dragging.current;
    dragging.current = null;
    if (!d) return;
    const pos = dragPos[d.id];
    if (!d.moved || !pos) return;
    setDragPos((p) => {
      const next = { ...p };
      delete next[d.id];
      return next;
    });
    if (!state.map) return;
    start(async () => {
      const res = await saveLocationAction(work.id, { id: d.id, mapId: state.map!.id, x: pos[0], y: pos[1] });
      if (res.ok) router.refresh();
      else toast(res.error || '移动失败', 'error');
    });
  };

  const posOf = (l: MapLocation): [number, number] => dragPos[l.id] || [l.x, l.y];

  const createMap = (level: 'world' | 'region' | 'city' | 'battle' | 'dungeon' | 'time') => {
    const label = MAP_LEVELS.find((l) => l.key === level)?.label || '地图';
    start(async () => {
      const res = await createMapAction(work.id, {
        level,
        title: `${work.title}·${label}`,
        parentId: state.map?.id ?? null,
      });
      if (res.ok && res.id) {
        setMapId(res.id);
        toast(`${label}已创建`, 'success');
        router.refresh();
      } else toast(res.error || '创建失败', 'error');
    });
  };

  const genDraft = () => {
    start(async () => {
      const res = await draftFromWorkAction(work.id);
      if (res.ok) {
        setMapId(res.mapId ?? null);
        toast(`已生成候选地图：${res.locations} 个地点、${res.factions} 个势力，确认后才会成为正式地图`, 'success');
        router.refresh();
      } else toast(res.error || '生成失败', 'error');
    });
  };

  const adopt = () => {
    if (!state.map) return;
    start(async () => {
      const res = await adoptMapAction(work.id, state.map!.id);
      if (res.ok) {
        toast('已加入作品地图草稿', 'success');
        router.refresh();
      } else toast(res.error || '采纳失败', 'error');
    });
  };

  const toggleLock = () => {
    if (!state.map) return;
    start(async () => {
      const res = await lockMapAction(work.id, state.map!.id, !state.map!.locked);
      if (res.ok) {
        toast(state.map!.locked ? '已解锁，可以继续编辑' : '已锁定为正式设定', 'success');
        router.refresh();
      } else toast(res.error || '操作失败', 'error');
    });
  };

  // ── 空态 ────────────────────────────────────────────────────────────
  if (!state.map) {
    return (
      <div className="grid gap-4">
        <Card>
          <SectionHeading
            title="地图与势力"
            desc="把世界地理、路线、势力范围变成可点、可回放、可校验的创作资产。地图不是插图——写作时它会作为硬约束被读取。"
          />
          <EmptyState
            icon={<MapPin size={18} />}
            title="还没有地图"
            desc="可以从已有设定生成一份候选地图，也可以先建一张空白世界地图手动摆放地点。"
            action={
              canEdit ? (
                <div className="flex flex-wrap justify-center gap-2">
                  <button onClick={() => createMap('world')} disabled={pending} className="btn-primary !px-3.5 !py-2 !text-[11.5px]">
                    <Plus size={12} /> 新建世界地图
                  </button>
                  <button onClick={genDraft} disabled={pending} className="btn-secondary !px-3.5 !py-2 !text-[11.5px]">
                    {pending ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />} 从设定生成草稿
                  </button>
                </div>
              ) : (
                <p className="text-[10.5px] text-ink-400">只读成员不能创建地图。</p>
              )
            }
          />
        </Card>
      </div>
    );
  }

  const map = state.map;
  const selected = sel;
  const selLocation = selected?.type === 'location' ? state.locations.find((l) => l.id === selected.id) : undefined;
  const selRegion = selected?.type === 'region' ? state.regions.find((r) => r.id === selected.id) : undefined;
  const selRoute = selected?.type === 'route' ? state.routes.find((r) => r.id === selected.id) : undefined;
  const selFaction = selected?.type === 'faction' ? state.factions.find((f) => f.id === selected.id) : undefined;
  const selEvent = selected?.type === 'event' ? state.events.find((e) => e.id === selected.id) : undefined;

  return (
    <div className="grid gap-3.5">
      {/* ── 顶部工具栏 ────────────────────────────────────────────── */}
      <Card className="!p-0 overflow-hidden">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-ink-900/[0.06] text-ink-700">
              <MapPin size={12} />
            </span>
            <div className="min-w-0">
              <p className="truncate text-[13px] font-semibold tracking-tight text-ink-900">{map.title}</p>
              <p className="text-[9.5px] text-ink-400">
                {LEVEL_ICON[map.level] || map.level} · {state.locations.length} 地点 / {state.regions.length} 区域 /{' '}
                {state.factions.length} 势力
              </p>
            </div>
            <Badge tone={map.status === 'confirmed' ? 'green' : map.status === 'candidate' ? 'amber' : 'default'} className="!text-[9px]">
              {MAP_STATUS_LABEL[map.status]}
            </Badge>
            {map.locked ? <Badge tone="ink" className="!text-[9px]">已锁定</Badge> : null}
          </div>

          <div className="ml-auto flex flex-wrap items-center gap-1.5">
            {/* 层级切换：同一作品多张地图 */}
            <div className="flex items-center gap-0.5 rounded-full bg-ink-900/[0.04] p-0.5">
              {state.maps.slice(0, 6).map((m) => (
                <button
                  key={m.id}
                  onClick={() => {
                    setMapId(m.id);
                    setSel(null);
                    router.push(`/app/works/${work.id}?tab=map&map=${m.id}`, { scroll: false });
                  }}
                  className={cn(
                    'rounded-full px-2 py-1 text-[9.5px] transition',
                    m.id === map.id ? 'bg-white text-ink-900 shadow-sm' : 'text-ink-500 hover:text-ink-800'
                  )}
                  title={m.title}
                >
                  {LEVEL_ICON[m.level] || m.level}
                </button>
              ))}
            </div>

            {canEdit && (
              <>
                <button onClick={addLocation} disabled={pending || !!map.locked} className="btn-ghost !px-2 !py-1 !text-[10.5px]">
                  <Plus size={11} /> 地点
                </button>
                <button
                  onClick={() => {
                    setDrawing([]);
                    setLinking(null);
                    toast('在地图上依次点边界顶点，点「完成」落盘', 'success');
                  }}
                  disabled={pending || !!map.locked}
                  className={cn('btn-ghost !px-2 !py-1 !text-[10.5px]', drawing && '!text-seal-600')}
                >
                  <Layers size={11} /> 画区域
                </button>
                <button
                  onClick={() => {
                    setLinking([]);
                    setDrawing(null);
                    toast('依次点击两个地点即可连线', 'success');
                  }}
                  disabled={pending || !!map.locked}
                  className={cn('btn-ghost !px-2 !py-1 !text-[10.5px]', linking && '!text-seal-600')}
                >
                  <Link2 size={11} /> 连线
                </button>
              </>
            )}

            <button
              onClick={() => setReader((v) => !v)}
              className={cn('btn-ghost !px-2 !py-1 !text-[10.5px]', reader && '!text-[#8a6417]')}
              title="读者视图会隐藏秘密地点、隐藏路线与未公开势力"
            >
              {reader ? <EyeOff size={11} /> : <Eye size={11} />} {reader ? '读者视图' : '作者视图'}
            </button>

            {canEdit && (
              <button onClick={toggleLock} disabled={pending} className="btn-ghost !px-2 !py-1 !text-[10.5px]">
                {map.locked ? <Unlock size={11} /> : <Lock size={11} />} {map.locked ? '解锁' : '锁定'}
              </button>
            )}
          </div>
        </div>

        {/* 候选态提示：AI/导入产物必须先采纳 */}
        {map.status === 'candidate' && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-ink-900/[0.06] bg-[#fbf3e4]/60 px-4 py-2 text-[10px] text-[#8a6417]">
            <span className="flex items-center gap-1.5">
              <Info size={11} className="shrink-0" /> 这是候选地图，只有采纳后才会被章节写作当作地理约束。
            </span>
            {canEdit && (
              <button onClick={adopt} disabled={pending} className="btn-secondary !px-2.5 !py-1 !text-[10px]">
                <Check size={10} /> 采纳为地图草稿
              </button>
            )}
          </div>
        )}

        {/* 绘制/连线进行中的操作条 */}
        {(drawing || linking) && (
          <div className="flex flex-wrap items-center gap-2 border-t border-ink-900/[0.06] bg-white/70 px-4 py-2 text-[10px] text-ink-600">
            {drawing ? (
              <>
                <span>已点 {drawing.length} 个顶点{drawing.length < 3 ? '（至少 3 个）' : ''}</span>
                <button onClick={finishDrawing} disabled={pending} className="btn-primary !px-2.5 !py-1 !text-[10px]">
                  <Check size={10} /> 完成
                </button>
                <button onClick={() => setDrawing(null)} className="btn-ghost !px-2 !py-1 !text-[10px]">
                  <X size={10} /> 取消
                </button>
              </>
            ) : (
              <>
                <span>连线：已选 {linking!.length}/2 个地点</span>
                <button onClick={() => setLinking(null)} className="btn-ghost !px-2 !py-1 !text-[10px]">
                  <X size={10} /> 取消
                </button>
              </>
            )}
          </div>
        )}
      </Card>

      <div className="grid gap-3.5 lg:grid-cols-[168px_minmax(0,1fr)_318px]">
        {/* ── 左侧图层 ─────────────────────────────────────────── */}
        <Card className="!p-0 overflow-hidden max-lg:order-2">
          <div className="border-b border-ink-900/[0.06] px-3 py-2">
            <p className="text-[10px] font-semibold text-ink-700">图层</p>
          </div>
          <div className="space-y-0.5 p-1.5">
            {LAYERS.map((l) => {
              const Icon = l.icon;
              const on = layers[l.key];
              return (
                <button
                  key={l.key}
                  onClick={() => setLayers((v) => ({ ...v, [l.key]: !v[l.key] }))}
                  className={cn(
                    'flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-[10px] transition',
                    on ? 'bg-ink-900/[0.05] text-ink-800' : 'text-ink-400 hover:bg-ink-900/[0.03]'
                  )}
                >
                  <Icon size={11} className="shrink-0" />
                  <span className="truncate">{l.label}</span>
                  <span className={cn('ml-auto h-1.5 w-1.5 shrink-0 rounded-full', on ? 'bg-jade-600' : 'bg-ink-900/15')} />
                </button>
              );
            })}
          </div>

          <div className="border-t border-ink-900/[0.06] px-3 py-2">
            <p className="mb-1.5 text-[10px] font-semibold text-ink-700">势力筛选</p>
            <div className="space-y-0.5">
              <button
                onClick={() => setFocusFaction(null)}
                className={cn('flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-[9.5px]', !focusFaction ? 'text-ink-900' : 'text-ink-400')}
              >
                <span className="h-2 w-2 rounded-sm bg-ink-900/25" /> 全部
              </button>
              {state.factions.map((f) => (
                <button
                  key={f.id}
                  onClick={() => {
                    setFocusFaction(focusFaction === f.id ? null : f.id);
                    setSel({ type: 'faction', id: f.id });
                  }}
                  className={cn(
                    'flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-[9.5px] transition hover:bg-ink-900/[0.04]',
                    focusFaction === f.id ? 'text-ink-900' : 'text-ink-500'
                  )}
                >
                  <span className="h-2 w-2 shrink-0 rounded-sm" style={{ background: f.color }} />
                  <span className="truncate">{f.name}</span>
                  {f.hidden ? <EyeOff size={8} className="ml-auto shrink-0 text-ink-300" /> : null}
                </button>
              ))}
              {!state.factions.length && <p className="px-1.5 py-1 text-[9px] text-ink-400">还没有势力</p>}
            </div>
          </div>

          <div className="border-t border-ink-900/[0.06] p-1.5">
            <button
              onClick={() => setShowChecks((v) => !v)}
              className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-[10px] text-ink-600 hover:bg-ink-900/[0.03]"
            >
              <AlertTriangle size={11} className={errors ? 'text-seal-500' : 'text-ink-400'} />
              一致性检查
              <span className={cn('ml-auto rounded-full px-1.5 text-[9px]', errors ? 'bg-seal-50 text-seal-600' : 'bg-ink-900/[0.05] text-ink-500')}>
                {checks.length}
              </span>
            </button>
          </div>
        </Card>

        {/* ── 中央画布 ─────────────────────────────────────────── */}
        <Card className="!p-0 overflow-hidden max-lg:order-1">
          <div className="relative">
            <svg
              ref={svgRef}
              viewBox={`0 0 ${MAP_SPAN} ${MAP_SPAN}`}
              className={cn('mx-auto block h-auto w-full max-w-[620px] touch-none select-none', (drawing || linking) && 'cursor-crosshair')}
              onClick={onCanvasClick}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerLeave={onPointerUp}
              role="img"
              aria-label="作品地图"
            >
              <defs>
                <pattern id="map-grid" width="50" height="50" patternUnits="userSpaceOnUse">
                  <path d="M 50 0 L 0 0 0 50" fill="none" stroke="rgba(15,23,42,0.045)" strokeWidth="1" />
                </pattern>
                <radialGradient id="map-vignette" cx="50%" cy="45%" r="70%">
                  <stop offset="60%" stopColor="rgba(255,255,255,0)" />
                  <stop offset="100%" stopColor="rgba(15,23,42,0.045)" />
                </radialGradient>
              </defs>
              <rect width={MAP_SPAN} height={MAP_SPAN} fill="#fbfaf7" />
              <rect width={MAP_SPAN} height={MAP_SPAN} fill="url(#map-grid)" />
              <rect width={MAP_SPAN} height={MAP_SPAN} fill="url(#map-vignette)" pointerEvents="none" />

              {/* 区域色块 */}
              {layers.terrain &&
                regions.map((r) => {
                  const poly = regionPolygon(r);
                  if (poly.length < 3) return null;
                  const c = controlOf('region', r.id);
                  const color = c ? facById.get(c.faction_id)?.color || '#8a6417' : '#8a6417';
                  const isSel = sel?.type === 'region' && sel.id === r.id;
                  return (
                    <g key={r.id}>
                      <polygon
                        points={poly.map((p) => p.join(',')).join(' ')}
                        fill={color}
                        fillOpacity={isSel ? 0.2 : 0.1}
                        stroke={color}
                        strokeOpacity={isSel ? 0.85 : 0.4}
                        strokeWidth={isSel ? 3 : 1.5}
                        strokeDasharray={c?.control === 'disputed' ? '10 7' : c?.control === 'nominal' ? '3 6' : undefined}
                        className="cursor-pointer transition"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSel({ type: 'region', id: r.id });
                        }}
                      />
                      <text
                        x={poly.reduce((s, p) => s + p[0], 0) / poly.length}
                        y={poly.reduce((s, p) => s + p[1], 0) / poly.length}
                        textAnchor="middle"
                        fontSize="22"
                        fill="rgba(15,23,42,0.5)"
                        pointerEvents="none"
                      >
                        {r.name}
                      </text>
                    </g>
                  );
                })}

              {/* 绘制中的区域 */}
              {drawing && drawing.length > 0 && (
                <g pointerEvents="none">
                  {drawing.length > 2 && <polygon points={drawing.map((p) => p.join(',')).join(' ')} fill="rgba(138,100,23,0.1)" stroke="#8a6417" strokeDasharray="8 6" strokeWidth="2" />}
                  {drawing.length <= 2 && <polyline points={drawing.map((p) => p.join(',')).join(' ')} fill="none" stroke="#8a6417" strokeDasharray="8 6" strokeWidth="2" />}
                  {drawing.map((p, i) => (
                    <circle key={i} cx={p[0]} cy={p[1]} r={7} fill="#8a6417" />
                  ))}
                </g>
              )}

              {/* 路线 */}
              {layers.routes &&
                routes.map((rt) => {
                  const a = locById.get(rt.from_id);
                  const b = locById.get(rt.to_id);
                  if (!a || !b) return null;
                  const isSel = sel?.type === 'route' && sel.id === rt.id;
                  return (
                    <g key={rt.id}>
                      <line
                        x1={posOf(a)[0]}
                        y1={posOf(a)[1]}
                        x2={posOf(b)[0]}
                        y2={posOf(b)[1]}
                        stroke={isSel ? '#0f172a' : 'rgba(15,23,42,0.28)'}
                        strokeWidth={isSel ? 3.5 : 1.8}
                        strokeDasharray={rt.open ? undefined : '9 8'}
                        opacity={rt.hidden && !reader ? 0.45 : 1}
                        className="cursor-pointer"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSel({ type: 'route', id: rt.id });
                        }}
                      />
                      {isSel && (
                        <text
                          x={(posOf(a)[0] + posOf(b)[0]) / 2}
                          y={(posOf(a)[1] + posOf(b)[1]) / 2 - 10}
                          textAnchor="middle"
                          fontSize="20"
                          fill="#0f172a"
                          pointerEvents="none"
                        >
                          {rt.distance_km}km · {rt.days}天
                        </text>
                      )}
                    </g>
                  );
                })}

              {/* 事件节点 */}
              {layers.events &&
                state.events
                  .filter((e) => e.location_id && (!reader || !e.hidden))
                  .map((e) => {
                    const l = locById.get(e.location_id!);
                    if (!l) return null;
                    return (
                      <g
                        key={`ev-${e.id}`}
                        className="cursor-pointer"
                        onClick={(ev) => {
                          ev.stopPropagation();
                          setSel({ type: 'event', id: e.id });
                        }}
                      >
                        <circle cx={posOf(l)[0] + 16} cy={posOf(l)[1] - 16} r={9} fill="#c58a3d" fillOpacity={0.85} />
                        <text x={posOf(l)[0] + 16} y={posOf(l)[1] - 12} textAnchor="middle" fontSize="13" fill="#fff">
                          !
                        </text>
                      </g>
                    );
                  })}

              {/* 地点 */}
              {layers.locations &&
                locations.map((l) => {
                  const [x, y] = posOf(l);
                  const c = controlOf('location', l.id);
                  const color = c ? facById.get(c.faction_id)?.color || '#8a6417' : 'rgba(15,23,42,0.35)';
                  const isSel = sel?.type === 'location' && sel.id === l.id;
                  const pickedForLink = linking?.includes(l.id);
                  return (
                    <g
                      key={l.id}
                      className={cn('cursor-pointer', canEdit && !l.locked && !linking && !drawing && 'cursor-grab')}
                      onPointerDown={(e) => onLocationPointerDown(e, l)}
                      onClick={(e) => {
                        e.stopPropagation();
                        clickLocation(l.id);
                      }}
                    >
                      {isSel && <circle cx={x} cy={y} r={20} fill={color} fillOpacity={0.14} />}
                      <circle
                        cx={x}
                        cy={y}
                        r={l.kind === 'capital' ? 11 : l.kind === 'secret' ? 7 : 9}
                        fill={l.hidden && !reader ? '#fff' : color}
                        stroke={pickedForLink ? '#8a6417' : color}
                        strokeWidth={pickedForLink ? 3.5 : 2}
                        strokeDasharray={l.hidden && !reader ? '3 3' : c?.control === 'disputed' ? '4 3' : undefined}
                      />
                      <text x={x} y={y + 26} textAnchor="middle" fontSize="20" fill="rgba(15,23,42,0.72)" pointerEvents="none">
                        {l.name}
                      </text>
                    </g>
                  );
                })}

              {!locations.length && !regions.length && (
                <text x={MAP_SPAN / 2} y={MAP_SPAN / 2} textAnchor="middle" fontSize="26" fill="rgba(15,23,42,0.28)">
                  还没有地点 · 点上方「地点」添加，或从设定生成草稿
                </text>
              )}
            </svg>
          </div>

          {/* 底部时间轴 */}
          <div className="border-t border-ink-900/[0.06] px-4 py-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-[10px] text-ink-500">
                <span className="num rounded-full bg-ink-900/[0.05] px-1.5 py-0.5 text-[9.5px] text-ink-700">第 {atChapter} 章</span>
                {state.chapterCount > 0 ? `共 ${state.chapterCount} 章` : '还没有章节'}
                {focusFaction && <span className="text-[9.5px] text-[#8a6417]">· 已筛选 {facById.get(focusFaction)?.name}</span>}
              </span>
              <span className="text-[9px] text-ink-400">
                当前时点 {activeControls.length} 条控制生效
              </span>
            </div>
            <input
              type="range"
              min={1}
              max={Math.max(1, state.chapterCount)}
              value={Math.min(atChapter, Math.max(1, state.chapterCount))}
              onChange={(e) => setAtChapter(Number(e.target.value))}
              className="mt-2 w-full accent-[#0f172a]"
              aria-label="时间轴：切换章节看势力控制变化"
            />
          </div>
        </Card>

        {/* ── 右侧属性面板 ─────────────────────────────────────── */}
        <Card className="!p-0 overflow-hidden max-lg:order-3">
          <div className="flex items-center justify-between border-b border-ink-900/[0.06] px-3.5 py-2.5">
            <p className="text-[11px] font-semibold text-ink-900">
              {selLocation
                ? '地点'
                : selRegion
                  ? '区域'
                  : selRoute
                    ? '路线'
                    : selFaction
                      ? '势力'
                      : selEvent
                        ? '事件'
                        : '属性'}
            </p>
            {sel && (
              <button onClick={() => setSel(null)} className="text-ink-400 hover:text-ink-800" aria-label="关闭">
                <X size={12} />
              </button>
            )}
          </div>
          <div className="max-h-[560px] overflow-y-auto p-3.5">
            {!sel && <InspectorOverview data={data} atChapter={atChapter} onPick={setSel} />}
            {selLocation && (
              <LocationEditor
                key={selLocation.id}
                workId={work.id}
                mapId={map.id}
                location={selLocation}
                chapters={chapters}
                regions={state.regions}
                factions={state.factions}
                controls={state.controls}
                events={state.events}
                atChapter={atChapter}
                canEdit={canEdit && !map.locked}
                onDeleted={() => setSel(null)}
              />
            )}
            {selRegion && (
              <RegionEditor
                key={selRegion.id}
                workId={work.id}
                mapId={map.id}
                region={selRegion}
                factions={state.factions}
                controls={state.controls}
                atChapter={atChapter}
                canEdit={canEdit && !map.locked}
                onDeleted={() => setSel(null)}
              />
            )}
            {selRoute && (
              <RouteEditor
                key={selRoute.id}
                workId={work.id}
                mapId={map.id}
                route={selRoute}
                from={state.locations.find((l) => l.id === selRoute.from_id)}
                to={state.locations.find((l) => l.id === selRoute.to_id)}
                canEdit={canEdit && !map.locked}
                onDeleted={() => setSel(null)}
              />
            )}
            {selFaction && (
              <FactionEditor
                key={selFaction.id}
                workId={work.id}
                faction={selFaction}
                factions={state.factions}
                controls={state.controls}
                relations={state.relations}
                locations={state.locations}
                regions={state.regions}
                events={state.events}
                chapters={chapters}
                atChapter={atChapter}
                canEdit={canEdit}
                onDeleted={() => setSel(null)}
              />
            )}
            {selEvent && (
              <EventEditor
                key={selEvent.id}
                workId={work.id}
                mapId={map.id}
                event={selEvent}
                factions={state.factions}
                locations={state.locations}
                canEdit={canEdit}
                onDeleted={() => setSel(null)}
              />
            )}
          </div>
        </Card>
      </div>

      {/* ── 一致性检查 ────────────────────────────────────────── */}
      {showChecks && (
        <Card>
          <SectionHeading
            title="地图一致性检查"
            desc="纯规则计算，不消耗积分：空间、行程、控制权、事件因果、权限可见性。发现问题只提示，不会自动改你的设定。"
            action={<Badge tone={errors ? 'red' : 'green'}>{errors ? `${errors} 个阻断` : '无阻断问题'}</Badge>}
          />
          {!checks.length ? (
            <p className="rounded-xl border border-ink-900/[0.07] bg-white/60 px-3 py-3 text-[10.5px] text-ink-500">
              没有发现问题。随着地点和势力控制变多，再回来检查一次。
            </p>
          ) : (
            <div className="grid gap-1.5">
              {checks.map((c, i) => (
                <button
                  key={`${c.code}-${i}`}
                  onClick={() => c.target && setSel({ type: c.target.type as any, id: c.target.id })}
                  className="flex items-start gap-2 rounded-lg border border-ink-900/[0.07] bg-white/60 px-3 py-2 text-left transition hover:bg-white"
                >
                  <span
                    className={cn(
                      'mt-0.5 shrink-0 rounded-full px-1.5 py-0.5 text-[8.5px]',
                      c.level === 'error' ? 'bg-seal-50 text-seal-600' : c.level === 'warn' ? 'bg-[#fbf3e4] text-[#8a6417]' : 'bg-ink-900/[0.05] text-ink-500'
                    )}
                  >
                    {c.level === 'error' ? '阻断' : c.level === 'warn' ? '提醒' : '提示'}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[10.5px] font-medium text-ink-800">{c.title}</span>
                    <span className="mt-0.5 block text-[9.5px] leading-relaxed text-ink-500">{c.detail}</span>
                  </span>
                </button>
              ))}
            </div>
          )}
        </Card>
      )}

      {/* 其他地图 + 新建 */}
      <Card className="!p-3.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[10px] font-medium text-ink-600">全部地图</span>
          {state.maps.map((m) => (
            <span
              key={m.id}
              className={cn(
                'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[9.5px]',
                m.id === map.id ? 'bg-ink-900 text-white' : 'bg-ink-900/[0.05] text-ink-600'
              )}
            >
              {LEVEL_ICON[m.level]}·{m.title}
              {m.status === 'candidate' && <span className="opacity-70">候选</span>}
            </span>
          ))}
          {canEdit && (
            <div className="ml-auto flex flex-wrap items-center gap-1">
              {MAP_LEVELS.map((l) => (
                <button key={l.key} onClick={() => createMap(l.key)} disabled={pending} className="btn-ghost !px-2 !py-1 !text-[9.5px]" title={l.desc}>
                  <Plus size={9} /> {LEVEL_ICON[l.key]}
                </button>
              ))}
              <button onClick={genDraft} disabled={pending} className="btn-ghost !px-2 !py-1 !text-[9.5px]">
                {pending ? <Loader2 size={9} className="animate-spin" /> : <Sparkles size={9} />} 从设定生成
              </button>
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}

// ── 未选中时的总览 ──────────────────────────────────────────────────
function InspectorOverview({
  data,
  atChapter,
  onPick,
}: {
  data: WorkspaceData;
  atChapter: number;
  onPick: (s: Selection) => void;
}) {
  const { map } = data;
  const active = controlsAt(map.controls, atChapter);
  return (
    <div className="space-y-3">
      <p className="text-[10px] leading-relaxed text-ink-500">
        点画布上的地点/区域/路线，或在左侧选一个势力，这里显示它的设定、关联章节与当前控制方。
      </p>
      <div className="grid grid-cols-2 gap-1.5">
        {[
          { label: '地点', value: map.locations.length, type: 'location' as const, id: map.locations[0]?.id },
          { label: '区域', value: map.regions.length, type: 'region' as const, id: map.regions[0]?.id },
          { label: '路线', value: map.routes.length, type: 'route' as const, id: map.routes[0]?.id },
          { label: '事件', value: map.events.length, type: 'event' as const, id: map.events[0]?.id },
        ].map((s) => (
          <button
            key={s.label}
            disabled={!s.id}
            onClick={() => s.id && onPick({ type: s.type, id: s.id })}
            className="rounded-lg border border-ink-900/[0.07] bg-white/60 px-2.5 py-2 text-left transition hover:bg-white disabled:opacity-50"
          >
            <p className="num text-[15px] font-light text-ink-900">{s.value}</p>
            <p className="text-[9px] text-ink-400">{s.label}</p>
          </button>
        ))}
      </div>

      <div>
        <p className="mb-1.5 text-[9.5px] font-semibold text-ink-600">第 {atChapter} 章的控制格局</p>
        {!active.length && <p className="text-[9.5px] text-ink-400">这个时点还没有控制记录。</p>}
        <div className="space-y-1">
          {active.slice(0, 8).map((c) => {
            const f = map.factions.find((x) => x.id === c.faction_id);
            const t =
              c.target_type === 'region'
                ? map.regions.find((r) => r.id === c.target_id)?.name
                : map.locations.find((l) => l.id === c.target_id)?.name;
            return (
              <div key={c.id} className="flex items-center gap-1.5 text-[9.5px]">
                <span className="h-2 w-2 shrink-0 rounded-sm" style={{ background: f?.color || '#8a6417' }} />
                <span className="truncate text-ink-700">{f?.name || '未知势力'}</span>
                <span className="text-ink-400">·</span>
                <span className="truncate text-ink-500">{t || '—'}</span>
                <span className="ml-auto shrink-0 text-ink-400">{CONTROL_LABEL[c.control] || c.control}</span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// ── 地点编辑 ────────────────────────────────────────────────────────
function LocationEditor({
  workId,
  mapId,
  location,
  chapters,
  regions,
  factions,
  controls,
  events,
  atChapter,
  canEdit,
  onDeleted,
}: {
  workId: number;
  mapId: number;
  location: MapLocation;
  chapters: WorkspaceData['chapters'];
  regions: MapRegion[];
  factions: Faction[];
  controls: FactionControl[];
  events: MapEvent[];
  atChapter: number;
  canEdit: boolean;
  onDeleted: () => void;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [pending, start] = useTransition();
  const [f, setF] = useState({
    name: location.name,
    kind: location.kind,
    status: location.status,
    chapterId: location.chapter_id ?? 0,
    regionId: location.region_id ?? 0,
    description: location.description,
    hidden: !!location.hidden,
  });

  const save = () =>
    start(async () => {
      const res = await saveLocationAction(workId, {
        id: location.id,
        mapId,
        name: f.name,
        kind: f.kind as LocationKind,
        status: f.status,
        chapterId: f.chapterId || null,
        regionId: f.regionId || null,
        description: f.description,
        hidden: f.hidden,
      });
      if (res.ok) {
        toast('地点已保存', 'success');
        router.refresh();
      } else toast(res.error || '保存失败', 'error');
    });

  const mine = controls.filter((c) => c.target_type === 'location' && c.target_id === location.id);
  const now = controlsAt(controls, atChapter).filter((c) => c.target_type === 'location' && c.target_id === location.id);
  const locEvents = events.filter((e) => e.location_id === location.id);

  return (
    <div className="space-y-2.5">
      <Field label="名称">
        <input className={inputCls} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} disabled={!canEdit} />
      </Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label="类型">
          <select className={inputCls} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as LocationKind })} disabled={!canEdit}>
            {LOCATION_KINDS.map((k) => (
              <option key={k.key} value={k.key}>
                {k.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="状态">
          <select className={inputCls} value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })} disabled={!canEdit}>
            {Object.entries(LOCATION_STATUS_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <Field label="首次出现章节" hint="关联后可以从地图点回原文">
        <select className={inputCls} value={String(f.chapterId)} onChange={(e) => setF({ ...f, chapterId: Number(e.target.value) })} disabled={!canEdit}>
          <option value="0">未关联</option>
          {chapters.map((c) => (
            <option key={c.id} value={c.id}>
              第 {c.idx} 章 · {c.title}
            </option>
          ))}
        </select>
      </Field>
      <Field label="所属区域">
        <select className={inputCls} value={String(f.regionId)} onChange={(e) => setF({ ...f, regionId: Number(e.target.value) })} disabled={!canEdit}>
          <option value="0">不属于任何区域</option>
          {regions.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </select>
      </Field>
      <Field label="描述">
        <textarea
          className={cn(inputCls, 'min-h-[64px] resize-y leading-relaxed')}
          value={f.description}
          onChange={(e) => setF({ ...f, description: e.target.value })}
          disabled={!canEdit}
          placeholder="地形、气候、城内格局、进出条件…"
        />
      </Field>
      <label className="flex items-center gap-1.5 text-[10px] text-ink-600">
        <input type="checkbox" checked={f.hidden} onChange={(e) => setF({ ...f, hidden: e.target.checked })} disabled={!canEdit} />
        秘密地点（读者视图隐藏）
      </label>

      {now.length > 0 && (
        <div className="rounded-lg bg-ink-900/[0.03] px-2.5 py-2">
          <p className="text-[9px] font-semibold text-ink-600">第 {atChapter} 章控制方</p>
          {now.map((c) => {
            const fac = factions.find((x) => x.id === c.faction_id);
            return (
              <p key={c.id} className="mt-0.5 flex items-center gap-1 text-[9.5px] text-ink-600">
                <span className="h-1.5 w-1.5 rounded-sm" style={{ background: fac?.color }} />
                {fac?.name} · {CONTROL_LABEL[c.control]} · 强度 {c.strength}
              </p>
            );
          })}
        </div>
      )}

      {mine.length > 0 && (
        <div>
          <p className="mb-1 text-[9px] font-semibold text-ink-600">控制历史</p>
          <div className="space-y-0.5">
            {mine.map((c) => {
              const fac = factions.find((x) => x.id === c.faction_id);
              return (
                <p key={c.id} className="text-[9px] text-ink-500">
                  第 {c.from_chapter_idx}
                  {c.to_chapter_idx ? `–${c.to_chapter_idx}` : ' 章起'} · {fac?.name} · {CONTROL_LABEL[c.control]}
                  {c.evidence ? ` · ${c.evidence}` : ' · 无证据'}
                </p>
              );
            })}
          </div>
        </div>
      )}

      {locEvents.length > 0 && (
        <div>
          <p className="mb-1 text-[9px] font-semibold text-ink-600">发生的事件</p>
          {locEvents.map((e) => (
            <p key={e.id} className="text-[9px] text-ink-500">
              {e.chapter_idx ? `第 ${e.chapter_idx} 章 · ` : ''}
              {EVENT_KIND_LABEL[e.kind] || e.kind} · {e.title}
            </p>
          ))}
        </div>
      )}

      <div className="flex items-center gap-1.5 border-t border-ink-900/[0.06] pt-2.5">
        {canEdit && (
          <button onClick={save} disabled={pending} className="btn-primary !px-2.5 !py-1 !text-[10px]">
            {pending ? <Loader2 size={10} className="animate-spin" /> : <Check size={10} />} 保存
          </button>
        )}
        {location.chapter_id && (
          <Link href={`/app/works/${workId}/chapters/${location.chapter_id}`} className="btn-ghost !px-2 !py-1 !text-[9.5px]">
            打开章节 <ArrowRight size={9} />
          </Link>
        )}
        {canEdit && (
          <ConfirmButton
            onConfirm={() =>
              start(async () => {
                const res = await deleteLocationAction(workId, location.id);
                if (res.ok) {
                  toast('地点已删除', 'success');
                  onDeleted();
                  router.refresh();
                } else toast(res.error || '删除失败', 'error');
              })
            }
            confirmText="删除？"
            title="删除这个地点？"
            desc="连着它的路线与该地点的控制记录会一起删除。"
            className="ml-auto text-[9.5px] text-ink-400 hover:text-seal-500"
          >
            <Trash2 size={10} />
          </ConfirmButton>
        )}
      </div>
    </div>
  );
}

// ── 区域编辑 ────────────────────────────────────────────────────────
function RegionEditor({
  workId,
  mapId,
  region,
  factions,
  controls,
  atChapter: _atChapter,
  canEdit,
  onDeleted,
}: {
  workId: number;
  mapId: number;
  region: MapRegion;
  factions: Faction[];
  controls: FactionControl[];
  atChapter: number;
  canEdit: boolean;
  onDeleted: () => void;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [pending, start] = useTransition();
  const [f, setF] = useState({
    name: region.name,
    terrain: region.terrain,
    climate: region.climate,
    resources: region.resources,
    safety: region.safety,
    hidden: !!region.hidden,
  });
  const [ctrl, setCtrl] = useState({ factionId: factions[0]?.id ?? 0, control: 'direct', strength: 50, from: 1, to: 0, evidence: '' });

  const save = () =>
    start(async () => {
      const res = await saveRegionAction(workId, {
        id: region.id,
        mapId,
        name: f.name,
        terrain: f.terrain,
        climate: f.climate,
        resources: f.resources,
        safety: f.safety,
        hidden: f.hidden,
      });
      if (res.ok) {
        toast('区域已保存', 'success');
        router.refresh();
      } else toast(res.error || '保存失败', 'error');
    });

  const addControl = () =>
    start(async () => {
      if (!ctrl.factionId) {
        toast('先建一个势力', 'error');
        return;
      }
      const res = await setControlAction(workId, {
        factionId: ctrl.factionId,
        targetType: 'region',
        targetId: region.id,
        control: ctrl.control as any,
        strength: ctrl.strength,
        fromChapterIdx: ctrl.from,
        toChapterIdx: ctrl.to || null,
        evidence: ctrl.evidence,
      });
      if (res.ok) {
        toast('控制变化已记录', 'success');
        router.refresh();
      } else toast(res.error || '记录失败', 'error');
    });

  const mine = controls.filter((c) => c.target_type === 'region' && c.target_id === region.id);

  return (
    <div className="space-y-2.5">
      <Field label="区域名称">
        <input className={inputCls} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} disabled={!canEdit} />
      </Field>
      <Field label="地形">
        <input className={inputCls} value={f.terrain} onChange={(e) => setF({ ...f, terrain: e.target.value })} disabled={!canEdit} placeholder="山脉 / 河谷 / 荒漠…" />
      </Field>
      <Field label="气候">
        <input className={inputCls} value={f.climate} onChange={(e) => setF({ ...f, climate: e.target.value })} disabled={!canEdit} />
      </Field>
      <Field label="资源">
        <input className={inputCls} value={f.resources} onChange={(e) => setF({ ...f, resources: e.target.value })} disabled={!canEdit} placeholder="灵石矿 / 粮仓 / 盐场…" />
      </Field>
      <Field label={`安全等级 ${f.safety}/5`}>
        <input type="range" min={1} max={5} value={f.safety} onChange={(e) => setF({ ...f, safety: Number(e.target.value) })} disabled={!canEdit} className="mt-1 w-full" />
      </Field>
      <label className="flex items-center gap-1.5 text-[10px] text-ink-600">
        <input type="checkbox" checked={f.hidden} onChange={(e) => setF({ ...f, hidden: e.target.checked })} disabled={!canEdit} />
        秘密区域
      </label>

      {canEdit && (
        <button onClick={save} disabled={pending} className="btn-primary !px-2.5 !py-1 !text-[10px]">
          {pending ? <Loader2 size={10} className="animate-spin" /> : <Check size={10} />} 保存
        </button>
      )}

      <div className="rounded-lg border border-ink-900/[0.07] p-2">
        <p className="text-[9px] font-semibold text-ink-600">控制变化</p>
        {!mine.length && <p className="mt-0.5 text-[9px] text-ink-400">还没有势力控制这里。</p>}
        <div className="mt-1 space-y-0.5">
          {mine.map((c) => {
            const fac = factions.find((x) => x.id === c.faction_id);
            return (
              <p key={c.id} className="flex items-center gap-1 text-[9px] text-ink-500">
                <span className="h-1.5 w-1.5 shrink-0 rounded-sm" style={{ background: fac?.color }} />
                <span className="truncate">{fac?.name}</span>
                <span className="text-ink-400">
                  第 {c.from_chapter_idx}
                  {c.to_chapter_idx ? `–${c.to_chapter_idx}` : ' 起'} · {CONTROL_LABEL[c.control]}
                </span>
                {canEdit && (
                  <ConfirmButton
                    onConfirm={() =>
                      start(async () => {
                        const res = await deleteControlAction(workId, c.id);
                        if (res.ok) router.refresh();
                        else toast(res.error || '删除失败', 'error');
                      })
                    }
                    confirmText="删？"
                    title="删除这条控制记录？"
                    desc="删除后该时点会显示为无控制方。"
                    className="ml-auto text-ink-300 hover:text-seal-500"
                  >
                    <Trash2 size={8} />
                  </ConfirmButton>
                )}
              </p>
            );
          })}
        </div>

        {canEdit && (
          <div className="mt-2 space-y-1.5 border-t border-ink-900/[0.06] pt-2">
            <div className="grid grid-cols-2 gap-1.5">
              <select className={cn(inputCls, '!mt-0 !text-[10px]')} value={ctrl.factionId} onChange={(e) => setCtrl({ ...ctrl, factionId: Number(e.target.value) })}>
                {!factions.length && <option value={0}>无势力</option>}
                {factions.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </select>
              <select className={cn(inputCls, '!mt-0 !text-[10px]')} value={ctrl.control} onChange={(e) => setCtrl({ ...ctrl, control: e.target.value })}>
                {CONTROL_TYPES.map((c) => (
                  <option key={c.key} value={c.key}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <input
                type="number"
                min={1}
                className={cn(inputCls, '!mt-0 !text-[10px]')}
                value={ctrl.from}
                onChange={(e) => setCtrl({ ...ctrl, from: Number(e.target.value) })}
                placeholder="起始章"
              />
              <input
                type="number"
                min={0}
                className={cn(inputCls, '!mt-0 !text-[10px]')}
                value={ctrl.to || ''}
                onChange={(e) => setCtrl({ ...ctrl, to: Number(e.target.value) })}
                placeholder="结束章（空=至今）"
              />
            </div>
            <input
              className={cn(inputCls, '!mt-0 !text-[10px]')}
              value={ctrl.evidence}
              onChange={(e) => setCtrl({ ...ctrl, evidence: e.target.value })}
              placeholder="证据：哪一章发生了什么"
            />
            <button onClick={addControl} disabled={pending} className="btn-secondary !w-full !py-1 !text-[10px]">
              <Plus size={9} /> 记录这次控制
            </button>
          </div>
        )}
      </div>

      {canEdit && (
        <ConfirmButton
          onConfirm={() =>
            start(async () => {
              const res = await deleteRegionAction(workId, region.id);
              if (res.ok) {
                toast('区域已删除', 'success');
                onDeleted();
                router.refresh();
              } else toast(res.error || '删除失败', 'error');
            })
          }
          confirmText="删除？"
          title="删除这个区域？"
          desc="区域内地点不会被删除，只是不再归属本区域。"
          className="inline-flex items-center gap-1 text-[9.5px] text-ink-400 hover:text-seal-500"
        >
          <Trash2 size={10} /> 删除区域
        </ConfirmButton>
      )}
    </div>
  );
}

// ── 路线编辑 ────────────────────────────────────────────────────────
function RouteEditor({
  workId,
  mapId,
  route,
  from,
  to,
  canEdit,
  onDeleted,
}: {
  workId: number;
  mapId: number;
  route: MapRoute;
  from?: MapLocation;
  to?: MapLocation;
  canEdit: boolean;
  onDeleted: () => void;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [pending, start] = useTransition();
  const [f, setF] = useState({
    distanceKm: route.distance_km,
    days: route.days,
    transport: route.transport,
    danger: route.danger,
    open: !!route.open,
    hidden: !!route.hidden,
    note: route.note,
  });

  const save = () =>
    start(async () => {
      const res = await saveRouteAction(workId, {
        id: route.id,
        mapId,
        fromId: route.from_id,
        toId: route.to_id,
        distanceKm: f.distanceKm,
        days: f.days,
        transport: f.transport,
        danger: f.danger,
        open: f.open,
        hidden: f.hidden,
        note: f.note,
      });
      if (res.ok) {
        toast('路线已保存', 'success');
        router.refresh();
      } else toast(res.error || '保存失败', 'error');
    });

  const speed = f.days > 0 ? Math.round(f.distanceKm / f.days) : 0;

  return (
    <div className="space-y-2.5">
      <p className="text-[10.5px] font-medium text-ink-800">
        {from?.name || '?'} <span className="text-ink-400">→</span> {to?.name || '?'}
      </p>
      <div className="grid grid-cols-2 gap-2">
        <Field label="距离（公里）">
          <input type="number" min={0} className={inputCls} value={f.distanceKm} onChange={(e) => setF({ ...f, distanceKm: Number(e.target.value) })} disabled={!canEdit} />
        </Field>
        <Field label="耗时（天）">
          <input type="number" min={0} step={0.5} className={inputCls} value={f.days} onChange={(e) => setF({ ...f, days: Number(e.target.value) })} disabled={!canEdit} />
        </Field>
      </div>
      {speed > 0 && (
        <p className={cn('text-[9px]', speed > 800 ? 'text-seal-600' : 'text-ink-400')}>
          约 {speed} 公里/天{speed > 800 ? ' · 超出常理，正文赶路时间会对不上' : ''}
        </p>
      )}
      <Field label="交通方式">
        <input className={inputCls} value={f.transport} onChange={(e) => setF({ ...f, transport: e.target.value })} disabled={!canEdit} placeholder="步行 / 马车 / 飞行 / 传送阵" />
      </Field>
      <Field label={`危险等级 ${f.danger}/5`}>
        <input type="range" min={1} max={5} value={f.danger} onChange={(e) => setF({ ...f, danger: Number(e.target.value) })} disabled={!canEdit} className="mt-1 w-full" />
      </Field>
      <Field label="备注">
        <input className={inputCls} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} disabled={!canEdit} placeholder="需过检查站 / 冬季封路…" />
      </Field>
      <div className="flex gap-3">
        <label className="flex items-center gap-1.5 text-[10px] text-ink-600">
          <input type="checkbox" checked={f.open} onChange={(e) => setF({ ...f, open: e.target.checked })} disabled={!canEdit} /> 开放通行
        </label>
        <label className="flex items-center gap-1.5 text-[10px] text-ink-600">
          <input type="checkbox" checked={f.hidden} onChange={(e) => setF({ ...f, hidden: e.target.checked })} disabled={!canEdit} /> 秘密路线
        </label>
      </div>
      <div className="flex items-center gap-1.5 border-t border-ink-900/[0.06] pt-2.5">
        {canEdit && (
          <button onClick={save} disabled={pending} className="btn-primary !px-2.5 !py-1 !text-[10px]">
            {pending ? <Loader2 size={10} className="animate-spin" /> : <Check size={10} />} 保存
          </button>
        )}
        {canEdit && (
          <ConfirmButton
            onConfirm={() =>
              start(async () => {
                const res = await deleteRouteAction(workId, route.id);
                if (res.ok) {
                  toast('路线已删除', 'success');
                  onDeleted();
                  router.refresh();
                } else toast(res.error || '删除失败', 'error');
              })
            }
            confirmText="删除？"
            title="删除这条路线？"
            desc="地点本身不会被删除。"
            className="ml-auto text-[9.5px] text-ink-400 hover:text-seal-500"
          >
            <Trash2 size={10} />
          </ConfirmButton>
        )}
      </div>
    </div>
  );
}

// ── 势力面板 ────────────────────────────────────────────────────────
function FactionEditor({
  workId,
  faction,
  factions,
  controls,
  relations,
  locations,
  regions,
  events,
  chapters,
  atChapter,
  canEdit,
  onDeleted,
}: {
  workId: number;
  faction: Faction;
  factions: Faction[];
  controls: FactionControl[];
  relations: WorkspaceData['map']['relations'];
  locations: MapLocation[];
  regions: MapRegion[];
  events: MapEvent[];
  chapters: WorkspaceData['chapters'];
  atChapter: number;
  canEdit: boolean;
  onDeleted: () => void;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [pending, start] = useTransition();
  const [f, setF] = useState({
    name: faction.name,
    kind: faction.kind,
    color: faction.color,
    publicGoal: faction.public_goal,
    secretGoal: faction.secret_goal,
    resources: faction.resources,
    status: faction.status,
    strength: faction.strength,
    firstChapterIdx: faction.first_chapter_idx ?? 0,
    hidden: !!faction.hidden,
  });
  const [rel, setRel] = useState({ bId: factions.find((x) => x.id !== faction.id)?.id ?? 0, relation: 'enemy' });

  const save = () =>
    start(async () => {
      const res = await saveFactionAction(workId, {
        id: faction.id,
        name: f.name,
        kind: f.kind,
        color: f.color,
        publicGoal: f.publicGoal,
        secretGoal: f.secretGoal,
        resources: f.resources,
        status: f.status as FactionStatus,
        strength: f.strength,
        firstChapterIdx: f.firstChapterIdx || null,
        hidden: f.hidden,
      });
      if (res.ok) {
        toast('势力已保存', 'success');
        router.refresh();
      } else toast(res.error || '保存失败', 'error');
    });

  const addRel = () =>
    start(async () => {
      if (!rel.bId) {
        toast('先建第二个势力', 'error');
        return;
      }
      const res = await setRelationAction(workId, { aId: faction.id, bId: rel.bId, relation: rel.relation as FactionRelation });
      if (res.ok) {
        toast('关系已记录', 'success');
        router.refresh();
      } else toast(res.error || '记录失败', 'error');
    });

  const mine = controls.filter((c) => c.faction_id === faction.id);
  const now = controlsAt(controls, atChapter).filter((c) => c.faction_id === faction.id);
  const myEvents = events.filter((e) => e.faction_id === faction.id);
  const nameOf = (c: FactionControl) =>
    c.target_type === 'region' ? regions.find((r) => r.id === c.target_id)?.name : locations.find((l) => l.id === c.target_id)?.name;

  return (
    <div className="space-y-2.5">
      <div className="flex items-center gap-2">
        <span className="h-3 w-3 rounded-sm" style={{ background: f.color }} />
        <p className="text-[11.5px] font-semibold text-ink-900">{faction.name}</p>
        <Badge tone="default" className="!text-[9px]">
          {FACTION_KIND_LABEL[faction.kind] || faction.kind}
        </Badge>
        <Badge tone={faction.status === 'war' ? 'red' : faction.status === 'expanding' ? 'green' : 'default'} className="!text-[9px]">
          {FACTION_STATUS_LABEL[faction.status as FactionStatus] || faction.status}
        </Badge>
      </div>

      <Field label="名称">
        <input className={inputCls} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} disabled={!canEdit} />
      </Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label="类型">
          <select className={inputCls} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })} disabled={!canEdit}>
            {FACTION_KINDS.map((k) => (
              <option key={k.key} value={k.key}>
                {k.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="标识色">
          <input type="color" className={cn(inputCls, '!py-1')} value={f.color} onChange={(e) => setF({ ...f, color: e.target.value })} disabled={!canEdit} />
        </Field>
      </div>
      <Field label="状态">
        <select className={inputCls} value={f.status} onChange={(e) => setF({ ...f, status: e.target.value as FactionStatus })} disabled={!canEdit}>
          {Object.entries(FACTION_STATUS_LABEL).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </Field>
      <Field label={`组织能力 ${f.strength}/100`}>
        <input type="range" min={0} max={100} value={f.strength} onChange={(e) => setF({ ...f, strength: Number(e.target.value) })} disabled={!canEdit} className="mt-1 w-full" />
      </Field>
      <Field label="公开目标">
        <textarea className={cn(inputCls, 'min-h-[48px] resize-y')} value={f.publicGoal} onChange={(e) => setF({ ...f, publicGoal: e.target.value })} disabled={!canEdit} />
      </Field>
      <Field label="秘密目标" hint="读者视图不会显示">
        <textarea className={cn(inputCls, 'min-h-[48px] resize-y')} value={f.secretGoal} onChange={(e) => setF({ ...f, secretGoal: e.target.value })} disabled={!canEdit} />
      </Field>
      <Field label="资源">
        <input className={inputCls} value={f.resources} onChange={(e) => setF({ ...f, resources: e.target.value })} disabled={!canEdit} placeholder="灵石矿脉 / 三千铁骑…" />
      </Field>
      <Field label="首次出场章节">
        <select className={inputCls} value={String(f.firstChapterIdx)} onChange={(e) => setF({ ...f, firstChapterIdx: Number(e.target.value) })} disabled={!canEdit}>
          <option value="0">未记录</option>
          {chapters.map((c) => (
            <option key={c.id} value={c.idx}>
              第 {c.idx} 章
            </option>
          ))}
        </select>
      </Field>
      <label className="flex items-center gap-1.5 text-[10px] text-ink-600">
        <input type="checkbox" checked={f.hidden} onChange={(e) => setF({ ...f, hidden: e.target.checked })} disabled={!canEdit} />
        未公开势力（读者视图隐藏）
      </label>

      {canEdit && (
        <button onClick={save} disabled={pending} className="btn-primary !px-2.5 !py-1 !text-[10px]">
          {pending ? <Loader2 size={10} className="animate-spin" /> : <Check size={10} />} 保存
        </button>
      )}

      <div className="rounded-lg border border-ink-900/[0.07] p-2">
        <p className="text-[9px] font-semibold text-ink-600">领地控制 · 第 {atChapter} 章生效 {now.length} 处</p>
        {!mine.length && <p className="mt-0.5 text-[9px] text-ink-400">还没有控制记录。在区域面板里给它分配控制范围。</p>}
        <div className="mt-1 space-y-0.5">
          {mine.map((c) => (
            <p key={c.id} className="flex items-center gap-1 text-[9px] text-ink-500">
              <span className="truncate text-ink-700">{nameOf(c) || '—'}</span>
              <span className="text-ink-400">
                第 {c.from_chapter_idx}
                {c.to_chapter_idx ? `–${c.to_chapter_idx}` : ' 起'} · {CONTROL_LABEL[c.control]}
              </span>
              {canEdit && (
                <ConfirmButton
                  onConfirm={() =>
                    start(async () => {
                      const res = await deleteControlAction(workId, c.id);
                      if (res.ok) router.refresh();
                      else toast(res.error || '删除失败', 'error');
                    })
                  }
                  confirmText="删？"
                  title="删除这条控制记录？"
                  desc="删除后该时点会显示为无控制方。"
                  className="ml-auto text-ink-300 hover:text-seal-500"
                >
                  <Trash2 size={8} />
                </ConfirmButton>
              )}
            </p>
          ))}
        </div>
      </div>

      <div className="rounded-lg border border-ink-900/[0.07] p-2">
        <p className="text-[9px] font-semibold text-ink-600">势力关系</p>
        <div className="mt-1 space-y-0.5">
          {relations
            .filter((r) => r.a_id === faction.id || r.b_id === faction.id)
            .map((r) => {
              const other = factions.find((x) => x.id === (r.a_id === faction.id ? r.b_id : r.a_id));
              return (
                <p key={r.id} className="text-[9px] text-ink-500">
                  {other?.name} · {RELATION_LABEL[r.relation as FactionRelation] || r.relation}
                  {r.note ? ` · ${r.note}` : ''}
                </p>
              );
            })}
          {!relations.some((r) => r.a_id === faction.id || r.b_id === faction.id) && (
            <p className="text-[9px] text-ink-400">还没有记录与其他势力的关系。</p>
          )}
        </div>
        {canEdit && factions.length > 1 && (
          <div className="mt-1.5 flex gap-1.5 border-t border-ink-900/[0.06] pt-1.5">
            <select className={cn(inputCls, '!mt-0 !text-[10px]')} value={rel.bId} onChange={(e) => setRel({ ...rel, bId: Number(e.target.value) })}>
              {factions
                .filter((x) => x.id !== faction.id)
                .map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
            </select>
            <select className={cn(inputCls, '!mt-0 !text-[10px]')} value={rel.relation} onChange={(e) => setRel({ ...rel, relation: e.target.value })}>
              {(Object.keys(RELATION_LABEL) as FactionRelation[]).map((k) => (
                <option key={k} value={k}>
                  {RELATION_LABEL[k]}
                </option>
              ))}
            </select>
            <button onClick={addRel} disabled={pending} className="btn-secondary shrink-0 !px-2 !py-1 !text-[9.5px]">
              记录
            </button>
          </div>
        )}
      </div>

      {myEvents.length > 0 && (
        <div>
          <p className="mb-1 text-[9px] font-semibold text-ink-600">行动记录</p>
          {myEvents.slice(-6).map((e) => (
            <p key={e.id} className="text-[9px] text-ink-500">
              {e.chapter_idx ? `第 ${e.chapter_idx} 章 · ` : ''}
              {EVENT_KIND_LABEL[e.kind]} · {e.title}
            </p>
          ))}
        </div>
      )}

      {canEdit && (
        <ConfirmButton
          onConfirm={() =>
            start(async () => {
              const res = await deleteFactionAction(workId, faction.id);
              if (res.ok) {
                toast('势力已删除', 'success');
                onDeleted();
                router.refresh();
              } else toast(res.error || '删除失败', 'error');
            })
          }
          confirmText="删除？"
          title="删除这个势力？"
          desc="它的控制记录与关系会一起删除，地点和区域保留。"
          className="inline-flex items-center gap-1 text-[9.5px] text-ink-400 hover:text-seal-500"
        >
          <Trash2 size={10} /> 删除势力
        </ConfirmButton>
      )}
    </div>
  );
}

// ── 事件编辑 ────────────────────────────────────────────────────────
function EventEditor({
  workId,
  mapId,
  event,
  factions,
  locations,
  canEdit,
  onDeleted,
}: {
  workId: number;
  mapId: number;
  event: MapEvent;
  factions: Faction[];
  locations: MapLocation[];
  canEdit: boolean;
  onDeleted: () => void;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [pending, start] = useTransition();
  const [f, setF] = useState({
    title: event.title,
    kind: event.kind,
    chapterIdx: event.chapter_idx ?? 0,
    content: event.content,
    hidden: !!event.hidden,
  });

  const save = () =>
    start(async () => {
      const res = await saveEventAction(workId, {
        id: event.id,
        mapId,
        title: f.title,
        kind: f.kind,
        chapterIdx: f.chapterIdx || null,
        content: f.content,
        hidden: f.hidden,
      });
      if (res.ok) {
        toast('事件已保存', 'success');
        router.refresh();
      } else toast(res.error || '保存失败', 'error');
    });

  return (
    <div className="space-y-2.5">
      <Field label="事件标题">
        <input className={inputCls} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} disabled={!canEdit} />
      </Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label="类型">
          <select className={inputCls} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as any })} disabled={!canEdit}>
            {EVENT_KINDS.map((k) => (
              <option key={k.key} value={k.key}>
                {k.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="发生章节">
          <input type="number" min={0} className={inputCls} value={f.chapterIdx} onChange={(e) => setF({ ...f, chapterIdx: Number(e.target.value) })} disabled={!canEdit} />
        </Field>
      </div>
      <Field label="内容">
        <textarea className={cn(inputCls, 'min-h-[72px] resize-y leading-relaxed')} value={f.content} onChange={(e) => setF({ ...f, content: e.target.value })} disabled={!canEdit} />
      </Field>
      <label className="flex items-center gap-1.5 text-[10px] text-ink-600">
        <input type="checkbox" checked={f.hidden} onChange={(e) => setF({ ...f, hidden: e.target.checked })} disabled={!canEdit} />
        未公开事件
      </label>
      {event.faction_id && <p className="text-[9px] text-ink-400">涉及势力：{factions.find((x) => x.id === event.faction_id)?.name || '—'}</p>}
      {event.location_id && <p className="text-[9px] text-ink-400">发生地点：{locations.find((l) => l.id === event.location_id)?.name || '—'}</p>}
      <div className="flex items-center gap-1.5 border-t border-ink-900/[0.06] pt-2.5">
        {canEdit && (
          <button onClick={save} disabled={pending} className="btn-primary !px-2.5 !py-1 !text-[10px]">
            {pending ? <Loader2 size={10} className="animate-spin" /> : <Check size={10} />} 保存
          </button>
        )}
        {canEdit && (
          <ConfirmButton
            onConfirm={() =>
              start(async () => {
                const res = await deleteEventAction(workId, event.id);
                if (res.ok) {
                  toast('事件已删除', 'success');
                  onDeleted();
                  router.refresh();
                } else toast(res.error || '删除失败', 'error');
              })
            }
            confirmText="删除？"
            title="删除这个事件？"
            desc="引用它的控制记录会失去证据来源。"
            className="ml-auto text-[9.5px] text-ink-400 hover:text-seal-500"
          >
            <Trash2 size={10} />
          </ConfirmButton>
        )}
      </div>
    </div>
  );
}
