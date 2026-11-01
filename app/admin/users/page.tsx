import { getDb } from '@/lib/db';
import { PageHeader, Card } from '@/components/ui/primitives';
import { UserManager } from '@/components/admin/UserManager';
import { fmt } from '@/lib/utils';

export default async function AdminUsersPage() {
  const db = getDb();
  const users = db
    .prepare(
      `SELECT u.*, (SELECT COUNT(*) FROM works WHERE user_id = u.id) AS works,
       (SELECT COUNT(*) FROM usage_logs WHERE user_id = u.id) AS calls,
       (SELECT COALESCE(SUM(points),0) FROM usage_logs WHERE user_id = u.id AND status='success') AS spent
       FROM users u ORDER BY u.id DESC`
    )
    .all() as any[];
  const total = users.reduce((s, u) => s + Number(u.points + u.quota_points), 0);
  const totalSpent = users.reduce((s, u) => s + Number(u.spent), 0);
  return (
    <div>
      <PageHeader
        eyebrow="Accounts"
        title="用户与账务"
        desc="查看余额、会员与作品数，执行手动调账或角色变更。每次写操作自动留审计日志。"
        actions={<div className="flex gap-2 text-[10.5px]"><span className="chip">总余额 {fmt(Math.round(total))} 积分</span><span className="chip">累计消耗 {fmt(Math.round(totalSpent))} 积分</span></div>}
      />
      <Card className="!p-4">
        <UserManager users={users} />
      </Card>
      <p className="mt-4 text-[10px] leading-relaxed text-ink-400">
        调账无法撤销，但每一次都会生成流水与审计记录。扣减不应导致余额为负；系统会按当前余额直接覆盖并记录。
      </p>
    </div>
  );
}
