'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { ChevronDown, FileText, Loader2, RotateCcw, Trash2 } from 'lucide-react';
import { purgeChapterTrash, restoreChapterFromTrash } from '@/lib/actions/work';
import { ConfirmButton } from '@/components/ui/Modal';
import { Badge, Card, EmptyState } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/Toast';
import { fmt, timeAgo } from '@/lib/utils';

export interface ChapterTrashItem {
  id: number;
  work_id: number;
  work_title: string;
  chapter_idx: number;
  title: string;
  excerpt: string;
  body_len: number;
  versions: number;
  summaries: number;
  created_at: string;
}

export default function ChapterTrashList({ items }: { items: ChapterTrashItem[] }) {
  const [pending, start] = useTransition();
  const [openId, setOpenId] = useState<number | null>(null);
  const { toast } = useToast();
  const router = useRouter();

  const restore = (id: number) =>
    start(async () => {
      const res = await restoreChapterFromTrash(id);
      if (res.ok) {
        toast('章节已恢复，正文与版本一起回来了', 'success');
        router.refresh();
      } else toast(res.error || '恢复失败', 'error');
    });

  const purge = (id: number) =>
    start(async () => {
      const res = await purgeChapterTrash(id);
      if (res.ok) {
        toast('快照已彻底删除', 'success');
        router.refresh();
      } else toast(res.error || '删除失败', 'error');
    });

  if (!items.length) {
    return <EmptyState title="没有已删除的章节" desc="删除章节时会先保存正文、版本、摘要与指派快照，这里可以找回；彻底删除才不可逆。" />;
  }

  return (
    <div className="space-y-3">
      {items.map((item) => {
        const open = openId === item.id;
        return (
          <Card key={item.id} className="!p-4">
            <div className="flex items-start gap-3">
              <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-white text-ink-400 hairline">
                <FileText size={14} strokeWidth={1.7} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="num text-[11px] text-ink-300">第 {item.chapter_idx} 章</span>
                  <h3 className="truncate text-[13px] font-medium text-ink-900">{item.title || '（无标题）'}</h3>
                  <Badge tone="default" className="!text-[11px]">{fmt(item.body_len)} 字</Badge>
                  {item.versions > 0 && <Badge tone="default" className="!text-[11px]">{item.versions} 个版本</Badge>}
                  {item.summaries > 0 && <Badge tone="default" className="!text-[11px]">{item.summaries} 条摘要</Badge>}
                </div>
                <p className="mt-1 text-[11px] text-ink-400">
                  <Link href={`/app/works/${item.work_id}?tab=overview`} className="hover:text-ink-700">
                    {item.work_title}
                  </Link>
                  {' · '}
                  {timeAgo(item.created_at)}删除
                </p>
                {open && (
                  <p className="mt-2 max-h-56 overflow-y-auto whitespace-pre-wrap rounded-lg bg-ink-900/[0.03] px-3 py-2 text-[11px] leading-relaxed text-ink-600">
                    {item.excerpt || '（快照里没有正文内容）'}
                    {item.body_len > item.excerpt.length && <span className="text-ink-300">…（预览截断，恢复后可看全文）</span>}
                  </p>
                )}
              </div>
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-ink-900/[0.05] pt-3">
              <button
                type="button"
                onClick={() => setOpenId(open ? null : item.id)}
                className="flex items-center gap-1 text-[11px] text-ink-400 transition hover:text-ink-800"
              >
                {open ? '收起预览' : '预览正文'}
                <ChevronDown size={11} className={open ? 'rotate-180 transition' : 'transition'} />
              </button>
              <div className="flex items-center gap-2">
                <ConfirmButton
                  className="btn-ghost !py-1.5 !text-[11px] !text-seal-600 hover:!bg-seal-50"
                  confirmText="确认彻底删除？正文与版本快照都会销毁"
                  onConfirm={() => purge(item.id)}
                >
                  <Trash2 size={10} /> 彻底删除
                </ConfirmButton>
                <button onClick={() => restore(item.id)} disabled={pending} className="btn-secondary !py-1.5 !text-[11px]">
                  {pending ? <Loader2 size={10} className="animate-spin" /> : <RotateCcw size={10} />} 恢复章节
                </button>
              </div>
            </div>
          </Card>
        );
      })}
    </div>
  );
}
