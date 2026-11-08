import { getDb } from './db';

/** 连续失败达到该次数后自动降级为不可用 */
export const FAILURE_DEGRADE_THRESHOLD = 3;

/** 只有上游可用性问题才计入连续失败；用户中断、内容校验失败等不计 */
const AVAILABILITY_CODES = new Set([
  'AUTH_ERROR',
  'INSUFFICIENT',
  'RATE_LIMIT',
  'PROVIDER_UNAVAILABLE',
  'TIMEOUT',
  'NETWORK',
  'NOT_FOUND',
  'PROVIDER_ERROR',
]);

export function isAvailabilityFailure(code?: string | null): boolean {
  return !!code && AVAILABILITY_CODES.has(code);
}

/**
 * 真实调用失败：累计连续失败次数，并记录最近一次失败原因/时间。
 * 达到阈值时把 probe_status 置为 failed，模型立即从用户可选列表移除，同时在管理端显示失败原因。
 */
export function recordModelFailure(modelId: number, err: unknown): void {
  const code = (err as { code?: string } | undefined)?.code;
  if (!isAvailabilityFailure(code)) return;
  const message = (err instanceof Error ? err.message : '模型调用失败').slice(0, 200);
  try {
    getDb()
      .prepare(
        `UPDATE models SET
           consecutive_failures = consecutive_failures + 1,
           last_failure_at = datetime('now','localtime'),
           last_failure_code = ?,
           last_failure_message = ?,
           probe_status = CASE WHEN consecutive_failures + 1 >= ? THEN 'failed' ELSE probe_status END,
           probe_at = CASE WHEN consecutive_failures + 1 >= ? THEN datetime('now','localtime') ELSE probe_at END,
           probe_error_code = CASE WHEN consecutive_failures + 1 >= ? THEN ? ELSE probe_error_code END,
           probe_error = CASE WHEN consecutive_failures + 1 >= ? THEN ? ELSE probe_error END,
           updated_at = datetime('now','localtime')
         WHERE id = ?`
      )
      .run(code, message, FAILURE_DEGRADE_THRESHOLD, FAILURE_DEGRADE_THRESHOLD, FAILURE_DEGRADE_THRESHOLD, code, FAILURE_DEGRADE_THRESHOLD, message, modelId);
  } catch {
    // 健康度记录失败不能影响主流程
  }
}

/** 真实调用成功：清零连续失败；最近失败记录保留，便于管理员查看历史 */
export function recordModelSuccess(modelId: number): void {
  try {
    getDb().prepare(`UPDATE models SET consecutive_failures = 0 WHERE id = ? AND consecutive_failures <> 0`).run(modelId);
  } catch {
    // 忽略
  }
}
