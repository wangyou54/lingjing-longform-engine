'use client';

import { useState } from 'react';
import { AlertTriangle, ArrowRightLeft, RefreshCw, X } from 'lucide-react';
import { Select } from '@/components/ui/Select';
import { describeFailure } from '@/lib/ai/failure';
import { availabilityLabel, modelAvailability } from '@/lib/model-availability';

interface ModelOption {
  id: number;
  label: string;
  probe_status?: string | null;
  probe_error?: string | null;
}

interface Props {
  message: string;
  code?: string | null;
  /** 当前可用模型；用于在失败提示里直接换模型，不做自动切换 */
  models?: ModelOption[];
  currentModelId?: number | null;
  /** 用户主动换模型后的重试动作，由调用方决定用哪个模型重新发起 */
  onSwitchModel?: (modelId: number) => void;
  /** 用原模型再试一次 */
  onRetry?: () => void;
  onDismiss?: () => void;
  className?: string;
}

/**
 * 生成失败提示：说明上游错误类型、给中文建议，并提供「换模型重试」入口。
 * 只响应用户主动点击，绝不自动切换模型。
 */
export function ModelFailureNotice({
  message,
  code,
  models = [],
  currentModelId,
  onSwitchModel,
  onRetry,
  onDismiss,
  className,
}: Props) {
  const info = describeFailure(code);
  const alternatives = models.filter((m) => m.id !== currentModelId);
  const [picked, setPicked] = useState<string>(
    String(alternatives[0]?.id ?? currentModelId ?? models[0]?.id ?? '')
  );
  const canSwitch = info.canSwitchModel && alternatives.length > 0 && !!onSwitchModel;

  return (
    <div className={`rounded-xl border border-seal-500/25 bg-seal-50/70 px-3 py-2.5 ${className ?? ''}`}>
      <div className="flex items-start gap-2">
        <AlertTriangle size={14} className="mt-0.5 shrink-0 text-seal-500" />
        <div className="min-w-0 flex-1">
          <p className="text-[11.5px] font-medium text-ink-800">
            <span className="text-seal-600">{info.label}</span>
            <span className="mx-1 text-ink-300">·</span>
            {message}
          </p>
          <p className="mt-0.5 text-[10px] leading-relaxed text-ink-500">{info.hint}</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {canSwitch ? (
              <>
                <Select
                  ariaLabel="换一个模型"
                  value={picked}
                  onChange={setPicked}
                  className="!w-auto !min-w-[170px] !py-1.5 !text-[10.5px]"
                  options={alternatives.map((m) => {
                    const a = modelAvailability(m);
                    return {
                      value: String(m.id),
                      label: m.label,
                      hint: a === 'verified' ? '已验证' : availabilityLabel(a),
                    };
                  })}
                />
                <button
                  type="button"
                  className="btn-primary !py-1.5 !text-[10.5px]"
                  onClick={() => onSwitchModel?.(Number(picked))}
                  disabled={!picked}
                >
                  <ArrowRightLeft size={11} /> 换模型重试
                </button>
              </>
            ) : null}
            {onRetry && info.canRetry ? (
              <button type="button" className="btn-secondary !py-1.5 !text-[10.5px]" onClick={onRetry}>
                <RefreshCw size={11} /> 原模型重试
              </button>
            ) : null}
            {onDismiss ? (
              <button
                type="button"
                className="ml-auto text-[10px] text-ink-400 hover:text-ink-700"
                onClick={onDismiss}
                aria-label="关闭失败提示"
              >
                <X size={12} />
              </button>
            ) : null}
          </div>
          {info.canSwitchModel && !canSwitch ? (
            <p className="mt-1 text-[9.5px] text-ink-400">当前没有其他可用模型可切换，请稍后重试或联系管理员补充模型。</p>
          ) : null}
        </div>
      </div>
    </div>
  );
}
