import type { ProbeStatus } from './types';

/** 模型可用性三态：已验证 / 未验证 / 失败，供选择器与列表统一展示 */
export type ModelAvailability = 'verified' | 'unverified' | 'failed';

export function modelAvailability(m: { probe_status?: ProbeStatus | string | null }): ModelAvailability {
  if (m.probe_status === 'ok') return 'verified';
  if (m.probe_status === 'failed') return 'failed';
  return 'unverified';
}

export function availabilityLabel(a: ModelAvailability): string {
  if (a === 'verified') return '已验证';
  if (a === 'failed') return '失败';
  return '未验证';
}

/** 选择器里的短标记：已验证不打扰，未验证/失败给轻提示 */
export function availabilityHint(m: {
  probe_status?: ProbeStatus | string | null;
  probe_error?: string | null;
}): string | undefined {
  const a = modelAvailability(m);
  if (a === 'verified') return undefined;
  if (a === 'failed') return `上次探测失败${m.probe_error ? `：${String(m.probe_error).slice(0, 60)}` : ''}`;
  return '未验证可用性';
}
