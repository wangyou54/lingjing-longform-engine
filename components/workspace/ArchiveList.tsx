'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTransition } from 'react';
import { ArrowRight, Loader2, RotateCcw, Trash2 } from 'lucide-react';
import { purgeWork, restoreWork } from '@/lib/actions/work';
import { ConfirmButton } from '@/components/ui/Modal';
import { Badge, Card, EmptyState } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/Toast';
import { coverStyle, fmt, timeAgo } from '@/lib/utils';

export interface ArchiveItem {
  id: number;
  title: string;
  genre: string;
  cover_style: string;
  synopsis: string;
  updated_at: string;
  chapter_count: number;
  word_count: number;
}

export default function ArchiveList({ items }: { items: ArchiveItem[] }) {
  const [pending, start] = useTransition();
  const { toast } = useToast();
  const router = useRouter();

  const restore = (id: number) =>
    start(async () => {
      const res = await restoreWork(id);
      if (res.ok) {
        toast('作品已恢复到工作台', 'success');
        router.refresh();
      } else toast(res.error || '恢复失败', 'error');
    });

  const purge = (id: number) =>
    start(async () => {
      const res = await purgeWork(id);
      if (res.ok) {
        toast('作品已彻底删除', 'success');
        router.refresh();
      } else toast(res.error || '删除失败', 'error');
    });

  if (!items.length) {
    return <EmptyState title="回收站是空的" desc="作品移入回收站后会保留章节、记忆库与版本，可随时恢复；只有彻底删除才不可逆。" />;
  }

  return (
    <div className="space-y-3">
      {items.map((item) => {
        const c = coverStyle(item.cover_style);
        return (
          <Card key={item.id} className="!p-4">
            <div className="flex items-start gap-4">
              <div
                className="relative flex h-[86px] w-[62px] shrink-0 flex-col justify-between overflow-hidden rounded-[5px] p-2"
                style={{ background: `linear-gradient(155deg, ${c.from}, ${c.to})` }}
              >
                <span className="text-[6px] uppercase tracking-[0.16em]" style={{ color: c.ink, opacity: 0.55 }}>{item.genre}</span>
                <span className="font-serif text-[11px] font-medium leading-[1.3] tracking-[0.05em]" style={{ color: c.ink }}>{item.title}</span>
                <span className="h-[2px] w-4 rounded-full" style={{ background: c.accent, opacity: 0.8 }} />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-[14px] font-medium tracking-tight text-ink-900">{item.title}</h3>
                  <Badge tone="default">已归档</Badge>
                  <span className="text-[9px] text-ink-400">{timeAgo(item.updated_at)}</span>
                </div>
                <p className="mt-1 line-clamp-2 text-[10.5px] leading-relaxed text-ink-400">{item.synopsis || '（无简介）'}</p>
                <p className="mt-1.5 text-[9.5px] text-ink-400">
                  {item.chapter_count} 章 · {fmt(item.word_count)} 字
                </p>
              </div>
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-ink-900/[0.05] pt-3">
              <Link href={`/app/works/${item.id}?tab=overview`} className="flex items-center gap-1 text-[10px] text-ink-400 hover:text-ink-800">
                查看内容 <ArrowRight size={9} />
              </Link>
              <div className="flex items-center gap-2">
                <ConfirmButton
                  className="btn-ghost !py-1.5 !text-[10.5px] !text-seal-600 hover:!bg-seal-50"
                  confirmText="确认彻底删除？"
                  onConfirm={() => purge(item.id)}
                >
                  <Trash2 size={10} /> 彻底删除
                </ConfirmButton>
                <button onClick={() => restore(item.id)} disabled={pending} className="btn-secondary !py-1.5 !text-[10.5px]">
                  {pending ? <Loader2 size={10} className="animate-spin" /> : <RotateCcw size={10} />} 恢复作品
                </button>
              </div>
            </div>
          </Card>
        );
      })}
    </div>
  );
}
