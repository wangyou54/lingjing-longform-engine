import { getCurrentUser } from '@/lib/auth';

/** 管理员只读 API 索引：列出可用接口，便于外部脚本发现 */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return Response.json({ ok: false, error: '请先登录' }, { status: 401 });
  if (user.role !== 'admin') return Response.json({ ok: false, error: '仅管理员可访问' }, { status: 403 });

  return Response.json({
    ok: true,
    readOnly: true,
    endpoints: [
      { path: '/api/admin/works', method: 'GET', desc: '作品清单，支持 ?format=csv' },
      { path: '/api/admin/users', method: 'GET', desc: '用户清单（不含密钥），支持 ?format=csv' },
      { path: '/api/admin/usage', method: 'GET', desc: '消费明细 CSV，支持 ?range=7|30|all' },
      { path: '/api/admin/audits', method: 'GET', desc: '审计流水 CSV，支持 ?range=7|30|all&action=...' },
    ],
    notes: '所有接口均为只读，写操作仍走后台页面并留审计日志。',
  });
}
