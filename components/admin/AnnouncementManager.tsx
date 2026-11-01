'use client';

import { Select } from '@/components/ui/Select';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, Megaphone, Plus, Trash2 } from 'lucide-react';
import type { Announcement } from '@/lib/types';
import { createAnnouncement, deleteAnnouncement, toggleAnnouncement } from '@/lib/actions/announcements';
import { ConfirmButton } from '@/components/ui/Modal';
import { Badge, Card, EmptyState, SectionHeading } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/Toast';
import { cn, timeAgo } from '@/lib/utils';

const LEVELS: Record<string, { label: string; tone: 'default' | 'amber' | 'red'; hint: string }> = {
  info: { label: '通知', tone: 'default', hint: '常规更新与功能说明' },
  warning: { label: '提醒', tone: 'amber', hint: '需要在意的运营提醒' },
  critical: { label: '重要', tone: 'red', hint: '影响使用的紧急说明' },
};

export default function AnnouncementManager({ items }: { items: Announcement[] }) {
  const [form, setForm] = useState({ title: '', body: '', level: 'info' });
  const [pending, start] = useTransition();
  const { toast } = useToast();
  const router = useRouter();

  const create = () =>
    start(async () => {
      const res = await createAnnouncement(form);
      if (res.ok) {
        toast('公告已发布，作者工作台立即可见', 'success');
        setForm({ title: '', body: '', level: 'info' });
        router.refresh();
      } else toast(res.error || '发布失败', 'error');
    });

  const toggle = (id: number) =>
    start(async () => {
      const res = await toggleAnnouncement(id);
      if (res.ok) {
        toast(res.active ? '公告已上线' : '公告已下线', 'success');
        router.refresh();
      } else toast(res.error || '操作失败', 'error');
    });

  const remove = (id: number) =>
    start(async () => {
      const res = await deleteAnnouncement(id);
      if (res.ok) {
        toast('公告已删除', 'success');
        router.refresh();
      } else toast(res.error || '删除失败', 'error');
    });

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_1.15fr]">
      <Card>
        <SectionHeading title="发布公告" desc="发布后立即出现在作者工作台顶部，作者可自行收起。所有操作写入审计日志。" />
        <div className="space-y-3">
          <div>
            <label className="label">标题</label>
            <input
              className="field !text-[12px]"
              value={form.title}
              maxLength={60}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              placeholder="例如：本周六凌晨系统维护"
            />
          </div>
          <div>
            <label className="label">级别</label>
            <Select
              className="!text-[12px]"
              value={form.level}
              onChange={(v) => setForm({ ...form, level: v })}
              menuWidth={260}
              ariaLabel="公告级别"
              options={Object.entries(LEVELS).map(([key, info]) => ({
                value: key,
                label: `${info.label} · ${info.hint}`,
              }))}
            />
          </div>
          <div>
            <label className="label">正文</label>
            <textarea
              className="field-area min-h-[110px] !text-[12px]"
              value={form.body}
              maxLength={400}
              onChange={(e) => setForm({ ...form, body: e.target.value })}
              placeholder="说明影响范围与预计恢复时间，避免空话。"
            />
            <p className="mt-1 text-[9px] text-ink-400">{form.body.length} / 400</p>
          </div>
          <button onClick={create} disabled={pending || !form.title.trim()} className="btn-primary w-full !py-2.5 !text-[12px]">
            {pending ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />} 发布公告
          </button>
        </div>
      </Card>

      <Card className="!p-0">
        <div className="flex items-center justify-between border-b border-ink-900/[0.06] px-5 py-4">
          <div>
            <h2 className="text-[15px] font-semibold text-ink-900">公告列表</h2>
            <p className="mt-0.5 text-[10px] text-ink-400">共 {items.length} 条 · 可随时上线或下线</p>
          </div>
          <Megaphone size={15} className="text-ink-300" />
        </div>
        {items.length ? (
          <div className="divide-y divide-ink-900/[0.05]">
            {items.map((item) => (
              <div key={item.id} className="px-5 py-3.5">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-[12px] font-medium text-ink-900">{item.title}</p>
                  <Badge tone={item.active ? LEVELS[item.level]?.tone ?? 'default' : 'default'} className="!px-1.5 !py-0 !text-[8px]">
                    {item.active ? LEVELS[item.level]?.label ?? item.level : '已下线'}
                  </Badge>
                  <span className="text-[8.5px] text-ink-400">{timeAgo(item.created_at)}</span>
                </div>
                {item.body && <p className="mt-1 whitespace-pre-wrap text-[10px] leading-relaxed text-ink-500">{item.body}</p>}
                <div className="mt-2 flex items-center gap-3">
                  <button
                    onClick={() => toggle(item.id)}
                    disabled={pending}
                    className={cn('text-[9.5px] transition', item.active ? 'text-ink-400 hover:text-seal-500' : 'text-jade-600 hover:text-jade-700')}
                  >
                    {item.active ? '下线' : '重新上线'}
                  </button>
                  <ConfirmButton
                    className="flex items-center gap-1 text-[9.5px] text-ink-400 transition hover:text-seal-500"
                    confirmText="确认删除公告？"
                    onConfirm={() => remove(item.id)}
                  >
                    <Trash2 size={9} /> 删除
                  </ConfirmButton>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="px-5 py-10">
            <EmptyState title="还没有公告" desc="发布第一条维护说明或功能更新。" />
          </div>
        )}
      </Card>
    </div>
  );
}
