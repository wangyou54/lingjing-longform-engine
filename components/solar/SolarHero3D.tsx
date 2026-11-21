'use client';

import React, { useEffect, useRef, useState, type CSSProperties } from 'react';
import Link from 'next/link';
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  BarChart3,
  BookOpen,
  Check,
  Clock3,
  Database,
  Fingerprint,
  GitBranch,
  Layers,
  Lightbulb,
  ListChecks,
  MessagesSquare,
  Palette,
  Pause,
  Play,
  Repeat2,
  RotateCcw,
  Search,
  ShieldCheck,
  Sparkles,
  Store,
  TrendingUp,
  Upload,
  Users,
  Wand2,
  X,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { PLANETS, type Planet } from './planets';
import type { HeroSceneApi, HeroLabel } from './SolarHeroScene';

/* ───────────────────────── 基础工具 ───────────────────────── */

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

function rgba(hex: string, a: number) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

const ICONS = {
  Activity, BarChart3, BookOpen, Check, Clock3, Database, Fingerprint, GitBranch,
  Layers, Lightbulb, ListChecks, MessagesSquare, Palette, Repeat2, Search,
  ShieldCheck, Sparkles, Store, TrendingUp, Upload, Users, Wand2, Zap,
} as Record<string, LucideIcon>;

/* ───────────────────────── 主组件 ─────────────────────────
   首页 Hero：真 3D 能力星系。
   - three 场景放在 SolarHeroScene.ts，随本组件动态 import（懒加载 chunk）
   - 拖拽环视 / 滚轮缩放 / 点击行星飞行聚焦（镜头持续跟随行星公转）
   - DOM 只承担文案、标签、面板与控制条；标签坐标由场景每帧投影写回 */
