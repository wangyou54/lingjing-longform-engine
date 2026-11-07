import Link from 'next/link';
import { redirect } from 'next/navigation';
import { CalendarClock, Sparkles } from 'lucide-react';
import { getCurrentUser } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { fmt } from '@/lib/utils';
import { Logo } from '@/components/Logo';
import { SideNav } from '@/components/shell/SideNav';
import { MobileNav } from '@/components/shell/MobileNav';
import { RouteProgress } from '@/components/shell/RouteProgress';
import { AnnouncementBanner } from '@/components/shell/AnnouncementBanner';
import { PLAN_INFO } from '@/lib/pricing';
import type { Announcement, Work } from '@/lib/types';

function daysLeft(date: string | null | undefined) {
  if (!date) return null;
  const target = new Date(`${date.slice(0, 10)}T00:00:00`).getTime();
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return Math.ceil((target - today) / 86400000);
}

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser();
  if (!user) redirect('/login');
  const works = getDb()
    .prepare(
      `SELECT id, title, genre, cover_style, cover_url FROM works
       WHERE (user_id = ? OR id IN (SELECT work_id FROM work_members WHERE user_id = ?))
         AND status <> 'archived'
       ORDER BY updated_at DESC`
    )
    .all(user.id, user.id) as Work[];
  const notices = getDb()
    .prepare(`SELECT * FROM announcements WHERE active = 1 ORDER BY id DESC LIMIT 3`)
    .all() as Announcement[];
  const planDaysLeft = user.plan !== 'free' ? daysLeft(user.plan_expires_at) : null;

  return (
    <div className="min-h-screen">
      <div className="ambient" aria-hidden />
      <RouteProgress />
      <SideNav
        user={{ id: user.id, name: user.name, role: user.role, plan: user.plan, points: user.points + user.quota_points }}
        works={works}
      />
      <main className="lg:pl-[272px]">
        <div className="mx-auto max-w-[1320px] px-4 pb-28 pt-4 sm:px-6 lg:px-8 lg:pb-16 lg:pt-8">
          <div className="mb-3 flex items-center justify-between lg:hidden">
            <Link href="/app" aria-label="回到工作台">
              <Logo compact />
            </Link>
            <Link
              href="/app/billing"
              className="flex items-center gap-1 rounded-full bg-white/70 px-3 py-1.5 text-[10.5px] text-ink-500 hairline"
            >
              <Sparkles size={11} className="text-ink-400" />
              <span className="num text-ink-800">{fmt(Math.round(user.points + user.quota_points))}</span> 积分
            </Link>
          </div>
          <AnnouncementBanner items={notices} />
          {planDaysLeft !== null && planDaysLeft <= 7 && (
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#fbf3e4]/80 px-3.5 py-2.5 text-[10.5px] leading-relaxed text-[#8a6417]">
              <span className="flex items-center gap-1.5">
                <CalendarClock size={12} className="shrink-0" />
                {PLAN_INFO[user.plan].name} 会员还有 {Math.max(0, planDaysLeft)} 天到期。到期后自动降为免费方案，充值积分永久保留，未使用的会员额度不结转。
              </span>
              <Link href="/app/billing" className="shrink-0 rounded-full bg-white/80 px-2.5 py-1 text-[10px] text-ink-700 hairline hover:bg-white">
                去续费
              </Link>
            </div>
          )}
          {children}
        </div>
      </main>
      <MobileNav />
    </div>
  );
}
