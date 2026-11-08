import Link from 'next/link';
import {
  ArrowRight,
  Database,
  Layers,
  ShieldCheck,
  GitBranch,
  Wand2,
  Users,
  Sparkles,
  Smartphone,
  Check,
  BookOpen,
  Fingerprint,
  Clock3,
  Repeat2,
  Zap,
  ListChecks,
  Palette,
  Store,
  MessagesSquare,
  FileDown,
} from 'lucide-react';
import { getCurrentUser } from '@/lib/auth';
import { Logo } from '@/components/Logo';
import { RevealOnScroll } from '@/components/RevealOnScroll';
import { LazyVideo } from '@/components/LazyVideo';
import { HeroBackdrop } from '@/components/HeroBackdrop';
import { HERO_POSTER } from '@/components/heroPoster';
import { PLAN_INFO } from '@/lib/pricing';

export default async function LandingPage() {
  const user = await getCurrentUser();
  return (
    <div className="relative min-h-screen overflow-hidden">
      <div className="ambient" aria-hidden />
      <RevealOnScroll />

      <header className="fixed inset-x-3 top-3 z-50 mx-auto flex max-w-6xl items-center justify-between rounded-full px-4 py-2.5 glass sm:px-5">
        <Link href="/" className="flex items-center gap-2.5">
          <Logo compact />
        </Link>
        <nav className="hidden items-center gap-1 text-[12.5px] text-ink-500 md:flex">
          <a href="#features" className="rounded-full px-3 py-1.5 transition hover:bg-white/70 hover:text-ink-900">能力</a>
          <a href="#method" className="rounded-full px-3 py-1.5 transition hover:bg-white/70 hover:text-ink-900">方法论</a>
          <a href="#continuity" className="rounded-full px-3 py-1.5 transition hover:bg-white/70 hover:text-ink-900">续写中心</a>
          <a href="#pricing" className="rounded-full px-3 py-1.5 transition hover:bg-white/70 hover:text-ink-900">会员</a>
          <a href="#faq" className="rounded-full px-3 py-1.5 transition hover:bg-white/70 hover:text-ink-900">常见问题</a>
        </nav>
        <div className="flex items-center gap-2">
          {user ? (
            <Link
              href="/app"
              className="rounded-full bg-ink-900 px-3.5 py-1.5 text-[12px] font-medium text-white transition hover:bg-ink-800"
            >
              进入工作台
            </Link>
          ) : (
            <Link href="/login" className="rounded-full px-2.5 py-1.5 text-[12.5px] text-ink-500 transition hover:text-ink-900 sm:px-3">
              登录
            </Link>
          )}
        </div>
      </header>

      <main>
        <section className="relative isolate flex min-h-[100svh] items-center overflow-hidden px-5 pb-16 pt-28 sm:pt-32">
          <HeroBackdrop src="/media/hero-loop.mp4" poster={HERO_POSTER} />
          <div className="relative z-10 mx-auto w-full max-w-4xl text-center">
            <div className="animate-riseIn inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3.5 py-1.5 text-[11.5px] text-white/70 backdrop-blur">
              <span className="h-1.5 w-1.5 rounded-full bg-jade-500" />
              外置记忆库驱动的 AI 长篇小说工作台
              <span className="text-white/35">/</span>
              <span className="text-white/60">v2.1</span>
            </div>
            <h1 className="animate-riseIn mt-7 text-balance text-[clamp(32px,10.2vw,42px)] font-light leading-[1.08] tracking-[-0.045em] text-white sm:text-[68px]" style={{ animationDelay: '40ms' }}>
              让 AI 记住
              <br />
              你写的五十万字。
            </h1>
            <p className="animate-riseIn mx-auto mt-6 max-w-2xl text-[14.5px] leading-[1.9] text-white/75 sm:text-[15.5px]" style={{ animationDelay: '80ms' }}>
              不是一句话吐全文的玩具。灵境把人物、世界观、时间线与伏笔搬进外置记忆库，写前按需检索，写后自动回写。人定方向，AI 出力，写到第五十章的夜里也不崩。
            </p>
            <div className="animate-riseIn mt-9 flex flex-wrap items-center justify-center gap-3" style={{ animationDelay: '120ms' }}>
              <Link
                href={user ? '/app' : '/register'}
                className="inline-flex items-center gap-1.5 rounded-full bg-white px-6 py-3 text-[14px] font-medium text-ink-900 shadow-lift transition hover:bg-white/90"
              >
                {user ? '进入工作台' : '免费开始写书'} <ArrowRight size={15} />
              </Link>
              <a
                href="#features"
                className="inline-flex items-center gap-1.5 rounded-full border border-white/25 bg-white/[0.06] px-5 py-3 text-[13.5px] text-white/85 backdrop-blur transition hover:border-white/40 hover:bg-white/10"
              >
                看看它能做什么
              </a>
            </div>
            <div className="animate-fadeIn mt-5 text-[11px] text-white/55" style={{ animationDelay: '180ms' }}>
              {user ? '继续上次的进度 · 或在作品库新建一本' : '注册即赠 8000 积分 · 无需配置模型 Key 即可体验完整流程'}
            </div>
            <ul className="animate-fadeIn mx-auto mt-6 flex max-w-2xl flex-wrap items-center justify-center gap-x-5 gap-y-2 text-[11.5px] text-white/70" style={{ animationDelay: '220ms' }}>
              {['百万字分层记忆', '整章流式生成', '批量续跑可断点', '多模型按需接入'].map((item) => (
                <li key={item} className="flex items-center gap-1.5">
                  <span className="flex h-3.5 w-3.5 items-center justify-center rounded-full bg-white/10 text-white/80">
                    <Check size={9} strokeWidth={2.4} />
                  </span>
                  {item}
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className="relative px-5 pb-20">
          <HeroWorkbench />
        </section>

        <section className="border-y border-ink-900/[0.06] bg-white/40 py-10 backdrop-blur-sm">
          <div data-reveal className="mx-auto grid max-w-5xl grid-cols-2 gap-6 px-6 text-center sm:grid-cols-4">
            {[
              ['百万字', '段 / 卷 / 全书 / 台账分层记忆'],
              ['整章', '流式生成，可随时中断'],
              ['批量', '断点续跑，重启不丢进度'],
              ['多格式', 'EPUB / PDF / Word / TXT'],
            ].map(([n, label]) => (
              <div key={label}>
                <div className="num text-[26px] font-light tracking-tight text-ink-900 sm:text-[30px]">{n}</div>
                <div className="mt-1 text-[11.5px] leading-relaxed tracking-wide text-ink-500">{label}</div>
              </div>
            ))}
          </div>
        </section>

        <section className="px-5 py-16 sm:py-24">
          <div className="mx-auto max-w-6xl">
            <div data-reveal className="mx-auto max-w-2xl text-center">
              <p className="text-[11px] font-medium uppercase tracking-[0.18em] text-ink-500">The real problem</p>
              <h2 className="mt-3 text-balance text-[30px] font-light leading-tight tracking-[-0.03em] text-ink-900 sm:text-[40px]">
                写到第五章，AI 突然失忆。
              </h2>
              <p className="mt-4 text-[14px] leading-relaxed text-ink-500">
                上下文窗口装不下整本书，作者又会忘记三年前的设定。记忆丢失会连锁引发人设崩坏、世界观矛盾与伏笔漏收——十二个通病，多数都从这里开始。
              </p>
            </div>
            <div className="mt-12 grid gap-4 md:grid-cols-3">
              {[
                { icon: Database, title: '写前按需检索', body: '只把本章出场人物、相关规则、临近伏笔与近三章摘要拼进提示词，不全量倾倒。', meta: '记忆召回' },
                { icon: Repeat2, title: '写后自动回写', body: '章节摘要固定四字段，确认后分发到人物档案、时间线、伏笔清单，默认不可跳过。', meta: '记忆更新' },
                { icon: ShieldCheck, title: '硬约束拦截', body: '行为准则、说话习惯、信息密度写进人设卡；违反即标记打回，不与作者商量。', meta: '质量闸门' },
              ].map((item, i) => (
                <div key={item.title} data-reveal data-reveal-delay={String(i + 1)} className="card p-6">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-ink-900 text-white">
                    <item.icon size={18} strokeWidth={1.7} />
                  </div>
                  <p className="mt-5 text-[15px] font-medium tracking-tight text-ink-900">{item.title}</p>
                  <p className="mt-2 text-[12.5px] leading-[1.8] text-ink-500">{item.body}</p>
                  <p className="mt-4 text-[10.5px] font-medium uppercase tracking-[0.14em] text-ink-500">{item.meta}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section id="features" className="scroll-mt-24 px-5 pb-16 sm:pb-24">
          <div className="mx-auto max-w-6xl">
            <div data-reveal className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <p className="text-[11px] font-medium uppercase tracking-[0.18em] text-ink-500">Workbench</p>
                <h2 className="mt-3 text-[30px] font-light leading-tight tracking-[-0.03em] text-ink-900 sm:text-[38px]">不是聊天框，是一间编辑部。</h2>
              </div>
              <p className="max-w-md text-[13px] leading-relaxed text-ink-500">十五个功能域覆盖从灵感到发布的全流程，每一处 AI 产物都标记为“素材待审”，不覆盖你的定稿。</p>
            </div>
            <div data-reveal data-reveal-delay="1" className="mt-10 grid gap-4 lg:grid-cols-3">
              <FeatureLarge />
              <FeatureCard icon={Layers} title="大纲与节奏" body="三幕主线、卷章任务卡、删除测试、节奏与钩子健康检查。连续三章日常、五章无小高潮都会直接提醒。" tag="自动检查" />
              <FeatureCard icon={GitBranch} title="卷级一致性审查" body="整卷正文连同五类记忆文件全量喂入，按六项清单输出疑似问题，标注原文出处，汇总成待修订清单。" tag="六项清单" />
              <FeatureCard icon={Wand2} title="创作工具箱" body="脑洞、名字、书名、简介、黄金开篇、封面候选与对标拆解。每个工具点开即用，产出自动落进作品资产。" tag="一次多版" />
              <FeatureCard icon={Users} title="多智能体协作" body="按你的创作流程自定义部门与智能体数量，任务从编辑部流转到审校部，作者只在关键节点介入。" tag="可自定义" />
              <FeatureCard icon={Sparkles} title="混合计费" body="常用任务一口价，超额与自定义按模型单价 × 字数速率精算。每次生成前都看到预估消耗。" tag="按次 + 按量" />
              <FeatureLargeRight />
            </div>
          </div>
        </section>

        <section id="capabilities" className="cv-auto px-5 pb-16 sm:pb-24">
          <div className="mx-auto max-w-6xl">
            <div data-reveal className="mx-auto max-w-2xl text-center">
              <p className="text-[11px] font-medium uppercase tracking-[0.18em] text-ink-500">Beyond the editor</p>
              <h2 className="mt-3 text-balance text-[30px] font-light leading-tight tracking-[-0.03em] text-ink-900 sm:text-[38px]">
                从一句话到一本可交付的书，中间每一段都有人接。
              </h2>
              <p className="mt-4 text-[13.5px] leading-relaxed text-ink-500">
                生成、续跑、文风、协作、导出不是零散按钮，而是同一条流水线上的连续环节。
              </p>
            </div>
            <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {[
                {
                  icon: Zap,
                  title: '整章流式生成',
                  body: '按任务卡与记忆包一次生成整章，逐字流式返回。可随时中断，已写部分保留为草稿；失败或中断按实际用量退回积分。',
                  meta: '可中断 · 自动退款',
                },
                {
                  icon: ListChecks,
                  title: '批量续跑',
                  body: '一次排定多章，服务端按顺序执行；进程重启后从断点继续，异常自动停下并给出原因，不阻塞页面。',
                  meta: '断点续跑',
                },
                {
                  icon: Palette,
                  title: '文风蒸馏',
                  body: '从你的正文里提取句长、对白比例与用词偏好，生成可解释的文风画像；可应用到作品，也可在文风广场复用。',
                  meta: '可解释画像',
                },
                {
                  icon: Store,
                  title: '技能市场',
                  body: '把方法论打包成技能，在生成前按需注入。内置通病防控技能即插即用，也可以上传自己的技能包，审核后共享。',
                  meta: '可上传 · 先审后发',
                },
                {
                  icon: MessagesSquare,
                  title: '协作审阅',
                  body: '邀请协作者按角色分工，评论、修订建议与待办集中在一处。删除作品、定稿等不可逆操作只留给所有者。',
                  meta: '分层权限',
                },
                {
                  icon: FileDown,
                  title: '多模型与多格式',
                  body: '文本与图像模型分开配置、按任务选择；成稿可导出 EPUB、PDF、Word、TXT，或按章节拆分后再排版。',
                  meta: '导出即交付',
                },
              ].map((item, i) => (
                <div key={item.title} data-reveal data-reveal-delay={String((i % 3) + 1)} className="card p-6">
                  <div className="flex items-start justify-between">
                    <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-ink-900/[0.05] text-ink-700">
                      <item.icon size={17} strokeWidth={1.7} />
                    </div>
                    <span className="chip">{item.meta}</span>
                  </div>
                  <p className="mt-4 text-[14.5px] font-medium tracking-tight text-ink-900">{item.title}</p>
                  <p className="mt-2 text-[12px] leading-[1.8] text-ink-500">{item.body}</p>
                </div>
              ))}
            </div>

            <div data-reveal className="mx-auto mt-10 max-w-4xl overflow-hidden rounded-[1.4rem] hairline shadow-lift">
              <LazyVideo
                src="/media/brand-film.mp4"
                poster="/media/brand-film.jpg"
                width={1280}
                height={720}
                label="灵境品牌短片：让灵感，生长为世界"
              />
            </div>
            <p className="mt-3 text-center text-[11px] text-ink-500">品牌短片 · 15 秒 · 静音 · 点击播放</p>
          </div>
        </section>

        <section id="method" className="cv-auto border-y border-ink-900/[0.06] bg-white/35 px-5 py-16 backdrop-blur-sm sm:py-24">
          <div className="mx-auto max-w-5xl">
            <div data-reveal className="text-center">
              <p className="text-[11px] font-medium uppercase tracking-[0.18em] text-ink-500">Six-step loop</p>
              <h2 className="mt-3 text-[30px] font-light leading-tight tracking-[-0.03em] text-ink-900 sm:text-[38px]">每写一章，都走完同一个循环。</h2>
            </div>
            <div className="relative mt-14">
              <div className="absolute left-0 right-0 top-[26px] hidden h-px bg-ink-900/10 md:block" />
              <div data-reveal data-reveal-delay="1" className="relative grid gap-8 md:grid-cols-6">
                {[
                  { title: '调大纲', desc: '任务卡与钩子', icon: BookOpen },
                  { title: '调记忆', desc: '按需检索', icon: Database },
                  { title: '写提示词', desc: '四块自动组装', icon: Layers },
                  { title: '生成初稿', desc: '一次整章', icon: Wand2 },
                  { title: '人工修改', desc: '逐段裁决', icon: Fingerprint },
                  { title: '更新记忆', desc: '摘要回写', icon: Repeat2 },
                ].map((step, i) => (
                  <div key={step.title} className="relative text-center md:text-left">
                    <div className="mx-auto flex h-[52px] w-[52px] items-center justify-center rounded-full border border-ink-900/10 bg-white shadow-sm md:mx-0">
                      <step.icon size={19} strokeWidth={1.7} className="text-ink-700" />
                    </div>
                    <p className="mt-4 text-[13px] font-medium text-ink-900">
                      <span className="num mr-1.5 text-[10px] text-ink-500">0{i + 1}</span>
                      {step.title}
                    </p>
                    <p className="mt-1 text-[11.5px] text-ink-500">{step.desc}</p>
                  </div>
                ))}
              </div>
            </div>
            <div className="mx-auto mt-14 max-w-2xl rounded-2xl bg-ink-900 px-6 py-5 text-center text-[13px] leading-relaxed text-white/70">
              前两步由系统自动完成。“调记忆”与“更新记忆”不再是作者的自律问题，而是产品流程里的必经节点。
            </div>
          </div>
        </section>

        <section id="continuity" className="cv-auto scroll-mt-24 px-5 py-16 sm:py-24">
          <div className="mx-auto grid max-w-6xl items-center gap-12 lg:grid-cols-2">
            <div data-reveal>
              <p className="text-[11px] font-medium uppercase tracking-[0.18em] text-ink-500">Continuation center</p>
              <h2 className="mt-3 text-[32px] font-light leading-[1.15] tracking-[-0.03em] text-ink-900 sm:text-[42px]">接住一个<br />已经存在的世界。</h2>
              <p className="mt-5 max-w-md text-[13.5px] leading-[1.9] text-ink-500">
                导入已有正文，七阶段从通读、拆解、评估到规划与返工。五维验收把“感觉还行”变成分数，低于 20 分就定向返工，而不是整体重写。
              </p>
              <div className="mt-7 space-y-3">
                {[
                  '从原文逆向提取人物、规则、时间线与文风，全部要求台词作证据',
                  '按断点类型推荐开头策略，按续写规模决定规划深度',
                  '原文一段、续写一段并排对照，直到两者无法分辨',
                ].map((t) => (
                  <div key={t} className="flex items-start gap-2.5 text-[12.5px] text-ink-600">
                    <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-jade-50 text-jade-600">
                      <Check size={10} strokeWidth={2.4} />
                    </span>
                    {t}
                  </div>
                ))}
              </div>
              <div className="mt-8 flex gap-2">
                <Link href="/register" className="btn-primary">从零开始</Link>
                <Link href="/login" className="btn-secondary">导入旧稿</Link>
              </div>
            </div>
            <div data-reveal data-reveal-delay="1" className="card overflow-hidden !p-0">
              <div className="flex items-center justify-between border-b border-ink-900/[0.06] px-5 py-3.5">
                <div className="text-[12px] font-medium text-ink-700">五维验收 · 续写第 13 章</div>
                <span className="pill bg-jade-50 text-jade-700">22 / 25 · 通过</span>
              </div>
              <div className="space-y-4 p-5">
                {[
                  ['衔接', 4.5, '上一段结尾的铜镜被再次提起'],
                  ['人物', 4.5, '对白长度与称呼符合原稿'],
                  ['世界观', 4, '未触碰留白区，代价规则一致'],
                  ['文风', 4.5, '短句比例与原稿接近'],
                  ['伏笔', 4.5, '未提前揭示核心真相'],
                ].map(([label, score, note]) => (
                  <div key={label as string}>
                    <div className="mb-1.5 flex items-center justify-between text-[12px]">
                      <span className="text-ink-700">{label}</span>
                      <span className="num text-ink-500">{score} / 5</span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-ink-900/[0.06]">
                      <div className="h-full rounded-full bg-ink-900" style={{ width: `${(Number(score) / 5) * 100}%` }} />
                    </div>
                    <p className="mt-1.5 text-[10.5px] text-ink-500">{note}</p>
                  </div>
                ))}
                <div className="mt-2 rounded-xl bg-ink-900/[0.03] p-3 text-[11px] leading-relaxed text-ink-500">
                  验收规则：总分 ≥ 20 且无单项低于 3 分。低分维度定向返工，通过后进入下一章。
                </div>
              </div>
            </div>
          </div>
        </section>

        <section id="pricing" className="cv-auto scroll-mt-24 border-t border-ink-900/[0.06] px-5 py-16 sm:py-24">
          <div className="mx-auto max-w-6xl">
            <div data-reveal className="mx-auto max-w-2xl text-center">
              <p className="text-[11px] font-medium uppercase tracking-[0.18em] text-ink-500">Membership</p>
              <h2 className="mt-3 text-[30px] font-light leading-tight tracking-[-0.03em] text-ink-900 sm:text-[38px]">会员解决两件事：额度，和用得起旗舰模型。</h2>
              <p className="mt-4 text-[13px] text-ink-500">三层混合计费：订阅、按次一口价、按量精算。额度优先消耗，失败与审核拒绝不扣费。</p>
            </div>
            <div data-reveal data-reveal-delay="1" className="mt-12 grid gap-4 md:grid-cols-3">
              {(['free', 'vip', 'svip'] as const).map((plan, i) => {
                const info = PLAN_INFO[plan];
                const featured = plan === 'vip';
                return (
                  <div
                    key={plan}
                    className={`relative rounded-[1.5rem] p-6 ${featured ? 'glass-strong ring-1 ring-ink-900/10' : 'card'}`}
                  >
                    {featured && (
                      <span className="absolute -top-3 left-6 rounded-full bg-ink-900 px-3 py-1 text-[10px] font-medium tracking-wide text-white">
                        最常用
                      </span>
                    )}
                    <div className="flex items-baseline justify-between">
                      <p className="text-[15px] font-medium text-ink-900">{info.name}</p>
                      <p className="num text-[13px] text-ink-500">
                        ¥{info.price}
                        <span className="text-[10px] text-ink-500"> / 月</span>
                      </p>
                    </div>
                    <p className="mt-1.5 text-[11.5px] leading-relaxed text-ink-500">{info.tagline}</p>
                    <ul className="mt-5 space-y-2.5">
                      {info.perks.map((perk) => (
                        <li key={perk} className="flex items-start gap-2 text-[12px] text-ink-600">
                          <Check size={13} className="mt-0.5 shrink-0 text-jade-500" />
                          {perk}
                        </li>
                      ))}
                    </ul>
                    <Link
                      href="/register"
                      className={`mt-7 flex w-full justify-center ${featured ? 'btn-primary' : 'btn-secondary'} !py-2.5`}
                    >
                      {plan === 'free' ? '免费开始' : `订阅 ${info.name}`}
                    </Link>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        <section id="faq" className="cv-auto scroll-mt-24 border-t border-ink-900/[0.06] px-5 py-16 sm:py-24">
          <div className="mx-auto max-w-3xl">
            <div data-reveal className="text-center">
              <p className="text-[11px] font-medium uppercase tracking-[0.18em] text-ink-500">FAQ</p>
              <h2 className="mt-3 text-[30px] font-light leading-tight tracking-[-0.03em] text-ink-900 sm:text-[38px]">几个会被先问到的问题。</h2>
            </div>
            <div data-reveal data-reveal-delay="1" className="mt-10 divide-y divide-ink-900/[0.06] rounded-2xl border border-ink-900/[0.06] bg-white/50">
              {[
                {
                  q: '百万字真的装得进模型吗？',
                  a: '不靠把整本书塞进上下文。记忆按段、卷、全书与事实台账分层存储，生成前只检索本章出场人物、相关规则、临近伏笔与近三章摘要，并按 token 预算硬截断。',
                },
                {
                  q: 'AI 会覆盖我改过的定稿吗？',
                  a: '不会。所有 AI 产物先进入“素材待审”，你可以全部采纳、部分采纳或丢弃；覆盖已有内容前会二次确认。已定稿章节另存历史版本，可随时回退。',
                },
                {
                  q: '生成失败或中途中断，积分怎么算？',
                  a: '每次生成先预扣、结束后按实际用量结算。失败、中断、返回内容无法解析或校验不通过，都会退回本次预扣的积分，并在页面上给出原因与重试入口。',
                },
                {
                  q: '需要自己准备模型 Key 吗？',
                  a: '注册后可直接使用平台已配置的模型；也支持接入自有的 OpenAI 兼容网关。可用模型与对应价格在计费页实时显示，缺配置的模型不会出现在选择列表里。',
                },
                {
                  q: '作品数据存在哪里，能带走吗？',
                  a: '默认存放在本地 SQLite，不依赖第三方云盘。你可以导出全量数据 JSON，管理员可下载一致性数据库快照；成稿还能导出 EPUB、PDF、Word 或 TXT。',
                },
                {
                  q: '手机上能写吗？',
                  a: '工作台、作品目录、审阅与数据页都适配 375px 宽度，可以看稿、批注与处理待办。长篇重排、批量生成与导出建议在桌面端完成，操作更稳。',
                },
              ].map((item, i) => (
                <details key={item.q} data-reveal data-reveal-delay={String((i % 3) + 1)} className="group px-5 py-4 sm:px-6">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-[13.5px] font-medium text-ink-800 [&::-webkit-details-marker]:hidden">
                    {item.q}
                    <span className="text-[16px] font-light text-ink-500 transition-transform duration-200 group-open:rotate-45 motion-reduce:transition-none">
                      +
                    </span>
                  </summary>
                  <p className="mt-3 text-[12.5px] leading-[1.85] text-ink-500">{item.a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        <section className="cv-auto px-5 pb-16 sm:pb-24">
          <div data-reveal className="glass-strong relative mx-auto max-w-5xl overflow-hidden rounded-[2rem] px-8 py-14 text-center">
            <div className="absolute inset-x-0 top-0 h-40 bg-gradient-to-b from-white/60 to-transparent" />
            <div className="relative">
              <p className="text-[11px] font-medium uppercase tracking-[0.18em] text-ink-500">Start writing</p>
              <h2 className="mx-auto mt-3 max-w-2xl text-balance text-[32px] font-light leading-tight tracking-[-0.035em] text-ink-900 sm:text-[44px]">
                下一章，让系统先替你把记忆摆好。
              </h2>
              <p className="mx-auto mt-4 max-w-xl text-[13px] leading-relaxed text-ink-500">
                不用整理设定文档，不用回翻三十章找伏笔。打开一本书，从一句梗概开始。
              </p>
              <div className="mt-8 flex flex-wrap justify-center gap-3">
                <Link href={user ? '/app' : '/register'} className="btn-primary !px-7 !py-3">
                  {user ? '进入工作台' : '免费开始写书'} <ArrowRight size={15} />
                </Link>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-ink-900/[0.06] px-5 py-10">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-6">
          <div className="flex items-center gap-3">
            <Logo />
            <span className="hidden text-[11px] text-ink-500 sm:block">做能让作者写到五十章的工具。</span>
          </div>
          <div className="flex flex-wrap gap-5 text-[11.5px] text-ink-500">
            {user ? (
              <Link href="/app" className="hover:text-ink-700">工作台</Link>
            ) : (
              <>
                <Link href="/login" className="hover:text-ink-700">登录</Link>
                <Link href="/register" className="hover:text-ink-700">注册</Link>
              </>
            )}
            <span>本地优先 · 数据在 SQLite</span>
            <span>© 2026 灵境</span>
          </div>
        </div>
      </footer>
    </div>
  );
}

function HeroWorkbench() {
  return (
    <div className="relative mx-auto mt-16 max-w-6xl animate-riseIn" style={{ animationDelay: '160ms' }}>
      <div className="absolute -inset-x-8 -top-10 h-40 rounded-full bg-white/40 blur-3xl" aria-hidden />
      <div className="glass relative rounded-[1.7rem] p-2.5 shadow-lift">
        <div className="overflow-hidden rounded-[1.35rem] bg-[#fdfdfc]">
          <div className="flex items-center justify-between border-b border-ink-900/[0.06] px-4 py-3">
            <div className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-[#e3e2e0]" />
              <span className="h-2.5 w-2.5 rounded-full bg-[#e3e2e0]" />
              <span className="h-2.5 w-2.5 rounded-full bg-[#e3e2e0]" />
            </div>
            <div className="hidden items-center gap-2 text-[10.5px] text-ink-500 sm:flex">
              <span className="rounded-full bg-ink-900/[0.04] px-2.5 py-1">夜巡人</span>
              <span>/</span>
              <span>第 4 章 · 一包灯油</span>
            </div>
            <div className="flex items-center gap-1.5 text-[10px] text-ink-500">
              <Clock3 size={11} />
              自动保存
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-[170px_1fr_230px]">
            <div className="hidden border-r border-ink-900/[0.06] p-3.5 md:block">
              {[
                ['1', '更鼓失声', '定稿'],
                ['2', '灯下无人', '定稿'],
                ['3', '第七盏灯', '定稿'],
                ['4', '一包灯油', '初稿'],
                ['5', '城门旧契', '待写'],
                ['6', '灯芯背面', '待写'],
              ].map(([n, title, state], i) => (
                <div
                  key={n}
                  className={`mb-1 flex items-center gap-2 rounded-lg px-2 py-2 text-[10.5px] ${
                    i === 3 ? 'bg-ink-900/[0.05] text-ink-800' : 'text-ink-500'
                  }`}
                >
                  <span className="num w-3 shrink-0 text-[9px] text-ink-300">{n}</span>
                  <span className="flex-1 truncate">{title}</span>
                  <span className={`h-1 w-1 rounded-full ${state === '定稿' ? 'bg-jade-500' : state === '初稿' ? 'bg-[#c9a14a]' : 'bg-ink-200'}`} />
                </div>
              ))}
              <div className="mt-3 rounded-lg border border-dashed border-ink-900/10 px-2 py-2 text-center text-[9.5px] text-ink-300">
                + 新增章节
              </div>
            </div>

            <div className="px-6 py-7 sm:px-10">
              <div className="mb-5 flex items-center gap-2 text-[10px] text-ink-500">
                <span className="h-1 w-1 rounded-full bg-seal-400" />
                草稿 · AI 初稿待审
              </div>
              <p className="text-[19px] font-light tracking-tight text-ink-900">第 4 章 · 一包灯油</p>
              <div className="mt-5 max-w-[560px] text-[12.5px] leading-[2.05] text-ink-600">
                <p className="mb-3.5">西市西头的灯油铺，已经关了整整三个月。</p>
                <p className="mb-3.5">老周把一包用油纸裹着的灯芯放在桌上，纸角还沾着泥：“从井口捞出来的。整整一包，全是掺了星灰的灯芯。守井的人跑了，只留下一副锁，锁上刻着巡夜司的火漆。”</p>
                <p className="mb-3.5">陈灯没有碰那包灯芯。他伸手按在铜灯上，指节一寸寸收紧。</p>
                <p className="mb-3.5">“要现在点？”老周明白他要做什么，“照影术折寿，一次三个月。”</p>
                <p>
                  “三个月换师父最后一句真话，值。”<span className="ml-0.5 inline-block h-3.5 w-[1px] animate-blink bg-ink-900/50 align-middle" />
                </p>
              </div>
              <div className="mt-7 flex flex-wrap gap-1.5">
                {['陈灯 · 主角', '老周 · 配角', '巡夜司 · 势力', '掺灰灯芯'].map((tag) => (
                  <span key={tag} className="chip !text-[9.5px]">
                    {tag}
                  </span>
                ))}
              </div>
            </div>

            <div className="hidden border-l border-ink-900/[0.06] bg-[#fbfbfa] p-4 md:block">
              <div className="mb-3 flex items-center justify-between">
                <p className="text-[10px] font-medium uppercase tracking-[0.14em] text-ink-500">按需检索</p>
                <span className="h-1.5 w-1.5 rounded-full bg-jade-400" />
              </div>
              {[
                ['出场人物', '3 张卡', '陈灯 · 老周 · 阿绣'],
                ['关联规则', '5 条', '照影术 · 宵禁 · 巡夜司管辖'],
                ['临近伏笔', '2 条', '掺灰灯芯 · 失声的更鼓'],
                ['前情摘要', '3 章', '已确认并回写'],
              ].map(([title, count, names]) => (
                <div key={title} className="mb-2 rounded-xl bg-white/70 p-2.5 hairline">
                  <div className="flex items-center justify-between">
                    <span className="text-[10.5px] font-medium text-ink-700">{title}</span>
                    <span className="text-[9.5px] text-ink-500">{count}</span>
                  </div>
                  <p className="mt-1 text-[9px] leading-relaxed text-ink-500">{names}</p>
                </div>
              ))}
              <div className="mt-3 rounded-xl bg-ink-900 p-3 text-white">
                <div className="flex items-center justify-between text-[9px] text-white/50">
                  <span>上下文预算</span>
                  <span className="num">9,840 tokens</span>
                </div>
                <div className="mt-2 h-1 overflow-hidden rounded-full bg-white/15">
                  <div className="h-full w-[62%] rounded-full bg-white/70" />
                </div>
                <p className="mt-2 text-[9px] leading-relaxed text-white/60">已省略 12 个无关文件。只带真正相关的信息。</p>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="absolute -left-6 bottom-16 hidden animate-fadeIn lg:block" style={{ animationDelay: '800ms' }}>
        <div className="glass rounded-2xl px-3.5 py-3 shadow-lift">
          <div className="flex items-center gap-2 text-[10.5px] text-ink-600">
            <ShieldCheck size={13} className="text-seal-500" />
            行为准则硬约束
          </div>
          <p className="mt-1 text-[9.5px] text-ink-500">“绝不滥杀 · 不喝陌生人的酒”</p>
        </div>
      </div>
      <div className="absolute -right-8 top-24 hidden animate-fadeIn lg:block" style={{ animationDelay: '900ms' }}>
        <div className="glass rounded-2xl px-3.5 py-3 shadow-lift">
          <div className="flex items-center gap-2 text-[10.5px] text-ink-600">
            <Database size={13} className="text-jade-500" />
            记忆已回写
          </div>
          <p className="mt-1 text-[9.5px] text-ink-500">时间线 +1 · 人物状态 +2</p>
        </div>
      </div>
    </div>
  );
}

function FeatureLarge() {
  return (
    <div className="card relative overflow-hidden p-6 lg:col-span-2">
      <div className="flex flex-col gap-6 sm:flex-row sm:items-start">
        <div className="flex-1">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-ink-900 text-white">
            <Database size={18} strokeWidth={1.7} />
          </div>
          <p className="mt-5 text-[16px] font-medium tracking-tight text-ink-900">外置记忆库</p>
          <p className="mt-2 max-w-sm text-[12.5px] leading-[1.8] text-ink-500">
            人物档案、世界观规则、时间线、伏笔清单四个独立文件域。角色状态变化追加而不覆盖历史，新增设定先做冲突检测。
          </p>
          <p className="mt-4 text-[10.5px] font-medium uppercase tracking-[0.14em] text-ink-500">按需检索 · 自动回写</p>
        </div>
        <div className="grid w-full max-w-[260px] grid-cols-2 gap-2">
          {[
            { title: '人物档案', count: '6 张卡', icon: Database },
            { title: '世界规则', count: '12 条', icon: Layers },
            { title: '时间线', count: '8 事件', icon: Clock3 },
            { title: '伏笔清单', count: '4 条', icon: GitBranch },
          ].map((item) => (
            <div key={item.title} className="rounded-xl bg-white/70 p-3 hairline">
              <item.icon size={13} className="text-ink-500" />
              <p className="mt-2.5 text-[11px] font-medium text-ink-800">{item.title}</p>
              <p className="mt-0.5 text-[9.5px] text-ink-500">{item.count}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function FeatureLargeRight() {
  return (
    <div className="card relative overflow-hidden p-6 lg:col-span-1">
      <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-ink-900 text-white">
        <Smartphone size={18} strokeWidth={1.7} />
      </div>
      <p className="mt-5 text-[15px] font-medium tracking-tight text-ink-900">三端同一本书</p>
      <p className="mt-2 text-[12.5px] leading-[1.8] text-ink-500">
        Web 重度写作，移动端审稿与看数据，桌面端本地 SQLite。记忆库只有一份，不会多端割裂。
      </p>
      <div className="mt-5 rounded-xl bg-ink-900/[0.03] p-3 text-[10.5px] leading-relaxed text-ink-500">
        “随身审阅：看 AI 初稿，一键通过或打回。”
      </div>
    </div>
  );
}

function FeatureCard({
  icon: Icon,
  title,
  body,
  tag,
}: {
  icon: typeof Layers;
  title: string;
  body: string;
  tag: string;
}) {
  return (
    <div className="card p-6">
      <div className="flex items-start justify-between">
        <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-ink-900/[0.05] text-ink-700">
          <Icon size={17} strokeWidth={1.7} />
        </div>
        <span className="chip">{tag}</span>
      </div>
      <p className="mt-4 text-[14.5px] font-medium tracking-tight text-ink-900">{title}</p>
      <p className="mt-2 text-[12px] leading-[1.8] text-ink-500">{body}</p>
    </div>
  );
}
