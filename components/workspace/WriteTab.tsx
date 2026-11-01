'use client';

import { Select } from '@/components/ui/Select';
import { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  PenLine,
  Plus,
  Sparkles,
  Database,
  ClipboardCheck,
  ArrowRight,
  Filter,
  CheckCircle2,
  Clock3,
  FileText,
} from 'lucide-react';
import type { WorkspaceData } from '@/lib/workspace';
import { appendChapters } from '@/lib/actions/work';
import { Badge, Card, EmptyState, PageHeader, Progress, SectionHeading } from '@/components/ui/primitives';
import { useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useToast } from '@/components/ui/Toast';
import { cn, fmt, timeAgo } from '@/lib/utils';

const STATUS: Record<string, { label: string; tone: 'default' | 'green' | 'amber' | 'ink' }> = {
  empty: { label: '待写', tone: 'default' },
  draft: { label: '草稿', tone: 'default' },
  generated: { label: 'AI 初稿', tone: 'amber' },
  review: { label: '审阅中', tone: 'amber' },
  final: { label: '已定稿', tone: 'green' },
};

export default function WriteTab({ data }: { data: WorkspaceData }) {
  const { work, chapters, volumes, summaries, memoryPreview } = data;
  const [filter, setFilter] = useState<'all' | 'todo' | 'done'>('all');
  const [volumeId, setVolumeId] = useState<number | 'all'>('all');
  const { toast } = useToast();
  const router = useRouter();
  const [pending, start] = useTransition();

  const filtered = useMemo(() => {
    return chapters.filter((c) => {
      if (volumeId !== 'all' && c.volume_id !== volumeId) return false;
      if (filter === 'todo' && c.status === 'final') return false;
      if (filter === 'done' && c.status !== 'final') return false;
      return true;
    });
  }, [chapters, filter, volumeId]);

  const latest = [...chapters].sort((a, b) => b.idx - a.idx)[0];
  const confirmedThisChapter = (id: number) => summaries.some((s) => s.chapter_id === id && s.confirmed === 1);

  return (
    <div>
      <PageHeader
        eyebrow="Writing desk"
        title="写作台"
        desc="每章都从同一套记忆里出发。生成初稿不覆盖定稿；确认摘要后，记忆库才开始承接下一章。"
        actions={
          <>
            {latest && (
              <button
                onClick={() => {
                  start(async () => {
                    const vol = volumes.find((v) => v.id === latest.volume_id);
                    if (!vol) return;
                    const res = await appendChapters(work.id, vol.id, 2);
                    if (res.ok) {
                      toast('已新增 2 章', 'success');
                      router.refresh();
                    }
                  });
                }}
                disabled={pending}
                className="btn-secondary"
              >
                <Plus size={13} /> 新增章节
              </button>
            )}
            {latest && (
              <Link href={`/app/works/${work.id}/chapters/${latest.id}`} className="btn-primary">
                <PenLine size={13} /> 打开最后一章
              </Link>
            )}
          </>
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1 rounded-full p-1 glass">
          {[
            ['all', '全部'],
            ['todo', '未定稿'],
            ['done', '已定稿'],
          ].map(([key, label]) => (
            <button
              key={key}
              onClick={() => setFilter(key as any)}
              className={cn(
                'rounded-full px-3 py-1.5 text-[11px] transition',
                filter === key ? 'bg-ink-900 text-white' : 'text-ink-500 hover:text-ink-800'
              )}
            >
              {label}
            </button>
          ))}
        </div>
        <Select
          className="!w-auto !py-1.5 !text-[11px]"
          value={String(volumeId)}
          onChange={(v) => setVolumeId(v === 'all' ? 'all' : Number(v))}
          menuWidth={200}
          ariaLabel="筛选卷"
          options={[
            { value: 'all', label: '全部卷' },
            ...volumes.map((v) => ({ value: String(v.id), label: v.title })),
          ]}
        />
        <div className="ml-auto flex items-center gap-1 text-[10px] text-ink-400">
          <Filter size={11} /> {filtered.length} 章
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
        <div className="grid gap-2.5 sm:grid-cols-2">
          {filtered.map((ch) => {
            const st = STATUS[ch.status] || STATUS.empty;
            const confirmed = confirmedThisChapter(ch.id);
            return (
              <Link
                key={ch.id}
                href={`/app/works/${work.id}/chapters/${ch.id}`}
                className="group card p-4 transition duration-300 hover:-translate-y-0.5 hover:shadow-lift"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="num flex h-6 w-6 items-center justify-center rounded-lg bg-ink-900/[0.05] text-[9.5px] text-ink-500">{ch.idx}</span>
                    <div>
                      <p className="text-[12.5px] font-medium text-ink-900">{ch.title}</p>
                      <p className="mt-0.5 text-[9px] text-ink-400">{volumes.find((v) => v.id === ch.volume_id)?.title}</p>
                    </div>
                  </div>
                  <Badge tone={st.tone}>{st.label}</Badge>
                </div>
                <p className="mt-2.5 line-clamp-2 min-h-[30px] text-[10.5px] leading-relaxed text-ink-500">{ch.task_card || '任务卡为空，去大纲补一行。'}</p>
                <div className="mt-3">
                  <div className="mb-1 flex items-center justify-between text-[9px] text-ink-400">
                    <span>{ch.rhythm} · {ch.hook_type || '无'}钩</span>
                    <span className="num">{fmt(ch.word_count)} / {work.chapter_words} 字</span>
                  </div>
                  <Progress value={ch.word_count} max={work.chapter_words} tone={ch.word_count >= work.chapter_words * 0.8 ? 'jade' : 'dark'} />
                </div>
                <div className="mt-2.5 flex items-center justify-between">
                  <div className="flex items-center gap-2 text-[9px]">
                    <span className={cn('flex items-center gap-1', confirmed ? 'text-jade-600' : 'text-ink-400')}>
                      <ClipboardCheck size={10} /> {confirmed ? '摘要已回写' : '摘要未确认'}
                    </span>
                    <span className="text-ink-300">·</span>
                    <span className="text-ink-400">更新 {timeAgo(ch.updated_at)}</span>
                  </div>
                  <ArrowRight size={13} className="text-ink-300 transition group-hover:translate-x-0.5 group-hover:text-ink-700" />
                </div>
              </Link>
            );
          })}
          {!filtered.length && (
            <EmptyState
              className="sm:col-span-2"
              icon={<FileText size={18} />}
              title="这个筛选下没有章节"
              desc="换个卷或筛选条件，或在大纲里新增章节。"
            />
          )}
        </div>

        <aside className="space-y-4">
          <Card>
            <SectionHeading title="这一章的上下文" desc={memoryPreview.chapter ? `第 ${memoryPreview.chapter.idx} 章《${memoryPreview.chapter.title}》` : '尚未选择章节'} />
            <div className="space-y-1.5">
              {[
                { label: '本章大纲', value: memoryPreview.chapter?.task_card ? '已就绪' : '缺失', ok: !!memoryPreview.chapter?.task_card, icon: Database },
                { label: '出场人物卡', value: `${memoryPreview.characters.length} 张`, ok: true, icon: PenLine },
                { label: '相关规则', value: `${memoryPreview.rules} 条`, ok: true, icon: Database },
                { label: '近三章摘要', value: `${memoryPreview.summaries} 条`, ok: memoryPreview.summaries > 0, icon: ClipboardCheck },
                { label: '上一章结尾', value: memoryPreview.summaries ? '已带入' : '开篇章节', ok: true, icon: Clock3 },
                { label: '风格样本', value: data.styles.length ? `${data.styles.length} 份` : '未设置', ok: data.styles.length > 0, icon: Sparkles },
              ].map((item) => (
                <div key={item.label} className="flex items-center gap-2 rounded-lg bg-white/50 px-2.5 py-2 text-[10px] hairline">
                  <item.icon size={11} className="text-ink-400" />
                  <span className="flex-1 text-ink-600">{item.label}</span>
                  <span className="text-ink-400">{item.value}</span>
                  {item.ok ? <CheckCircle2 size={10} className="text-jade-500" /> : <span className="h-1 w-1 rounded-full bg-seal-400" />}
                </div>
              ))}
            </div>
            <p className="mt-2 text-[9px] leading-relaxed text-ink-400">
              六步循环：调大纲 → 调记忆 → 写提示词 → 生成初稿 → 人工修改 → 更新记忆。前两步由系统自动完成。
            </p>
            {memoryPreview.chapter && (
              <Link href={`/app/works/${work.id}/chapters/${memoryPreview.chapter.id}`} className="btn-primary mt-3 w-full !py-2 !text-[11px]">
                进入本章写作 <ArrowRight size={12} />
              </Link>
            )}
          </Card>

          <Card>
            <SectionHeading title="最近回写" desc="摘要确认后，事件、状态与伏笔各自归位。" />
            <div className="space-y-2">
              {summaries.slice(-4).reverse().map((s) => (
                <div key={s.id} className="rounded-lg bg-white/50 p-2.5 hairline">
                  <div className="flex items-center justify-between text-[9px]">
                    <span className="text-ink-400">第 {s.chapter_idx} 章 · {s.chapter_title}</span>
                    <span className={cn(s.confirmed ? 'text-jade-600' : 'text-[#a07a20]')}>{s.confirmed ? '已确认' : '待审'}</span>
                  </div>
                  <p className="mt-1 line-clamp-2 text-[10px] leading-relaxed text-ink-600">{s.core_event}</p>
                </div>
              ))}
              {!summaries.length && <p className="text-[10.5px] text-ink-400">还没有摘要记录。</p>}
            </div>
          </Card>

          <Card className="!bg-ink-900 !text-white">
            <div className="flex items-center gap-2">
              <Sparkles size={14} className="text-white/60" />
              <p className="text-[12px] font-medium">定稿不是终点</p>
            </div>
            <p className="mt-2 text-[10.5px] leading-relaxed text-white/55">
              本章定稿后必须生成并确认摘要。系统把它设为必经节点，从流程上杜绝“忘记更新记忆库”。
            </p>
            <Link href={`/app/works/${work.id}?tab=quality`} className="mt-3 flex items-center justify-between rounded-xl bg-white/[0.06] px-3 py-2 text-[10.5px] text-white/70 hover:bg-white/10">
              打开通病防控中心 <ArrowRight size={11} />
            </Link>
          </Card>
        </aside>
      </div>
    </div>
  );
}
