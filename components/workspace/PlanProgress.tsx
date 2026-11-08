'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  Coins,
  Loader2,
  RotateCcw,
  Square,
  Trash2,
} from 'lucide-react';
import {
  applyPlanJobAction,
  discardPlanJobAction,
  retryPlanUnitAction,
  stopPlanJobAction,
} from '@/lib/actions/plan';
import { ConfirmButton } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import { cn, fmt } from '@/lib/utils';
import type { PlanJob, PlanSnapshot, PlanUnit } from '@/lib/plan-runner';

const UNIT_LABEL: Record<PlanUnit['status'], string> = {
  queued: '排队中',
  running: '生成中',
  done: '已完成',
  failed: '失败',
  skipped: '已跳过',
};

const UNIT_TONE: Record<PlanUnit['status'], string> = {
  queued: 'bg-ink-900/[0.05] text-ink-500',
  running: 'bg-seal-500/10 text-seal-600',
  done: 'bg-jade-500/10 text-jade-700',
  failed: 'bg-[#fbe9e4] text-[#a33a20]',
  skipped: 'bg-ink-900/[0.04] text-ink-300',
};

function jobLabel(job: PlanJob) {
  if (job.status === 'running') return job.stage === 'skeleton' || job.stage === 'skeleton_running' ? '规划骨架中' : '逐卷生成中';
  if (job.status === 'done') return '已完成 · 待采纳';
  if (job.status === 'stopped') return '已停止';
  if (job.status === 'failed') return '失败';
  if (job.status === 'adopted') return '已采纳';
  return '已丢弃';
}

function clock(ms: number) {
  if (!ms || ms < 0) return '0s';
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return `${m}m ${s % 60}s`;
}

function parseArray<T>(text: string): T[] {
  try {
    const v = JSON.parse(text);
    return Array.isArray(v) ? (v as T[]) : [];
  } catch {
    return [];
  }
}

