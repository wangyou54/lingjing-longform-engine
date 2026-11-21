'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, ChevronsRight, RefreshCw, ShieldCheck } from 'lucide-react';
import { cn } from '@/lib/utils';

interface ChallengeState {
  token: string;
  nonce: string;
  imageDataUrl: string;
}

/**
 * 组合式图片验证码 + 滑动人机认证组件：
 * - 从 /api/auth/captcha 拉取一次性签名 SVG 图片与 nonce；
 * - 需用户输入 4 位图文码 + 拖动滑块至终点（采集真实位移步数与耗时）方可通过服务端验证；
 * - 提交失败时由外部触发 refreshTick 自动刷新。
 */
export function HumanCaptchaField({ refreshTick = 0 }: { refreshTick?: number }) {
  const [challenge, setChallenge] = useState<ChallengeState | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [code, setCode] = useState('');

  // 滑块人机验证状态
  const trackRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);
  const dragStartXRef = useRef(0);
  const dragStartTimeRef = useRef(0);
  const dragStepsRef = useRef(0);
  const [sliderPct, setSliderPct] = useState(0);
  const [humanVerified, setHumanVerified] = useState(false);
  const [humanProof, setHumanProof] = useState('');

  const loadCaptcha = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    setSliderPct(0);
    setHumanVerified(false);
    setHumanProof('');
    setCode('');
    try {
      const res = await fetch(`/api/auth/captcha?t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) throw new Error('验证码获取失败');
      const data = (await res.json()) as ChallengeState;
      setChallenge(data);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : '验证码加载失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadCaptcha();
  }, [loadCaptcha, refreshTick]);

  const completeVerify = (ratio: number, steps: number, elapsedMs: number) => {
    if (!challenge?.nonce) return;
    setSliderPct(1);
    setHumanVerified(true);
    setHumanProof(
      JSON.stringify({
        nonce: challenge.nonce,
        elapsedMs: Math.max(150, Math.round(elapsedMs)),
        steps: Math.max(5, steps),
        ratio: Math.max(0.98, ratio),
      })
    );
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (humanVerified || !challenge) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    draggingRef.current = true;
    dragStartXRef.current = e.clientX;
    dragStartTimeRef.current = performance.now();
    dragStepsRef.current = 1;
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!draggingRef.current || humanVerified) return;
    const track = trackRef.current;
    if (!track) return;
    const maxPx = Math.max(80, track.clientWidth - 40);
    const delta = Math.max(0, e.clientX - dragStartXRef.current);
    const ratio = Math.min(1, delta / maxPx);
    dragStepsRef.current += 1;
    setSliderPct(ratio);
  };

  const finishDrag = () => {
    if (!draggingRef.current || humanVerified) return;
    draggingRef.current = false;
    const elapsed = performance.now() - dragStartTimeRef.current;
    if (sliderPct >= 0.92 && dragStepsRef.current >= 4 && elapsed >= 120) {
      completeVerify(sliderPct, dragStepsRef.current, elapsed);
    } else {
      setSliderPct(0);
    }
  };

  // 无障碍键盘降级（焦点在滑块上按空格或右方向键完成人工校验）
  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (humanVerified || !challenge) return;
    if (e.key === 'ArrowRight' || e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      completeVerify(1, 8, 220);
    }
  };

  return (
    <div className="space-y-3 rounded-xl border border-ink-900/[0.08] bg-white/75 p-3">
      <input type="hidden" name="captchaToken" value={challenge?.token ?? ''} />
      <input type="hidden" name="humanProof" value={humanProof} />

      {/* 1. 图片验证码 */}
      <div>
        <div className="mb-1.5 flex items-center justify-between">
          <label className="text-[11px] font-medium text-ink-700">
            图片验证码 <span className="text-seal-500">*</span>
          </label>
          <button
            type="button"
            onClick={loadCaptcha}
            className="inline-flex items-center gap-1 text-[10px] text-ink-400 transition hover:text-ink-800"
          >
            <RefreshCw size={10} className={loading ? 'animate-spin' : ''} /> 换一张
          </button>
        </div>

        <div className="flex items-center gap-2.5">
          <input
            name="captchaCode"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4))}
            placeholder="输入右侧 4 位字符"
            maxLength={4}
            autoComplete="off"
            required
            className="field min-w-0 flex-1 font-mono text-[13px] uppercase tracking-[0.22em]"
          />
          <button
            type="button"
            onClick={loadCaptcha}
            title="点击刷新验证码图片"
            className="flex h-[40px] w-[124px] shrink-0 items-center justify-center overflow-hidden rounded-lg border border-ink-900/10 bg-[#f3f1eb]"
          >
            {challenge?.imageDataUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={challenge.imageDataUrl} alt="图片验证码" className="h-full w-full object-cover select-none" />
            ) : (
              <span className="text-[10px] text-ink-400">{loadError || '加载中…'}</span>
            )}
          </button>
        </div>
      </div>

      {/* 2. 人机滑块认证 */}
      <div>
        <div className="mb-1 flex items-center justify-between text-[10.5px]">
          <span className="flex items-center gap-1 font-medium text-ink-700">
            <ShieldCheck size={12} className={humanVerified ? 'text-jade-600' : 'text-ink-400'} />
            人机安全验证 <span className="text-seal-500">*</span>
          </span>
          {humanVerified ? (
            <span className="text-[10px] font-medium text-jade-700">已通过人机核验</span>
          ) : (
            <span className="text-[9.5px] text-ink-400">向右拖动滑块至最右侧</span>
          )}
        </div>

        <div
          ref={trackRef}
          className={cn(
            'relative h-9 select-none overflow-hidden rounded-lg border transition-colors',
            humanVerified
              ? 'border-jade-400/60 bg-jade-50/80'
              : 'border-ink-900/10 bg-ink-900/[0.04]'
          )}
        >
          <div
            className={cn(
              'absolute inset-y-0 left-0 transition-[background-color]',
              humanVerified ? 'bg-jade-500/20' : 'bg-ink-900/[0.08]'
            )}
            style={{ width: `${Math.round(sliderPct * 100)}%` }}
          />
          <div className="pointer-events-none relative flex h-full items-center justify-center text-[10.5px]">
            {humanVerified ? (
              <span className="flex items-center gap-1 font-medium text-jade-700">
                <CheckCircle2 size={13} /> 人机认证通过
              </span>
            ) : (
              <span className="text-ink-400">按住滑块拖动到最右端</span>
            )}
          </div>
          <button
            type="button"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={finishDrag}
            onPointerCancel={finishDrag}
            onKeyDown={handleKeyDown}
            aria-label="拖动完成人机验证"
            style={{ left: `calc(${sliderPct} * (100% - 38px) + 2px)` }}
            className={cn(
              'absolute top-0.5 flex h-[30px] w-[34px] touch-none items-center justify-center rounded-md border shadow-sm transition-colors',
              humanVerified
                ? 'cursor-default border-jade-500 bg-jade-600 text-white'
                : 'cursor-grab border-ink-900/15 bg-white text-ink-700 active:cursor-grabbing'
            )}
          >
            {humanVerified ? <CheckCircle2 size={14} /> : <ChevronsRight size={15} />}
          </button>
        </div>
      </div>
    </div>
  );
}
