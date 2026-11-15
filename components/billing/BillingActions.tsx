'use client';

import { useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, Check, Sparkles, CalendarCheck } from 'lucide-react';
import { purchaseAction, purchaseCreditPackAction, subscribeAction, checkInAction } from '@/lib/actions/billing';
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

export function PurchaseButton({ pkg, name, points, price, bonus }: { pkg: string; name: string; points: number; price: number; bonus: number }) {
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

export function BillingCheckIn({ checkedIn }: { checkedIn: boolean }) {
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
            toast('签到成功 +120 积分', 'success');
            router.refresh();
          } else toast(res.error || '', 'error');
        })
      }
    >
      {pending ? <Loader2 size={13} className="animate-spin" /> : <CalendarCheck size={13} />}
      {checkedIn ? '今日已签到' : '每日签到 +120'}
    </button>
  );
}
