import Link from 'next/link';
import { ArrowRight, Check, Database, Sparkles, ReceiptText, Cpu } from 'lucide-react';
import { getCurrentUser } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { PLAN_INFO, RECHARGE_PACKAGES, planDiscount, wordsRemaining } from '@/lib/pricing';
import { fmt, timeAgo, localDate } from '@/lib/utils';
import { PurchaseButton, SubscribeButton, BillingCheckIn } from '@/components/billing/BillingActions';
import { Badge, Card, PageHeader, Progress, SectionHeading } from '@/components/ui/primitives';
import type { ModelConfig, TaskPrice } from '@/lib/types';

function daysLeft(date: string | null | undefined) {
  if (!date) return null;
  const target = new Date(`${date.slice(0, 10)}T00:00:00`).getTime();
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return Math.ceil((target - today) / 86400000);
}

export default async function BillingPage() {
  const user = await getCurrentUser();
  if (!user) return null;
  const db = getDb();
  const usage = db.prepare(`SELECT * FROM usage_logs WHERE user_id = ? ORDER BY id DESC LIMIT 30`).all(user.id) as any[];
  const tx = db.prepare(`SELECT * FROM transactions WHERE user_id = ? ORDER BY id DESC LIMIT 20`).all(user.id) as any[];
  const grouped = db
    .prepare(
      `SELECT module, COUNT(*) calls, SUM(points) points, SUM(input_tokens + output_tokens) tokens
       FROM usage_logs WHERE user_id = ? AND status = 'success' GROUP BY module ORDER BY points DESC`
    )
    .all(user.id) as any[];
  const models = db
    .prepare(
      `SELECT id, label, input_rate, output_rate, per1000, enabled, is_default
       FROM models WHERE enabled = 1 ORDER BY is_default DESC, id`
    )
    .all() as ModelConfig[];
  const tasks = db.prepare(`SELECT * FROM task_prices WHERE enabled = 1 ORDER BY points DESC`).all() as TaskPrice[];
  const plan = PLAN_INFO[user.plan];
  const defaultModel = models.find((m) => m.is_default === 1) ?? models[0];
  const remaining = wordsRemaining(user, defaultModel);
  const totalSpent = grouped.reduce((s, g) => s + Number(g.points || 0), 0);
  const today = localDate();
  const checkedIn = user.checkin_at?.slice(0, 10) === today;
  const planDaysLeft = user.plan !== 'free' ? daysLeft(user.plan_expires_at) : null;
  const lastDowngrade = db
    .prepare(
      `SELECT detail, created_at FROM audits
       WHERE user_id = ? AND action = '会员到期降级' AND created_at > datetime('now','localtime','-30 days')
       ORDER BY id DESC LIMIT 1`
    )
    .get(user.id) as { detail: string; created_at: string } | undefined;

  return (
    <div>
      <PageHeader
        eyebrow="Compute & Billing"
        title="算力与计费"
        desc="三层混合计费：订阅、按次一口价、按量精算。所有消耗按任务、章节与模型可回看。"
        actions={
          <>
            <BillingCheckIn checkedIn={checkedIn} />
            <Link href="#usage" className="btn-primary">
              查看消费明细 <ArrowRight size={14} />
            </Link>
          </>
        }
      />

      {planDaysLeft !== null && planDaysLeft <= 7 && (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[#fbf3e4]/80 px-4 py-3 text-[11px] leading-relaxed text-[#8a6417]">
          <span>
            你的 {plan.name} 会员还有 <span className="num font-medium">{Math.max(0, planDaysLeft)}</span> 天到期。到期后自动降为免费方案；已充值积分永久保留，未使用的会员额度不结转。
          </span>
          <span className="rounded-full bg-white/80 px-2.5 py-1 text-[10px]">请在到期前续费以保持折扣与额度</span>
        </div>
      )}
      {user.plan === 'free' && lastDowngrade && (
        <div className="mb-5 flex flex-wrap items-center gap-2 rounded-2xl bg-white/60 px-4 py-3 text-[10.5px] leading-relaxed text-ink-500 hairline">
          <span className="rounded-full bg-[#fbf3e4] px-2 py-0.5 text-[9px] text-[#8a6417]">已到期降级</span>
          <span>{lastDowngrade.detail}。充值积分没有被扣除；续费后可重新获得会员额度与模型权益。</span>
        </div>
      )}

      <section className="relative mb-6 overflow-hidden rounded-[1.6rem] bg-ink-900 p-7 text-white">
        <div className="absolute -right-20 -top-24 h-64 w-64 rounded-full bg-white/[0.04] blur-3xl" />
        <div className="relative grid gap-8 md:grid-cols-[1.2fr_1fr_1fr]">
          <div>
            <p className="text-[10px] uppercase tracking-[0.18em] text-white/40">Current plan</p>
            <div className="mt-2 flex items-baseline gap-3">
              <span className="text-[30px] font-light tracking-tight">{plan.name}</span>
              <span className="rounded-full bg-white/10 px-2.5 py-1 text-[10px] text-white/60">
                {user.plan_expires_at ? `有效期至 ${user.plan_expires_at}` : '永久'}
              </span>
            </div>
            <p className="mt-2 max-w-sm text-[11.5px] leading-relaxed text-white/50">{plan.tagline}</p>
            <div className="mt-5 flex flex-wrap gap-1.5">
              {plan.perks.slice(0, 3).map((p) => (
                <span key={p} className="rounded-full bg-white/[0.07] px-2.5 py-1 text-[10px] text-white/60">
                  {p}
                </span>
              ))}
            </div>
          </div>
          <div>
            <p className="text-[10px] uppercase tracking-[0.18em] text-white/40">Available</p>
            <p className="num mt-2 text-[38px] font-light leading-none tracking-tight">
              {fmt(Math.round(user.points + user.quota_points))}
            </p>
            <p className="mt-1.5 text-[10.5px] text-white/40">可用积分</p>
            <div className="mt-4 space-y-1.5 text-[10.5px]">
              <div className="flex justify-between text-white/50">
                <span>充值余额</span>
                <span className="num text-white/80">{fmt(Math.round(user.points))}</span>
              </div>
              <div className="flex justify-between text-white/50">
                <span>会员额度</span>
                <span className="num text-white/80">{fmt(Math.round(user.quota_points))}</span>
              </div>
              <div className="flex justify-between text-white/50">
                <span>会员折扣</span>
                <span className="num text-white/80">{Math.round(planDiscount(user.plan) * 10)} 折</span>
              </div>
            </div>
          </div>
          <div>
            <p className="text-[10px] uppercase tracking-[0.18em] text-white/40">Estimated</p>
            <p className="num mt-2 text-[38px] font-light leading-none tracking-tight">
              {fmt(remaining)}
              <span className="ml-1 text-[11px] font-normal text-white/40">字</span>
            </p>
            <p className="mt-1.5 text-[10.5px] text-white/40">按 {defaultModel?.label ?? '默认模型'} 速率估算可写</p>
            <div className="mt-4 h-1 overflow-hidden rounded-full bg-white/10">
              <div
                className="h-full rounded-full bg-white/60"
                style={{ width: `${Math.min(100, (user.quota_points / Math.max(1, user.quota_points + user.points)) * 100)}%` }}
              />
            </div>
            <p className="mt-2 text-[9.5px] text-white/35">额度优先消耗，再接充值积分</p>
          </div>
        </div>
        <div className="relative mt-7 grid gap-2 sm:grid-cols-3">
          {grouped.slice(0, 3).map((g) => (
            <div key={g.module} className="rounded-xl bg-white/[0.05] px-3.5 py-2.5">
              <div className="flex justify-between text-[10px] text-white/40">
                <span>{g.module}</span>
                <span className="num">{g.calls} 次</span>
              </div>
              <p className="num mt-1 text-[12px] text-white/75">{fmt(Number(g.points))} 积分 · {fmt(Number(g.tokens))} tokens</p>
            </div>
          ))}
        </div>
      </section>

      <SectionHeading
        title="订阅会员"
        desc="会员先给稳定额度，再给模型权益与折扣。额度优先于充值积分消耗，中断后降级但已购积分不消失。"
        action={<span className="text-[10.5px] text-ink-400">本版本为演示支付，不触发真实扣款</span>}
      />
      <div className="mb-7 grid gap-3 md:grid-cols-3">
        {(['free', 'vip', 'svip'] as const).map((key) => {
          const info = PLAN_INFO[key];
          const featured = key === 'vip';
          const current = user.plan === key;
          return (
            <div key={key} className={`relative rounded-[1.4rem] p-5 ${featured ? 'glass-strong' : 'card'}`}>
              {featured && <span className="absolute -top-2.5 left-5 rounded-full bg-ink-900 px-2.5 py-0.5 text-[9px] text-white">推荐</span>}
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-[14px] font-medium text-ink-900">{info.name}</p>
                  <p className="mt-1 text-[10.5px] text-ink-400">{info.tagline}</p>
                </div>
                {current && <Badge tone="green">当前</Badge>}
              </div>
              <p className="num mt-4 text-[26px] font-light tracking-tight text-ink-900">
                ¥{info.price}
                <span className="text-[10px] font-normal text-ink-400"> / 月</span>
              </p>
              <div className="mt-3 space-y-1.5 border-t border-ink-900/[0.06] pt-3">
                {info.perks.slice(0, 4).map((p) => (
                  <div key={p} className="flex items-start gap-1.5 text-[10.5px] text-ink-500">
                    <Check size={11} className="mt-0.5 shrink-0 text-jade-500" /> {p}
                  </div>
                ))}
              </div>
              <div className="mt-4">
                {key === 'free' ? (
                  <Link href={current ? '/app' : '/app'} className="btn-secondary w-full !py-2.5 !text-[12px]">
                    {current ? '当前方案' : '基础方案'}
                  </Link>
                ) : (
                  <SubscribeButton plan={key} current={user.plan} />
                )}
              </div>
            </div>
          );
        })}
      </div>

      <SectionHeading title="算力积分充值" desc="充值积分长期有效，与每月会员额度独立记账；先扣额度，再扣充值积分。" />
      <div className="mb-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {RECHARGE_PACKAGES.map((pkg) => (
          <div key={pkg.key} className="card p-5">
            <div className="flex items-start justify-between">
              <p className="text-[13px] font-medium text-ink-800">{pkg.name}</p>
              {pkg.bonus > 0 && <span className="rounded-full bg-seal-50 px-2 py-0.5 text-[9px] text-seal-600">赠 {fmt(pkg.bonus)}</span>}
            </div>
            <p className="num mt-3 text-[24px] font-light tracking-tight text-ink-900">
              {fmt(pkg.points)}
              <span className="ml-1 text-[10px] font-normal text-ink-400">积分</span>
            </p>
            <p className="mt-1 text-[10.5px] text-ink-400">
              {pkg.bonus ? `额外赠送 ${fmt(pkg.bonus)} 积分` : '标准到账'} · ¥{pkg.price}
            </p>
            <div className="mt-4">
              <PurchaseButton pkg={pkg.key} name={pkg.name} points={pkg.points} price={pkg.price} bonus={pkg.bonus} />
            </div>
          </div>
        ))}
      </div>

      <div className="mb-8 grid gap-4 lg:grid-cols-[1.15fr_0.85fr]">
        <Card>
          <SectionHeading title="模型速率与路由" desc="全部 AI 功能共用同一模型池，输入与输出分开计价，点生成前即可看到预估。" />
          <div className="overflow-hidden rounded-xl border border-ink-900/[0.07]">
            <table className="w-full text-left text-[11px]">
              <thead className="bg-ink-900/[0.03] text-[10px] uppercase tracking-wide text-ink-400">
                <tr>
                  <th className="px-3 py-2 font-medium">模型</th>
                  <th className="px-2 py-2 text-right font-medium">输入 / 1K</th>
                  <th className="px-2 py-2 text-right font-medium">输出 / 1K</th>
                  <th className="px-3 py-2 text-right font-medium">每千字</th>
                </tr>
              </thead>
              <tbody>
                {models.map((m) => (
                  <tr key={m.id} className="border-t border-ink-900/[0.05]">
                    <td className="px-3 py-2 text-ink-800">
                      {m.label}
                      {m.is_default === 1 && <span className="ml-1.5 rounded bg-jade-50 px-1 py-0.5 text-[8.5px] text-jade-700">默认</span>}
                    </td>
                    <td className="num px-2 py-2 text-right text-ink-500">{m.input_rate}</td>
                    <td className="num px-2 py-2 text-right text-ink-500">{m.output_rate}</td>
                    <td className="num px-3 py-2 text-right font-medium text-ink-800">{m.per1000}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-[10px] leading-relaxed text-ink-400">
            公式：输入 token × 输入单价 + 输出 token × 输出单价；会员折扣在最后一步折算。失败、超时与内容审核拒绝一律不扣费。
          </p>
        </Card>

        <Card>
          <SectionHeading title="任务一口价" desc="常用任务价格固定，与所选模型和 token 用量无关。" />
          <div className="max-h-[300px] space-y-1 overflow-y-auto pr-1">
            {tasks.map((t) => (
              <div key={t.id} className="flex items-center justify-between rounded-lg px-2 py-1.5 text-[11.5px] hover:bg-ink-900/[0.03]">
                <span className="text-ink-600">{t.name}</span>
                <span className="num font-medium text-ink-800">{fmt(t.points)} 积分</span>
              </div>
            ))}
          </div>
          <div className="mt-3 flex items-center gap-1.5 rounded-lg bg-ink-900/[0.03] px-3 py-2 text-[10px] text-ink-500">
            <Database size={11} /> 缓存命中的记忆片段只计增量成本
          </div>
        </Card>
      </div>

      <div id="usage" className="grid gap-4 lg:grid-cols-[1.35fr_0.65fr]">
        <Card className="!p-0">
          <div className="flex items-center justify-between border-b border-ink-900/[0.06] px-5 py-4">
            <div>
              <h2 className="text-[15px] font-semibold text-ink-900">消费明细</h2>
              <p className="mt-0.5 text-[10.5px] text-ink-400">最近 30 次调用 · 累计 {fmt(totalSpent)} 积分</p>
            </div>
            <Cpu size={15} className="text-ink-300" />
          </div>
          <div className="max-h-[420px] overflow-y-auto">
            {usage.length === 0 ? (
              <p className="px-5 py-10 text-center text-[12px] text-ink-400">还没有调用记录。</p>
            ) : (
              <div className="divide-y divide-ink-900/[0.05]">
                {usage.map((u) => (
                  <div key={u.id} className="flex items-center gap-3 px-5 py-3 text-[11px]">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-medium text-ink-800">{u.task_key}</span>
                        {u.cache_hit === 1 && <span className="rounded bg-jade-50 px-1.5 py-0.5 text-[8.5px] text-jade-700">缓存</span>}
                        {u.status === 'failed' && <span className="rounded bg-seal-50 px-1.5 py-0.5 text-[8.5px] text-seal-600">失败未扣费</span>}
                        <span className="text-ink-300">·</span>
                        <span className="text-ink-400">{u.model_label}</span>
                      </div>
                      <div className="mt-0.5 flex flex-wrap gap-x-3 text-[9.5px] text-ink-400">
                        <span>{u.module}</span>
                        <span className="num">in {fmt(u.input_tokens)} / out {fmt(u.output_tokens)} tokens</span>
                        <span>{timeAgo(u.created_at)}</span>
                      </div>
                    </div>
                    <div className="text-right">
                      <p className="num text-[12px] font-medium text-ink-800">{u.status === 'success' ? fmt(Number(u.points), 1) : 0}</p>
                      <p className="text-[8.5px] text-ink-400">积分</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </Card>

        <Card className="!p-0">
          <div className="flex items-center justify-between border-b border-ink-900/[0.06] px-5 py-4">
            <h2 className="text-[15px] font-semibold text-ink-900">账户流水</h2>
            <ReceiptText size={15} className="text-ink-300" />
          </div>
          <div className="max-h-[420px] divide-y divide-ink-900/[0.05] overflow-y-auto">
            {tx.map((t) => (
              <div key={t.id} className="px-5 py-3">
                <div className="flex items-start justify-between gap-2">
                  <p className="text-[11px] text-ink-700">{t.note}</p>
                  <span className={`num text-[11.5px] font-medium ${Number(t.amount) > 0 ? 'text-jade-600' : 'text-seal-500'}`}>
                    {Number(t.amount) > 0 ? '+' : ''}
                    {fmt(Number(t.amount), 1)}
                  </span>
                </div>
                <div className="mt-0.5 flex justify-between text-[9px] text-ink-400">
                  <span>{kindLabel(t.kind)}</span>
                  <span>{timeAgo(t.created_at)} · 余额 {fmt(Number(t.balance))}</span>
                </div>
              </div>
            ))}
          </div>
        </Card>
      </div>

      <p className="mt-6 text-[10px] leading-relaxed text-ink-400">
        演示环境说明：充值、订阅与签到均为本地模拟，不产生真实支付；接入真实模型后，费用按上表速率从积分账户结算。
      </p>
    </div>
  );
}

function kindLabel(kind: string) {
  const map: Record<string, string> = {
    grant: '赠送 / 调账',
    consume: '生成消耗',
    refund: '退还',
    purchase: '充值',
    checkin: '签到',
    subscribe: '订阅发放',
  };
  return map[kind] || kind;
}
