'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertTriangle, Loader2, Play, RefreshCw, Square, Wand2 } from 'lucide-react';
import { Card, SectionHeading, Badge } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/Toast';
import { batchPlanAction } from '@/lib/actions/batch';
import { cn, fmt } from '@/lib/utils';

interface PlanChapter {
  id: number;
  idx: number;
  title: string;
  hasBody: boolean;
}

interface PlanResult {
  ok: true;
  plan: { chapters: PlanChapter[]; skipped: number; fromIdx: number; overwrite: boolean };
  estimate: { points: number; model: string | null; count: number };
  balance: number;
}

interface JobUnit {
  id: number;
  chapterIdx: number;
  title: string;
  status: 'queued' | 'running' | 'done' | 'failed' | 'skipped';
  attempts: number;
  cost: number;
  elapsedMs: number;
  error: string;
}

interface JobStatus {
  id: number;
  status: 'running' | 'stopped' | 'done' | 'failed';
  total: number;
  done: number;
  failed: number;
  skipped: number;
  checkFail: number;
  cost: number;
  elapsedMs: number;
  currentIdx: number | null;
  currentTitle: string;
  lastError: string;
  autoFinalize: boolean;
  overwrite: boolean;
  units: JobUnit[];
}

const UNIT_LABEL: Record<JobUnit['status'], string> = {
  queued: '排队中',
  running: '生成中',
  done: '已完成',
  failed: '失败',
  skipped: '已跳过',
};

const UNIT_TONE: Record<JobUnit['status'], string> = {
  queued: 'bg-ink-900/[0.06] text-ink-500',
  running: 'bg-seal-500/10 text-seal-600',
  done: 'bg-jade-500/10 text-jade-600',
  failed: 'bg-seal-500/15 text-seal-600',
  skipped: 'bg-ink-900/[0.05] text-ink-400',
};

