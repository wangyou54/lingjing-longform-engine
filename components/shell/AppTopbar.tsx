'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ClipboardCheck,
  Compass,
  LogOut,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { LogoMark } from '@/components/Logo';
import { WorkCover } from '@/components/ui/WorkCover';
import { Meter } from '@/components/ui/Meter';
import { QuotaStackedBar } from '@/components/billing/QuotaPoolCard';
import { logoutAction } from '@/lib/actions/auth';
import type { QuotaPoolSnapshot } from '@/lib/quota-pool';
import { emitSpatialHover, emitSpatialPulse } from '@/lib/spatial-events';
import { cn, fmt } from '@/lib/utils';
import { getWorkspaceNavGroups, type SideWork } from './nav-items';

const PAGE_LABEL: Record<string, string> = {
  '/app': '工作台',
  '/app/rankscan': '热榜风向',
  '/app/insights': 'AI 解读',
  '/app/skills': '技能广场',
  '/app/styles': '文风广场',
  '/app/styles/new': '新建文风',
  '/app/review': '随身审阅',
  '/app/archive': '回收站',
  '/app/billing': '算力与计费',
  '/app/settings': '设置',
};

const ADMIN_LABEL: Record<string, string> = {
  '': '概览',
  users: '用户',
  works: '作品',
  billing: '订单与计费',
  coupons: '优惠券',
  announcements: '公告',
  pricing: '定价',
  rankscan: '榜单',
  skills: '技能',
  styles: '文风',
  credits: '算力',
  audit: '审计',
  tasks: '任务',
};

function trail(pathname: string, activeWork?: SideWork): string[] {
  if (pathname.startsWith('/admin')) {
    const seg = pathname.split('/')[2] ?? '';
    return ['运营后台', ADMIN_LABEL[seg] ?? '概览'];
  }
  if (pathname === '/app' || pathname === '/app/') return [];
  const exact = PAGE_LABEL[pathname];
  if (exact) return [exact];
  if (/^\/app\/works\/[^/]+\/chapters\//.test(pathname)) {
    return [activeWork?.title || '作品', '章节编辑'];
  }
  if (/^\/app\/works\/[^/]+$/.test(pathname)) return [activeWork?.title || '作品空间'];
  return [PAGE_LABEL[pathname] ?? '工作台'];
}

