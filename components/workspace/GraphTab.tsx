'use client';

import { useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Compass,
  GitBranch,
  MapPin,
  Network,
  RotateCcw,
  Sparkles,
  Users,
  ChevronRight,
} from 'lucide-react';
import type { WorkspaceData } from '@/lib/workspace';
import type { CharacterCard } from '@/lib/types';
import { Badge, Card, EmptyState, SectionHeading } from '@/components/ui/primitives';
import { cn, parseJSON } from '@/lib/utils';

const W = 880;
const H = 520;

type GraphView = 'relation' | 'map';
type EdgeTone = 'ally' | 'foe' | 'mixed' | 'neutral' | 'place' | 'here';

interface GNode {
  id: string;
  label: string;
  kind: 'char' | 'place';
  tier?: 'lead' | 'support' | 'extra';
  radius: number;
  x: number;
  y: number;
  geo?: boolean;
}

interface GEdge {
  a: string;
  b: string;
  label: string;
  tone: EdgeTone;
}

interface CharInfo {
  id: string;
  name: string;
  tier: 'lead' | 'support' | 'extra';
  archetype: string;
  basic: string;
  state: string;
  links: { targetId: string; target: string; clause: string; tone: EdgeTone }[];
  places: string[];
  currentPlaces: string[];
}

interface PlaceInfo {
  name: string;
  geo: boolean;
  characters: string[];
  sources: { kind: string; text: string }[];
}

const TIER_LABEL: Record<string, string> = { lead: '主角 / 反派', support: '重要配角', extra: '龙套' };

const TIER_STYLE: Record<string, { fill: string; stroke: string; text: string }> = {
  lead: { fill: '#17171c', stroke: '#17171c', text: '#ffffff' },
  support: { fill: '#418a71', stroke: '#316e5b', text: '#ffffff' },
  extra: { fill: '#ffffff', stroke: '#c2c1c7', text: '#565560' },
};

const EDGE_COLOR: Record<EdgeTone, string> = {
  ally: '#418a71',
  foe: '#c9563a',
  mixed: '#b08b3e',
  neutral: '#9897a0',
  place: '#aeacb6',
  here: '#5fa68d',
};

const TONE_LABEL: Record<EdgeTone, string> = {
  ally: '亲近',
  foe: '对立',
  mixed: '复杂',
  neutral: '中立',
  place: '同域',
  here: '此刻所在',
};

const PLACE_SUFFIX = '坊市池府寺街城宫庄楼山河关桥巷门园殿塔岭渡镇村铺井店驿谷洲台局院阁';
const PLACE_RE = new RegExp(`[\\u4e00-\\u9fa5]{1,4}(?:${PLACE_SUFFIX.split('').join('|')})`, 'g');
const PLACE_PREFIX = new Set([
  '人', '在', '于', '从', '到', '往', '离', '回', '进', '出', '至', '过', '经', '访', '探',
  '守', '看', '查', '入', '居', '驻', '围', '护', '把', '那', '这', '全', '满', '一', '两',
  '三', '四', '五', '几', '每', '座', '该', '本', '的', '了', '又', '再', '便', '就', '仍',
  '还', '都', '也', '被', '将', '让', '使', '给', '向', '朝', '对', '自', '由', '沿', '顺',
  '靠', '挨', '距', '口', '间', '着', '夜', '准', '备', '跟', '同', '和', '与', '及', '或',
  '以', '须', '元',
]);
const PLACE_LONG_TAIL = new Set(['大', '小', '家', '新', '老', '东', '西', '南', '北', '中', '前', '后']);
const PLACE_STOP = new Set([
  '全城', '满城', '一城', '两城', '此城', '该城', '本城', '古城', '旧城', '内城', '外城',
  '大城', '小城', '城门', '山门', '东门', '西门', '南门', '北门', '大门', '后门', '前门',
  '街口', '路口', '井口', '河岸', '台子', '院子', '铺子', '店铺', '楼台', '山河',
]);

function trimPlace(raw: string): string {
  let name = raw;
  while (name.length > 2 && PLACE_PREFIX.has(name[0])) name = name.slice(1);
  return name;
}

function splitNested(name: string): string[] {
  const out = [name];
  for (let i = 1; i < name.length - 1; i++) {
    if (PLACE_SUFFIX.includes(name[i])) {
      const head = name.slice(0, i + 1);
      const tail = name.slice(i + 1);
      if (head.length >= 2 && tail.length >= 2 && PLACE_SUFFIX.includes(tail[tail.length - 1]) && !PLACE_PREFIX.has(tail[0])) {
        out.push(head, tail);
      }
    }
  }
  return out;
}

function extractPlaces(text: string): string[] {
  if (!text) return [];
  const plain = text
    .replace(/“[^”]*”/g, '，')
    .replace(/「[^」]*」/g, '，')
    .replace(/‘[^’]*’/g, '，')
    .replace(/(在|于|从|到|往|离|回|至|经|访|探|入|由|须|以|守|赴)/g, '，$1，');
  const found = new Set<string>();
  const matches = plain.match(PLACE_RE) || [];
  for (const raw of matches) {
    const cleaned = trimPlace(raw);
    if (cleaned.length < 2) continue;
    for (const part of splitNested(cleaned)) {
      const name = trimPlace(part);
      if (name.length < 2 || name.length > 4 || PLACE_STOP.has(name)) continue;
      if (name.length === 4 && !PLACE_LONG_TAIL.has(name[2])) continue;
      found.add(name);
    }
  }
  return Array.from(found);
}

