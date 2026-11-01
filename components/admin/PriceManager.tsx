'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, Save, ToggleLeft, ToggleRight } from 'lucide-react';
import { adminUpdateTaskPrice } from '@/lib/actions/admin';
import { useToast } from '@/components/ui/Toast';
import { fmt } from '@/lib/utils';

export function PriceManager({ tasks }: { tasks: any[] }) {
  const [values, setValues] = useState<Record<number, number>>(Object.fromEntries(tasks.map((t) => [t.id, t.points])));
  const [pendingId, setPendingId] = useState<number | null>(null);
  const [pending, start] = useTransition();
  const { toast } = useToast();
  const router = useRouter();

  const save = (task: any) =>
    start(async () => {
      setPendingId(task.id);
      const res = await adminUpdateTaskPrice(task.id, Number(values[task.id]), task.enabled);
      setPendingId(null);
      if (res.ok) {
        toast('价目表已更新', 'success');
        router.refresh();
      } else toast(res.error || '保存失败', 'error');
    });

  const toggle = (task: any) =>
    start(async () => {
      const res = await adminUpdateTaskPrice(task.id, Number(values[task.id]), task.enabled ? 0 : 1);
      if (res.ok) {
        toast(task.enabled ? '任务已下架' : '任务已上架', 'success');
        router.refresh();
      } else toast(res.error || '操作失败', 'error');
    });

  return (
    <div className="overflow-hidden rounded-xl border border-ink-900/[0.07]">
      <table className="w-full text-left text-[10.5px]">
        <thead className="bg-ink-900/[0.03] text-[9px] uppercase tracking-wide text-ink-400">
          <tr>
            <th className="px-3 py-2 font-medium">任务</th>
            <th className="px-2 py-2 font-medium">任务键</th>
            <th className="px-2 py-2 text-right font-medium">一口价（积分）</th>
            <th className="px-2 py-2 text-center font-medium">状态</th>
            <th className="px-3 py-2 text-right font-medium">操作</th>
          </tr>
        </thead>
        <tbody>
          {tasks.map((t) => (
            <tr key={t.id} className="border-t border-ink-900/[0.05]">
              <td className="px-3 py-2 text-ink-800">{t.name}</td>
              <td className="px-2 py-2 font-mono text-[8.5px] text-ink-400">{t.task_key}</td>
              <td className="px-2 py-2 text-right">
                <input
                  type="number"
                  className="field !w-24 !py-1 !text-right !text-[10.5px]"
                  value={values[t.id]}
                  onChange={(e) => setValues({ ...values, [t.id]: Number(e.target.value) })}
                />
              </td>
              <td className="px-2 py-2 text-center">
                <button onClick={() => toggle(t)} className={t.enabled ? 'text-jade-600' : 'text-ink-300'}>
                  {t.enabled ? <ToggleRight size={17} /> : <ToggleLeft size={17} />}
                </button>
              </td>
              <td className="px-3 py-2 text-right">
                <button onClick={() => save(t)} disabled={pending && pendingId === t.id} className="btn-secondary !px-2.5 !py-1 !text-[9.5px]">
                  {pending && pendingId === t.id ? <Loader2 size={10} className="animate-spin" /> : <Save size={10} />} 保存
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
