'use client';

import { Select } from '@/components/ui/Select';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, Search, Settings2 } from 'lucide-react';
import { adminAdjustUser } from '@/lib/actions/admin';
import { BILLING_MODES, SUBSCRIPTION_PLANS, VIP_PLANS } from '@/lib/pricing';
import type { BillingMode, SubTier, VipTier } from '@/lib/types';
import { Modal } from '@/components/ui/Modal';
import { Badge } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/Toast';
import { cn, fmt } from '@/lib/utils';

export function UserManager({ users }: { users: any[] }) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'vip' | 'sub' | 'admin'>('all');
  const [selected, setSelected] = useState<any>(null);
  const [form, setForm] = useState({
    pointsDelta: 0,
    quotaDelta: 0,
    subQuotaDelta: 0,
    promoDelta: 0,
    vipTier: 'unchanged',
    vipDays: 30,
    subTier: 'unchanged',
    subDays: 30,
    quotaResetCards: 0,
    pointsResetCards: 0,
    lotteryTicketsDelta: 0,
    role: 'user',
    note: '管理员手动调账',
  });
  const [pending, start] = useTransition();
  const { toast } = useToast();
  const router = useRouter();

  const totalOf = (u: any) =>
    Number(u.promo_points ?? 0) +
    Number(u.sub_quota_points ?? 0) +
    Number(u.quota_points ?? 0) +
    Number(u.points ?? 0);

  const filtered = users.filter((u) => {
    if (filter === 'vip' && (!u.vip_tier || u.vip_tier === 'free') && u.plan === 'free') return false;
    if (filter === 'sub' && (!u.sub_tier || u.sub_tier === 'none')) return false;
    if (filter === 'admin' && u.role !== 'admin') return false;
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return u.email.toLowerCase().includes(q) || u.name.toLowerCase().includes(q);
  });

  const open = (u: any) => {
    setSelected(u);
    setForm({
      pointsDelta: 0,
      quotaDelta: 0,
      subQuotaDelta: 0,
      promoDelta: 0,
      vipTier: 'unchanged',
      vipDays: 30,
      subTier: 'unchanged',
      subDays: 30,
      quotaResetCards: 0,
      pointsResetCards: 0,
      lotteryTicketsDelta: 0,
      role: u.role,
      note: '管理员手动调账',
    });
  };

  const save = () =>
    start(async () => {
      const res = await adminAdjustUser(selected.id, {
        pointsDelta: Number(form.pointsDelta) || 0,
        quotaDelta: Number(form.quotaDelta) || 0,
        subQuotaDelta: Number(form.subQuotaDelta) || 0,
        promoDelta: Number(form.promoDelta) || 0,
        vipTier: form.vipTier,
        vipDays: Number(form.vipDays) || 30,
        subTier: form.subTier,
        subDays: Number(form.subDays) || 30,
        quotaResetCards: Number(form.quotaResetCards) || 0,
        pointsResetCards: Number(form.pointsResetCards) || 0,
        lotteryTicketsDelta: Number(form.lotteryTicketsDelta) || 0,
        role: form.role,
        note: form.note,
      });
      if (res.ok) {
        toast('账号、四池额度与会员权益已更新', 'success');
        setSelected(null);
        router.refresh();
      } else toast(res.error || '操作失败', 'error');
    });

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-2 rounded-full bg-white/70 px-3 py-1.5 hairline">
            <Search size={12} className="text-ink-400" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索昵称或邮箱"
              className="w-44 bg-transparent text-[11px] outline-none placeholder:text-ink-400"
            />
          </div>
          <div className="flex items-center gap-0.5 rounded-full bg-ink-900/[0.04] p-0.5">
            {(
              [
                ['all', '全部'],
                ['vip', 'VIP 会员'],
                ['sub', '滚动订阅'],
                ['admin', '管理员'],
              ] as const
            ).map(([k, lab]) => (
              <button
                key={k}
                type="button"
                onClick={() => setFilter(k)}
                className={cn(
                  'rounded-full px-2.5 py-1 text-[10px] transition',
                  filter === k ? 'bg-white font-medium text-ink-900 shadow-sm' : 'text-ink-500 hover:text-ink-800'
                )}
              >
                {lab}
              </button>
            ))}
          </div>
        </div>
        <p className="text-[10px] text-ink-400">
          {filtered.length} / {users.length} 位用户
        </p>
      </div>

      <div className="space-y-2">
        {filtered.map((u) => {
          const vipKey = (u.vip_tier && u.vip_tier !== 'free' ? u.vip_tier : u.plan) as VipTier;
          const vipLabel = vipKey !== 'free' && vipKey in VIP_PLANS ? VIP_PLANS[vipKey as Exclude<VipTier, 'free'>].name : u.plan !== 'free' ? u.plan.toUpperCase() : '免费';
          const subKey = (u.sub_tier || 'none') as SubTier;
          const subLabel = subKey !== 'none' && subKey in SUBSCRIPTION_PLANS ? SUBSCRIPTION_PLANS[subKey as Exclude<SubTier, 'none'>].name : null;
          const modeLabel = BILLING_MODES[(u.billing_mode || 'auto') as BillingMode]?.label ?? '智能推荐';
          const totalBal = totalOf(u);

          return (
            <div key={u.id} className="flex flex-wrap items-center gap-3 rounded-xl bg-white/60 px-4 py-3 hairline">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-ink-900 text-[11px] text-white">
                {u.name.slice(0, 1)}
              </span>
              <div className="min-w-[200px] flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <p className="text-[12px] font-medium text-ink-900">{u.name}</p>
                  <Badge
                    tone={u.plan === 'svip' ? 'ink' : vipKey !== 'free' ? 'green' : 'default'}
                    className="!px-1.5 !py-0 !text-[8.5px]"
                  >
                    {vipLabel}
                  </Badge>
                  {subLabel && (
                    <Badge tone="amber" className="!px-1.5 !py-0 !text-[8.5px]">
                      {subLabel}
                    </Badge>
                  )}
                  {u.role === 'admin' && (
                    <Badge tone="red" className="!px-1.5 !py-0 !text-[8.5px]">
                      管理员
                    </Badge>
                  )}
                </div>
                <p className="mt-0.5 text-[9.5px] text-ink-400">
                  {u.email} · 扣费策略：{modeLabel}
                  {Number(u.lottery_tickets ?? 0) > 0 ? ` · 抽奖券 ${u.lottery_tickets} 张` : ''}
                  {Number(u.quota_reset_cards ?? 0) + Number(u.points_reset_cards ?? 0) > 0
                    ? ` · 重置卡 ${Number(u.quota_reset_cards ?? 0) + Number(u.points_reset_cards ?? 0)} 张`
                    : ''}
                </p>
              </div>
              <div className="grid grid-cols-5 gap-3 text-right text-[9.5px]">
                <div>
                  <p className="text-ink-400">体验</p>
                  <p className="num text-jade-700">{fmt(Math.round(Number(u.promo_points ?? 0)))}</p>
                </div>
                <div>
                  <p className="text-ink-400">订阅</p>
                  <p className="num text-[#6d28d9]">{fmt(Math.round(Number(u.sub_quota_points ?? 0)))}</p>
                </div>
                <div>
                  <p className="text-ink-400">VIP</p>
                  <p className="num text-ink-700">{fmt(Math.round(Number(u.quota_points ?? 0)))}</p>
                </div>
                <div>
                  <p className="text-ink-400">永久</p>
                  <p className="num text-[#8a6417]">{fmt(Math.round(Number(u.points ?? 0)))}</p>
                </div>
                <div>
                  <p className="text-ink-400">总可用</p>
                  <p className="num font-semibold text-ink-900">{fmt(Math.round(totalBal))}</p>
                </div>
              </div>
              <button onClick={() => open(u)} className="btn-secondary !px-3 !py-1.5 !text-[10px]">
                <Settings2 size={11} /> 调账/权益
              </button>
            </div>
          );
        })}
        {!filtered.length && <p className="py-10 text-center text-[11.5px] text-ink-400">没有匹配的用户。</p>}
      </div>

      <Modal
        open={!!selected}
        onClose={() => setSelected(null)}
        title={`调整账号 · ${selected?.name || ''}`}
        desc="所有调整按池原子入账并自动记录事务流水与管理员审计日志。"
        footer={
          <>
            <button className="btn-secondary" onClick={() => setSelected(null)}>
              取消
            </button>
            <button className="btn-primary" onClick={save} disabled={pending}>
              {pending ? <Loader2 size={12} className="animate-spin" /> : null}
              确认保存
            </button>
          </>
        }
      >
        <div className="space-y-3">
          {/* 1. 四池分别调账 */}
          <div className="grid gap-2.5 sm:grid-cols-2">
            <div>
              <label className="label">④ 永久算力池增减</label>
              <input
                type="number"
                className="field"
                value={form.pointsDelta}
                onChange={(e) => setForm({ ...form, pointsDelta: Number(e.target.value) })}
              />
            </div>
            <div>
              <label className="label">③ VIP 周期池增减</label>
              <input
                type="number"
                className="field"
                value={form.quotaDelta}
                onChange={(e) => setForm({ ...form, quotaDelta: Number(e.target.value) })}
              />
            </div>
            <div>
              <label className="label">② 订阅窗口池增减</label>
              <input
                type="number"
                className="field"
                value={form.subQuotaDelta}
                onChange={(e) => setForm({ ...form, subQuotaDelta: Number(e.target.value) })}
              />
            </div>
            <div>
              <label className="label">① 限时体验池增减(7天)</label>
              <input
                type="number"
                className="field"
                value={form.promoDelta}
                onChange={(e) => setForm({ ...form, promoDelta: Number(e.target.value) })}
              />
            </div>
          </div>

          {/* 2. 双轨会员开通/修改 */}
          <div className="grid gap-2.5 border-t border-ink-900/[0.06] pt-3 sm:grid-cols-2">
            <div>
              <label className="label">轨道一：VIP 算力卡</label>
              <Select
                value={form.vipTier}
                onChange={(v) => setForm({ ...form, vipTier: v })}
                ariaLabel="VIP 算力卡"
                options={[
                  { value: 'unchanged', label: '保持当前不变' },
                  { value: 'free', label: '清零降至免费' },
                  ...Object.values(VIP_PLANS).map((v) => ({ value: v.key, label: `开通 ${v.name}` })),
                ]}
              />
            </div>
            <div>
              <label className="label">VIP 发放天数</label>
              <input
                type="number"
                min={1}
                className="field"
                value={form.vipDays}
                onChange={(e) => setForm({ ...form, vipDays: Number(e.target.value) })}
                disabled={form.vipTier === 'unchanged' || form.vipTier === 'free'}
              />
            </div>
            <div>
              <label className="label">轨道二：滚动订阅会员</label>
              <Select
                value={form.subTier}
                onChange={(v) => setForm({ ...form, subTier: v })}
                ariaLabel="滚动订阅"
                options={[
                  { value: 'unchanged', label: '保持当前不变' },
                  { value: 'none', label: '取消滚动订阅' },
                  ...Object.values(SUBSCRIPTION_PLANS).map((s) => ({ value: s.key, label: `开通 ${s.name}` })),
                ]}
              />
            </div>
            <div>
              <label className="label">订阅发放天数</label>
              <input
                type="number"
                min={1}
                className="field"
                value={form.subDays}
                onChange={(e) => setForm({ ...form, subDays: Number(e.target.value) })}
                disabled={form.subTier === 'unchanged' || form.subTier === 'none'}
              />
            </div>
          </div>

          {/* 3. 卡包、抽奖券与角色 */}
          <div className="grid gap-2.5 border-t border-ink-900/[0.06] pt-3 sm:grid-cols-3">
            <div>
              <label className="label">赠额度重置卡(张)</label>
              <input
                type="number"
                min={0}
                className="field"
                value={form.quotaResetCards}
                onChange={(e) => setForm({ ...form, quotaResetCards: Number(e.target.value) })}
              />
            </div>
            <div>
              <label className="label">赠积分重置卡(张)</label>
              <input
                type="number"
                min={0}
                className="field"
                value={form.pointsResetCards}
                onChange={(e) => setForm({ ...form, pointsResetCards: Number(e.target.value) })}
              />
            </div>
            <div>
              <label className="label">抽奖券增减(张)</label>
              <input
                type="number"
                className="field"
                value={form.lotteryTicketsDelta}
                onChange={(e) => setForm({ ...form, lotteryTicketsDelta: Number(e.target.value) })}
              />
            </div>
          </div>

          <div className="grid gap-2.5 sm:grid-cols-2">
            <div>
              <label className="label">系统角色</label>
              <Select
                value={form.role}
                onChange={(v) => setForm({ ...form, role: v })}
                ariaLabel="用户角色"
                options={[
                  { value: 'user', label: '作者' },
                  { value: 'admin', label: '管理员' },
                ]}
              />
            </div>
            <div>
              <label className="label">操作备注</label>
              <input className="field" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
            </div>
          </div>

          {selected && (
            <div className="rounded-xl bg-ink-900/[0.03] px-3 py-2 text-[10px] leading-relaxed text-ink-500">
              当前四池：体验 {fmt(Math.round(Number(selected.promo_points ?? 0)))} · 订阅{' '}
              {fmt(Math.round(Number(selected.sub_quota_points ?? 0)))} · VIP{' '}
              {fmt(Math.round(Number(selected.quota_points ?? 0)))} · 永久{' '}
              {fmt(Math.round(Number(selected.points ?? 0)))}（合计 {fmt(Math.round(totalOf(selected)))} 点）。
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
}