function toneOf(clause: string): EdgeTone {
  const foe = /仇|敌|杀|暗|交易|危险|背叛|对立|算计|利用|监视|试探|杀兄|威胁|牵制/.test(clause);
  const ally = /友|恩师|师长|学生|托底|喝酒|人情|信任|师徒|亲近|照顾|救|帮|欠|旧交|同门/.test(clause);
  if (foe && ally) return 'mixed';
  if (foe) return 'foe';
  if (ally) return 'ally';
  return 'neutral';
}

function mergeTone(a: EdgeTone, b: EdgeTone): EdgeTone {
  if (a === b) return a;
  if ((a === 'ally' && b === 'foe') || (a === 'foe' && b === 'ally')) return 'mixed';
  const rank: Record<EdgeTone, number> = { neutral: 0, place: 0, here: 0, ally: 1, mixed: 2, foe: 3 };
  return rank[a] >= rank[b] ? a : b;
}

function buildCharacterInfos(chars: WorkspaceData['characters']): CharInfo[] {
  return chars.map((c) => {
    const profile = parseJSON<CharacterCard>(c.profile, {});
    const clauses = (profile.relations || '')
      .split(/[；;。\n]/)
      .map((s) => s.trim())
      .filter(Boolean);
    const links = chars
      .filter((other) => other.id !== c.id)
      .map((other) => {
        const clause = clauses.find((s) => s.includes(other.name));
        return clause
          ? { targetId: `char:${other.id}`, target: other.name, clause, tone: toneOf(clause) }
          : null;
      })
      .filter(Boolean) as CharInfo['links'];
    const stateClauses = (c.current_state || '')
      .split(/[，,。；;、\n]/)
      .map((s) => s.trim())
      .filter(Boolean);
    const hereClauses = stateClauses.filter((s) => /在|位于|身处|回到|抵达|来到|前往|赶往|守在|藏身|留在|住在/.test(s));
    return {
      id: `char:${c.id}`,
      name: c.name,
      tier: c.tier,
      archetype: c.archetype,
      basic: profile.basic || '',
      state: c.current_state || '',
      links,
      places: extractPlaces(c.current_state || ''),
      currentPlaces: Array.from(new Set(hereClauses.flatMap((s) => extractPlaces(s)))).slice(0, 3),
    };
  });
}

function layoutGraph(
  seeds: { id: string; radius: number }[],
  edges: { a: string; b: string }[],
  opts: { rx: number; ry: number; link: number; seed: number; iterations?: number; repel?: number; gravity?: number }
) {
  const { rx, ry, link, seed, iterations = 240, repel = 11000, gravity = 0.0045 } = opts;
  let s = seed * 9301 + 49297;
  const rand = () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };
  const px = new Map<string, { x: number; y: number; vx: number; vy: number; r: number }>();
  seeds.forEach((n, i) => {
    const angle = (i / Math.max(1, seeds.length)) * Math.PI * 2 + (rand() - 0.5) * 0.8;
    const reach = 0.55 + rand() * 0.4;
    px.set(n.id, {
      x: W / 2 + Math.cos(angle) * rx * reach,
      y: H / 2 + Math.sin(angle) * ry * reach,
      vx: 0,
      vy: 0,
      r: n.radius,
    });
  });
  const springEdges = edges
    .map((e) => ({ a: px.get(e.a), b: px.get(e.b) }))
    .filter((e): e is { a: { x: number; y: number; vx: number; vy: number; r: number }; b: { x: number; y: number; vx: number; vy: number; r: number } } => !!e.a && !!e.b);

  for (let step = 0; step < iterations; step++) {
    const nodes = Array.from(px.values());
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i];
        const b = nodes[j];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let d2 = dx * dx + dy * dy;
        if (d2 < 1) {
          dx = rand() - 0.5;
          dy = rand() - 0.5;
          d2 = 1;
        }
        const dist = Math.sqrt(d2);
        const min = a.r + b.r + 18;
        const force = dist < min ? (min - dist) * 0.55 : repel / d2;
        const fx = (dx / dist) * force;
        const fy = (dy / dist) * force;
        a.vx -= fx;
        a.vy -= fy;
        b.vx += fx;
        b.vy += fy;
      }
    }
    for (const e of springEdges) {
      const dx = e.b.x - e.a.x;
      const dy = e.b.y - e.a.y;
      const dist = Math.max(1, Math.hypot(dx, dy));
      const force = (dist - link) * 0.022;
      const fx = (dx / dist) * force;
      const fy = (dy / dist) * force;
      e.a.vx += fx;
      e.a.vy += fy;
      e.b.vx -= fx;
      e.b.vy -= fy;
    }
    for (const n of nodes) {
      n.vx += (W / 2 - n.x) * gravity;
      n.vy += (H / 2 - n.y) * (gravity * 1.3);
      n.vx *= 0.88;
      n.vy *= 0.88;
      n.x = Math.max(n.r + 30, Math.min(W - n.r - 30, n.x + Math.max(-16, Math.min(16, n.vx))));
      n.y = Math.max(n.r + 28, Math.min(H - n.r - 28, n.y + Math.max(-16, Math.min(16, n.vy))));
    }
  }

  const out: Record<string, { x: number; y: number }> = {};
  for (const [id, p] of px) out[id] = { x: Math.round(p.x), y: Math.round(p.y) };
  return out;
}

