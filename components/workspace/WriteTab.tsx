'use client';

import { Select } from '@/components/ui/Select';
import { ChipGroup } from '@/components/ui/ChipGroup';
import { useMemo, useState, useEffect } from 'react';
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
import { Tilt3D } from '@/components/ui/Tilt3D';
import { FlightLaunch } from './FlightLaunch';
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

/** 标题里自带「第N章」时不要再拼一遍 */
function chapterName(title: string) {
  return title.replace(/^第\s*\d+\s*章[\s·:：.-]*/, '').trim() || title;
}

/** 六步循环流水线：节点依次点亮，光点沿轨流动（前两步由系统自动完成，用空心点区分） */
const PIPE_STEPS: Array<{ label: string; auto?: boolean }> = [
  { label: '调大纲', auto: true },
  { label: '调记忆', auto: true },
  { label: '写提示词', auto: true },
  { label: '生成初稿' },
  { label: '人工修改' },
  { label: '更新记忆' },
];

function LoopPipeline() {
  return (
    <div className="loop-pipe" role="img" aria-label="六步循环：调大纲、调记忆、写提示词、生成初稿、人工修改、更新记忆">
      <span className="rail" aria-hidden />
      <span className="runner" aria-hidden />
      <span className="runner r2" aria-hidden />
      {PIPE_STEPS.map((s, i) => (
        <span key={s.label} className="node" style={{ ['--i' as string]: String(i) }}>
          <span className="dot" style={s.auto ? { background: '#8cc4ae' } : undefined} aria-hidden />
          <span className="lb">{s.label}</span>
        </span>
      ))}
    </div>
  );
}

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

  // 300+ 章的长篇不能一次性铺满 DOM：按批展开，筛选变化时回到第一批
  const PAGE = 40;
  const [visible, setVisible] = useState(PAGE);
  useEffect(() => {
    setVisible(PAGE);
  }, [filter, volumeId]);

  const latest = [...chapters].sort((a, b) => b.idx - a.idx)[0];
  const confirmedThisChapter = (id: number) => summaries.some((s) => s.chapter_id === id && s.confirmed === 1);
  const scopeChapters = volumeId === 'all' ? chapters : chapters.filter((c) => c.volume_id === volumeId);
  const allFinal = scopeChapters.length > 0 && scopeChapters.every((c) => c.status === 'final');

  // 按卷分组，卷头承载「哪一卷 / 写了多少 / 定稿几章」，章节卡片不再各自重复卷名
  const shown = filtered.slice(0, visible);
  const groups = volumes
    .map((v) => {
      const list = shown.filter((c) => c.volume_id === v.id);
      const all = chapters.filter((c) => c.volume_id === v.id);
      return {
        id: v.id,
        idx: v.idx,
        title: v.title,
        target: v.target_words || 0,
        list,
        total: all.length,
        final: all.filter((c) => c.status === 'final').length,
        words: all.reduce((sum, c) => sum + (c.word_count || 0), 0),
      };
    })
    .filter((g) => g.list.length);
  const loose = shown.filter((c) => !volumes.some((v) => v.id === c.volume_id));

  function renderCard(ch: (typeof chapters)[number]) {
    const st = STATUS[ch.status] || STATUS.empty;
    const confirmed = confirmedThisChapter(ch.id);
    return (
      <Tilt3D key={ch.id} className="h-full" max={5}>
        <Link href={`/app/works/${work.id}/chapters/${ch.id}`} className="group card card-hover flex h-full flex-col p-3.5">
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <span className="num flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-ink-900/[0.05] text-[9.5px] text-ink-500">{ch.idx}</span>
              <p className="min-w-0 truncate text-[12.5px] font-medium text-ink-900" title={ch.title}>{chapterName(ch.title)}</p>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <span className="num text-[9px] text-ink-400" title={`目标 ${work.chapter_words} 字`}>{fmt(ch.word_count)}/{fmt(work.chapter_words)}</span>
              <Badge tone={st.tone} className={cn('!px-2 !py-0.5 !text-[8.5px]', st.tone === 'green' && 'ch-glow-final', st.tone === 'amber' && 'ch-glow-amber')}>{st.label}</Badge>
            </div>
          </div>
          <p className="mt-2 line-clamp-2 min-h-[30px] text-[10.5px] leading-relaxed text-ink-500" title={ch.task_card || ''}>{ch.task_card || '任务卡为空，去大纲补一行。'}</p>
          <div className="mt-auto pt-2.5">
            <div className="mb-1 flex items-center justify-between text-[9px] text-ink-400">
              <span className="truncate">{ch.rhythm} · {ch.hook_type || '无'}钩</span>
              {ch.word_count > 0 && ch.word_count >= work.chapter_words * 0.8 && <span className="shrink-0 text-jade-600">已达标</span>}
            </div>
            <Progress value={ch.word_count} max={work.chapter_words} tone={ch.word_count >= work.chapter_words * 0.8 ? 'jade' : 'dark'} />
          </div>
          <div className="mt-2 flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5 text-[9px]">
              <span className={cn('flex shrink-0 items-center gap-1', confirmed ? 'text-jade-600' : 'text-ink-400')}>
                <ClipboardCheck size={10} /> {confirmed ? '摘要已回写' : '摘要未确认'}
              </span>
              <span className="text-ink-300">·</span>
              <span className="truncate text-ink-400">更新 {timeAgo(ch.updated_at)}</span>
            </div>
            <ArrowRight size={13} className="shrink-0 text-ink-300 transition group-hover:translate-x-0.5 group-hover:text-ink-700" />
          </div>
        </Link>
      </Tilt3D>
    );
  }

  const emptyProps = !volumes.length
    ? {
        icon: <FileText size={18} />,
        title: '还没有卷',
        desc: '先去大纲规划建第一卷，或让 AI 按全书规划一次补全卷结构。',
        action: <Link href={`/app/works/${work.id}?tab=outline`} className="btn-secondary !py-2 !text-[11px]">去大纲规划 <ArrowRight size={11} /></Link>,
      }
    : !chapters.length
      ? {
          icon: <FileText size={18} />,
          title: '这一卷还没有章节',
          desc: '在大纲里给本卷添加章节，或使用「AI 拆章」按卷目标自动拆。',
          action: <Link href={`/app/works/${work.id}?tab=outline`} className="btn-secondary !py-2 !text-[11px]">去添加章节 <ArrowRight size={11} /></Link>,
        }
      : allFinal
        ? {
            icon: <CheckCircle2 size={18} />,
            title: '这一卷已全部定稿',
            desc: '可以去做一次卷末全量审查，或切到下一卷继续写。',
            action: <Link href={`/app/works/${work.id}?tab=quality`} className="btn-secondary !py-2 !text-[11px]">去质量防线 <ArrowRight size={11} /></Link>,
          }
        : {
            icon: <FileText size={18} />,
            title: '这个筛选下没有章节',
            desc: '换个卷或筛选条件；也可能这一批还没展开。',
          };

  return (
    <div>
      <PageHeader
        eyebrow="Writing desk"
        title="写作台"
        desc="每章都从同一套记忆里出发。生成初稿不覆盖定稿；确认摘要后，记忆库才开始承接下一章。"
        actions={
          <>
            <FlightLaunch
              workId={work.id}
              workTitle={work.title}
              genre={work.genre}
              chapters={chapters.map((c) => ({ id: c.id, idx: c.idx, title: c.title, status: c.status, words: c.word_count || 0 }))}
            />
            {latest && (
              <Link href={`/app/works/${work.id}?tab=outline#batch-generate`} className="btn-ghost whitespace-nowrap">
                <Sparkles size={13} /> 批量生成
              </Link>
            )}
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
                className="btn-secondary whitespace-nowrap"
              >
                <Plus size={13} /> 新增章节
              </button>
            )}
            {latest && (
              <Link href={`/app/works/${work.id}/chapters/${latest.id}`} className="btn-primary whitespace-nowrap">
                <PenLine size={13} /> {latest.word_count > 0 ? '继续写' : '写新一章'} · 第 {latest.idx} 章
              </Link>
            )}
          </>
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <ChipGroup
          ariaLabel="章节状态筛选"
          className="rounded-full p-1 glass"
          value={filter}
          onChange={(v) => setFilter(v as typeof filter)}
          options={[
            { value: 'all', label: '全部' },
            { value: 'todo', label: '未定稿' },
            { value: 'done', label: '已定稿' },
          ]}
        />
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
        <div className="ml-auto flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] text-ink-400">
          <span className="flex items-center gap-1"><Filter size={11} /> {filtered.length} 章</span>
          {filtered.length > PAGE && (
            <span className="num rounded-full bg-ink-900/[0.04] px-2 py-0.5 text-[9px] text-ink-500" title="筛选变化后会从第 1 批重新开始">
              已展开 {Math.min(visible, filtered.length)} / {filtered.length} · 每批 {PAGE} 章
            </span>
          )}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
        <div className="space-y-5">
          {groups.map((g) => (
            <section key={g.id}>
              <div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1 px-1">
                <span className="num text-[9px] text-ink-300">卷 {g.idx}</span>
                <p className="min-w-0 truncate text-[11px] font-medium text-ink-700" title={g.title}>{chapterName(g.title)}</p>
                <span className="num shrink-0 text-[9px] text-ink-400">{g.final}/{g.total} 定稿</span>
                <div className="ml-auto flex items-center gap-2 text-[9px] text-ink-400">
                  <span className="num">本卷 {fmt(g.words)}{g.target ? ` / ${fmt(g.target)}` : ''} 字</span>
                  {g.target > 0 && <Progress className="!w-16" value={g.words} max={g.target} tone={g.words >= g.target * 0.8 ? 'jade' : 'dark'} />}
                </div>
              </div>
              <div className="stagger grid gap-2.5 sm:grid-cols-2">
                {g.list.map((ch) => renderCard(ch))}
              </div>
            </section>
          ))}
          {loose.length > 0 && (
            <section>
              <div className="mb-2 px-1 text-[9px] text-ink-400">未分卷章节</div>
              <div className="stagger grid gap-2.5 sm:grid-cols-2">{loose.map((ch) => renderCard(ch))}</div>
            </section>
          )}
          {filtered.length > visible && (
            <button
              type="button"
              onClick={() => setVisible((v) => v + PAGE)}
              className="card-flat w-full p-3 text-[11px] text-ink-500 transition hover:border-ink-900/20 hover:text-ink-800"
            >
              已显示 {visible} / {filtered.length} 章 · 展开剩余 {filtered.length - visible} 章
            </button>
          )}
          {!filtered.length && <EmptyState {...emptyProps} />}
        </div>

        <aside className="space-y-4">
          <Card>
            <SectionHeading title="这一章的上下文" desc={memoryPreview.chapter ? `第 ${memoryPreview.chapter.idx} 章《${memoryPreview.chapter.title}》` : '尚未选择章节'} />
            <div className="stagger space-y-1.5">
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
            <p className="mt-3 text-[9px] leading-relaxed text-ink-400">
              前两步由系统自动完成，人在第三步之后介入。每写一章都走完同一圈：
            </p>
            <div className="mt-2">
              <LoopPipeline />
            </div>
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
