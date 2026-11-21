import { Download } from 'lucide-react';
import { getDb } from '@/lib/db';
import { PageHeader, Card } from '@/components/ui/primitives';
import { UserManager } from '@/components/admin/UserManager';
import { fmt } from '@/lib/utils';

export const dynamic = 'force-dynamic';

export default async function AdminUsersPage() {
  const db = getDb();
  const users = db
    .prepare(
      `SELECT u.*,
              (SELECT COUNT(*) FROM works WHERE user_id = u.id) AS works,
              (SELECT COUNT(*) FROM usage_logs WHERE user_id = u.id) AS calls,
              (SELECT COALESCE(SUM(points),0) FROM usage_logs WHERE user_id = u.id AND status='success') AS spent,
              (SELECT COALESCE(SUM(remaining),0) FROM user_cards WHERE user_id = u.id AND card_kind='quota_reset' AND remaining > 0) AS quota_reset_cards,
              (SELECT COALESCE(SUM(remaining),0) FROM user_cards WHERE user_id = u.id AND card_kind='points_reset' AND remaining > 0) AS points_reset_cards
       FROM users u ORDER BY u.id DESC`
    )
    .all() as any[];

  const total = users.reduce(
    (s, u) =>
      s +
      Number(u.promo_points ?? 0) +
      Number(u.sub_quota_points ?? 0) +
      Number(u.quota_points ?? 0) +
      Number(u.points ?? 0),
    0
  );
  const totalSpent = users.reduce((s, u) => s + Number(u.spent), 0);
  const paidVip = users.filter((u) => (u.vip_tier && u.vip_tier !== 'free') || u.plan !== 'free').length;
  const activeSub = users.filter((u) => u.sub_tier && u.sub_tier !== 'none').length;

  return (
    <div>
      <PageHeader
        eyebrow="Accounts"
        title="用户与四池账务"
        desc="查看四层额度池、双轨会员等级、扣费偏好与作品消耗，支持按池调账、发卡与权限控制。"
        actions={
          <div className="flex flex-wrap items-center gap-2 text-[10.5px]">
            <span className="chip">四池总余额 {fmt(Math.round(total))} 点</span>
            <span className="chip">累计消耗 {fmt(Math.round(totalSpent))} 点</span>
            <span className="chip">
              VIP {paidVip} · 订阅 {activeSub}
            </span>
            <a href="/api/admin/users?format=csv" className="btn-secondary !py-1.5 !text-[11px]" download>
              <Download size={12} /> 导出 CSV
            </a>
          </div>
        }
      />
      <Card className="!p-4">
        <UserManager users={users} />
      </Card>
      <p className="mt-4 text-[10px] leading-relaxed text-ink-400">
        所有调账与权益变更均自动生成 transactions 流水与 audits 审计日志；至少保留 1 位管理员账号，避免误锁定后台。
      </p>
    </div>
  );
}