function spatialCoord(pathname: string): { code: string; label: string; dot: string } {
  if (pathname === '/app' || pathname === '/app/') return { code: 'L1', label: '创作星域', dot: 'bg-[#7c9cff]' };
  if (/^\/app\/works\/[^/]+\/chapters\//.test(pathname)) return { code: 'L3', label: '写作舱', dot: 'bg-[#dfe7ff]' };
  if (/^\/app\/works\/[^/]+/.test(pathname)) return { code: 'L2', label: '作品轨道', dot: 'bg-[#f0a35e]' };
  return { code: 'L4', label: '空间站', dot: 'bg-[#6fbfa0]' };
}

function isActivePath(pathname: string, href: string) {
  if (href === '/app') {
    // 工作台频道：工作台本身 + 作品轨道下的所有页面（作品属于创作通道）
    return pathname === '/app' || pathname === '/app/' || pathname.startsWith('/app/works/');
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}

/**
 * 舰桥指挥栏（顶部导航）：
 * - 左舷：品牌 + 当前空间坐标 / 面包屑读数；
 * - 中部：创作 / 探索 / 空间三组频道轨道，选中项用滑动的白色光舱标记；
 * - 右舷：作品轨道切换、⌘K 指令、额度池、账号星港菜单。
 */
export function AppTopbar({
  user,
  works,
  quotaPool,
}: {
  user: { id: number; name: string; role: string; plan: string; points: number };
  works: SideWork[];
  quotaPool: QuotaPoolSnapshot;
}) {
  const pathname = usePathname();
  const [mod, setMod] = useState('⌘');
  const [menuOpen, setMenuOpen] = useState<'works' | 'quota' | 'user' | null>(null);
  const barRef = useRef<HTMLElement>(null);
  const railRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  // 滑动式激活光舱：频道数量随权限变化，量出选中项的位置再滑过去
  const [pill, setPill] = useState({ x: 0, w: 0, ready: false });
  const syncPill = useCallback(() => {
    const el = listRef.current;
    if (!el) return;
    const active = el.querySelector<HTMLElement>('[data-active="true"]');
    if (!active) {
      setPill((p) => (p.ready ? { ...p, ready: false } : p));
      return;
    }
    const x = active.offsetLeft;
    const w = active.offsetWidth;
    setPill((p) => (p.x === x && p.w === w && p.ready ? p : { x, w, ready: true }));
  }, []);

  useEffect(() => {
    if (!/mac|iphone|ipad/i.test(navigator.userAgent)) setMod('Ctrl');
  }, []);

  useEffect(() => {
    setMenuOpen(null);
  }, [pathname]);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointer = (e: MouseEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) setMenuOpen(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(null);
    };
    window.addEventListener('mousedown', onPointer);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onPointer);
      window.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  useLayoutEffect(syncPill, [syncPill, pathname]);

  // 字体加载完、容器尺寸变化后重新对位
  useEffect(() => {
    const el = listRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(syncPill);
    ro.observe(el);
    document.fonts?.ready.then(syncPill).catch(() => {});
    return () => ro.disconnect();
  }, [syncPill]);

  // 当前频道若在横向可视区外，进入页面后自动滚到它
  useEffect(() => {
    const el = railRef.current;
    const list = listRef.current;
    if (!el || !list) return;
    const active = list.querySelector<HTMLElement>('[data-active="true"]');
    if (!active) return;
    const a = active.getBoundingClientRect();
    const s = el.getBoundingClientRect();
    const pad = 24;
    const behavior: ScrollBehavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      ? 'auto'
      : 'smooth';
    if (a.left < s.left + pad) {
      el.scrollTo({ left: el.scrollLeft + (a.left - s.left) - pad, behavior });
    } else if (a.right > s.right - pad) {
      el.scrollTo({ left: el.scrollLeft + (a.right - s.right) + pad, behavior });
    }
  }, [pathname]);

  if (/\/chapters\//.test(pathname)) return null;

  const workMatch = pathname.match(/^\/app\/works\/(\d+)/);
  const activeWorkId = workMatch ? Number(workMatch[1]) : null;
  const activeWork = activeWorkId ? works.find((w) => w.id === activeWorkId) : undefined;
  const crumb = trail(pathname, activeWork);
  const coord = spatialCoord(pathname);
  const groups = getWorkspaceNavGroups(user.role === 'admin');
  const locate =
    pathname === '/app' || pathname === '/app/'
      ? `${coord.code} · ${coord.label}`
      : crumb.length
        ? [coord.code, ...crumb].join(' / ')
        : `${coord.code} · ${coord.label}`;

  return (
    <header
      ref={barRef}
      className="spatial-hud sticky top-2 z-40 mb-4 hidden h-14 items-stretch overflow-visible rounded-[1.15rem] lg:flex"
      aria-label="空间指挥导航栏"
    >
      {/* 左舷：品牌 + 空间坐标读数 */}
      <div className="flex shrink-0 items-center gap-2.5 rounded-l-[1.15rem] border-r border-white/[0.07] pl-3.5 pr-3">
        <Link
          href="/app"
          onClick={() => emitSpatialPulse('ai')}
          className="flex shrink-0 items-center gap-2.5 rounded-xl transition hover:opacity-85"
          aria-label="灵境工作台"
        >
          <LogoMark className="h-7 w-7" />
          <span className="hidden leading-none sm:block">
            <span className="block text-[13.5px] font-semibold tracking-tight text-white">灵境</span>
            <span className="mt-1 block max-w-[168px] truncate text-[9px] text-white/38">{locate}</span>
          </span>
        </Link>
      </div>

      {/* 中部：频道轨道 —— lg 只露图标当「信号桥」，xl 展开为铭牌 */}
      <nav className="relative flex min-w-0 flex-1 items-center" aria-label="工作台频道">
        <div
          ref={railRef}
          className="flex min-w-0 flex-1 items-center overflow-x-auto overflow-y-hidden pl-2 pr-1 no-scrollbar"
        >
          <div
            ref={listRef}
            className="relative flex min-w-full items-center justify-center xl:justify-start"
          >
            <span
              aria-hidden
              className={cn(
                'pointer-events-none absolute inset-y-2 left-0 z-0 rounded-full bg-white transition-[transform,width,opacity] duration-300 [transition-timing-function:cubic-bezier(.16,1,.3,1)]',
                pill.ready ? 'opacity-100 shadow-[0_0_18px_rgba(200,220,255,0.35)]' : 'opacity-0'
              )}
              style={{ transform: `translateX(${pill.x}px)`, width: pill.w || 1 }}
            />
            {groups.map((group, gi) => (
              <div key={group.title} className="flex shrink-0 items-center">
                {gi > 0 && <span aria-hidden className="mx-1 h-3.5 w-px shrink-0 bg-white/10" />}
                {group.items.map((item) => {
                  const active = isActivePath(pathname, item.href);
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      title={`${item.label} · ${item.hint}`}
                      aria-label={item.label}
                      data-active={active ? 'true' : undefined}
                      aria-current={active ? 'page' : undefined}
                      onClick={() => emitSpatialPulse('ai')}
                      className={cn(
                        'relative z-[1] inline-flex h-8 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-2 text-[11px] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40 xl:justify-start xl:px-1',
                        active
                          ? 'font-medium text-ink-900'
                          : 'text-white/55 hover:bg-white/[0.07] hover:text-white'
                      )}
                    >
                      <item.icon
                        size={13}
                        strokeWidth={1.8}
                        className={cn('shrink-0 xl:hidden', active ? 'text-ink-900' : 'text-white/45')}
                      />
                      <span className="hidden xl:inline">{item.label}</span>
                    </Link>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      </nav>

      {/* 右舷：作品切换 / 指令 / 额度 / 账号 */}
      <div className="flex shrink-0 items-center gap-1.5 rounded-r-[1.15rem] border-l border-white/[0.07] px-2.5">
        <div className="relative hidden xl:block">
          <button
            type="button"
            onClick={() => setMenuOpen((v) => (v === 'works' ? null : 'works'))}
            aria-expanded={menuOpen === 'works'}
            aria-haspopup="menu"
            title="切换当前作品"
            className={cn(
              'flex h-8 items-center gap-1.5 rounded-full border px-2 text-[11px] transition',
              menuOpen === 'works'
                ? 'border-white/25 bg-white/[0.12] text-white'
                : 'border-white/10 bg-white/[0.04] text-white/65 hover:border-white/20 hover:bg-white/[0.08] hover:text-white'
            )}
          >
            {activeWork ? (
              <WorkCover
                coverUrl={activeWork.cover_url}
                title={activeWork.title}
                genre={activeWork.genre}
                coverStyleKey={activeWork.cover_style}
                preset="side"
              />
            ) : (
              <Compass size={13} className="text-[#7c9cff]" />
            )}
            <span className="max-w-[112px] truncate">
              {activeWork ? activeWork.title : `作品 (${works.length})`}
            </span>
            <ChevronDown
              size={11}
              className={cn(
                'text-white/40 transition-transform duration-200',
                menuOpen === 'works' && 'rotate-180'
              )}
            />
          </button>

          {menuOpen === 'works' && (
            <div
              role="menu"
              className="spatial-hud spatial-enter absolute right-0 top-[calc(100%+10px)] z-50 w-[310px] overflow-hidden rounded-2xl !bg-[#0b0e18]/95 p-2 shadow-[0_32px_90px_-20px_rgba(0,0,0,0.9)] ring-1 ring-white/15"
            >
              <div className="flex items-center justify-between px-2.5 py-1.5">
                <span className="text-[10px] font-medium uppercase tracking-[0.16em] text-white/40">
                  快速切换作品
                </span>
                <Link
                  href="/app?new=1"
                  onClick={() => {
                    setMenuOpen(null);
                    emitSpatialPulse('ai');
                  }}
                  className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2 py-0.5 text-[10.5px] text-white/80 transition hover:bg-white/20"
                >
                  <Plus size={11} /> 新建
                </Link>
              </div>
              <div className="mt-1 max-h-[300px] space-y-1 overflow-y-auto pr-0.5">
                {works.length === 0 ? (
                  <p className="px-3 py-6 text-center text-[11.5px] text-white/40">暂无活跃作品</p>
                ) : (
                  works.slice(0, 10).map((w) => {
                    const isCurrent = w.id === activeWorkId;
                    return (
                      <Link
                        key={w.id}
                        href={`/app/works/${w.id}`}
                        role="menuitem"
                        onMouseEnter={() => emitSpatialHover(true)}
                        onMouseLeave={() => emitSpatialHover(false)}
                        onClick={() => {
                          setMenuOpen(null);
                          emitSpatialPulse('ai');
                        }}
                        className={cn(
                          'flex items-center gap-2.5 rounded-xl px-2.5 py-2 transition',
                          isCurrent ? 'bg-white/[0.12] ring-1 ring-white/15' : 'hover:bg-white/[0.07]'
                        )}
                      >
                        <WorkCover
                          coverUrl={w.cover_url}
                          title={w.title}
                          genre={w.genre}
                          coverStyleKey={w.cover_style}
                          preset="side"
                          className="shrink-0"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[12px] font-medium text-white/90">{w.title}</p>
                          <p className="truncate text-[10px] text-white/40">{w.genre}</p>
                        </div>
                        {isCurrent && (
                          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#f0a35e] shadow-[0_0_8px_#f0a35e]" />
                        )}
                      </Link>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => {
            emitSpatialPulse('ai');
            window.dispatchEvent(new CustomEvent('lj:cmd'));
          }}
          title="指令面板"
          className="flex h-8 items-center gap-1.5 rounded-full px-2 text-[11px] text-white/50 transition hover:bg-white/[0.08] hover:text-white/85 xl:border xl:border-white/10 xl:bg-white/[0.04] xl:pr-1.5"
          aria-label="打开指令面板"
        >
          <Search size={13} className="shrink-0 text-white/45" />
          <span className="hidden xl:inline">搜索</span>
          <kbd className="kbd ml-0.5 hidden xl:inline-block">{mod} K</kbd>
        </button>

        <div className="relative">
          <button
            type="button"
            onClick={() => setMenuOpen((v) => (v === 'quota' ? null : 'quota'))}
            aria-expanded={menuOpen === 'quota'}
            aria-haspopup="dialog"
            title="查看额度池与消耗进度"
            className={cn(
              'flex h-8 items-center gap-1.5 rounded-full border px-2.5 text-[11px] transition',
              menuOpen === 'quota'
                ? 'border-white/25 bg-white/[0.12] text-white'
                : 'border-white/10 bg-white/[0.04] text-white/70 hover:border-[#e6c982]/35 hover:bg-white/[0.08] hover:text-white'
            )}
          >
            <Sparkles size={12} className="shrink-0 text-[#e6c982]" />
            <span className="num font-medium text-white/90">{fmt(Math.round(quotaPool.totalRemaining))}</span>
            <QuotaStackedBar pool={quotaPool} dark compact className="hidden w-12 2xl:block" />
          </button>

          {menuOpen === 'quota' && (
            <div
              role="dialog"
              aria-label="额度池详情"
              className="spatial-hud spatial-enter absolute right-0 top-[calc(100%+10px)] z-50 w-[290px] overflow-hidden rounded-2xl !bg-[#0b0e18]/95 p-3.5 shadow-[0_32px_90px_-20px_rgba(0,0,0,0.9)] ring-1 ring-white/15"
            >
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-medium uppercase tracking-[0.16em] text-white/40">
                  四池算力概览
                </span>
                <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] text-white/75">
                  {quotaPool.planName}
                </span>
              </div>
              <p className="num mt-1.5 text-[22px] font-light text-white">
                {fmt(Math.round(quotaPool.totalRemaining))}
                <span className="ml-1.5 text-[10.5px] text-white/45">可用点</span>
              </p>
              <QuotaStackedBar pool={quotaPool} dark compact className="mt-2" />

              <div className="mt-3.5 space-y-2.5 border-t border-white/[0.08] pt-3">
                {quotaPool.promoRemaining > 0 && (
                  <Meter
                    dark
                    tone="green"
                    label="① 限时体验（最优先）"
                    hint={`${fmt(Math.round(quotaPool.promoRemaining))} 点`}
                    value={quotaPool.promoRemaining}
                    max={Math.max(1, quotaPool.promoCapacity)}
                  />
                )}
                <Meter
                  dark
                  tone="ai"
                  label="② 订阅日刷新（次优先）"
                  hint={`${fmt(Math.round(quotaPool.subQuotaRemaining))} / ${fmt(
                    Math.round(quotaPool.subQuotaCapacity)
                  )}`}
                  value={quotaPool.subQuotaRemaining}
                  max={Math.max(1, quotaPool.subQuotaCapacity)}
                />
                <Meter
                  dark
                  tone="ai"
                  label="③ VIP 周期额度"
                  hint={`${fmt(Math.round(quotaPool.quotaRemaining))} / ${fmt(
                    Math.round(quotaPool.quotaCapacity)
                  )}`}
                  value={quotaPool.quotaRemaining}
                  max={Math.max(1, quotaPool.quotaCapacity)}
                />
                <Meter
                  dark
                  tone="gold"
                  label="④ 永久算力积分（永不过期）"
                  hint={`${fmt(Math.round(quotaPool.permanentRemaining))} 点`}
                  value={quotaPool.permanentRemaining}
                  max={Math.max(1, quotaPool.permanentBaseline)}
                />
              </div>

              <div className="mt-3.5 flex gap-2 border-t border-white/[0.08] pt-3">
                <Link
                  href="/app/billing"
                  onClick={() => {
                    setMenuOpen(null);
                    emitSpatialPulse('ai');
                  }}
                  className="flex-1 rounded-full bg-white py-1.5 text-center text-[11px] font-medium text-ink-900 transition hover:bg-white/90"
                >
                  算力中心 / 充值
                </Link>
                <Link
                  href="/app/billing#redeem"
                  onClick={() => {
                    setMenuOpen(null);
                    emitSpatialPulse('ai');
                  }}
                  className="rounded-full border border-white/15 bg-white/[0.06] px-3 py-1.5 text-[11px] text-white/80 transition hover:bg-white/[0.12]"
                >
                  兑换码
                </Link>
              </div>
            </div>
          )}
        </div>

        <div className="relative">
          <button
            type="button"
            onClick={() => setMenuOpen((v) => (v === 'user' ? null : 'user'))}
            aria-expanded={menuOpen === 'user'}
            aria-haspopup="menu"
            aria-label="账号菜单"
            className={cn(
              'flex h-8 items-center gap-1.5 rounded-full border py-0.5 pl-0.5 pr-2 transition',
              menuOpen === 'user'
                ? 'border-white/25 bg-white/[0.12]'
                : 'border-white/10 bg-white/[0.04] hover:border-white/20 hover:bg-white/[0.08]'
            )}
          >
            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-white text-[11px] font-semibold text-ink-900 shadow-sm">
              {user.name.slice(0, 1) || '境'}
            </span>
            <span className="hidden max-w-[84px] truncate text-[11.5px] font-medium text-white/85 xl:inline">
              {user.name}
            </span>
            <ChevronDown
              size={11}
              className={cn('text-white/40 transition-transform duration-200', menuOpen === 'user' && 'rotate-180')}
            />
          </button>

          {menuOpen === 'user' && (
            <div
              role="menu"
              className="spatial-hud spatial-enter absolute right-0 top-[calc(100%+10px)] z-50 w-[236px] overflow-hidden rounded-2xl !bg-[#0b0e18]/95 p-2 shadow-[0_32px_90px_-20px_rgba(0,0,0,0.9)] ring-1 ring-white/15"
            >
              <div className="border-b border-white/[0.08] px-3 py-2.5">
                <p className="truncate text-[13px] font-medium text-white">{user.name}</p>
                <div className="mt-1 flex items-center gap-2 text-[10.5px] text-white/45">
                  <span className="rounded-full bg-white/10 px-2 py-0.5 text-[9.5px] font-medium uppercase tracking-wider text-white/80">
                    {user.plan}
                  </span>
                  <span className="num">{fmt(Math.round(user.points))} 积分</span>
                </div>
              </div>

              <div className="mt-1.5 space-y-0.5">
                <Link
                  href="/app/review"
                  role="menuitem"
                  onClick={() => setMenuOpen(null)}
                  className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-[12px] text-white/70 transition hover:bg-white/[0.08] hover:text-white"
                >
                  <ClipboardCheck size={14} className="text-white/45" /> 随身审阅
                </Link>
                <Link
                  href="/app/billing"
                  role="menuitem"
                  onClick={() => setMenuOpen(null)}
                  className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-[12px] text-white/70 transition hover:bg-white/[0.08] hover:text-white"
                >
                  <Sparkles size={14} className="text-[#e6c982]/80" /> 算力与计费
                </Link>
                <Link
                  href="/app/settings"
                  role="menuitem"
                  onClick={() => setMenuOpen(null)}
                  className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-[12px] text-white/70 transition hover:bg-white/[0.08] hover:text-white"
                >
                  <Settings size={14} className="text-white/45" /> 账号与设置
                </Link>
                {user.role === 'admin' && (
                  <Link
                    href="/admin"
                    role="menuitem"
                    onClick={() => setMenuOpen(null)}
                    className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-[12px] text-[#7c9cff] transition hover:bg-white/[0.08]"
                  >
                    <ShieldCheck size={14} /> 运营后台
                  </Link>
                )}
              </div>

              <form action={logoutAction} className="mt-1.5 border-t border-white/[0.08] pt-1.5">
                <button
                  type="submit"
                  role="menuitem"
                  className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-[12px] text-white/55 transition hover:bg-white/[0.08] hover:text-white"
                >
                  <LogOut size={14} /> 退出登录
                </button>
              </form>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
