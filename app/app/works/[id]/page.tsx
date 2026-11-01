import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ArrowLeft, ArrowRight, ChevronRight, PenLine, ShieldCheck } from 'lucide-react';
import { canAccessWork, getCurrentUser, workRoleFor } from '@/lib/auth';
import { loadWorkspace } from '@/lib/workspace';
import { resolveBookPlan, wordLabel } from '@/lib/plan';
import { coverStyle, fmt } from '@/lib/utils';
import { Badge, Progress } from '@/components/ui/primitives';
import OverviewTab from '@/components/workspace/OverviewTab';
import StatsTab from '@/components/workspace/StatsTab';
import PrepTab from '@/components/workspace/PrepTab';
import MemoryTab from '@/components/workspace/MemoryTab';
import GraphTab from '@/components/workspace/GraphTab';
import OutlineTab from '@/components/workspace/OutlineTab';
import WriteTab from '@/components/workspace/WriteTab';
import QualityTab from '@/components/workspace/QualityTab';
import ContinuationTab from '@/components/workspace/ContinuationTab';
import ToolboxTab from '@/components/workspace/ToolboxTab';
import ChatTab from '@/components/workspace/ChatTab';
import TeamTab from '@/components/workspace/TeamTab';
import CoWriteTab from '@/components/workspace/CoWriteTab';
import PublishTab from '@/components/workspace/PublishTab';
import LongformTab from '@/components/workspace/LongformTab';
import WorkModelSelect from '@/components/workspace/WorkModelSelect';
import SearchPanel from '@/components/workspace/SearchPanel';

const TABS = [
  { key: 'overview', label: '总览' },
  { key: 'stats', label: '写作统计' },
  { key: 'prep', label: '前期准备' },
  { key: 'memory', label: '外置记忆库' },
  { key: 'graph', label: '图谱' },
  { key: 'outline', label: '大纲规划' },
  { key: 'longform', label: '长线' },
  { key: 'write', label: '写作台' },
  { key: 'cowrite', label: '辅助写作' },
  { key: 'quality', label: '质量防线' },
  { key: 'continuation', label: '续写中心' },
  { key: 'toolbox', label: '工具箱' },
  { key: 'chat', label: '对话即创作' },
  { key: 'team', label: '协作引擎' },
  { key: 'publish', label: '发布导出' },
];

