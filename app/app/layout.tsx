import Link from 'next/link';
import { redirect } from 'next/navigation';
import { CalendarClock, Sparkles } from 'lucide-react';
import { getCurrentUser } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { fmt } from '@/lib/utils';
import { OrbitalDock } from '@/components/shell/OrbitalDock';
import { AppTopbar } from '@/components/shell/AppTopbar';
import { CommandPaletteHost } from '@/components/shell/CommandPaletteHost';
import { MobileNav } from '@/components/shell/MobileNav';
import { RouteProgress } from '@/components/shell/RouteProgress';
import { AnnouncementBanner } from '@/components/shell/AnnouncementBanner';
import { SpatialStage } from '@/components/space/SpatialStage';
import { PLAN_INFO } from '@/lib/pricing';
import { buildQuotaPool } from '@/lib/quota-pool';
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
  const quotaPool = buildQuotaPool({
    plan: user.plan,
    billingMode: user.billing_mode,
    vipTier: user.vip_tier,
    subTier: user.sub_tier,
    promoPoints: user.promo_points,
    promoExpiresAt: user.promo_expires_at,
    subQuotaPoints: user.sub_quota_points,
    subQuotaCap: user.sub_quota_cap,
    subExpiresAt: user.sub_expires_at,
    subWindowResetAt: user.sub_window_reset_at,
    subWeeklyUsed: user.sub_weekly_used,
    subWeeklyCap: user.sub_weekly_cap,
    subWeeklyResetAt: user.sub_weekly_reset_at,
    quotaPoints: user.quota_points,
    permanentPoints: user.points,
    expiresAt: user.plan_expires_at,
  });

  return (
    <div className="space-bg min-h-screen">

      <SpatialStage />
      <RouteProgress />
      <OrbitalDock
        user={{ id: user.id, name: user.name, role: user.role, plan: user.plan, points: quotaPool.totalRemaining }}
        works={works}
        quotaPool={quotaPool}
      />
      <main className="lg:pl-[96px]">
        <div className="mx-auto max-w-[1320px] px-4 pb-28 pt-4 sm:px-6 lg:px-8 lg:pb-16 lg:pt-8">
          <AppTopbar
            user={{ id: user.id, name: user.name, role: user.role, plan: user.plan, points: quotaPool.totalRemaining }}
            works={works}
            quotaPool={quotaPool}
          />
          <div className="mb-3 flex items-center justify-between lg:hidden">
            <Link href="/app" className="flex items-center gap-2" aria-label="回到工作台">
              <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-white/10 text-[13px] font-semibold text-white ring-1 ring-white/15">境</span>
              <span className="text-[14px] font-semibold tracking-tight text-white">灵境</span>
            </Link>
            <Link
              href="/app/billing"
              className="flex items-center gap-1 rounded-full bg-white/[0.08] px-3 py-1.5 text-[10.5px] text-white/60 ring-1 ring-white/12"
            >
              <Sparkles size={11} className="text-white/40" />
              <span className="num text-white">{fmt(Math.round(quotaPool.totalRemaining))}</span> 积分
            </Link>
          </div>
          <AnnouncementBanner items={notices} dark />
          {planDaysLeft !== null && planDaysLeft <= 7 && (
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#c9a14a]/12 px-3.5 py-2.5 text-[10.5px] leading-relaxed text-[#f0d9a6] ring-1 ring-[#c9a14a]/25">
              <span className="flex items-center gap-1.5">
                <CalendarClock size={12} className="shrink-0" />
                {PLAN_INFO[user.plan].name} 会员还有 {Math.max(0, planDaysLeft)} 天到期。到期后自动降为免费方案，充值积分永久保留，未使用的会员额度不结转。
              </span>
              <Link href="/app/billing" className="shrink-0 rounded-full bg-white/10 px-2.5 py-1 text-[10px] text-white/85 hover:bg-white/20">
                去续费
              </Link>
            </div>
          )}
          {children}
        </div>
      </main>
      <CommandPaletteHost works={works} />
      <MobileNav works={works} isAdmin={user.role === 'admin'} />
    </div>
  );
}
