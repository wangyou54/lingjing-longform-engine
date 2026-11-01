import Link from 'next/link';
import { AlertTriangle, ArrowLeft, Cpu, Database, Download, Gauge, Sparkles, Timer } from 'lucide-react';
import { getDb } from '@/lib/db';
import { fmt, timeAgo } from '@/lib/utils';
import { Badge, Card, PageHeader, Progress, SectionHeading } from '@/components/ui/primitives';
import { cn } from '@/lib/utils';

const RANGES = [
  { key: '7', label: '近 7 天' },
  { key: '30', label: '近 30 天' },
  { key: 'all', label: '全部' },
];

export default async function AdminUsagePage({ searchParams }: { searchParams: Promise<{ range?: string }> }) {
  const { range: rangeParam } = await searchParams;
  const rangeKey = rangeParam === '7' || rangeParam === 'all' ? rangeParam : '30';
  const days = rangeKey === 'all' ? 0 : Number(rangeKey);
  const db = getDb();

  const where = days ? `created_at >= datetime('now','localtime','-${days} days')` : `1=1`;
  const whereL = days ? `l.created_at >= datetime('now','localtime','-${days} days')` : `1=1`;

  const totals = db
    .prepare(
      `SELECT COUNT(*) calls,
              COALESCE(SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END), 0) ok,
              COALESCE(SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END), 0) failed,
              COALESCE(SUM(CASE WHEN status = 'success' THEN points ELSE 0 END), 0) points,
              COALESCE(SUM(input_tokens + output_tokens), 0) tokens,
              COALESCE(SUM(CASE WHEN cache_hit = 1 THEN 1 ELSE 0 END), 0) caches
       FROM usage_logs WHERE ${where}`
    )
    .get() as any;

  const byModule = db
    .prepare(
      `SELECT module, COUNT(*) calls,
              COALESCE(SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END), 0) ok,
              COALESCE(SUM(CASE WHEN status = 'success' THEN points ELSE 0 END), 0) points,
              COALESCE(SUM(input_tokens + output_tokens), 0) tokens
       FROM usage_logs WHERE ${where}
       GROUP BY module ORDER BY points DESC`
    )
    .all() as any[];

  const byModel = db
    .prepare(
      `SELECT model_label, tier, COUNT(*) calls,
              COALESCE(SUM(CASE WHEN status = 'success' THEN points ELSE 0 END), 0) points,
              COALESCE(SUM(input_tokens + output_tokens), 0) tokens
       FROM usage_logs WHERE ${where}
       GROUP BY model_label ORDER BY points DESC`
    )
    .all() as any[];

  const byUser = db
    .prepare(
      `SELECT u.name, u.email, u.plan, COUNT(*) calls,
              COALESCE(SUM(CASE WHEN l.status = 'success' THEN l.points ELSE 0 END), 0) points,
              COALESCE(SUM(l.input_tokens + l.output_tokens), 0) tokens,
              COALESCE(SUM(CASE WHEN l.status = 'failed' THEN 1 ELSE 0 END), 0) failed
       FROM usage_logs l LEFT JOIN users u ON u.id = l.user_id
       WHERE ${whereL}
       GROUP BY l.user_id ORDER BY points DESC LIMIT 10`
    )
    .all() as any[];

  const daily = db
    .prepare(
      `SELECT substr(created_at, 6, 5) AS day, COALESCE(SUM(points), 0) points, COUNT(*) calls
       FROM usage_logs
       WHERE status = 'success' AND created_at >= datetime('now','localtime','-13 days')
       GROUP BY substr(created_at, 1, 10) ORDER BY substr(created_at, 1, 10)`
    )
    .all() as any[];

  const failures = db
    .prepare(
      `SELECT l.id, l.module, l.task_key, l.model_label, l.points, l.note, l.created_at, u.name
       FROM usage_logs l LEFT JOIN users u ON u.id = l.user_id
       WHERE l.status = 'failed' AND ${whereL}
       ORDER BY l.id DESC LIMIT 10`
    )
    .all() as any[];

  const successRate = Number(totals.calls) ? Math.round((Number(totals.ok) / Number(totals.calls)) * 100) : 100;
  const cacheRate = Number(totals.calls) ? Math.round((Number(totals.caches) / Number(totals.calls)) * 100) : 0;
  const maxModule = Math.max(1, ...byModule.map((m) => Number(m.points)));
  const maxModel = Math.max(1, ...byModel.map((m) => Number(m.points)));
  const maxDay = Math.max(1, ...daily.map((d) => Number(d.points)));

  return (
    <div>
      <PageHeader
        eyebrow="Compute dashboard"
        title="算力看板"
        desc="按模块、模型与用户回看调用量、Token 与积分消耗，用于调路由、调倍率与定位异常。"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 rounded-full bg-ink-900/[0.04] p-0.5">
              {RANGES.map((r) => (
                <Link
                  key={r.key}
                  href={`/admin/usage?range=${r.key}`}
                  className={cn(
                    'rounded-full px-3 py-1.5 text-[11px] transition',
                    rangeKey === r.key ? 'bg-white text-ink-900 shadow-sm' : 'text-ink-500 hover:text-ink-800'
                  )}
                >
                  {r.label}
                </Link>
              ))}
            </div>
            <a href={`/api/admin/usage?range=${rangeKey}`} className="btn-secondary !py-2 !text-[11.5px]">
              <Download size={12} /> 导出 CSV
            </a>
          </div>
        }
      />

      <div className="mb-4 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { label: '调用总量', value: fmt(Number(totals.calls)), hint: `成功 ${fmt(Number(totals.ok))} · 失败 ${fmt(Number(totals.failed))}`, icon: Cpu },
          { label: '成功率', value: `${successRate}%`, hint: `缓存命中 ${cacheRate}%`, icon: Gauge },
          { label: '积分消耗', value: fmt(Number(totals.points), 1), hint: '失败与审核拒绝不扣费', icon: Sparkles },
          { label: 'Token 用量', value: fmt(Number(totals.tokens)), hint: '输入 + 输出合计', icon: Database },
        ].map((item) => (
          <Card key={item.label} className="!p-4">
            <div className="flex items-start justify-between">
              <div>
                <p className="text-[10px] uppercase tracking-wide text-ink-400">{item.label}</p>
                <p className="num mt-2 text-[25px] font-light tracking-tight text-ink-900">{item.value}</p>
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
        <SectionHeading
          title="近 14 日消耗趋势"
          desc="仅统计成功调用，单位为积分。跨天按本地时区切分。"
          action={<Badge tone="default">{daily.length} 天有数据</Badge>}
        />
        <div className="flex h-[140px] items-end gap-3">
          {daily.length ? (
            daily.map((d) => (
              <div key={d.day} className="flex flex-1 flex-col items-center gap-1.5">
                <span className="num text-[9px] text-ink-400">{fmt(Number(d.points), 1)}</span>
                <div
                  className="w-full rounded-t-md bg-ink-900/80 transition-all"
                  style={{ height: `${Math.max(4, (Number(d.points) / maxDay) * 100)}px` }}
                />
                <span className="text-[8.5px] text-ink-400">{d.day}</span>
              </div>
            ))
          ) : (
            <p className="w-full py-10 text-center text-[11px] text-ink-400">还没有调用记录。</p>
          )}
        </div>
      </Card>

      <div className="mb-4 grid gap-4 lg:grid-cols-[1.25fr_0.75fr]">
        <Card className="!p-0">
          <div className="flex items-center justify-between border-b border-ink-900/[0.06] px-5 py-4">
            <div>
              <h2 className="text-[15px] font-semibold text-ink-900">按模块</h2>
              <p className="mt-0.5 text-[10px] text-ink-400">写作、摘要、润色、审查等模块的消耗占比</p>
            </div>
            <Badge tone="default">{byModule.length} 个模块</Badge>
          </div>
          <div className="divide-y divide-ink-900/[0.05]">
            {byModule.map((m) => (
              <div key={m.module} className="px-5 py-3">
                <div className="flex items-center justify-between gap-3">
                  <p className="truncate text-[11.5px] font-medium text-ink-800">{m.module}</p>
                  <p className="num shrink-0 text-[11px] text-ink-700">{fmt(Number(m.points), 1)} 积分</p>
                </div>
                <div className="mt-1.5 flex items-center gap-3">
                  <Progress value={Number(m.points)} max={maxModule} className="flex-1" />
                  <span className="shrink-0 text-[8.5px] text-ink-400">
                    {m.calls} 次 · 成功 {m.ok} · {fmt(Number(m.tokens))} tokens
                  </span>
                </div>
              </div>
            ))}
            {!byModule.length && <p className="px-5 py-10 text-center text-[11px] text-ink-400">当前范围没有调用记录。</p>}
          </div>
        </Card>

        <Card className="!p-0">
          <div className="flex items-center justify-between border-b border-ink-900/[0.06] px-5 py-4">
            <div>
              <h2 className="text-[15px] font-semibold text-ink-900">按模型</h2>
              <p className="mt-0.5 text-[10px] text-ink-400">用于调整默认路由与倍率</p>
            </div>
            <Link href="/admin/models" className="text-[10px] text-ink-400 hover:text-ink-800">配置</Link>
          </div>
          <div className="divide-y divide-ink-900/[0.05]">
            {byModel.map((m) => (
              <div key={m.model_label} className="px-5 py-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="truncate text-[11px] font-medium text-ink-800">{m.model_label}</p>
                  <span className="num shrink-0 text-[10px] text-ink-500">{fmt(Number(m.points), 1)}</span>
                </div>
                <div className="mt-1.5"><Progress value={Number(m.points)} max={maxModel} tone="jade" /></div>
                <p className="mt-1 text-[8.5px] text-ink-400">{m.calls} 次 · {fmt(Number(m.tokens))} tokens</p>
              </div>
            ))}
            {!byModel.length && <p className="px-5 py-10 text-center text-[11px] text-ink-400">当前范围没有模型调用。</p>}
          </div>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.25fr_0.75fr]">
        <Card className="!p-0">
          <div className="flex items-center justify-between border-b border-ink-900/[0.06] px-5 py-4">
            <div>
              <h2 className="text-[15px] font-semibold text-ink-900">按用户</h2>
              <p className="mt-0.5 text-[10px] text-ink-400">消耗最高的 10 个账号，失败次数一并列出</p>
            </div>
            <Link href="/admin/users" className="flex items-center gap-1 text-[10px] text-ink-400 hover:text-ink-800">
              <ArrowLeft size={10} className="rotate-180" /> 用户管理
            </Link>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] text-left text-[11px]">
              <thead className="bg-ink-900/[0.03] text-[9.5px] uppercase tracking-wide text-ink-400">
                <tr>
                  <th className="px-5 py-2 font-medium">用户</th>
                  <th className="px-2 py-2 font-medium">会员</th>
                  <th className="px-2 py-2 text-right font-medium">调用</th>
                  <th className="px-2 py-2 text-right font-medium">失败</th>
                  <th className="px-2 py-2 text-right font-medium">Token</th>
                  <th className="px-5 py-2 text-right font-medium">积分</th>
                </tr>
              </thead>
              <tbody>
                {byUser.map((u) => (
                  <tr key={u.email} className="border-t border-ink-900/[0.05]">
                    <td className="max-w-[180px] truncate px-5 py-2.5">
                      <span className="text-ink-800">{u.name || '—'}</span>
                      <span className="ml-1.5 text-[9px] text-ink-400">{u.email}</span>
                    </td>
                    <td className="px-2 py-2.5">
                      <Badge tone={u.plan === 'svip' ? 'ink' : u.plan === 'vip' ? 'green' : 'default'} className="!px-1.5 !py-0 !text-[8px]">
                        {String(u.plan || 'free').toUpperCase()}
                      </Badge>
                    </td>
                    <td className="num px-2 py-2.5 text-right text-ink-600">{u.calls}</td>
                    <td className={cn('num px-2 py-2.5 text-right', Number(u.failed) ? 'text-seal-500' : 'text-ink-300')}>{u.failed}</td>
                    <td className="num px-2 py-2.5 text-right text-ink-500">{fmt(Number(u.tokens))}</td>
                    <td className="num px-5 py-2.5 text-right font-medium text-ink-800">{fmt(Number(u.points), 1)}</td>
                  </tr>
                ))}
                {!byUser.length && (
                  <tr>
                    <td colSpan={6} className="px-5 py-10 text-center text-[11px] text-ink-400">当前范围没有用户调用。</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Card>

        <Card className="!p-0">
          <div className="flex items-center justify-between border-b border-ink-900/[0.06] px-5 py-4">
            <div>
              <h2 className="text-[15px] font-semibold text-ink-900">失败调用</h2>
              <p className="mt-0.5 text-[10px] text-ink-400">自动退款，失败原因保留 200 字</p>
            </div>
            <AlertTriangle size={15} className="text-ink-300" />
          </div>
          <div className="divide-y divide-ink-900/[0.05]">
            {failures.map((f) => (
              <div key={f.id} className="px-5 py-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="truncate text-[10.5px] text-ink-700">{f.module} · {f.model_label}</p>
                  <span className="flex shrink-0 items-center gap-1 text-[8.5px] text-ink-400">
                    <Timer size={9} /> {timeAgo(f.created_at)}
                  </span>
                </div>
                <p className="mt-0.5 line-clamp-2 text-[9px] leading-relaxed text-seal-500">{f.note || '未记录原因'}</p>
                <p className="mt-0.5 text-[8.5px] text-ink-400">{f.name || '—'} · {f.task_key}</p>
              </div>
            ))}
            {!failures.length && <p className="px-5 py-10 text-center text-[11px] text-ink-400">当前范围没有失败调用。</p>}
          </div>
        </Card>
      </div>

      <p className="mt-4 text-[10px] leading-relaxed text-ink-400">
        统计口径：调用次数含失败；成功率 = 成功 / 总调用；积分只累计成功调用；Token 为输入与输出合计。全部调用均为真实模型请求。
      </p>
    </div>
  );
}