function buildRelationGraph(infos: CharInfo[], seed: number) {
  const edgeMap = new Map<string, GEdge>();
  for (const info of infos) {
    for (const link of info.links) {
      const key = [info.id, link.targetId].sort().join('|');
      const next: GEdge = { a: info.id, b: link.targetId, label: link.clause, tone: link.tone };
      const prev = edgeMap.get(key);
      if (!prev) edgeMap.set(key, next);
      else {
        if (next.label && !prev.label.includes(next.label)) prev.label = `${prev.label}；${next.label}`;
        prev.tone = mergeTone(prev.tone, next.tone);
      }
    }
  }
  const edges = Array.from(edgeMap.values());
  const degree = new Map<string, number>();
  edges.forEach((e) => {
    degree.set(e.a, (degree.get(e.a) || 0) + 1);
    degree.set(e.b, (degree.get(e.b) || 0) + 1);
  });
  const density = Math.max(0, Math.min(6, (infos.length - 10) * 0.6));
  const pos = layoutGraph(
    infos.map((i) => ({
      id: i.id,
      radius: (i.tier === 'lead' ? 26 : i.tier === 'support' ? 22 : 18) - density + Math.min(6, (degree.get(i.id) || 0) * 1.5),
    })),
    edges,
    { rx: 300, ry: 190, link: 260, seed, iterations: 320, repel: 16000, gravity: 0.0015 }
  );
  const nodes: GNode[] = infos.map((i) => ({
    id: i.id,
    label: i.name,
    kind: 'char',
    tier: i.tier,
    radius: (i.tier === 'lead' ? 26 : i.tier === 'support' ? 22 : 18) - density + Math.min(6, (degree.get(i.id) || 0) * 1.5),
    x: pos[i.id]?.x ?? W / 2,
    y: pos[i.id]?.y ?? H / 2,
  }));
  return { nodes, edges, degree };
}

function buildMapGraph(
  data: WorkspaceData,
  infos: CharInfo[],
  seed: number
) {
  const places = new Map<string, PlaceInfo>();
  const sourceTexts: { kind: string; text: string }[] = [];

  const addSource = (name: string, kind: string, text: string, geo = false) => {
    let item = places.get(name);
    if (!item) {
      item = { name, geo: false, characters: [], sources: [] };
      places.set(name, item);
    }
    if (geo) item.geo = true;
    if (!item.sources.some((s) => s.kind === kind && s.text === text)) item.sources.push({ kind, text });
  };

  for (const rule of data.rules) {
    const names = extractPlaces(rule.content);
    if (!names.length) continue;
    const geo = rule.category === '地理格局';
    names.forEach((n) => addSource(n, `规则 · ${rule.category}`, rule.content, geo));
    sourceTexts.push({ kind: `规则 · ${rule.category}`, text: rule.content });
  }

  for (const info of infos) {
    if (!info.state) continue;
    const names = extractPlaces(info.state);
    if (!names.length) continue;
    names.forEach((n) => {
      addSource(n, `人物 · ${info.name} 当前状态`, info.state);
      const item = places.get(n)!;
      if (info.currentPlaces.includes(n) && !item.characters.includes(info.name)) item.characters.push(info.name);
    });
    sourceTexts.push({ kind: `人物 · ${info.name} 当前状态`, text: info.state });
  }

  for (const entry of data.timeline) {
    const names = extractPlaces(entry.event);
    if (!names.length) continue;
    names.forEach((n) => addSource(n, `时间线 · 第 ${entry.chapter_idx} 章`, entry.event));
    sourceTexts.push({ kind: `时间线 · 第 ${entry.chapter_idx} 章`, text: entry.event });
  }

  const rankedAll = Array.from(places.values()).sort((a, b) => b.sources.length - a.sources.length);
  const mustKeep = new Set(infos.flatMap((i) => i.places));
  const ranked = rankedAll.filter((p, i) => i < 28 || mustKeep.has(p.name)).slice(0, 34);
  const kept = new Set(ranked.map((p) => p.name));

  const placeEdges = new Map<string, GEdge>();
  for (const source of sourceTexts) {
    for (const sentence of source.text.split(/[。！？；\n]/)) {
      const names = extractPlaces(sentence).filter((n) => kept.has(n));
      if (names.length < 2) continue;
      for (let i = 0; i < names.length; i++) {
        for (let j = i + 1; j < names.length; j++) {
          const key = [names[i], names[j]].sort().join('|');
          if (placeEdges.has(key)) continue;
          placeEdges.set(key, {
            a: `place:${names[i]}`,
            b: `place:${names[j]}`,
            label: sentence.trim().slice(0, 46),
            tone: 'place',
          });
        }
      }
    }
  }

  const hereEdges: GEdge[] = [];
  for (const info of infos) {
    for (const place of info.currentPlaces) {
      if (!kept.has(place)) continue;
      hereEdges.push({ a: info.id, b: `place:${place}`, label: '此刻', tone: 'here' });
    }
  }

  const edges = [...Array.from(placeEdges.values()), ...hereEdges];
  const degree = new Map<string, number>();
  edges.forEach((e) => {
    degree.set(e.a, (degree.get(e.a) || 0) + 1);
    degree.set(e.b, (degree.get(e.b) || 0) + 1);
  });

  const placeRadius = (p: PlaceInfo) => 20 + Math.min(6, p.sources.length * 1.2);
  const seeds = [
    ...infos.map((i) => ({ id: i.id, radius: i.tier === 'lead' ? 23 : i.tier === 'support' ? 19 : 16 })),
    ...ranked.map((p) => ({ id: `place:${p.name}`, radius: placeRadius(p) })),
  ];
  const pos = layoutGraph(seeds, edges, { rx: 300, ry: 175, link: 118, seed, iterations: 260 });

  const nodes: GNode[] = [
    ...infos.map((i) => ({
      id: i.id,
      label: i.name,
      kind: 'char' as const,
      tier: i.tier,
      radius: i.tier === 'lead' ? 23 : i.tier === 'support' ? 19 : 16,
      x: pos[i.id]?.x ?? W / 2,
      y: pos[i.id]?.y ?? H / 2,
    })),
    ...ranked.map((p) => ({
      id: `place:${p.name}`,
      label: p.name,
      kind: 'place' as const,
      geo: p.geo,
      radius: placeRadius(p),
      x: pos[`place:${p.name}`]?.x ?? W / 2,
      y: pos[`place:${p.name}`]?.y ?? H / 2,
    })),
  ];

  return { nodes, edges, places: places.size, kept: ranked, degree };
}

