import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getCurrentUser } from '@/lib/auth';
import { LoginForm } from '@/components/auth/AuthForms';
import { Logo } from '@/components/Logo';
import { SpatialStage } from '@/components/space/SpatialStage';

export default async function LoginPage() {
  const user = await getCurrentUser();
  if (user) redirect('/app');
  return (
    <div className="space-bg relative flex min-h-screen flex-col">
      <SpatialStage />
      <header className="flex items-center justify-between px-6 py-5">
        <Link href="/">
          <Logo dark />
        </Link>
        <Link href="/register" className="text-[12px] text-white/60 transition hover:text-white">
          没有账号？注册
        </Link>
      </header>
      <div className="flex flex-1 items-center justify-center px-5 pb-16">
        <div className="spatial-enter grid w-full max-w-4xl overflow-hidden rounded-[1.8rem] bg-[#fbfbfa]/95 shadow-[0_24px_70px_-24px_rgba(0,0,0,0.85)] ring-1 ring-white/20 md:grid-cols-[1fr_0.92fr]">
          <div className="p-8 sm:p-11">
            <LoginForm />
          </div>
          <div className="relative hidden overflow-hidden border-l border-ink-900/[0.06] bg-[#f6f5f2] p-11 md:block">
            <div className="absolute -right-16 -top-16 h-64 w-64 rounded-full bg-white/60 blur-2xl" />
            <div className="relative">
              <p className="text-[10.5px] font-medium uppercase tracking-[0.18em] text-ink-400">Memory first</p>
              <blockquote className="mt-6 text-[22px] font-light leading-[1.55] tracking-[-0.02em] text-ink-800">
                “记忆丢失是十二个通病的总根源。
                <br />
                所以它不该留在对话里。”
              </blockquote>
              <div className="stagger mt-8 space-y-3">
                {[
                  ['人物档案', '角色状态追加，不覆盖历史'],
                  ['世界观规则', '已定死与留白分区管理'],
                  ['时间线', '每条事件带章节出处'],
                  ['伏笔清单', '临近回收期主动提醒'],
                ].map(([t, d]) => (
                  <div key={t} className="flex items-start gap-3 border-b border-ink-900/[0.06] pb-3 text-[11.5px]">
                    <span className="mt-1 h-1.5 w-1.5 rounded-full bg-ink-300" />
                    <div>
                      <p className="text-ink-800">{t}</p>
                      <p className="mt-0.5 text-[10.5px] text-ink-400">{d}</p>
                    </div>
                  </div>
                ))}
              </div>
              <p className="mt-7 text-[10.5px] leading-relaxed text-ink-400">
                灵境不在对话上下文里假装记住整本书。它把记忆外置，写前按需取，写后按章回。
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