export default async function WorkPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string; tool?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect('/login');
  const { id } = await params;
  const sp = await searchParams;
  let data;
  try {
    // 传入当前 Tab：只计算该 Tab 用到的派生数据，未识别的 tab 会自动回退为全量计算
    data = loadWorkspace(Number(id), sp.tab);
  } catch (e) {
    // 只有「作品不存在」才是 404；其他异常（数据库出错等）应交给 error.tsx 显示可重试的错误页，
    // 否则用户会以为自己的书被删了。
    if (e instanceof Error && e.message === '作品不存在') notFound();
    throw e;
  }
  if (!canAccessWork(data.work.id, user)) redirect('/app');
  data.viewerId = user.id;
  data.canManageMembers = data.work.user_id === user.id || user.role === 'admin';
  data.workRole = workRoleFor(data.work.id, user) ?? undefined;
  const visibleTabs = data.workRole === 'viewer' ? TABS.filter((t) => t.key !== 'cowrite') : TABS;
  const tab = visibleTabs.some((t) => t.key === sp.tab) ? sp.tab! : 'overview';
  const { work, stats } = data;
  const c = coverStyle(work.cover_style);
  const plan = resolveBookPlan(work.total_words || 300000, work.chapter_words || 3000);
  const nextChapter = data.chapters.find((ch) => ch.status !== 'final') ?? data.chapters[data.chapters.length - 1];

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <Link href="/app" className="inline-flex items-center gap-1.5 text-[11.5px] text-ink-400 transition hover:text-ink-800">
          <ArrowLeft size={12} /> 工作台
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          <SearchPanel workId={work.id} />
          <WorkModelSelect
            workId={work.id}
            lockedModel={work.locked_model}
            models={data.models}
            canEdit={!!data.canManageMembers}
          />
          <Link href={`/app/works/${work.id}?tab=publish`} className="btn-ghost !py-1.5 !text-[11.5px]">
            发布资产
          </Link>
          {nextChapter && work.status !== 'archived' && (
            <Link href={`/app/works/${work.id}/chapters/${nextChapter.id}`} className="btn-primary !px-4 !py-2 !text-[12px]">
              <PenLine size={13} /> 继续写作
            </Link>
          )}
        </div>
      </div>

      {work.status === 'archived' && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#fbf3e4]/80 px-3.5 py-2.5 text-[10.5px] leading-relaxed text-[#8a6417]">
          <span className="flex items-center gap-1.5">
            <ShieldCheck size={12} className="shrink-0" /> 该作品在回收站中。恢复后才能继续写作，内容与记忆库均完整保留。
          </span>
          <Link href="/app/archive" className="shrink-0 rounded-full bg-white/80 px-2.5 py-1 text-[10px] text-ink-700 hairline hover:bg-white">
            去回收站
          </Link>
        </div>
      )}

      {data.workRole === 'viewer' && (
        <div className="mb-4 flex items-center gap-2 rounded-xl bg-[#fbf3e4]/80 px-3.5 py-2.5 text-[10.5px] leading-relaxed text-[#8a6417]">
          <ShieldCheck size={12} className="shrink-0" /> 你是只读成员：可以查看作品与导出，所有修改操作会被拒绝。
        </div>
      )}

      <section className="mb-6 flex flex-wrap items-start gap-4">
        <div
          className="relative flex h-[94px] w-[68px] shrink-0 flex-col justify-between overflow-hidden rounded-[5px] p-2 shadow-sm"
          style={{ background: `linear-gradient(155deg, ${c.from}, ${c.to})` }}
        >
          <span className="text-[6px] uppercase tracking-[0.16em]" style={{ color: c.ink, opacity: 0.55 }}>{work.genre}</span>
          <span className="font-serif text-[12px] font-medium leading-[1.35] tracking-[0.05em]" style={{ color: c.ink }}>{work.title}</span>
          <span className="h-[2px] w-4 rounded-full" style={{ background: c.accent, opacity: 0.8 }} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-[27px] font-light tracking-[-0.03em] text-ink-900">{work.title}</h1>
            <Badge tone="default">{work.genre}</Badge>
            <Badge tone={work.status === 'writing' ? 'green' : work.status === 'finished' ? 'ink' : work.status === 'archived' ? 'amber' : 'default'}>
              {work.status === 'writing'
                ? '连载中'
                : work.status === 'paused'
                  ? '暂停更新'
                  : work.status === 'finished'
                    ? '已完结'
                    : work.status === 'archived'
                      ? '已归档'
                      : work.status}
            </Badge>
            {work.user_id !== user.id && <Badge tone="green">协作作品</Badge>}
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] text-ink-400">
            <span>{work.platform}</span>
            <span>·</span>
            <span>{work.pov}</span>
            <span>·</span>
            <span>{work.tone}</span>
            <span>·</span>
            <span>每章约 {work.chapter_words} 字</span>
            <span>·</span>
            <span>全书 {wordLabel(plan.totalWords)}字 · 预计 {plan.totalChapters} 章 / {plan.volumes} 卷</span>
          </div>
          <p className="mt-2 line-clamp-2 max-w-3xl text-[12px] leading-relaxed text-ink-500">{work.synopsis || '还没有写梗概。建议先补上四要素，后续每次生成都会带入。'}</p>
        </div>
        <div className="flex w-full items-center gap-6 rounded-2xl bg-white/50 px-5 py-3 hairline sm:w-auto">
          <div>
            <p className="num text-[18px] font-light text-ink-900">{stats.finalChapters} / {stats.totalChapters}</p>
            <p className="mt-0.5 text-[9.5px] text-ink-400">章定稿</p>
          </div>
          <div className="h-8 w-px bg-ink-900/[0.08]" />
          <div>
            <p className="num text-[18px] font-light text-ink-900">{fmt(stats.totalWords)}</p>
            <p className="mt-0.5 text-[9.5px] text-ink-400">已写 / 目标 {wordLabel(plan.totalWords)}</p>
          </div>
          <div className="h-8 w-px bg-ink-900/[0.08]" />
          <div>
            <p className="num text-[18px] font-light text-ink-900">{data.characters.length}</p>
            <p className="mt-0.5 text-[9.5px] text-ink-400">人物卡</p>
          </div>
        </div>
      </section>

      <div className="sticky top-3 z-30 -mx-1 mb-6 overflow-x-auto px-1 no-scrollbar">
        <nav className="inline-flex min-w-full items-center gap-0.5 rounded-full p-1 glass">
          {visibleTabs.map((t) => {
            const active = tab === t.key;
            return (
              <Link
                key={t.key}
                href={`/app/works/${work.id}?tab=${t.key}`}
                scroll={true}
                className={`whitespace-nowrap rounded-full px-3.5 py-2 text-[12px] transition ${
                  active ? 'bg-ink-900 font-medium text-white shadow-sm' : 'text-ink-500 hover:bg-white/60 hover:text-ink-900'
                }`}
              >
                {t.label}
              </Link>
            );
          })}
        </nav>
      </div>

      {/* key 变化触发重挂载 → 入场动画；tabEnter 比 fadeUp 快得多，切 Tab 不该让人等 0.6 秒 */}
      <div key={tab} className="animate-tabEnter">
        {tab === 'overview' && <OverviewTab data={data} />}
        {tab === 'stats' && <StatsTab data={data} />}
        {tab === 'prep' && <PrepTab data={data} />}
        {tab === 'memory' && <MemoryTab data={data} />}
        {tab === 'graph' && <GraphTab data={data} />}
        {tab === 'outline' && <OutlineTab data={data} />}
        {tab === 'longform' && <LongformTab data={data} />}
        {tab === 'write' && <WriteTab data={data} />}
        {tab === 'cowrite' && <CoWriteTab data={data} />}
        {tab === 'quality' && <QualityTab data={data} />}
        {tab === 'continuation' && <ContinuationTab data={data} />}
        {tab === 'toolbox' && <ToolboxTab data={data} initialTool={sp.tool} />}
        {tab === 'chat' && <ChatTab data={data} />}
        {tab === 'team' && <TeamTab data={data} />}
        {tab === 'publish' && <PublishTab data={data} />}
      </div>
    </div>
  );
}