export default function PlanProgress({
  workId,
  jobId,
  messageId,
  canEdit,
  strategy = 'replace',
  compact = false,
  onChanged,
}: {
  workId: number;
  jobId: number;
  messageId?: number;
  canEdit: boolean;
  strategy?: 'replace' | 'fill';
  compact?: boolean;
  onChanged?: () => void;
}) {
  const [snapshot, setSnapshot] = useState<PlanSnapshot | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const [showIssues, setShowIssues] = useState(false);
  const timerRef = useRef<number | null>(null);
  const router = useRouter();
  const { toast } = useToast();

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/plan/status?workId=${workId}&jobId=${jobId}`, { cache: 'no-store' });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        snapshot?: PlanSnapshot | null;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        setError(data.error || '读取进度失败');
        return;
      }
      setError('');
      setSnapshot(data.snapshot ?? null);
    } catch {
      setError('网络异常，正在重试');
    }
  }, [workId, jobId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const running = snapshot?.job.status === 'running';
    if (!running) {
      if (timerRef.current) window.clearTimeout(timerRef.current);
      timerRef.current = null;
      return;
    }
    timerRef.current = window.setTimeout(() => void load(), 2200);
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
      timerRef.current = null;
    };
  }, [snapshot, load]);

  const job = snapshot?.job;
  const metrics = snapshot?.metrics;
  const units = snapshot?.units ?? [];
  const warnings = job ? parseArray<string>(job.warnings) : [];
  const corrections = job ? parseArray<string>(job.corrections) : [];
  const resultReady = !!job?.result;

  const stop = async () => {
    if (busy) return;
    setBusy('stop');
    try {
      const r = await stopPlanJobAction(workId, jobId);
      if (!r.ok) {
        toast(r.error, 'error');
        return;
      }
      toast('已停止：正在执行的单元会中断退款，已完成部分保留，未开始记为跳过', 'success');
      void load();
    } finally {
      setBusy('');
    }
  };

  const retry = async (unit: PlanUnit) => {
    if (busy) return;
    setBusy(`retry-${unit.id}`);
    try {
      const r = await retryPlanUnitAction(workId, jobId, unit.id);
      if (!r.ok) {
        toast(r.error, 'error');
        return;
      }
      toast(`第 ${unit.volume_idx} 卷已重新排队，只重跑这一卷`, 'success');
      void load();
    } finally {
      setBusy('');
    }
  };

  const adopt = async () => {
    if (busy) return;
    setBusy('apply');
    try {
      const r = await applyPlanJobAction(workId, jobId, strategy, messageId);
      if (!r.ok) {
        toast(r.error, 'error');
        return;
      }
      toast(
        strategy === 'replace'
          ? `已写入：${r.volumes} 卷 / ${r.chapters} 章${r.note ? ` · ${r.note}` : ''}`
          : `已补齐 ${r.chapters} 张空章节卡（已写/已定稿章节未覆盖）`,
        'success'
      );
      await load();
      onChanged?.();
      router.refresh();
    } finally {
      setBusy('');
    }
  };

  const discard = async () => {
    if (busy) return;
    setBusy('discard');
    try {
      const r = await discardPlanJobAction(workId, jobId, messageId);
      if (!r.ok) {
        toast(r.error, 'error');
        return;
      }
      toast('已丢弃这份规划，作品数据没有任何改动', 'success');
      await load();
      onChanged?.();
      router.refresh();
    } finally {
      setBusy('');
    }
  };

  const finishedUnits = metrics ? metrics.doneUnits + metrics.failedUnits + metrics.skippedUnits : 0;
  const percent = metrics && metrics.totalUnits > 0 ? Math.min(100, (finishedUnits / metrics.totalUnits) * 100) : 0;
  const running = job?.status === 'running';
  const canAdopt = canEdit && resultReady && ['done', 'stopped', 'failed'].includes(job?.status || '');
  const closed = job?.status === 'adopted' || job?.status === 'discarded';

  return (
    <div
      className={cn(
        'rounded-xl bg-white/85 px-3 py-3 hairline',
        compact ? '' : 'sm:px-4 sm:py-3.5',
        closed && 'opacity-90'
      )}
    >
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
        <span
          className={cn(
            'inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium',
            running ? 'bg-seal-500/10 text-seal-600' : job?.status === 'done' ? 'bg-jade-500/10 text-jade-700' : 'bg-ink-900/[0.05] text-ink-600'
          )}
        >
          {running ? <Loader2 size={12} className="animate-spin" /> : null}
          {job ? jobLabel(job) : '读取中…'}
        </span>
        <span className="text-[11px] text-ink-500">
          全书规划 · {metrics ? `${metrics.totalUnits} 卷 / ${metrics.totalChapters} 章` : '…'}
        </span>
        <span className="ml-auto rounded-full bg-white px-2 py-0.5 text-[11px] text-ink-500 hairline">
          {job?.mode === 'fast' ? '极速模式' : '省钱模式'}
        </span>
      </div>

      {error && <p className="mt-2 text-[11px] text-seal-600">{error}</p>}

      {snapshot && metrics && (
        <>
          <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-ink-900/[0.06]">
            <div
              className={cn('h-full rounded-full transition-all', job?.status === 'done' ? 'bg-jade-600/70' : 'bg-ink-900/50')}
              style={{ width: `${percent}%` }}
            />
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-ink-500">
            <span>
              已完成 <b className="text-ink-900">{metrics.doneUnits}</b>/{metrics.totalUnits} 卷 ·{' '}
              <b className="text-ink-900">{metrics.doneChapters}</b>/{metrics.totalChapters} 章
            </span>
            <span>耗时 {clock(metrics.elapsedMs)}</span>
            <span>并发 {running ? metrics.runningUnits || 1 : 0}</span>
            <span className="inline-flex items-center gap-1">
              <Coins size={11} /> {fmt(job?.cost ?? 0, 1)} 积分
            </span>
            {running && <span>预估剩余 {metrics.etaMs ? clock(metrics.etaMs) : '估算中'}</span>}
            {metrics.failedUnits > 0 && <span className="text-seal-600">失败 {metrics.failedUnits}</span>}
            {metrics.skippedUnits > 0 && <span>跳过 {metrics.skippedUnits}</span>}
          </div>
        </>
      )}

      {(warnings.length > 0 || corrections.length > 0) && (
        <div className="mt-2 flex items-start gap-1.5 rounded-lg bg-[#fbf3e4] px-2.5 py-1.5 text-[11px] leading-relaxed text-[#8a6417]">
          <AlertTriangle size={12} className="mt-0.5 shrink-0" />
          <div className="min-w-0 flex-1">
            <button type="button" className="font-medium" onClick={() => setShowIssues((v) => !v)}>
              {warnings.length + corrections.length} 条提示与修正
              <span className="ml-1 text-[11px] opacity-70">{showIssues ? '收起' : '展开'}</span>
            </button>
            {showIssues && (
              <ul className="mt-1 list-disc space-y-0.5 pl-4">
                {[...warnings, ...corrections].slice(0, 12).map((t, i) => (
                  <li key={i}>{t}</li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {units.length > 0 && (
        <div className="mt-2.5 max-h-[260px] space-y-1 overflow-y-auto pr-0.5">
          {units.map((unit) => {
            const open = expanded.has(unit.id);
            return (
              <div key={unit.id} className="rounded-lg bg-white/70 hairline">
                <button
                  type="button"
                  className="flex w-full items-center gap-2 px-2 py-1.5 text-left"
                  onClick={() =>
                    setExpanded((prev) => {
                      const next = new Set(prev);
                      if (next.has(unit.id)) next.delete(unit.id);
                      else next.add(unit.id);
                      return next;
                    })
                  }
                >
                  {open ? <ChevronDown size={12} className="shrink-0 text-ink-400" /> : <ChevronRight size={12} className="shrink-0 text-ink-400" />}
                  <span className="min-w-0 flex-1 truncate text-[11px] text-ink-700">
                    第 {unit.volume_idx} 卷 · {unit.title}
                  </span>
                  <span className="shrink-0 text-[11px] text-ink-400">
                    第 {unit.chapter_start}—{unit.chapter_end} 章
                  </span>
                  <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium', UNIT_TONE[unit.status])}>
                    {UNIT_LABEL[unit.status]}
                  </span>
                </button>
                {open && (
                  <div className="border-t border-ink-900/[0.06] px-2.5 py-2 text-[11px] leading-relaxed text-ink-600">
                    {unit.status === 'running' && (
                      <p className="whitespace-pre-wrap break-words text-ink-500">
                        {unit.partial ? unit.partial.slice(-300) : '正在等待上游返回…'}
                      </p>
                    )}
                    {unit.status === 'failed' && (
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-seal-600">{unit.error || '生成失败'}</span>
                        {canEdit && !closed && (
                          <button
                            type="button"
                            className="btn-ghost !px-2 !py-0.5 !text-[11px]"
                            disabled={!!busy}
                            onClick={() => void retry(unit)}
                          >
                            {busy === `retry-${unit.id}` ? <Loader2 size={11} className="animate-spin" /> : <RotateCcw size={11} />}
                            只重试这一卷
                          </button>
                        )}
                      </div>
                    )}
                    {unit.status === 'skipped' && <p className="text-ink-400">已跳过，未写入任何半成品。</p>}
                    {(unit.status === 'done' || unit.status === 'queued') && (
                      <UnitChapters unit={unit} />
                    )}
                    {unit.warnings.length > 0 &&
                      parseArray<string>(unit.warnings).map((w, i) => (
                        <p key={i} className="mt-1 text-[11px] text-[#8a6417]">
                          {w}
                        </p>
                      ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {(running || canAdopt || closed) && (
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          {running && canEdit && (
            <button
              type="button"
              className="btn-ghost !py-1 !text-[11px]"
              disabled={!!busy}
              onClick={() => void stop()}
            >
              {busy === 'stop' ? <Loader2 size={12} className="animate-spin" /> : <Square size={12} />} 停止
            </button>
          )}
          {canAdopt && (
            <>
              <button type="button" className="btn-primary !py-1 !text-[11px]" disabled={!!busy} onClick={() => void adopt()}>
                {busy === 'apply' ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />}
                {strategy === 'replace' ? '采纳并写入卷章' : '补齐空章节卡'}
              </button>
              <ConfirmButton
                onConfirm={() => void discard()}
                confirmText="确认丢弃？"
                title="丢弃这份全书规划？"
                desc="只改变这份规划的状态；作品里已有的卷、章与正文不会被改动或删除。"
                className="btn-ghost !py-1 !text-[11px]"
              >
                <Trash2 size={12} /> 丢弃
              </ConfirmButton>
            </>
          )}
          {closed && (
            <span className="text-[11px] text-ink-400">
              {job?.status === 'adopted' ? '已写入作品，可从大纲页继续调整。' : '已丢弃，未改动作品数据。'}
            </span>
          )}
        </div>
      )}

      {running && (
        <p className="mt-1.5 text-[11px] leading-relaxed text-ink-400">
          任务在服务端逐卷推进，关闭页面或重启服务后会从断点继续；停止后已完成部分保留，未开始记为跳过。
        </p>
      )}
      {!running && metrics && metrics.failedUnits > 0 && !closed && (
        <p className="mt-1.5 text-[11px] leading-relaxed text-ink-400">失败的卷可单条重试，不会整批重跑。</p>
      )}
    </div>
  );
}

function UnitChapters({ unit }: { unit: PlanUnit }) {
  if (!unit.content) {
    return (
      <p className="text-[11px] text-ink-400">
        第 {unit.chapter_start}—{unit.chapter_end} 章，共 {unit.chapter_count} 章 · 排队中
      </p>
    );
  }
  const rows = parseArray<{ idx: number; title: string; task_card: string }>(unit.content);
  return (
    <ul className="space-y-1">
      {rows.map((c) => (
        <li key={c.idx} className="flex gap-1.5">
          <span className="w-11 shrink-0 text-ink-400">{c.idx}.</span>
          <span className="min-w-0">
            <span className="font-medium text-ink-700">{c.title}</span>
            {c.task_card && <span className="text-ink-500"> · {c.task_card}</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}
