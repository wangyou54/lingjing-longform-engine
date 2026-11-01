'use client';

import { Select } from '@/components/ui/Select';
import { useMemo, useState, useTransition } from 'react';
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
  ChevronDown,
  ArrowRight,
  CheckCircle2,
  XCircle,
  Sparkles,
} from 'lucide-react';
import type { WorkspaceData } from '@/lib/workspace';
import { consistencyAction } from '@/lib/actions/write';
import { Badge, Card, Progress, SectionHeading } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/Toast';
import { cn, parseJSON, timeAgo } from '@/lib/utils';

const SEVERITY: Record<string, { label: string; dot: string; badge: 'red' | 'amber' | 'default' }> = {
  red: { label: '红色 · 当日必处理', dot: 'bg-seal-500', badge: 'red' },
  yellow: { label: '黄色 · 本章处理', dot: 'bg-[#c9a14a]', badge: 'amber' },
  green: { label: '绿色 · 卷末统一处理', dot: 'bg-jade-500', badge: 'default' },
};

export default function QualityTab({ data }: { data: WorkspaceData }) {
  const { work, pitfalls, issues, reports, rhythm, golden, chapters, volumes } = data;
  const [volumeId, setVolumeId] = useState<number | null>(volumes[0]?.id ?? null);
  const [aiIssues, setAiIssues] = useState<any[] | null>(null);
  const [runInfo, setRunInfo] = useState<any>(null);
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

  const runCheck = () =>
    start(async () => {
      const res = await consistencyAction(work.id, volumeId);
      if (res.ok) {
        setAiIssues(res.aiIssues || []);
        setRunInfo(res.meta);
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
      <div className="grid gap-2.5 sm:grid-cols-3">
        {[
          ['red', counts.red, '当日必处理', '影响后续章节：忘设定、世界观矛盾、剧情跑偏'],
          ['yellow', counts.yellow, '本章处理', '只影响本章：因果生硬、人物状态矛盾'],
          ['green', counts.green, '卷末统一处理', '只影响观感：伏笔漏收、内容水、开头平淡'],
        ].map(([key, count, label, desc]) => {
          const s = SEVERITY[key];
          return (
            <div key={key} className="card-flat bg-white/55 p-4">
              <div className="flex items-center gap-2">
                <span className={cn('h-2 w-2 rounded-full', s.dot)} />
                <p className="text-[10px] font-medium text-ink-500">{label}</p>
                <span className="num ml-auto text-[18px] font-light text-ink-900">{count}</span>
              </div>
              <p className="mt-2 text-[9.5px] leading-relaxed text-ink-400">{desc}</p>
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
        <div className="grid gap-0 lg:grid-cols-4 divide-y lg:divide-x lg:divide-y-0 divide-ink-900/[0.06]">
          {groups.map((g) => {
            const items = (pitfalls as any)[g.key] as { key: string; title: string; pass: boolean; detail: string }[];
            return (
              <div key={g.key} className="p-4">
                <div className="flex items-center gap-2">
                  <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-ink-900/[0.05] text-ink-600">
                    <g.icon size={13} />
                  </span>
                  <div>
                    <p className="text-[11.5px] font-medium text-ink-800">{g.title}</p>
                    <p className="text-[8.5px] text-ink-400">{g.desc}</p>
                  </div>
                </div>
                <div className="mt-3 space-y-1.5">
                  {items.map((item) => (
                    <div key={item.key} className="flex items-start gap-1.5">
                      {item.pass ? <CheckCircle2 size={11} className="mt-0.5 shrink-0 text-jade-500" /> : <XCircle size={11} className="mt-0.5 shrink-0 text-seal-400" />}
                      <div>
                        <p className="text-[9.5px] text-ink-600">{item.title}</p>
                        <p className="text-[8px] leading-relaxed text-ink-400">{item.detail}</p>
                      </div>
                    </div>
                  ))}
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
              title="卷级一致性审查"
              desc="整卷正文连同五类记忆文件全量喂入，按六项清单输出疑似问题，标注出处章节与原文片段。"
              action={
                <div className="flex items-center gap-2">
                  <Select
                    className="!w-auto !py-1.5 !text-[11px]"
                    value={volumeId ? String(volumeId) : ''}
                    onChange={(v) => setVolumeId(v ? Number(v) : null)}
                    menuWidth={200}
                    ariaLabel="审查范围"
                    options={[
                      ...volumes.map((v) => ({ value: String(v.id), label: v.title })),
                      { value: '', label: '全书' },
                    ]}
                  />
                  <button onClick={runCheck} disabled={pending} className="btn-primary !py-2 !text-[11.5px]">
                    {pending ? <Loader2 size={12} className="animate-spin" /> : <Play size={12} />} 开始审查
                  </button>
                </div>
              }
            />
            {runInfo && (
              <div className="mb-3 rounded-lg bg-jade-50/60 px-3 py-2 text-[9.5px] text-jade-700">
                本次审查使用 {runInfo.model}，消耗 {runInfo.cost} 积分。AI 疑似问题 {aiIssues?.length ?? 0} 条，另附结构化规则审查。
              </div>
            )}
            {allIssues.length === 0 ? (
              <div className="flex flex-col items-center py-8 text-center">
                <ShieldCheck size={22} className="text-jade-400" />
                <p className="mt-2 text-[12px] text-ink-600">当前没有检出阻断性问题</p>
                <p className="mt-1 text-[9.5px] text-ink-400">每写完一卷再跑一次全量审查；问题汇总成待修订清单，卷末统一处理。</p>
              </div>
            ) : (
              <div className="space-y-2">
                {allIssues.map((issue, i) => {
                  const s = SEVERITY[issue.severity] || SEVERITY.green;
                  const target = chapters.find((c) => c.idx === Number(issue.chapter));
                  return (
                    <div key={i} className="rounded-xl bg-white/55 p-3 hairline">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={cn('h-1.5 w-1.5 rounded-full', s.dot)} />
                        <Badge tone={s.badge} className="!px-2 !py-0.5 !text-[8.5px]">{issue.type}</Badge>
                        <span className="text-[9px] text-ink-400">第 {issue.chapter} 章</span>
                        {target && (
                          <Link href={`/app/works/${work.id}/chapters/${target.id}`} className="ml-auto text-[9px] text-ink-400 hover:text-ink-800">
                            查看原文 <ArrowRight size={9} className="inline" />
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
              {golden.map((g) => (
                <div key={g.title} className="flex items-center gap-2.5 rounded-xl bg-white/55 px-3 py-2.5 hairline">
                  {g.pass ? <CheckCircle2 size={14} className="shrink-0 text-jade-500" /> : <XCircle size={14} className="shrink-0 text-seal-400" />}
                  <div className="min-w-0 flex-1">
                    <p className="text-[11px] text-ink-700">{g.title}</p>
                    <p className="text-[9px] text-ink-400">{g.detail}</p>
                  </div>
                  <Badge tone={g.pass ? 'green' : 'amber'} className="!px-2 !py-0.5 !text-[8.5px]">{g.pass ? '已通过' : '待打磨'}</Badge>
                </div>
              ))}
            </div>
          </Card>
        </div>

        <aside className="space-y-4">
          <Card>
            <SectionHeading title="节奏健康度" />
            <div className="space-y-3">
              {[
                ['最长连续日常铺垫', `${rhythm.dailyStreak} 章`, rhythm.dailyStreak >= 3],
                ['最长无小高潮间隔', `${rhythm.climaxGap} 章`, rhythm.climaxGap >= 5],
                ['缺钩子章节', `${rhythm.missingHooks.length} 章`, rhythm.missingHooks.length > 0],
                ['超期未回应钩子', `${rhythm.overdueHooks.length} 章`, rhythm.overdueHooks.length > 0],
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
              {!allIssues.length && <p className="py-4 text-center text-[10px] text-ink-400">清单为空。</p>}
            </div>
          </Card>

          <Card className="!bg-ink-900 !text-white">
            <div className="flex items-center gap-2">
              <Sparkles size={14} className="text-white/60" />
              <p className="text-[12px] font-medium">处置优先级</p>
            </div>
            <div className="mt-3 space-y-2 text-[9.5px] text-white/55">
              <p><span className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-seal-400" />影响后续章节：忘设定、世界观矛盾、剧情跑偏 → 当日必处理</p>
              <p><span className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-[#c9a14a]" />只影响本章：因果生硬、时间线冲突 → 本章处理</p>
              <p><span className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-jade-400" />只影响观感：伏笔漏收、内容水、开头平淡 → 卷末统一处理</p>
            </div>
          </Card>
        </aside>
      </div>
    </div>
  );
}
