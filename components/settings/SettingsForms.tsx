'use client';

import { Select } from '@/components/ui/Select';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, Save, LockKeyhole } from 'lucide-react';
import { saveProfile, changePasswordAction, saveMemoryBudgetAction } from '@/lib/actions/billing';
import { logoutAction } from '@/lib/actions/auth';
import { updateWork } from '@/lib/actions/work';
import { useToast } from '@/components/ui/Toast';
import { Eye, EyeOff, LogOut } from 'lucide-react';
import { cn } from '@/lib/utils';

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

/**
 * 自动记忆花费护栏：单次 + 每日两层上限，任一触顶即停止自动扣费并转为待确认。
 * 0 表示该层不限制；默认开启，避免后台自动压缩在用户不知情时持续花钱。
 */
export function MemoryBudgetForm({
  enabled,
  singleLimit,
  dailyLimit,
}: {
  enabled: boolean;
  singleLimit: number;
  dailyLimit: number;
}) {
  const [on, setOn] = useState(enabled);
  const [single, setSingle] = useState(String(singleLimit));
  const [daily, setDaily] = useState(String(dailyLimit));
  const [pending, start] = useTransition();
  const { toast } = useToast();
  const router = useRouter();

  const submit = () => {
    const s = Number(single);
    const d = Number(daily);
    if (!Number.isFinite(s) || s < 0 || !Number.isFinite(d) || d < 0) {
      toast('上限必须是不小于 0 的数字', 'error');
      return;
    }
    start(async () => {
      const res = await saveMemoryBudgetAction({ enabled: on, singleLimit: s, dailyLimit: d });
      if (res.ok) {
        toast('自动记忆花费上限已保存', 'success');
        router.refresh();
      } else {
        toast(res.error || '保存失败', 'error');
      }
    });
  };

  return (
    <div className="space-y-3.5">
      <div className="flex items-center justify-between gap-3 rounded-xl bg-white/55 px-3 py-2.5 hairline">
        <div>
          <p className="text-[12px] font-medium text-ink-700">摘要确认后自动压缩记忆</p>
          <p className="mt-0.5 text-[10.5px] leading-relaxed text-ink-400">
            关闭后不再自动扣费，材料齐的段落会全部转为「待确认」，在作品的长线页手动放行。
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          onClick={() => setOn((v) => !v)}
          className={cn(
            'relative h-[22px] w-[40px] shrink-0 rounded-full transition',
            on ? 'bg-jade-500' : 'bg-ink-900/15'
          )}
        >
          <span
            className={cn(
              'absolute top-[3px] h-4 w-4 rounded-full bg-white shadow transition-all',
              on ? 'left-[23px]' : 'left-[3px]'
            )}
          />
        </button>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="label">单次自动任务上限（点）</label>
          <input
            className="field"
            type="number"
            min={0}
            step={1}
            value={single}
            onChange={(e) => setSingle(e.target.value)}
            disabled={!on}
          />
          <p className="mt-1 text-[10px] text-ink-400">一次自动压缩最多花多少点；0 = 不限制。</p>
        </div>
        <div>
          <label className="label">每日上限（点）</label>
          <input
            className="field"
            type="number"
            min={0}
            step={1}
            value={daily}
            onChange={(e) => setDaily(e.target.value)}
            disabled={!on}
          />
          <p className="mt-1 text-[10px] text-ink-400">今日长线记忆累计消耗；任一触顶即停止自动扣费。</p>
        </div>
      </div>
      <button className="btn-primary !py-2 !text-[12px]" disabled={pending} onClick={submit}>
        {pending ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />}
        保存花费上限
      </button>
    </div>
  );
}

function PasswordField({
  label,
  value,
  onChange,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
}) {
  const [show, setShow] = useState(false);
  return (
    <div>
      <label className="label">{label}</label>
      <div className="relative">
        <input
          className="field pr-10"
          type={show ? 'text' : 'password'}
          value={value}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
          autoComplete="new-password"
        />
        <button
          type="button"
          onClick={() => setShow((s) => !s)}
          aria-label={show ? '隐藏密码' : '显示密码'}
          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-300 transition hover:text-ink-600"
        >
          {show ? <EyeOff size={14} /> : <Eye size={14} />}
        </button>
      </div>
    </div>
  );
}

export function PasswordForm() {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [pending, start] = useTransition();
  const { toast } = useToast();
  const router = useRouter();

  const submit = () => {
    if (!current || !next || !confirm) return toast('请填写完整三项密码', 'error');
    if (next !== confirm) return toast('两次输入的新密码不一致', 'error');
    start(async () => {
      const res = await changePasswordAction(current, next);
      if (res.ok) {
        setCurrent('');
        setNext('');
        setConfirm('');
        toast('密码已修改，其他设备的登录已全部退出', 'success');
        router.refresh();
      } else {
        toast(res.error || '修改失败', 'error');
      }
    });
  };

  return (
    <div className="space-y-4">
      <PasswordField label="当前密码" value={current} onChange={setCurrent} placeholder="输入正在使用的密码" />
      <div className="grid gap-4 sm:grid-cols-2">
        <PasswordField label="新密码" value={next} onChange={setNext} placeholder="至少 6 位" />
        <PasswordField label="确认新密码" value={confirm} onChange={setConfirm} placeholder="再输入一次" />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button className="btn-primary !py-2 !text-[12px]" disabled={pending} onClick={submit}>
          {pending ? <Loader2 size={13} className="animate-spin" /> : <LockKeyhole size={13} />}
          修改密码
        </button>
        <span className="text-[10.5px] text-ink-400">修改成功后，其他设备与浏览器的登录会被踢下线，当前设备保持登录。</span>
      </div>
    </div>
  );
}

export function LogoutButton() {
  const [pending, start] = useTransition();
  return (
    <form
      action={logoutAction}
      onSubmit={(e) => {
        if (!window.confirm('确定要退出登录吗？')) e.preventDefault();
      }}
      className="contents"
    >
      <button
        className="btn-ghost !py-1.5 !text-[11.5px] !text-ink-500 hover:!text-ink-800"
        disabled={pending}
        type="submit"
      >
        {pending ? <Loader2 size={13} className="animate-spin" /> : <LogOut size={13} />}
        退出登录
      </button>
    </form>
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
