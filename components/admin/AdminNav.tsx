'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { LayoutDashboard, Users, Cpu, ReceiptText, FileCode2, ArrowLeft, ShieldCheck, BarChart3, FileClock, Megaphone, PackageCheck, Palette, ListOrdered, BookOpen, Ticket } from 'lucide-react';
import { LogoMark } from '@/components/Logo';
import { PillNav } from '@/components/ui/PillNav';
import { cn } from '@/lib/utils';

const NAV = [
  { href: '/admin', label: '运营总览', icon: LayoutDashboard },
  { href: '/admin/users', label: '用户与账务', icon: Users },
  { href: '/admin/works', label: '作品管理', icon: BookOpen },
  { href: '/admin/usage', label: '算力看板', icon: BarChart3 },
  { href: '/admin/models', label: '模型与网关', icon: Cpu },
  { href: '/admin/pricing', label: '模型定价与外链', icon: ReceiptText },
  { href: '/admin/coupons', label: '卡密与抽奖', icon: Ticket },
  { href: '/admin/templates', label: '提示词模板', icon: FileCode2 },
  { href: '/admin/rank-rules', label: '榜单规则', icon: ListOrdered },
  { href: '/admin/skills', label: '技能审核', icon: PackageCheck },
  { href: '/admin/styles', label: '文风审核', icon: Palette },
  { href: '/admin/audits', label: '审计日志', icon: FileClock },
  { href: '/admin/announcements', label: '公告通知', icon: Megaphone },
];

export function AdminNav({ name }: { name: string }) {
  const pathname = usePathname();
  return (
    <>
      <aside className="fixed inset-y-3 left-3 z-40 hidden w-[230px] flex-col rounded-[1.5rem] glass p-4 lg:flex">
        <Link href="/admin" className="flex items-center gap-2.5 px-2 pt-2">
          <LogoMark />
          <div>
            <p className="text-[14px] font-semibold tracking-tight text-ink-900">灵境 · 运营</p>
            <p className="mt-0.5 text-[8.5px] uppercase tracking-[0.18em] text-ink-400">Admin console</p>
          </div>
        </Link>
        <div className="mt-5 flex items-center gap-1.5 rounded-xl bg-seal-50/60 px-2.5 py-2 text-[9.5px] text-seal-600">
          <ShieldCheck size={12} /> 所有写操作留审计日志
        </div>
        <nav className="mt-4 min-h-0 flex-1 space-y-1 overflow-y-auto pr-0.5">
          {NAV.map((item) => {
            const active = item.href === '/admin' ? pathname === '/admin' : pathname.startsWith(item.href);
            return (
              <Link key={item.href} href={item.href} className={cn('flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-[12.5px] transition', active ? 'bg-ink-900/[0.06] font-medium text-ink-900' : 'text-ink-500 hover:bg-white/60 hover:text-ink-800')}>
                <item.icon size={15} strokeWidth={1.8} /> {item.label}
              </Link>
            );
          })}
        </nav>
        <div className="mt-auto space-y-2">
          <div className="rounded-xl bg-white/60 p-2.5 text-[10px] text-ink-500 hairline">
            <p className="text-[9px] uppercase tracking-wide text-ink-400">Operator</p>
            <p className="mt-1 font-medium text-ink-800">{name}</p>
          </div>
          <Link href="/app" className="flex items-center gap-2 rounded-xl px-3 py-2 text-[11px] text-ink-500 hover:bg-white/60">
            <ArrowLeft size={12} /> 返回作者工作台
          </Link>
        </div>
      </aside>

      <div className="sticky top-3 z-40 mb-4 lg:hidden">
        <PillNav
          ariaLabel="运营后台导航"
          size="sm"
          value={NAV.find((item) => (item.href === '/admin' ? pathname === '/admin' : pathname.startsWith(item.href)))?.href ?? ''}
          items={NAV.map((item) => ({
            key: item.href,
            label: item.label,
            href: item.href,
            icon: <item.icon size={11} />,
          }))}
        />
      </div>
    </>
  );
}
