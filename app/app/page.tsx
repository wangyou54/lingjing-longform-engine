import { Suspense } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  BookOpen,
  Sparkles,
  AlertTriangle,
  Library,
  Wand2,
  Type,
  FileText,
  Clapperboard,
  ChevronRight,
  CircleDot,
  Database,
} from 'lucide-react';
import { getCurrentUser } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { MODEL_USABLE_SQL, MODEL_PICKER_ORDER_SQL } from '@/lib/billing';
import { structuralIssues } from '@/lib/checks';
import { countWords, fmt, timeAgo, coverStyle, localDate } from '@/lib/utils';
import { CheckInButton } from '@/components/dashboard/CheckInButton';
import { CommandDeck } from '@/components/dashboard/CommandDeck';
import { NewWorkWizard } from '@/components/dashboard/NewWorkWizard';
import { WorksViewSwitch } from '@/components/dashboard/WorksViewSwitch';
import { Tilt3D } from '@/components/ui/Tilt3D';
import { FlightLaunch } from '@/components/workspace/FlightLaunch';
import OnboardingGuide from '@/components/onboarding/OnboardingGuide';
import { Card, Progress } from '@/components/ui/primitives';
import { WorkCover } from '@/components/ui/WorkCover';
import { AppLoadingSkeleton } from '@/components/ui/PageSkeletons';
import { PLAN_INFO, wordsRemaining } from '@/lib/pricing';
import { buildQuotaPool } from '@/lib/quota-pool';
import { QuotaStackedBar } from '@/components/billing/QuotaPoolCard';
import type { ModelConfig } from '@/lib/types';

export default function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ new?: string; guide?: string; title?: string; genre?: string; idea?: string }>;
}) {
  // 页面内 Suspense：保留加载骨架，同时避免路由级 loading.tsx 提前 flush 壳层
  return (
    <Suspense fallback={<AppLoadingSkeleton />}>
      <DashboardContent searchParams={searchParams} />
    </Suspense>
  );
}

