'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowRight, LayoutGrid, Orbit, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { GalaxyLabel, WorksSceneApi, WorkNode } from './WorksGalaxyScene';

/**
 * 作品库的「网格 ⇄ 星系」视图开关。
 * - grid：服务端渲染的作品卡片（children 传入，零改动保留原交互）
 * - galaxy：3D 作品星系，每本书一颗行星（字数 = 体积，更新时间 = 轨道），
 *   点击行星飞掠聚焦，可从卡片一键跳进作品
 */
export function WorksViewSwitch({
  works,
  actions,
  grid,
  defaultView = 'grid',
}: {
  works: WorkNode[];
  actions?: React.ReactNode;
  grid: React.ReactNode;
  /** 作品存在时的初始视图：指挥舱默认落在星系 */
  defaultView?: 'grid' | 'galaxy';
}) {
  const [view, setView] = useState<'grid' | 'galaxy'>(works.length > 0 ? defaultView : 'grid');
  const hasWorks = works.length > 0;

  return (
    <section id="works">
      <div className="mb-3 flex items-end justify-between">
        <div>
          <h2 className="text-[16px] font-semibold tracking-tight text-ink-900">作品库</h2>
          <p className="mt-0.5 text-[11.5px] text-ink-400">
            {view === 'galaxy' ? '每本书都是一颗行星：体积 = 字数，轨道 = 最近更新。' : '每本书拥有独立的记忆库、大纲与文风锚点。'}
          </p>
        </div>
        <div className="flex items-center gap-3 text-[10.5px] text-ink-400">
          {hasWorks && (
            <div className="flex items-center rounded-full bg-ink-900/[0.05] p-0.5" role="group" aria-label="切换作品视图">
              <button
                type="button"
                onClick={() => setView('grid')}
                aria-pressed={view === 'grid'}
                className={cn(
                  'flex items-center gap-1 rounded-full px-2.5 py-1 text-[10.5px] font-medium transition',
                  view === 'grid' ? 'bg-white text-ink-900 shadow-sm' : 'text-ink-500 hover:text-ink-800'
                )}
              >
                <LayoutGrid size={11} /> 网格
              </button>
              <button
                type="button"
                onClick={() => setView('galaxy')}
                aria-pressed={view === 'galaxy'}
                className={cn(
                  'flex items-center gap-1 rounded-full px-2.5 py-1 text-[10.5px] font-medium transition',
                  view === 'galaxy' ? 'bg-white text-ink-900 shadow-sm' : 'text-ink-500 hover:text-ink-800'
                )}
              >
                <Orbit size={11} /> 星系
              </button>
            </div>
          )}
          {works.length > 0 && view === 'grid' && <span>{works.length} 本</span>}
          {actions}
          <Link href="/app/archive" className="transition hover:text-ink-800">回收站 →</Link>
        </div>
      </div>
      {view === 'grid' || !hasWorks ? grid : <GalaxyView works={works} onExit={() => setView('grid')} />}
    </section>
  );
}

