'use client';

import { Select } from '@/components/ui/Select';
import { ReaderSimPanel } from './ReaderSimPanel';
import { useEffect, useMemo, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ShieldCheck,
  AlertTriangle,
  Clock3,
  CalendarDays,
  BookMarked,
  Loader2,
  Play,
  ArrowRight,
  CheckCircle2,
  XCircle,
  Sparkles,
} from 'lucide-react';
import type { WorkspaceData } from '@/lib/workspace';
import { consistencyAction } from '@/lib/actions/write';
import { latestReviewReportAction, reviewChapterBatchAction } from '@/lib/actions/qa';
import { saveQualityRunAction } from '@/lib/actions/quality';
import { AiModelPicker } from '@/components/workspace/AiModelPicker';
import QaTextPanel from '@/components/workspace/QaTextPanel';
import QualityLedger from '@/components/workspace/QualityLedger';
import { Badge, Card, Progress, SectionHeading } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/Toast';
import { cn, parseJSON, timeAgo } from '@/lib/utils';

const SEVERITY: Record<string, { label: string; short: string; dot: string; badge: 'red' | 'amber' | 'default'; icon: typeof AlertTriangle }> = {
  red: { label: '红色 · 当日必处理', short: '当日', dot: 'bg-seal-500', badge: 'red', icon: AlertTriangle },
  yellow: { label: '黄色 · 本章处理', short: '本章', dot: 'bg-[#c9a14a]', badge: 'amber', icon: Clock3 },
  green: { label: '绿色 · 卷末统一处理', short: '卷末', dot: 'bg-jade-500', badge: 'default', icon: ShieldCheck },
};