async function DashboardContent({
  searchParams,
}: {
  searchParams: Promise<{ new?: string; guide?: string; title?: string; genre?: string; idea?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) return null;
  const params = await searchParams;
  const db = getDb();

  // 先取作品，再用 4 条按 work_id 聚合的查询补齐计数，避免每部作品 7 个相关子查询
  const scope = `(w.user_id = ? OR w.id IN (SELECT work_id FROM work_members WHERE user_id = ?)) AND w.status <> 'archived'`;
  const works = db
    .prepare(
      `SELECT w.*, (w.user_id = ?) AS is_owner
       FROM works w
       WHERE ${scope}
       ORDER BY w.updated_at DESC`
    )
    .all(user.id, user.id, user.id) as any[];

  const agg = (sql: string) =>
    new Map<number, any>(db.prepare(sql).all(user.id, user.id).map((r: any) => [r.work_id, r]));

  const chapterAgg = agg(
    `SELECT c.work_id,
            COUNT(*) AS chapter_count,
            SUM(CASE WHEN c.status = 'final' THEN 1 ELSE 0 END) AS final_count,
            SUM(CASE WHEN TRIM(COALESCE(c.draft,'')) <> '' OR TRIM(COALESCE(c.final,'')) <> '' THEN 1 ELSE 0 END) AS content_count,
            COALESCE(SUM(c.word_count), 0) AS written_words
     FROM chapters c JOIN works w ON w.id = c.work_id
     WHERE ${scope}
     GROUP BY c.work_id`
  );
  const characterAgg = agg(
    `SELECT x.work_id, COUNT(*) AS character_count FROM characters x JOIN works w ON w.id = x.work_id
     WHERE ${scope} GROUP BY x.work_id`
  );
  const ruleAgg = agg(
    `SELECT x.work_id, COUNT(*) AS rule_count FROM world_rules x JOIN works w ON w.id = x.work_id
     WHERE ${scope} GROUP BY x.work_id`
  );
  const foreshadowAgg = agg(
    `SELECT x.work_id, COUNT(*) AS foreshadow_count FROM foreshadowings x JOIN works w ON w.id = x.work_id
     WHERE ${scope} GROUP BY x.work_id`
  );

  for (const w of works) {
    const c = chapterAgg.get(w.id);
    w.chapter_count = c?.chapter_count ?? 0;
    w.final_count = c?.final_count ?? 0;
    w.content_count = c?.content_count ?? 0;
    w.written_words = c?.written_words ?? 0;
    w.character_count = characterAgg.get(w.id)?.character_count ?? 0;
    w.rule_count = ruleAgg.get(w.id)?.rule_count ?? 0;
    w.foreshadow_count = foreshadowAgg.get(w.id)?.foreshadow_count ?? 0;
  }

  const totalWords = works.reduce((sum, w) => sum + Number(w.written_words || 0), 0);
  const totalMemory = works.reduce((sum, w) => sum + Number(w.character_count + w.rule_count + w.foreshadow_count), 0);

  // 指挥舱「创作星轨」的章节数据：每本书的每章 = 一颗卫星（只取元数据，不读正文）
  const deckChapters = db
    .prepare(
      `SELECT c.id, c.work_id, c.idx, c.title, c.status, COALESCE(c.word_count, 0) AS words
       FROM chapters c
       WHERE c.work_id IN (
         SELECT id FROM works w WHERE (w.user_id = ? OR w.id IN (SELECT work_id FROM work_members WHERE user_id = ?)) AND w.status <> 'archived'
       )
       ORDER BY c.work_id, c.idx`
    )
    .all(user.id, user.id) as Array<{ id: number; work_id: number; idx: number; title: string; status: string; words: number }>;
  const deckWorks = works.map((w) => ({
    id: w.id,
    title: w.title,
    genre: w.genre,
    words: Number(w.written_words) || 0,
    finals: w.final_count,
    total: w.chapter_count,
    chapters: deckChapters
      .filter((c) => c.work_id === w.id)
      .map((c) => ({ id: c.id, idx: c.idx, title: c.title, status: c.status, words: c.words })),
  }));

  const latest: any = works[0] || null;
  // 优先指向还没定稿的章节，全部定稿时才回到最后一章；只取元数据，不读正文
  const lastChapter: { id: number; idx: number; title: string; status: string } | null = latest
    ? ((
        db
          .prepare(`SELECT id, idx, title, status FROM chapters WHERE work_id = ? AND status <> 'final' ORDER BY idx LIMIT 1`)
          .get(latest.id) as { id: number; idx: number; title: string; status: string }
      ) ??
        (db.prepare(`SELECT id, idx, title, status FROM chapters WHERE work_id = ? ORDER BY idx DESC LIMIT 1`).get(latest.id) as {
          id: number;
          idx: number;
          title: string;
          status: string;
        }) ??
        null)
    : null;
  const issues = latest ? structuralIssues(latest.id) : [];
  const redCount = issues.filter((i) => i.severity === 'red').length;
  const today = localDate();
  const checkedIn = user.checkin_at?.slice(0, 10) === today;
  const plan = PLAN_INFO[user.plan];
  const modelOptions = db
    .prepare(`SELECT id, label, whitelist_only, is_default, price_in, per1000 FROM models WHERE kind = 'text' AND ${MODEL_USABLE_SQL} ORDER BY ${MODEL_PICKER_ORDER_SQL}`)
    .all() as { id: number; label: string; whitelist_only: number; is_default: number }[];
  const creativeModel = (modelOptions.find((m) => m.is_default === 1) ?? modelOptions[0]) as unknown as ModelConfig | undefined;
  // 没有启用且配了 Key 的文本模型时，生成一定会失败；在首屏先说明，别让新用户点一次才看到报错
  const usableTextModels = Number(
    (
      db
        .prepare(
          `SELECT COUNT(*) AS n FROM models
           WHERE kind = 'text' AND api_key IS NOT NULL AND TRIM(api_key) <> '' AND ${MODEL_USABLE_SQL}`
        )
        .get() as { n: number }
    ).n
  );
  const c = latest ? coverStyle(latest.cover_style) : coverStyle('mist');
  const hour = new Date().getHours();
  const greeting = hour < 6 ? '夜深了' : hour < 12 ? '早上好' : hour < 18 ? '下午好' : '晚上好';
  const latestWorkId = latest?.id as number | undefined;
  const hasExport = !!db
    .prepare(`SELECT 1 FROM work_activities WHERE user_id = ? AND action = 'export' LIMIT 1`)
    .get(user.id);
  const onboardingSteps = [
    {
      key: 'work',
      title: '新建第一本书',
      desc: '填书名、类型与四要素梗概；系统会先建好主线与初始章节。',
      done: works.length > 0,
      href: latestWorkId ? `/app/works/${latestWorkId}?tab=overview` : '/app?new=1',
      action: works.length ? '已完成' : '去建书',
    },
    {
      key: 'synopsis',
      title: '补齐作品梗概',
      desc: '至少 60 字：主角、困境、目标、独特设定。每次生成都会带入。',
      done: works.some((w) => countWords(w.synopsis || '') >= 60),
      href: latestWorkId ? `/app/works/${latestWorkId}?tab=publish` : '/app?new=1',
      action: '补梗概',
    },
    {
      key: 'characters',
      title: '建立人物卡',
      desc: '先建主角与一个对手，把关系网络写清楚；关系图谱会自动连边。',
      done: works.some((w) => Number(w.character_count) > 0),
      href: latestWorkId ? `/app/works/${latestWorkId}?tab=prep` : '/app?new=1',
      action: '去建人物',
    },
    {
      key: 'chapter',
      title: '写下第一章',
      desc: '在写作台生成或手写第一段正文，保存到草稿。',
      done: works.some((w) => Number(w.content_count) > 0),
      href: latestWorkId ? `/app/works/${latestWorkId}?tab=write` : '/app?new=1',
      action: '去写作台',
    },
    {
      key: 'export',
      title: '导出一次作品',
      desc: '用 EPUB / PDF / Word 导出，确认排版与章节顺序都正确。',
      done: hasExport,
      href: latestWorkId ? `/app/works/${latestWorkId}?tab=publish` : '/app?new=1',
      action: '去导出',
    },
  ];
  const showGuide = !user.onboarding_done || params.guide === '1';

  const quickTools = [
    { key: 'brainstorm', label: '脑洞生成器', desc: '一句话主题发散五个方向', icon: Sparkles },
    { key: 'titles', label: '书名生成器', desc: '按卖点批量产书名', icon: Type },
    { key: 'opening', label: '黄金开篇', desc: '冲突 / 悬念 / 反差三版', icon: Clapperboard },
    { key: 'synopsis', label: '简介生成器', desc: '适配平台的追读简介', icon: FileText },
  ];

  return (
    <div className="space-deck pb-24 lg:pb-0">
      <OnboardingGuide
        name={user.name}
        steps={onboardingSteps}
        defaultOpen={showGuide}
        allDone={onboardingSteps.every((s) => s.done)}
      />
      {/* 指挥舱头部 */}
      <header className="deck-in mb-6 flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <p className="mb-2 text-[11px] font-medium uppercase tracking-[0.18em] text-white/40">
            {new Date().toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' })}
          </p>
          <h1 className="text-[30px] font-light leading-tight tracking-[-0.03em] text-white sm:text-[34px]">
            {greeting}，{user.name}。
          </h1>
          <p className="mt-2 max-w-2xl text-[13px] leading-relaxed text-white/55">
            {works.length
              ? `已写 ${fmt(totalWords)} 字，记忆库里存着 ${fmt(totalMemory)} 条可检索的信息。今天只推进一件事就很好。`
              : '从一段两百字的故事梗概开始。系统会先陪你把地基打好，再进入正文。'}
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Link href="/app?guide=1" className="btn-ghost">
              <BookOpen size={13} /> 新手引导
            </Link>
            <CheckInButton checkedIn={checkedIn} />
            <NewWorkWizard
              trigger="button"
              autoOpen={params.new === '1'}
              prefill={{ title: params.title, genre: params.genre, synopsis: params.idea }}
              models={modelOptions}
            />
          </div>
        </div>
      </header>

      {!usableTextModels && (
        <div className="mb-4 flex items-start gap-2 rounded-xl bg-[#c9a14a]/12 px-3.5 py-2.5 text-[10.5px] leading-relaxed text-[#f0d9a6] ring-1 ring-[#c9a14a]/25">
          <AlertTriangle size={12} className="mt-[1px] shrink-0" />
          <span>
            当前没有可用的文本模型，点「生成」会直接失败。请联系管理员在运营后台「模型管理」中接入模型并配置 API Key。
          </span>
        </div>
      )}

      {/* 全息数据舱块 */}
      <div className="mb-5 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        {[
          ['作品', works.length, '本', Library],
          ['已写字数', fmt(totalWords), '字', Wand2],
          ['记忆条目', fmt(totalMemory), '条', Database],
          ['待处理红色问题', redCount, '项', AlertTriangle],
        ].map(([label, value, unit, Icon], i) => (
          <Tilt3D key={label as string} className="holo-tile deck-in px-4 py-3.5" max={6}>
            <div style={{ animationDelay: `${80 + i * 70}ms` }} className="deck-in">
              <div className="flex items-center justify-between">
                <span className="text-[10px] uppercase tracking-[0.16em] text-white/35">{label as string}</span>
                {/* @ts-expect-error 图标来自本地常量数组 */}
                <Icon size={13} className="text-[#e2c07f]/70" />
              </div>
              <div className="num mt-2 text-[24px] font-light leading-none tracking-tight text-white">
                {value as string}
                <span className="ml-1 text-[10px] font-normal text-white/40">{unit as string}</span>
              </div>
            </div>
          </Tilt3D>
        ))}
      </div>

      {/* 创作星轨：三层下钻（星系 → 作品 → 章节），真实数据驱动 */}
      {works.length > 0 && (
        <div className="deck-in mb-5">
          <CommandDeck works={deckWorks} />
        </div>
      )}

      {latest ? (
        <section className="deck-in mb-5 overflow-hidden rounded-[1.5rem] glass-dark">
          <div className="grid md:grid-cols-[1fr_320px]">
            <div className="p-6 sm:p-7">
              <div className="flex items-center gap-2 text-[10.5px] text-white/40">
                <CircleDot size={11} className="text-jade-400" />
                最近更新 · {timeAgo(latest.updated_at)}
              </div>
              <div className="mt-3 flex flex-wrap items-end gap-x-4 gap-y-2">
                <h2 className="text-[26px] font-light tracking-[-0.025em] text-white">{latest.title}</h2>
                <span className="pill bg-white/10 text-white/75">{latest.genre}</span>
              </div>
              <p className="mt-3 line-clamp-2 max-w-2xl text-[12.5px] leading-relaxed text-white/50">{latest.synopsis}</p>
              <div className="mt-6 flex flex-wrap items-center gap-5 text-[11.5px] text-white/55">
                <div className="min-w-[140px]">
                  <div className="mb-1.5 flex justify-between">
                    <span>正文进度</span>
                    <span className="num">{latest.final_count} / {latest.chapter_count} 章</span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/12">
                    <div className="h-full origin-left rounded-full bg-gradient-to-r from-[#e2c07f] to-white transition-transform duration-500 ease-out" style={{ transform: `scaleX(${Math.min(1, latest.final_count / Math.max(1, latest.chapter_count))})` }} />
                  </div>
                </div>
                <span className="num">{fmt(latest.written_words)} 字</span>
                <span>{latest.character_count} 个人物</span>
                <span>{latest.foreshadow_count} 条伏笔</span>
              </div>
              <div className="mt-7 flex flex-wrap gap-2">
                {lastChapter && (
                  <Link href={`/app/works/${latest.id}/chapters/${lastChapter.id}`} className="btn-primary">
                    继续写第 {lastChapter.idx} 章 <ArrowRight size={14} />
                  </Link>
                )}
                <Link href={`/app/works/${latest.id}?tab=outline`} className="btn-secondary">
                  调整大纲
                </Link>
                <Link href={`/app/works/${latest.id}?tab=quality`} className="btn-ghost">
                  查看质量防线 <ChevronRight size={13} />
                </Link>
                <FlightLaunch
                  workId={latest.id}
                  workTitle={latest.title}
                  genre={latest.genre}
                  chapters={deckWorks.find((w) => w.id === latest.id)?.chapters ?? []}
                />
              </div>
            </div>
            <div className="relative hidden overflow-hidden md:block">
              <div
                className="absolute inset-0"
                style={{
                  background: `linear-gradient(150deg, ${c.from} 0%, ${c.to} 58%, ${c.ink} 140%)`,
                }}
              />
              <div className="absolute inset-0 opacity-30 grain" />
              <div className="absolute bottom-6 left-6 right-6 text-white">
                <p className="text-[9px] uppercase tracking-[0.22em] text-white/50">Currently writing</p>
                <p className="mt-2 font-serif text-[30px] font-light tracking-[0.04em]">{latest.title}</p>
                <p className="mt-1 text-[10.5px] text-white/60">{latest.genre} · {latest.platform}</p>
                <div className="mt-5 h-px w-full bg-white/25" />
                <p className="mt-3 text-[10.5px] leading-relaxed text-white/60">{latest.tone}</p>
              </div>
            </div>
          </div>
        </section>
      ) : (
        <Onboarding models={modelOptions} />
      )}

      {works.length === 0 ? (
        <div className="mt-2 space-y-3">
          <section className="glass-dark rounded-[1.5rem] p-5">
            <div className="mb-4 flex items-end justify-between gap-3">
              <div>
                <h2 className="text-[15px] font-medium tracking-tight text-white/85">随手工具</h2>
                <p className="mt-1 text-[11px] leading-relaxed text-white/40">还没开书也能先用：先找灵感、定书名、验开篇。</p>
              </div>
              <span className="hidden shrink-0 text-[10.5px] text-white/25 sm:block">开书后与书稿绑定</span>
            </div>
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
              {quickTools.map((tool) => (
                <Link
                  key={tool.key}
                  href="/app?new=1"
                  className="holo-tile flex items-start gap-3 rounded-2xl border border-white/[0.07] bg-white/[0.035] p-4 transition duration-200 hover:-translate-y-0.5 hover:border-white/15 hover:bg-white/[0.06]"
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/[0.06] text-white/65">
                    <tool.icon size={15} strokeWidth={1.7} />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[12.5px] font-medium text-white/85">{tool.label}</span>
                    <span className="mt-1 block text-[10.5px] leading-relaxed text-white/40">{tool.desc}</span>
                  </span>
                </Link>
              ))}
            </div>
          </section>

          <div className="grid gap-3 lg:grid-cols-[1.15fr_1fr_1fr]">
            <section className="glass-dark rounded-[1.5rem] p-5">
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-[10px] uppercase tracking-[0.16em] text-white/40">{plan.name} 会员</p>
                  <p className="mt-2 num text-[30px] font-light tracking-tight text-white">
                    {fmt(
                      Math.round(
                        Number(user.promo_points ?? 0) +
                          Number(user.sub_quota_points ?? 0) +
                          user.quota_points +
                          user.points
                      )
                    )}
                    <span className="ml-1.5 text-[10px] font-normal text-white/40">可用算力</span>
                  </p>
                </div>
                <span className="rounded-full bg-white/10 px-2.5 py-1 text-[10px] text-white/70">
                  {Math.round(
                    (user.points /
                      Math.max(
                        1,
                        Number(user.promo_points ?? 0) +
                          Number(user.sub_quota_points ?? 0) +
                          user.quota_points +
                          user.points
                      )) *
                      100
                  )}
                  % 永久余额
                </span>
              </div>
              <div className="mt-3">
                <QuotaStackedBar
                  pool={buildQuotaPool({
                    plan: user.plan,
                    vipTier: user.vip_tier,
                    subTier: user.sub_tier,
                    promoPoints: user.promo_points,
                    promoExpiresAt: user.promo_expires_at,
                    subQuotaPoints: user.sub_quota_points,
                    subQuotaCap: user.sub_quota_cap,
                    subExpiresAt: user.sub_expires_at,
                    quotaPoints: user.quota_points,
                    permanentPoints: user.points,
                    expiresAt: user.plan_expires_at,
                  })}
                  dark
                  compact
                />
              </div>
              <div className="mt-3 space-y-1 text-[10.5px] text-white/45">
                <div className="flex justify-between">
                  <span>充值积分</span>
                  <span className="num text-white/70">{fmt(Math.round(user.points))}</span>
                </div>
                <div className="flex justify-between">
                  <span>本月会员额度</span>
                  <span className="num text-white/70">{fmt(Math.round(user.quota_points))}</span>
                </div>
                <div className="flex justify-between">
                  <span>按当前速率可写</span>
                  <span className="num text-white/70">约 {fmt(wordsRemaining(user, creativeModel))} 字</span>
                </div>
              </div>
              <div className="mt-4 flex gap-2">
                <Link href="/app/billing" className="flex-1 rounded-full bg-white px-3 py-1.5 text-center text-[11px] font-medium text-ink-900 transition hover:bg-white/90">
                  充值 / 升级
                </Link>
                <Link href="/app/billing#usage" className="rounded-full bg-white/10 px-3 py-1.5 text-center text-[11px] text-white/70 transition hover:bg-white/15">
                  明细
                </Link>
              </div>
            </section>

            <section className="glass-dark rounded-[1.5rem] p-5">
              <h3 className="text-[12px] font-medium tracking-tight text-white/70">质量提醒</h3>
              {issues.length ? (
                <div className="mt-3 space-y-2.5">
                  {issues.slice(0, 3).map((issue, i) => (
                    <div key={i} className="flex gap-2.5 rounded-xl bg-white/[0.04] p-2.5">
                      <span className={`mt-1 h-1.5 w-1.5 shrink-0 rounded-full ${issue.severity === 'red' ? 'bg-seal-500' : issue.severity === 'yellow' ? 'bg-[#c9a14a]' : 'bg-jade-500'}`} />
                      <div className="min-w-0">
                        <p className="text-[11px] font-medium text-white/75">{issue.type} · 第 {issue.chapter} 章</p>
                        <p className="mt-0.5 line-clamp-2 text-[10px] leading-relaxed text-white/40">{issue.issue}</p>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="mt-4 flex items-center gap-2 text-[11.5px] text-white/45">
                  <CircleDot size={12} className="text-jade-500" /> 当前没有红色问题
                </div>
              )}
            </section>

            <section className="glass-dark rounded-[1.5rem] p-5">
              <h3 className="text-[12px] font-medium tracking-tight text-white/70">工作区</h3>
              <div className="mt-3 space-y-1">
                {[
                  { href: '/app?new=1', label: '外置记忆库', icon: Library, meta: '未建立' },
                  { href: '/app?new=1', label: '续写中心', icon: BookOpen, meta: '导入旧稿 / 五维验收' },
                  { href: '/app?new=1', label: '多智能体', icon: Wand2, meta: '部门与任务流转' },
                ].map((item) => (
                  <Link key={item.label} href={item.href} className="flex items-center gap-2.5 rounded-xl px-1 py-2 transition hover:bg-white/[0.05]">
                    <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-white/[0.06] text-white/55">
                      <item.icon size={13} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[11.5px] text-white/75">{item.label}</span>
                      <span className="block text-[9.5px] text-white/35">{item.meta}</span>
                    </span>
                    <ChevronRight size={12} className="text-white/25" />
                  </Link>
                ))}
              </div>
            </section>
          </div>
        </div>
      ) : (
      /* 作品库 + 右侧栏：亮色悬浮舱板（坐在星空上） */
      <div className="hatch-slab mt-2 px-3.5 py-5 sm:p-6">
        <div className="grid gap-5 lg:grid-cols-[1fr_330px]">
        <WorksViewSwitch
          works={works.map((w) => ({
            id: w.id,
            title: w.title,
            genre: w.genre,
            words: Number(w.written_words) || 0,
            chapters: w.chapter_count,
            finals: w.final_count,
          }))}
          actions={works.length > 0 ? <span>{works.length} 本</span> : undefined}
          defaultView="grid"
          grid={
            <div className="stagger grid gap-3 sm:grid-cols-2">
            {works.map((w) => {
              return (
                <Tilt3D key={w.id} className="h-full" max={4}>
                <Link
                  href={`/app/works/${w.id}`}
                  className="group card card-hover flex h-full flex-col gap-4 p-4 transition duration-300 hover:-translate-y-0.5 hover:shadow-lift"
                >
                  <WorkCover
                    coverUrl={w.cover_url}
                    title={w.title}
                    genre={w.genre}
                    coverStyleKey={w.cover_style}
                    preset="library"
                    className="shrink-0"
                  />
                  <div className="flex min-w-0 flex-1 flex-col">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <h3 className="truncate text-[14.5px] font-medium tracking-tight text-ink-900">{w.title}</h3>
                        {!w.is_owner && <span className="shrink-0 rounded-full bg-jade-50 px-1.5 py-0.5 text-[8px] text-jade-700">协作</span>}
                      </div>
                      <span className="mt-0.5 shrink-0 text-[9.5px] text-ink-400">{timeAgo(w.updated_at)}</span>
                    </div>
                    <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-ink-400">{w.synopsis}</p>
                    <div className="mt-auto pt-3">
                      <div className="mb-1.5 flex items-center justify-between text-[9.5px] text-ink-400">
                        <span>{w.final_count} / {w.chapter_count} 章定稿</span>
                        <span className="num">{fmt(w.written_words)} 字</span>
                      </div>
                      <Progress value={w.final_count} max={w.chapter_count} />
                    </div>
                  </div>
                </Link>
                </Tilt3D>
              );
            })}
              <NewWorkWizard
                trigger="card"
                autoOpen={params.new === '1'}
                prefill={{ title: params.title, genre: params.genre, synopsis: params.idea }}
                models={modelOptions}
              />
            </div>
          }
        />

        <div className="space-y-5">
        <section>
          <div className="mb-3 flex items-end justify-between">
            <h2 className="text-[16px] font-semibold tracking-tight text-ink-900">随手工具</h2>
            {latest && (
              <Link href={`/app/works/${latest.id}?tab=toolbox`} className="text-[11px] text-ink-400 hover:text-ink-800">
                全部工具
              </Link>
            )}
          </div>
          <div className="space-y-2.5">
            {quickTools.map((tool) => {
              const href = latest ? `/app/works/${latest.id}?tab=toolbox&tool=${tool.key}` : '/app?new=1';
              return (
                <Link key={tool.key} href={href} className="card-flat flex items-center gap-3 bg-white/55 p-3.5 transition hover:bg-white/80">
                  <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-ink-900/[0.05] text-ink-600">
                    <tool.icon size={14} strokeWidth={1.8} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[12.5px] font-medium text-ink-800">{tool.label}</span>
                    <span className="mt-0.5 block truncate text-[10.5px] text-ink-400">{tool.desc}</span>
                  </span>
                  <ChevronRight size={13} className="text-ink-300" />
                </Link>
              );
            })}
          </div>
        </section>

        <aside className="space-y-4">
          <Card className="!bg-ink-900 !text-white">
            <div className="flex items-start justify-between">
              <div>
                <p className="text-[10px] uppercase tracking-[0.16em] text-white/40">{plan.name} 会员</p>
                <p className="mt-2 num text-[30px] font-light tracking-tight">
                  {fmt(
                    Math.round(
                      Number(user.promo_points ?? 0) +
                        Number(user.sub_quota_points ?? 0) +
                        user.quota_points +
                        user.points
                    )
                  )}
                  <span className="ml-1.5 text-[10px] font-normal text-white/40">可用算力</span>
                </p>
              </div>
              <span className="rounded-full bg-white/10 px-2.5 py-1 text-[10px] text-white/70">
                {Math.round(
                  (user.points /
                    Math.max(
                      1,
                      Number(user.promo_points ?? 0) +
                        Number(user.sub_quota_points ?? 0) +
                        user.quota_points +
                        user.points
                    )) *
                    100
                )}
                % 永久余额
              </span>
            </div>
            <div className="mt-3">
              <QuotaStackedBar
                pool={buildQuotaPool({
                  plan: user.plan,
                  vipTier: user.vip_tier,
                  subTier: user.sub_tier,
                  promoPoints: user.promo_points,
                  promoExpiresAt: user.promo_expires_at,
                  subQuotaPoints: user.sub_quota_points,
                  subQuotaCap: user.sub_quota_cap,
                  subExpiresAt: user.sub_expires_at,
                  quotaPoints: user.quota_points,
                  permanentPoints: user.points,
                  expiresAt: user.plan_expires_at,
                })}
                dark
                compact
              />
            </div>
            <div className="mt-3 space-y-1 text-[10.5px] text-white/50">
              <div className="flex justify-between">
                <span>充值积分</span>
                <span className="num text-white/75">{fmt(Math.round(user.points))}</span>
              </div>
              <div className="flex justify-between">
                <span>本月会员额度</span>
                <span className="num text-white/75">{fmt(Math.round(user.quota_points))}</span>
              </div>
              <div className="flex justify-between">
                <span>按当前速率可写</span>
                <span className="num text-white/75">约 {fmt(wordsRemaining(user, creativeModel))} 字</span>
              </div>
            </div>
            <div className="mt-4 flex gap-2">
              <Link href="/app/billing" className="flex-1 rounded-full bg-white px-3 py-1.5 text-center text-[11px] font-medium text-ink-900 transition hover:bg-white/90">
                充值 / 升级
              </Link>
              <Link href="/app/billing#usage" className="rounded-full bg-white/10 px-3 py-1.5 text-center text-[11px] text-white/70 hover:bg-white/15">
                明细
              </Link>
            </div>
          </Card>

          <Card>
            <div className="flex items-center justify-between">
              <h3 className="section-title">质量提醒</h3>
              {latest && (
                <Link href={`/app/works/${latest.id}?tab=quality`} className="text-[10.5px] text-ink-400 hover:text-ink-800">
                  全部
                </Link>
              )}
            </div>
            {issues.length ? (
              <div className="mt-3 space-y-2.5">
                {issues.slice(0, 3).map((issue, i) => (
                  <div key={i} className="flex gap-2.5 rounded-xl bg-ink-900/[0.03] p-2.5">
                    <span className={`mt-1 h-1.5 w-1.5 shrink-0 rounded-full ${issue.severity === 'red' ? 'bg-seal-500' : issue.severity === 'yellow' ? 'bg-[#c9a14a]' : 'bg-jade-500'}`} />
                    <div className="min-w-0">
                      <p className="text-[11px] font-medium text-ink-700">{issue.type} · 第 {issue.chapter} 章</p>
                      <p className="mt-0.5 line-clamp-2 text-[10px] leading-relaxed text-ink-400">{issue.issue}</p>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="mt-4 flex items-center gap-2 text-[11.5px] text-ink-400">
                <CircleDot size={12} className="text-jade-500" /> 当前没有红色问题
              </div>
            )}
          </Card>

          <Card className="!p-4">
            <h3 className="section-title">工作区</h3>
            <div className="mt-3 space-y-1">
              {[
                { href: latest ? `/app/works/${latest.id}?tab=memory` : '/app?new=1', label: '外置记忆库', icon: Library, meta: latest ? `${latest.character_count} 人物 · ${latest.rule_count} 规则` : '未建立' },
                { href: latest ? `/app/works/${latest.id}?tab=continuation` : '/app?new=1', label: '续写中心', icon: BookOpen, meta: '导入旧稿 / 五维验收' },
                { href: latest ? `/app/works/${latest.id}?tab=team` : '/app?new=1', label: '多智能体', icon: Wand2, meta: '部门与任务流转' },
              ].map((item) => (
                <Link key={item.label} href={item.href} className="flex items-center gap-2.5 rounded-xl px-1 py-2 transition hover:bg-ink-900/[0.03]">
                  <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-white/70 text-ink-500 hairline">
                    <item.icon size={13} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[11.5px] text-ink-700">{item.label}</span>
                    <span className="block text-[9.5px] text-ink-400">{item.meta}</span>
                  </span>
                  <ChevronRight size={12} className="text-ink-300" />
                </Link>
              ))}
            </div>
          </Card>
        </aside>
        </div>
        </div>
      </div>
      )}
    </div>
  );
}

function Onboarding({ models }: { models: { id: number; label: string; whitelist_only: number; is_default: number }[] }) {
  const steps = [
    ['写一段梗概', '四要素：主角、困境、目标、独特设定'],
    ['开书向导', '规则清单、人物卡、力量体系、风格样本'],
    ['大纲与任务卡', '三幕主线、卷章拆分、节奏与钩子'],
    ['生成第一章', '按需检索记忆，一次生成整章初稿'],
  ];
  return (
    <section className="deck-in mb-5 overflow-hidden rounded-[1.5rem] glass-dark p-6 sm:p-7">
      <div className="flex flex-wrap items-start justify-between gap-5">
        <div className="min-w-0">
          <p className="text-[10px] font-medium uppercase tracking-[0.22em] text-[#e2c07f]/85">开书协议 · Origin</p>
          <h2 className="mt-2.5 text-[24px] font-light leading-tight tracking-[-0.02em] text-white sm:text-[26px]">
            先把地基打好，再写第一行正文。
          </h2>
          <p className="mt-2 max-w-xl text-[12px] leading-relaxed text-white/45">
            四步走完，这本书就有记忆、有主线、有第一版正文；之后每次只推进一件事。
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Link href="/app?guide=1" className="btn-ghost btn-sm">
            看流程
          </Link>
          <NewWorkWizard trigger="button" models={models} />
        </div>
      </div>
      <ol className="mt-7 grid gap-3 sm:grid-cols-4">
        {steps.map(([title, desc], i) => (
          <li key={title} className="relative rounded-2xl border border-white/[0.08] bg-white/[0.03] p-4">
            <span className="num text-[10px] text-white/30">0{i + 1}</span>
            {i < steps.length - 1 && (
              <span
                aria-hidden
                className="absolute right-0 top-[26px] hidden h-px w-3 translate-x-full bg-gradient-to-r from-white/25 to-transparent sm:block"
              />
            )}
            <p className="mt-2 text-[12.5px] font-medium tracking-tight text-white/85">{title}</p>
            <p className="mt-1 text-[10.5px] leading-relaxed text-white/40">{desc}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}
