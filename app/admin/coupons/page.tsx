import { getCurrentUser } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { redirect } from 'next/navigation';
import { PageHeader, Card, SectionHeading } from '@/components/ui/primitives';
import { CouponManager, type CouponRow } from '@/components/admin/CouponManager';
import { LotteryBudgetManager } from '@/components/admin/LotteryBudgetManager';
import { listCouponsForAdmin } from '@/lib/coupons';
import { DEFAULT_LOTTERY_DAILY_BUDGET, expectedLotteryValue, LOTTERY_COST_POINTS } from '@/lib/lottery';
import { localDate } from '@/lib/utils';

export const dynamic = 'force-dynamic';

export default async function AdminCouponsPage() {
  const u = await getCurrentUser();
  if (!u || u.role !== 'admin') redirect('/login');
  const coupons = listCouponsForAdmin() as unknown as CouponRow[];
  const totalClaims = coupons.reduce((s, c) => s + c.claimed, 0);

  const db = getDb();
  const budgetRow = db.prepare(`SELECT v FROM meta WHERE k = 'lottery_daily_budget'`).get() as { v: string } | undefined;
  const dailyBudget = Number(budgetRow?.v) > 0 ? Number(budgetRow?.v) : DEFAULT_LOTTERY_DAILY_BUDGET;
  const today = localDate();
  const todayStats = db
    .prepare(
      `SELECT COUNT(*) AS spins, COALESCE(SUM(prize_value), 0) AS spent
       FROM lottery_logs WHERE substr(created_at, 1, 10) = ?`
    )
    .get(today) as { spins: number; spent: number };

  return (
    <div>
      <PageHeader
        eyebrow="Coupons & Lottery"
        title="卡密发放与抽奖风控"
        desc="支持单个或批量生成一客一码卡密（覆盖 VIP、滚动订阅、永久算力包、重置卡、抽奖券），并实时控制转盘每日派奖熔断上限。"
        actions={
          <span className="chip">
            {coupons.length} 个卡密 · 累计兑换 {totalClaims} 次
          </span>
        }
      />

      <Card className="mb-4 !p-4">
        <SectionHeading
          title="幸运转盘与每日派奖预算"
          desc="设置单日全站最大抽奖派奖价值，超出后自动切为低保体验积分，保障平台正期望收益。"
        />
        <LotteryBudgetManager
          dailyBudget={dailyBudget}
          todaySpins={Number(todayStats?.spins ?? 0)}
          todaySpent={Number(todayStats?.spent ?? 0)}
          expectedValue={expectedLotteryValue()}
          drawCost={LOTTERY_COST_POINTS}
        />
      </Card>

      <Card className="!p-4">
        <CouponManager coupons={coupons} />
      </Card>
    </div>
  );
}
