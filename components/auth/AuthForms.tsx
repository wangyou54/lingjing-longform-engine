'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { ArrowRight, ArrowLeft, Loader2, Eye, EyeOff } from 'lucide-react';
import { loginAction, registerAction, loginDemoAction } from '@/lib/actions/auth';
import { LogoMark } from '@/components/Logo';

export function LoginForm() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState('');
  const [pending, startTransition] = useTransition();
  const router = useRouter();

  return (
    <div>
      <h1 className="text-[27px] font-light tracking-[-0.03em] text-ink-900">欢迎回来。</h1>
      <p className="mt-2 text-[12.5px] text-ink-500">记忆库里的角色，还在等你写完这一章。</p>

      <form
        className="mt-7 space-y-4"
        action={(fd) => {
          startTransition(async () => {
            const res = await loginAction(String(fd.get('email') || ''), String(fd.get('password') || ''));
            if (res && !res.ok) setError(res.error || '登录失败');
          });
        }}
      >
        <div>
          <label className="label">邮箱</label>
          <input name="email" type="email" className="field" placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </div>
        <div>
          <label className="label">密码</label>
          <div className="relative">
            <input
              name="password"
              type={show ? 'text' : 'password'}
              className="field pr-10"
              placeholder="至少 6 位"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
            <button type="button" onClick={() => setShow(!show)} className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-ink-400 hover:text-ink-700" aria-label="显示密码">
              {show ? <EyeOff size={14} /> : <Eye size={14} />}
            </button>
          </div>
        </div>
        {error && <p className="rounded-xl bg-seal-50 px-3 py-2 text-[11.5px] text-seal-600">{error}</p>}
        <button className="btn-primary w-full !py-3" disabled={pending}>
          {pending ? <Loader2 size={15} className="animate-spin" /> : null}
          登录并继续写作
        </button>
      </form>

      <div className="mt-4 flex items-center justify-between text-[11.5px]">
        <Link href="/register" className="text-ink-500 underline-offset-4 hover:text-ink-900 hover:underline">
          还没有账号？注册
        </Link>
        <Link href="/" className="flex items-center gap-1 text-ink-400 hover:text-ink-700">
          <ArrowLeft size={11} /> 返回首页
        </Link>
      </div>

      <div className="mt-8 rounded-2xl bg-white/55 p-4 hairline">
        <p className="text-[10.5px] font-medium uppercase tracking-[0.14em] text-ink-400">Demo account</p>
        <p className="mt-2 text-[11.5px] leading-relaxed text-ink-500">
          演示账号 <span className="text-ink-800">demo@lingjing.ai</span> · 密码 <span className="text-ink-800">demo1234</span>
          <br />
          内含一本已写到第 4 章的《雾隐长安》，记忆库完整。
        </p>
        <button
          type="button"
          onClick={() => {
            setEmail('demo@lingjing.ai');
            setPassword('demo1234');
          }}
          className="mt-3 text-[11px] font-medium text-ink-700 underline decoration-ink-300 underline-offset-4 hover:text-ink-900"
        >
          填入演示账号
        </button>
      </div>
    </div>
  );
}

export function RegisterForm() {
  const [error, setError] = useState('');
  const [pending, startTransition] = useTransition();

  return (
    <div>
      <h1 className="text-[27px] font-light tracking-[-0.03em] text-ink-900">从一句梗概开始。</h1>
      <p className="mt-2 text-[12.5px] text-ink-500">注册即赠 8000 积分，先完整跑通一章。</p>

      <form
        className="mt-7 space-y-4"
        action={(fd) => {
          startTransition(async () => {
            const res = await registerAction(
              String(fd.get('name') || ''),
              String(fd.get('email') || ''),
              String(fd.get('password') || '')
            );
            if (res && !res.ok) setError(res.error || '注册失败');
          });
        }}
      >
        <div>
          <label className="label">昵称</label>
          <input name="name" className="field" placeholder="你希望被怎么称呼" required maxLength={20} />
        </div>
        <div>
          <label className="label">邮箱</label>
          <input name="email" type="email" className="field" placeholder="you@example.com" required />
        </div>
        <div>
          <label className="label">密码</label>
          <input name="password" type="password" className="field" placeholder="至少 6 位" required minLength={6} />
        </div>
        {error && <p className="rounded-xl bg-seal-50 px-3 py-2 text-[11.5px] text-seal-600">{error}</p>}
        <button className="btn-primary w-full !py-3" disabled={pending}>
          {pending ? <Loader2 size={15} className="animate-spin" /> : null}
          创建账号 <ArrowRight size={14} />
        </button>
      </form>

      <p className="mt-4 text-[11.5px] text-ink-500">
        已有账号？{' '}
        <Link href="/login" className="text-ink-900 underline decoration-ink-300 underline-offset-4">
          直接登录
        </Link>
      </p>
      <p className="mt-6 text-[10.5px] leading-relaxed text-ink-400">
        本版本为本地个人版：数据保存在本机 SQLite。模型与密钥由运营后台统一配置，作者端不显示 Key；未配置 Key 时 AI 功能会明确报错。
      </p>
    </div>
  );
}

export function DemoEnterButton() {
  const [pending, startTransition] = useTransition();
  return (
    <button
      onClick={() => startTransition(async () => { await loginDemoAction(); })}
      className="btn-secondary w-full !py-2.5"
      disabled={pending}
    >
      {pending ? <Loader2 size={14} className="animate-spin" /> : <LogoMark className="!h-4 !w-4" />}
      直接进入演示工作台
    </button>
  );
}
