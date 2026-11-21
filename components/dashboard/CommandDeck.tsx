'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, ArrowRight, BookOpen, X } from 'lucide-react';
import { cn } from '@/lib/utils';
// three 场景按需加载：类型静态引入，构建函数在首屏可交互后再动态 import
import type { DeckLabels, DeckSceneApi, DeckWork } from './CommandDeckScene';

/** 卫星状态 → 颜色（与场景里一致） */
const STATUS_COLOR: Record<string, string> = {
  final: '#6fbfa0',
  draft: '#e2c07f',
  generated: '#b39ce0',
  review: '#b39ce0',
  empty: '#8a8f98',
};
const STATUS_LABEL: Record<string, string> = {
  final: '定稿',
  draft: '草稿',
  generated: 'AI 初稿',
  review: '审阅中',
  empty: '待写',
};

/**
 * 指挥舱「创作星轨」：三层下钻的实时创作图谱。
 * 恒星 = 记忆核心 · 行星 = 每本书 · 卫星 = 每一章（状态着色、字数定大小）。
 * 点书 → 镜头飞掠 + 章节卫星伞状展开 + 右侧作品分析面板；
 * 点章节卫星 → 面板定位该章，可一键进入编辑器。Esc 逐层返回。
 */
export function CommandDeck({ works }: { works: DeckWork[] }) {
  const [selectedWork, setSelectedWork] = useState<number | null>(null);
  const [selectedChapter, setSelectedChapter] = useState<number | null>(null);

  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const apiRef = useRef<DeckSceneApi | null>(null);
  const workLabelRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const moonLabelRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const labelW = useRef<Record<string, number>>({});
  const selRef = useRef({ work: null as number | null, chapter: null as number | null });
  selRef.current = { work: selectedWork, chapter: selectedChapter };

  const work = selectedWork != null ? works.find((w) => w.id === selectedWork) ?? null : null;
  const chapter = selectedChapter != null ? work?.chapters.find((c) => c.id === selectedChapter) ?? null : null;

  useEffect(() => {
    let disposed = false;
    let api: DeckSceneApi | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let idleId: number | null = null;
    let raf = 0;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const build = () => {
      import('./CommandDeckScene')
        .then(({ buildDeckScene }) => {
          if (disposed || !canvasRef.current || !stageRef.current) return;
          api = buildDeckScene(canvasRef.current, stageRef.current, works, {
            onSelectWork: (id) => setSelectedWork(id),
            onSelectChapter: (id) => setSelectedChapter(id),
            onLabels: (labels: DeckLabels) => {
              for (const l of labels.works) {
                const el = workLabelRefs.current[l.id];
                if (!el) continue;
                if (!labelW.current['w' + l.id]) labelW.current['w' + l.id] = el.offsetWidth || 90;
                el.style.transform = `translate3d(${l.x - labelW.current['w' + l.id] / 2}px,${l.y}px,0)`;
                el.style.opacity = l.visible ? '0.95' : '0';
              }
              for (const l of labels.moons) {
                const el = moonLabelRefs.current[l.id];
                if (!el) continue;
                if (!labelW.current['m' + l.id]) labelW.current['m' + l.id] = el.offsetWidth || 70;
                el.style.transform = `translate3d(${l.x - labelW.current['m' + l.id] / 2}px,${l.y - 16}px,0)`;
                el.style.opacity = l.visible ? '0.95' : '0';
              }
            },
          }, mq);
          apiRef.current = api;
        })
        .catch((e) => {
          (window as unknown as { __deckErr?: string }).__deckErr = e instanceof Error ? e.stack?.slice(0, 600) ?? e.message : String(e);
          console.error('[deck-build]', e);
        });
    };

    // 首屏可交互后再拉 three 场景，避免 3D 包阻塞工作台首次响应
    raf = window.requestAnimationFrame(() => {
      const w = window as Window & {
        requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      };
      if (w.requestIdleCallback) idleId = w.requestIdleCallback(build, { timeout: 800 });
      else timer = setTimeout(build, 120);
    });

    return () => {
      disposed = true;
      window.cancelAnimationFrame(raf);
      if (idleId != null) {
        (window as Window & { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback?.(idleId);
      }
      if (timer) clearTimeout(timer);
      api?.dispose();
      apiRef.current = null;
    };
    // works 由服务端渲染传入，挂载时构建一次场景
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing) return;
      if (selRef.current.chapter != null) {
        setSelectedChapter(null);
      } else if (selRef.current.work != null) {
        setSelectedWork(null);
        apiRef.current?.focus(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const statusCount = (w: DeckWork, st: string) => w.chapters.filter((c) => c.status === st).length;

  return (
    <section
      className="solar-scene relative overflow-hidden rounded-[1.5rem] ring-1 ring-white/10 shadow-lift"
      style={{ height: 'clamp(480px, 60vh, 660px)' }}
      aria-label="创作星轨"
    >
      <div ref={stageRef} className="absolute inset-0" style={{ touchAction: 'none' }}>
        <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" aria-hidden />
        <div className="grain pointer-events-none absolute inset-0 opacity-60" aria-hidden />

        {/* 书名标签 */}
        {works.map((w) => (
          <div
            key={w.id}
            ref={(el) => {
              workLabelRefs.current[w.id] = el;
            }}
            className="pointer-events-none absolute left-0 top-0 z-[10] whitespace-nowrap"
            style={{ opacity: 0, willChange: 'transform, opacity' }}
          >
            <span className="text-[11px] font-medium text-white/90">{w.title.slice(0, 12)}</span>
            <span className="ml-1 text-[9px] text-white/40">{w.genre}</span>
          </div>
        ))}

        {/* 章节卫星标签（聚焦态：悬停/选中才显示） */}
        {works.flatMap((w) =>
          w.chapters.map((c) => (
            <div
              key={c.id}
              ref={(el) => {
                moonLabelRefs.current[c.id] = el;
              }}
              className="pointer-events-none absolute left-0 top-0 z-[10] whitespace-nowrap"
              style={{ opacity: 0, willChange: 'transform, opacity' }}
            >
              <span className="text-[10px] font-medium" style={{ color: STATUS_COLOR[c.status] ?? '#fff' }}>
                {c.idx}. {c.title.replace(/^第\s*\d+\s*章[\s·:：.-]*/, '').slice(0, 8)}
              </span>
            </div>
          ))
        )}

        {/* 星系态 HUD */}
        {selectedWork == null && (
          <>
            <div className="pointer-events-none absolute left-4 top-3.5">
              <p className="text-[9.5px] font-medium uppercase tracking-[0.22em] text-white/35">Command deck · Creation orbit</p>
              <p className="mt-1 text-[12.5px] text-white/75">
                恒星 = 记忆核心 · <span className="text-white/90">行星 = 你的 {works.length} 本书</span> · 卫星 = 每一章
              </p>
            </div>
            <div className="pointer-events-none absolute bottom-3 left-4 flex flex-wrap items-center gap-3 text-[9.5px] text-white/50">
              {['final', 'draft', 'generated', 'empty'].map((s) => (
                <span key={s} className="flex items-center gap-1.5">
                  <i className="h-1.5 w-1.5 rounded-full" style={{ background: STATUS_COLOR[s], boxShadow: `0 0 6px ${STATUS_COLOR[s]}` }} aria-hidden />
                  {STATUS_LABEL[s]}
                </span>
              ))}
            </div>
            <div className="pointer-events-none absolute right-3.5 top-3.5">
              <span className="glass-dark rounded-full px-3 py-1.5 text-[9.5px] text-white/55">拖拽环视 · 点击行星进入作品</span>
            </div>
          </>
        )}

        {/* 聚焦态面包屑 */}
        {work && (
          <nav className="glass-dark absolute left-3.5 top-3.5 z-30 flex items-center gap-1.5 rounded-full py-1.5 pl-1.5 pr-4 text-[11.5px] text-white/75" aria-label="星轨路径">
            <button
              type="button"
              className="flex h-6 w-6 items-center justify-center rounded-full text-white/70 transition hover:bg-white/10 hover:text-white"
              onClick={() => {
                setSelectedWork(null);
                setSelectedChapter(null);
                apiRef.current?.focus(null);
              }}
              aria-label="返回星轨"
            >
              <ArrowLeft size={12} />
            </button>
            <span>创作星轨</span>
            <span className="text-white/25">/</span>
            <b className="font-medium text-white">{work.title}</b>
            {chapter && (
              <>
                <span className="text-white/25">/</span>
                <span style={{ color: STATUS_COLOR[chapter.status] }}>
                  第 {chapter.idx} 章
                </span>
              </>
            )}
          </nav>
        )}
      </div>

      {/* 作品分析面板（右侧） */}
      {work && (
        <aside
          role="region"
          aria-label={`${work.title} 作品面板`}
          className="glass-dark solar-in absolute bottom-3 right-3 top-3 z-30 flex w-[300px] flex-col overflow-hidden rounded-2xl p-4 max-[640px]:inset-x-3 max-[640px]:top-auto max-[640px]:max-h-[58%]"
        >
          <header className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h2 className="truncate text-[15px] font-medium tracking-tight text-white">{work.title}</h2>
              <p className="mt-0.5 text-[10px] text-white/45">
                {work.genre} · <span className="num">{work.finals}/{work.total}</span> 章定稿 ·{' '}
                <span className="num">{work.words.toLocaleString('zh-CN')}</span> 字
              </p>
            </div>
            <button
              type="button"
              className="grid h-6 w-6 shrink-0 place-items-center rounded-full text-white/50 transition hover:bg-white/10 hover:text-white"
              onClick={() => {
                setSelectedWork(null);
                setSelectedChapter(null);
                apiRef.current?.focus(null);
              }}
              aria-label="返回星轨"
            >
              <X size={13} />
            </button>
          </header>

          {/* 章节卫星图例（状态分布） */}
          <div className="mt-3 flex flex-wrap gap-1.5">
            {['final', 'generated', 'review', 'draft', 'empty']
              .map((s) => ({ s, n: statusCount(work, s) }))
              .filter(({ n }) => n > 0)
              .map(({ s, n }) => (
                <span key={s} className="flex items-center gap-1 rounded-full bg-white/[0.06] px-2 py-0.5 text-[9px] text-white/60">
                  <i className="h-1.5 w-1.5 rounded-full" style={{ background: STATUS_COLOR[s], boxShadow: `0 0 5px ${STATUS_COLOR[s]}` }} aria-hidden />
                  {STATUS_LABEL[s]} <span className="num">{n}</span>
                </span>
              ))}
          </div>

          {/* 章节列表 = 卫星清单 */}
          <div className="mt-3 min-h-0 flex-1 overflow-y-auto pr-0.5">
            <p className="mb-1.5 text-[9px] uppercase tracking-[0.18em] text-white/30">Chapters · 点击直达</p>
            <div className="stagger space-y-1">
              {work.chapters.map((c) => {
                const on = selectedChapter === c.id;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      setSelectedChapter(on ? null : c.id);
                      apiRef.current?.focus(work.id);
                    }}
                    aria-pressed={on}
                    className={cn(
                      'flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors',
                      on ? 'bg-white/[0.09] ring-1 ring-white/25' : 'hover:bg-white/[0.05]'
                    )}
                  >
                    <i
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ background: STATUS_COLOR[c.status] ?? '#8a8f98', boxShadow: `0 0 6px ${STATUS_COLOR[c.status] ?? '#8a8f98'}` }}
                      aria-hidden
                    />
                    <span className="num w-6 shrink-0 text-[9.5px] text-white/40">{c.idx}</span>
                    <span className="min-w-0 flex-1 truncate text-[11px] text-white/80">
                      {c.title.replace(/^第\s*\d+\s*章[\s·:：.-]*/, '')}
                    </span>
                    <span className="num shrink-0 text-[9px] text-white/35">{c.words.toLocaleString('zh-CN')}</span>
                    <ArrowRight size={11} className="shrink-0 text-white/30" />
                  </button>
                );
              })}
            </div>
          </div>

          <div className="mt-3 flex gap-1.5">
            <Link
              href={chapter ? `/app/works/${work.id}/chapters/${chapter.id}` : `/app/works/${work.id}`}
              className={cn(
                'flex flex-1 items-center justify-center gap-1.5 rounded-full px-3 py-2 text-[11.5px] font-medium transition',
                chapter ? 'bg-white text-ink-900 hover:bg-white/90' : 'bg-white/12 text-white/70'
              )}
              aria-disabled={!chapter}
            >
              <BookOpen size={12} /> {chapter ? `进入第 ${chapter.idx} 章` : '打开作品总览'}
            </Link>
            <Link
              href={`/app/works/${work.id}`}
              className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/12 text-white/70 transition hover:bg-white/20 hover:text-white"
              aria-label="打开作品总览"
              title="打开作品总览"
            >
              <ArrowRight size={14} />
            </Link>
          </div>
        </aside>
      )}
    </section>
  );
}
