import { NextRequest } from 'next/server';
import { getCurrentUser } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { localDate } from '@/lib/utils';

function csvCell(value: unknown): string {
  const text = String(value ?? '');
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** 管理员只读导出：消费明细 CSV，可按 7 天 / 30 天 / 全部筛选 */
export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return new Response('请先登录', { status: 401 });
  if (user.role !== 'admin') return new Response('仅管理员可导出消费明细', { status: 403 });

  const rangeParam = req.nextUrl.searchParams.get('range');
  const days = rangeParam === '7' ? 7 : rangeParam === 'all' ? 0 : 30;
  const db = getDb();
  const where = days ? `l.created_at >= datetime('now','localtime','-${days} days')` : '1=1';
  const rows = db
    .prepare(
      `SELECT l.id, l.created_at, l.module, l.task_key, l.model_label, l.input_tokens, l.output_tokens,
              l.points, l.status, l.cache_hit, l.note, u.name, u.email
       FROM usage_logs l LEFT JOIN users u ON u.id = l.user_id
       WHERE ${where} ORDER BY l.id DESC LIMIT 5000`
    )
    .all() as any[];

  const header = ['调用ID', '时间', '用户', '邮箱', '模块', '任务', '模型', '输入Token', '输出Token', '积分', '状态', '缓存命中', '备注'];
  const lines = [header];
  for (const row of rows) {
    lines.push([
      row.id,
      row.created_at,
      row.name || '',
      row.email || '',
      row.module,
      row.task_key,
      row.model_label,
      row.input_tokens,
      row.output_tokens,
      Number(row.points),
      row.status === 'success' ? '成功' : '失败',
      row.cache_hit === 1 ? '是' : '否',
      row.note || '',
    ]);
  }
  const csv = '\uFEFF' + lines.map((cells) => cells.map(csvCell).join(',')).join('\r\n');
  const filename = `灵境-消费明细-${rangeParam === 'all' ? '全部' : `近${days}天`}-${localDate()}.csv`;

  return new Response(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
      'X-Row-Count': String(rows.length),
      'Cache-Control': 'no-store',
    },
  });
}
