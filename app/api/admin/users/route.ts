import { getDb } from '@/lib/db';
import { getCurrentUser } from '@/lib/auth';

function cell(value: unknown): string {
  const text = String(value ?? '');
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** 管理员只读 API：用户清单（JSON / CSV），不返回任何密钥字段 */
export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ ok: false, error: '请先登录' }, { status: 401 });
  if (user.role !== 'admin') return Response.json({ ok: false, error: '仅管理员可访问' }, { status: 403 });

  const rows = getDb()
    .prepare(
      `SELECT u.id, u.name, u.email, u.plan, u.role, u.points, u.quota_points, u.plan_expires_at, u.created_at,
              (SELECT COUNT(*) FROM works w WHERE w.user_id = u.id) AS works
       FROM users u ORDER BY u.id LIMIT 500`
    )
    .all() as any[];

  const format = new URL(req.url).searchParams.get('format');
  if (format === 'csv') {
    const header = ['用户ID', '昵称', '邮箱', '会员', '角色', '充值积分', '会员额度', '作品数', '注册时间', '到期时间'];
    const lines = [header];
    for (const row of rows) {
      lines.push([
        row.id,
        row.name,
        row.email,
        row.plan,
        row.role,
        row.points,
        row.quota_points,
        row.works,
        row.created_at,
        row.plan_expires_at || '',
      ]);
    }
    return new Response('\uFEFF' + lines.map((line) => line.map(cell).join(',')).join('\r\n'), {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename=users-${new Date().toISOString().slice(0, 10)}.csv`,
        'Cache-Control': 'no-store',
      },
    });
  }

  return Response.json({ ok: true, count: rows.length, items: rows });
}
