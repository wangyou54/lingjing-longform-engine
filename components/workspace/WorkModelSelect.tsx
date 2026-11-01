'use client';

import { useState, useTransition } from 'react';
import { Cpu, Loader2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { updateWork } from '@/lib/actions/work';
import { useToast } from '@/components/ui/Toast';

export default function WorkModelSelect({
  workId,
  lockedModel,
  models,
  canEdit,
}: {
  workId: number;
  lockedModel: string | null;
  models: { id: number; label: string; whitelist_only: number }[];
  canEdit: boolean;
}) {
  const [value, setValue] = useState(lockedModel ? String(lockedModel) : '');
  const [pending, start] = useTransition();
  const { toast } = useToast();
  const router = useRouter();

  const change = (next: string) => {
    setValue(next);
    start(async () => {
      const res = await updateWork(workId, { locked_model: next || null });
      if (res.ok) {
        toast('作品模型已切换，全部 AI 功能都会使用它', 'success');
        router.refresh();
      } else toast(res.error || '切换失败', 'error');
    });
  };

  return (
    <label className="flex items-center gap-1.5 rounded-full bg-white/55 px-2.5 py-1.5 text-[10px] hairline">
      {pending ? <Loader2 size={11} className="animate-spin text-ink-400" /> : <Cpu size={11} className="text-ink-400" />}
      <span className="text-ink-400">模型</span>
      <select
        value={value}
        onChange={(e) => change(e.target.value)}
        disabled={!canEdit || pending}
        className="max-w-[170px] cursor-pointer bg-transparent text-[10.5px] text-ink-700 outline-none disabled:cursor-not-allowed"
      >
        <option value="">全局默认</option>
        {models.map((m) => (
          <option key={m.id} value={m.id}>
            {m.label}{m.whitelist_only ? ' · VIP' : ''}
          </option>
        ))}
      </select>
    </label>
  );
}
