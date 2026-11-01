'use client';

import { useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { CalendarCheck, Loader2 } from 'lucide-react';
import { checkInAction } from '@/lib/actions/billing';
import { useToast } from '@/components/ui/Toast';

export function CheckInButton({ checkedIn }: { checkedIn: boolean }) {
  const [pending, startTransition] = useTransition();
  const { toast } = useToast();
  const router = useRouter();
  return (
    <button
      disabled={pending || checkedIn}
      onClick={() =>
        startTransition(async () => {
          const res = await checkInAction();
          if (res.ok) {
            toast('签到成功，+120 积分', 'success');
            router.refresh();
          } else {
            toast(res.error || '签到失败', 'error');
          }
        })
      }
      className="btn-secondary !py-2 !text-[12px] disabled:opacity-60"
    >
      {pending ? <Loader2 size={13} className="animate-spin" /> : <CalendarCheck size={13} />}
      {checkedIn ? '今日已签到' : '签到 +120'}
    </button>
  );
}