function GalaxyView({ works, onExit }: { works: WorkNode[]; onExit: () => void }) {
  const router = useRouter();
  const [selected, setSelected] = useState<number | null>(null);
  const [reduced, setReduced] = useState(false);
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const apiRef = useRef<WorksSceneApi | null>(null);
  const labelRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const labelW = useRef<Record<number, number>>({});
  const selRef = useRef<number | null>(null);
  selRef.current = selected;

  const showAllLabels = works.length <= 8;

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    setReduced(mq);
    let disposed = false;
    let api: WorksSceneApi | null = null;
    import('./WorksGalaxyScene')
      .then(({ buildWorksScene }) => {
        if (disposed || !canvasRef.current || !stageRef.current) return;
        api = buildWorksScene(canvasRef.current, stageRef.current, works, {
          onSelect: (id) => {
            setSelected(id);
            window.dispatchEvent(new CustomEvent('lj:spatial-hover', { detail: { active: id !== null } }));
          },
          onHover: (id) => {
            window.dispatchEvent(new CustomEvent('lj:spatial-hover', { detail: { active: id !== null } }));
          },
          onLabels: (labels: GalaxyLabel[]) => {
            // 每帧标签写回直接操作 DOM；书多时只显示悬停/选中，避免糊屏
            for (const l of labels) {
              const el = labelRefs.current[l.id];
              if (!el) continue;
              if (!labelW.current[l.id]) labelW.current[l.id] = el.offsetWidth || 90;
              el.style.transform = `translate3d(${l.x - labelW.current[l.id] / 2}px,${l.y}px,0)`;
              // 行星屏幕中心写到 dataset，供外部精确定位
              el.dataset.cx = String(Math.round(l.cx));
              el.dataset.cy = String(Math.round(l.cy));
              const isSel = selRef.current === l.id;
              const op = !l.visible ? 0 : isSel || showAllLabels ? 0.95 : 0;
              el.style.opacity = String(op);
            }
          },
        }, mq);
        apiRef.current = api;
      })
      .catch((err) => console.error('[works-galaxy] load failed', err));
    return () => {
      disposed = true;
      api?.dispose();
      apiRef.current = null;
    };
    // works 数组来自服务端渲染，切换视图时才重建场景
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing) return;
      if (selRef.current != null) {
        setSelected(null);
        apiRef.current?.focus(null);
      } else {
        onExit();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onExit]);

  const selectedNode = works.find((w) => w.id === selected);

  return (
    <div
      className="solar-scene relative overflow-hidden rounded-[1.4rem] hairline shadow-lift"
      style={{ height: 'clamp(420px, 58vh, 640px)' }}
    >
      <div ref={stageRef} className="absolute inset-0" style={{ touchAction: 'none' }}>
        <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" aria-hidden />
        <div className="grain pointer-events-none absolute inset-0 opacity-60" aria-hidden />

        {/* 书名标签（3D 投影） */}
        {works.map((w) => (
          <div
            key={w.id}
            ref={(el) => {
              labelRefs.current[w.id] = el;
            }}
            className="pointer-events-none absolute left-0 top-0 z-[10] whitespace-nowrap text-center"
            style={{ opacity: 0, willChange: 'transform, opacity' }}
          >
            <span className="text-[11px] font-medium text-white/90">{w.title.slice(0, 14)}</span>
            <span className="ml-1 text-[9px] text-white/40">{w.genre}</span>
          </div>
        ))}

        {/* 选中作品的行动卡片 */}
        {selectedNode && (
          <aside
            className="glass-dark absolute bottom-4 left-4 right-4 z-20 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl p-4 sm:right-auto sm:w-[360px] animate-popIn"
            role="region"
            aria-label={`${selectedNode.title} 详情`}
          >
            <div className="min-w-0 flex-1">
              <p className="truncate text-[14px] font-medium text-white">{selectedNode.title}</p>
              <p className="mt-0.5 text-[10.5px] text-white/50">
                {selectedNode.genre} · {selectedNode.finals}/{selectedNode.chapters} 章定稿 ·{' '}
                <span className="num">{selectedNode.words.toLocaleString('zh-CN')}</span> 字
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                className="inline-flex items-center gap-1 rounded-full bg-white px-3.5 py-1.5 text-[11.5px] font-medium text-ink-900 transition hover:bg-white/90"
                onClick={() => router.push(`/app/works/${selectedNode.id}`)}
              >
                继续写作 <ArrowRight size={12} />
              </button>
              <button
                type="button"
                className="grid h-7 w-7 place-items-center rounded-full text-white/50 transition hover:bg-white/10 hover:text-white"
                onClick={() => {
                  setSelected(null);
                  apiRef.current?.focus(null);
                }}
                aria-label="取消选中"
              >
                <X size={13} />
              </button>
            </div>
          </aside>
        )}

        {/* 操作提示 */}
        <div className="pointer-events-none absolute right-3 top-3 z-10">
          <span className="glass-dark rounded-full px-3 py-1.5 text-[10px] text-white/55">
            拖拽环视 · 滚轮缩放 · 点击行星{showAllLabels ? '' : '显示书名'}
          </span>
        </div>
        {reduced && (
          <p className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 text-[10px] text-white/40">
            已减少动态效果：行星静止，仍可点击查看
          </p>
        )}
      </div>
    </div>
  );
}
