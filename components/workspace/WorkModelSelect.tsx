'use client';

import { useState, useTransition } from 'react';
import { Cpu, Loader2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { updateWork } from '@/lib/actions/work';
import { useToast } from '@/components/ui/Toast';
import { Select } from '@/components/ui/Select';

export default function WorkModelSelect({
  workId,
  lockedModel,
  models,
  canEdit,
}: {
  workId: number;
  lockedModel: string | null;
  models: { id: number; label: string; whitelist_only: number; group_name?: string }[];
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

  if (!models.length) {
    return (
      <div className="flex shrink-0 items-center gap-1.5 rounded-full bg-white/55 px-2.5 py-1.5 text-[10px] hairline">
        <Cpu size={11} className="text-ink-400" />
        <span className="text-ink-400">管理员尚未配置模型</span>
      </div>
    );
  }

  return (
    <div className="flex shrink-0 items-center gap-1.5 rounded-full bg-white/55 px-2.5 py-1.5 text-[10px] hairline">
      {pending ? <Loader2 size={11} className="animate-spin text-ink-400" /> : <Cpu size={11} className="text-ink-400" />}
      <span className="shrink-0 whitespace-nowrap text-ink-400">模型</span>
      <Select
        variant="ghost"
        value={value}
        onChange={change}
        disabled={!canEdit || pending}
        menuWidth={210}
        ariaLabel="选择作品使用的模型"
        className="!w-auto max-w-[132px] !text-[10.5px] !text-ink-700"
        options={[
          { value: '', label: '全局默认' },
          ...models.map((m) => ({
            value: String(m.id),
            label: m.label,
            group: m.group_name || '默认分组',
            hint: m.whitelist_only ? 'VIP' : undefined,
          })),
        ]}
      />
    </div>
  );
}
