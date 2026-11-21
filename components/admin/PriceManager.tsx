'use client';

import { Fragment, useEffect, useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  BookmarkCheck,
  ChevronDown,
  ChevronUp,
  Loader2,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Star,
  ToggleLeft,
  ToggleRight,
} from 'lucide-react';
import { adminAdjustModelPrices, adminPublishPriceVersion, adminUpdateModel } from '@/lib/actions/admin';
import { parseImageTierConfig } from '@/lib/image-tiers';
import { useToast } from '@/components/ui/Toast';
import { ConfirmDialog } from '@/components/ui/Modal';
import { cn } from '@/lib/utils';

interface PriceDraft {
  price_in: number;
  price_out: number;
  price_unit: string;
  group_name: string;
  image_tokens: number;
  min_plan: string;
  cost_in: number;
  cost_out: number;
  context_tier_threshold: number;
  price_in_long: number;
  price_out_long: number;
  price_cache_write: number;
  price_cache_read: number;
  peak_multiplier: number;
}

const PRESET_PERCENTS = [-50, -30, -20, -10, 0, 20, 50, 100, 150, 200] as const;

function buildDraft(m: any): PriceDraft {
  return {
    price_in: Number(m.price_in ?? 0),
    price_out: Number(m.price_out ?? 0),
    price_unit: m.price_unit || 'per_1m_tokens',
    group_name: m.group_name || '',
    image_tokens: Number(m.image_tokens ?? 0),
    min_plan: m.min_plan || 'free',
    cost_in: Number(m.cost_in ?? 0),
    cost_out: Number(m.cost_out ?? 0),
    context_tier_threshold: Number(m.context_tier_threshold ?? 0),
    price_in_long: Number(m.price_in_long ?? 0),
    price_out_long: Number(m.price_out_long ?? 0),
    price_cache_write: Number(m.price_cache_write ?? 0),
    price_cache_read: Number(m.price_cache_read ?? 0),
    peak_multiplier: Number(m.peak_multiplier ?? 1),
  };
}

/**
 * 模型价目表（含双向快速涨降价滑轨）：
 * - 改价直接写 models 表，下一次请求立即生效，不写死任何内置模型或价目；
 * - 支持全量、按类型、按渠道或勾选指定模型子集双向调整（-80% ~ +300%）；
 * - 低于 1.00× 或低于成本基线触发红色预警与二次确认。
 */
