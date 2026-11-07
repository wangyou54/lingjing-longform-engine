'use client';

import { useEffect, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { Badge } from '@/components/ui/primitives';
import { Modal } from '@/components/ui/Modal';
import { WorkCover } from '@/components/ui/WorkCover';
import { cn, coverStyle, fmt } from '@/lib/utils';
import { wordLabel } from '@/lib/plan';
import type { Work } from '@/lib/types';

const EXPAND_KEY = 'lj-work-hero-expanded';

const STATUS: Record<string, { label: string; tone: 'default' | 'green' | 'amber' | 'ink' }> = {
  writing: { label: '连载中', tone: 'green' },
  paused: { label: '暂停更新', tone: 'default' },
  finished: { label: '已完结', tone: 'ink' },
  archived: { label: '已归档', tone: 'amber' },
};

/**
 * 窄屏作品头部：默认压成一条信息条（封面缩略图 + 书名/状态 + 字数进度），
 * 把首屏让给当前 Tab 的内容；展开状态记在本机，桌面端不渲染这个组件。
 */
export default function WorkMobileHeader({
  work,
  stats,
  charactersCount,
  plan,
}: {
  work: Pick<Work, 'id' | 'title' | 'genre' | 'status' | 'platform' | 'pov' | 'tone' | 'chapter_words' | 'synopsis' | 'cover_style' | 'cover_url'>;
  stats: { finalChapters: number; totalChapters: number; totalWords: number };
  charactersCount: number;
  plan: { totalWords: number; totalChapters: number; volumes: number };
}) {
  const [expanded, setExpanded] = useState(false);
  const [coverOpen, setCoverOpen] = useState(false);
  const c = coverStyle(work.cover_style);
  const st = STATUS[work.status] || { label: work.status, tone: 'default' as const };
  const pct = plan.totalWords > 0 ? Math.min(100, Math.round((stats.totalWords / plan.totalWords) * 100)) : 0;

  useEffect(() => {
    try {
      setExpanded(localStorage.getItem(EXPAND_KEY) === '1');
    } catch {
      // 本地存储不可用时保持收起
    }
  }, []);

  const toggle = () => {
    setExpanded((v) => {
      try {
        localStorage.setItem(EXPAND_KEY, v ? '0' : '1');
      } catch {
        // 忽略存储失败
      }
      return !v;
    });
  };

  return (
    <div className="lg:hidden">
      <section className="flex items-center gap-2.5 rounded-2xl bg-white/60 p-2.5 hairline">
        <button
          type="button"
          onClick={() => setCoverOpen(true)}
          aria-label="查看封面大图"
          className="shrink-0 rounded-[5px] transition active:scale-[0.97]"
        >
          <WorkCover
            coverUrl={work.cover_url}
            title={work.title}
            className="flex h-[54px] w-[40px] flex-col justify-between overflow-hidden rounded-[5px] p-1.5 shadow-sm"
            style={{ background: `linear-gradient(155deg, ${c.from}, ${c.to})` }}
          >
            <span className="text-[5.5px] uppercase tracking-[0.14em]" style={{ color: c.ink, opacity: 0.55 }}>
              {work.genre}
            </span>
            <span className="line-clamp-2 font-serif text-[8px] font-medium leading-[1.25]" style={{ color: c.ink }}>
              {work.title}
            </span>
          </WorkCover>
        </button>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <p className="truncate text-[15.5px] font-normal tracking-[-0.02em] text-ink-900">{work.title}</p>
            <Badge tone={st.tone} className="!shrink-0 !px-1.5 !py-0 !text-[9px]">
              {st.label}
            </Badge>
            <Badge tone="default" className="!shrink-0 !px-1.5 !py-0 !text-[9px]">
              {work.genre}
            </Badge>
          </div>
          <p className="mt-1 truncate text-[10.5px] text-ink-400">
            <span className="num">{stats.finalChapters}/{stats.totalChapters}</span> 章定稿 · 已写{' '}
            <span className="num">{fmt(stats.totalWords)}</span> / {wordLabel(plan.totalWords)}字
          </p>
          <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-ink-900/[0.07]">
            <div className="h-full rounded-full bg-jade-500" style={{ width: `${pct}%` }} />
          </div>
        </div>

        <button
          type="button"
          onClick={toggle}
          aria-expanded={expanded}
          className="flex shrink-0 items-center gap-0.5 rounded-full px-2 py-1.5 text-[10.5px] text-ink-500 transition hover:bg-white/70 hover:text-ink-800"
        >
          {expanded ? '收起' : '详情'}
          <ChevronDown size={12} className={cn('transition', expanded && 'rotate-180')} />
        </button>
      </section>

      {expanded && (
        <div className="mt-2 rounded-2xl bg-white/55 p-3 hairline">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-ink-400">
            <span>{work.platform}</span>
            <span>·</span>
            <span>{work.pov}</span>
            <span>·</span>
            <span>{work.tone}</span>
            <span>·</span>
            <span>每章约 {work.chapter_words} 字</span>
            <span>·</span>
            <span>全书 {wordLabel(plan.totalWords)}字 · 预计 {plan.totalChapters} 章 / {plan.volumes} 卷</span>
          </div>
          <p className="mt-2 text-[11.5px] leading-relaxed text-ink-500">
            {work.synopsis || '还没有写梗概。建议先补上四要素，后续每次生成都会带入。'}
          </p>
          <div className="mt-2.5 grid grid-cols-3 gap-2 rounded-xl bg-white/60 p-2 text-center hairline">
            <div>
              <p className="num text-[15px] font-light text-ink-900">{stats.finalChapters} / {stats.totalChapters}</p>
              <p className="mt-0.5 text-[9.5px] text-ink-400">章定稿</p>
            </div>
            <div>
              <p className="num text-[15px] font-light text-ink-900">{fmt(stats.totalWords)}</p>
              <p className="mt-0.5 text-[9.5px] text-ink-400">已写 / 目标 {wordLabel(plan.totalWords)}</p>
            </div>
            <div>
              <p className="num text-[15px] font-light text-ink-900">{charactersCount}</p>
              <p className="mt-0.5 text-[9.5px] text-ink-400">人物卡</p>
            </div>
          </div>
        </div>
      )}

      <Modal
        open={coverOpen}
        onClose={() => setCoverOpen(false)}
        title={work.title}
        desc={`${work.genre} · ${st.label}`}
        width="max-w-xs"
      >
        <div className="flex justify-center py-2">
          <WorkCover
            coverUrl={work.cover_url}
            title={work.title}
            className="flex h-[300px] w-[214px] flex-col justify-between overflow-hidden rounded-xl p-4 shadow-md"
            style={{ background: `linear-gradient(155deg, ${c.from}, ${c.to})` }}
          >
            <span className="text-[8px] uppercase tracking-[0.18em]" style={{ color: c.ink, opacity: 0.55 }}>
              {work.genre}
            </span>
            <span className="font-serif text-[24px] font-medium leading-[1.3]" style={{ color: c.ink }}>
              {work.title}
            </span>
            <span className="h-[3px] w-7 rounded-full" style={{ background: c.accent, opacity: 0.8 }} />
          </WorkCover>
        </div>
      </Modal>
    </div>
  );
}
