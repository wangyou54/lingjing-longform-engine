'use client';

import { useEffect, useState, useTransition } from 'react';
import { AlertTriangle, Info, Loader2, Sparkles, ThumbsUp } from 'lucide-react';
import { Badge, Card, SectionHeading } from '@/components/ui/primitives';
import { Select } from '@/components/ui/Select';
import { useToast } from '@/components/ui/Toast';
import { cn } from '@/lib/utils';
import { simulateChapterAction, simulateRecentAction } from '@/lib/actions/delivery';
import type { ChapterSimulation, PersonaFeedback } from '@/lib/reader-sim';

function PersonaCard({ f }: { f: PersonaFeedback }) {
  return (
    <div className="rounded-xl border border-ink-900/[0.07] bg-white/60 p-2.5">
      <div className="flex items-center justify-between gap-1">
        <span className="text-[10.5px] font-medium text-ink-800">{f.label}</span>
        <span className={cn('num text-[10px]', f.score >= 75 ? 'text-jade-700' : f.score >= 55 ? 'text-[#8a6417]' : 'text-seal-600')}>
          {f.score}
        </span>
      </div>
      <div className="mt-1 h-1 overflow-hidden rounded-full bg-ink-900/[0.07]">
        <div
          className={cn('h-full rounded-full transition-all', f.score >= 75 ? 'bg-jade-500' : f.score >= 55 ? 'bg-[#c58a3d]' : 'bg-seal-400')}
          style={{ width: `${Math.max(4, f.score)}%` }}
        />
      </div>
      <p className="mt-1 text-[9.5px] font-medium text-ink-600">{f.headline}</p>
      <ul className="mt-1 space-y-1">
        {f.points.slice(0, 4).map((p, i) => (
          <li key={i} className="text-[9px] leading-relaxed">
            <span className={cn('mr-1 inline-flex items-center gap-0.5', p.kind === 'risk' ? 'text-seal-600' : 'text-jade-700')}>
              {p.kind === 'risk' ? <AlertTriangle size={8} /> : <ThumbsUp size={8} />}
            </span>
            <span className="text-ink-500">{p.text}</span>
            {p.evidence && <span className="mt-0.5 block border-l border-ink-900/10 pl-1.5 text-[8.5px] italic text-ink-400">「{p.evidence}」</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * 读者模拟器（方案 6.42.4）。
 *
 * 明确标注「模型反馈，不代表真实读者数据」；不生成人物，只给五类阅读偏好的反馈与原文证据。
 */
export function ReaderSimPanel({
  workId,
  chapters,
  defaultChapterId,
}: {
  workId: number;
  chapters: { id: number; idx: number; title: string }[];
  defaultChapterId?: number;
}) {
  const { toast } = useToast();
  const [chapterId, setChapterId] = useState(defaultChapterId ?? chapters[chapters.length - 1]?.id ?? 0);
  const [pending, start] = useTransition();
  const [sim, setSim] = useState<ChapterSimulation | null>(null);
  const [recent, setRecent] = useState<ChapterSimulation[] | null>(null);

  useEffect(() => {
    let alive = true;
    simulateRecentAction(workId, 3).then((res) => {
      if (alive && res.ok) setRecent(res.sims);
    });
    return () => {
      alive = false;
    };
  }, [workId]);

  const run = () =>
    start(async () => {
      if (!chapterId) {
        toast('先选择要模拟的章节', 'error');
        return;
      }
      const res = await simulateChapterAction(workId, chapterId);
      if (res.ok) setSim(res.sim);
      else toast(res.error || '模拟失败', 'error');
    });

  return (
    <Card>
      <SectionHeading
        title="读者模拟器"
        desc="模拟五类阅读偏好会怎么读这一章。给出的是原文证据与修改建议，不是真实读者数据，也不生成任何人物。"
        action={<Badge tone="default">规则反馈 · 零成本</Badge>}
      />

      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-[200px] flex-1">
          <Select
            value={String(chapterId)}
            onChange={(v) => {
              setChapterId(Number(v));
              setSim(null);
            }}
            options={chapters.map((c) => ({ value: String(c.id), label: `第 ${c.idx} 章 · ${c.title}` }))}
            className="!w-full !py-1.5 !text-[10.5px]"
            ariaLabel="选择章节"
          />
        </div>
        <button onClick={run} disabled={pending} className="btn-secondary !px-3 !py-1.5 !text-[10.5px]">
          {pending ? <Loader2 size={10} className="animate-spin" /> : <Sparkles size={10} />} 模拟阅读
        </button>
      </div>

      {recent && recent.length > 0 && !sim && (
        <div className="mt-3 rounded-xl bg-ink-900/[0.02] px-3 py-2">
          <p className="text-[9.5px] font-semibold text-ink-600">最近 {recent.length} 章概览 · 哪一章最可能掉读者</p>
          <div className="mt-1 space-y-0.5">
            {recent.map((r) => {
              const avg = Math.round(r.feedback.reduce((s, f) => s + f.score, 0) / Math.max(1, r.feedback.length));
              return (
                <div key={r.chapterId} className="flex items-center gap-2 text-[9.5px]">
                  <span className="w-16 shrink-0 text-ink-500">第 {r.chapterIdx} 章</span>
                  <span className="num shrink-0 text-ink-700">{avg}</span>
                  <span className="h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-ink-900/[0.07]">
                    <span
                      className={cn('block h-full rounded-full', avg >= 75 ? 'bg-jade-500' : avg >= 55 ? 'bg-[#c58a3d]' : 'bg-seal-400')}
                      style={{ width: `${Math.max(4, avg)}%` }}
                    />
                  </span>
                  <span className="truncate text-ink-400">{r.consensus[0] || '无共识问题'}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {sim && (
        <>
          <div className="mt-3 flex flex-wrap items-center gap-2 text-[9.5px] text-ink-500">
            <span>
              第 {sim.chapterIdx} 章 · {sim.words} 字 · 钩子 {sim.hookType || '未设置'}
            </span>
            {sim.consensus.length > 0 && (
              <span className="rounded-full bg-[#fbf3e4] px-2 py-0.5 text-[9px] text-[#8a6417]">
                共识问题：{sim.consensus.join('、')}
              </span>
            )}
          </div>

          <div className="mt-2 grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
            {sim.feedback.map((f) => (
              <PersonaCard key={f.persona} f={f} />
            ))}
          </div>

          <p className="mt-2 flex items-start gap-1 text-[8.5px] leading-relaxed text-ink-400">
            <Info size={9} className="mt-0.5 shrink-0" /> {sim.note}
          </p>
        </>
      )}

      {!sim && (!recent || !recent.length) && (
        <p className="mt-3 text-[10px] text-ink-400">选一章有正文的章节，点「模拟阅读」看看不同读者会在哪掉线。</p>
      )}
    </Card>
  );
}