export default function BatchGenerateCard({
  workId,
  canEdit,
  defaultFromIdx,
}: {
  workId: number;
  canEdit: boolean;
  defaultFromIdx: number;
}) {
  const [fromIdx, setFromIdx] = useState(defaultFromIdx);
  const [count, setCount] = useState(5);
  const [overwrite, setOverwrite] = useState(false);
  const [autoFinalize, setAutoFinalize] = useState(false);
  const [plan, setPlan] = useState<PlanResult['plan'] | null>(null);
  const [estimate, setEstimate] = useState<PlanResult['estimate'] | null>(null);
  const [balance, setBalance] = useState(0);
  const [loading, setLoading] = useState(false);
  const [jobId, setJobId] = useState<number | null>(null);
  const [running, setRunning] = useState(false);
  const [watching, setWatching] = useState(false);
  const [stopPending, setStopPending] = useState(false);
  const [retryBusyId, setRetryBusyId] = useState<number | null>(null);
  const [progress, setProgress] = useState<{
    status: JobStatus['status'];
    done: number;
    failed: number;
    skipped: number;
    cost: number;
    total: number;
    current: string;
    checkFail: number;
    elapsedMs: number;
    units: JobUnit[];
  } | null>(null);
  const { toast } = useToast();
  const router = useRouter();

  const refreshPlan = useCallback(
    async (next?: { fromIdx?: number; count?: number; overwrite?: boolean }) => {
      setLoading(true);
      try {
        const r = await batchPlanAction(workId, {
          fromIdx: next?.fromIdx ?? fromIdx,
          count: next?.count ?? count,
          overwrite: next?.overwrite ?? overwrite,
        });
        if (!r.ok) {
          toast(r.error || '批量计划失败', 'error');
          return;
        }
        setPlan(r.plan);
        setEstimate(r.estimate);
        setBalance(r.balance);
      } finally {
        setLoading(false);
      }
    },
    [workId, fromIdx, count, overwrite, toast]
  );

  useEffect(() => {
    void refreshPlan();
    // 只在首次进入时按默认参数估算，后续由用户点「重新估算」
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const applyJob = useCallback((job: JobStatus) => {
    setProgress({
      status: job.status,
      done: job.done,
      failed: job.failed,
      skipped: job.skipped ?? 0,
      cost: job.cost,
      total: job.total,
      current: job.currentTitle ? `第 ${job.currentIdx} 章《${job.currentTitle}》` : '',
      checkFail: job.checkFail,
      elapsedMs: job.elapsedMs || 0,
      units: job.units || [],
    });
  }, []);

  // 进入页面时接入服务端任务：运行中的直接接管；已结束但仍有失败/待重试单元的也展示出来
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await fetch(`/api/generate/batch?workId=${workId}`, { cache: 'no-store' });
        if (!res.ok) return;
        const data = (await res.json()) as { job?: JobStatus | null };
        if (!alive || !data.job) return;
        const job = data.job;
        const interesting =
          job.status === 'running' || (job.units || []).some((u) => u.status === 'failed' || u.status === 'queued');
        if (!interesting) return;
        setJobId(job.id);
        applyJob(job);
        if (job.status === 'running') {
          setRunning(true);
          setWatching(true);
          setStopPending(false);
        }
      } catch {
        /* 离线时静默，用户仍可手动开始 */
      }
    })();
    return () => {
      alive = false;
    };
  }, [workId, applyJob]);

  // 轮询任务进度：服务端任务与页面解耦，关页面不影响
  useEffect(() => {
    if (!jobId || !watching) return;
    let alive = true;
    const poll = async () => {
      try {
        const res = await fetch(`/api/generate/batch?workId=${workId}&jobId=${jobId}`, { cache: 'no-store' });
        if (!res.ok) return;
        const data = (await res.json()) as { job?: JobStatus | null };
        if (!alive || !data.job) return;
        const job = data.job;
        applyJob(job);
        if (job.status !== 'running') {
          setRunning(false);
          setWatching(false);
          setStopPending(false);
          if (job.status === 'done') {
            toast(
              `批量完成：成功 ${job.done} 章${job.failed ? `，失败 ${job.failed} 章` : ''}${
                job.skipped ? `，跳过 ${job.skipped} 章` : ''
              } · ${job.cost ?? 0} 积分${job.checkFail ? ` · ${job.checkFail} 项规则预验未通过` : ''}`,
              'success'
            );
          } else if (job.status === 'stopped') {
            toast(job.lastError || '已停止生成，已完成章节保留，未开始章节不会留下半成品', 'success');
          } else {
            toast(job.lastError || '批量任务失败', 'error');
          }
          router.refresh();
        }
      } catch {
        /* 网络抖动时等下一拍 */
      }
    };
    void poll();
    const timer = setInterval(poll, 2500);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [jobId, watching, workId, toast, router, applyJob]);

  const stop = async () => {
    if (!jobId || stopPending) return;
    setStopPending(true);
    try {
      const res = await fetch('/api/generate/batch/stop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workId, jobId }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        toast(data.error || '停止请求失败', 'error');
        setStopPending(false);
        return;
      }
      toast('已请求停止：当前这一章写完就停，已完成章节会保留', 'success');
    } catch (e) {
      toast(e instanceof Error ? e.message : '停止请求失败', 'error');
      setStopPending(false);
    }
  };

  const start = async () => {
    if (!canEdit || running) return;
    if (!plan?.chapters.length) {
      toast('这个区间没有可生成的章节', 'error');
      return;
    }
    setRunning(true);
    setWatching(true);
    setStopPending(false);
    setProgress({
      status: 'running',
      done: 0,
      failed: 0,
      skipped: 0,
      cost: 0,
      total: plan.chapters.length,
      current: '',
      checkFail: 0,
      elapsedMs: 0,
      units: [],
    });
    try {
      const res = await fetch('/api/generate/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workId, fromIdx, count, overwrite, autoFinalize }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; jobId?: number; reused?: boolean; error?: string };
      if (!res.ok || !data.jobId) {
        toast(data.error || `批量启动失败（HTTP ${res.status}）`, 'error');
        setRunning(false);
        return;
      }
      setJobId(data.jobId);
      if (data.reused) toast('已有批量任务在跑，已接入它的进度', 'success');
    } catch (e) {
      toast(e instanceof Error ? e.message : '批量启动失败', 'error');
      setRunning(false);
    }
  };

  /** 单条失败重试：只把这一章放回队列，成功/已完成章节不重跑 */
  const retryUnit = async (unitId: number) => {
    if (!jobId || retryBusyId) return;
    setRetryBusyId(unitId);
    try {
      const res = await fetch('/api/generate/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workId, jobId, retryUnitId: unitId }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast(data.error || '重试失败', 'error');
        return;
      }
      toast('已把这一章放回队列，只重跑这一章', 'success');
      setRunning(true);
      setWatching(true);
    } catch (e) {
      toast(e instanceof Error ? e.message : '重试失败', 'error');
    } finally {
      setRetryBusyId(null);
    }
  };

  const active = plan?.chapters.length ?? 0;
  const overBalance = !!estimate && balance < estimate.points;

  return (
    <Card id="batch-generate" className="scroll-mt-4">
      <SectionHeading
        title="批量生成"
        desc="按顺序生成多章，任务在服务端继续推进：关闭页面不会中断，重启后也会自动从断点续跑。已有正文的章节默认跳过。"
        action={<Badge tone="ink">{estimate?.model || '默认模型'}</Badge>}
      />
      <div className="grid gap-3 sm:grid-cols-4">
        <div>
          <label className="label">起始章</label>
          <input
            type="number"
            min={1}
            className="field"
            value={fromIdx}
            disabled={running}
            onChange={(e) => setFromIdx(Math.max(1, Number(e.target.value) || 1))}
          />
        </div>
        <div>
          <label className="label">本次章数</label>
          <input
            type="number"
            min={1}
            max={30}
            className="field"
            value={count}
            disabled={running}
            onChange={(e) => setCount(Math.max(1, Math.min(30, Number(e.target.value) || 1)))}
          />
        </div>
        <label className="flex cursor-pointer items-center gap-2 pt-5 text-[11px] text-ink-500">
          <input type="checkbox" checked={overwrite} disabled={running} onChange={(e) => setOverwrite(e.target.checked)} />
          覆盖已有正文
        </label>
        <label className="flex cursor-pointer items-center gap-2 pt-5 text-[11px] text-ink-500">
          <input type="checkbox" checked={autoFinalize} disabled={running} onChange={(e) => setAutoFinalize(e.target.checked)} />
          自动定稿并确认摘要
        </label>
      </div>
      {autoFinalize && (
        <p className="mt-2 flex items-start gap-1.5 rounded-lg bg-seal-500/[0.07] px-2.5 py-2 text-[10px] leading-relaxed text-seal-500">
          <AlertTriangle size={12} className="mt-0.5 shrink-0" />
          自动定稿会跳过人工审阅，并把 AI 摘要直接确认进长期记忆。只建议在批量补旧稿时使用；自动记忆仍受设置页的单次/每日花费上限约束。
        </p>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 text-[11px] text-ink-400">
        <span>
          本次可选 <b className="text-ink-900">{active}</b> 章
          {plan?.skipped ? ` · 跳过 ${plan.skipped} 章已有正文` : ''}
        </span>
        <span>
          预估 <b className={cn(overBalance ? 'text-seal-500' : 'text-ink-900')}>{fmt(estimate?.points ?? 0)}</b> 积分
        </span>
        <span>余额 {fmt(Math.round(balance))}</span>
        <button className="btn-ghost !px-2 !py-1 !text-[10.5px]" disabled={loading || running} onClick={() => void refreshPlan()}>
          {loading ? <Loader2 size={11} className="animate-spin" /> : <RefreshCw size={11} />} 重新估算
        </button>
        <div className="ml-auto flex items-center gap-2">
          {running ? (
            <button className="btn-ghost !py-1.5 !text-[11.5px]" onClick={() => void stop()} disabled={stopPending}>
              {stopPending ? <Loader2 size={12} className="animate-spin" /> : <Square size={12} />}
              {stopPending ? '停止中…' : '停止'}
            </button>
          ) : (
            <button
              className="btn-primary !py-1.5 !text-[11.5px]"
              disabled={!canEdit || !plan?.chapters.length || loading}
              onClick={() => void start()}
            >
              {plan?.chapters.length && plan.chapters[0].idx > defaultFromIdx ? (
                <>
                  <Play size={12} /> 从第 {plan.chapters[0].idx} 章继续
                </>
              ) : (
                <>
                  <Wand2 size={12} /> 开始批量生成
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {progress && (watching || progress.units.length > 0) && (
        <div className="mt-3 rounded-lg bg-white/55 px-3 py-2.5 hairline">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-ink-500">
            <span
              className={cn(
                'inline-flex items-center rounded-full px-2 py-0.5 text-[11px]',
                progress.status === 'done'
                  ? 'bg-jade-500/10 text-jade-600'
                  : progress.status === 'running'
                    ? 'bg-seal-500/10 text-seal-600'
                    : 'bg-ink-900/[0.06] text-ink-500'
              )}
            >
              {progress.status === 'done'
                ? '已完成'
                : progress.status === 'running'
                  ? '生成中'
                  : progress.status === 'stopped'
                    ? '已停止'
                    : '失败'}
            </span>
            <span className="text-[11px] font-medium text-ink-800">批量生成 · {progress.total} 章</span>
            <span className="num ml-auto text-[11px] text-ink-500">
              已完成 {progress.done}/{progress.total} 章
              {progress.failed ? ` · 失败 ${progress.failed}` : ''}
              {progress.skipped ? ` · 跳过 ${progress.skipped}` : ''}
            </span>
          </div>
          <div className="mt-2 h-1 overflow-hidden rounded-full bg-ink-900/[0.06]">
            <div
              className="h-full rounded-full bg-ink-900/60 transition-all"
              style={{
                width: `${Math.min(
                  100,
                  ((progress.done + progress.failed + progress.skipped) / Math.max(1, progress.total)) * 100
                )}%`,
              }}
            />
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-ink-400">
            {progress.elapsedMs > 0 && <span className="num">耗时 {Math.round(progress.elapsedMs / 1000)}s</span>}
            <span className="num">{progress.cost} 积分</span>
            {progress.done + progress.failed > 0 && (
              <span className="num">平均 {Math.round(progress.elapsedMs / (progress.done + progress.failed) / 1000)}s/章</span>
            )}
            {progress.checkFail > 0 && <span className="num">预验 {progress.checkFail} 项未过</span>}
            {watching && progress.current && (
              <span className="flex min-w-0 items-center gap-1.5 text-ink-500">
                <Loader2 size={11} className="animate-spin" />
                <span className="truncate">{progress.current}</span>
              </span>
            )}
          </div>

          <div className="mt-2 max-h-64 overflow-y-auto pr-1">
            {progress.units.length === 0 ? (
              <p className="py-1.5 text-[11px] text-ink-400">单元明细准备中…</p>
            ) : (
              progress.units.map((u) => (
                <div key={u.id} className="border-b border-ink-900/[0.05] py-1.5 last:border-0">
                  <div className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate text-[11px] text-ink-700">
                      第 {u.chapterIdx} 章 · {u.title || '未命名'}
                    </span>
                    {(u.cost > 0 || u.elapsedMs > 0) && (
                      <span className="num shrink-0 text-[11px] text-ink-400">
                        {u.cost > 0 ? `${u.cost} 积分` : ''}
                        {u.cost > 0 && u.elapsedMs > 0 ? ' · ' : ''}
                        {u.elapsedMs > 0 ? `${Math.round(u.elapsedMs / 1000)}s` : ''}
                      </span>
                    )}
                    {u.status === 'failed' && (
                      <button
                        className="shrink-0 text-[11px] text-seal-600 underline-offset-2 hover:underline disabled:opacity-50"
                        disabled={retryBusyId !== null}
                        onClick={() => void retryUnit(u.id)}
                      >
                        重试
                      </button>
                    )}
                    <span className={cn('shrink-0 rounded-full px-1.5 py-0.5 text-[11px]', UNIT_TONE[u.status])}>
                      {UNIT_LABEL[u.status]}
                    </span>
                  </div>
                  {u.status === 'failed' && u.error && (
                    <p className="mt-0.5 break-all text-[11px] text-seal-600/80">{u.error.slice(0, 120)}</p>
                  )}
                </div>
              ))
            )}
          </div>

          <p className="mt-1.5 text-[11px] text-ink-400">
            任务在服务端运行，关闭页面或重启服务后会从断点继续；停止后已完成章节保留，未开始的章节不会留下半成品。失败可单条重试。
          </p>
        </div>
      )}
    </Card>
  );
}
