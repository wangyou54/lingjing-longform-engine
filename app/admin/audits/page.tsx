import Link from 'next/link';
import { BarChart3, Download, FileClock, ShieldCheck, Timer } from 'lucide-react';
import { getDb } from '@/lib/db';
import { fmt, timeAgo } from '@/lib/utils';
import { Badge, Card, EmptyState, PageHeader, SectionHeading } from '@/components/ui/primitives';
import { cn } from '@/lib/utils';

const RANGES = [
  { key: '7', label: '近 7 天' },
  { key: '30', label: '近 30 天' },
  { key: 'all', label: '全部' },
];

export default async function AdminAuditsPage({
  searchParams,
}: {
  searchParams: Promise<{ range?: string; action?: string }>;
}) {
  const params = await searchParams;
  const rangeKey = params.range === '7' || params.range === 'all' ? params.range : '30';
  const days = rangeKey === 'all' ? 0 : Number(rangeKey);
  const action = params.action?.trim() || '';
  const db = getDb();

  const where = days ? `a.created_at >= datetime('now','localtime','-${days} days')` : '1=1';
  const actorSql = `SELECT a.id, a.user_id, a.action, a.detail, a.created_at, u.name, u.email
                    FROM audits a LEFT JOIN users u ON u.id = a.user_id`;
  const rows = action
    ? (db.prepare(`${actorSql} WHERE ${where} AND a.action = ? ORDER BY a.id DESC LIMIT 120`).all(action) as any[])
    : (db.prepare(`${actorSql} WHERE ${where} ORDER BY a.id DESC LIMIT 120`).all() as any[]);

  const totals = db.prepare(`SELECT COUNT(*) n FROM audits a WHERE ${where}`).get() as any;
  const byAction = db
    .prepare(`SELECT a.action, COUNT(*) calls FROM audits a WHERE ${where} GROUP BY a.action ORDER BY calls DESC LIMIT 12`)
    .all() as any[];
  const recent7 = db
    .prepare(`SELECT COUNT(*) n FROM audits WHERE created_at >= datetime('now','localtime','-6 days')`)
    .get() as any;

  return (
    <div>
      <PageHeader
        eyebrow="Audit trail"
        title="审计日志"
        desc="后台写操作与账务变动全量留痕。日志不记录明文密钥，只记录变更对象与结果。"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 rounded-full bg-ink-900/[0.04] p-0.5">
              {RANGES.map((r) => (
                <Link
                  key={r.key}
                  href={`/admin/audits?range=${r.key}${action ? `&action=${encodeURIComponent(action)}` : ''}`}
                  className={cn(
                    'rounded-full px-3 py-1.5 text-[11px] transition',
                    rangeKey === r.key ? 'bg-white text-ink-900 shadow-sm' : 'text-ink-500 hover:text-ink-800'
                  )}
                >
                  {r.label}
                </Link>
              ))}
            </div>
            <a href={`/api/admin/audits?range=${rangeKey}`} className="btn-secondary !py-2 !text-[11.5px]">
              <Download size={12} /> 导出 CSV
            </a>
          </div>
        }
      />

      <div className="mb-4 grid gap-2.5 sm:grid-cols-3">
        {[
          { label: '当前范围记录', value: fmt(Number(totals?.n ?? 0)), hint: '含账务与后台写操作', icon: FileClock },
          { label: '近 7 天新增', value: fmt(Number(recent7?.n ?? 0)), hint: '按本地时区统计', icon: Timer },
          { label: '操作类型', value: fmt(byAction.length), hint: '用于核对高频写操作', icon: BarChart3 },
        ].map((item) => (
          <Card key={item.label} className="!p-4">
            <div className="flex items-start justify-between">
              <div>
                <p className="text-[10px] uppercase tracking-wide text-ink-400">{item.label}</p>
                <p className="num mt-2 text-[24px] font-light tracking-tight text-ink-900">{item.value}</p>
                <p className="mt-1 text-[9.5px] text-ink-400">{item.hint}</p>
              </div>
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-ink-900/[0.05] text-ink-500">
                <item.icon size={14} />
              </span>
            </div>
          </Card>
        ))}
      </div>

      <Card className="mb-4">
        <SectionHeading title="按操作类型" desc="点击筛选，便于按动作维度核对。" action={action ? <Link href={`/admin/audits?range=${rangeKey}`} className="text-[9.5px] text-ink-400 hover:text-ink-800">清除筛选</Link> : undefined} />
        <div className="flex flex-wrap gap-1.5">
          {byAction.map((a) => (
            <Link
              key={a.action}
              href={`/admin/audits?range=${rangeKey}&action=${encodeURIComponent(a.action)}`}
              className={cn(
                'rounded-full px-2.5 py-1 text-[10px] transition hairline',
                action === a.action ? 'bg-ink-900 text-white' : 'bg-white/55 text-ink-500 hover:bg-white'
              )}
            >
              {a.action} <span className="num opacity-60">{a.calls}</span>
            </Link>
          ))}
          {!byAction.length && <p className="text-[10.5px] text-ink-400">当前范围还没有审计记录。</p>}
        </div>
      </Card>

      <Card className="!p-0">
        <div className="flex items-center justify-between border-b border-ink-900/[0.06] px-5 py-4">
          <div>
            <h2 className="text-[15px] font-semibold text-ink-900">审计流水</h2>
            <p className="mt-0.5 text-[10px] text-ink-400">最近 {rows.length} 条 · 按时间倒序</p>
          </div>
          <ShieldCheck size={15} className="text-ink-300" />
        </div>
        {rows.length ? (
          <div className="divide-y divide-ink-900/[0.05]">
            {rows.map((row) => (
              <div key={row.id} className="flex items-start gap-3 px-5 py-3">
                <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-ink-900/[0.05] text-[9px] text-ink-500">
                  {(row.name || '系').slice(0, 1)}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <p className="text-[11px] font-medium text-ink-800">{row.action}</p>
                    <span className="text-[9px] text-ink-400">{row.name || '系统'}{row.email ? ` · ${row.email}` : ''}</span>
                  </div>
                  <p className="mt-0.5 break-words text-[9.5px] leading-relaxed text-ink-500">{row.detail || '—'}</p>
                </div>
                <span className="shrink-0 text-[8.5px] text-ink-400">{timeAgo(row.created_at)}</span>
              </div>
            ))}
          </div>
        ) : (
          <div className="px-5 py-10">
            <EmptyState title="当前范围没有审计记录" desc="后台改价、调账、改模板与充值订阅都会自动留痕。" />
          </div>
        )}
      </Card>

      <p className="mt-4 text-[10px] leading-relaxed text-ink-400">
        审计记录只读，不提供后台删除入口；需要归档时使用上方 CSV 导出。管理员 Key 变更只记录“已更新 / 已清空”，不落明文。
      </p>
    </div>
  );
}
