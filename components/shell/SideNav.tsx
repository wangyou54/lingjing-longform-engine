'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  LayoutDashboard,
  Sparkles,
  Settings,
  ShieldCheck,
  Plus,
  LogOut,
  BookOpen,
  ChevronRight,
  ClipboardCheck,
  Archive,
  Package,
  Palette,
  Telescope,
  Radar,
} from 'lucide-react';
import { Logo } from '@/components/Logo';
import { WorkCover } from '@/components/ui/WorkCover';
import { cn } from '@/lib/utils';
import { logoutAction } from '@/lib/actions/auth';

interface SideWork {
  id: number;
  title: string;
  genre: string;
  cover_style: string;
  cover_url?: string | null;
}

export function SideNav({
  user,
  works,
}: {
  user: { id: number; name: string; role: string; plan: string; points: number };
  works: SideWork[];
}) {
  const pathname = usePathname();
  const nav = [
    { href: '/app', label: '工作台', icon: LayoutDashboard },
    { href: '/app/rankscan', label: '热榜风向', icon: Radar },
    { href: '/app/insights', label: 'AI 解读', icon: Telescope },
    { href: '/app/skills', label: '技能广场', icon: Package },
    { href: '/app/styles', label: '文风广场', icon: Palette },
    { href: '/app/review', label: '随身审阅', icon: ClipboardCheck },
    { href: '/app/archive', label: '回收站', icon: Archive },
    { href: '/app/billing', label: '算力与计费', icon: Sparkles },
    { href: '/app/settings', label: '设置', icon: Settings },
  ];
  if (user.role === 'admin') nav.push({ href: '/admin', label: '运营后台', icon: ShieldCheck });

  return (
    <aside className="fixed inset-y-3 left-3 z-40 hidden w-[248px] flex-col rounded-[1.5rem] glass p-4 lg:flex">
      <Link href="/app" className="px-2 pt-2">
        <Logo />
      </Link>

      <nav className="mt-7 space-y-1">
        {nav.map((item) => {
          const active = pathname === item.href || (item.href !== '/app' && pathname.startsWith(item.href));
          return (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                'flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-[13px] transition-all active:scale-[0.985]',
                active ? 'bg-ink-900/[0.06] font-medium text-ink-900' : 'text-ink-500 hover:bg-white/60 hover:text-ink-800'
              )}
            >
              <item.icon size={15.5} strokeWidth={1.8} />
              {item.label}
            </Link>
          );
        })}
      </nav>

      <div className="mt-7 flex items-center justify-between px-2">
        <p className="text-[10.5px] font-medium uppercase tracking-[0.16em] text-ink-400">我的作品</p>
        <Link href="/app?new=1" className="rounded-full p-1 text-ink-400 transition hover:bg-white hover:text-ink-800" aria-label="新建作品">
          <Plus size={14} />
        </Link>
      </div>

      <div className="mt-2 flex-1 space-y-1 overflow-y-auto">
        {works.slice(0, 6).map((w) => {
          return (
            <Link
              key={w.id}
              href={`/app/works/${w.id}`}
              className={cn(
                'group flex items-center gap-2.5 rounded-xl px-2 py-2 transition',
                pathname.startsWith(`/app/works/${w.id}`) ? 'bg-white/75 shadow-sm' : 'hover:bg-white/55'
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
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[12.5px] font-medium text-ink-700">{w.title}</span>
                <span className="mt-0.5 block truncate text-[10px] text-ink-400">{w.genre}</span>
              </span>
              <ChevronRight size={12} className="text-ink-300 opacity-0 transition group-hover:opacity-100" />
            </Link>
          );
        })}
        {works.length === 0 && (
          <Link
            href="/app?new=1"
            className="flex items-center gap-2 rounded-xl border border-dashed border-ink-900/10 px-2 py-2.5 text-[11.5px] text-ink-400 hover:bg-white/50"
          >
            <BookOpen size={13} /> 创建第一本书
          </Link>
        )}
      </div>

      <div className="mt-3 rounded-2xl bg-white/60 p-2.5 hairline">
        <Link href="/app/settings" className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-full bg-ink-900 text-[12px] font-medium text-white">
            {user.name.slice(0, 1)}
          </div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-[12px] font-medium text-ink-800">{user.name}</div>
            <div className="mt-0.5 flex items-center gap-1 text-[10px] text-ink-400">
              <span className="uppercase tracking-wide">{user.plan}</span>
              <span>·</span>
              <span className="num">{Math.round(user.points).toLocaleString('zh-CN')} 积分</span>
            </div>
          </div>
        </Link>
        <form action={logoutAction} className="mt-2">
          <button className="flex w-full items-center gap-2 rounded-xl px-2 py-1.5 text-[11px] text-ink-400 transition hover:bg-white hover:text-ink-700">
            <LogOut size={12} /> 退出登录
          </button>
        </form>
      </div>
    </aside>
  );
}