export function SolarHero3D({ signedIn }: { signedIn: boolean }) {
  const [focus, setFocus] = useState<{ planet: string | null; moon: number | null }>({
    planet: null,
    moon: null,
  });
  const [paused, setPaused] = useState(false);
  const [reduced, setReduced] = useState(false);
  const [webglFailed, setWebglFailed] = useState(false);

  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const apiRef = useRef<HeroSceneApi | null>(null);
  const labelRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const labelW = useRef<Record<string, number>>({});
  const focusRef = useRef(focus);
  focusRef.current = focus;

  const planet = focus.planet ? PLANETS.find((p) => p.id === focus.planet) ?? null : null;
  const stage = planet ? 'planet' : 'hub';

  /* 挂载：动态加载 three 与场景（webgl 失败时优雅降级为纯文案首屏） */
  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    setReduced(mq);
    let disposed = false;
    let api: HeroSceneApi | null = null;

    import('./SolarHeroScene')
      .then(({ buildHeroScene }) => {
        if (disposed || !canvasRef.current || !stageRef.current) return;
        api = buildHeroScene(canvasRef.current, stageRef.current, {
          onHover: () => {},
          onFocus: (id) => setFocus({ planet: id, moon: null }),
          onLabels: (labels: HeroLabel[]) => {
            // 每帧的标签写回：直接操作 DOM，不走 React 渲染
            const w = stageRef.current?.clientWidth ?? 0;
            const hub = focusRef.current.planet == null;
            for (const l of labels) {
              const el = labelRefs.current[l.id];
              if (!el) continue;
              if (!labelW.current[l.id]) labelW.current[l.id] = el.offsetWidth || 120;
              el.style.transform = `translate3d(${l.x - labelW.current[l.id] / 2}px,${l.y}px,0)`;
              // 行星屏幕中心写到 dataset，供外部精确定位（自动化测试 / 未来指引动效）
              el.dataset.cx = String(Math.round(l.cx));
              el.dataset.cy = String(Math.round(l.cy));
              let op = l.visible ? (l.front ? 0.95 : 0.4) : 0;
              if (hub && l.x < w * 0.3) op *= clamp((l.x - w * 0.22) / (w * 0.08), 0, 1);
              if (focusRef.current.planet === l.id) op = 0;
              el.style.opacity = String(op);
            }
          },
        }, mq);
        apiRef.current = api;
      })
      .catch((err) => {
        console.error('[solar3d] load failed', err);
        if (!disposed) setWebglFailed(true);
      });

    return () => {
      disposed = true;
      api?.dispose();
      apiRef.current = null;
    };
  }, []);

  useEffect(() => {
    apiRef.current?.setPaused(paused);
  }, [paused]);

  useEffect(() => {
    apiRef.current?.setReduced(reduced);
  }, [reduced]);

  /* Esc 逐层返回：卫星 → 行星 → 星系 */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing) return;
      setFocus((f) => {
        if (f.moon != null) return { ...f, moon: null };
        if (f.planet != null) {
          apiRef.current?.focus(null);
          return { planet: null, moon: null };
        }
        return f;
      });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const replay = () => {
    setFocus({ planet: null, moon: null });
    apiRef.current?.replay();
  };

  const ctaHref = signedIn ? '/app' : '/register';
  const ctaLabel = signedIn ? '进入工作台' : '免费开始写书';

  return (
    <section
      className="solar-scene relative min-h-[100svh] overflow-hidden"
      data-stage={stage}
      aria-label="灵境能力星系"
    >
      {/* 3D 舞台 */}
      <div ref={stageRef} className="absolute inset-0" style={{ touchAction: 'none' }}>
        <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" aria-hidden />

        <div className="solar-veil pointer-events-none absolute inset-0" aria-hidden />
        <div className="grain pointer-events-none absolute inset-0 opacity-70" aria-hidden />

        {/* 行星标签（坐标由 3D 场景每帧投影写回） */}
        {PLANETS.map((p) => (
          <div
            key={p.id}
            ref={(el) => {
              labelRefs.current[p.id] = el;
            }}
            className="pointer-events-none absolute left-0 top-0 z-[16] whitespace-nowrap text-center"
            style={{ opacity: 0, willChange: 'transform, opacity' }}
          >
            <span className="text-[12px] font-medium tracking-wide text-white/85">{p.name}</span>
            <span className="ml-1.5 text-[9.5px] uppercase tracking-[0.14em] text-white/35">{p.en}</span>
          </div>
        ))}

        {/* 面包屑 */}
        {planet && (
          <nav
            className="glass-dark absolute left-4 top-20 z-30 flex items-center gap-1.5 rounded-full py-1.5 pl-1.5 pr-4 text-[12px] text-white/75 md:left-6"
            aria-label="星系路径"
          >
            <button
              type="button"
              className="flex h-6 w-6 items-center justify-center rounded-full text-white/70 transition hover:bg-white/10 hover:text-white"
              onClick={() => {
                setFocus((f) => (f.moon != null ? { ...f, moon: null } : { planet: null, moon: null }));
                apiRef.current?.focus(null);
              }}
              aria-label="返回星系"
            >
              <ArrowLeft size={13} />
            </button>
            <button
              type="button"
              className="transition hover:text-white"
              onClick={() => {
                setFocus({ planet: null, moon: null });
                apiRef.current?.focus(null);
              }}
            >
              能力星系 <em className="not-italic text-white/35">Galaxy</em>
            </button>
            <span className="text-white/25">/</span>
            <span style={{ color: planet.color }}>{planet.name}</span>
            {focus.moon != null && planet.moons[focus.moon] && (
              <>
                <span className="text-white/25">/</span>
                <b className="font-medium text-white/90">{planet.moons[focus.moon].title}</b>
              </>
            )}
          </nav>
        )}

        {/* 动画控制 */}
        <div
          className="glass-dark absolute right-4 top-20 z-30 flex items-center gap-0.5 rounded-full p-1 md:right-6"
          role="toolbar"
          aria-label="动画控制"
        >
          <button
            type="button"
            className="grid h-7 w-7 place-items-center rounded-full text-white/60 transition hover:bg-white/10 hover:text-white"
            onClick={replay}
            aria-label="重播开场"
            title="重播开场"
          >
            <RotateCcw size={13} />
          </button>
          <button
            type="button"
            className="grid h-7 w-7 place-items-center rounded-full text-white/60 transition hover:bg-white/10 hover:text-white"
            onClick={() => setPaused((v) => !v)}
            aria-pressed={paused}
            aria-label={paused ? '继续运转' : '暂停运转'}
            title={paused ? '继续运转' : '暂停运转'}
          >
            {paused ? <Play size={13} /> : <Pause size={13} />}
          </button>
        </div>

        {/* 底部能力速览 */}
        <div className="glass-dark solar-dock absolute bottom-6 left-1/2 z-30 hidden -translate-x-1/2 items-center gap-5 rounded-full px-5 py-2.5 md:flex">
          {[
            ['百万字', '分层记忆'],
            ['整章', '流式生成'],
            ['批量', '断点续跑'],
            ['多模型', '多格式导出'],
          ].map(([n, label]) => (
            <span key={label} className="flex items-baseline gap-1.5">
              <b className="num text-[14px] font-medium text-white">{n}</b>
              <span className="text-[11px] text-white/45">{label}</span>
            </span>
          ))}
          <span className="h-4 w-px bg-white/15" aria-hidden />
          <span className="flex items-center gap-1.5 text-[11px] text-white/45">
            <i
              className="h-1.5 w-1.5 animate-pulse-soft rounded-full"
              style={{ background: '#e2c07f', boxShadow: '0 0 8px rgba(226,192,127,.8)' }}
              aria-hidden
            />
            拖拽环视星系 · 点击行星聚焦能力
          </span>
        </div>
      </div>

      {/* 文案列 */}
      <div className="pointer-events-none relative z-20 mx-auto flex min-h-[100svh] max-w-6xl flex-col justify-start px-6 pb-10 pt-28 sm:px-10 md:justify-center md:px-14 md:pt-10 lg:px-20">
        <div className="solar-copy max-w-md">
          <div className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/[0.06] px-3.5 py-1.5 text-[11.5px] text-white/70 backdrop-blur">
            <span className="h-1.5 w-1.5 rounded-full bg-jade-400 shadow-[0_0_8px_rgba(95,166,141,.9)]" />
            外置记忆库驱动的 AI 长篇小说工作台
            <span className="text-white/35">/</span>
            <span className="text-white/55">3D 星系</span>
          </div>
          <h1 className="mt-7 text-balance text-[clamp(32px,6.4vw,56px)] font-light leading-[1.1] tracking-[-0.045em] text-white">
            让 AI 记住
            <br />
            你写的五十万字。
          </h1>
          <p className="mt-6 max-w-sm text-[14px] leading-[1.95] text-white/70">
            记忆是这方星系的恒星，六大能力围绕它运转。写前按需检索，写后自动回写；人定方向，AI 出力。
          </p>
          <div className="pointer-events-auto mt-9 flex flex-wrap items-center gap-3">
            <Link
              href={ctaHref}
              className="inline-flex items-center gap-1.5 rounded-full bg-white px-6 py-3 text-[14px] font-medium text-ink-900 shadow-lift transition hover:bg-white/90"
            >
              {ctaLabel} <ArrowRight size={15} />
            </Link>
            <a
              href="#features"
              className="inline-flex items-center gap-1.5 rounded-full border border-white/25 bg-white/[0.06] px-5 py-3 text-[13.5px] text-white/85 backdrop-blur transition hover:border-white/40 hover:bg-white/10"
            >
              看看它能做什么
            </a>
          </div>
          <p className="mt-5 text-[11px] text-white/45">
            {signedIn ? '继续上次的进度 · 或在作品库新建一本' : '注册即赠 8000 积分 · 无需配置模型 Key 即可体验完整流程'}
          </p>
        </div>
      </div>

      {/* WebGL 不可用时的兜底提示（保留文案与 CTA，页面不受损） */}
      {webglFailed && (
        <p className="absolute bottom-24 left-1/2 z-20 -translate-x-1/2 rounded-full bg-white/10 px-4 py-1.5 text-[11px] text-white/60 backdrop-blur">
          当前浏览器不支持 3D 星系，已切换为静态展示
        </p>
      )}

      {/* 行星详情面板 */}
      {planet && (
        <PlanetPanel
          key={planet.id}
          planet={planet}
          activeMoon={focus.moon}
          signedIn={signedIn}
          onMoon={(i) => setFocus({ planet: planet.id, moon: i < 0 ? null : i })}
          onClose={() => {
            setFocus({ planet: null, moon: null });
            apiRef.current?.focus(null);
          }}
        />
      )}
    </section>
  );
}

