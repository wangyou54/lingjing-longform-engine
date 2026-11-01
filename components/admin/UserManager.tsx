'use client';

import { Select } from '@/components/ui/Select';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Search, Loader2, Settings2, Coins, ShieldCheck, User as UserIcon } from 'lucide-react';
import { adminAdjustUser } from '@/lib/actions/admin';
import { Modal } from '@/components/ui/Modal';
import { Badge } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/Toast';
import { cn, fmt } from '@/lib/utils';

export function UserManager({ users }: { users: any[] }) {
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<any>(null);
  const [form, setForm] = useState({ pointsDelta: 0, plan: '', role: '', note: '管理员手动调账' });
  const [pending, start] = useTransition();
  const { toast } = useToast();
  const router = useRouter();

  const filtered = users.filter((u) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return u.email.toLowerCase().includes(q) || u.name.toLowerCase().includes(q);
  });

  const open = (u: any) => {
    setSelected(u);
    setForm({ pointsDelta: 0, plan: u.plan, role: u.role, note: '管理员手动调账' });
  };

  const save = () =>
    start(async () => {
      const res = await adminAdjustUser(selected.id, {
        pointsDelta: Number(form.pointsDelta) || 0,
        plan: form.plan,
        role: form.role,
        note: form.note,
      });
      if (res.ok) {
        toast('账号已更新，变更已记入审计', 'success');
        setSelected(null);
        router.refresh();
      } else toast(res.error || '操作失败', 'error');
    });

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 rounded-full bg-white/70 px-3 py-1.5 hairline">
          <Search size={12} className="text-ink-400" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索昵称或邮箱" className="w-48 bg-transparent text-[11px] outline-none placeholder:text-ink-400" />
        </div>
        <p className="text-[10px] text-ink-400">{filtered.length} / {users.length} 位用户</p>
      </div>

      <div className="space-y-2">
        {filtered.map((u) => (
          <div key={u.id} className="flex flex-wrap items-center gap-3 rounded-xl bg-white/55 px-4 py-3 hairline">
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-ink-900 text-[11px] text-white">{u.name.slice(0, 1)}</span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <p className="text-[12px] font-medium text-ink-900">{u.name}</p>
                <Badge tone={u.plan === 'svip' ? 'ink' : u.plan === 'vip' ? 'green' : 'default'} className="!px-1.5 !py-0 !text-[8px]">{u.plan.toUpperCase()}</Badge>
                {u.role === 'admin' && <Badge tone="red" className="!px-1.5 !py-0 !text-[8px]">管理员</Badge>}
              </div>
              <p className="text-[9.5px] text-ink-400">{u.email}</p>
            </div>
            <div className="grid grid-cols-3 gap-4 text-right text-[9.5px]">
              <div><p className="text-ink-400">作品</p><p className="num text-ink-700">{u.works}</p></div>
              <div><p className="text-ink-400">积分</p><p className="num text-ink-700">{fmt(Math.round(u.points + u.quota_points))}</p></div>
              <div><p className="text-ink-400">调用</p><p className="num text-ink-700">{u.calls}</p></div>
            </div>
            <button onClick={() => open(u)} className="btn-secondary !px-3 !py-1.5 !text-[10px]"><Settings2 size={11} /> 调账</button>
          </div>
        ))}
        {!filtered.length && <p className="py-10 text-center text-[11.5px] text-ink-400">没有匹配的用户。</p>}
      </div>

      <Modal
        open={!!selected}
        onClose={() => setSelected(null)}
        title={`调整账号 · ${selected?.name || ''}`}
        desc="写操作会记入审计日志。积分为正数是发放，负数表示扣减。"
        footer={<><button className="btn-secondary" onClick={() => setSelected(null)}>取消</button><button className="btn-primary" onClick={save} disabled={pending}>{pending ? <Loader2 size={12} className="animate-spin" /> : null}保存变更</button></>}
      >
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label">积分调整（正/负）</label>
              <input type="number" className="field" value={form.pointsDelta} onChange={(e) => setForm({ ...form, pointsDelta: Number(e.target.value) })} />
            </div>
            <div>
              <label className="label">备注</label>
              <input className="field" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label">会员等级</label>
              <Select
                value={form.plan}
                onChange={(v) => setForm({ ...form, plan: v })}
                ariaLabel="会员等级"
                options={['free', 'vip', 'svip'].map((v) => ({ value: v, label: v.toUpperCase() }))}
              />
            </div>
            <div>
              <label className="label">角色</label>
              <Select
                value={form.role}
                onChange={(v) => setForm({ ...form, role: v })}
                ariaLabel="用户角色"
                options={[
                  { value: 'user', label: '作者' },
                  { value: 'admin', label: '管理员' },
                ]}
              />
            </div>
          </div>
          {selected && (
            <div className="rounded-xl bg-ink-900/[0.03] px-3 py-2.5 text-[10px] leading-relaxed text-ink-500">
              当前：{selected.plan.toUpperCase()} · 积分 {fmt(Math.round(selected.points + selected.quota_points))} · 作品 {selected.works} 部。
              本次调整后余额：{fmt(Math.round(selected.points + selected.quota_points + (Number(form.pointsDelta) || 0)))}。
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
}
