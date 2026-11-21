'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Copy, Layers, Plus, Ticket, ToggleLeft, ToggleRight, Trash2 } from 'lucide-react';
import {
  adminBatchCreateCoupons,
  adminCreateCoupon,
  adminDeleteCoupon,
  adminToggleCoupon,
} from '@/lib/actions/coupons';
import { PERMANENT_PACKS, SUBSCRIPTION_PLANS, VIP_PLANS } from '@/lib/pricing';
import type { CouponKind } from '@/lib/types';
import { useToast } from '@/components/ui/Toast';
import { ConfirmButton } from '@/components/ui/Modal';
import { fmt } from '@/lib/utils';

export type CouponRow = {
  id: number;
  code: string;
  kind: string;
  points: number;
  plan_tier: string | null;
  plan_days: number;
  sku_key?: string;
  max_claims: number;
  claimed: number;
  redeem_count: number;
  note: string;
  expires_at: string | null;
  enabled: number;
  created_at: string;
};

const KIND_LABELS: Record<CouponKind, string> = {
  points: '永久积分券',
  vip_plan: '轨道一 · VIP 算力卡密',
  sub_plan: '轨道二 · 订阅月卡密',
  pack: '永久算力包卡密',
  quota_reset: '额度重置卡 (¥12.9)',
  points_reset: '积分重置卡 (¥16.9)',
  lottery_ticket: '幸运抽奖券',
  plan: '旧版会员天数券',
};

