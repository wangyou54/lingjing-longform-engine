'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState, useTransition } from 'react';
import {
  Database,
  ArrowRight,
  CheckCircle2,
  Circle,
  AlertTriangle,
  ChevronRight,
  GitBranch,
  Clock3,
  BookOpen,
  ShieldCheck,
  Cpu,
  Trash2,
  Bell,
  CheckCheck,
} from 'lucide-react';
import type { WorkspaceData } from '@/lib/workspace';
import { resolveBookPlan, wordLabel } from '@/lib/plan';
import { Badge, Card, Progress, SectionHeading } from '@/components/ui/primitives';
import { ConfirmButton } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import { deleteWork } from '@/lib/actions/work';
import { markNotificationsReadAction } from '@/lib/actions/notifications';
import { fmt, timeAgo, parseJSON } from '@/lib/utils';
import JourneyCard from './JourneyCard';
import { RescuePanel } from './RescuePanel';

const STATUS_LABEL: Record<string, string> = {
  empty: '待写',
  draft: '草稿',
  generated: 'AI 初稿',
  review: '审阅中',
  final: '已定稿',
};

export default function OverviewTab({ data }: { data: WorkspaceData }) {
  const { work, chapters, memoryPreview, pitfalls, stats, issues } = data;
  const myAssignments = data.myAssignments ?? [];
  const initialNotifications = data.notifications ?? [];
  const [live, setLive] = useState({
    notifications: initialNotifications,
    unread: data.unreadNotifications ?? 0,
  });
  const notifications = live.notifications;
  const unreadNotifications = live.unread;
  const canManage = !!data.canManageMembers;
  const href = (tab: string) => `/app/works/${work.id}?tab=${tab}`;
  const router = useRouter();
  const { toast } = useToast();
  const [pending, start] = useTransition();
  const [notifPending, startNotif] = useTransition();

  const refreshNotifications = useCallback(async () => {
    try {
      const res = await fetch('/api/notifications', { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as { notifications?: typeof initialNotifications; unread?: number };
      setLive({ notifications: data.notifications ?? [], unread: data.unread ?? 0 });
    } catch {
      /* 网络抖动时保留当前列表 */
    }
  }, []);

  // 站内提醒每 60 秒刷新一次：协作成员不必整页刷新才能看到新任务
  useEffect(() => {
    const timer = setInterval(() => void refreshNotifications(), 60_000);
    return () => clearInterval(timer);
  }, [refreshNotifications]);

  // 服务端重新取数后（例如 router.refresh）用最新 props 覆盖轮询结果
  useEffect(() => {
    setLive({ notifications: data.notifications ?? [], unread: data.unreadNotifications ?? 0 });
  }, [data.notifications, data.unreadNotifications]);

  const markRead = (ids?: number[]) =>
    startNotif(async () => {
      const res = await markNotificationsReadAction(ids, work.id);
      if (!res.ok) toast(res.error || '操作失败', 'error');
      else await refreshNotifications();
    });

  const steps = [
    { label: '补全故事梗概与作品设置', done: (work.synopsis || '').length >= 80, tab: 'publish' },
    { label: '录入世界观规则（至少 3 条已定死）', done: data.rules.filter((r) => r.rule_type === 'fixed').length >= 3, tab: 'prep' },
    { label: '建立主角人物卡并锁定四项骨架', done: data.characters.some((c) => c.tier === 'lead' && parseJSON<string[]>(c.locked_fields, []).length >= 4), tab: 'prep' },
    { label: '准备一份风格样本', done: data.styles.length > 0, tab: 'prep' },
    { label: '填写三幕主线与章节任务卡', done: !!(data.mainline?.act1 && data.mainline.act2 && data.mainline.act3), tab: 'outline' },
    { label: '生成第一章初稿', done: chapters.some((c) => c.has_body), tab: 'write' },
    { label: '确认至少一章摘要并回写记忆库', done: data.summaries.some((s) => s.confirmed === 1), tab: 'write' },
  ];
  const undone = steps.filter((s) => !s.done);
  const readiness = Math.round(((steps.length - undone.length) / steps.length) * 100);

  const recentChapters = [...chapters].sort((a, b) => b.idx - a.idx).slice(0, 6);
  const hasContent = chapters.some((c) => c.has_body);
  const plan = resolveBookPlan(work.total_words || 300000, work.chapter_words || 3000);
  const planProgress = Math.min(100, Math.round((stats.totalWords / Math.max(1, plan.totalWords)) * 100));

  return (
    <div>
      <div className="mb-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        {[
          { label: '记忆片段', value: `${memoryPreview.stats.files} 个文件`, hint: `${fmt(memoryPreview.stats.tokens)} tokens`, icon: Database },
          { label: '待收伏笔', value: `${stats.pendingForeshadow} 条`, hint: `临近第 ${memoryPreview.chapter?.idx ?? 1} 章`, icon: GitBranch },
          { label: '未确认摘要', value: `${stats.unconfirmedSummaries} 章`, hint: '记忆库未承接', icon: Clock3 },
          { label: '未完成章节', value: `${chapters.filter((c) => c.status !== 'final').length} 章`, hint: '含草稿与空白', icon: BookOpen },
        ].map((item) => (
          <div key={item.label} className="card-flat flex items-start gap-3 bg-white/55 p-4">
            <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-white text-ink-500 hairline">
              <item.icon size={15} strokeWidth={1.7} />
            </span>
            <div className="min-w-0">
              <p className="text-[9.5px] uppercase tracking-wide text-ink-400">{item.label}</p>
              <p className="num mt-1 text-[15px] font-medium text-ink-900">{item.value}</p>
              <p className="mt-0.5 truncate text-[9px] text-ink-400">{item.hint}</p>
            </div>
          </div>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_330px]">
        <div className="space-y-4">
          <JourneyCard data={data} />

          {/* 断更急救（方案 6.42.3）：只在断更/卡文时展开，正常时只占一行 */}
          <RescuePanel workId={data.work.id} />

          <Card className="!p-4">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-ink-900/[0.05] text-ink-600">
                <BookOpen size={15} />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-[12.5px] font-medium text-ink-900">全书规划</p>
                  <Badge tone="default">{wordLabel(plan.totalWords)}字</Badge>
                  <Badge tone="default">{plan.totalChapters} 章 / {plan.volumes} 卷</Badge>
                </div>
                <p className="mt-1 text-[10px] text-ink-400">
                  每章约 {plan.chapterWords} 字 · 每卷约 {plan.chapterPerVolume} 章 · 已写 {wordLabel(stats.totalWords)}字（{planProgress}%）
                </p>
              </div>
              <div className="w-full sm:w-40">
                <Progress value={planProgress} />
              </div>
              <Link href={href('outline')} className="text-[10px] text-ink-400 hover:text-ink-800">
                去大纲页调整
              </Link>
            </div>
          </Card>

          <Card>
            <SectionHeading
              title={undone.length ? '下一步：把地基补齐' : '地基已完整，可以继续写正文'}
              desc={undone.length ? `开书准备完成度 ${readiness}%。先完成下面 ${Math.min(3, undone.length)} 件事。` : '记忆库、人物与大纲都已就位。'}
              action={
                <div className="flex items-center gap-2">
                  <span className="num text-[12px] text-ink-400">{readiness}%</span>
                  <Progress value={readiness} className="w-20" />
                </div>
              }
            />
            <div className="space-y-1.5">
              {(undone.length ? undone : steps).slice(0, 4).map((step) => (
                <Link
                  key={step.label}
                  href={href(step.tab)}
                  className="group flex items-center gap-3 rounded-xl bg-white/50 px-3.5 py-2.5 hairline transition hover:bg-white"
                >
                  {step.done ? (
                    <CheckCircle2 size={15} className="shrink-0 text-jade-500" />
                  ) : (
                    <Circle size={15} className="shrink-0 text-ink-300" />
                  )}
                  <span className={`flex-1 text-[12.5px] ${step.done ? 'text-ink-400 line-through' : 'text-ink-700'}`}>{step.label}</span>
                  <ChevronRight size={13} className="text-ink-300 transition group-hover:translate-x-0.5 group-hover:text-ink-600" />
                </Link>
              ))}
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              <Link href={href('prep')} className="btn-primary !py-2 !text-[12px]">
                继续开书向导 <ArrowRight size={13} />
              </Link>
              {hasContent && (
                <Link href={href('write')} className="btn-secondary !py-2 !text-[12px]">
                  进入写作台
                </Link>
              )}
            </div>
          </Card>

          <Card className="!p-0">
            <div className="flex items-center justify-between border-b border-ink-900/[0.06] px-5 py-4">
              <div>
                <h2 className="text-[15px] font-semibold text-ink-900">章节进度</h2>
                <p className="mt-0.5 text-[10.5px] text-ink-400">按章号排序 · 点开进入写作台</p>
              </div>
              <Link href={href('write')} className="text-[10.5px] text-ink-400 hover:text-ink-800">
                全部章节
              </Link>
            </div>
            <div className="divide-y divide-ink-900/[0.05]">
              {recentChapters.map((ch) => (
                <Link
                  key={ch.id}
                  href={`/app/works/${work.id}/chapters/${ch.id}`}
                  className="group flex items-center gap-3 px-5 py-3 transition hover:bg-white/50"
                >
                  <span className="num w-6 shrink-0 text-[10px] text-ink-300">{ch.idx}</span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[12.5px] font-medium text-ink-800">{ch.title}</p>
                    <p className="mt-0.5 line-clamp-1 text-[10px] text-ink-400">{ch.task_card || '任务卡为空'}</p>
                  </div>
                  <span className="hidden text-[10px] text-ink-400 sm:block">{ch.rhythm}·{ch.hook_type}钩</span>
                  <span className="num hidden w-16 text-right text-[10px] text-ink-400 sm:block">{ch.word_count ? `${fmt(ch.word_count)} 字` : '—'}</span>
                  <Badge tone={ch.status === 'final' ? 'green' : ch.status === 'generated' ? 'amber' : 'default'}>
                    {STATUS_LABEL[ch.status]}
                  </Badge>
                  <ChevronRight size={13} className="text-ink-300 transition group-hover:translate-x-0.5" />
                </Link>
              ))}
              {chapters.length === 0 && <p className="px-5 py-8 text-center text-[11.5px] text-ink-400">还没有章节，去大纲中拆章。</p>}
            </div>
          </Card>

          <Card>
            <SectionHeading title="最近调用" desc="所有生成都经过 AI 网关，记录模型、token 与积分。"
              action={<Link href="/app/billing#usage" className="text-[10.5px] text-ink-400 hover:text-ink-800">完整明细</Link>}
            />
            <div className="space-y-2">
              {data.usage.slice(0, 4).map((u) => (
                <div key={u.id} className="flex items-center gap-3 rounded-xl bg-white/50 px-3 py-2 hairline">
                  <Cpu size={13} className="text-ink-400" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[11px] text-ink-700">{u.module} · {u.task_key}</p>
                    <p className="text-[9px] text-ink-400">{u.model_label} · {fmt(u.input_tokens)} in / {fmt(u.output_tokens)} out</p>
                  </div>
                  <span className="num text-[11px] text-ink-700">{fmt(Number(u.points), 1)}</span>
                  <span className="text-[9px] text-ink-400">{timeAgo(u.created_at)}</span>
                </div>
              ))}
              {data.usage.length === 0 && <p className="py-6 text-center text-[11.5px] text-ink-400">还没有生成记录。</p>}
            </div>
          </Card>
        </div>

        <aside className="space-y-4">
          <Card>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <h3 className="section-title">协作待办与提醒</h3>
                {unreadNotifications > 0 && <Badge tone="amber">{unreadNotifications} 未读</Badge>}
              </div>
              <Link href={href('team')} className="text-[10.5px] text-ink-400 hover:text-ink-700">
                协作引擎
              </Link>
            </div>

            {myAssignments.length > 0 ? (
              <div className="mt-3 space-y-1.5">
                {myAssignments.slice(0, 3).map((a) => (
                  <Link
                    key={a.id}
                    href={href('team')}
                    className="group flex items-start gap-2 rounded-lg bg-ink-900/[0.03] px-3 py-2 transition hover:bg-white"
                  >
                    <Circle size={11} className="mt-1 shrink-0 text-ink-300" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[11px] font-medium text-ink-800">{a.title}</p>
                      <p className="mt-0.5 text-[8.5px] text-ink-400">
                        {a.status === 'todo' ? '待开始' : a.status === 'doing' ? '进行中' : '待审阅'}
                        {a.due_date ? ` · 截止 ${a.due_date}` : ''}
                        {a.chapter_idx ? ` · 第 ${a.chapter_idx} 章` : ''}
                      </p>
                    </div>
                    {a.overdue && <Badge tone="amber">逾期</Badge>}
                  </Link>
                ))}
                {myAssignments.length > 3 && (
                  <Link href={href('team')} className="block px-3 text-[9px] text-ink-400 hover:text-ink-700">
                    还有 {myAssignments.length - 3} 项待办
                  </Link>
                )}
              </div>
            ) : (
              <p className="mt-3 text-[10px] text-ink-400">暂时没有指派给你的任务。</p>
            )}

            {notifications.length > 0 && (
              <div className="mt-3 border-t border-ink-900/[0.06] pt-2">
                <div className="mb-1 flex items-center justify-between">
                  <span className="flex items-center gap-1 text-[9px] uppercase tracking-wide text-ink-400">
                    <Bell size={10} /> 提醒
                  </span>
                  {unreadNotifications > 0 && (
                    <button
                      type="button"
                      onClick={() => markRead()}
                      disabled={notifPending}
                      className="inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[9px] text-ink-400 transition hover:text-ink-800 disabled:opacity-50"
                    >
                      <CheckCheck size={10} /> 全部已读
                    </button>
                  )}
                </div>
                <div className="space-y-0.5">
                  {notifications.slice(0, 4).map((n) => (
                    <Link
                      key={n.id}
                      href={n.link || href('team')}
                      onClick={() => {
                        if (!n.read_at) void markRead([n.id]);
                      }}
                      className="flex items-start gap-2 rounded-lg px-1 py-1.5 transition hover:bg-white/60"
                    >
                      <span className={`mt-1 h-1.5 w-1.5 shrink-0 rounded-full ${n.read_at ? 'bg-ink-200' : 'bg-seal-500'}`} />
                      <div className="min-w-0 flex-1">
                        <p className={`truncate text-[10.5px] ${n.read_at ? 'text-ink-400' : 'font-medium text-ink-800'}`}>{n.title}</p>
                        {n.body && <p className="mt-0.5 line-clamp-1 text-[8.5px] text-ink-400">{n.body}</p>}
                      </div>
                      <span className="shrink-0 text-[8.5px] text-ink-300">{timeAgo(n.created_at)}</span>
                    </Link>
                  ))}
                </div>
              </div>
            )}
          </Card>

          <Card>
            <div className="flex items-start justify-between">
              <div>
                <h3 className="section-title">外置记忆库</h3>
                <p className="mt-0.5 text-[10px] text-ink-400">本章按需检索预览</p>
              </div>
              <Link href={href('memory')} className="text-[10.5px] text-ink-400 hover:text-ink-700">
                管理
              </Link>
            </div>
            <div className="mt-3 space-y-1.5">
              {[
                ['人物档案', data.characters.length, `${memoryPreview.characters.slice(0, 3).join('、')}${memoryPreview.characters.length > 3 ? '…' : ''}`],
                ['世界观规则', data.rules.length, `本章带入 ${memoryPreview.rules} 条`],
                ['时间线', data.timeline.length, `最近 ${data.timeline[data.timeline.length - 1]?.chapter_idx ?? 0} 章`],
                ['伏笔清单', data.foreshadowings.length, `${memoryPreview.foreshadowings.length} 条临近回收`],
              ].map(([label, count, hint]) => (
                <div key={label as string} className="flex items-center justify-between rounded-lg px-1 py-1.5 text-[11px]">
                  <span className="text-ink-600">{label}</span>
                  <div className="text-right">
                    <span className="num text-[11.5px] font-medium text-ink-800">{count}</span>
                    <p className="text-[8.5px] text-ink-400">{hint}</p>
                  </div>
                </div>
              ))}
            </div>
            <div className="mt-3 rounded-xl bg-ink-900 p-3.5 text-white">
              <div className="flex items-center justify-between text-[9.5px] text-white/50">
                <span>本次上下文预算</span>
                <span className="num">{fmt(memoryPreview.stats.tokens)} tokens</span>
              </div>
              <div className="mt-2 h-1 overflow-hidden rounded-full bg-white/15">
                <div className="h-full rounded-full bg-white/65" style={{ width: `${Math.min(96, Math.round(memoryPreview.stats.tokens / 200))}%` }} />
              </div>
              <p className="mt-2 text-[9px] leading-relaxed text-white/50">
                已省略：{memoryPreview.stats.omitted.join('；') || '无'}。
              </p>
            </div>
          </Card>

          <Card>
            <div className="flex items-center justify-between">
              <h3 className="section-title">质量闸门</h3>
              <Link href={href('quality')} className="text-[10.5px] text-ink-400 hover:text-ink-700">
                打开面板
              </Link>
            </div>
            <div className="mt-3 space-y-2">
              {[
                ['红色 · 当日必处理', pitfalls.priority.red.length, 'seal'],
                ['黄色 · 本章处理', pitfalls.priority.yellow.length, 'amber'],
                ['绿色 · 卷末统一处理', pitfalls.priority.green.length, 'jade'],
              ].map(([label, count, tone]) => (
                <div key={label as string} className="flex items-center gap-2.5 rounded-lg bg-ink-900/[0.03] px-3 py-2">
                  <span className={`h-1.5 w-1.5 rounded-full ${tone === 'seal' ? 'bg-seal-500' : tone === 'amber' ? 'bg-[#c9a14a]' : 'bg-jade-500'}`} />
                  <span className="flex-1 text-[11px] text-ink-600">{label}</span>
                  <span className="num text-[12px] font-medium text-ink-800">{count}</span>
                </div>
              ))}
            </div>
            {issues[0] && (
              <div className="mt-3 flex gap-2 rounded-xl bg-seal-50/60 p-2.5">
                <AlertTriangle size={13} className="mt-0.5 shrink-0 text-seal-500" />
                <div>
                  <p className="text-[10px] font-medium text-seal-600">{issues[0].type} · 第 {issues[0].chapter} 章</p>
                  <p className="mt-0.5 line-clamp-2 text-[9.5px] leading-relaxed text-ink-500">{issues[0].issue}</p>
                </div>
              </div>
            )}
            {!issues.length && (
              <div className="mt-3 flex items-center gap-2 text-[10.5px] text-jade-600">
                <ShieldCheck size={13} /> 当前没有红色问题
              </div>
            )}
          </Card>

          <Card>
            <h3 className="section-title">文风锚点</h3>
            <div className="mt-3 space-y-2">
              {[
                ['视角', work.pov],
                ['基调', work.tone],
                ['风格样本', data.styles.length ? `${data.styles.length} 份` : '未设置'],
                ['全书目标', `${wordLabel(plan.totalWords)}字 · ${work.chapter_words} 字/章`],
              ].map(([k, v]) => (
                <div key={k} className="flex justify-between text-[11px]">
                  <span className="text-ink-400">{k}</span>
                  <span className="text-ink-700">{v}</span>
                </div>
              ))}
            </div>
            <p className="mt-3 text-[9.5px] leading-relaxed text-ink-400">
              每次生成都会自动带入这些设置，成为统一文风的锚点。
            </p>
          </Card>

          <Card>
            <h3 className="section-title">作品设置</h3>
            <p className="mt-2 text-[10.5px] leading-relaxed text-ink-400">
              标题与平台可在「发布导出」中修改；模型可在作品页顶部切换。删除会先移入回收站，可随时恢复或彻底删除。
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Link href={href('publish')} className="btn-secondary !py-2 !text-[11px]">
                打开设置
              </Link>
              {canManage ? (
                <>
                <ConfirmButton
                  confirmText="再点一次确认删除"
                  title="删除这本作品？"
                  desc="作品会移入回收站，可随时恢复；彻底删除需要再进回收站操作。"
                  className="btn-ghost !py-2 !text-[11px] !text-seal-600 hover:!bg-seal-50"
                  onConfirm={() =>
                    start(async () => {
                      const res = await deleteWork(work.id);
                      if (res.ok) {
                        toast('作品已删除，可在回收站恢复或彻底删除', 'success');
                        router.push('/app');
                      } else toast(res.error || '删除失败', 'error');
                    })
                  }
                >
                  <Trash2 size={12} /> {pending ? '删除中…' : '删除作品'}
                </ConfirmButton>
                <Link href="/app/archive" className="text-[9.5px] text-ink-400 hover:text-ink-800">
                  去回收站彻底删除
                </Link>
                </>
              ) : (
                <span className="text-[9.5px] text-ink-400">仅作品所有者可移入回收站</span>
              )}
            </div>
          </Card>
        </aside>
      </div>
    </div>
  );
}
