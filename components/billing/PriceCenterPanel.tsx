'use client';

import { useState, useTransition } from 'react';
import { Calculator, Image as ImageIcon, Loader2, Sparkles, Type } from 'lucide-react';
import { Badge, Card, SectionHeading } from '@/components/ui/primitives';
import { Select } from '@/components/ui/Select';
import { useToast } from '@/components/ui/Toast';
import { cn, fmt } from '@/lib/utils';
import { quoteImageAction, quoteTextAction } from '@/lib/actions/membership';

export interface PriceCard {
  modelId: number;
  label: string;
  kind: 'text' | 'image';
  vendor: string;
  inputPrice: number;
  outputPrice: number;
  priceText: string;
  minPlan: 'free' | 'vip' | 'svip';
  tiers: { key: string; label: string; price: number }[];
  priced: boolean;
}

const PLAN_TONE: Record<string, 'default' | 'amber' | 'green'> = { free: 'default', vip: 'amber', svip: 'green' };

/**
 * 模型价格中心（方案 6.38）。
 *
 * 每个模型一张独立价格卡，不做「全平台统一价」。
 * 报价计算走服务端的 quote 接口，返回 quoteId——提交任务时锁这个 id，后台调价不影响本单。
 */
export function PriceCenterPanel({ cards, plan }: { cards: PriceCard[]; plan: string }) {
  const textCards = cards.filter((c) => c.kind === 'text');
  const imageCards = cards.filter((c) => c.kind === 'image');

  return (
    <Card>
      <SectionHeading
        title="模型价格中心"
        desc="模型不是统一单价的按钮，而是一张独立价格卡。切换模型、档位或张数都会重新报价，提交后价格版本锁定。"
        action={<Badge tone={PLAN_TONE[plan] || 'default'}>{plan.toUpperCase()} 折扣已计入</Badge>}
      />

      <div className="grid gap-3 lg:grid-cols-2">
        <div>
          <p className="mb-1.5 flex items-center gap-1 text-[10px] font-semibold text-ink-600">
            <Type size={10} /> 文本模型 · 按 token
          </p>
          <div className="space-y-1">
            {textCards.map((c) => (
              <div key={c.modelId} className="rounded-lg border border-ink-900/[0.07] bg-white/60 px-2.5 py-2">
                <div className="flex items-center gap-1.5">
                  <span className="min-w-0 truncate text-[10.5px] font-medium text-ink-800">{c.label}</span>
                  {c.minPlan !== 'free' && (
                    <Badge tone={PLAN_TONE[c.minPlan]} className="!px-1.5 !py-0 !text-[8.5px]">
                      {c.minPlan.toUpperCase()}
                    </Badge>
                  )}
                  {!c.priced && (
                    <Badge tone="red" className="!px-1.5 !py-0 !text-[8.5px]">
                      未定价
                    </Badge>
                  )}
                </div>
                <p className="num mt-0.5 text-[9.5px] text-ink-500">{c.priceText}</p>
              </div>
            ))}
            {!textCards.length && <p className="text-[9.5px] text-ink-400">还没有上架的文本模型。</p>}
          </div>
        </div>

        <div>
          <p className="mb-1.5 flex items-center gap-1 text-[10px] font-semibold text-ink-600">
            <ImageIcon size={10} /> 图片模型 · 按张
          </p>
          <div className="space-y-1">
            {imageCards.map((c) => (
              <div key={c.modelId} className="rounded-lg border border-ink-900/[0.07] bg-white/60 px-2.5 py-2">
                <div className="flex items-center gap-1.5">
                  <span className="min-w-0 truncate text-[10.5px] font-medium text-ink-800">{c.label}</span>
                  {!c.priced && (
                    <Badge tone="red" className="!px-1.5 !py-0 !text-[8.5px]">
                      未配置档位
                    </Badge>
                  )}
                </div>
                <div className="mt-1 flex flex-wrap gap-1">
                  {c.tiers.map((t) => (
                    <span key={t.key} className="rounded-full bg-ink-900/[0.05] px-1.5 py-0.5 text-[8.5px] text-ink-600">
                      {t.label} ¥{t.price}/张
                    </span>
                  ))}
                  {!c.tiers.length && <span className="text-[9px] text-ink-400">未配置清晰度档位</span>}
                </div>
              </div>
            ))}
            {!imageCards.length && <p className="text-[9.5px] text-ink-400">还没有上架的图片模型。</p>}
          </div>
        </div>
      </div>

      <ImageQuoteCalculator cards={imageCards.filter((c) => c.tiers.length)} />
    </Card>
  );
}