function trimmed(text: string, len: number) {
  return text.length > len ? `${text.slice(0, len)}…` : text;
}

function GraphCanvas({
  nodes,
  edges,
  selected,
  onSelect,
  onMoveNode,
}: {
  nodes: GNode[];
  edges: GEdge[];
  selected: string | null;
  onSelect: (id: string | null) => void;
  onMoveNode: (id: string, x: number, y: number) => void;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const dragRef = useRef<{ id: string; dx: number; dy: number } | null>(null);
  const [dragging, setDragging] = useState(false);

  const local = (e: React.PointerEvent) => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return { x: ((e.clientX - rect.left) / rect.width) * W, y: ((e.clientY - rect.top) / rect.height) * H };
  };

  const startDrag = (e: React.PointerEvent, node: GNode) => {
    e.stopPropagation();
    onSelect(node.id);
    const p = local(e);
    dragRef.current = { id: node.id, dx: node.x - p.x, dy: node.y - p.y };
    setDragging(true);
    svgRef.current?.setPointerCapture(e.pointerId);
  };

  const move = (e: React.PointerEvent) => {
    if (!dragRef.current) return;
    const p = local(e);
    const { id, dx, dy } = dragRef.current;
    onMoveNode(id, Math.max(40, Math.min(W - 40, p.x + dx)), Math.max(36, Math.min(H - 36, p.y + dy)));
  };

  const end = (e: React.PointerEvent) => {
    if (!dragRef.current) return;
    dragRef.current = null;
    setDragging(false);
    if (svgRef.current?.hasPointerCapture(e.pointerId)) svgRef.current.releasePointerCapture(e.pointerId);
  };

  const neighbors = useMemo(() => {
    const set = new Set<string>();
    if (!selected) return set;
    edges.forEach((e) => {
      if (e.a === selected) set.add(e.b);
      if (e.b === selected) set.add(e.a);
    });
    return set;
  }, [edges, selected]);

  const nodeById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);

  const isDim = (id: string) => (selected ? id !== selected && !neighbors.has(id) : false);
  const isEdgeHot = (edge: GEdge) => (selected ? edge.a === selected || edge.b === selected : false);

  return (
    <div className="w-full overflow-x-auto">
      <div className="relative w-full min-w-[640px]" style={{ aspectRatio: `${W} / ${H}` }}>
        <svg
          ref={svgRef}
          viewBox={`0 0 ${W} ${H}`}
          className={cn('h-full w-full select-none', dragging ? 'cursor-grabbing' : 'cursor-default')}
          onPointerMove={move}
          onPointerUp={end}
          onPointerCancel={end}
          onPointerLeave={end}
        >
        <defs>
          <pattern id="lj-dots" width="22" height="22" patternUnits="userSpaceOnUse">
            <circle cx="1" cy="1" r="1" fill="#17171c" opacity="0.07" />
          </pattern>
        </defs>
        <rect
          width={W}
          height={H}
          fill="url(#lj-dots)"
          onClick={() => onSelect(null)}
        />

        {edges.map((edge, i) => {
          const a = nodeById.get(edge.a);
          const b = nodeById.get(edge.b);
          if (!a || !b) return null;
          const hot = isEdgeHot(edge);
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const len = Math.max(1, Math.hypot(dx, dy));
          const curve = edge.tone === 'place' ? 0 : (i % 2 === 0 ? 1 : -1) * Math.min(26, len * 0.1);
          const mx = (a.x + b.x) / 2;
          const my = (a.y + b.y) / 2;
          const cx = mx + (-dy / len) * curve;
          const cy = my + (dx / len) * curve;
          const t = 0.62;
          const labelX =
            (1 - t) * (1 - t) * a.x + 2 * (1 - t) * t * cx + t * t * b.x + (-dy / len) * (i % 2 === 0 ? 9 : -9);
          const labelY =
            (1 - t) * (1 - t) * a.y + 2 * (1 - t) * t * cy + t * t * b.y + (dx / len) * (i % 2 === 0 ? 9 : -9);
          const text = trimmed(edge.label, 30);
          const labelW = Math.min(250, Math.max(42, text.length * 9.5 + 16));
          const lx = Math.max(labelW / 2 + 4, Math.min(W - labelW / 2 - 4, labelX));
          const ly = Math.max(14, Math.min(H - 14, labelY));
          return (
            <g key={`${edge.a}-${edge.b}-${i}`} pointerEvents="none">
              <path
                d={`M ${a.x} ${a.y} Q ${cx} ${cy} ${b.x} ${b.y}`}
                fill="none"
                stroke={EDGE_COLOR[edge.tone]}
                strokeWidth={hot ? 2.2 : 1.4}
                strokeOpacity={selected ? (hot ? 0.9 : 0.16) : edge.tone === 'place' ? 0.5 : 0.55}
                strokeDasharray={edge.tone === 'here' ? '3 5' : edge.tone === 'place' ? '1.5 5' : undefined}
                strokeLinecap="round"
              />
              {hot && edge.tone === 'here' && (
                <g>
                  <rect x={lx - labelW / 2} y={ly - 9.5} width={labelW} height={19} rx={9.5} fill="#ffffff" stroke="#e5e4e7" strokeWidth={0.8} />
                  <text x={lx} y={ly + 3} textAnchor="middle" fontSize={9} fill="#565560">
                    此刻
                  </text>
                </g>
              )}
            </g>
          );
        })}

        {nodes.map((node) => {
          const dim = isDim(node.id);
          const isSel = selected === node.id;
          const st = TIER_STYLE[node.tier || 'extra'];
          return (
            <g
              key={node.id}
              transform={`translate(${node.x}, ${node.y})`}
              opacity={dim ? 0.28 : 1}
              className="cursor-grab"
              onPointerDown={(e) => startDrag(e, node)}
              onClick={(e) => e.stopPropagation()}
            >
              {node.kind === 'char' ? (
                <>
                  {isSel && <circle r={node.radius + 7} fill="none" stroke="#c9563a" strokeOpacity={0.28} strokeWidth={1.2} />}
                  <circle r={node.radius} fill={st.fill} stroke={st.stroke} strokeWidth={1.2} />
                  <text
                    textAnchor="middle"
                    dominantBaseline="central"
                    fontSize={node.label.length > 2 ? 10.5 : 12}
                    fill={st.text}
                    fontWeight={500}
                  >
                    {node.label}
                  </text>
                </>
              ) : (
                <>
                  {isSel && (
                    <rect
                      x={-(node.label.length * 13 + 26) / 2 - 5}
                      y={-22}
                      width={node.label.length * 13 + 26 + 10}
                      height={44}
                      rx={22}
                      fill="none"
                      stroke="#c9563a"
                      strokeOpacity={0.28}
                      strokeWidth={1.2}
                    />
                  )}
                  <rect
                    x={-(node.label.length * 13 + 26) / 2}
                    y={-17}
                    width={node.label.length * 13 + 26}
                    height={34}
                    rx={17}
                    fill="#ffffff"
                    stroke={node.geo ? '#9897a0' : '#c2c1c7'}
                    strokeWidth={isSel ? 1.8 : 1.1}
                  />
                  <text textAnchor="middle" dominantBaseline="central" fontSize={11} fill="#403f49" fontWeight={node.geo ? 500 : 400}>
                    {node.label}
                  </text>
                </>
              )}
            </g>
          );
        })}
        </svg>
      </div>
    </div>
  );
}

