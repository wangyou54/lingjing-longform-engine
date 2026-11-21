'use client';

import { useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { CalendarCheck, Check, ExternalLink, Flame, Loader2, RefreshCw, Sparkles, Ticket } from 'lucide-react';
import {
  applyResetCardAction,
  checkInAction,
  purchaseAction,
  purchaseCreditPackAction,
  subscribeAction,
} from '@/lib/actions/billing';
import type { ResetCardKind } from '@/lib/types';
import { useToast } from '@/components/ui/Toast';

export function SubscribeButton({ plan, current }: { plan: 'vip' | 'svip'; current: string }) {
  const [pending, start] = useTransition();
  const { toast } = useToast();
  const router = useRouter();
  const isCurrent = current === plan;
  const disabled = isCurrent || pending;
  return (
    <button
      className={`${isCurrent ? 'btn-secondary' : 'btn-primary'} w-full !py-2.5`}
      disabled={disabled}
      onClick={() =>
        start(async () => {
          const res = await subscribeAction(plan);
          if (res.ok) {
            toast(`已开通 ${plan.toUpperCase()}，额度已到账`, 'success');
            router.refresh();
          } else toast(res.error || '订阅失败', 'error');
        })
      }
    >
      {pending ? <Loader2 size={14} className="animate-spin" /> : isCurrent ? <Check size={14} /> : <Sparkles size={14} />}
      {isCurrent ? '当前方案' : current === 'svip' ? '已是最高等级' : `订阅 ${plan.toUpperCase()}`}
    </button>
  );
}

export function PurchaseButton({ pkg, points, price, bonus }: { pkg: string; name?: string; points: number; price: number; bonus: number }) {
  const [pending, start] = useTransition();
  const { toast } = useToast();
  const router = useRouter();
  return (
    <button
      className="btn-secondary w-full !py-2.5 !text-[12px]"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const res = await purchaseAction(pkg);
          if (res.ok) {
            toast(`已到账 ${points + bonus} 积分`, 'success');
            router.refresh();
          } else toast(res.error || '充值失败', 'error');
        })
      }
    >
      {pending ? <Loader2 size={13} className="animate-spin" /> : null}
      模拟充值 ¥{price}
    </button>
  );
}

export function PackPurchaseButton({
  packKey,
  name,
  points,
  price,
}: {
  packKey: string;
  name: string;
  points: number;
  price: number;
}) {
  const [pending, start] = useTransition();
  const { toast } = useToast();
  const router = useRouter();
  return (
    <button
      className="btn-secondary w-full !py-2.5 !text-[12px]"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const res = await purchaseCreditPackAction(packKey);
          if (res.ok) {
            toast(`${name}已到账 ${points} 额度，有效期至 ${res.expiresAt}`, 'success');
            router.refresh();
          } else toast(res.error || '购买失败', 'error');
        })
      }
    >
      {pending ? <Loader2 size={13} className="animate-spin" /> : null}
      购买 ¥{price}
    </button>
  );
}

/**
 * 商业化 v3.2 统一购买外链跳转按钮：
 * - 跳转管理员配置的全局商店 URL 或分品 SKU URL（新窗口打开）；
 * - 同时聚焦站内 `#redeem` 卡密兑换区，引导用户购得卡密后回站兑换激活。
 */
export function SkuBuyButton({
  skuKey,
  label = '立即购买',
  price,
  externalUrl,
  primary = false,
  className = '',
}: {
  skuKey: string;
  label?: string;
  price?: number;
  externalUrl?: string;
  primary?: boolean;
  className?: string;
}) {
  const { toast } = useToast();
  const handleClick = () => {
    const redeemEl = document.getElementById('redeem-input');
    if (externalUrl) {
      window.open(externalUrl, '_blank', 'noopener,noreferrer');
      toast('已在新窗口打开官方商店，购得卡密后请在下方兑换码框输入生效', 'info');
    } else {
      toast(`「${skuKey}」尚未配置发卡网址，请在管理后台配置购买链接，或直接输入兑换码`, 'info');
    }
    if (redeemEl) {
      redeemEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setTimeout(() => redeemEl.focus(), 350);
    }
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      className={`${primary ? 'btn-primary' : 'btn-secondary'} w-full !py-2.5 !text-[12px] ${className}`}
    >
      {externalUrl ? <ExternalLink size={12} /> : <Ticket size={12} />}
      {label}
      {price !== undefined ? ` ¥${price}` : ''}
    </button>
  );
}

export function ResetCardUseButton({
  cardKind,
  count,
  monthlyUsed = 0,
  monthlyLimit = 0,
  label,
}: {
  cardKind: ResetCardKind;
  count: number;
  monthlyUsed?: number;
  monthlyLimit?: number;
  label: string;
}) {
  const [pending, start] = useTransition();
  const { toast } = useToast();
  const router = useRouter();
  const limitReached = monthlyLimit > 0 && monthlyUsed >= monthlyLimit;

  return (
    <button
      type="button"
      disabled={pending || count <= 0 || limitReached}
      onClick={() =>
        start(async () => {
          const res = await applyResetCardAction(cardKind);
          if (!res.ok) return toast(res.error || '使用失败', 'error');
          toast(`已消耗 1 张${label}，补充 ${Math.round(res.added)} 点（单卡上限 ${res.capApplied} 点）`, 'success');
          router.refresh();
        })
      }
      className="btn-secondary !px-3 !py-1.5 !text-[11px]"
    >
      {pending ? <Loader2 size={12} className="animate-spin" /> : cardKind === 'quota_reset' ? <RefreshCw size={12} /> : <Flame size={12} />}
      立即使用{label} ({count}张)
      {monthlyLimit > 0 ? ` · 本月${monthlyUsed}/${monthlyLimit}` : ''}
    </button>
  );
}

export function BillingCheckIn({ checkedIn, streak = 0 }: { checkedIn: boolean; streak?: number }) {
  const [pending, start] = useTransition();
  const { toast } = useToast();
  const router = useRouter();
  return (
    <button
      className="btn-secondary !py-2 !text-[12px]"
      disabled={checkedIn || pending}
      onClick={() =>
        start(async () => {
          const res = await checkInAction();
          if (res.ok) {
            toast(
              `第 ${res.streak ?? 1}/7 天签到成功！已到账 ${res.points} 体验点${res.ticket ? ' + 抽奖券 ×1' : ''}`,
              'success'
            );
            router.refresh();
          } else toast(res.error || '签到失败', 'error');
        })
      }
    >
      {pending ? <Loader2 size={13} className="animate-spin" /> : <CalendarCheck size={13} />}
      {checkedIn ? `今日已签到 (连签 ${streak}/7 天)` : '每日签到领体验算力'}
    </button>
  );
}