export default function QualityTab({ data }: { data: WorkspaceData }) {
  const { work, pitfalls, issues, reports, rhythm, golden, chapters, volumes } = data;
  const [volumeId, setVolumeId] = useState<number | null>(volumes[0]?.id ?? null);
  const [scope, setScope] = useState<'chapter' | 'volume' | 'book'>('volume');
  const [chapterId, setChapterId] = useState<number | null>(data.chapters[0]?.id ?? null);
  const [modelId, setModelId] = useState<number | null>(data.preferredModelId ?? data.models[0]?.id ?? null);
  const [reviewMeta, setReviewMeta] = useState<{ score: number; verdict: string; cost: number; model: string; strengths: string[] } | null>(null);
  const [batchProgress, setBatchProgress] = useState<{ done: number; total: number } | null>(null);
  const [aiIssues, setAiIssues] = useState<any[] | null>(null);
  const [runInfo, setRunInfo] = useState<any>(null);
  const [ledgerKey, setLedgerKey] = useState(0);
  const [pending, start] = useTransition();
  const { toast } = useToast();
  const router = useRouter();

  const storedReport = reports[0];
  const reportIssues = useMemo(() => {
    if (aiIssues) return aiIssues;
    if (!storedReport) return [];
    return parseJSON<any[]>(storedReport.issues, []);
  }, [aiIssues, storedReport]);

  const allIssues = useMemo(() => {
    const merged = [...(issues as any[])];
    for (const ai of reportIssues) {
      if (!merged.some((m) => m.issue === ai.issue)) merged.push(ai);
    }
    return merged;
  }, [issues, reportIssues]);

  const counts = {
    red: allIssues.filter((i) => i.severity === 'red').length,
    yellow: allIssues.filter((i) => i.severity === 'yellow').length,
    green: allIssues.filter((i) => i.severity !== 'red' && i.severity !== 'yellow').length,
  };

  // 切到单章范围时带出上一次的评审报告，刷新后结论不丢
  useEffect(() => {
    if (scope !== 'chapter' || !chapterId) return;
    let alive = true;
    latestReviewReportAction(work.id, chapterId).then((res) => {
      if (!alive || !res.ok || !res.report) return;
      setAiIssues(res.report.issues);
      setReviewMeta({
        score: res.report.score,
        verdict: res.report.verdict,
        cost: 0,
        model: '',
        strengths: res.report.strengths,
      });
      setRunInfo(null);
    });
    return () => {
      alive = false;
    };
  }, [scope, chapterId, work.id]);

  const runCheck = () =>
    start(async () => {
      setBatchProgress(null);
      if (scope === 'chapter') {
        if (!chapterId) return toast('先选择要审的章节', 'error');
        let reportId: number | null = null;
        let all: any[] = [];
        let cost = 0;
        let model = '';
        let score = 0;
        let verdict = '';
        let strengths: string[] = [];
        let total = 0;
        let index = 0;
        // 分批推进：每批独立结算，失败只影响当前批
        while (index < 64) {
          const res = await reviewChapterBatchAction({ workId: work.id, chapterId, reportId, batchIndex: index, modelId });
          if (!res.ok) {
            toast(`${res.error}${all.length ? `（已完成 ${all.length} 条结论已保存）` : ''}`, 'error');
            break;
          }
          reportId = res.reportId;
          total = res.progress.total;
          all = all.filter((x) => !res.issues.some((n) => n.para === x.para && n.issue === x.issue)).concat(res.issues);
          cost += res.meta.cost ?? 0;
          model = res.meta.model;
          score = res.score;
          verdict = res.verdict;
          strengths = res.strengths;
          setAiIssues([...all]);
          setBatchProgress(res.progress);
          if (res.progress.done >= total) break;
          index = res.progress.done;
        }
        if (reportId) {
          setReviewMeta({ score, verdict, cost, model, strengths });
          setRunInfo(null);
          const saved = await saveQualityRunAction(work.id, {
            chapterId,
            scope: 'chapter',
            summary: `AI 审稿 · ${score} 分${verdict ? ` · ${verdict}` : ''}`,
            issues: all,
          });
          if (saved.ok) setLedgerKey((n) => n + 1);
          toast(`本章评审完成 · ${score} 分 · ${all.length} 条问题${cost ? ` · ${cost} 积分` : ''}`, 'success');
          router.refresh();
        }
        return;
      }
      const res = await consistencyAction(work.id, scope === 'book' ? null : volumeId, modelId);
      if (res.ok) {
        setAiIssues(res.aiIssues || []);
        setRunInfo(res.meta);
        setReviewMeta(null);
        const saved = await saveQualityRunAction(work.id, {
          chapterId: null,
          scope,
          summary: `一致性审查 · ${scope === 'volume' ? '所选卷' : '全书'}`,
          issues: [...(issues as any[]), ...(res.aiIssues || [])],
        });
        if (saved.ok) setLedgerKey((n) => n + 1);
        toast(`一致性审查完成 · 发现 ${res.aiIssues?.length ?? 0} 条 AI 疑似问题`, 'success');
        router.refresh();
      } else toast(res.error || '审查失败', 'error');
    });

  const groups = [
    { key: 'writePre', title: '写前三分钟检查', icon: Clock3, desc: '系统自动完成并打勾' },
    { key: 'writePost', title: '写后五分钟检查', icon: CalendarDays, desc: '按五标准过初稿、生成摘要、登记伏笔' },
    { key: 'weekly', title: '每周检查', icon: BookMarked, desc: '节奏分布、大纲领先、临近回收伏笔' },
    { key: 'volume', title: '每卷检查', icon: ShieldCheck, desc: '六项一致性审查' },
  ] as const;

  return (
    <div className="space-y-4">
      <div className="grid gap-2 sm:grid-cols-3">
        {[
          ['red', counts.red, '当日必处理', '影响后续章节：忘设定、世界观矛盾、剧情跑偏'],
          ['yellow', counts.yellow, '本章处理', '只影响本章：因果生硬、人物状态矛盾'],
          ['green', counts.green, '卷末统一处理', '只影响观感：伏笔漏收、内容水、开头平淡'],
        ].map(([key, count, label, desc]) => {
          const s = SEVERITY[key];
          const Icon = s.icon;
          return (
            <div key={key} className={cn('card-flat flex items-center gap-3 p-3', count ? 'bg-white/70' : 'bg-white/45')}>
              <span className={cn('flex h-7 w-7 shrink-0 items-center justify-center rounded-lg', count ? 'bg-ink-900/[0.05]' : 'bg-ink-900/[0.03]')}>
                <Icon size={13} className={count ? 'text-ink-700' : 'text-ink-400'} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-1.5 text-[10px] font-medium text-ink-600">
                  <span className={cn('h-1.5 w-1.5 rounded-full', s.dot)} />
                  {label}
                </p>
                <p className="mt-0.5 line-clamp-1 text-[9px] leading-relaxed text-ink-400" title={String(desc)}>{desc}</p>
              </div>
              <span className={cn('num shrink-0 text-[17px] font-light', count ? 'text-ink-900' : 'text-ink-300')}>{count}</span>
            </div>
          );
        })}
      </div>

      <Card className="!p-0">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-ink-900/[0.06] px-5 py-4">
          <div>
            <h2 className="text-[15px] font-semibold text-ink-900">十二通病防控中心</h2>
            <p className="mt-0.5 text-[10.5px] text-ink-400">内嵌在写作流里的实时检查器，不是事后救火表。</p>
          </div>
          <Badge tone={counts.red ? 'red' : 'green'}>{counts.red ? `${counts.red} 个红色问题` : '暂无红色阻断'}</Badge>
        </div>
        <div className="grid gap-0 divide-y divide-ink-900/[0.06] lg:grid-cols-4 lg:divide-x lg:divide-y-0">
          {groups.map((g) => {
            const items = (pitfalls as any)[g.key] as { key: string; title: string; pass: boolean; detail: string }[];
            const failed = items.filter((i) => !i.pass);
            const passed = items.filter((i) => i.pass);
            return (
              <div key={g.key} className="p-4">
                <div className="flex items-start gap-2">
                  <span className={cn('flex h-7 w-7 shrink-0 items-center justify-center rounded-lg', failed.length ? 'bg-seal-50 text-seal-500' : 'bg-jade-50 text-jade-600')}>
                    <g.icon size={13} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <p className="text-[11.5px] font-medium text-ink-800">{g.title}</p>
                      <span className={cn('num ml-auto shrink-0 text-[9px]', failed.length ? 'text-seal-600' : 'text-ink-400')}>
                        {failed.length ? `${failed.length} 待处理` : '全部通过'}
                      </span>
                    </div>
                    <p className="text-[8.5px] text-ink-400">{g.desc}</p>
                  </div>
                </div>
                <div className="mt-3 space-y-1.5">
                  {failed.map((item) => (
                    <div key={item.key} className="flex items-start gap-1.5 rounded-lg bg-seal-50/40 px-2 py-1.5">
                      <XCircle size={11} className="mt-0.5 shrink-0 text-seal-400" />
                      <div className="min-w-0">
                        <p className="text-[9.5px] font-medium text-ink-700">{item.title}</p>
                        <p className="mt-0.5 text-[8px] leading-relaxed text-ink-400">{item.detail}</p>
                      </div>
                    </div>
                  ))}
                  {!failed.length && (
                    <div className="flex items-center gap-1.5 text-[9px] text-jade-700">
                      <CheckCircle2 size={11} className="shrink-0 text-jade-500" />
                      {items.length} 项全部通过
                    </div>
                  )}
                  {passed.length > 0 && (
                    <details className="group/pass">
                      <summary className="cursor-pointer list-none text-[8.5px] text-ink-400 hover:text-ink-700">
                        {failed.length ? `已通过 ${passed.length} 项，展开查看` : `展开 ${passed.length} 项明细`}
                      </summary>
                      <div className="mt-1.5 space-y-1 border-l border-jade-500/20 pl-2">
                        {passed.map((item) => (
                          <div key={item.key} className="flex items-start gap-1.5">
                            <CheckCircle2 size={10} className="mt-0.5 shrink-0 text-jade-400" />
                            <div className="min-w-0">
                              <p className="text-[9px] text-ink-500">{item.title}</p>
                              <p className="text-[8px] leading-relaxed text-ink-400">{item.detail}</p>
                            </div>
                          </div>
                        ))}
                      </div>
                    </details>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </Card>

      <div className="grid gap-4 lg:grid-cols-[1fr_330px]">
        <div className="space-y-4">
          <Card>
            <SectionHeading
              title="AI 审稿 · 一致性审查"
              desc="单章按段落定位、卷/全书按章节定位；与下方规则检查合并成同一份问题清单，不另立一套结论。"
              action={
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <AiModelPicker models={data.models} value={modelId} onChange={setModelId} compact />
                  <Select
                    className="!w-auto !max-w-[110px] !py-1.5 !text-[11px]"
                    value={scope}
                    onChange={(v) => setScope((v || 'volume') as 'chapter' | 'volume' | 'book')}
                    menuWidth={140}
                    ariaLabel="审稿范围"
                    options={[
                      { value: 'chapter', label: '单章' },
                      { value: 'volume', label: '所选卷' },
                      { value: 'book', label: '全书' },
                    ]}
                  />
                  {scope === 'chapter' ? (
                    <Select
                      className="!w-auto !max-w-[150px] !py-1.5 !text-[11px]"
                      value={chapterId ? String(chapterId) : ''}
                      onChange={(v) => setChapterId(v ? Number(v) : null)}
                      menuWidth={240}
                      ariaLabel="选择章节"
                      options={chapters.map((c) => ({ value: String(c.id), label: `第 ${c.idx} 章 · ${c.title}` }))}
                    />
                  ) : scope === 'volume' ? (
                    <Select
                      className="!w-auto !max-w-[150px] !py-1.5 !text-[11px]"
                      value={volumeId ? String(volumeId) : ''}
                      onChange={(v) => setVolumeId(v ? Number(v) : null)}
                      menuWidth={200}
                      ariaLabel="审查范围"
                      options={volumes.map((v) => ({ value: String(v.id), label: v.title }))}
                    />
                  ) : null}
                  <button onClick={runCheck} disabled={pending} className="btn-primary shrink-0 whitespace-nowrap !py-2 !text-[11.5px]">
                    {pending ? <Loader2 size={12} className="animate-spin" /> : <Play size={12} />} {pending ? '审稿中' : '开始审稿'}
                  </button>
                </div>
              }
            />
            {runInfo && (
              <div className="mb-3 rounded-lg bg-jade-50/60 px-3 py-2 text-[9.5px] text-jade-700">
                本次审查使用 {runInfo.model}，消耗 {runInfo.cost} 积分。AI 疑似问题 {aiIssues?.length ?? 0} 条，另附结构化规则审查。
              </div>
            )}
            {reviewMeta && (
              <div className="mb-3 rounded-lg bg-white/60 px-3 py-2.5 hairline">
                <p className="flex flex-wrap items-center gap-2 text-[10px] text-ink-500">
                  <span className="text-[15px] font-light text-ink-900 num">{reviewMeta.score || '—'}</span>
                  <span>分 · {reviewMeta.verdict || '暂无总评'}</span>
                  {reviewMeta.cost > 0 && <span className="num text-ink-400">· {reviewMeta.cost} 积分</span>}
                </p>
                {reviewMeta.strengths.length > 0 && (
                  <p className="mt-1 line-clamp-2 text-[9.5px] leading-relaxed text-ink-400">本章成立之处：{reviewMeta.strengths.join('；')}</p>
                )}
              </div>
            )}
            {pending && (
              <div className="mb-2 flex items-center gap-2 rounded-lg bg-ink-900/[0.03] px-3 py-2 text-[9.5px] text-ink-500" role="status" aria-live="polite">
                <Loader2 size={11} className="shrink-0 animate-spin" />
                {scope === 'chapter'
                  ? `正在分批审读本章${batchProgress ? `（${batchProgress.done}/${batchProgress.total} 批）` : ''}，失败批次会自动退款。`
                  : '正在全量审查，完成后下方结果会自动刷新（本次结果不会清空已存报告）。'}
              </div>
            )}
            {allIssues.length === 0 ? (
              <div className="flex flex-col items-center py-5 text-center">
                <ShieldCheck size={20} className="text-jade-400" />
                <p className="mt-2 text-[12px] text-ink-600">当前没有检出阻断性问题</p>
                <p className="mt-1 max-w-md text-[9.5px] leading-relaxed text-ink-400">每写完一卷再跑一次全量审查；问题会汇总到右侧「待修订清单」，卷末统一处理。</p>
              </div>
            ) : (
              <div className="space-y-2">
                {allIssues.map((issue, i) => {
                  const s = SEVERITY[issue.severity] || SEVERITY.green;
                  const Icon = s.icon;
                  const target = chapters.find((c) => c.idx === Number(issue.chapter));
                  return (
                    <div key={i} className="rounded-xl bg-white/55 p-3 hairline">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={cn('flex items-center gap-1 text-[8.5px]', issue.severity === 'red' ? 'text-seal-600' : issue.severity === 'yellow' ? 'text-[#a07d2c]' : 'text-ink-400')}>
                          <Icon size={10} />{s.short}
                        </span>
                        <Badge tone={s.badge} className="!px-2 !py-0.5 !text-[8.5px]">{issue.type}</Badge>
                        <span className="text-[9px] text-ink-400">第 {issue.chapter} 章{issue.para ? ` · 第 ${issue.para} 段` : ''}</span>
                        {target && (
                          <Link href={`/app/works/${work.id}/chapters/${target.id}`} className="ml-auto whitespace-nowrap text-[9px] text-ink-500 hover:text-ink-900">
                            打开第 {issue.chapter} 章 <ArrowRight size={9} className="inline" />
                          </Link>
                        )}
                      </div>
                      <p className="mt-1.5 text-[11px] font-medium leading-relaxed text-ink-800">{issue.issue}</p>
                      {issue.excerpt && <p className="mt-1 line-clamp-2 rounded bg-ink-900/[0.03] px-2 py-1.5 text-[9px] leading-relaxed text-ink-400">原文：{issue.excerpt}</p>}
                      {issue.suggestion && <p className="mt-1 text-[9.5px] leading-relaxed text-ink-500">建议：{issue.suggestion}</p>}
                    </div>
                  );
                })}
              </div>
            )}
            {storedReport && (
              <p className="mt-3 text-[9px] text-ink-400">上次审查：{timeAgo(storedReport.created_at)} · {storedReport.summary}</p>
            )}
          </Card>

          <Card>
            <SectionHeading title="黄金三章打磨" desc="第一章是否抛出冲突或悬念，第二章是否立住主角，第三章是否给出追读理由。" />
            <div className="space-y-2">
              {golden.map((g, i) => {
                const target = chapters[i];
                return (
                  <div key={g.title} className={cn('flex items-center gap-2.5 rounded-xl px-3 py-2.5 hairline', g.pass ? 'bg-white/50' : 'bg-seal-50/25')}>
                    {g.pass ? <CheckCircle2 size={14} className="shrink-0 text-jade-500" /> : <XCircle size={14} className="shrink-0 text-seal-400" />}
                    <div className="min-w-0 flex-1">
                      <p className="text-[11px] text-ink-700">{g.title}</p>
                      <p className="line-clamp-1 text-[9px] text-ink-400" title={g.detail}>{g.detail}</p>
                    </div>
                    {!g.pass && target && (
                      <Link href={`/app/works/${work.id}/chapters/${target.id}`} className="shrink-0 whitespace-nowrap text-[9px] text-ink-500 hover:text-ink-900">
                        去打磨 <ArrowRight size={9} className="inline" />
                      </Link>
                    )}
                    <Badge tone={g.pass ? 'green' : 'amber'} className="shrink-0 !px-2 !py-0.5 !text-[8.5px]">{g.pass ? '已通过' : '待打磨'}</Badge>
                  </div>
                );
              })}
            </div>
          </Card>

          <QaTextPanel data={data} kind="proofread" />
          <QaTextPanel data={data} kind="deai" />
        </div>

        <aside className="space-y-4 lg:self-start">
          <Card>
            <SectionHeading title="节奏健康度" />
            <div className="space-y-3">
              {[
                ['最长连续日常铺垫', `${rhythm.dailyStreak} 章`, rhythm.dailyStreak >= 3],
                ['最长无小高潮间隔', `${rhythm.climaxGap} 章`, rhythm.climaxGap >= 5],
                ['缺钩子章节', `${rhythm.missingHooks.length} 章`, rhythm.missingHooks.length > 0],
                ['超期未回应钩子', `${rhythm.overdueHooks.length} 章`, rhythm.overdueHooks.length > 0],
                ['对话占比', `${Math.round((rhythm.dialogueRatio || 0) * 100)}%`, (rhythm.dialogueRatio || 0) < 0.15 || (rhythm.dialogueRatio || 0) > 0.75],
                [
                  '场景切换',
                  `${(rhythm.sceneSwitchRate || 0).toFixed(1)} 次/千字`,
                  (rhythm.sceneSwitchRate || 0) > 4,
                ],
              ].map(([label, value, warn]) => (
                <div key={label as string}>
                  <div className="flex justify-between text-[10px]">
                    <span className="text-ink-500">{label}</span>
                    <span className={cn('num', warn ? 'text-seal-600' : 'text-ink-700')}>{value}</span>
                  </div>
                  <Progress value={warn ? 80 : 25} tone={warn ? 'seal' : 'jade'} className="mt-1.5" />
                </div>
              ))}
            </div>
            <div className="mt-3 space-y-1">
              {rhythm.issues.map((issue, i) => (
                <p key={i} className="text-[9px] leading-relaxed text-ink-500">· {issue}</p>
              ))}
              {!rhythm.issues.length && <p className="text-[9px] text-jade-600">· 节奏经验法则通过。</p>}
            </div>
          </Card>

          <Card>
            <SectionHeading title="待修订清单" desc="问题不在当卷边写边改，汇总到卷末统一处理。" />
            <div className="max-h-[330px] space-y-1.5 overflow-y-auto">
              {allIssues.slice(0, 8).map((issue, i) => (
                <div key={i} className="flex items-start gap-2 rounded-lg bg-white/55 px-2.5 py-2 hairline">
                  <span className={cn('mt-1 h-1.5 w-1.5 shrink-0 rounded-full', (SEVERITY[issue.severity] || SEVERITY.green).dot)} />
                  <p className="line-clamp-2 text-[9px] leading-relaxed text-ink-500">第 {issue.chapter} 章 · {issue.issue}</p>
                </div>
              ))}
              {!allIssues.length && (
                <p className="rounded-lg bg-ink-900/[0.03] px-2.5 py-3 text-center text-[9px] leading-relaxed text-ink-400">
                  暂无待修订项。审查发现的问题会先汇总到这里，卷末统一处理。
                </p>
              )}
            </div>
          </Card>

          <Card className="!bg-white/55">
            <div className="flex items-center gap-2">
              <Sparkles size={13} className="text-ink-400" />
              <p className="text-[11.5px] font-medium text-ink-700">处置优先级</p>
            </div>
            <div className="mt-2.5 space-y-1.5 text-[9px] leading-relaxed text-ink-500">
              {(['red', 'yellow', 'green'] as const).map((k) => {
                const s = SEVERITY[k];
                const Icon = s.icon;
                return (
                  <p key={k} className="flex items-start gap-1.5">
                    <Icon size={10} className={cn('mt-0.5 shrink-0', k === 'red' ? 'text-seal-500' : k === 'yellow' ? 'text-[#a07d2c]' : 'text-jade-600')} />
                    <span><span className="font-medium text-ink-700">{s.label.split(' · ')[1]}</span>：{k === 'red' ? '忘设定、世界观矛盾、剧情跑偏' : k === 'yellow' ? '因果生硬、时间线冲突' : '伏笔漏收、内容水、开头平淡'}</span>
                  </p>
                );
              })}
            </div>
          </Card>
        </aside>
      </div>

      <QualityLedger workId={work.id} refreshKey={ledgerKey} />

      {/* 读者模拟器（方案 6.42.4）：五类阅读偏好的反馈 + 原文证据，不代表真实读者数据 */}
      <ReaderSimPanel workId={work.id} chapters={chapters.map((c) => ({ id: c.id, idx: c.idx, title: c.title }))} />
    </div>
  );
}