function ToneDot({ tone }: { tone: EdgeTone }) {
  return <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: EDGE_COLOR[tone] }} />;
}

export default function GraphTab({ data }: { data: WorkspaceData }) {
  const { work, rules } = data;
  const [view, setView] = useState<GraphView>('relation');
  const [seed, setSeed] = useState(1);
  const [selected, setSelected] = useState<string | null>(null);
  const [override, setOverride] = useState<Record<string, { x: number; y: number }>>({});

  const charInfos = useMemo(() => buildCharacterInfos(data.characters), [data.characters]);
  const relation = useMemo(() => buildRelationGraph(charInfos, seed), [charInfos, seed]);
  const map = useMemo(
    () => buildMapGraph(data, charInfos, seed + 37),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data.rules, data.timeline, charInfos, seed]
  );

  const graph = view === 'relation' ? relation : map;
  const nodes = useMemo(
    () => graph.nodes.map((n) => (override[n.id] ? { ...n, ...override[n.id] } : n)),
    [graph.nodes, override]
  );
  const edgeList = graph.edges;

  const nodeById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const charById = useMemo(() => new Map(charInfos.map((c) => [c.id, c])), [charInfos]);
  const charByName = useMemo(() => new Map(charInfos.map((c) => [c.name, c])), [charInfos]);
  const places = 'kept' in map ? map.kept : [];
  const placeByName = useMemo(() => new Map(places.map((p) => [p.name, p])), [places]);

  const selectedInfo = selected ? charById.get(selected) : undefined;
  const selectedPlace = selected?.startsWith('place:') ? placeByName.get(selected.slice(6)) : undefined;
  const selectedLinks = selected
    ? edgeList
        .filter((e) => e.a === selected || e.b === selected)
        .map((e) => {
          const otherId = e.a === selected ? e.b : e.a;
          const other = nodeById.get(otherId);
          return { edge: e, id: otherId, name: other?.label || otherId };
        })
    : [];
  const hub = useMemo(() => {
    if (!charInfos.length) return null;
    const ids = Array.from(relation.degree.entries()).sort((a, b) => b[1] - a[1]);
    const top = ids[0]?.[0];
    return top ? charById.get(top) || null : charInfos[0];
  }, [relation.degree, charInfos, charById]);

  const switchView = (next: GraphView) => {
    setView(next);
    setSelected(null);
    setOverride({});
  };

  const reflow = () => {
    setSeed((s) => s + 1);
    setOverride({});
  };

  const goPlace = (name: string) => {
    setView('map');
    setSelected(`place:${name}`);
    setOverride({});
  };

  const edgeCount = edgeList.length;
  const emptyRelation = charInfos.length < 2 || relation.edges.length === 0;
  const emptyMap = map.places === 0;

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
      <div className="space-y-3">
        <Card className="!p-0 overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink-900/[0.06] px-4 py-3">
            <div className="inline-flex rounded-full bg-ink-900/[0.04] p-1">
              {[
                { key: 'relation' as const, label: '人物关系', icon: Network, count: charInfos.length },
                { key: 'map' as const, label: '地图图谱', icon: MapPin, count: map.places },
              ].map((item) => (
                <button
                  key={item.key}
                  onClick={() => switchView(item.key)}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] transition',
                    view === item.key ? 'bg-white text-ink-900 shadow-sm' : 'text-ink-500 hover:text-ink-800'
                  )}
                >
                  <item.icon size={12} />
                  {item.label}
                  <span className={cn('num text-[9.5px]', view === item.key ? 'text-ink-400' : 'text-ink-400/70')}>{item.count}</span>
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1.5">
              <span className="hidden text-[9.5px] text-ink-400 sm:inline">拖拽节点可微调位置</span>
              <button onClick={reflow} className="btn-ghost !py-1.5 !text-[10.5px]">
                <RotateCcw size={11} /> 重新排布
              </button>
            </div>
          </div>

          {view === 'relation' && charInfos.length < 2 ? (
            <div className="px-4 py-10">
              <EmptyState
                icon={<Users size={18} strokeWidth={1.7} />}
                title="人物还不足以形成关系网"
                desc="至少建两张人物卡，并在「关系网络」里写清谁与谁是什么关系，图谱会自动连边并判断语气。"
                action={
                  <Link href={`/app/works/${work.id}?tab=prep`} className="btn-secondary !py-2 !text-[11px]">
                    去建人物卡 <ChevronRight size={12} />
                  </Link>
                }
              />
            </div>
          ) : emptyMap && view === 'map' ? (
            <div className="px-4 py-10">
              <EmptyState
                icon={<MapPin size={18} strokeWidth={1.7} />}
                title="地图上还没有可识别的地点"
                desc="地点从「世界规则」与人物「当前状态」里抽取。补一条地理格局规则，或写清角色此刻在哪，地图就会自动长出来。"
                action={
                  <Link href={`/app/works/${work.id}?tab=memory`} className="btn-secondary !py-2 !text-[11px]">
                    去补地理设定 <ChevronRight size={12} />
                  </Link>
                }
              />
            </div>
          ) : (
            <GraphCanvas
              nodes={nodes}
              edges={edgeList}
              selected={selected}
              onSelect={setSelected}
              onMoveNode={(id, x, y) => setOverride((prev) => ({ ...prev, [id]: { x, y } }))}
            />
          )}

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-ink-900/[0.06] px-4 py-2.5 text-[9.5px] text-ink-400">
            {view === 'relation' ? (
              <>
                <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-ink-900" />主角 / 反派</span>
                <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-jade-500" />重要配角</span>
                <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full border border-ink-300 bg-white" />龙套</span>
                <span className="mx-1 h-3 w-px bg-ink-900/10" />
                <span className="flex items-center gap-1.5"><ToneDot tone="ally" />亲近</span>
                <span className="flex items-center gap-1.5"><ToneDot tone="foe" />对立</span>
                <span className="flex items-center gap-1.5"><ToneDot tone="mixed" />复杂</span>
                <span className="flex items-center gap-1.5"><ToneDot tone="neutral" />中立</span>
              </>
            ) : (
              <>
                <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full border border-ink-400 bg-white" />地点</span>
                <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-ink-900" />人物</span>
                <span className="flex items-center gap-1.5"><span className="h-px w-4 border-t border-dashed border-jade-500" />此刻所在</span>
                <span className="flex items-center gap-1.5"><span className="h-px w-4 border-t border-dotted border-ink-300" />同段提及</span>
              </>
            )}
            <span className="ml-auto">点击节点查看明细 · 再次点击空白处取消</span>
          </div>
        </Card>

        {view === 'relation' && emptyRelation && (
          <div className="flex items-start gap-2 rounded-2xl bg-[#fbf3e4]/70 px-4 py-3 text-[10.5px] leading-relaxed text-[#8a6417]">
            <Sparkles size={13} className="mt-0.5 shrink-0" />
            <p>
              {charInfos.length < 2
                ? '人物卡不足两张，先在「前期准备」里建人物。'
                : '还没有识别到关系连线。在人物卡的「关系网络」里写一句“与沈砚亦敌亦友”，图谱就会自动连边并标注语气。'}
              <Link href={`/app/works/${work.id}?tab=prep`} className="ml-1 underline decoration-[#8a6417]/40 underline-offset-2 hover:text-[#6b4d10]">
                去补关系
              </Link>
            </p>
          </div>
        )}

        {view === 'map' && map.places > 0 && !emptyMap && (
          <div className="flex items-start gap-2 rounded-2xl bg-white/55 px-4 py-3 text-[10px] leading-relaxed text-ink-400 hairline">
            <Compass size={12} className="mt-0.5 shrink-0" />
            <p>
              地点由规则与人物状态自动抽取，共 {map.places} 处，当前显示关联最多的 {places.length} 处。虚线是“此刻所在”，点线是同一段文字里被一起提到的地方。
            </p>
          </div>
        )}
      </div>

      <aside className="space-y-4">
        {selected && (selectedInfo || selectedPlace) ? (
          <>
            <Card>
              {selectedInfo ? (
                <>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[12px] font-medium"
                        style={{
                          background: TIER_STYLE[selectedInfo.tier].fill,
                          color: TIER_STYLE[selectedInfo.tier].text,
                          border: `1px solid ${TIER_STYLE[selectedInfo.tier].stroke}`,
                        }}
                      >
                        {selectedInfo.name.slice(0, 1)}
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-[14px] font-medium text-ink-900">{selectedInfo.name}</p>
                        <p className="mt-0.5 truncate text-[10px] text-ink-400">{selectedInfo.archetype || '未填写定位'}</p>
                      </div>
                    </div>
                    <Badge tone={selectedInfo.tier === 'lead' ? 'ink' : selectedInfo.tier === 'support' ? 'green' : 'default'} className="!px-2 !py-0.5 !text-[8.5px]">
                      {TIER_LABEL[selectedInfo.tier]}
                    </Badge>
                  </div>

                  {selectedInfo.basic && <p className="mt-3 text-[10.5px] leading-relaxed text-ink-500">{selectedInfo.basic}</p>}

                  {selectedInfo.state && (
                    <div className="mt-3 rounded-xl bg-white/60 p-3 hairline">
                      <p className="text-[9px] uppercase tracking-[0.14em] text-ink-400">当前状态</p>
                      <p className="mt-1 text-[11px] leading-relaxed text-ink-700">{selectedInfo.state}</p>
                    </div>
                  )}

                  {selectedInfo.currentPlaces.length > 0 && (
                    <div className="mt-3">
                      <p className="text-[9px] uppercase tracking-[0.14em] text-ink-400">此刻所在</p>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {selectedInfo.currentPlaces.map((name) => (
                          <button
                            key={name}
                            onClick={() => goPlace(name)}
                            className="chip transition hover:border-ink-400 hover:text-ink-800"
                          >
                            <MapPin size={9} /> {name}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="mt-4">
                    <div className="flex items-center justify-between">
                      <p className="text-[9px] uppercase tracking-[0.14em] text-ink-400">关系网络</p>
                      <span className="text-[9px] text-ink-400">{selectedLinks.length} 条</span>
                    </div>
                    <div className="mt-1.5 space-y-1.5">
                      {selectedLinks.map((item) => (
                        <button
                          key={item.id + item.edge.label}
                          onClick={() => setSelected(item.id)}
                          className="w-full rounded-lg bg-white/55 px-2.5 py-2 text-left transition hover:bg-white/85 hairline"
                        >
                          <div className="flex items-center gap-1.5 text-[10.5px]">
                            <ToneDot tone={item.edge.tone} />
                            <span className="font-medium text-ink-800">{item.name}</span>
                            <span className="ml-auto text-[8.5px] text-ink-400">{TONE_LABEL[item.edge.tone]}</span>
                          </div>
                          <p className="mt-1 line-clamp-2 pl-3 text-[9.5px] leading-relaxed text-ink-500">{item.edge.label}</p>
                        </button>
                      ))}
                      {!selectedLinks.length && <p className="text-[10px] text-ink-400">这张人物卡还没有可识别的双向关系。</p>}
                    </div>
                  </div>

                  <div className="mt-4 flex items-center justify-between">
                    <button onClick={() => setSelected(null)} className="btn-ghost !py-1.5 !text-[10px]">
                      返回总览
                    </button>
                    <Link href={`/app/works/${work.id}?tab=prep`} className="btn-secondary !py-2 !text-[10.5px]">
                      编辑人物卡 <ChevronRight size={11} />
                    </Link>
                  </div>
                </>
              ) : (
                <>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white text-ink-500 hairline">
                        <MapPin size={14} strokeWidth={1.7} />
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-[14px] font-medium text-ink-900">{selectedPlace?.name}</p>
                        <p className="mt-0.5 text-[10px] text-ink-400">
                          {selectedPlace?.geo ? '地理格局 · 地点' : '地点'} · {selectedPlace?.sources.length} 处出处
                        </p>
                      </div>
                    </div>
                    <Badge tone="default" className="!px-2 !py-0.5 !text-[8.5px]">地点</Badge>
                  </div>

                  <div className="mt-4">
                    <p className="text-[9px] uppercase tracking-[0.14em] text-ink-400">人物在场</p>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {selectedPlace?.characters.length ? (
                        selectedPlace.characters.map((name) => {
                          const info = charByName.get(name);
                          return (
                            <button
                              key={name}
                              onClick={() => info && setSelected(info.id)}
                              className="chip transition hover:border-ink-400 hover:text-ink-800"
                            >
                              <Users size={9} /> {name}
                            </button>
                          );
                        })
                      ) : (
                        <p className="text-[10px] text-ink-400">此刻没有人物停在这里。</p>
                      )}
                    </div>
                  </div>

                  <div className="mt-4">
                    <p className="text-[9px] uppercase tracking-[0.14em] text-ink-400">原文出处</p>
                    <div className="mt-1.5 space-y-1.5">
                      {selectedPlace?.sources.slice(0, 5).map((s, i) => (
                        <div key={i} className="rounded-lg bg-white/55 px-2.5 py-2 hairline">
                          <p className="text-[8.5px] text-ink-400">{s.kind}</p>
                          <p className="mt-0.5 line-clamp-3 text-[9.5px] leading-relaxed text-ink-600">{s.text}</p>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="mt-4 flex items-center justify-between">
                    <button onClick={() => setSelected(null)} className="btn-ghost !py-1.5 !text-[10px]">
                      返回总览
                    </button>
                    <Link href={`/app/works/${work.id}?tab=memory`} className="btn-secondary !py-2 !text-[10.5px]">
                      补充地理规则 <ChevronRight size={11} />
                    </Link>
                  </div>
                </>
              )}
            </Card>
          </>
        ) : (
          <>
            <Card>
              <SectionHeading
                title={view === 'relation' ? '关系总览' : '地图总览'}
                desc={view === 'relation' ? '点击节点或索引，查看这名角色与他人的具体关系。' : '点击地点，查看它由哪条设定长出来、此刻有谁在场。'}
              />
              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-xl bg-white/55 px-2.5 py-2 hairline">
                  <p className="num text-[17px] font-light text-ink-900">{view === 'relation' ? charInfos.length : map.places}</p>
                  <p className="mt-0.5 text-[9px] text-ink-400">{view === 'relation' ? '人物' : '地点'}</p>
                </div>
                <div className="rounded-xl bg-white/55 px-2.5 py-2 hairline">
                  <p className="num text-[17px] font-light text-ink-900">{view === 'relation' ? relation.edges.length : edgeCount}</p>
                  <p className="mt-0.5 text-[9px] text-ink-400">连线</p>
                </div>
                <div className="rounded-xl bg-white/55 px-2.5 py-2 hairline">
                  <p className="num text-[17px] font-light text-ink-900">
                    {view === 'relation' ? (relation.edges.filter((e) => e.tone === 'foe' || e.tone === 'mixed').length) : places.filter((p) => p.characters.length).length}
                  </p>
                  <p className="mt-0.5 text-[9px] text-ink-400">{view === 'relation' ? '张力关系' : '有人所在'}</p>
                </div>
              </div>
            </Card>

            <Card>
              <h3 className="section-title">{view === 'relation' ? '人物索引' : '地点索引'}</h3>
              <div className="mt-2 max-h-[300px] space-y-1 overflow-auto pr-1">
                {view === 'relation'
                  ? charInfos.map((c) => (
                      <button
                        key={c.id}
                        onClick={() => setSelected(c.id)}
                        className="flex w-full items-center gap-2 rounded-lg bg-white/50 px-2.5 py-2 text-left transition hover:bg-white/85 hairline"
                      >
                        <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: TIER_STYLE[c.tier].fill, border: `1px solid ${TIER_STYLE[c.tier].stroke}` }} />
                        <span className="min-w-0 flex-1 truncate text-[10.5px] text-ink-700">{c.name}</span>
                        <span className="text-[8.5px] text-ink-400">{relation.degree.get(c.id) || 0} 条</span>
                      </button>
                    ))
                  : places.map((p) => (
                      <button
                        key={p.name}
                        onClick={() => setSelected(`place:${p.name}`)}
                        className="flex w-full items-center gap-2 rounded-lg bg-white/50 px-2.5 py-2 text-left transition hover:bg-white/85 hairline"
                      >
                        <MapPin size={10} className="shrink-0 text-ink-400" />
                        <span className="min-w-0 flex-1 truncate text-[10.5px] text-ink-700">{p.name}</span>
                        <span className="text-[8.5px] text-ink-400">{p.characters.length ? `${p.characters.length} 人在场` : `${p.sources.length} 处提及`}</span>
                      </button>
                    ))}
              </div>
              {view === 'relation' && hub && (
                <div className="mt-3 flex items-center gap-2 rounded-xl bg-ink-900 px-3 py-2.5 text-white">
                  <Network size={12} className="shrink-0 text-white/60" />
                  <p className="min-w-0 flex-1 truncate text-[10px] text-white/70">
                    关系最密：<span className="text-white">{hub.name}</span> · {relation.degree.get(hub.id) || 0} 条
                  </p>
                  <button onClick={() => setSelected(hub.id)} className="shrink-0 text-[9px] text-white/60 hover:text-white">
                    查看
                  </button>
                </div>
              )}
            </Card>

            <Card>
              <h3 className="section-title">图谱从哪里来</h3>
              <div className="mt-2.5 space-y-2 text-[10px] leading-relaxed text-ink-500">
                <p className="flex gap-2">
                  <GitBranch size={11} className="mt-0.5 shrink-0 text-ink-400" />
                  关系线来自每张人物卡的「关系网络」，语气由原句判断：亲近、对立或复杂。
                </p>
                <p className="flex gap-2">
                  <MapPin size={11} className="mt-0.5 shrink-0 text-ink-400" />
                  地点来自世界规则、时间线与人物「当前状态」，同一句出现的地方会自动相连。
                </p>
                <p className="flex gap-2">
                  <Compass size={11} className="mt-0.5 shrink-0 text-ink-400" />
                  当前地理规则 {rules.filter((r) => r.category === '地理格局').length} 条 · 人物状态 {charInfos.filter((c) => c.places.length).length} 条
                </p>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <Link href={`/app/works/${work.id}?tab=prep`} className="btn-secondary !py-2 !text-[10px]">
                  补人物关系
                </Link>
                <Link href={`/app/works/${work.id}?tab=memory`} className="btn-secondary !py-2 !text-[10px]">
                  补地理设定
                </Link>
              </div>
            </Card>
          </>
        )}
      </aside>
    </div>
  );
}
