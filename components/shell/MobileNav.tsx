'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  BookOpen,
  ClipboardCheck,
  LayoutDashboard,
  MoreHorizontal,
  Plus,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { WorkCover } from '@/components/ui/WorkCover';
import { emitSpatialPulse } from '@/lib/spatial-events';
import { cn } from '@/lib/utils';
import { getWorkspaceNavGroups, type SideWork } from './nav-items';

/**
 * 移动端空间导航底栏 + 全功能空间抽屉：
 * - 底栏保持 4+1 高频触控入口（工作台 / 审阅 / 作品 / 积分 / 更多）；
 * - 点击「更多」滑出全频道与作品抽屉，保证移动端 100% 路由可达。
 */
export function MobileNav({
  works = [],
  isAdmin = false,
}: {
  works?: SideWork[];
  isAdmin?: boolean;
}) {
  const pathname = usePathname();
  const [drawerOpen, setDrawerOpen] = useState(false);

  useEffect(() => {
    setDrawerOpen(false);
  }, [pathname]);

  const items = [
    { href: '/app', label: '工作台', icon: LayoutDashboard },
    { href: '/app/review', label: '审阅', icon: ClipboardCheck },
    { href: '/app#works', label: '作品', icon: BookOpen },
    { href: '/app/billing', label: '积分', icon: Sparkles },
  ];

  const groups = getWorkspaceNavGroups(isAdmin);

  return (
    <>
      {drawerOpen && (
        <div
          className="fixed inset-0 z-[60] flex flex-col justify-end bg-[#05060b]/70 backdrop-blur-[3px] lg:hidden"
          onClick={() => setDrawerOpen(false)}
          role="presentation"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="全部导航与作品"
            onClick={(e) => e.stopPropagation()}
            className="spatial-hud spatial-enter max-h-[82dvh] overflow-y-auto rounded-t-[1.75rem] !bg-[#0a0d16]/96 px-4 pb-8 pt-4"
          >
            <div className="mb-3 flex items-center justify-between">
              <span className="text-[12px] font-medium tracking-wide text-white/85">全部工作台频道</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setDrawerOpen(false);
                    window.dispatchEvent(new CustomEvent('lj:cmd'));
                  }}
                  className="inline-flex items-center gap-1 rounded-full border border-white/12 bg-white/[0.06] px-2.5 py-1 text-[11px] text-white/75"
                >
                  <Search size={12} /> 指令面板
                </button>
                <button
                  type="button"
                  onClick={() => setDrawerOpen(false)}
                  aria-label="关闭导航抽屉"
                  className="rounded-full p-1.5 text-white/50 hover:bg-white/10 hover:text-white"
                >
                  <X size={16} />
                </button>
              </div>
            </div>

            <div className="space-y-4">
              {groups.map((group) => (
                <div key={group.title}>
                  <p className="mb-1.5 px-1 text-[10px] font-medium uppercase tracking-[0.16em] text-white/35">
                    {group.title}
                  </p>
                  <div className="grid grid-cols-2 gap-1.5">
                    {group.items.map((item) => {
                      const active =
                        pathname === item.href || (item.href !== '/app' && pathname.startsWith(item.href));
                      return (
                        <Link
                          key={item.href}
                          href={item.href}
                          onClick={() => emitSpatialPulse('ai')}
                          className={cn(
                            'flex items-center gap-2 rounded-xl px-3 py-2.5 text-[12px] transition',
                            active
                              ? 'bg-white/[0.13] font-medium text-white ring-1 ring-white/15'
                              : 'bg-white/[0.04] text-white/70 hover:bg-white/[0.08]'
                          )}
                        >
                          <item.icon size={15} className="shrink-0" />
                          <span className="truncate">{item.label}</span>
                        </Link>
                      );
                    })}
                  </div>
                </div>
              ))}

              <div>
                <div className="mb-1.5 flex items-center justify-between px-1">
                  <p className="text-[10px] font-medium uppercase tracking-[0.16em] text-white/35">我的作品</p>
                  <Link
                    href="/app?new=1"
                    className="inline-flex items-center gap-1 text-[11px] text-[#7c9cff]"
                  >
                    <Plus size={12} /> 新建作品
                  </Link>
                </div>
                <div className="space-y-1">
                  {works.slice(0, 6).map((w) => (
                    <Link
                      key={w.id}
                      href={`/app/works/${w.id}`}
                      className="flex items-center gap-2.5 rounded-xl bg-white/[0.04] px-2.5 py-2 hover:bg-white/[0.08]"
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
                    </Link>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      <nav
        className="spatial-hud fixed inset-x-3 bottom-3 z-50 flex items-center justify-around rounded-full !bg-[#080b14]/[0.94] px-1.5 py-1.5 lg:hidden"
        aria-label="移动端导航"
      >
        {items.map((item) => {
          const active =
            item.href === '/app#works'
              ? pathname.startsWith('/app/works')
              : pathname === item.href.split('?')[0];
          return (
            <Link
              key={item.label}
              href={item.href}
              onClick={() => emitSpatialPulse('ai')}
              className={cn(
                'flex flex-col items-center gap-1 rounded-full px-3 py-1.5 text-[10px] transition active:scale-95',
                active
                  ? 'bg-white text-ink-900 shadow-[0_0_18px_rgba(255,255,255,0.28)]'
                  : 'text-white/55 hover:text-white/85'
              )}
            >
              <item.icon size={16} strokeWidth={1.9} />
              {item.label}
            </Link>
          );
        })}
        <button
          type="button"
          onClick={() => setDrawerOpen((v) => !v)}
          aria-expanded={drawerOpen}
          className={cn(
            'flex flex-col items-center gap-1 rounded-full px-3 py-1.5 text-[10px] transition active:scale-95',
            drawerOpen ? 'bg-white/15 text-white' : 'text-white/55 hover:text-white/85'
          )}
        >
          <MoreHorizontal size={16} strokeWidth={1.9} />
          更多
        </button>
      </nav>
    </>
  );
}
