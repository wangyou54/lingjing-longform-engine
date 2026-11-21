import { Suspense } from 'react';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ArrowLeft, PenLine, ShieldCheck } from 'lucide-react';
import { canAccessWork, getCurrentUser, workRoleFor } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { loadWorkspace } from '@/lib/workspace';
import { resolveBookPlan, wordLabel } from '@/lib/plan';
import { fmt } from '@/lib/utils';
import { Badge } from '@/components/ui/primitives';
import { WorkCover } from '@/components/ui/WorkCover';
import { WorkLoadingSkeleton } from '@/components/ui/PageSkeletons';
import type { User } from '@/lib/types';
import StatsTab from '@/components/workspace/StatsTab';
import { WorkspaceTabs } from '@/components/workspace/WorkspaceTabs';
import { PillNav } from '@/components/ui/PillNav';
import WorkModelSelect from '@/components/workspace/WorkModelSelect';
import WorkMobileHeader from '@/components/workspace/WorkMobileHeader';
import SearchPanel from '@/components/workspace/SearchPanel';

const TABS = [
  { key: 'overview', label: '总览' },
  { key: 'stats', label: '写作统计' },
  { key: 'prep', label: '前期准备' },
  { key: 'memory', label: '外置记忆库' },
  { key: 'graph', label: '图谱' },
  { key: 'outline', label: '大纲规划' },
  { key: 'storyline', label: '故事线' },
  { key: 'map', label: '地图与势力' },
  { key: 'longform', label: '长线' },
  { key: 'write', label: '写作台' },
  { key: 'quality', label: '质量防线' },
  { key: 'continuation', label: '续写中心' },
  { key: 'toolbox', label: '工具箱' },
  { key: 'chat', label: '对话即创作' },
  { key: 'team', label: '协作引擎' },
  { key: 'publish', label: '发布导出' },
];

/** 在 metadata 阶段先确认作品存在，尽量让 404 状态码在流式响应开始前生效 */
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const row = getDb().prepare(`SELECT title FROM works WHERE id = ?`).get(Number(id)) as { title: string } | undefined;
  if (!row) notFound();
  return { title: `${row.title} · 灵境` };
}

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
  const workId = Number(id);
  // 404 / 无权访问必须在流式响应开始前定下来，否则壳层先 flush、状态码只能落成 200。
  // 这两步都是单行索引查询，耗时可以忽略；重活留给下面的 Suspense 子组件。
  const exists = Number.isFinite(workId)
    ? (getDb().prepare(`SELECT id FROM works WHERE id = ?`).get(workId) as { id: number } | undefined)
    : undefined;
  if (!exists) notFound();
  if (!canAccessWork(workId, user)) redirect('/app');

  return (
    <Suspense fallback={<WorkLoadingSkeleton />}>
      <WorkContent id={workId} searchParams={searchParams} user={user} />
    </Suspense>
  );
}

