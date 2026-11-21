'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Ticket } from 'lucide-react';
import { redeemCouponAction } from '@/lib/actions/coupons';
import { useToast } from '@/components/ui/Toast';

/** 计费页兑换中心：积分包、VIP 卡、订阅月卡、重置卡、抽奖券均通过卡密即时激活。 */
export function CouponRedeem() {
  const [code, setCode] = useState('');
  const [pending, start] = useTransition();
  const { toast } = useToast();
  const router = useRouter();

  const redeem = () =>
    start(async () => {
      const res = await redeemCouponAction(code);
      if (!res.ok) return toast(res.error || '兑换失败', 'error');
      toast(res.message, 'success');
      setCode('');
      router.refresh();
    });

  return (
    <div id="redeem" className="rounded-xl border border-ink-900/[0.06] bg-white/60 p-3.5">
      <p className="flex items-center gap-1.5 text-[11.5px] font-medium text-ink-800">
        <Ticket size={13} className="text-ink-400" /> 卡密 / 兑换码中心
      </p>
      <p className="mt-0.5 text-[9.5px] leading-relaxed text-ink-400">
        输入从官方商店购得的订单卡密或运营兑换码，VIP/订阅/算力包/重置卡/抽奖券即时到账生效。
      </p>
      <div className="mt-2.5 flex items-center gap-2">
        <input
          id="redeem-input"
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing && code.trim()) redeem();
          }}
          placeholder="输入卡密或兑换码，如 VIP99-XXXX"
          className="min-w-0 flex-1 rounded-lg border border-ink-900/10 bg-white px-2.5 py-1.5 font-mono text-[11px] uppercase tracking-wide outline-none focus:border-ink-400"
        />
        <button type="button" className="btn-primary !px-3.5" disabled={pending || !code.trim()} onClick={redeem}>
          立即兑换
        </button>
      </div>
    </div>
  );
}
