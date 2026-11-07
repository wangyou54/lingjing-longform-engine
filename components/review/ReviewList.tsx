'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTransition } from 'react';
import { ArrowRight, CheckCircle2, ClipboardCheck, Loader2, RotateCcw } from 'lucide-react';
import { reviewChapterAction } from '@/lib/actions/write';
import { ConfirmButton } from '@/components/ui/Modal';
import { Badge, Card, EmptyState } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/Toast';
import { fmt, timeAgo } from '@/lib/utils';

export interface ReviewItem {
  id: number;
  idx: number;
  title: string;
  status: string;
  word_count: number;
  updated_at: string;
  preview: string;
  work_title: string;
  work_id: number;
}

export default function ReviewList({ items }: { items: ReviewItem[] }) {
  const [pending, start] = useTransition();
  const { toast } = useToast();
  const router = useRouter();

  const act = (id: number, decision: 'pass' | 'rework') =>
    start(async () => {
      const res = await reviewChapterAction(id, decision);
      if (!res.ok) {
        toast(res.error || '操作失败', 'error');
        return;
      }
      toast(decision === 'pass' ? '已定稿，记得回编辑器确认章节摘要' : '已打回，草稿已存档到版本历史', 'success');
      router.refresh();
    });

  if (!items.length) {
    return <EmptyState title="没有待审章节" desc="AI 初稿或手写草稿会出现在这里，通过即定稿，打回则回到待写并保留版本快照。" />;
  }

  return (
    <div className="space-y-3">
      {items.map((item) => (
        <Card key={item.id} className="!p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5 text-[9px] text-ink-400">
                <span>{item.work_title}</span>
                <span>·</span>
                <span>第 {item.idx} 章</span>
                <Badge tone="amber" className="!px-1.5 !py-0 !text-[8px]">{item.status === 'generated' ? 'AI 初稿' : '草稿'}</Badge>
              </div>
              <h3 className="mt-1 text-[15px] font-medium tracking-tight text-ink-900">{item.title}</h3>
            </div>
            <div className="flex items-center gap-2 text-right">
              <span className="num text-[10px] text-ink-500">{fmt(item.word_count)} 字</span>
              <span className="text-[9px] text-ink-400">{timeAgo(item.updated_at)}</span>
            </div>
          </div>

          <p className="mt-2.5 line-clamp-3 whitespace-pre-wrap rounded-xl bg-white/55 px-3 py-2.5 text-[11px] leading-[1.9] text-ink-500 hairline">
            {item.preview || '（正文为空）'}…
          </p>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <Link href={`/app/works/${item.work_id}/chapters/${item.id}`} className="flex items-center gap-1 text-[10.5px] text-ink-500 hover:text-ink-900">
              <ClipboardCheck size={11} /> 打开编辑器细看 <ArrowRight size={10} />
            </Link>
            <div className="flex flex-wrap items-center gap-2">
              <ConfirmButton
                className="btn-secondary !py-2 !text-[11px]"
                confirmText="确认打回？草稿会存档"
                title="打回这篇草稿？"
                desc="打回后草稿会存档，可在章节版本记录里找回并继续修改。"
                onConfirm={() => act(item.id, 'rework')}
              >
                <RotateCcw size={11} /> 打回重写
              </ConfirmButton>
              <button onClick={() => act(item.id, 'pass')} disabled={pending} className="btn-primary !py-2 !text-[11px]">
                {pending ? <Loader2 size={11} className="animate-spin" /> : <CheckCircle2 size={11} />} 通过并定稿
              </button>
            </div>
          </div>
        </Card>
      ))}
    </div>
  );
}
