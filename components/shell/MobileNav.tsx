'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { LayoutDashboard, BookOpen, Sparkles, Settings, ClipboardCheck } from 'lucide-react';
import { cn } from '@/lib/utils';

export function MobileNav() {
  const pathname = usePathname();
  const items = [
    { href: '/app', label: '工作台', icon: LayoutDashboard },
    { href: '/app/review', label: '审阅', icon: ClipboardCheck },
    { href: '/app#works', label: '作品', icon: BookOpen },
    { href: '/app/billing', label: '积分', icon: Sparkles },
    { href: '/app/settings', label: '设置', icon: Settings },
  ];
  return (
    <nav className="fixed inset-x-3 bottom-3 z-50 flex items-center justify-around rounded-full glass-strong px-2 py-2 lg:hidden">
      {items.map((item) => {
        // 「作品」指向 /app 的作品区，作品详情/编辑器都属于它，否则详情页会一个高亮都没有
        const active =
          item.href === '/app#works'
            ? pathname.startsWith('/app/works')
            : pathname === item.href.split('?')[0];
        return (
          <Link
            key={item.label}
            href={item.href}
            className={cn(
              'flex flex-col items-center gap-1 rounded-full px-4 py-1.5 text-[10px] transition',
              active ? 'bg-ink-900 text-white' : 'text-ink-500'
            )}
          >
            <item.icon size={16} strokeWidth={1.9} />
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