/* ───────────────────────── 详情面板 ───────────────────────── */

function useCountUp(value: number, dur = 900) {
  const [v, setV] = useState(0);
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setV(value);
      return;
    }
    let raf = 0;
    const t0 = performance.now();
    const run = (now: number) => {
      const p = Math.min(1, (now - t0) / dur);
      setV(Math.round(value * (1 - Math.pow(1 - p, 3))));
      if (p < 1) raf = requestAnimationFrame(run);
    };
    raf = requestAnimationFrame(run);
    return () => cancelAnimationFrame(raf);
  }, [value, dur]);
  return v;
}

function PlanetPanel({
  planet,
  activeMoon,
  signedIn,
  onMoon,
  onClose,
}: {
  planet: Planet;
  activeMoon: number | null;
  signedIn: boolean;
  onMoon: (i: number) => void;
  onClose: () => void;
}) {
  const num = useCountUp(planet.stat.value);
  return (
    <aside
      role="region"
      aria-label={`${planet.name} 能力详情`}
      className="glass-dark solar-in fixed inset-x-3 bottom-3 z-40 max-h-[64vh] overflow-y-auto rounded-3xl p-5 md:absolute md:inset-auto md:bottom-6 md:right-6 md:top-24 md:max-h-none md:w-[380px]"
      style={{ '--pc': planet.color } as CSSProperties}
    >
      <header className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span
            className="planet-sphere block h-4 w-4"
            style={{ '--pc': planet.color, '--pd': planet.dark, '--pg': planet.glow } as CSSProperties}
            aria-hidden
          />
          <h2 className="text-[16px] font-medium tracking-tight text-white">
            {planet.name}
            <em className="ml-1.5 text-[10.5px] font-normal uppercase not-italic tracking-[0.16em] text-white/35">
              {planet.en}
            </em>
          </h2>
        </div>
        <button
          type="button"
          className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-white/50 transition hover:bg-white/10 hover:text-white"
          onClick={onClose}
          aria-label="返回星系"
        >
          <X size={14} />
        </button>
      </header>

      <p className="mt-3.5 text-[12.5px] leading-[1.85] text-white/60">{planet.tagline}</p>

      <div className="mt-4 flex items-end justify-between rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3">
        <div>
          <span className="num text-[26px] font-light leading-none text-white">{num}</span>
          <span className="ml-0.5 text-[12px] text-white/55">{planet.stat.suffix}</span>
        </div>
        <span className="pb-0.5 text-right text-[10.5px] leading-snug text-white/45">{planet.stat.label}</span>
      </div>

      <ul className="mt-4 space-y-1.5">
        {planet.moons.map((m, i) => {
          const Ico = ICONS[m.icon];
          const on = activeMoon === i;
          return (
            <li key={m.title} className="solar-rise" style={{ animationDelay: `${120 + i * 70}ms` }}>
              <button
                type="button"
                onClick={() => onMoon(on ? -1 : i)}
                aria-pressed={on}
                className={`flex w-full items-start gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${
                  on ? 'bg-white/[0.07]' : 'hover:bg-white/[0.045]'
                }`}
                style={on ? { boxShadow: `inset 2px 0 0 ${planet.color}` } : undefined}
              >
                <span
                  className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg"
                  style={{ background: rgba(planet.color, 0.14), color: planet.color }}
                  aria-hidden
                >
                  {Ico && <Ico size={14} strokeWidth={1.8} />}
                </span>
                <span>
                  <span className="flex items-center gap-2 text-[13px] font-medium text-white/90">
                    {m.title}
                    {on && <span className="text-[9.5px] uppercase tracking-[0.14em] text-white/40">查看中</span>}
                  </span>
                  <span className="mt-1 block text-[11.5px] leading-[1.75] text-white/50">{m.desc}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>

      <Link
        href={signedIn ? '/app' : '/register'}
        className="mt-5 flex w-full items-center justify-center gap-1.5 rounded-full bg-white px-5 py-2.5 text-[13px] font-medium text-ink-900 transition hover:bg-white/90"
      >
        {signedIn ? '进入工作台体验' : '免费开始写书'} <ArrowRight size={14} />
      </Link>
      <p className="mt-2.5 text-center text-[10.5px] text-white/35">卫星 = 该能力域的具体功能 · 拖拽可环视星系</p>
    </aside>
  );
}
