'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, Save, Star, ToggleLeft, ToggleRight } from 'lucide-react';
import { adminUpdateModel } from '@/lib/actions/admin';
import { useToast } from '@/components/ui/Toast';
import { ConfirmDialog } from '@/components/ui/Modal';

interface PriceDraft {
  price_in: number;
  price_out: number;
  price_unit: string;
  group_name: string;
  image_tokens: number;
}

/**
 * 模型价目表：改价直接写 models 表，下一次请求立即按新单价结算，不走缓存。
 * 文本：元 / 1M tokens（输入、输出分开）；图片：元 / 张，或渠道按 token 报价时用每张估算 tokens。
 */
export function PriceManager({ models }: { models: any[] }) {
  const [drafts, setDrafts] = useState<Record<number, PriceDraft>>(
    Object.fromEntries(
      models.map((m) => [
        m.id,
        {
          price_in: Number(m.price_in ?? 0),
          price_out: Number(m.price_out ?? 0),
          price_unit: m.price_unit || 'per_1m_tokens',
          group_name: m.group_name || '',
          image_tokens: Number(m.image_tokens ?? 0),
        },
      ])
    )
  );
  const [pendingId, setPendingId] = useState<number | null>(null);
  const [pending, start] = useTransition();
  // 停用会让所有用户立刻用不到这个模型，属于危险操作：先确认再执行
  const [disableTarget, setDisableTarget] = useState<any | null>(null);
  const { toast } = useToast();
  const router = useRouter();

  const update = (id: number, patch: Partial<PriceDraft>) =>
    setDrafts((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }));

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
        enabled: model.enabled ? 1 : 0,
      });
      setPendingId(null);
      if (res.ok) {
        toast(`${model.label} 价格已更新，新请求立即生效`, 'success');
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

  if (!models.length) {
    return <p className="px-1 py-4 text-[10.5px] text-ink-400">还没有模型，请先在「模型与网关」里接入。</p>;
  }

  const unpriced = models.filter((m) => Number(m.price_in ?? 0) <= 0 || (m.kind === 'text' && Number(m.price_out ?? 0) <= 0));
  return (
    <>
    {unpriced.length ? (
      <div className="mb-3 rounded-xl border border-amber-300/50 bg-amber-50/70 px-3 py-2.5">
        <p className="text-[10.5px] font-medium text-amber-900">未定价模型 {unpriced.length} 个</p>
        <p className="mt-1 text-[9.5px] leading-relaxed text-amber-800">
          {unpriced.map((m) => m.label).join('、')} 不会出现在用户端，也不能启用或真实调用。请按供应商实际报价填写；
          没有图像模型价格时不要填占位价，先到「模型与网关」接入对应供应商再回本页定价。
        </p>
      </div>
    ) : null}
    <div className="overflow-x-auto rounded-xl border border-ink-900/[0.07]">
      <table className="w-full min-w-[560px] text-left text-[10.5px]">
        <thead className="bg-ink-900/[0.03] text-[9px] uppercase tracking-wide text-ink-400">
          <tr>
            <th className="px-3 py-2 font-medium">模型</th>
            <th className="px-2 py-2 font-medium">分类 / 分组（可选）</th>
            <th className="px-2 py-2 text-right font-medium">输入价</th>
            <th className="px-2 py-2 text-right font-medium">输出价</th>
            <th className="px-2 py-2 text-right font-medium">每张 tokens</th>
            <th className="px-2 py-2 text-center font-medium">状态</th>
            <th className="px-3 py-2 text-right font-medium">操作</th>
          </tr>
        </thead>
        <tbody>
          {models.map((m) => {
            const d = drafts[m.id];
            return (
              <tr key={m.id} className="border-t border-ink-900/[0.05]">
                <td className="px-3 py-2">
                  <p className="flex items-center gap-1 text-ink-800">
                    {m.label}
                    {m.is_default ? <Star size={9} className="text-amber-500" /> : null}
                    {d.price_in <= 0 || (m.kind === 'text' && d.price_out <= 0) ? (
                      <span className="rounded bg-seal-500/10 px-1 py-0.5 text-[8px] text-seal-600">未定价</span>
                    ) : null}
                  </p>
                  <p className="font-mono text-[8.5px] text-ink-300">{m.model_id}</p>
                </td>
                <td className="px-2 py-2">
                  <p className="text-ink-500">{m.kind === 'image' ? '图片' : '文本'}</p>
                  <input
                    className="field !mt-1 !py-0.5 !text-[9px]"
                    value={d.group_name}
                    onChange={(e) => update(m.id, { group_name: e.target.value })}
                    placeholder="分组（可选备注）"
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
                  <p className="text-[8px] text-ink-300">{d.price_unit === 'per_image' ? '元 / 张' : '元 / 1M tokens'}</p>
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
                      <p className="text-[8px] text-ink-300">元 / 1M tokens</p>
                    </>
                  )}
                </td>
                <td className="px-2 py-2 text-right">
                  <input
                    type="number"
                    className="field !w-16 !py-1 !text-right !text-[10.5px]"
                    value={d.image_tokens}
                    onChange={(e) => update(m.id, { image_tokens: Number(e.target.value) })}
                  />
                  <p className="text-[8px] text-ink-300">按 token 报价时必填</p>
                </td>
                <td className="px-2 py-2 text-center">
                  <button
                    type="button"
                    onClick={() => toggle(m)}
                    className="rounded-md p-0.5 transition hover:bg-ink-900/5"
                    aria-label={m.enabled ? `停用 ${m.label}` : `启用 ${m.label}`}
                    aria-pressed={m.enabled ? true : false}
                  >
                    {m.enabled ? <ToggleRight size={17} className="text-jade-600" /> : <ToggleLeft size={17} className="text-ink-300" />}
                  </button>
                </td>
                <td className="px-3 py-2 text-right">
                  <button
                    onClick={() => save(m)}
                    disabled={pending && pendingId === m.id}
                    aria-busy={pending && pendingId === m.id}
                    className="btn-secondary !px-2.5 !py-1 !text-[9.5px]"
                  >
                    {pending && pendingId === m.id ? <Loader2 size={10} className="animate-spin" /> : <Save size={10} />}{' '}
                    保存
                  </button>
                </td>
              </tr>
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
    </>
  );
}