/** 生成前确认面板（方案 6.39.4）：档位 × 张数 → 单张价、批量折扣、预计总价 */
function ImageQuoteCalculator({ cards }: { cards: PriceCard[] }) {
  const { toast } = useToast();
  const [pending, start] = useTransition();
  const [modelId, setModelId] = useState(cards[0]?.modelId ?? 0);
  const [tier, setTier] = useState(cards[0]?.tiers[0]?.key ?? '');
  const [count, setCount] = useState(4);
  const [quote, setQuote] = useState<null | {
    modelLabel: string;
    unitPrices: Record<string, number | string>;
    estimate: Record<string, number | string>;
    points: number;
    membershipDiscount: number;
    deductible: { quota: number; points: number };
  }>(null);

  const model = cards.find((c) => c.modelId === modelId);
  const tiers = model?.tiers ?? [];

  const calc = () =>
    start(async () => {
      if (!modelId || !tier) {
        toast('先选择图片模型与清晰度', 'error');
        return;
      }
      const res = await quoteImageAction({ modelId, tier, count });
      if (res.ok) setQuote(res.quote);
      else toast(res.error || '报价失败', 'error');
    });

  if (!cards.length) return null;

  return (
    <div className="mt-3 rounded-xl border border-ink-900/[0.07] bg-ink-900/[0.02] p-3">
      <p className="mb-2 flex items-center gap-1 text-[10px] font-semibold text-ink-700">
        <Calculator size={10} /> 出图前先算钱
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-[140px] flex-1">
          <Select
            value={String(modelId)}
            onChange={(v) => {
              const id = Number(v);
              setModelId(id);
              setTier(cards.find((c) => c.modelId === id)?.tiers[0]?.key ?? '');
              setQuote(null);
            }}
            options={cards.map((c) => ({ value: String(c.modelId), label: c.label, hint: c.minPlan === 'free' ? undefined : c.minPlan.toUpperCase() }))}
            className="!w-full !py-1.5 !text-[10.5px]"
            ariaLabel="选择图片模型"
          />
        </div>
        <div className="w-[110px]">
          <Select
            value={tier}
            onChange={(v) => {
              setTier(v);
              setQuote(null);
            }}
            options={tiers.map((t) => ({ value: t.key, label: t.label, hint: `¥${t.price}/张` }))}
            className="!w-full !py-1.5 !text-[10.5px]"
            ariaLabel="选择清晰度"
          />
        </div>
        <div className="w-24">
          <Select
            value={String(count)}
            onChange={(v) => {
              setCount(Number(v));
              setQuote(null);
            }}
            options={[1, 4, 8, 16].map((n) => ({ value: String(n), label: `${n} 张` }))}
            className="!w-full !py-1.5 !text-[10.5px]"
            ariaLabel="选择张数"
          />
        </div>
        <button onClick={calc} disabled={pending} className="btn-secondary !px-3 !py-1.5 !text-[10.5px]">
          {pending ? <Loader2 size={10} className="animate-spin" /> : <Sparkles size={10} />} 报价
        </button>
      </div>

      {quote && (
        <div className="mt-2 grid gap-1.5 rounded-lg bg-white/70 px-3 py-2 sm:grid-cols-2">
          <div className="space-y-0.5 text-[9.5px] text-ink-500">
            <p>
              单张 <span className="num text-ink-800">¥{quote.unitPrices['单张']}</span> · 档位 {quote.unitPrices['档位']}
            </p>
            <p>数量 {quote.estimate['张数']} 张 · {quote.estimate['批量折扣']}</p>
            <p>会员折扣 {Math.round(quote.membershipDiscount * 10)} 折</p>
          </div>
          <div className="space-y-0.5 text-[9.5px] text-ink-500 sm:text-right">
            <p className="text-[11px] font-medium text-ink-900">
              预计 <span className="num">{fmt(quote.points)}</span> 积分
            </p>
            <p>
              可抵扣：会员额度 <span className="num">{Math.round(quote.deductible.quota)}</span> · 充值{' '}
              <span className="num">{Math.round(quote.deductible.points)}</span>
            </p>
            <p className={cn(quote.points > quote.deductible.quota + quote.deductible.points && 'text-seal-600')}>
              失败或不足张数时按成功张数结算，其余自动返还
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

/** 文本任务费用估算：输入已知、输出给区间，避免「事后才知道」 */
export function TextQuoteWidget({ cards }: { cards: PriceCard[] }) {
  const { toast } = useToast();
  const [pending, start] = useTransition();
  const [modelId, setModelId] = useState(cards[0]?.modelId ?? 0);
  const [inputTokens, setInputTokens] = useState(4000);
  const [outputTokens, setOutputTokens] = useState(4000);
  const [quote, setQuote] = useState<null | { points: number; minPoints: number; maxPoints: number; modelLabel: string }>(null);

  const priced = cards.filter((c) => c.priced);

  const calc = () =>
    start(async () => {
      if (!modelId) {
        toast('先选择模型', 'error');
        return;
      }
      const res = await quoteTextAction({ modelId, inputTokens, outputTokens });
      if (res.ok) setQuote(res.quote);
      else toast(res.error || '报价失败', 'error');
    });

  if (!priced.length) return null;

  return (
    <div className="rounded-xl border border-ink-900/[0.07] bg-ink-900/[0.02] p-3">
      <p className="mb-2 flex items-center gap-1 text-[10px] font-semibold text-ink-700">
        <Calculator size={10} /> 本章预计花费
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-[150px] flex-1">
          <Select
            value={String(modelId)}
            onChange={(v) => {
              setModelId(Number(v));
              setQuote(null);
            }}
            options={priced.map((c) => ({ value: String(c.modelId), label: c.label, hint: `入 ¥${c.inputPrice} · 出 ¥${c.outputPrice}` }))}
            className="!w-full !py-1.5 !text-[10.5px]"
            ariaLabel="选择文本模型"
          />
        </div>
        <label className="text-[9px] text-ink-400">
          输入
          <input
            type="number"
            min={100}
            value={inputTokens}
            onChange={(e) => {
              setInputTokens(Number(e.target.value));
              setQuote(null);
            }}
            className="num ml-1 w-16 rounded-md border border-ink-900/10 bg-white px-1.5 py-1 text-[10px] text-ink-800"
          />
        </label>
        <label className="text-[9px] text-ink-400">
          输出
          <input
            type="number"
            min={100}
            value={outputTokens}
            onChange={(e) => {
              setOutputTokens(Number(e.target.value));
              setQuote(null);
            }}
            className="num ml-1 w-16 rounded-md border border-ink-900/10 bg-white px-1.5 py-1 text-[10px] text-ink-800"
          />
        </label>
        <button onClick={calc} disabled={pending} className="btn-secondary !px-3 !py-1.5 !text-[10.5px]">
          {pending ? <Loader2 size={10} className="animate-spin" /> : <Calculator size={10} />} 报价
        </button>
      </div>
      {quote && (
        <p className="mt-2 text-[10px] text-ink-600">
          {quote.modelLabel}：预计 <span className="num font-medium text-ink-900">{fmt(quote.minPoints)} – {fmt(quote.maxPoints)}</span> 积分
          （中位 {fmt(quote.points)}）。实际按真实 token 结算，失败或中断自动退款。
        </p>
      )}
    </div>
  );
}
