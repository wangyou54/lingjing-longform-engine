import Link from 'next/link';
import { ArrowRight, BookOpen, ChevronRight, Cpu, ShieldCheck, Sparkles, Users } from 'lucide-react';
import { getDb } from '@/lib/db';
import { DEFAULT_LOTTERY_DAILY_BUDGET } from '@/lib/lottery';
import { SUBSCRIPTION_PLANS, VIP_PLANS } from '@/lib/pricing';
import type { SubTier, VipTier } from '@/lib/types';
import { fmt, localDate, timeAgo } from '@/lib/utils';
import { Badge, Card, PageHeader, Progress, SectionHeading } from '@/components/ui/primitives';

export const dynamic = 'force-dynamic';

export default async function AdminDashboard() {
  const db = getDb();
  const userCount = (db.prepare(`SELECT COUNT(*) AS n FROM users`).get() as any).n as number;
  const workCount = (db.prepare(`SELECT COUNT(*) AS n FROM works`).get() as any).n as number;
  const chapterCount = (db.prepare(`SELECT COUNT(*) AS n FROM chapters`).get() as any).n as number;
  const callCount = (db.prepare(`SELECT COUNT(*) AS n FROM usage_logs`).get() as any).n as number;
  const successCount = (db.prepare(`SELECT COUNT(*) AS n FROM usage_logs WHERE status = 'success'`).get() as any).n as number;
  const points = (db.prepare(`SELECT COALESCE(SUM(points),0) AS n FROM usage_logs WHERE status = 'success'`).get() as any).n as number;
  const tokens = (db.prepare(`SELECT COALESCE(SUM(input_tokens + output_tokens),0) AS n FROM usage_logs`).get() as any).n as number;

  const poolStats = db
    .prepare(
      `SELECT COALESCE(SUM(promo_points), 0) AS promo,
              COALESCE(SUM(sub_quota_points), 0) AS sub,
              COALESCE(SUM(quota_points), 0) AS vip,
              COALESCE(SUM(points), 0) AS permanent,
              SUM(CASE WHEN (vip_tier IS NOT NULL AND vip_tier <> 'free') OR plan <> 'free' THEN 1 ELSE 0 END) AS paid_vip,
              SUM(CASE WHEN sub_tier IS NOT NULL AND sub_tier <> 'none' THEN 1 ELSE 0 END) AS active_sub
       FROM users`
    )
    .get() as any;

  const today = localDate();
  const lotteryToday = db
    .prepare(
      `SELECT COUNT(*) AS spins, COALESCE(SUM(prize_value), 0) AS spent
       FROM lottery_logs WHERE substr(created_at, 1, 10) = ?`
    )
    .get(today) as { spins: number; spent: number };
  const budgetRow = db.prepare(`SELECT v FROM meta WHERE k = 'lottery_daily_budget'`).get() as { v: string } | undefined;
  const dailyBudget = Number(budgetRow?.v) > 0 ? Number(budgetRow?.v) : DEFAULT_LOTTERY_DAILY_BUDGET;

  const byModel = db
    .prepare(
      `SELECT model_label, tier, COUNT(*) calls, SUM(points) points, SUM(input_tokens+output_tokens) tokens
       FROM usage_logs WHERE status='success' GROUP BY model_label ORDER BY points DESC LIMIT 7`
    )
    .all() as any[];
  const byModule = db
    .prepare(
      `SELECT module, COUNT(*) calls, SUM(points) points
       FROM usage_logs WHERE status='success' GROUP BY module ORDER BY points DESC LIMIT 7`
    )
    .all() as any[];
  const users = db
    .prepare(
      `SELECT u.id, u.name, u.email, u.plan, u.vip_tier, u.sub_tier,
              u.promo_points, u.sub_quota_points, u.quota_points, u.points, u.created_at,
              (SELECT COUNT(*) FROM works WHERE user_id = u.id) AS works
       FROM users u ORDER BY u.id DESC LIMIT 5`
    )
    .all() as any[];
  const audits = db.prepare(`SELECT * FROM audits ORDER BY id DESC LIMIT 8`).all() as any[];
  const daily = db
    .prepare(
      `SELECT substr(created_at, 6, 5) AS day, SUM(points) points, COUNT(*) calls
       FROM usage_logs WHERE status='success' AND created_at >= datetime('now','localtime','-6 days')
       GROUP BY substr(created_at, 1, 10) ORDER BY substr(created_at, 1, 10)`
    )
    .all() as any[];

  const maxPoints = Math.max(1, ...byModel.map((m) => Number(m.points)));
  const maxDay = Math.max(1, ...daily.map((d) => Number(d.points)));
  const successRate = callCount ? Math.round((successCount / callCount) * 100) : 100;
  const totalPoolBalance =
    Number(poolStats?.promo ?? 0) +
    Number(poolStats?.sub ?? 0) +
    Number(poolStats?.vip ?? 0) +
    Number(poolStats?.permanent ?? 0);

  return (
    <div>
      <PageHeader
        eyebrow="Admin console"
        title="运营总览"
        desc="四层算力池存量、双轨付费会员、模型路由成本、转盘预算与全站审计，一处掌控。"
        actions={
          <>
            <a href="/api/admin/backup" className="btn-secondary" title="生成一致性快照并下载，不修改线上库">
              下载数据库备份
            </a>
            <Link href="/admin/pricing" className="btn-secondary">
              定价与外链
            </Link>
            <Link href="/admin/users" className="btn-primary">
              用户与四池账务 <ArrowRight size={13} />
            </Link>
          </>
        }
      />

      <div className="mb-4 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
        {[
          {
            label: '注册用户 / 付费分布',
            value: fmt(userCount),
            hint: `VIP ${poolStats?.paid_vip ?? 0} · 订阅 ${poolStats?.active_sub ?? 0}`,
            icon: Users,
          },
          {
            label: '四池总存量',
            value: fmt(Math.round(totalPoolBalance)),
            hint: `永久 ${fmt(Math.round(poolStats?.permanent ?? 0))} · 订阅/VIP ${fmt(Math.round((poolStats?.sub ?? 0) + (poolStats?.vip ?? 0)))}`,
            icon: Sparkles,
          },
          {
            label: '生成调用 / 成功率',
            value: fmt(callCount),
            hint: `成功率 ${successRate}% · ${fmt(workCount)} 部作品/${fmt(chapterCount)} 章`,
            icon: Cpu,
          },
          {
            label: '累计实耗 / 今日转盘',
            value: fmt(points),
            hint: `${fmt(tokens)} tokens · 今日派奖 ${fmt(lotteryToday?.spent ?? 0)}/${fmt(dailyBudget)}`,
            icon: BookOpen,
          },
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

      <div className="grid gap-4 lg:grid-cols-[1.2fr_0.8fr]">
        <div className="space-y-4">
          <Card>
            <SectionHeading
              title="近七日算力消耗"
              desc="按生成成功调用统计，含所有模块。"
              action={<Badge tone="default">{daily.length} 天有数据</Badge>}
            />
            <div className="flex h-[150px] items-end gap-3">
              {daily.length ? (
                daily.map((d) => (
                  <div key={d.day} className="flex flex-1 flex-col items-center gap-1.5">
                    <span className="num text-[9px] text-ink-400">{fmt(Number(d.points), 1)}</span>
                    <div
                      className="w-full rounded-t-md bg-ink-900/80 transition-all"
                      style={{ height: `${Math.max(4, (Number(d.points) / maxDay) * 110)}px` }}
                    />
                    <span className="text-[8.5px] text-ink-400">{d.day}</span>
                  </div>
                ))
              ) : (
                <p className="w-full py-10 text-center text-[11px] text-ink-400">还没有调用记录。</p>
              )}
            </div>
          </Card>

          <Card className="!p-0">
            <div className="flex items-center justify-between border-b border-ink-900/[0.06] px-5 py-4">
              <div>
                <h2 className="text-[15px] font-semibold text-ink-900">模型消耗排行</h2>
                <p className="mt-0.5 text-[10px] text-ink-400">按积分消耗排序 · 用于调整定价与利润率</p>
              </div>
              <Link href="/admin/pricing" className="text-[10px] text-ink-400 hover:text-ink-800">
                调价
              </Link>
            </div>
            <div className="divide-y divide-ink-900/[0.05]">
              {byModel.map((m) => (
                <div key={m.model_label} className="px-5 py-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <p className="text-[11.5px] font-medium text-ink-800">{m.model_label}</p>
                    </div>
                    <p className="num text-[11px] text-ink-700">{fmt(Number(m.points), 1)} 积分</p>
                  </div>
                  <div className="mt-1.5 flex items-center gap-3">
                    <Progress value={Number(m.points)} max={maxPoints} className="flex-1" />
                    <span className="text-[8.5px] text-ink-400">
                      {m.calls} 次 · {fmt(Number(m.tokens))} tokens
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </Card>

          <Card className="!p-0">
            <div className="flex items-center justify-between border-b border-ink-900/[0.06] px-5 py-4">
              <h2 className="text-[15px] font-semibold text-ink-900">最近注册 / 活跃用户</h2>
              <Link href="/admin/users" className="text-[10px] text-ink-400 hover:text-ink-800">
                全部用户
              </Link>
            </div>
            <div className="divide-y divide-ink-900/[0.05]">
              {users.map((u) => {
                const vipKey = (u.vip_tier && u.vip_tier !== 'free' ? u.vip_tier : u.plan) as VipTier;
                const vipLabel =
                  vipKey !== 'free' && vipKey in VIP_PLANS
                    ? VIP_PLANS[vipKey as Exclude<VipTier, 'free'>].name
                    : u.plan.toUpperCase();
                const subKey = (u.sub_tier || 'none') as SubTier;
                const subLabel =
                  subKey !== 'none' && subKey in SUBSCRIPTION_PLANS
                    ? SUBSCRIPTION_PLANS[subKey as Exclude<SubTier, 'none'>].name
                    : null;
                const bal =
                  Number(u.promo_points ?? 0) +
                  Number(u.sub_quota_points ?? 0) +
                  Number(u.quota_points ?? 0) +
                  Number(u.points ?? 0);

                return (
                  <div key={u.id} className="flex items-center gap-3 px-5 py-3">
                    <span className="flex h-7 w-7 items-center justify-center rounded-full bg-ink-900 text-[10px] text-white">
                      {u.name.slice(0, 1)}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[11.5px] text-ink-800">
                        {u.name} <span className="text-ink-400">· {u.email}</span>
                      </p>
                      <p className="text-[9px] text-ink-400">
                        {u.works} 部作品 · 注册于 {u.created_at.slice(0, 10)}
                      </p>
                    </div>
                    {subLabel && (
                      <Badge tone="amber" className="!px-2 !py-0.5 !text-[8.5px]">
                        {subLabel}
                      </Badge>
                    )}
                    <Badge
                      tone={u.plan === 'svip' ? 'ink' : vipKey !== 'free' ? 'green' : 'default'}
                      className="!px-2 !py-0.5 !text-[8.5px]"
                    >
                      {vipLabel}
                    </Badge>
                    <span className="num text-[10px] text-ink-600">{fmt(Math.round(bal))}</span>
                  </div>
                );
              })}
            </div>
          </Card>
        </div>

        <aside className="space-y-4">
          <Card>
            <SectionHeading title="按功能消耗" desc="按任务模块统计，定位成本主要来源。" />
            <div className="space-y-3">
              {byModule.map((t) => (
                <div key={t.module}>
                  <div className="flex justify-between text-[10px]">
                    <span className="text-ink-600">{t.module}</span>
                    <span className="num text-ink-400">{fmt(Number(t.points), 1)}</span>
                  </div>
                  <Progress
                    value={Number(t.points)}
                    max={Math.max(1, ...byModule.map((x) => Number(x.points)))}
                    className="mt-1.5"
                  />
                  <p className="mt-0.5 text-[8.5px] text-ink-400">{t.calls} 次调用</p>
                </div>
              ))}
              {!byModule.length && <p className="text-[10px] text-ink-400">暂无数据。</p>}
            </div>
          </Card>

          <Card>
            <SectionHeading
              title="审计日志"
              desc="所有写操作留痕。"
              action={
                <Link href="/admin/audits" className="text-[10px] text-ink-400 hover:text-ink-800">
                  全部
                </Link>
              }
            />
            <div className="space-y-2">
              {audits.map((a) => (
                <div key={a.id} className="rounded-lg bg-white/55 px-2.5 py-2 hairline">
                  <div className="flex items-center justify-between">
                    <p className="text-[10px] font-medium text-ink-700">{a.action}</p>
                    <span className="text-[8px] text-ink-400">{timeAgo(a.created_at)}</span>
                  </div>
                  <p className="mt-0.5 line-clamp-2 text-[8.5px] leading-relaxed text-ink-400">{a.detail}</p>
                </div>
              ))}
              {!audits.length && <p className="text-[10px] text-ink-400">还没有审计记录。</p>}
            </div>
          </Card>

          <Card className="!bg-ink-900 !text-white">
            <div className="flex items-center gap-2">
              <ShieldCheck size={13} className="text-white/60" />
              <p className="text-[11.5px] font-medium">商业化运营防线</p>
            </div>
            <div className="mt-2.5 space-y-1.5 text-[9.5px] leading-relaxed text-white/55">
              <p>· 上游模型经 API 同步后默认未定价不上架，确认成本再发布快照。</p>
              <p>· 双向滑轨调价支持局部勾选与低于成本红色预警。</p>
              <p>· 外部发卡铺通过「批量生成一客一码 + 外链购买地址」闭环履约。</p>
              <p>· 重置卡与抽奖预算熔断内置防套利上限，防止大户刷池亏损。</p>
            </div>
          </Card>

          <Card>
            <h3 className="section-title">快速入口</h3>
            <div className="mt-2 space-y-1">
              {[
                ['/admin/usage', '算力看板', '按模块、模型、用户'],
                ['/admin/models', '模型与网关', 'API 同步、Key、探测'],
                ['/admin/pricing', '模型定价与外链', '双向滑轨、成本利润、购卡链接'],
                ['/admin/coupons', '卡密与抽奖', '批量一客一码、日预算熔断'],
                ['/admin/users', '用户与四池账务', '四池调账、VIP/订阅授权'],
                ['/admin/templates', '提示词模板', '版本管理与上下架'],
                ['/admin/audits', '审计日志', '写操作全量留痕'],
                ['/api/admin/backup', '数据库备份', 'SQLite 快照下载'],
              ].map(([href, label, hint]) => (
                <Link
                  key={href}
                  href={href}
                  className="flex items-center gap-2 rounded-lg px-1 py-2 text-[10.5px] transition hover:bg-ink-900/[0.03]"
                >
                  <span className="h-1 w-1 rounded-full bg-ink-300" />
                  <span className="flex-1 text-ink-600">{label}</span>
                  <span className="text-[8.5px] text-ink-400">{hint}</span>
                  <ChevronRight size={10} className="text-ink-300" />
                </Link>
              ))}
            </div>
          </Card>
        </aside>
      </div>
    </div>
  );
}
