'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { LogOut, Plus, Settings } from 'lucide-react';
import { LogoMark } from '@/components/Logo';
import { WorkCover } from '@/components/ui/WorkCover';
import { logoutAction } from '@/lib/actions/auth';
import type { QuotaPoolSnapshot } from '@/lib/quota-pool';
import { emitSpatialHover, emitSpatialPulse } from '@/lib/spatial-events';
import { cn, fmt } from '@/lib/utils';
import type { SideWork } from './nav-items';

export type { SideWork } from './nav-items';

/**
 * 作品轨道坞（左侧导航）。
 * 频道与账号入口已收进顶部「舰桥指挥栏」，这里只保留空间感最强的作品轨道：
 * - 收起态 64px：只露封面缩略与状态点，像一条悬浮的星轨；
 * - 悬停/键盘聚焦时横向展开到 236px，露出书名、题材与账号信息；
 * - 内层定宽，展开时文字不重排；作品悬停继续联动 SpatialStage 拉近景深。
 */
export function OrbitalDock({
  user,
  works,
  quotaPool,
}: {
  user: { id: number; name: string; role: string; plan: string; points: number };
  works: SideWork[];
  quotaPool: QuotaPoolSnapshot;
}) {
  const pathname = usePathname();
  const activeId = Number(pathname.match(/^\/app\/works\/(\d+)/)?.[1] ?? 0) || null;
  const reveal =
    'opacity-0 transition-opacity duration-200 group-hover/dock:opacity-100 group-focus-within/dock:opacity-100';

  return (
    <aside
      className="group/dock spatial-hud fixed inset-y-3 left-3 z-50 hidden w-[64px] flex-col overflow-hidden rounded-[1.35rem] !bg-[#060910] transition-[width,box-shadow,background-color] duration-300 ease-out hover:w-[236px] hover:!bg-[#05070d] hover:shadow-[0_30px_90px_-28px_rgba(0,0,0,0.85)] focus-within:w-[236px] focus-within:!bg-[#05070d] focus-within:shadow-[0_30px_90px_-28px_rgba(0,0,0,0.85)] lg:flex"
      data-surface="deck"
      aria-label="作品轨道"
    >
      <div className="flex h-full w-[236px] shrink-0 flex-col px-2 py-2.5">
        {/* 品牌 + 新建作品 */}
        <div className="flex items-center">
          <Link
            href="/app"
            onClick={() => emitSpatialPulse('ai')}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl transition hover:bg-white/[0.07]"
            aria-label="灵境工作台"
          >
            <LogoMark className="h-7 w-7" />
          </Link>
          <span className={cn('min-w-0 flex-1 pl-0.5 leading-none', reveal)}>
            <span className="block truncate text-[12.5px] font-semibold tracking-tight text-white">灵境</span>
            <span className="mt-1 block truncate text-[9px] font-medium uppercase tracking-[0.18em] text-white/35">
              Work Orbit
            </span>
          </span>
        </div>

        <Link
          href="/app?new=1"
          onClick={() => emitSpatialPulse('ai')}
          title="新建作品"
          className="mt-1.5 flex h-10 items-center gap-1 rounded-xl text-white/55 transition hover:bg-white/[0.07] hover:text-white"
        >
          <span className="flex w-11 shrink-0 justify-center">
            <Plus size={16} strokeWidth={1.9} />
          </span>
          <span className={cn('whitespace-nowrap pr-2 text-[11.5px]', reveal)}>新建作品</span>
        </Link>

        <div className="mt-3 flex items-center justify-between px-2.5">
          <p className={cn('text-[9px] font-medium uppercase tracking-[0.18em] text-white/30', reveal)}>
            作品轨道
          </p>
          <span className={cn('num text-[9.5px] text-white/25', reveal)}>{works.length}</span>
        </div>

        {/* 作品列表 */}
        <nav className="mt-1 flex-1 space-y-1 overflow-y-auto overflow-x-hidden pr-0.5" aria-label="我的作品">
          {works.slice(0, 12).map((w) => {
            const active = w.id === activeId;
            return (
              <Link
                key={w.id}
                href={`/app/works/${w.id}`}
                title={w.title}
                onMouseEnter={() => emitSpatialHover(true)}
                onMouseLeave={() => emitSpatialHover(false)}
                onClick={() => emitSpatialPulse('ai')}
                className={cn(
                  'flex h-[46px] items-center gap-1 rounded-xl pr-2 transition',
                  active ? 'bg-white/[0.11] ring-1 ring-white/15' : 'hover:bg-white/[0.07]'
                )}
              >
                <span className="flex w-11 shrink-0 justify-center">
                  <span className="relative">
                    <WorkCover
                      coverUrl={w.cover_url}
                      title={w.title}
                      genre={w.genre}
                      coverStyleKey={w.cover_style}
                      preset="side"
                    />
                    {active && (
                      <span
                        aria-hidden
                        className="absolute -right-1.5 -top-1 h-1.5 w-1.5 rounded-full bg-[#7c9cff] shadow-[0_0_8px_rgba(124,156,255,0.95)]"
                      />
                    )}
                  </span>
                </span>
                <span className={cn('min-w-0 flex-1', reveal)}>
                  <span className="block truncate text-[11.5px] font-medium text-white/88">{w.title}</span>
                  <span className="mt-0.5 block truncate text-[9.5px] text-white/35">{w.genre}</span>
                </span>
              </Link>
            );
          })}
          {works.length === 0 && (
            <Link
              href="/app?new=1"
              title="创建第一本书"
              className="flex h-[46px] items-center gap-1 rounded-xl text-white/45 transition hover:bg-white/[0.07] hover:text-white/85"
            >
              <span className="flex w-11 shrink-0 justify-center">
                <Plus size={15} strokeWidth={1.8} />
              </span>
              <span className={cn('truncate pr-2 text-[11px]', reveal)}>创建第一本书</span>
            </Link>
          )}
        </nav>

        {/* 底部账号舱 */}
        <div className="mt-1 border-t border-white/[0.07] pt-2">
          <Link
            href="/app/settings"
            title="账号与设置"
            className="flex h-11 items-center gap-1 rounded-xl transition hover:bg-white/[0.07]"
          >
            <span className="flex w-11 shrink-0 justify-center">
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-white text-[11.5px] font-semibold text-ink-900 shadow-sm">
                {user.name.slice(0, 1) || '境'}
              </span>
            </span>
            <span className={cn('min-w-0 flex-1', reveal)}>
              <span className="block truncate text-[11.5px] font-medium text-white/88">{user.name}</span>
              <span className="mt-0.5 block truncate text-[9.5px] text-white/35">
                <span className="uppercase tracking-wider">{user.plan}</span>
                <span className="px-1">·</span>
                <span className="num">{fmt(Math.round(quotaPool.totalRemaining))} 积分</span>
              </span>
            </span>
          </Link>
          <div className={cn('flex items-center gap-1 px-1', reveal)}>
            <Link
              href="/app/settings"
              className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-[10.5px] text-white/45 transition hover:bg-white/10 hover:text-white"
            >
              <Settings size={12} /> 设置
            </Link>
            <form action={logoutAction}>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-[10.5px] text-white/45 transition hover:bg-white/10 hover:text-white"
              >
                <LogOut size={12} /> 退出
              </button>
            </form>
          </div>
        </div>
      </div>
    </aside>
  );
}
