'use client';

import { Select } from '@/components/ui/Select';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, Save, LockKeyhole } from 'lucide-react';
import { saveProfile } from '@/lib/actions/billing';
import { updateWork } from '@/lib/actions/work';
import { useToast } from '@/components/ui/Toast';

export function ProfileForm({ name, email }: { name: string; email: string }) {
  const [value, setValue] = useState(name);
  const [pending, start] = useTransition();
  const { toast } = useToast();
  const router = useRouter();
  return (
    <div className="space-y-4">
      <div>
        <label className="label">昵称</label>
        <input className="field" value={value} onChange={(e) => setValue(e.target.value)} maxLength={20} />
      </div>
      <div>
        <label className="label">登录邮箱</label>
        <input className="field bg-ink-900/[0.03]" value={email} readOnly />
      </div>
      <button
        className="btn-primary !py-2 !text-[12px]"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const res = await saveProfile(value);
            if (res.ok) {
              toast('昵称已保存', 'success');
              router.refresh();
            } else toast(res.error || '保存失败', 'error');
          })
        }
      >
        {pending ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />}
        保存
      </button>
    </div>
  );
}

export function ModelLockList({
  works,
  models,
}: {
  works: { id: number; title: string; locked_model: string | null }[];
  models: { id: number; label: string }[];
}) {
  const [pendingId, setPendingId] = useState<number | null>(null);
  const [local, setLocal] = useState(works);
  const [pending, start] = useTransition();
  const { toast } = useToast();
  const router = useRouter();
  return (
    <div className="space-y-2">
      {local.length === 0 && <p className="text-[11.5px] text-ink-400">还没有作品。</p>}
      {local.map((w) => (
        <div key={w.id} className="flex flex-col gap-2 rounded-xl bg-white/55 p-3 hairline sm:flex-row sm:items-center">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <LockKeyhole size={13} className="text-ink-400" />
            <span className="truncate text-[12px] font-medium text-ink-700">{w.title}</span>
          </div>
          <Select
            className="!w-auto !py-1.5 !text-[11px]"
            value={w.locked_model || ''}
            menuWidth={200}
            ariaLabel={`${w.title} 使用的模型`}
            options={[
              { value: '', label: '跟随默认路由' },
              ...models.map((m) => ({ value: String(m.id), label: m.label })),
            ]}
            onChange={(v) => {
              const next = local.map((x) => (x.id === w.id ? { ...x, locked_model: v || null } : x));
              setLocal(next);
              setPendingId(w.id);
              start(async () => {
                const res = await updateWork(w.id, { locked_model: v || null });
                if (res.ok) {
                  toast('模型锁定已更新', 'success');
                  router.refresh();
                } else toast(res.error || '更新失败', 'error');
                setPendingId(null);
              });
            }}
            disabled={pending && pendingId === w.id}
          />
        </div>
      ))}
      <p className="text-[10px] leading-relaxed text-ink-400">
        锁定后该作品的全部 AI 功能都会使用这个模型；上下文检索与计费规则不变。切换模型不影响已生成内容。
      </p>
    </div>
  );
}
