'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { CheckCircle2, Circle, Lock, ShieldCheck, ShieldAlert, SkipForward, Undo2 } from 'lucide-react';
import type { WorkspaceData } from '@/lib/workspace';
import { Badge, Card, SectionHeading } from '@/components/ui/primitives';
import { ConfirmButton } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import {
  approveStageAction,
  confirmGoldenGateAction,
  redoStageAction,
  resetGoldenGateAction,
  skipGoldenGateAction,
} from '@/lib/actions/journey';

/**
 * 慢速创作旅程卡（方案 6.46/6.47）：
 * S0–S8 阶段条 + 黄金三章闸门。只解锁当前阶段；确认/回退都留痕。
 */
export default function JourneyCard({ data }: { data: WorkspaceData }) {
  const { work, journey } = data;
  const router = useRouter();
  const { toast } = useToast();
  const [pending, start] = useTransition();
  const [skipReason, setSkipReason] = useState('');
  const isOwner = data.workRole === 'owner';
  const stages = journey.stages;
  const current = stages.find((s) => s.current);
  const golden = journey.golden;

  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, okMsg: string) =>
    start(async () => {
      const res = await fn();
      if (!res.ok) toast(res.error || '操作失败', 'error');
      else {
        toast(okMsg, 'success');
        router.refresh();
      }
    });

  const approveCurrent = () => {
    if (!current) return;
    const nextLabel = stages[(stages.findIndex((s) => s.stage === current.stage) + 1) % stages.length]?.label ?? '下一阶段';
    run(() => approveStageAction(work.id, current.stage), `已进入「${nextLabel}」`);
  };

  const redoTo = (stage: string) => run(() => redoStageAction(work.id, stage), '已回退，可重新推进');

  return (
    <Card className="p-5">
      <SectionHeading
        title="创作旅程"
        desc="慢速分阶段推进：确认一步，解锁一步（方案 V4.7 · 6.46）"
        action={current ? <Badge tone="ink">当前：{current.label}</Badge> : null}
      />

      <div className="flex flex-wrap items-stretch gap-1.5">
        {stages.map((s, i) => {
          const tone = s.current
            ? 'bg-indigo-600 text-white border-indigo-600'
            : s.approved || s.done
              ? 'bg-jade-50 text-jade-700 border-jade-200'
              : s.locked
                ? 'bg-ink-900/[0.03] text-ink-400 border-ink-900/10'
                : 'bg-white text-ink-600 border-ink-900/15';
          return (
            <div key={s.stage} className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={!isOwner || pending}
                title={`${s.stage} ${s.label}｜${s.goal}｜${s.evidence}`}
                onClick={() => {
                  if (!s.current) {
                    if (isOwner && !s.locked && !s.current) redoTo(s.stage);
                    return;
                  }
                  if (s.done) approveCurrent();
                  else toast(`「${s.label}」还未完成：${s.evidence}`, 'error');
                }}
                className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition ${tone} ${
                  isOwner && (s.current || (!s.locked && !s.done)) ? 'cursor-pointer hover:brightness-105' : 'cursor-default'
                }`}
              >
                {s.current ? (
                  <span className="font-semibold">{s.stage}</span>
                ) : s.approved || s.done ? (
                  <CheckCircle2 size={12} />
                ) : s.locked ? (
                  <Lock size={11} />
                ) : (
                  <Circle size={11} />
                )}
                <span>{s.label}</span>
              </button>
              {i < stages.length - 1 && <span className="text-ink-300">›</span>}
            </div>
          );
        })}
      </div>

      {current && (
        <div className="mt-3 rounded-lg border border-ink-900/10 bg-ink-900/[0.03] px-3 py-2 text-xs text-ink-600">
          <div className="font-medium text-ink-800">
            {current.stage} · {current.label}：{current.goal}
          </div>
          <div className="mt-0.5">{current.done ? '✅ 数据已满足，可确认放行' : `⏳ ${current.evidence}`}</div>
          {isOwner && (
            <div className="mt-2 flex items-center gap-2">
              <button
                type="button"
                disabled={pending || !current.done}
                onClick={approveCurrent}
                className="rounded-md bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                确认进入下一步
              </button>
              {!current.done && <span className="text-[11px] text-ink-400">完成上一步后才能确认</span>}
              {pending && <span className="text-[11px] text-ink-400">处理中…</span>}
            </div>
          )}
        </div>
      )}

      {journey.approvals.length > 0 && (
        <div className="mt-2 text-[11px] text-ink-400">
          最近确认：{journey.approvals[0].stage} · {journey.approvals[0].decision === 'approve' ? '通过' : '重做'} · {journey.approvals[0].note || '无备注'}
        </div>
      )}

      {/* 黄金三章闸门 */}
      <div
        className={`mt-4 rounded-lg border p-3 ${
          golden.gate.status === 'passed'
            ? 'border-jade-200 bg-jade-50/60'
            : golden.gate.status === 'skipped'
              ? 'border-ink-900/10 bg-ink-900/[0.03]'
              : 'border-amber-200 bg-[#fbf3e4]/40'
        }`}
      >
        <div className="flex items-center gap-2 text-sm font-medium text-ink-800">
          {golden.gate.status === 'passed' ? (
            <ShieldCheck size={15} className="text-jade-600" />
          ) : golden.gate.status === 'skipped' ? (
            <SkipForward size={15} className="text-ink-400" />
          ) : (
            <ShieldAlert size={15} className="text-amber-600" />
          )}
          黄金三章闸门
          <Badge tone={golden.gate.status === 'passed' ? 'green' : golden.gate.status === 'skipped' ? 'default' : 'amber'}>
            {golden.gate.status === 'passed' ? '已通过' : golden.gate.status === 'skipped' ? '已关闭' : '待确认'}
          </Badge>
        </div>
        <div className="mt-2 space-y-1 text-xs text-ink-600">
          {golden.checks.map((c) => (
            <div key={c.idx} className="flex items-start gap-1.5">
              {c.pass ? (
                <CheckCircle2 size={13} className="mt-0.5 shrink-0 text-jade-600" />
              ) : (
                <Circle size={13} className="mt-0.5 shrink-0 text-amber-500" />
              )}
              <span>
                第 {c.idx} 章「{c.title}」：{c.detail}
              </span>
            </div>
          ))}
        </div>
        {isOwner && (
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            {golden.gate.status === 'pending' && (
              <>
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => run(() => confirmGoldenGateAction(work.id), '黄金三章已确认，可开启批量连载')}
                  className="rounded-md bg-jade-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-jade-700 disabled:opacity-50"
                >
                  三章复盘确认
                </button>
                <input
                  value={skipReason}
                  onChange={(e) => setSkipReason(e.target.value)}
                  placeholder="关闭检查需填原因（留痕）"
                  className="w-44 rounded-md border border-ink-900/15 bg-white px-2 py-1.5 text-xs"
                />
                {skipReason.trim() && (
                  <ConfirmButton
                    confirmText="关闭后批量连载不再受前三章限制，确认？"
                    onConfirm={() => run(() => skipGoldenGateAction(work.id, skipReason), '黄金三章检查已关闭')}
                    className="rounded-md border border-ink-900/15 bg-white px-3 py-1.5 text-xs text-ink-600 hover:bg-ink-900/[0.04]"
                  >
                    关闭检查
                  </ConfirmButton>
                )}
              </>
            )}
            {golden.gate.status !== 'pending' && (
              <ConfirmButton
                confirmText="重置后前三章需重新确认，继续？"
                onConfirm={() => run(() => resetGoldenGateAction(work.id), '闸门已重置')}
                className="inline-flex items-center gap-1 rounded-md border border-ink-900/15 bg-white px-3 py-1.5 text-xs text-ink-600 hover:bg-ink-900/[0.04]"
              >
                <Undo2 size={12} />
                重置闸门重新验收
              </ConfirmButton>
            )}
            {golden.gate.status === 'pending' && !golden.allPass && (
              <span className="text-[11px] text-amber-700">未通过前，批量连载入口会被拦截（单章生成不受影响）</span>
            )}
          </div>
        )}
      </div>
    </Card>
  );
}
