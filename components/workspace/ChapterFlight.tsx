'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, ArrowRight, PenLine, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { FlightApi, FlightChapter } from './ChapterFlightScene';

const STATUS_COLOR: Record<string, string> = {
  final: '#6fbfa0',
  draft: '#e2c07f',
  generated: '#b39ce0',
  review: '#b39ce0',
  empty: '#7d8288',
};
const STATUS_LABEL: Record<string, string> = {
  final: '已定稿',
  draft: '草稿',
  generated: 'AI 初稿',
  review: '审阅中',
  empty: '待写',
};

/**
 * 星轨飞行：全屏沉浸体验。一本书的全部章节铺成螺旋星河，
 * 滚轮/拖拽 = 沿河飞行；写过的章节燃烧玉色光，未写的沉在未来之雾；
 * 点击任意章节节点或用底部降落卡直达该章编辑器。Esc 退出。
 */
export function ChapterFlight({
  workId,
  workTitle,
  genre,
  chapters,
  onClose,
}: {
  workId: number;
  workTitle: string;
  genre: string;
  chapters: FlightChapter[];
  onClose: () => void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const apiRef = useRef<FlightApi | null>(null);
  const labelRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const nearRef = useRef<number | null>(null);
  const [nearId, setNearId] = useState<number | null>(chapters[0]?.id ?? null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [progress, setProgress] = useState(0);

  const near = chapters.find((c) => c.id === nearId) ?? null;
  const selected = chapters.find((c) => c.id === selectedId) ?? null;
  const shown = selected ?? near;

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  useEffect(() => {
    let disposed = false;
    let api: FlightApi | null = null;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    import('./ChapterFlightScene')
      .then(({ buildFlightScene }) => {
        if (disposed || !canvasRef.current || !rootRef.current) return;
        api = buildFlightScene(canvasRef.current, rootRef.current, chapters, {
          onNear: (id) => {
            nearRef.current = id;
            setNearId(id);
          },
          onSelect: (id) => setSelectedId(id),
          onProgress: (p) => setProgress(p),
        }, reducedMotion);
        apiRef.current = api;
      })
      .catch((e) => console.error('[flight-build]', e));
    return () => {
      disposed = true;
      api?.dispose();
      apiRef.current = null;
    };
    // chapters 由服务端数据传入，挂载时构建一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if (e.key === 'Escape') return onClose();
      if (e.key === 'ArrowDown' || e.key === 'PageDown') apiRef.current?.nudge(1 / Math.max(chapters.length - 1, 1));
      if (e.key === 'ArrowUp' || e.key === 'PageUp') apiRef.current?.nudge(-1 / Math.max(chapters.length - 1, 1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [chapters.length, onClose]);

  // 章节标签：只显示相机附近 ±4 章
  const nearIndex = near ? chapters.findIndex((c) => c.id === near.id) : -1;
  const visibleLabelIds = useMemo(() => {
    const set = new Set<number>();
    for (let i = Math.max(0, nearIndex - 4); i <= Math.min(chapters.length - 1, nearIndex + 4); i++) set.add(chapters[i].id);
    return set;
  }, [nearIndex, chapters]);

  const jumpToIndex = (idx: number) => {
    const c = chapters[THREE_CLAMP(idx, 0, chapters.length - 1)];
    if (!c) return;
    setNearId(c.id);
    apiRef.current?.jump(chapters.length <= 1 ? 0.5 : idx / (chapters.length - 1));
  };

  return (
    <div className="solar-scene fixed inset-0 z-[90]" role="dialog" aria-modal="true" aria-label={`${workTitle} 星轨飞行`}>
      <div ref={rootRef} className="absolute inset-0" style={{ touchAction: 'none' }}>
        <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" aria-hidden />
        <div className="grain pointer-events-none absolute inset-0 opacity-60" aria-hidden />

        {/* 章节标签 */}
        {chapters.map((c) => (
          <div
            key={c.id}
            ref={(el) => {
              labelRefs.current[c.id] = el;
            }}
            className="pointer-events-none absolute left-0 top-0 z-[10] whitespace-nowrap"
            style={{
              opacity: visibleLabelIds.has(c.id) ? 0.95 : 0,
              transition: 'opacity .3s ease',
              willChange: 'transform, opacity',
            }}
          >
            <span className="text-[11px] font-medium" style={{ color: STATUS_COLOR[c.status] ?? '#fff' }}>
              {c.idx}. {c.title.replace(/^第\s*\d+\s*章[\s·:：.-]*/, '').slice(0, 12)}
            </span>
            {c.words > 0 && <span className="ml-1 text-[9px] text-white/35">{c.words.toLocaleString('zh-CN')} 字</span>}
          </div>
        ))}
      </div>

      {/* 顶部 HUD */}
      <div className="pointer-events-none absolute left-4 top-4 z-20">
        <p className="text-[9.5px] font-medium uppercase tracking-[0.22em] text-white/35">Starflight · {genre}</p>
        <p className="mt-1 text-[17px] font-light tracking-tight text-white">{workTitle}</p>
        <p className="mt-0.5 text-[10px] text-white/40">滚轮 / 拖拽沿星河飞行 · 点击章节降落 · Esc 退出</p>
      </div>
      <button
        type="button"
        className="glass-dark absolute right-4 top-4 z-20 grid h-9 w-9 place-items-center rounded-full text-white/70 transition hover:bg-white/10 hover:text-white"
        onClick={onClose}
        aria-label="退出星轨飞行"
      >
        <X size={15} />
      </button>

      {/* 右侧航路进度条 */}
      <div className="absolute right-5 top-1/2 z-20 hidden -translate-y-1/2 flex-col items-center gap-1 sm:flex" aria-hidden>
        <div className="relative h-56 w-[3px] rounded-full bg-white/12">
          <div
            className="absolute left-0 top-0 w-full rounded-full bg-gradient-to-b from-[#e2c07f] to-[#6fbfa0]"
            style={{ height: `${Math.round(progress * 100)}%` }}
          />
          {chapters.map((c, i) => {
            const t = chapters.length <= 1 ? 0.5 : i / (chapters.length - 1);
            const nearDot = near?.id === c.id;
            return (
              <button
                key={c.id}
                type="button"
                tabIndex={-1}
                aria-hidden
                onClick={() => jumpToIndex(i)}
                className="absolute left-1/2 h-2 w-2 -translate-x-1/2 rounded-full transition-transform hover:scale-150"
                style={{
                  top: `${t * 100}%`,
                  transform: `translate(-50%, -50%) scale(${nearDot ? 1.6 : 1})`,
                  background: nearDot ? '#ffe3ae' : STATUS_COLOR[c.status] ?? '#8a8f98',
                  boxShadow: nearDot ? '0 0 8px rgba(255,214,150,0.9)' : 'none',
                }}
              />
            );
          })}
        </div>
      </div>

      {/* 底部降落卡 */}
      {shown && (
        <div className="glass-dark absolute bottom-5 left-1/2 z-20 flex w-[min(680px,calc(100vw-32px))] -translate-x-1/2 items-center gap-3 rounded-2xl p-3.5 animate-popIn">
          <button
            type="button"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/[0.08] text-white/70 transition hover:bg-white/20 hover:text-white disabled:opacity-30"
            onClick={() => jumpToIndex(chapters.findIndex((c) => c.id === shown.id) - 1)}
            disabled={chapters.findIndex((c) => c.id === shown.id) <= 0}
            aria-label="上一章"
          >
            <ArrowLeft size={14} />
          </button>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="num text-[10px] text-white/40">第 {shown.idx} 章</span>
              <span className="pill !px-2 !py-0 !text-[8.5px]" style={{ background: `${STATUS_COLOR[shown.status]}22`, color: STATUS_COLOR[shown.status] }}>
                {STATUS_LABEL[shown.status] ?? shown.status}
              </span>
              {selected?.id === shown.id && <span className="text-[8.5px] uppercase tracking-[0.16em] text-white/35">已锁定降落点</span>}
            </div>
            <p className="mt-0.5 truncate text-[14px] font-medium text-white">{shown.title}</p>
            <p className="text-[10px] text-white/40">
              {shown.words > 0 ? <span className="num">{shown.words.toLocaleString('zh-CN')}</span> : '尚未'} 字
              {shown.status === 'empty' && <span className="text-white/30"> · 沉在未来之雾里，等你写</span>}
            </p>
          </div>
          <Link
            href={`/app/works/${workId}/chapters/${shown.id}`}
            className={cn(
              'flex shrink-0 items-center gap-1.5 rounded-full px-4 py-2 text-[11.5px] font-medium transition',
              shown.status === 'empty' ? 'bg-white/12 text-white/75 hover:bg-white/20' : 'bg-white text-ink-900 hover:bg-white/90'
            )}
          >
            <PenLine size={12} /> {shown.status === 'empty' ? '去写这一章' : '进入本章'}
          </Link>
          <button
            type="button"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/[0.08] text-white/70 transition hover:bg-white/20 hover:text-white disabled:opacity-30"
            onClick={() => jumpToIndex(chapters.findIndex((c) => c.id === shown.id) + 1)}
            disabled={chapters.findIndex((c) => c.id === shown.id) >= chapters.length - 1}
            aria-label="下一章"
          >
            <ArrowRight size={14} />
          </button>
        </div>
      )}
    </div>
  );
}

const THREE_CLAMP = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
