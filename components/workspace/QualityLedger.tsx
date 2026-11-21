'use client';

import { useEffect, useState } from 'react';
import { Check, Loader2, RefreshCw, ShieldCheck, X } from 'lucide-react';
import { listQualityLedgerAction, resolveQualityIssueAction, type QualityRunRow } from '@/lib/actions/quality';
import { Badge, Card, EmptyState, SectionHeading } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/Toast';
import { timeAgo } from '@/lib/utils';

const SEVERITY: Record<string, { label: string; tone: 'red' | 'amber' | 'default' | 'ink' }> = {
  blocker: { label: '阻断', tone: 'red' },
  high: { label: '高', tone: 'red' },
  medium: { label: '中', tone: 'amber' },
  low: { label: '低', tone: 'default' },
  info: { label: '提示', tone: 'ink' },
};

const SCOPE_LABEL: Record<string, string> = {
  chapter: '单章检查',
  volume: '卷级检查',
  book: '全书检查',
};

function runNote(summary: string): string {
  try {
    const parsed = JSON.parse(summary) as { note?: string; count?: number };
    return parsed.note || (parsed.count != null ? `${parsed.count} 条问题` : '');
  } catch {
    return summary || '';
  }
}

/** 质量台账：把 quality_runs / quality_issues 的历史记录接进质量防线 */
export default function QualityLedger({ workId, refreshKey = 0 }: { workId: number; refreshKey?: number }) {
  const [runs, setRuns] = useState<QualityRunRow[]>([]);
  const [open, setOpen] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<number | null>(null);
  const [tick, setTick] = useState(0);
  const { toast } = useToast();

  useEffect(() => {
    let alive = true;
    setLoading(true);
    listQualityLedgerAction(workId, 8).then((res) => {
      if (!alive) return;
      setLoading(false);
      if (res.ok) {
        setRuns(res.runs);
        setOpen(res.open as Record<string, number>);
      } else {
        toast(res.error || '读取质量记录失败', 'error');
      }
    });
    return () => {
      alive = false;
    };
  }, [workId, refreshKey, tick, toast]);

  const resolveIssue = (issueId: number, status: 'resolved' | 'ignored') => {
    setBusy(issueId);
    resolveQualityIssueAction(workId, issueId, status).then((res) => {
      setBusy(null);
      if (res.ok) {
        toast(status === 'resolved' ? '已标记修复' : '已忽略', 'success');
        setTick((n) => n + 1);
      } else {
        toast(res.error || '更新失败', 'error');
      }
    });
  };

  const openTotal = Object.values(open).reduce((sum, n) => sum + Number(n || 0), 0);

  return (
    <Card>
      <SectionHeading
        title="质量台账"
        desc="每次规则检查或 AI 审稿都会落库，问题可逐条标记修复或忽略，刷新后仍然保留。"
        action={
          <button type="button" onClick={() => setTick((n) => n + 1)} disabled={loading} className="btn-ghost !py-1.5 !text-[10.5px]">
            {loading ? <Loader2 size={11} className="animate-spin" /> : <RefreshCw size={11} />} 刷新
          </button>
        }
      />

      <div className="mb-3 flex flex-wrap gap-1.5">
        {(['blocker', 'high', 'medium', 'low', 'info'] as const).map((key) => (
          <span key={key} className="inline-flex items-center gap-1 rounded-full bg-white/60 px-2.5 py-1 text-[9.5px] text-ink-500 hairline">
            <span className="h-1.5 w-1.5 rounded-full" style={{ background: key === 'blocker' || key === 'high' ? '#b4453c' : key === 'medium' ? '#c9a14a' : '#9aa1a9' }} />
            {SEVERITY[key].label}
            <span className="num text-ink-800">{open[key] || 0}</span>
          </span>
        ))}
        <span className="ml-auto text-[9.5px] text-ink-400">
          {openTotal ? `${openTotal} 条未处理` : '当前没有未处理问题'}
        </span>
      </div>

      {loading && !runs.length && (
        <p className="py-8 text-center text-[11px] text-ink-400"><Loader2 size={14} className="mr-1 inline animate-spin" /> 正在读取质量记录…</p>
      )}

      {!loading && !runs.length && (
        <EmptyState
          icon={<ShieldCheck size={18} />}
          title="还没有质量记录"
          desc="点上方「开始审稿」跑一次检查，结果会自动写入台账。规则检查免费，AI 审稿按模型计费。"
        />
      )}

      <div className="space-y-3">
        {runs.map((run) => {
          const openIssues = run.issues.filter((i) => i.status === 'open');
          return (
            <div key={run.id} className="rounded-xl bg-white/55 p-3 hairline">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge tone="default" className="!px-2 !py-0.5 !text-[8.5px]">
                    {SCOPE_LABEL[run.scope] || run.scope}
                  </Badge>
                  <span className="text-[10px] text-ink-500">{runNote(run.summary)}</span>
                </div>
                <span className="text-[9px] text-ink-400">
                  {timeAgo(run.created_at)} · {run.issues.length} 条 · 未处理 {openIssues.length}
                </span>
              </div>

              {run.issues.length > 0 && (
                <div className="mt-2 space-y-1.5">
                  {run.issues.slice(0, 12).map((issue) => {
                    const meta = SEVERITY[issue.severity] || SEVERITY.info;
                    const closed = issue.status !== 'open';
                    return (
                      <div key={issue.id} className="rounded-lg bg-white/60 px-2.5 py-2 hairline">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Badge tone={meta.tone} className="!px-1.5 !py-0.5 !text-[8px]">{meta.label}</Badge>
                              <span className="text-[10px] font-medium text-ink-800">{issue.title}</span>
                              {issue.position && <span className="text-[8.5px] text-ink-400">{issue.position}</span>}
                              {closed && <Badge tone="green" className="!px-1.5 !py-0.5 !text-[8px]">{issue.status === 'resolved' ? '已修复' : issue.status === 'superseded' ? '已更新' : '已忽略'}</Badge>}
                            </div>
                            {issue.evidence && <p className="mt-1 line-clamp-2 text-[9px] leading-relaxed text-ink-500">证据：{issue.evidence}</p>}
                            {issue.suggestion && <p className="mt-0.5 line-clamp-2 text-[9px] leading-relaxed text-ink-400">建议：{issue.suggestion}</p>}
                          </div>
                          {!closed && (
                            <div className="flex shrink-0 gap-1">
                              <button
                                type="button"
                                onClick={() => resolveIssue(issue.id, 'resolved')}
                                disabled={busy === issue.id}
                                className="rounded-full bg-jade-50 px-2 py-1 text-[8.5px] text-jade-700 hover:bg-jade-100"
                              >
                                {busy === issue.id ? <Loader2 size={8} className="animate-spin" /> : <Check size={8} />} 已修复
                              </button>
                              <button
                                type="button"
                                onClick={() => resolveIssue(issue.id, 'ignored')}
                                disabled={busy === issue.id}
                                className="rounded-full bg-ink-900/[0.04] px-2 py-1 text-[8.5px] text-ink-500 hover:bg-ink-900/[0.08]"
                              >
                                <X size={8} /> 忽略
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                  {run.issues.length > 12 && (
                    <p className="text-[8.5px] text-ink-400">仅展示前 12 条，完整记录已落库。</p>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </Card>
  );
}
