'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { ExternalLink, Loader2, Save } from 'lucide-react';
import { adminSavePurchaseUrls } from '@/lib/actions/admin';
import type { PurchaseUrlsConfig } from '@/lib/purchase-urls';
import { useToast } from '@/components/ui/Toast';

const SKU_FIELDS: { key: string; label: string }[] = [
  { key: 'vip_week', label: 'VIP 体验周卡 (¥4.9)' },
  { key: 'vip_mini', label: 'VIP 入门月卡 (¥9.9)' },
  { key: 'vip', label: 'VIP 标准月卡 (¥19.9)' },
  { key: 'svip', label: 'SVIP 尊享月卡 (¥39.9)' },
  { key: 'sub_lite', label: 'Lite 订阅 (¥49)' },
  { key: 'sub_pro', label: 'Pro 订阅 (¥89)' },
  { key: 'sub_max', label: 'Max 订阅 (¥168)' },
  { key: 'sub_ultra', label: 'Ultra 订阅 (¥368)' },
  { key: 'p450', label: '体验算力包 450点 (¥5.9)' },
  { key: 'p780', label: '轻量算力包 780点 (¥9.9)' },
  { key: 'p2450', label: '创作算力包 2450点 (¥29.9)' },
  { key: 'p6800', label: '日更算力包 6800点 (¥79)' },
  { key: 'p18000', label: '长篇大包 18000点 (¥198)' },
  { key: 'quota_reset', label: '额度重置卡 (¥12.9)' },
  { key: 'points_reset', label: '积分重置卡 (¥16.9)' },
];

export function PurchaseUrlManager({ initial }: { initial: PurchaseUrlsConfig }) {
  const [globalUrl, setGlobalUrl] = useState(initial.globalUrl || '');
  const [skuUrls, setSkuUrls] = useState<Record<string, string>>(initial.skuUrls || {});
  const [showPerSku, setShowPerSku] = useState(Object.keys(initial.skuUrls || {}).length > 0);
  const [pending, start] = useTransition();
  const { toast } = useToast();
  const router = useRouter();

  const save = () => {
    start(async () => {
      const res = await adminSavePurchaseUrls({ globalUrl, skuUrls });
      if (!res.ok) return toast(res.error || '保存失败', 'error');
      toast('外链购买网址已保存，用户端「立即购买」立即跳转生效', 'success');
      router.refresh();
    });
  };

  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-ink-900/[0.06] bg-white/70 p-3">
        <label className="block">
          <span className="mb-1 flex items-center gap-1.5 text-[10.5px] font-medium text-ink-800">
            <ExternalLink size={12} className="text-ink-400" /> 全局发卡铺 / 商店链接（支持自动拼接 `?sku=...`）
          </span>
          <input
            value={globalUrl}
            onChange={(e) => setGlobalUrl(e.target.value)}
            placeholder="https://shop.example.com/buy"
            className="w-full rounded-lg border border-ink-900/10 bg-white px-3 py-1.5 font-mono text-[11px] outline-none focus:border-ink-400"
          />
        </label>
        <p className="mt-1 text-[9.5px] text-ink-400">
          未单独配置分品链接时，所有套餐「立即购买」将新窗口跳转至该地址并附带 <code className="font-mono">?sku=套餐Key</code>，引导用户购得卡密后回站内兑换。
        </p>

        <div className="mt-2.5 flex items-center justify-between">
          <button
            type="button"
            onClick={() => setShowPerSku((v) => !v)}
            className="text-[10px] font-medium text-jade-700 hover:underline"
          >
            {showPerSku ? '收起分商品独立链接' : '按 SKU 单独覆盖发卡链接（可选）'}
          </button>
          <button type="button" onClick={save} disabled={pending} className="btn-primary !px-3.5 !py-1.5 !text-[10.5px]">
            {pending ? <Loader2 size={11} className="animate-spin" /> : <Save size={11} />} 保存购买链接
          </button>
        </div>

        {showPerSku && (
          <div className="mt-3 grid gap-2 border-t border-ink-900/[0.06] pt-3 sm:grid-cols-2 lg:grid-cols-3">
            {SKU_FIELDS.map((item) => (
              <label key={item.key} className="block">
                <span className="mb-0.5 block text-[9px] text-ink-500">{item.label}</span>
                <input
                  value={skuUrls[item.key] ?? ''}
                  onChange={(e) => setSkuUrls((prev) => ({ ...prev, [item.key]: e.target.value }))}
                  placeholder="留空则继承全局链接"
                  className="w-full rounded-lg border border-ink-900/10 bg-white px-2.5 py-1 font-mono text-[10px] outline-none focus:border-ink-400"
                />
              </label>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
