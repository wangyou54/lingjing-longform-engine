import { NextRequest } from 'next/server';
import { getCurrentUser } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { localDate } from '@/lib/utils';

function csvCell(value: unknown): string {
  const text = String(value ?? '');
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** 管理员只读导出：审计流水 CSV */
export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return new Response('请先登录', { status: 401 });
  if (user.role !== 'admin') return new Response('仅管理员可导出审计日志', { status: 403 });

  const rangeParam = req.nextUrl.searchParams.get('range');
  const days = rangeParam === '7' ? 7 : rangeParam === 'all' ? 0 : 30;
  const action = req.nextUrl.searchParams.get('action')?.trim() || '';
  const where = days ? `a.created_at >= datetime('now','localtime','-${days} days')` : '1=1';

  const db = getDb();
  const sql = `SELECT a.created_at, a.action, a.detail, u.name, u.email
               FROM audits a LEFT JOIN users u ON u.id = a.user_id
               WHERE ${where}${action ? ' AND a.action = ?' : ''}
               ORDER BY a.id DESC LIMIT 5000`;
  const rows = (action ? db.prepare(sql).all(action) : db.prepare(sql).all()) as any[];

  const header = ['时间', '操作', '操作人', '邮箱', '详情'];
  const lines = [header];
  for (const row of rows) {
    lines.push([row.created_at, row.action, row.name || '系统', row.email || '', row.detail || '']);
  }
  const csv = '\uFEFF' + lines.map((cells) => cells.map(csvCell).join(',')).join('\r\n');
  const filename = `灵境-审计日志-${rangeParam === 'all' ? '全部' : `近${days}天`}-${localDate()}.csv`;

  return new Response(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
      'X-Row-Count': String(rows.length),
      'Cache-Control': 'no-store',
    },
  });
}