async function WorkContent({
  id,
  searchParams,
  user,
}: {
  id: number;
  searchParams: Promise<{ tab?: string; tool?: string }>;
  user: User;
}) {
  const sp = await searchParams;
  let data;
  try {
    // 传入当前 Tab：只计算该 Tab 用到的派生数据，未识别的 tab 会自动回退为全量计算
    data = loadWorkspace(id, sp.tab, user.id);
  } catch (e) {
    // 只有「作品不存在」才是 404；其他异常（数据库出错等）应交给 error.tsx 显示可重试的错误页，
    // 否则用户会以为自己的书被删了。
    if (e instanceof Error && e.message === '作品不存在') notFound();
    throw e;
  }
  if (!canAccessWork(data.work.id, user)) redirect('/app');
  data.viewerId = user.id;
  data.preferredModelId = user.default_model_id ?? null;
  data.canManageMembers = data.work.user_id === user.id || user.role === 'admin';
  data.workRole = workRoleFor(data.work.id, user) ?? undefined;
  const visibleTabs = TABS;
  const tab = visibleTabs.some((t) => t.key === sp.tab) ? sp.tab! : 'overview';
  const { work, stats } = data;
  const plan = resolveBookPlan(work.total_words || 300000, work.chapter_words || 3000);
  const nextChapter = data.chapters.find((ch) => ch.status !== 'final') ?? data.chapters[data.chapters.length - 1];
  // 协作 Tab 角标：我的未结任务 + 未读提醒，便于从其他 Tab 发现「需要我处理」的事
  const teamBadge = data.myAssignments.length + data.unreadNotifications;

  return (
    <div>
      <div className="relative mb-2 flex flex-col gap-1.5 lg:mb-4 lg:flex-row lg:flex-wrap lg:items-center lg:justify-between lg:gap-2">
        <Link href="/app" className="inline-flex w-fit items-center gap-1.5 text-[11.5px] text-white/45 transition hover:text-white">
          <ArrowLeft size={12} /> 工作台
        </Link>
        <div className="flex min-w-0 items-center gap-2">
          {nextChapter && work.status !== 'archived' && (
            <Link
              href={`/app/works/${work.id}/chapters/${nextChapter.id}`}
              className="btn-primary shrink-0 !px-3.5 !py-2 !text-[12px] max-lg:order-first lg:order-last lg:!px-4"
            >
              <PenLine size={13} /> <span className="lg:hidden">继续写</span>
              <span className="hidden lg:inline">继续写作</span>
            </Link>
          )}
          <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto no-scrollbar max-lg:-mx-1 max-lg:px-1 lg:flex-none lg:flex-wrap lg:justify-end">
            <SearchPanel workId={work.id} />
            <WorkModelSelect
              workId={work.id}
              lockedModel={work.locked_model}
              models={data.models}
              canEdit={!!data.canManageMembers}
            />
            {/* 窄屏下与「发布导出」Tab 重复，收进 Tab 条，给首屏的搜索/模型让位 */}
            <Link href={`/app/works/${work.id}?tab=publish`} className="btn-ghost shrink-0 whitespace-nowrap !py-1.5 !text-[11.5px] max-lg:hidden">
              发布资产
            </Link>
          </div>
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

      <WorkMobileHeader
        work={work}
        stats={stats}
        charactersCount={data.characters.length}
        plan={{ totalWords: plan.totalWords, totalChapters: plan.totalChapters, volumes: plan.volumes }}
      />

      <section className="spatial-hud mb-6 hidden flex-wrap items-start gap-4 rounded-[1.5rem] p-5 lg:flex">
        <WorkCover
          coverUrl={work.cover_url}
          title={work.title}
          genre={work.genre}
          coverStyleKey={work.cover_style}
          preset="detail"
          className="shrink-0"
          priority
        />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-[27px] font-light tracking-[-0.03em] text-white">{work.title}</h1>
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
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] text-white/45">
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
          <p className="mt-2 line-clamp-2 max-w-3xl text-[12px] leading-relaxed text-white/55">{work.synopsis || '还没有写梗概。建议先补上四要素，后续每次生成都会带入。'}</p>
        </div>
        <div className="flex w-full items-center gap-6 rounded-2xl bg-white/[0.06] px-5 py-3 ring-1 ring-white/10 sm:w-auto">
          <div>
            <p className="num text-[18px] font-light text-white">{stats.finalChapters} / {stats.totalChapters}</p>
            <p className="mt-0.5 text-[9.5px] text-white/45">章定稿</p>
          </div>
          <div className="h-8 w-px bg-white/10" />
          <div>
            <p className="num text-[18px] font-light text-white">{fmt(stats.totalWords)}</p>
            <p className="mt-0.5 text-[9.5px] text-white/45">已写 / 目标 {wordLabel(plan.totalWords)}</p>
          </div>
          <div className="h-8 w-px bg-white/10" />
          <div>
            <p className="num text-[18px] font-light text-white">{data.characters.length}</p>
            <p className="mt-0.5 text-[9.5px] text-white/45">人物卡</p>
          </div>
        </div>
      </section>

      <div className="sticky top-3 z-20 -mx-1 mb-4 px-1 lg:top-[72px] lg:mb-6">
        <PillNav
          dark
          items={visibleTabs.map((t) => ({
            key: t.key,
            label: t.label,
            href: `/app/works/${work.id}?tab=${t.key}`,
            badge: t.key === 'team' ? teamBadge : 0,
          }))}
          value={tab}
          ariaLabel="作品功能分区"
        />
      </div>

      {/* key 变化触发重挂载 → 入场动画；tabEnter 比 fadeUp 快得多，切 Tab 不该让人等 0.6 秒 */}
      <div key={tab} className="animate-tabEnter">
        {tab === 'stats' ? <StatsTab data={data} /> : <WorkspaceTabs tab={tab} data={data} tool={sp.tool} />}
      </div>
    </div>
  );
}
