'use client';

import Link from 'next/link';
import { Cpu, Settings2 } from 'lucide-react';
import { Select } from '@/components/ui/Select';
import { setPreferredModel } from '@/lib/actions/prep';
import type { ModelConfig } from '@/lib/types';

export const AI_MODEL_KEY = 'lj_ai_model';
export const AI_IMAGE_MODEL_KEY = 'lj_ai_image_model';

/** 默认模型顺序：用户上次选择 → 作品锁定 → 全局默认 → 第一个可用 */
export function resolveDefaultModel(
  models: ModelConfig[],
  preferredModelId?: number | null,
  lockedModel?: string | null
): number | null {
  if (!models.length) return null;
  if (preferredModelId && models.some((m) => m.id === preferredModelId)) return preferredModelId;
  const locked = models.find((m) => String(m.id) === String(lockedModel));
  if (locked) return locked.id;
  const def = models.find((m) => m.is_default === 1);
  return def?.id ?? models[0].id;
}

/** 读取浏览器里记住的模型，仅作为首屏兜底；以服务端偏好为准 */
export function readLocalModel(kind: 'text' | 'image' = 'text'): number | null {
  if (typeof window === 'undefined') return null;
  const n = Number(window.localStorage.getItem(kind === 'image' ? AI_IMAGE_MODEL_KEY : AI_MODEL_KEY));
  return Number.isFinite(n) && n > 0 ? n : null;
}

interface Props {
  models: ModelConfig[];
  value: number | null;
  onChange: (modelId: number) => void;
  label?: string;
  disabled?: boolean;
  compact?: boolean;
  className?: string;
  /** 文本任务只列文本模型，封面只列图像模型 */
  kind?: 'text' | 'image';
}

/**
 * 所有 AI 生成入口共用的模型选择器。
 * 只展示调用方传入的已启用、已定价模型，无模型时给引导态而不是报错。
 */
export function AiModelPicker({ models, value, onChange, label = '生成模型', disabled, compact, className, kind = 'text' }: Props) {
  const isImage = kind === 'image';
  if (!models.length) {
    return (
      <div
        className={
          compact
            ? 'flex items-center gap-1.5 rounded-full bg-amber-50 px-3 py-1.5 text-[10.5px] text-amber-700'
            : 'flex flex-wrap items-center gap-2 rounded-xl border border-amber-200/60 bg-amber-50/70 px-3 py-2.5 text-[11.5px] text-amber-700'
        }
      >
        <Settings2 size={13} className="shrink-0" />
        <span>{isImage ? '管理员尚未配置可用的图像模型' : '管理员尚未配置可用的文本模型'}</span>
        <Link href="/app/billing" className="inline-flex items-center gap-1 underline underline-offset-2 hover:text-amber-900">
          前往计费页查看
        </Link>
      </div>
    );
  }

  const current = value && models.some((m) => m.id === value) ? String(value) : '';
  return (
    <div className={className ?? 'flex min-w-0 items-center gap-2'}>
      <span className={compact ? 'shrink-0 text-[10.5px] text-ink-400' : 'shrink-0 text-[11px] text-ink-400'}>
        {compact ? <Cpu size={12} className="inline" /> : label}
      </span>
      <Select
        value={current}
        onChange={(v) => {
          const id = Number(v);
          onChange(id);
          if (typeof window !== 'undefined') {
            window.localStorage.setItem(isImage ? AI_IMAGE_MODEL_KEY : AI_MODEL_KEY, String(id));
          }
          // 图像模型偏好只记在本地，避免覆盖用户默认的文本模型
          if (!isImage) void setPreferredModel(id);
        }}
        options={models.map((m) => ({
          value: String(m.id),
          label: m.label,
          group: m.group_name || undefined,
          hint: m.whitelist_only ? '仅会员' : undefined,
        }))}
        placeholder={isImage ? '选择图像模型' : '选择模型'}
        disabled={disabled}
        variant={compact ? 'ghost' : 'field'}
        className={compact ? '!w-auto min-w-[120px]' : 'min-w-0 flex-1'}
        ariaLabel={isImage ? '选择图像模型' : '选择生成模型'}
        searchable={8}
      />
    </div>
  );
}
