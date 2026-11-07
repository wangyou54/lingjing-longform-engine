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

interface JobStatus {
  id: number;
  status: 'running' | 'stopped' | 'done' | 'failed';
  total: number;
  done: number;
  failed: number;
  checkFail: number;
  cost: number;
  currentIdx: number | null;
  currentTitle: string;
  lastError: string;
  autoFinalize: boolean;
  overwrite: boolean;
}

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
  const [stopPending, setStopPending] = useState(false);
  const [progress, setProgress] = useState<{
    done: number;
    failed: number;
    cost: number;
    total: number;
    current: string;
    checkFail: number;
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

  // 进入页面时接入服务端正在跑的任务：关闭页面后任务仍在推进
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await fetch(`/api/generate/batch?workId=${workId}`, { cache: 'no-store' });
        if (!res.ok) return;
        const data = (await res.json()) as { job?: JobStatus | null };
        if (!alive || !data.job || data.job.status !== 'running') return;
        setJobId(data.job.id);
        setRunning(true);
        setStopPending(false);
        setProgress({
          done: data.job.done,
          failed: data.job.failed,
          cost: data.job.cost,
          total: data.job.total,
          current: data.job.currentTitle ? `第 ${data.job.currentIdx} 章《${data.job.currentTitle}》` : '',
          checkFail: data.job.checkFail,
        });
      } catch {
        /* 离线时静默，用户仍可手动开始 */
      }
    })();
    return () => {
      alive = false;
    };
  }, [workId]);

  // 轮询任务进度：服务端任务与页面解耦，关页面不影响
  useEffect(() => {
    if (!jobId) return;
    let alive = true;
    const poll = async () => {
      try {
        const res = await fetch(`/api/generate/batch?workId=${workId}&jobId=${jobId}`, { cache: 'no-store' });
        if (!res.ok) return;
        const data = (await res.json()) as { job?: JobStatus | null };
        if (!alive || !data.job) return;
        const job = data.job;
        setProgress({
          done: job.done,
          failed: job.failed,
          cost: job.cost,
          total: job.total,
          current: job.currentTitle ? `第 ${job.currentIdx} 章《${job.currentTitle}》` : '',
          checkFail: job.checkFail,
        });
        if (job.status !== 'running') {
          setRunning(false);
          setJobId(null);
          setStopPending(false);
          if (job.status === 'done') {
            toast(
              `批量完成：成功 ${job.done} 章${job.failed ? `，失败 ${job.failed} 章` : ''} · ${job.cost ?? 0} 积分${
                job.checkFail ? ` · ${job.checkFail} 项规则预验未通过` : ''
              }`,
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
  }, [jobId, workId, toast, router]);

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
    setStopPending(false);
    setProgress({ done: 0, failed: 0, cost: 0, total: plan.chapters.length, current: '', checkFail: 0 });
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

      {running && progress && (
        <div className="mt-3 rounded-lg bg-white/55 px-3 py-2.5 hairline">
          <div className="flex items-center justify-between text-[10.5px] text-ink-500">
            <span className="flex min-w-0 items-center gap-2">
              <Loader2 size={11} className="animate-spin" />
              <span className="truncate">{progress.current || '准备中…'}</span>
            </span>
            <span className="num">
              {progress.done}/{progress.total} 章 · {progress.cost} 积分
              {progress.failed ? ` · 失败 ${progress.failed}` : ''}
              {progress.checkFail ? ` · 预验 ${progress.checkFail} 项未过` : ''}
            </span>
          </div>
          <div className="mt-2 h-1 overflow-hidden rounded-full bg-ink-900/[0.06]">
            <div
              className="h-full rounded-full bg-ink-900/60 transition-all"
              style={{ width: `${Math.min(100, ((progress.done + progress.failed) / Math.max(1, progress.total)) * 100)}%` }}
            />
          </div>
          <p className="mt-1.5 text-[10px] text-ink-400">
            任务在服务端运行，关闭页面或重启服务后会从断点继续；停止后已完成章节保留，未开始的章节不会留下半成品。
          </p>
        </div>
      )}
    </Card>
  );
}