export function PriceManager({ models }: { models: any[] }) {
  const [drafts, setDrafts] = useState<Record<number, PriceDraft>>(
    () => Object.fromEntries(models.map((m) => [m.id, buildDraft(m)]))
  );

  // 数据库刷新后同步最新单价到草稿，避免界面仍停在旧值
  useEffect(() => {
    setDrafts(Object.fromEntries(models.map((m) => [m.id, buildDraft(m)])));
  }, [models]);
  const [pendingId, setPendingId] = useState<number | null>(null);
  const [pending, start] = useTransition();
  const [disableTarget, setDisableTarget] = useState<any | null>(null);
  const [belowCostConfirmOpen, setBelowCostConfirmOpen] = useState(false);

  const [tuneOpen, setTuneOpen] = useState(true);
  const [tunePercent, setTunePercent] = useState(0);
  const [tuneScope, setTuneScope] = useState<'all' | 'text' | 'image' | 'selected'>('all');
  const [tuneProvider, setTuneProvider] = useState('');
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [expandedIds, setExpandedIds] = useState<number[]>([]);

  const providers = useMemo(
    () => Array.from(new Set(models.map((m) => String(m.provider || '')).filter(Boolean))).sort(),
    [models]
  );

  const [tuneBase, setTuneBase] = useState<Record<
    number,
    { price_in: number; price_out: number; price_in_long: number; price_out_long: number; price_cache_write: number; price_cache_read: number; lowest: number }
  > | null>(null);

  const { toast } = useToast();
  const router = useRouter();

  const update = (id: number, patch: Partial<PriceDraft>) =>
    setDrafts((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }));

  const round4 = (v: number) => Math.round(v * 10000) / 10000;
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const ensureSnapshot = () => {
    if (tuneBase) return tuneBase;
    const snap: Record<
      number,
      { price_in: number; price_out: number; price_in_long: number; price_out_long: number; price_cache_write: number; price_cache_read: number; lowest: number }
    > = {};
    models.forEach((m) => {
      const d = drafts[m.id];
      const tiers = parseImageTierConfig(m.image_tiers).tiers.filter((t) => t.price > 0);
      snap[m.id] = {
        price_in: d.price_in,
        price_out: d.price_out,
        price_in_long: d.price_in_long,
        price_out_long: d.price_out_long,
        price_cache_write: d.price_cache_write,
        price_cache_read: d.price_cache_read,
        lowest: tiers.length ? Math.min(...tiers.map((t) => t.price)) : d.price_in,
      };
    });
    setTuneBase(snap);
    return snap;
  };

  const matchesScope = (
    m: any,
    scope: 'all' | 'text' | 'image' | 'selected',
    provider: string,
    sel: Set<number>
  ) => {
    if (provider && m.provider !== provider) return false;
    if (scope === 'selected') return sel.has(m.id);
    if (scope === 'text' || scope === 'image') return m.kind === scope;
    return true;
  };

  const applyPreview = (
    percent: number,
    scope = tuneScope,
    provider = tuneProvider,
    selSet = selectedSet
  ) => {
    const snap = ensureSnapshot();
    const factor = 1 + percent / 100;
    setTunePercent(percent);
    setTuneScope(scope);
    setTuneProvider(provider);
    setDrafts((prev) => {
      const next = { ...prev };
      models.forEach((m) => {
        const b = snap[m.id];
        if (!b) return;
        const inScope = matchesScope(m, scope, provider, selSet);
        const eff = inScope ? factor : 1;
        if (m.kind === 'text' && b.price_in > 0 && b.price_out > 0) {
          next[m.id] = {
            ...next[m.id],
            price_in: round4(b.price_in * eff),
            price_out: round4(b.price_out * eff),
            price_in_long: b.price_in_long > 0 ? round4(b.price_in_long * eff) : next[m.id].price_in_long,
            price_out_long: b.price_out_long > 0 ? round4(b.price_out_long * eff) : next[m.id].price_out_long,
            price_cache_write: b.price_cache_write > 0 ? round4(b.price_cache_write * eff) : next[m.id].price_cache_write,
            price_cache_read: b.price_cache_read > 0 ? round4(b.price_cache_read * eff) : next[m.id].price_cache_read,
          };
        } else if (m.kind === 'image' && b.lowest > 0) {
          next[m.id] = { ...next[m.id], price_in: round4(b.lowest * eff) };
        }
      });
      return next;
    });
  };

  const toggleTunePanel = () => {
    if (!tuneOpen) {
      ensureSnapshot();
      setTuneOpen(true);
      return;
    }
    if (tuneBase) {
      setDrafts((prev) => {
        const next = { ...prev };
        models.forEach((m) => {
          const b = tuneBase[m.id];
          if (!b) return;
          next[m.id] = {
            ...prev[m.id],
            price_in: b.price_in,
            price_out: b.price_out,
            price_in_long: b.price_in_long,
            price_out_long: b.price_out_long,
            price_cache_write: b.price_cache_write,
            price_cache_read: b.price_cache_read,
          };
        });
        return next;
      });
    }
    setTuneOpen(false);
    setTuneBase(null);
    setTunePercent(0);
  };

  const resetPreviewOnly = () => {
    applyPreview(0, tuneScope, tuneProvider, selectedSet);
  };

  // 检查是否存在低于成本或低于当前价的降价风险
  const belowCostHits = useMemo(() => {
    const factor = 1 + tunePercent / 100;
    return models.filter((m) => {
      if (!matchesScope(m, tuneScope, tuneProvider, selectedSet)) return false;
      const d = drafts[m.id];
      if (!d) return false;
      if (m.kind === 'text' && !(d.price_in > 0 && d.price_out > 0)) return false;
      if (m.kind === 'image' && !(d.price_in > 0)) return false;
      if (factor < 1) return true;
      if (d.cost_in > 0 && d.price_in < d.cost_in) return true;
      if (m.kind === 'text' && d.cost_out > 0 && d.price_out < d.cost_out) return true;
      return false;
    });
  }, [models, drafts, tunePercent, tuneScope, tuneProvider, selectedSet]);

  const executeApplyTune = () => {
    start(async () => {
      const res = await adminAdjustModelPrices({
        percent: tunePercent,
        scope: tuneScope,
        modelIds: selectedIds,
        provider: tuneProvider,
      });
      if (!res.ok) return toast(res.error || '调价失败', 'error');
      toast(
        `已按 ${tunePercent > 0 ? '+' : ''}${tunePercent}% 调整 ${res.updated} 个模型（含长上下文/缓存/图像档位）`,
        'success'
      );
      setTuneBase(null);
      setTunePercent(0);
      router.refresh();
    });
  };

  const handleApplyClick = () => {
    if (tunePercent === 0) return;
    if (belowCostHits.length > 0 || tunePercent < 0) {
      setBelowCostConfirmOpen(true);
      return;
    }
    executeApplyTune();
  };

  const resetToCostBaseline = () => {
    start(async () => {
      const res = await adminAdjustModelPrices({
        mode: 'reset_cost',
        percent: 0,
        scope: tuneScope,
        modelIds: selectedIds,
        provider: tuneProvider,
      });
      if (!res.ok) return toast(res.error || '未能还原成本基线', 'error');
      toast(`已将 ${res.updated} 个模型还原为成本参考基线`, 'success');
      setTuneBase(null);
      setTunePercent(0);
      router.refresh();
    });
  };

  const save = (model: any) => {
    const d = drafts[model.id];
    start(async () => {
      setPendingId(model.id);
      const res = await adminUpdateModel(model.id, {
        price_in: Number(d.price_in),
        price_out: d.price_unit === 'per_image' ? 0 : Number(d.price_out),
        price_unit: d.price_unit,
        group_name: d.group_name,
        image_tokens: Number(d.image_tokens),
        min_plan: d.min_plan,
        cost_in: Number(d.cost_in),
        cost_out: Number(d.cost_out),
        context_tier_threshold: Number(d.context_tier_threshold),
        price_in_long: Number(d.price_in_long),
        price_out_long: Number(d.price_out_long),
        price_cache_write: Number(d.price_cache_write),
        price_cache_read: Number(d.price_cache_read),
        peak_multiplier: Number(d.peak_multiplier) || 1,
        enabled: model.enabled ? 1 : 0,
      });
      setPendingId(null);
      if (res.ok) {
        toast(`${model.label} 价格与高级参数已更新，新请求立即生效`, 'success');
        setTuneBase(null);
        router.refresh();
      } else toast(res.error || '保存失败', 'error');
    });
  };

  const toggle = (model: any) => {
    if (model.enabled) {
      setDisableTarget(model);
      return;
    }
    start(async () => {
      const res = await adminUpdateModel(model.id, { enabled: 1 });
      if (res.ok) {
        toast('已启用', 'success');
        router.refresh();
      } else toast(res.error || '操作失败', 'error');
    });
  };

  const toggleSelect = (id: number) => {
    const next = selectedSet.has(id) ? selectedIds.filter((x) => x !== id) : [...selectedIds, id];
    setSelectedIds(next);
    const nextSet = new Set(next);
    if (tuneScope === 'selected' && tunePercent !== 0) {
      applyPreview(tunePercent, 'selected', tuneProvider, nextSet);
    }
  };

  const publishVersion = () => {
    start(async () => {
      const res = await adminPublishPriceVersion(undefined, '后台模型价目表发布快照');
      if (!res.ok) return toast(('error' in res && res.error) || '发布失败', 'error');
      toast(`已发布价格快照 v${res.id}（含 ${res.modelCount} 个模型）`, 'success');
      router.refresh();
    });
  };

  const selectAllVisible = (checked: boolean) => {
    const visible = models.filter((m) => !tuneProvider || m.provider === tuneProvider).map((m) => m.id);
    const next = checked ? visible : [];
    setSelectedIds(next);
    if (tuneScope === 'selected' && tunePercent !== 0) {
      applyPreview(tunePercent, 'selected', tuneProvider, new Set(next));
    }
  };

  const toggleExpand = (id: number) =>
    setExpandedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  if (!models.length) {
    return <p className="px-1 py-4 text-[10.5px] text-ink-400">还没有模型，请先在「模型与网关」里通过 API 同步或接入。</p>;
  }

  const unpriced = models.filter((m) => Number(m.price_in ?? 0) <= 0 || (m.kind === 'text' && Number(m.price_out ?? 0) <= 0));
  const textCount = models.filter((m) => m.kind === 'text').length;
  const imageCount = models.filter((m) => m.kind === 'image').length;
  const factor = 1 + tunePercent / 100;
  const isBelowCost = factor < 1;

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-[10px] text-ink-400">
          共 {models.length} 个模型（全部由 API 同步/配置，无内置强制模型）· 文本 {textCount} · 图像 {imageCount}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={publishVersion}
            disabled={pending}
            className="btn-secondary !py-2 !text-[11px]"
            title="冻结并记录当前全站价目表版本，用于报价对账与历史追溯"
          >
            <BookmarkCheck size={12} /> 发布价格快照
          </button>
          <button
            type="button"
            onClick={toggleTunePanel}
            className={cn('btn-secondary !py-2 !text-[11px]', tuneOpen && '!border-jade-300 !text-jade-700')}
            aria-expanded={tuneOpen}
          >
            <SlidersHorizontal size={12} /> {tuneOpen ? '收起调价滑轨' : '双向快速调价滑轨'}
          </button>
        </div>
      </div>

      {tuneOpen ? (
        <div
          className={cn(
            'mb-4 rounded-2xl border p-4 transition-colors',
            isBelowCost
              ? 'border-seal-300/70 bg-seal-50/40'
              : 'border-ink-900/[0.08] bg-white/75'
          )}
          onKeyDown={(e) => {
            if (e.key === 'Escape') resetPreviewOnly();
          }}
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="flex items-center gap-2 text-[12px] font-semibold text-ink-900">
                双向快速调价控制条（支持涨价与降价）
                {isBelowCost && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-seal-500/15 px-2 py-0.5 text-[10px] font-medium text-seal-700">
                    <AlertTriangle size={11} /> 低于当前价 / 亏损风险
                  </span>
                )}
              </p>
              <p className="mt-0.5 text-[9.5px] leading-relaxed text-ink-500">
                拖动滑轨实时预览新价、原价划线与毛利率；支持全量、按分类/渠道或勾选部分模型批量调价，点击「应用写入」生效。
              </p>
            </div>
            <div className="text-right">
              <p className={cn('num text-[18px] font-semibold', isBelowCost ? 'text-seal-600' : 'text-jade-700')}>
                {tunePercent > 0 ? '+' : ''}
                {tunePercent}%
                <span className="ml-1.5 text-[11px] font-normal text-ink-500">×{factor.toFixed(2)}</span>
              </p>
            </div>
          </div>

          <input
            type="range"
            min="-80"
            max="300"
            step="1"
            value={tunePercent}
            onChange={(e) => applyPreview(Number(e.target.value))}
            className="tune-range mt-3"
            aria-label="双向调价百分比"
          />
          <div className="num flex justify-between text-[9px] text-ink-400">
            <span>−80% (0.20×)</span>
            <span>−50%</span>
            <span className="font-medium text-ink-700">0% (1.00×)</span>
            <span>+100% (2.00×)</span>
            <span>+200% (3.00×)</span>
            <span>+300% (4.00×)</span>
          </div>

          {/* 快捷预设档 */}
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            {PRESET_PERCENTS.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => applyPreview(p)}
                className={cn(
                  'rounded-lg border px-2 py-1 text-[10px] font-medium transition',
                  tunePercent === p
                    ? p < 0
                      ? 'border-seal-400 bg-seal-500 text-white'
                      : 'border-jade-600 bg-jade-600 text-white'
                    : p < 0
                      ? 'border-seal-200 bg-white/80 text-seal-600 hover:border-seal-400'
                      : 'border-ink-900/10 bg-white/80 text-ink-600 hover:border-jade-400 hover:text-jade-700'
                )}
              >
                {p > 0 ? `+${p}%` : p === 0 ? '0% 原价' : `${p}%`}
              </button>
            ))}
          </div>

          {/* 范围筛选 + 渠道筛选 + 执行按钮 */}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-ink-900/[0.06] pt-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-0.5 rounded-lg bg-ink-900/[0.04] p-0.5">
                {(
                  [
                    ['all', '全部'],
                    ['text', '仅文本'],
                    ['image', '仅图像'],
                    ['selected', `仅勾选 (${selectedIds.length})`],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => applyPreview(tunePercent, value)}
                    aria-pressed={tuneScope === value}
                    className={cn(
                      'rounded-md px-2.5 py-1 text-[10px] transition',
                      tuneScope === value ? 'bg-white font-medium text-ink-900 shadow-sm' : 'text-ink-500 hover:text-ink-800'
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {providers.length > 0 && (
                <select
                  value={tuneProvider}
                  onChange={(e) => applyPreview(tunePercent, tuneScope, e.target.value)}
                  className="rounded-lg border border-ink-900/10 bg-white px-2.5 py-1 text-[10px] text-ink-700 outline-none"
                  aria-label="按供应商渠道筛选"
                >
                  <option value="">全部供应商</option>
                  {providers.map((p) => (
                    <option key={p} value={p}>
                      仅 {p}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={resetToCostBaseline}
                disabled={pending}
                className="btn-secondary !py-1.5 !text-[10px]"
                title="将范围内容已配置成本价(cost_in/cost_out)的模型恢复为成本基线价"
              >
                <RotateCcw size={11} /> 还原成本基线
              </button>
              <button
                type="button"
                className="btn-secondary !py-1.5 !text-[10px]"
                onClick={resetPreviewOnly}
                disabled={tunePercent === 0}
              >
                重置预览
              </button>
              <button
                type="button"
                className={cn(
                  'btn-primary !py-1.5 !text-[10.5px]',
                  isBelowCost && '!bg-seal-600 hover:!bg-seal-700'
                )}
                onClick={handleApplyClick}
                disabled={pending || tunePercent === 0}
              >
                {pending ? <Loader2 size={11} className="animate-spin" /> : null}
                {isBelowCost ? '确认降价应用' : '应用写入数据库'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {unpriced.length ? (
        <div className="mb-3 rounded-xl border border-amber-300/50 bg-amber-50/70 px-3 py-2.5">
          <p className="text-[10.5px] font-medium text-amber-900">未定价模型 {unpriced.length} 个（默认未上架、不可被调用）</p>
          <p className="mt-1 text-[9.5px] leading-relaxed text-amber-800">
            {unpriced.map((m) => m.label).join('、')}。请按供应商实际报价填写后启用。
          </p>
        </div>
      ) : null}

      <div className="overflow-x-auto rounded-xl border border-ink-900/[0.07]">
        <table className="w-full min-w-[760px] text-left text-[10.5px]">
          <thead className="bg-ink-900/[0.03] text-[9px] uppercase tracking-wide text-ink-400">
            <tr>
              <th className="w-8 px-2.5 py-2 text-center">
                <input
                  type="checkbox"
                  checked={models.length > 0 && selectedIds.length === models.length}
                  onChange={(e) => selectAllVisible(e.target.checked)}
                  aria-label="全选模型"
                />
              </th>
              <th className="px-2.5 py-2 font-medium">模型 / 权限</th>
              <th className="px-2 py-2 font-medium">分类 / 渠道</th>
              <th className="px-2 py-2 text-right font-medium">输入售价（对比原/成本）</th>
              <th className="px-2 py-2 text-right font-medium">输出售价</th>
              <th className="px-2 py-2 text-right font-medium">毛利率</th>
              <th className="px-2 py-2 text-center font-medium">状态</th>
              <th className="px-3 py-2 text-right font-medium">操作</th>
            </tr>
          </thead>
          <tbody>
            {models.map((m) => {
              const d = drafts[m.id] ?? buildDraft(m);
              const isSelected = selectedSet.has(m.id);
              const isExpanded = expandedIds.includes(m.id);
              const snap = tuneBase?.[m.id];
              const origIn = snap?.price_in ?? Number(m.price_in ?? 0);
              const origOut = snap?.price_out ?? Number(m.price_out ?? 0);
              const costRef = d.cost_out > 0 ? d.cost_out : d.cost_in > 0 ? d.cost_in : 0;
              const sellRef = m.kind === 'text' && d.cost_out > 0 ? d.price_out : d.price_in;
              const marginPct =
                costRef > 0 && sellRef > 0 ? Math.round(((sellRef - costRef) / sellRef) * 100) : null;
              const belowCostRow =
                (d.cost_in > 0 && d.price_in < d.cost_in) ||
                (m.kind === 'text' && d.cost_out > 0 && d.price_out < d.cost_out);

              return (
                <Fragment key={m.id}>
                  <tr
                    className={cn(
                      'border-t border-ink-900/[0.05] transition-colors',
                      isSelected && 'bg-jade-50/40',
                      belowCostRow && 'bg-seal-50/40'
                    )}
                  >
                    <td className="px-2.5 py-2 text-center">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleSelect(m.id)}
                        aria-label={`勾选 ${m.label}`}
                      />
                    </td>
                    <td className="px-2.5 py-2">
                      <p className="flex items-center gap-1 font-medium text-ink-800">
                        {m.label}
                        {m.is_default ? <Star size={9} className="text-amber-500" /> : null}
                        {d.price_in <= 0 || (m.kind === 'text' && d.price_out <= 0) ? (
                          <span className="rounded bg-seal-500/10 px-1 py-0.5 text-[8px] text-seal-600">未定价</span>
                        ) : null}
                      </p>
                      <div className="mt-1 flex items-center gap-1.5">
                        <span className="font-mono text-[8.5px] text-ink-300">{m.model_id}</span>
                        <select
                          value={d.min_plan}
                          onChange={(e) => update(m.id, { min_plan: e.target.value })}
                          className="rounded border border-ink-900/10 bg-white px-1 py-0.5 text-[8.5px] text-ink-600"
                          aria-label={`${m.label} 最低可用等级`}
                        >
                          <option value="free">全部(含免费)</option>
                          <option value="vip">VIP+</option>
                          <option value="svip">SVIP/订阅</option>
                        </select>
                      </div>
                    </td>
                    <td className="px-2 py-2">
                      <p className="text-[9.5px] text-ink-500">
                        {m.kind === 'image' ? '图片' : '文本'} · {m.provider}
                      </p>
                      <input
                        className="field !mt-1 !py-0.5 !text-[9px]"
                        value={d.group_name}
                        onChange={(e) => update(m.id, { group_name: e.target.value })}
                        placeholder="分组备注"
                      />
                    </td>
                    <td className="px-2 py-2 text-right">
                      <input
                        type="number"
                        step="0.0001"
                        className="field !w-20 !py-1 !text-right !text-[10.5px]"
                        value={d.price_in}
                        onChange={(e) => update(m.id, { price_in: Number(e.target.value) })}
                      />
                      <div className="mt-0.5 flex items-center justify-end gap-1.5 text-[8.5px] text-ink-400">
                        {tunePercent !== 0 && origIn > 0 && d.price_in !== origIn && (
                          <span className="line-through text-ink-300">¥{origIn}</span>
                        )}
                        {d.cost_in > 0 && <span className="text-ink-400">本¥{d.cost_in}</span>}
                        <span>{d.price_unit === 'per_image' ? '元/张' : '元/1M'}</span>
                      </div>
                    </td>
                    <td className="px-2 py-2 text-right">
                      {d.price_unit === 'per_image' ? (
                        <span className="text-ink-300">—</span>
                      ) : (
                        <>
                          <input
                            type="number"
                            step="0.0001"
                            className="field !w-20 !py-1 !text-right !text-[10.5px]"
                            value={d.price_out}
                            onChange={(e) => update(m.id, { price_out: Number(e.target.value) })}
                          />
                          <div className="mt-0.5 flex items-center justify-end gap-1.5 text-[8.5px] text-ink-400">
                            {tunePercent !== 0 && origOut > 0 && d.price_out !== origOut && (
                              <span className="line-through text-ink-300">¥{origOut}</span>
                            )}
                            {d.cost_out > 0 && <span className="text-ink-400">本¥{d.cost_out}</span>}
                          </div>
                        </>
                      )}
                    </td>
                    <td className="num px-2 py-2 text-right">
                      {marginPct !== null ? (
                        <span
                          className={cn(
                            'rounded-full px-1.5 py-0.5 text-[9.5px] font-medium',
                            marginPct < 0
                              ? 'bg-seal-500/15 text-seal-700'
                              : marginPct < 20
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-jade-50 text-jade-700'
                          )}
                        >
                          {marginPct}%
                        </span>
                      ) : (
                        <span className="text-[9px] text-ink-300">未设成本</span>
                      )}
                    </td>
                    <td className="px-2 py-2 text-center">
                      <button
                        type="button"
                        onClick={() => toggle(m)}
                        className="rounded-md p-0.5 transition hover:bg-ink-900/5"
                        aria-label={m.enabled ? `停用 ${m.label}` : `启用 ${m.label}`}
                        aria-pressed={m.enabled ? true : false}
                      >
                        {m.enabled ? (
                          <ToggleRight size={17} className="text-jade-600" />
                        ) : (
                          <ToggleLeft size={17} className="text-ink-300" />
                        )}
                      </button>
                    </td>
                    <td className="px-3 py-2 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => toggleExpand(m.id)}
                          className="rounded-md p-1 text-ink-400 hover:bg-ink-900/5 hover:text-ink-700"
                          title="展开成本/长上下文/缓存/高峰倍率"
                        >
                          {isExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                        </button>
                        <button
                          onClick={() => save(m)}
                          disabled={pending && pendingId === m.id}
                          aria-busy={pending && pendingId === m.id}
                          className="btn-secondary !px-2.5 !py-1 !text-[9.5px]"
                        >
                          {pending && pendingId === m.id ? (
                            <Loader2 size={10} className="animate-spin" />
                          ) : (
                            <Save size={10} />
                          )}{' '}
                          保存
                        </button>
                      </div>
                    </td>
                  </tr>
                  {isExpanded && (
                    <tr key={`${m.id}-adv`} className="border-t border-ink-900/[0.04] bg-ink-900/[0.015]">
                      <td colSpan={8} className="px-4 py-3">
                        <div className="grid gap-2.5 sm:grid-cols-4 lg:grid-cols-8">
                          <label className="block">
                            <span className="mb-0.5 block text-[8.5px] text-ink-500">成本输入价(元)</span>
                            <input
                              type="number"
                              step="0.0001"
                              className="field !py-1 !text-[10px]"
                              value={d.cost_in}
                              onChange={(e) => update(m.id, { cost_in: Number(e.target.value) })}
                            />
                          </label>
                          <label className="block">
                            <span className="mb-0.5 block text-[8.5px] text-ink-500">成本输出价(元)</span>
                            <input
                              type="number"
                              step="0.0001"
                              className="field !py-1 !text-[10px]"
                              value={d.cost_out}
                              onChange={(e) => update(m.id, { cost_out: Number(e.target.value) })}
                            />
                          </label>
                          <label className="block">
                            <span className="mb-0.5 block text-[8.5px] text-ink-500">长上下文阈值(tokens)</span>
                            <input
                              type="number"
                              step="1000"
                              className="field !py-1 !text-[10px]"
                              value={d.context_tier_threshold}
                              onChange={(e) => update(m.id, { context_tier_threshold: Number(e.target.value) })}
                            />
                          </label>
                          <label className="block">
                            <span className="mb-0.5 block text-[8.5px] text-ink-500">长文本输入价</span>
                            <input
                              type="number"
                              step="0.0001"
                              className="field !py-1 !text-[10px]"
                              value={d.price_in_long}
                              onChange={(e) => update(m.id, { price_in_long: Number(e.target.value) })}
                            />
                          </label>
                          <label className="block">
                            <span className="mb-0.5 block text-[8.5px] text-ink-500">长文本输出价</span>
                            <input
                              type="number"
                              step="0.0001"
                              className="field !py-1 !text-[10px]"
                              value={d.price_out_long}
                              onChange={(e) => update(m.id, { price_out_long: Number(e.target.value) })}
                            />
                          </label>
                          <label className="block">
                            <span className="mb-0.5 block text-[8.5px] text-ink-500">缓存写入价</span>
                            <input
                              type="number"
                              step="0.0001"
                              className="field !py-1 !text-[10px]"
                              value={d.price_cache_write}
                              onChange={(e) => update(m.id, { price_cache_write: Number(e.target.value) })}
                            />
                          </label>
                          <label className="block">
                            <span className="mb-0.5 block text-[8.5px] text-ink-500">缓存读取价</span>
                            <input
                              type="number"
                              step="0.0001"
                              className="field !py-1 !text-[10px]"
                              value={d.price_cache_read}
                              onChange={(e) => update(m.id, { price_cache_read: Number(e.target.value) })}
                            />
                          </label>
                          <label className="block">
                            <span className="mb-0.5 block text-[8.5px] text-ink-500">高峰时段倍率(1=无)</span>
                            <input
                              type="number"
                              step="0.1"
                              className="field !py-1 !text-[10px]"
                              value={d.peak_multiplier}
                              onChange={(e) => update(m.id, { peak_multiplier: Number(e.target.value) })}
                            />
                          </label>
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>

      <ConfirmDialog
        open={!!disableTarget}
        onClose={() => setDisableTarget(null)}
        onConfirm={() => {
          const target = disableTarget;
          if (!target) return;
          start(async () => {
            const res = await adminUpdateModel(target.id, { enabled: 0 });
            if (res.ok) {
              toast(`${target.label} 已停用，新请求将不再使用该模型`, 'success');
              router.refresh();
            } else toast(res.error || '停用失败', 'error');
          });
        }}
        title={`停用「${disableTarget?.label ?? ''}」？`}
        desc="停用后该模型立即从用户可选列表移除，正在进行的请求会按失败退款处理。可随时重新启用。"
        confirmText="确认停用"
      />

      <ConfirmDialog
        open={belowCostConfirmOpen}
        onClose={() => setBelowCostConfirmOpen(false)}
        onConfirm={() => {
          setBelowCostConfirmOpen(false);
          executeApplyTune();
        }}
        title="确认执行降价 / 低于成本调价？"
        desc={`当前调价幅度为 ${tunePercent}%（涉及 ${belowCostHits.length} 个低于原价或低于成本基线的模型），可能带来亏损风险。请确认是否写入数据库？`}
        confirmText="确认写入新价格"
      />
    </>
  );
}
