'use client';

import { useMemo, useState } from 'react';
import { Activity, Clock3 } from 'lucide-react';
import type { CharacterState } from '@/lib/types';
import type { WorkspaceData } from '@/lib/workspace';
import { Card, EmptyState, SectionHeading } from '@/components/ui/primitives';
import { ChipGroup } from '@/components/ui/ChipGroup';
import { cn, timeAgo } from '@/lib/utils';

/** 把连续的章号压成区间：3,4,5,8 → 3–5、8 */
function compressRanges(nums: number[]): string {
  if (!nums.length) return '';
  const sorted = [...nums].sort((a, b) => a - b);
  const parts: string[] = [];
  let start = sorted[0];
  let prev = sorted[0];
  for (let i = 1; i <= sorted.length; i++) {
    const cur = sorted[i];
    if (cur === prev + 1) {
      prev = cur;
      continue;
    }
    parts.push(start === prev ? `${start}` : `${start}–${prev}`);
    start = cur;
    prev = cur;
  }
  return parts.join('、');
}

/**
 * 人物弧线时间轴：以章节为横轴展示角色状态记录。
 * 没有记录的章节不会留空，而是用虚线格标注并汇总成区间，避免读者误以为「角色这一章没变化」。
 */
export default function CharacterArcTimeline({ data }: { data: WorkspaceData }) {
  const characters = data.characters;
  const chapters = useMemo(() => [...data.chapters].sort((a, b) => a.idx - b.idx), [data.chapters]);
  const [selectedId, setSelectedId] = useState<number>(
    characters.find((c) => c.tier === 'lead')?.id ?? characters[0]?.id ?? 0
  );
  const [openIdx, setOpenIdx] = useState<number | null>(null);

  const states = data.characterStates.filter((s) => s.character_id === selectedId);
  const byIdx = useMemo(() => {
    const map = new Map<number, CharacterState[]>();
    for (const s of states) {
      if (s.chapter_idx == null) continue;
      const list = map.get(s.chapter_idx) || [];
      list.push(s);
      map.set(s.chapter_idx, list);
    }
    return map;
  }, [states]);

  const timelineByIdx = useMemo(() => {
    const map = new Map<number, string[]>();
    for (const t of data.timeline) {
      const list = map.get(t.chapter_idx) || [];
      list.push(t.event);
      map.set(t.chapter_idx, list);
    }
    return map;
  }, [data.timeline]);

  const missingIdx = chapters.filter((c) => !byIdx.has(c.idx)).map((c) => c.idx);
  const recorded = chapters.filter((c) => byIdx.has(c.idx)).length;
  const unlinked = states.filter((s) => s.chapter_idx == null);
  const latestRecorded = [...byIdx.keys()].sort((a, b) => b - a)[0] ?? null;
  const activeIdx = openIdx ?? latestRecorded;

  if (!characters.length) {
    return (
      <Card>
        <SectionHeading title="人物弧线" desc="按章节查看角色状态变化。" />
        <EmptyState title="还没有人物档案" desc="先在前期准备建立主角与重要反派，生成或体检章节后就会自动累积状态记录。" />
      </Card>
    );
  }

  return (
    <Card>
      <SectionHeading
        title="人物弧线时间轴"
        desc="每格代表一章：实心格有状态记录，虚线格表示该章没有记录。点选章节可回看当时的完整状态。"
      />

      <div className="space-y-2.5">
        <ChipGroup
          ariaLabel="选择角色"
          value={String(selectedId)}
          onChange={(v) => {
            setSelectedId(Number(v));
            setOpenIdx(null);
          }}
          options={characters.map((c) => ({
            value: String(c.id),
            label: c.name,
            hint: c.tier === 'lead' ? '主角' : c.tier === 'support' ? '配角' : undefined,
          }))}
        />

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-ink-400">
          <span>
            共 <b className="num text-ink-700">{chapters.length}</b> 章
          </span>
          <span>
            有记录 <b className="num text-ink-700">{recorded}</b> 章
          </span>
          <span className={missingIdx.length ? 'text-seal-500' : ''}>
            未记录 <b className="num">{missingIdx.length}</b> 章
          </span>
          <span>
            状态变更 <b className="num text-ink-700">{states.length}</b> 次
          </span>
          {unlinked.length > 0 && <span className="text-[#a07a20]">{unlinked.length} 条未关联章节</span>}
        </div>

        {chapters.length > 0 ? (
          <div className="rounded-xl bg-white/55 p-3 hairline">
            <div className="grid grid-cols-[repeat(auto-fill,minmax(18px,1fr))] gap-1 max-sm:grid-cols-[repeat(auto-fill,minmax(24px,1fr))]">
              {chapters.map((ch) => {
                const has = byIdx.has(ch.idx);
                const events = timelineByIdx.get(ch.idx) || [];
                return (
                  <button
                    key={ch.id}
                    onClick={() => setOpenIdx(ch.idx)}
                    title={`第 ${ch.idx} 章 ${ch.title}${has ? ' · 有状态记录' : ' · 无记录'}${
                      events.length ? ` · ${events.length} 条时间线事件` : ''
                    }`}
                    aria-label={`第 ${ch.idx} 章${has ? '有状态记录' : '无记录'}`}
                    className={cn(
                      'group relative h-7 rounded-[3px] transition',
                      has ? 'bg-ink-900 hover:bg-ink-700' : 'border border-dashed border-ink-900/15 bg-white/40 hover:border-ink-500',
                      activeIdx === ch.idx && 'ring-2 ring-seal-400/70 ring-offset-1'
                    )}
                  >
                    {events.length > 0 && (
                      <span className="absolute inset-x-0 top-0 h-[2px] rounded-t-[3px] bg-[#c9a14a]" />
                    )}
                  </button>
                );
              })}
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-ink-400">
              <span className="flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-[2px] bg-ink-900" /> 有状态记录
              </span>
              <span className="flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-[2px] border border-dashed border-ink-900/25 bg-white/40" /> 无记录
              </span>
              <span className="flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-[2px] bg-[#c9a14a]" /> 时间线事件
              </span>
              <span>每格一章，按章号从左到右</span>
            </div>
            {missingIdx.length > 0 && (
              <p className="mt-2 rounded-lg bg-seal-50/60 px-2.5 py-1.5 text-[11px] leading-relaxed text-seal-600">
                未记录状态的章节：第 {compressRanges(missingIdx)} 章。生成或定稿这些章节后会自动补上，也可以在人物档案里手动追加。
              </p>
            )}
          </div>
        ) : (
          <p className="rounded-xl border border-dashed border-ink-900/10 px-3 py-4 text-center text-[11px] text-ink-400">
            这部作品还没有章节，先导入或新建章节后再看弧线。
          </p>
        )}

        {activeIdx != null && (
          <div className="rounded-xl bg-ink-900/[0.03] p-3">
            <div className="flex items-center justify-between">
              <p className="text-[11px] font-medium text-ink-700">
                第 {activeIdx} 章 · {chapters.find((c) => c.idx === activeIdx)?.title || '未命名章节'}
              </p>
              <button onClick={() => setOpenIdx(null)} className="text-[11px] text-ink-400 hover:text-ink-700">
                回到最近记录
              </button>
            </div>
            <div className="mt-1.5 space-y-1.5">
              {(byIdx.get(activeIdx) || []).map((s) => (
                <div key={s.id} className="rounded-lg bg-white/70 px-2.5 py-2 hairline">
                  <p className="text-[11px] leading-relaxed text-ink-700">{s.state}</p>
                  <p className="mt-0.5 text-[11px] text-ink-400">{timeAgo(s.created_at)}</p>
                </div>
              ))}
              {(byIdx.get(activeIdx) || []).length === 0 && (
                <p className="rounded-lg border border-dashed border-ink-900/15 px-2.5 py-2 text-[11px] text-ink-400">
                  这一章没有该角色的状态记录。
                </p>
              )}
              {(timelineByIdx.get(activeIdx) || []).map((event, i) => (
                <p key={i} className="flex items-start gap-1.5 text-[11px] leading-relaxed text-ink-500">
                  <Clock3 size={10} className="mt-0.5 shrink-0 text-[#b08b3e]" /> {event}
                </p>
              ))}
            </div>
          </div>
        )}

        <div>
          <p className="mb-1.5 flex items-center gap-1.5 text-[11px] uppercase tracking-[0.14em] text-ink-400">
            <Activity size={10} /> 状态记录
          </p>
          <div className="space-y-1.5">
            {states.slice(0, 12).map((s) => (
              <div key={s.id} className="flex items-start gap-2.5 rounded-lg bg-white/55 px-2.5 py-2 hairline">
                <button
                  onClick={() => s.chapter_idx != null && setOpenIdx(s.chapter_idx)}
                  className={cn(
                    'num mt-0.5 w-12 shrink-0 whitespace-nowrap rounded-full px-1.5 py-0.5 text-[11px]',
                    s.chapter_idx != null ? 'bg-ink-900 text-white hover:bg-ink-700' : 'bg-ink-900/[0.06] text-ink-400'
                  )}
                >
                  {s.chapter_idx != null ? `第${s.chapter_idx}章` : '未关联'}
                </button>
                <p className="min-w-0 flex-1 text-[11px] leading-relaxed text-ink-600">{s.state}</p>
                <span className="shrink-0 text-[11px] text-ink-300">{timeAgo(s.created_at)}</span>
              </div>
            ))}
            {!states.length && (
              <p className="py-2 text-[11px] text-ink-400">
                该角色还没有状态记录。定稿章节或使用「更新状态」后会出现在这里。
              </p>
            )}
            {states.length > 12 && <p className="text-[11px] text-ink-400">仅显示最近 12 条，时间轴与章节面板仍包含全部记录。</p>}
          </div>
        </div>
      </div>
    </Card>
  );
}
