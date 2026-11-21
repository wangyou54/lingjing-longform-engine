import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getCurrentUser } from '@/lib/auth';
import { RegisterForm } from '@/components/auth/AuthForms';
import { Logo } from '@/components/Logo';
import { SpatialStage } from '@/components/space/SpatialStage';

export default async function RegisterPage() {
  const user = await getCurrentUser();
  if (user) redirect('/app');
  return (
    <div className="space-bg relative flex min-h-screen flex-col">
      <SpatialStage />
      <header className="flex items-center justify-between px-6 py-5">
        <Link href="/">
          <Logo dark />
        </Link>
        <Link href="/login" className="text-[12px] text-white/60 transition hover:text-white">
          已有账号？登录
        </Link>
      </header>
      <div className="flex flex-1 items-center justify-center px-5 pb-16">
        <div className="spatial-enter grid w-full max-w-4xl overflow-hidden rounded-[1.8rem] bg-[#fbfbfa]/95 shadow-[0_24px_70px_-24px_rgba(0,0,0,0.85)] ring-1 ring-white/20 md:grid-cols-[1fr_0.92fr]">
          <div className="p-8 sm:p-11">
            <RegisterForm />
          </div>
          <div className="relative hidden overflow-hidden border-l border-ink-900/[0.06] bg-[#f6f5f2] p-11 md:block">
            <div className="absolute -bottom-20 -left-16 h-64 w-64 rounded-full bg-white/60 blur-2xl" />
            <div className="relative flex h-full flex-col justify-center">
              <p className="text-[10.5px] font-medium uppercase tracking-[0.18em] text-ink-400">What you get</p>
              <p className="mt-5 text-[22px] font-light leading-[1.55] tracking-[-0.02em] text-ink-800">
                不是帮你写一段，
                <br />
                是陪你写到完结。
              </p>
              <div className="stagger mt-8 space-y-4">
                {[
                  ['开书向导', '世界观、人物卡、力量体系、风格样本'],
                  ['正文六步循环', '按需检索 → 生成 → 人工改 → 回写'],
                  ['质量防线', '十二通病面板与卷级一致性审查'],
                  ['续写中心', '逆向拆解旧稿，五维验收续写'],
                ].map(([t, d], i) => (
                  <div key={t} className="flex gap-3">
                    <span className="num mt-0.5 text-[10px] text-ink-300">0{i + 1}</span>
                    <div>
                      <p className="text-[12px] text-ink-800">{t}</p>
                      <p className="mt-0.5 text-[10.5px] leading-relaxed text-ink-400">{d}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
