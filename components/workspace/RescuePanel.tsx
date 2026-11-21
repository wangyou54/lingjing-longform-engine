'use client';

import { useEffect, useState, useTransition } from 'react';
import Link from 'next/link';
import { AlertTriangle, ArrowRight, Check, Clock, Copy, Loader2, LifeBuoy, Sparkles } from 'lucide-react';
import { Badge, Card, SectionHeading } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/Toast';
import { cn } from '@/lib/utils';
import { rescueStateAction } from '@/lib/actions/delivery';
import { STALL_LEVEL_LABEL, type MicroTask, type RescuePlan, type StallState } from '@/lib/rescue-meta';

const LEVEL_TONE: Record<number, 'green' | 'amber' | 'red' | 'default'> = { 0: 'green', 1: 'default', 2: 'amber', 3: 'red' };

/**
 * 断更急救（方案 6.42.3）。
 *
 * 只在真的卡住时出现（level ≥ 1），给三条低负担路径 + 小步任务，
 * 明确列出「不该做什么」，绝不代用户批量生成。
 */
export function RescuePanel({ workId }: { workId: number }) {
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<{
    state: StallState;
    plans: RescuePlan[];
    micro: MicroTask[];
    donts: string[];
  } | null>(null);
  const [open, setOpen] = useState(false);
  const [pending] = useTransition();

  useEffect(() => {
    let alive = true;
    rescueStateAction(workId).then((res) => {
      if (!alive) return;
      if (res.ok) setData({ state: res.state, plans: res.plans, micro: res.micro, donts: res.donts });
      setLoading(false);
    });
    return () => {
      alive = false;
    };
  }, [workId]);

  const copy = (text: string, label: string) => {
    void navigator.clipboard.writeText(text);
    toast(`${label}已复制，可直接粘进对话框`, 'success');
  };

  if (loading) {
    return (
      <Card className="!p-4">
        <p className="flex items-center gap-1.5 text-[10.5px] text-ink-400">
          <Loader2 size={11} className="animate-spin" /> 正在看断点在哪…
        </p>
      </Card>
    );
  }
  if (!data) return null;

  const { state, plans, micro, donts } = data;
  // 节奏正常时只留一行，不占屏
  if (state.level === 0 && !open) {
    return (
      <Card className="!flex !items-center !justify-between !gap-3 !px-4 !py-2.5">
        <p className="flex items-center gap-1.5 text-[10.5px] text-ink-500">
          <Check size={11} className="text-jade-600" />
          更新节奏正常{state.lastUpdateAt ? `（最近一次正文变动：${state.lastUpdateAt.slice(0, 10)}）` : ''}
        </p>
        <button onClick={() => setOpen(true)} className="text-[9.5px] text-ink-400 hover:text-ink-700">
          有点卡？看看急救方案 →
        </button>
      </Card>
    );
  }

  return (
    <Card>
      <SectionHeading
        title="断更急救"
        desc="只诊断、只给最小动作，不替你批量生成。先写一段，再决定要不要继续。"
        action={
          <div className="flex items-center gap-1.5">
            <Badge tone={LEVEL_TONE[state.level]}>{STALL_LEVEL_LABEL[state.level]}</Badge>
            <Badge tone="default">{state.finalCount} / {state.chapterCount} 章定稿</Badge>
          </div>
        }
      />

      <div className="rounded-xl bg-[#fbf3e4]/60 px-3 py-2.5 text-[10.5px] leading-relaxed text-[#8a6417]">
        <p className="flex items-start gap-1.5">
          <AlertTriangle size={12} className="mt-0.5 shrink-0" />
          <span>{state.stallPoint}</span>
        </p>
        <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[9.5px] text-[#8a6417]/80">
          {state.daysSince > 0 && <span>距上次更新 {state.daysSince} 天</span>}
          {state.openDrafts.length > 0 && <span>{state.openDrafts.length} 章有草稿未定稿</span>}
          {state.outlineOnly.length > 0 && <span>{state.outlineOnly.length} 章有计划未动笔</span>}
          {state.pendingSummaries > 0 && <span>{state.pendingSummaries} 章摘要未确认</span>}
          {state.pendingForeshadow > 0 && <span>{state.pendingForeshadow} 条伏笔未回收</span>}
        </div>
      </div>

      <div className="mt-3 grid gap-2 lg:grid-cols-3">
        {plans.map((p) => (
          <div
            key={p.key}
            className={cn(
              'rounded-xl border p-3 transition',
              p.recommended ? 'border-ink-900/25 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)]' : 'border-ink-900/[0.08] bg-white/50'
            )}
          >
            <div className="flex items-center justify-between gap-1">
              <p className="flex items-center gap-1 text-[11px] font-medium text-ink-900">
                {p.key === 'minimal' ? <LifeBuoy size={11} /> : p.key === 'outline_lite' ? <Sparkles size={11} /> : <ArrowRight size={11} />}
                {p.title}
              </p>
              {p.recommended && <Badge tone="green" className="!px-1.5 !py-0 !text-[8.5px]">建议先做</Badge>}
            </div>
            <p className="mt-1 text-[9.5px] leading-relaxed text-ink-500">{p.desc}</p>
            <ol className="mt-2 space-y-0.5">
              {p.steps.map((s, i) => (
                <li key={i} className="flex gap-1 text-[9.5px] leading-relaxed text-ink-600">
                  <span className="num shrink-0 text-ink-300">{i + 1}.</span>
                  <span>{s}</span>
                </li>
              ))}
            </ol>
            <div className="mt-2 flex items-center gap-2 border-t border-ink-900/[0.06] pt-1.5 text-[9px] text-ink-400">
              <span className="flex items-center gap-0.5">
                <Clock size={8} /> 约 {p.estMinutes} 分钟
              </span>
              <span>{p.estPoints > 0 ? `约 ${p.estPoints} 积分` : '不扣积分'}</span>
              {p.expandsScope && <span className="text-[#8a6417]">会改动后续章纲</span>}
            </div>
            <button
              onClick={() => copy(p.steps.map((s, i) => `${i + 1}. ${s}`).join('\n'), `「${p.title}」步骤`)}
              className="btn-ghost mt-1.5 !w-full !py-1 !text-[9.5px]"
            >
              <Copy size={9} /> 复制步骤
            </button>
          </div>
        ))}
      </div>

      <div className="mt-3">
        <p className="mb-1.5 text-[10px] font-semibold text-ink-600">小步任务 · 先写一段就算赢</p>
        <div className="grid gap-1.5 sm:grid-cols-3">
          {micro.map((m) => (
            <div key={m.key} className="rounded-lg border border-ink-900/[0.07] bg-white/60 p-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-medium text-ink-800">{m.title}</span>
                <span className="num text-[9px] text-ink-400">{m.estPoints > 0 ? `${m.estPoints} 积分` : '免费'}</span>
              </div>
              <p className="mt-1 line-clamp-3 text-[9px] leading-relaxed text-ink-500">{m.prompt}</p>
              <button onClick={() => copy(m.prompt, `${m.words} 字任务`)} className="mt-1.5 inline-flex items-center gap-1 text-[9px] text-ink-400 hover:text-ink-800">
                <Copy size={9} /> 复制提示词
              </button>
            </div>
          ))}
        </div>
      </div>

      <div className="mt-3 rounded-xl border border-ink-900/[0.07] bg-white/50 p-2.5">
        <p className="text-[9.5px] font-semibold text-ink-600">这时候别做的事</p>
        <ul className="mt-1 space-y-0.5">
          {donts.map((d, i) => (
            <li key={i} className="flex gap-1 text-[9px] leading-relaxed text-ink-500">
              <span className="shrink-0 text-seal-500">·</span>
              <span>{d}</span>
            </li>
          ))}
        </ul>
      </div>

      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        {state.nextTarget && (
          <Link href={`/app/works/${workId}/chapters/${state.nextTarget.id}`} className="btn-primary !px-3 !py-1.5 !text-[10.5px]">
            打开第 {state.nextTarget.idx} 章 <ArrowRight size={10} />
          </Link>
        )}
        <Link href={`/app/works/${workId}?tab=chat`} className="btn-secondary !px-3 !py-1.5 !text-[10.5px]">
          去对话里接一段
        </Link>
        {state.level === 0 && (
          <button onClick={() => setOpen(false)} disabled={pending} className="ml-auto text-[9.5px] text-ink-400 hover:text-ink-700">
            收起
          </button>
        )}
      </div>
    </Card>
  );
}