/** 优惠券 / 商品卡密管理：覆盖双轨会员、永久算力包、重置卡、抽奖券及积分券。 */
export function CouponManager({ coupons }: { coupons: CouponRow[] }) {
  const [pending, start] = useTransition();
  const { toast } = useToast();
  const router = useRouter();

  const [code, setCode] = useState('');
  const [kind, setKind] = useState<CouponKind>('vip_plan');
  const [points, setPoints] = useState('500');
  const [planTier, setPlanTier] = useState<'vip' | 'svip'>('vip');
  const [planDays, setPlanDays] = useState('30');
  const [skuKey, setSkuKey] = useState('vip_mini');
  const [maxClaims, setMaxClaims] = useState('1');
  const [note, setNote] = useState('');
  const [expiresAt, setExpiresAt] = useState('');
  const [batchMode, setBatchMode] = useState(false);
  const [batchCount, setBatchCount] = useState('10');
  const [generatedCodes, setGeneratedCodes] = useState<string[]>([]);

  const handleKindChange = (next: CouponKind) => {
    setKind(next);
    if (next === 'vip_plan') {
      setSkuKey('vip_mini');
      setPlanDays('30');
    } else if (next === 'sub_plan') {
      setSkuKey('sub_lite');
      setPlanDays('30');
    } else if (next === 'pack') {
      setSkuKey('p780');
    } else if (next === 'quota_reset' || next === 'points_reset' || next === 'lottery_ticket') {
      setPoints('1');
      setSkuKey(next);
    } else if (next === 'points') {
      setPoints('500');
    }
  };

  const create = () =>
    start(async () => {
      if (batchMode) {
        const res = await adminBatchCreateCoupons({
          prefix: code,
          count: Number(batchCount),
          kind,
          points: Number(points),
          planTier,
          planDays: Number(planDays),
          skuKey,
          note,
          expiresAt,
        });
        if (!res.ok) return toast(res.error || '批量生成失败', 'error');
        setGeneratedCodes(res.codes);
        toast(`已批量生成 ${res.codes.length} 个一客一码卡密`, 'success');
        router.refresh();
        return;
      }
      const res = await adminCreateCoupon({
        code,
        kind,
        points: Number(points),
        planTier,
        planDays: Number(planDays),
        skuKey,
        maxClaims: Number(maxClaims),
        note,
        expiresAt,
      });
      if (!res.ok) return toast(res.error || '创建失败', 'error');
      toast(`兑换码 ${code.toUpperCase()} 已发放`, 'success');
      setCode('');
      setNote('');
      router.refresh();
    });

  const copyGenerated = async () => {
    if (!generatedCodes.length) return;
    try {
      await navigator.clipboard.writeText(generatedCodes.join('\n'));
      toast(`已复制 ${generatedCodes.length} 条卡密，可直接导入外链发卡铺`, 'success');
    } catch {
      toast('复制失败，请手动选中下方文本框复制', 'error');
    }
  };

  const toggle = (id: number, enabled: boolean) =>
    start(async () => {
      const res = await adminToggleCoupon(id, enabled);
      if (!res.ok) toast(res.error || '操作失败', 'error');
      else router.refresh();
    });

  const remove = (id: number) =>
    start(async () => {
      const res = await adminDeleteCoupon(id);
      if (!res.ok) toast(res.error || '删除失败', 'error');
      else {
        toast('已删除', 'success');
        router.refresh();
      }
    });

  const describeCoupon = (c: CouponRow) => {
    const k = c.kind as CouponKind;
    if (k === 'points') return `永久积分 ${fmt(c.points)} 点`;
    if (k === 'pack') {
      const pack = PERMANENT_PACKS.find((p) => p.key === c.sku_key);
      return `算力包 ${pack?.name ?? c.sku_key}（+${fmt(c.points)} 点）`;
    }
    if (k === 'vip_plan') {
      const v = c.sku_key && c.sku_key in VIP_PLANS ? VIP_PLANS[c.sku_key as keyof typeof VIP_PLANS] : null;
      return `${v?.name ?? c.sku_key ?? 'VIP'} · ${c.plan_days} 天`;
    }
    if (k === 'sub_plan') {
      const s = c.sku_key && c.sku_key in SUBSCRIPTION_PLANS ? SUBSCRIPTION_PLANS[c.sku_key as keyof typeof SUBSCRIPTION_PLANS] : null;
      return `${s?.name ?? c.sku_key ?? '订阅'} · ${c.plan_days} 天`;
    }
    if (k === 'quota_reset') return `额度重置卡 ×${c.points || 1}`;
    if (k === 'points_reset') return `积分重置卡 ×${c.points || 1}`;
    if (k === 'lottery_ticket') return `幸运抽奖券 ×${c.points || 1}`;
    return `${(c.plan_tier ?? 'vip').toUpperCase()} 会员 ${c.plan_days} 天`;
  };

  return (
    <div>
      <div className="rounded-xl border border-ink-900/[0.06] bg-white/60 p-3.5">
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
          <p className="text-[11px] font-medium text-ink-800">发放新兑换码 / 商店订单卡密</p>
          <div className="flex items-center gap-0.5 rounded-lg bg-ink-900/[0.04] p-0.5">
            <button
              type="button"
              onClick={() => setBatchMode(false)}
              className={`rounded-md px-2.5 py-1 text-[10px] transition ${
                !batchMode ? 'bg-white font-medium text-ink-900 shadow-sm' : 'text-ink-500'
              }`}
            >
              单个兑换码
            </button>
            <button
              type="button"
              onClick={() => {
                setBatchMode(true);
                if (!code.trim()) setCode('VIP99');
              }}
              className={`flex items-center gap-1 rounded-md px-2.5 py-1 text-[10px] transition ${
                batchMode ? 'bg-white font-medium text-ink-900 shadow-sm' : 'text-ink-500'
              }`}
            >
              <Layers size={10} /> 批量一客一码 (发卡用)
            </button>
          </div>
        </div>
        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
          <label className="block">
            <span className="mb-1 block text-[9.5px] text-ink-500">
              {batchMode ? '卡密前缀（2–16位，自动拼接随机码）' : '兑换码（4–32位大写字母/数字/-/_）'}
            </span>
            <input
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder={batchMode ? 'VIP99' : 'VIP99-2026A'}
              className="w-full rounded-lg border border-ink-900/10 bg-white px-2.5 py-1.5 text-[11px] outline-none focus:border-ink-400"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-[9.5px] text-ink-500">卡密 / 权益类型</span>
            <select
              value={kind}
              onChange={(e) => handleKindChange(e.target.value as CouponKind)}
              className="w-full rounded-lg border border-ink-900/10 bg-white px-2.5 py-1.5 text-[11px] outline-none focus:border-ink-400"
            >
              {(Object.entries(KIND_LABELS) as [CouponKind, string][]).map(([val, lab]) => (
                <option key={val} value={val}>
                  {lab}
                </option>
              ))}
            </select>
          </label>

          {kind === 'vip_plan' && (
            <>
              <label className="block">
                <span className="mb-1 block text-[9.5px] text-ink-500">VIP 套餐</span>
                <select
                  value={skuKey}
                  onChange={(e) => {
                    const key = e.target.value;
                    setSkuKey(key);
                    if (key in VIP_PLANS) setPlanDays(String(VIP_PLANS[key as keyof typeof VIP_PLANS].days));
                  }}
                  className="w-full rounded-lg border border-ink-900/10 bg-white px-2.5 py-1.5 text-[11px] outline-none focus:border-ink-400"
                >
                  {Object.values(VIP_PLANS).map((v) => (
                    <option key={v.key} value={v.key}>
                      {v.name} (¥{v.price}/{v.days}天)
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="mb-1 block text-[9.5px] text-ink-500">有效天数</span>
                <input
                  value={planDays}
                  onChange={(e) => setPlanDays(e.target.value.replace(/[^0-9]/g, ''))}
                  className="w-full rounded-lg border border-ink-900/10 bg-white px-2.5 py-1.5 text-[11px] outline-none focus:border-ink-400"
                />
              </label>
            </>
          )}

          {kind === 'sub_plan' && (
            <>
              <label className="block">
                <span className="mb-1 block text-[9.5px] text-ink-500">订阅套餐</span>
                <select
                  value={skuKey}
                  onChange={(e) => {
                    const key = e.target.value;
                    setSkuKey(key);
                    if (key in SUBSCRIPTION_PLANS) setPlanDays(String(SUBSCRIPTION_PLANS[key as keyof typeof SUBSCRIPTION_PLANS].days));
                  }}
                  className="w-full rounded-lg border border-ink-900/10 bg-white px-2.5 py-1.5 text-[11px] outline-none focus:border-ink-400"
                >
                  {Object.values(SUBSCRIPTION_PLANS).map((s) => (
                    <option key={s.key} value={s.key}>
                      {s.name} (¥{s.price}/{s.days}天)
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="mb-1 block text-[9.5px] text-ink-500">订阅天数</span>
                <input
                  value={planDays}
                  onChange={(e) => setPlanDays(e.target.value.replace(/[^0-9]/g, ''))}
                  className="w-full rounded-lg border border-ink-900/10 bg-white px-2.5 py-1.5 text-[11px] outline-none focus:border-ink-400"
                />
              </label>
            </>
          )}

          {kind === 'pack' && (
            <label className="block">
              <span className="mb-1 block text-[9.5px] text-ink-500">永久算力包 SKU</span>
              <select
                value={skuKey}
                onChange={(e) => setSkuKey(e.target.value)}
                className="w-full rounded-lg border border-ink-900/10 bg-white px-2.5 py-1.5 text-[11px] outline-none focus:border-ink-400"
              >
                {PERMANENT_PACKS.map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.name} · {p.points + p.bonus} 点 (¥{p.price})
                  </option>
                ))}
              </select>
            </label>
          )}

          {(kind === 'points' || kind === 'quota_reset' || kind === 'points_reset' || kind === 'lottery_ticket') && (
            <label className="block">
              <span className="mb-1 block text-[9.5px] text-ink-500">
                {kind === 'points' ? '发放点数' : '发放张数'}
              </span>
              <input
                value={points}
                onChange={(e) => setPoints(e.target.value.replace(/[^0-9]/g, ''))}
                className="w-full rounded-lg border border-ink-900/10 bg-white px-2.5 py-1.5 text-[11px] outline-none focus:border-ink-400"
              />
            </label>
          )}

          {kind === 'plan' && (
            <>
              <label className="block">
                <span className="mb-1 block text-[9.5px] text-ink-500">会员档位</span>
                <select
                  value={planTier}
                  onChange={(e) => setPlanTier(e.target.value as 'vip' | 'svip')}
                  className="w-full rounded-lg border border-ink-900/10 bg-white px-2.5 py-1.5 text-[11px] outline-none focus:border-ink-400"
                >
                  <option value="vip">VIP</option>
                  <option value="svip">SVIP</option>
                </select>
              </label>
              <label className="block">
                <span className="mb-1 block text-[9.5px] text-ink-500">延长天数</span>
                <input
                  value={planDays}
                  onChange={(e) => setPlanDays(e.target.value.replace(/[^0-9]/g, ''))}
                  className="w-full rounded-lg border border-ink-900/10 bg-white px-2.5 py-1.5 text-[11px] outline-none focus:border-ink-400"
                />
              </label>
            </>
          )}

          {batchMode ? (
            <label className="block">
              <span className="mb-1 block text-[9.5px] text-ink-500">生成数量（1–100 张 · 每张限用1次）</span>
              <input
                value={batchCount}
                onChange={(e) => setBatchCount(e.target.value.replace(/[^0-9]/g, ''))}
                className="w-full rounded-lg border border-ink-900/10 bg-white px-2.5 py-1.5 text-[11px] outline-none focus:border-ink-400"
              />
            </label>
          ) : (
            <label className="block">
              <span className="mb-1 block text-[9.5px] text-ink-500">每人限领 1 次 · 可兑总次数</span>
              <input
                value={maxClaims}
                onChange={(e) => setMaxClaims(e.target.value.replace(/[^0-9]/g, ''))}
                className="w-full rounded-lg border border-ink-900/10 bg-white px-2.5 py-1.5 text-[11px] outline-none focus:border-ink-400"
              />
            </label>
          )}
          <label className="block">
            <span className="mb-1 block text-[9.5px] text-ink-500">兑换截止（留空长期有效）</span>
            <input
              type="date"
              value={expiresAt}
              onChange={(e) => setExpiresAt(e.target.value)}
              className="w-full rounded-lg border border-ink-900/10 bg-white px-2.5 py-1.5 text-[11px] outline-none focus:border-ink-400"
            />
          </label>
          <label className="block sm:col-span-2">
            <span className="mb-1 block text-[9.5px] text-ink-500">备注（订单批次 / 活动说明）</span>
            <input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="发卡商店首批卡密"
              className="w-full rounded-lg border border-ink-900/10 bg-white px-2.5 py-1.5 text-[11px] outline-none focus:border-ink-400"
            />
          </label>
        </div>
        <button type="button" className="btn-primary mt-2.5" disabled={pending || !code.trim()} onClick={create}>
          <Plus size={12} /> {batchMode ? `批量生成 ${batchCount || 1} 张卡密` : '发放兑换码'}
        </button>

        {generatedCodes.length > 0 && (
          <div className="mt-3 rounded-xl border border-jade-300/60 bg-jade-50/50 p-3">
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <span className="text-[10.5px] font-medium text-jade-800">
                最新生成 {generatedCodes.length} 张单次卡密（可直接批量导入发卡商店）
              </span>
              <button type="button" onClick={copyGenerated} className="btn-secondary !px-2.5 !py-1 !text-[10px]">
                <Copy size={11} /> 一键全部复制
              </button>
            </div>
            <textarea
              readOnly
              rows={Math.min(6, generatedCodes.length)}
              value={generatedCodes.join('\n')}
              className="w-full rounded-lg border border-ink-900/10 bg-white p-2 font-mono text-[10.5px] text-ink-800 outline-none"
            />
          </div>
        )}
      </div>

      <div className="mt-3 space-y-2">
        {coupons.length ? (
          coupons.map((c) => {
            const soldOut = c.claimed >= c.max_claims;
            const expired = c.expires_at && c.expires_at.slice(0, 10) < new Date().toISOString().slice(0, 10);
            return (
              <div
                key={c.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-ink-900/[0.06] bg-white/60 px-3 py-2"
              >
                <div className="min-w-0">
                  <p className="flex items-center gap-2 text-[12px] font-medium text-ink-900">
                    <Ticket size={13} className="text-ink-400" />
                    <span className="font-mono tracking-wide">{c.code}</span>
                    {!c.enabled && <span className="rounded-full bg-ink-100 px-1.5 py-0.5 text-[9px] text-ink-500">已停用</span>}
                    {soldOut && <span className="rounded-full bg-ink-100 px-1.5 py-0.5 text-[9px] text-ink-500">已领完</span>}
                    {expired && !soldOut && (
                      <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[9px] text-amber-700">已过期</span>
                    )}
                  </p>
                  <p className="mt-0.5 text-[9.5px] text-ink-400">
                    {describeCoupon(c)} · 已领 {c.claimed}/{c.max_claims}（{c.redeem_count} 人）
                    {c.expires_at ? ` · 截止 ${c.expires_at.slice(0, 10)}` : ' · 长期有效'}
                    {c.note ? ` · ${c.note}` : ''}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    className="rounded-full p-1.5 text-ink-400 transition hover:bg-ink-900/[0.04] hover:text-ink-700"
                    title={c.enabled ? '停用' : '启用'}
                    disabled={pending}
                    onClick={() => toggle(c.id, !c.enabled)}
                  >
                    {c.enabled ? <ToggleRight size={15} /> : <ToggleLeft size={15} />}
                  </button>
                  <ConfirmButton
                    className="rounded-full p-1.5 text-ink-400 hover:bg-seal-50 hover:text-seal-600"
                    title="删除兑换码"
                    desc={`确定删除「${c.code}」？已领取的记录保留，积分不回收。`}
                    confirmText="删除"
                    onConfirm={() => remove(c.id)}
                  >
                    <Trash2 size={13} />
                  </ConfirmButton>
                </div>
              </div>
            );
          })
        ) : (
          <p className="rounded-xl border border-dashed border-ink-900/10 px-3 py-6 text-center text-[10.5px] text-ink-400">
            还没有兑换码。发放后用户可在「算力与计费」页输入兑换。
          </p>
        )}
      </div>
    </div>
  );
}
