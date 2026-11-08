import { getDb } from './db';
import { getModelById } from './billing';
import { probeTextModel } from './ai/gateway';
import type { ModelConfig, ProbeStatus } from './types';

/** 单次批量探测的并发上限：避免一次向多家上游打出几十个请求 */
export const PROBE_CONCURRENCY = 3;
/** 单次批量最多探测的模型数，防止误点全量后长时间占住服务 */
export const PROBE_BATCH_LIMIT = 40;

export interface ModelProbeResult {
  modelId: number;
  label: string;
  kind: string;
  /** skipped 表示该类型不适用最小请求探测（如图像模型） */
  status: ProbeStatus | 'skipped';
  ok: boolean;
  code: string;
  message: string;
  latencyMs: number;
  at: string;
}

function localNow(): string {
  const row = getDb().prepare(`SELECT datetime('now','localtime') AS t`).get() as { t: string } | undefined;
  return row?.t ?? '';
}

function persistProbe(modelId: number, ok: boolean, latencyMs: number, code: string, message: string) {
  getDb()
    .prepare(
      `UPDATE models
       SET probe_status = ?, probe_at = datetime('now','localtime'), probe_latency_ms = ?,
           probe_error_code = ?, probe_error = ?, updated_at = datetime('now','localtime')
       WHERE id = ?`
    )
    .run(ok ? 'ok' : 'failed', Math.max(0, Math.round(latencyMs)), ok ? '' : code, ok ? '' : message.slice(0, 200), modelId);
}

function skippedResult(model: ModelConfig, message: string): ModelProbeResult {
  return {
    modelId: model.id,
    label: model.label,
    kind: model.kind,
    status: 'skipped',
    ok: false,
    code: 'PROBE_UNSUPPORTED',
    message,
    latencyMs: 0,
    at: localNow(),
  };
}

/**
 * 探测单个模型：只有文本模型走「最小补全」，图像/不支持类型不探测，避免产生出图费用。
 * 结果会落库到 models.probe_*，失败不抛异常，统一用返回值表达，便于批量汇总。
 */
export async function probeModel(modelId: number, opts: { timeoutMs?: number } = {}): Promise<ModelProbeResult> {
  const model = getModelById(modelId);
  if (!model) {
    return {
      modelId,
      label: `#${modelId}`,
      kind: '',
      status: 'failed',
      ok: false,
      code: 'MODEL_NOT_FOUND',
      message: '模型不存在或已被删除',
      latencyMs: 0,
      at: localNow(),
    };
  }
  if (model.kind !== 'text') {
    return skippedResult(model, '图像 / 不支持类型不发送最小补全请求，避免产生出图费用；请用一次真实生成验证');
  }

  const upstream = await probeTextModel(model, opts.timeoutMs);
  const code = upstream.ok ? 'OK' : upstream.errorCode || 'PROVIDER_ERROR';
  const message = upstream.ok ? '模型可用' : upstream.errorMessage || '探测失败';
  persistProbe(model.id, upstream.ok, upstream.latencyMs, code, message);

  return {
    modelId: model.id,
    label: model.label,
    kind: model.kind,
    status: upstream.ok ? 'ok' : 'failed',
    ok: upstream.ok,
    code,
    message,
    latencyMs: upstream.latencyMs,
    at: localNow(),
  };
}

/** 批量探测：限制并发与总量，返回顺序与传入顺序一致 */
export async function probeModels(
  modelIds: number[],
  opts: { timeoutMs?: number; concurrency?: number } = {}
): Promise<ModelProbeResult[]> {
  const ids = Array.from(new Set(modelIds.filter((id) => Number.isFinite(id) && id > 0))).slice(0, PROBE_BATCH_LIMIT);
  const results: ModelProbeResult[] = new Array(ids.length);
  const concurrency = Math.max(1, Math.min(opts.concurrency ?? PROBE_CONCURRENCY, 6));
  let cursor = 0;

  const worker = async () => {
    while (true) {
      const i = cursor;
      cursor += 1;
      if (i >= ids.length) return;
      results[i] = await probeModel(ids[i], { timeoutMs: opts.timeoutMs });
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, ids.length) }, () => worker()));
  return results;
}

/** 批量探测候选：已启用的文本模型；没有 Key 的也会返回失败状态（NO_KEY），便于管理员定位 */
export function listProbeCandidates(): ModelConfig[] {
  return getDb()
    .prepare(`SELECT * FROM models WHERE kind = 'text' AND status = 'active' AND enabled = 1 ORDER BY id`)
    .all() as ModelConfig[];
}
