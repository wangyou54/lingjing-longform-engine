import { getDb } from '@/lib/db';
import { getCurrentUser } from '@/lib/auth';

function cell(value: unknown): string {
  const text = String(value ?? '');
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** 管理员只读 API：作品清单（JSON / CSV） */
export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ ok: false, error: '请先登录' }, { status: 401 });
  if (user.role !== 'admin') return Response.json({ ok: false, error: '仅管理员可访问' }, { status: 403 });

  const params = new URL(req.url).searchParams;
  const keyword = (params.get('q') || '').trim();
  const where = keyword ? `WHERE w.title LIKE ? OR u.name LIKE ? OR u.email LIKE ?` : '';
  const args = keyword ? [`%${keyword}%`, `%${keyword}%`, `%${keyword}%`] : [];

  const rows = getDb()
    .prepare(
      `SELECT w.id, w.title, w.genre, w.platform, w.chapter_words, w.created_at, w.updated_at,
              u.name AS owner, u.email AS owner_email,
              (SELECT COUNT(*) FROM chapters c WHERE c.work_id = w.id) AS chapters,
              (SELECT COUNT(*) FROM chapters c WHERE c.work_id = w.id AND c.status = 'final') AS final_chapters,
              (SELECT COALESCE(SUM(word_count), 0) FROM chapters c WHERE c.work_id = w.id) AS words
       FROM works w LEFT JOIN users u ON u.id = w.user_id
       ${where}
       ORDER BY w.updated_at DESC LIMIT 300`
    )
    .all(...args) as any[];

  const format = params.get('format');
  if (format === 'csv') {
    const header = ['作品ID', '书名', '作者', '邮箱', '题材', '平台', '章节', '定稿', '总字数', '创建时间', '更新时间'];
    const lines = [header];
    for (const row of rows) {
      lines.push([
        row.id,
        row.title,
        row.owner || '',
        row.owner_email || '',
        row.genre,
        row.platform,
        row.chapters,
        row.final_chapters,
        row.words,
        row.created_at,
        row.updated_at,
      ]);
    }
    return new Response('\uFEFF' + lines.map((line) => line.map(cell).join(',')).join('\r\n'), {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename=works-${new Date().toISOString().slice(0, 10)}.csv`,
        'Cache-Control': 'no-store',
      },
    });
  }

  return Response.json({ ok: true, count: rows.length, items: rows });
}
