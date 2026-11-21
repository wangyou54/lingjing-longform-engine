import Link from 'next/link';
import { BookOpen, Download, Search } from 'lucide-react';
import { getDb } from '@/lib/db';
import { Badge, Card, PageHeader } from '@/components/ui/primitives';
import { fmt, timeAgo } from '@/lib/utils';

/**
 * 后台作品管理：只读视图。
 * 数据来自 works + chapters 聚合，导出复用 /api/admin/works?format=csv。
 * 不提供删除/改稿能力，避免管理员误碰作者正文。
 */
export default async function AdminWorksPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  const { q = '' } = await searchParams;
  const keyword = q.trim();
  const db = getDb();
  const where = keyword ? `WHERE w.title LIKE ? OR u.name LIKE ? OR u.email LIKE ?` : '';
  const params = keyword ? [`%${keyword}%`, `%${keyword}%`, `%${keyword}%`] : [];
  const works = db
    .prepare(
      `SELECT w.id, w.title, w.genre, w.platform, w.status, w.total_words, w.chapter_words, w.updated_at,
              u.name AS owner, u.email AS owner_email,
              (SELECT COUNT(*) FROM chapters c WHERE c.work_id = w.id) AS chapters,
              (SELECT COUNT(*) FROM chapters c WHERE c.work_id = w.id AND c.status = 'final') AS final_chapters,
              (SELECT COALESCE(SUM(word_count), 0) FROM chapters c WHERE c.work_id = w.id) AS words
       FROM works w LEFT JOIN users u ON u.id = w.user_id
       ${where}
       ORDER BY w.updated_at DESC LIMIT 300`
    )
    .all(...params) as any[];

  const totalWords = works.reduce((sum, w) => sum + Number(w.words || 0), 0);
  const totalFinal = works.reduce((sum, w) => sum + Number(w.final_chapters || 0), 0);
  const archived = works.filter((w) => w.status === 'archived').length;
  const csvHref = `/api/admin/works?format=csv${keyword ? `&q=${encodeURIComponent(keyword)}` : ''}`;

  return (
    <div>
      <PageHeader
        eyebrow="Works"
        title="作品管理"
        desc="只读查看全站作品、作者与章节进度；不在这里修改正文，避免误碰作者内容。"
        actions={
          <a href={csvHref} className="btn-secondary" download>
            <Download size={13} /> 导出 CSV
          </a>
        }
      />

      <div className="mb-4 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { label: '作品数', value: fmt(works.length), hint: keyword ? '当前筛选结果' : '最近 300 部' },
          { label: '总字数', value: fmt(totalWords), hint: '按章节 word_count 汇总' },
          { label: '定稿章节', value: fmt(totalFinal), hint: 'status = final' },
          { label: '回收站', value: fmt(archived), hint: 'archived 作品仍保留数据' },
        ].map((s) => (
          <Card key={s.label} className="!p-4">
            <p className="text-[10px] text-ink-400">{s.label}</p>
            <p className="num mt-1.5 text-[23px] font-light text-ink-900">{s.value}</p>
            <p className="mt-0.5 text-[9px] text-ink-400">{s.hint}</p>
          </Card>
        ))}
      </div>

      <Card className="!p-0">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-ink-900/[0.06] px-5 py-4">
          <div>
            <h2 className="flex items-center gap-2 text-[15px] font-semibold text-ink-900">
              <BookOpen size={15} className="text-ink-400" /> 作品清单
            </h2>
            <p className="mt-0.5 text-[10px] text-ink-400">按最近更新时间排序；搜索书名、作者名或邮箱。</p>
          </div>
          <form className="flex w-full max-w-[320px] items-center gap-2" action="/admin/works">
            <div className="relative min-w-0 flex-1">
              <Search size={12} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-400" />
              <input
                name="q"
                defaultValue={keyword}
                className="field !py-1.5 !pl-7 !text-[11px]"
                placeholder="书名 / 作者 / 邮箱"
                aria-label="搜索作品"
              />
            </div>
            <button className="btn-secondary shrink-0 !py-1.5 !text-[10.5px]">筛选</button>
          </form>
        </div>

        <div className="hidden grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_80px_80px_minmax(0,1fr)] gap-3 border-b border-ink-900/[0.04] px-5 py-2 text-[9px] text-ink-400 lg:grid">
          <span>作品 / 作者</span>
          <span>题材 / 平台</span>
          <span className="text-right">章节</span>
          <span className="text-right">字数</span>
          <span className="text-right">更新时间</span>
        </div>

        <div className="divide-y divide-ink-900/[0.05]">
          {works.map((w) => (
            <div
              key={w.id}
              className="grid gap-2 px-5 py-3 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_80px_80px_minmax(0,1fr)] lg:items-center lg:gap-3"
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Link href={`/app/works/${w.id}`} className="truncate text-[11.5px] font-medium text-ink-800 hover:text-ink-950">
                    {w.title}
                  </Link>
                  {w.status === 'archived' && (
                    <Badge tone="amber" className="!px-2 !py-0.5 !text-[8px]">回收站</Badge>
                  )}
                </div>
                <p className="mt-0.5 truncate text-[9px] text-ink-400">
                  {w.owner || '未知作者'} · {w.owner_email || '—'}
                </p>
              </div>
              <div className="text-[10px] text-ink-500">
                <p>{w.genre}</p>
                <p className="text-[9px] text-ink-400">{w.platform}</p>
              </div>
              <p className="num text-[10px] text-ink-500 lg:text-right">
                {fmt(w.final_chapters)} / {fmt(w.chapters)}
              </p>
              <p className="num text-[10px] text-ink-500 lg:text-right">{fmt(w.words)}</p>
              <p className="text-[9px] text-ink-400 lg:text-right">{timeAgo(w.updated_at)}</p>
            </div>
          ))}
        </div>

        {!works.length && (
          <p className="px-5 py-10 text-center text-[11px] text-ink-400">
            {keyword ? `没有找到与「${keyword}」匹配的作品。` : '还没有作品。'}
          </p>
        )}
      </Card>

      <p className="mt-4 text-[10px] leading-relaxed text-ink-400">
        只读页面：管理员可以查看作品与导出清单，但不能在这里删除作品或修改作者正文。需要处理违规内容时，请走审计与内容治理流程。
      </p>
    </div>
  );
}
