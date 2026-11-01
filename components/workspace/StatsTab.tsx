import Link from 'next/link';
import { BarChart3, CalendarDays, ChevronRight, FileText, Flame, History, Info, Target, TrendingUp } from 'lucide-react';
import type { WorkspaceData } from '@/lib/workspace';
import { Badge, Card, SectionHeading } from '@/components/ui/primitives';
import { cn, countWords, fmt } from '@/lib/utils';

export default function StatsTab({ data }: { data: WorkspaceData }) {
  const { work, chapters, writingStats: stats } = data;
  const max = Math.max(1, ...stats.days.map((d) => d.words));
  const latestChapters = chapters.slice().sort((a, b) => b.idx - a.idx);

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
      <div className="space-y-4">
        <Card>
          <SectionHeading
            title="近 14 日写作量"
            desc="按章节版本的净增字数统计。重写和回滚只计正增长，不用“版本总字数”充数。"
            action={<Badge tone={stats.todayWords > 0 ? 'green' : 'default'}>{stats.todayWords > 0 ? `今日 ${fmt(stats.todayWords)} 字` : '今日还没动笔'}</Badge>}
          />
          <div className="rounded-2xl bg-white/55 p-4 hairline">
            <div className="relative h-[190px]">
              <div className="pointer-events-none absolute inset-0 flex flex-col justify-between">
                {[0, 1, 2, 3].map((line) => (
                  <div key={line} className="border-t border-ink-900/[0.05]" />
                ))}
              </div>
              <div className="relative flex h-full items-end gap-1.5 sm:gap-2.5">
                {stats.days.map((day) => {
                  const height = day.words ? Math.max(6, Math.round((day.words / max) * 100)) : 0;
                  const today = day.date === stats.days[stats.days.length - 1].date;
                  return (
                    <div key={day.date} className="group flex min-w-0 flex-1 flex-col items-center justify-end gap-1.5">
                      <span className={cn('num text-[8.5px] transition', today ? 'text-ink-700' : 'text-ink-400 opacity-0 group-hover:opacity-100')}>
                        {day.words ? fmt(day.words) : ''}
                      </span>
                      <div
                        title={`${day.label} · ${fmt(day.words)} 字`}
                        className={cn('w-full rounded-t-[5px] transition-all duration-500', today ? 'bg-ink-900' : day.words ? 'bg-jade-400/80 group-hover:bg-jade-500' : 'bg-ink-900/[0.035]')}
                        style={{ height: `${height}%`, minHeight: day.words ? 6 : 2 }}
                      />
                    </div>
                  );
                })}
              </div>
            </div>
            <div className="mt-2 flex gap-1.5 border-t border-ink-900/[0.06] pt-2 sm:gap-2.5">
              {stats.days.map((day, i) => (
                <div key={day.date} className="min-w-0 flex-1 text-center text-[7.5px] text-ink-400">
                  {i % 2 === 0 || i === stats.days.length - 1 ? day.label.replace('月', '/').replace('日', '') : ''}
                </div>
              ))}
            </div>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            {[
              ['累计字数', fmt(stats.totalWords), '字', FileText],
              ['章节完成', `${stats.finalChapters} / ${stats.totalChapters}`, '章', Target],
              ['平均章字数', fmt(stats.avgWords), '字', TrendingUp],
              ['版本快照', fmt(stats.versions), '份', History],
            ].map(([label, value, unit, Icon]: any) => (
              <div key={label} className="rounded-xl bg-white/55 px-3 py-3 hairline">
                <div className="flex items-center justify-between text-ink-400">
                  <span className="text-[9px]">{label}</span>
                  <Icon size={11} />
                </div>
                <p className="num mt-1.5 text-[19px] font-light text-ink-900">
                  {value}
                  <span className="ml-1 text-[9px] font-normal text-ink-400">{unit}</span>
                </p>
              </div>
            ))}
          </div>
        </Card>

        <Card className="!p-0">
          <div className="flex items-center justify-between border-b border-ink-900/[0.06] px-5 py-4">
            <div>
              <h2 className="text-[15px] font-semibold text-ink-900">章节字数</h2>
              <p className="mt-0.5 text-[10.5px] text-ink-400">定稿优先，未定稿按当前草稿统计。</p>
            </div>
            <Link href={`/app/works/${work.id}?tab=outline`} className="text-[10.5px] text-ink-400 hover:text-ink-800">
              调整大纲 <ChevronRight size={11} className="inline" />
            </Link>
          </div>
          <div className="max-h-[420px] divide-y divide-ink-900/[0.05] overflow-y-auto">
            {latestChapters.map((chapter) => {
              // word_count 由保存时用 countWords 写入，与旧版直接数字符一致；body_chars 仅作兜底
              const words = chapter.word_count || chapter.body_chars || 0;
              const pct = Math.min(100, Math.round((words / Math.max(1, work.chapter_words)) * 100));
              return (
                <Link
                  key={chapter.id}
                  href={`/app/works/${work.id}/chapters/${chapter.id}`}
                  className="flex items-center gap-3 px-5 py-3 transition hover:bg-ink-900/[0.02]"
                >
                  <span className="num w-7 shrink-0 text-[10px] text-ink-400">{String(chapter.idx).padStart(2, '0')}</span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[11.5px] text-ink-700">{chapter.title}</p>
                    <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-ink-900/[0.06]">
                      <div className={cn('h-full rounded-full', chapter.status === 'final' ? 'bg-ink-900' : 'bg-jade-400')} style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                  <span className="num shrink-0 text-[10px] text-ink-500">{fmt(words)} 字</span>
                  <Badge tone={chapter.status === 'final' ? 'green' : words ? 'amber' : 'default'} className="!px-2 !py-0.5 !text-[8px]">
                    {chapter.status === 'final' ? '定稿' : words ? '草稿' : '待写'}
                  </Badge>
                </Link>
              );
            })}
            {!latestChapters.length && <p className="px-5 py-10 text-center text-[11px] text-ink-400">还没有章节。</p>}
          </div>
        </Card>
      </div>

      <aside className="space-y-4">
        <Card>
          <SectionHeading title="写作节奏" desc="只统计最近 14 天有净增字数的日子。" />
          <div className="grid grid-cols-2 gap-2">
            {[
              ['今日字数', fmt(stats.todayWords), '字', CalendarDays],
              ['本周字数', fmt(stats.weekWords), '字', TrendingUp],
              ['连续写作', `${stats.streak}`, '天', Flame],
              ['活跃天数', `${stats.activeDays} / 14`, '天', BarChart3],
            ].map(([label, value, unit, Icon]: any) => (
              <div key={label} className="rounded-xl bg-white/55 px-3 py-3 hairline">
                <div className="flex items-center justify-between text-ink-400">
                  <span className="text-[9px]">{label}</span>
                  <Icon size={11} />
                </div>
                <p className="num mt-1 text-[18px] font-light text-ink-900">
                  {value}
                  <span className="ml-1 text-[8.5px] font-normal text-ink-400">{unit}</span>
                </p>
              </div>
            ))}
          </div>
          <div className="mt-3 flex items-center gap-2 rounded-xl bg-ink-900 px-3 py-2.5 text-white">
            <Flame size={12} className="shrink-0 text-white/60" />
            <p className="text-[10px] leading-relaxed text-white/70">
              单日最高 <span className="num text-white">{fmt(stats.bestDay)}</span> 字 ·{' '}
              {stats.streak >= 3 ? '节奏已经稳住了' : '连续三天就能形成节奏'}
            </p>
          </div>
        </Card>

        <Card>
          <h3 className="section-title">统计口径</h3>
          <div className="mt-2.5 space-y-2 text-[10px] leading-relaxed text-ink-500">
            <p className="flex gap-2">
              <Info size={11} className="mt-0.5 shrink-0 text-ink-400" />
              字数取章节当前正文：有定稿用定稿，没有则用草稿。空章不计入平均章字数。
            </p>
            <p className="flex gap-2">
              <History size={11} className="mt-0.5 shrink-0 text-ink-400" />
              日增来自版本历史的正向差值；手动改稿若未产生版本，不会凭空记到某一天。
            </p>
            <p className="flex gap-2">
              <BarChart3 size={11} className="mt-0.5 shrink-0 text-ink-400" />
              连续写作从今天向前数，今天没有净增字数则记为 0。
            </p>
          </div>
          <Link href={`/app/works/${work.id}?tab=quality`} className="btn-secondary mt-3 w-full !py-2 !text-[10.5px]">
            查看质量防线 <ChevronRight size={11} />
          </Link>
        </Card>
      </aside>
    </div>
  );
}
