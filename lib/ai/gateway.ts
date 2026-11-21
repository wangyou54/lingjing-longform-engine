import { createHash } from 'crypto';
import { getDb } from '../db';
import { decryptSecret, isEncryptedSecret } from '../secrets';
import {
  debitUser,
  ensureModelUsable,
  getModelById,
  getModels,
  getPlanDiscount,
  getTaskPrice,
  getUserSpendableBalance,
  isPromoEligibleModel,
  pickImageModel,
  pickModel,
  refundUser,
} from '../billing';
import {
  cachedCostPoints,
  estimateCost,
  estimateTokens,
  imageTierCostPoints,
  resolveTextPricePoints,
  round3,
} from '../pricing';

interface PoolCharge {
  promoUsed: number;
  subQuotaUsed: number;
  quotaUsed: number;
  pointsUsed: number;
}

function zeroCharge(): PoolCharge {
  return { promoUsed: 0, subQuotaUsed: 0, quotaUsed: 0, pointsUsed: 0 };
}

function addCharge(a: PoolCharge, b: Partial<PoolCharge>): PoolCharge {
  return {
    promoUsed: round3(a.promoUsed + Number(b.promoUsed ?? 0)),
    subQuotaUsed: round3(a.subQuotaUsed + Number(b.subQuotaUsed ?? 0)),
    quotaUsed: round3(a.quotaUsed + Number(b.quotaUsed ?? 0)),
    pointsUsed: round3(a.pointsUsed + Number(b.pointsUsed ?? 0)),
  };
}

function chargeTotal(c: PoolCharge): number {
  return round3(c.promoUsed + c.subQuotaUsed + c.quotaUsed + c.pointsUsed);
}

/** 预扣与实耗差额多退少补：补扣顺着 4 层优先级扣，退差逆着优先退回永久积分池 */
function settleChargeDiff(
  user: User,
  model: ModelConfig,
  charged: PoolCharge,
  estimate: number,
  actualCost: number,
  note: string
): { charged: PoolCharge; finalCost: number } {
  if (user.role === 'admin') return { charged, finalCost: actualCost };
  const diff = round3(actualCost - estimate);
  if (diff > 0.005) {
    try {
      const extra = debitUser(user, diff, `${note} · 用量补扣`, { allowPromo: isPromoEligibleModel(model) });
      return { charged: addCharge(charged, extra), finalCost: actualCost };
    } catch {
      return { charged, finalCost: estimate };
    }
  }
  if (diff < -0.005) {
    let rem = Math.min(round3(-diff), chargeTotal(charged));
    const rPoints = Math.min(rem, charged.pointsUsed);
    rem = round3(rem - rPoints);
    const rQuota = Math.min(rem, charged.quotaUsed);
    rem = round3(rem - rQuota);
    const rSub = Math.min(rem, charged.subQuotaUsed);
    rem = round3(rem - rSub);
    const rPromo = Math.min(rem, charged.promoUsed);
    const refundSum = round3(rPoints + rQuota + rSub + rPromo);
    if (refundSum > 0) {
      refundUser(
        user.id,
        { promoUsed: rPromo, subQuotaUsed: rSub, quotaUsed: rQuota, pointsUsed: rPoints },
        '用量结算 · 退还差额'
      );
      return {
        charged: {
          promoUsed: round3(charged.promoUsed - rPromo),
          subQuotaUsed: round3(charged.subQuotaUsed - rSub),
          quotaUsed: round3(charged.quotaUsed - rQuota),
          pointsUsed: round3(charged.pointsUsed - rPoints),
        },
        finalCost: round3(estimate - refundSum),
      };
    }
  }
  return { charged, finalCost: actualCost };
}
import {
  findTier,
  getTierPreset,
  parseImageTierConfig,
  ratioValue,
  tierDimensions,
  tierLabel,
  tierUpstreamLabel,
  validateImageTierConfig,
  normalizeTierKey,
} from '../image-tiers';
import type { ModelConfig, User } from '../types';
import { AIError } from './error';
import { parseAnthropicStream, parseOpenAIStream } from './streams';
import { safeFetchImage } from '../rankscan/safe-fetch';

export interface GenerateOptions {
  taskKey: string;
  prompt: string;
  user: User;
  module: string;
  workId?: number | null;
  chapterId?: number | null;
  modelId?: number | null;
  expectedOutputTokens?: number;
  maxTokens?: number;
  temperature?: number;
  useCache?: boolean;
  note?: string;
  /** 外部中断信号：客户端断开或用户点停止时，用来中止上游请求并触发退款 */
  signal?: AbortSignal;
  /** 结构化输出校验：在结算前执行，抛错视为生成失败并全额退款 */
  validate?: (content: string) => unknown;
}

export interface GenerateResult {
  content: string;
  modelLabel: string;
  tier: string;
  inputTokens: number;
  outputTokens: number;
  cost: number;
  cacheHit: boolean;
  via: 'api';
  taskKey: string;
  quotaUsed: number;
  pointsUsed: number;
  promoUsed?: number;
  subQuotaUsed?: number;
  /** validate 通过后的结构化结果，避免调用方重复解析 */
  parsed?: unknown;
}

const DEFAULT_BASES: Record<string, string> = {
  deepseek: 'https://api.deepseek.com/v1',
  openai: 'https://api.openai.com/v1',
  qwen: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta/openai',
  anthropic: 'https://api.anthropic.com/v1',
};

const ENV_KEYS: Record<string, string> = {
  deepseek: 'DEEPSEEK_API_KEY',
  openai: 'OPENAI_API_KEY',
  qwen: 'DASHSCOPE_API_KEY',
  gemini: 'GEMINI_API_KEY',
  anthropic: 'ANTHROPIC_API_KEY',
};

/** 供应商没有填 API Base 时使用的内置端点；自定义供应商返回空字符串 */
export function defaultApiBase(provider: string): string {
  return DEFAULT_BASES[provider] || '';
}

/** 内置供应商是否配置了环境变量 Key（自定义供应商没有环境变量兜底） */
export function hasProviderEnvKey(provider: string): boolean {
  const name = ENV_KEYS[provider];
  return !!(name && String(process.env[name] || '').trim());
}

/** 支持多把 Key：换行、逗号、分号分隔，去重后按顺序轮询 */
function parseKeyList(raw: string | null | undefined): string[] {
  const list = (raw || '')
    .split(/[\s,，;；]+/)
    .map((k) => k.trim())
    .filter(Boolean);
  return Array.from(new Set(list));
}

function resolveCredentials(model: ModelConfig) {
  const provider = model.provider;
  // Key 只来自运营后台的模型配置或服务器环境变量，不接受用户端传入。
  // 数据库中的 Key 统一为密文，集中在这里解密，避免各调用点各自处理。
  let fromModel: string | null = model.api_key;
  if (fromModel && isEncryptedSecret(fromModel)) {
    try {
      fromModel = decryptSecret(fromModel);
    } catch (e) {
      throw new AIError(e instanceof Error ? e.message : '模型密钥解密失败', 'KEY_DECRYPT_FAILED');
    }
  } else if (fromModel) {
    // migrateModelKeys 应已处理；保留兜底报错，避免明文 Key 被继续使用
    throw new AIError('模型密钥未加密存储，请在运营后台重新保存该模型的 API Key', 'KEY_NOT_ENCRYPTED');
  }
  const fromEnv = process.env[ENV_KEYS[provider] || ''];
  const base = (model.api_base || DEFAULT_BASES[provider] || '').replace(/\/$/, '');
  return { keys: parseKeyList(fromModel || fromEnv), base, provider };
}

/** 单把 Key 轮询游标：同一进程内均衡使用多把 Key */
let keyCursor = 0;

const RETRYABLE_CODES = new Set(['AUTH_ERROR', 'RATE_LIMIT', 'PROVIDER_UNAVAILABLE', 'NETWORK']);

function isRetryable(err: unknown): boolean {
  return err instanceof AIError && RETRYABLE_CODES.has(err.code);
}

const REQUEST_TIMEOUT_MS = 150000;

/** 把上游 HTTP 状态翻译成用户能看懂的中文错误 */
function httpError(status: number, text: string): AIError {
  const detail = text.replace(/\s+/g, ' ').trim().slice(0, 160);
  // 余额 / 额度类错误常被上游混在 400 / 401 / 403 里返回，单独识别，避免误导成 Key 失效
  const balanceLike = /insufficient\s+(balance|quota|credit)|exceeded\s+your\s+current\s+quota|billing|arrears|余额不足|余额已用尽|欠费|配额不足|额度不足/i.test(
    text
  );
  if (status === 402) {
    return new AIError('模型账户余额或额度不足，请检查供应商账户后重试', 'INSUFFICIENT');
  }
  if (status === 401 || status === 403) {
    if (balanceLike) return new AIError('模型账户余额或额度不足，请检查供应商账户后重试', 'INSUFFICIENT');
    return new AIError('API Key 无效或没有该模型权限，请在设置中检查密钥与账号额度', 'AUTH_ERROR');
  }
  if (status === 404) {
    return new AIError('模型接口不存在，请检查 API Base 与模型 ID 配置', 'NOT_FOUND');
  }
  if (status === 408 || status === 504) {
    return new AIError('模型服务响应超时，请稍后重试或切换模型', 'TIMEOUT');
  }
  if (status === 429) {
    return new AIError('模型服务限流或配额不足，请稍后重试或切换模型', 'RATE_LIMIT');
  }
  if (status >= 500) {
    return new AIError(`模型服务暂不可用（${status}），请稍后重试或切换模型`, 'PROVIDER_UNAVAILABLE');
  }
  return new AIError(`模型服务返回 ${status}${detail ? `：${detail}` : ''}`, 'PROVIDER_ERROR');
}

/** 统一处理超时、网络错误与非 JSON 响应，避免把底层异常直接抛给界面 */
async function requestJSON(url: string, init: RequestInit, timeoutMs = REQUEST_TIMEOUT_MS): Promise<any> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw httpError(res.status, text);
    }
    try {
      return await res.json();
    } catch {
      throw new AIError('模型返回不是合法 JSON，请检查 API Base 是否正确', 'BAD_RESPONSE');
    }
  } catch (err) {
    if (err instanceof AIError) throw err;
    if (err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError')) {
      throw new AIError(`模型响应超时（${Math.round(timeoutMs / 1000)} 秒），本次不计费`, 'TIMEOUT');
    }
    throw new AIError(`无法连接模型服务：${err instanceof Error ? err.message : '网络错误'}`, 'NETWORK');
  } finally {
    clearTimeout(timer);
  }
}

const SYSTEM_PROMPT = '你是「灵境·长文引擎」的小说创作引擎。严格遵守用户给出的记忆、规则与格式要求。';

/**
 * 组装 chat/completions 请求体。
 * 注意两点兼容性：
 * 1. 不传 stream_options —— 不少聚合网关与国产厂商不认这个字段，会直接 400 把整条流打断；
 *    代价是拿不到精确 usage，输出 token 用 estimateTokens 估算（中文偏差约 5%，可接受）。
 * 2. 部分新模型只认 max_completion_tokens，传 max_tokens 会 400。
 *    这里先按老字段发，被拒后再换新字段重试一次（见 requestChatStream / callOpenAICompatible）。
 */
function chatBody(
  model: ModelConfig,
  prompt: string,
  maxTokens: number,
  temperature: number,
  stream: boolean,
  newTokenField = false,
  omitTemperature = false
) {
  const body: Record<string, unknown> = {
    model: model.model_id,
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: prompt },
    ],
    stream,
  };
  if (!omitTemperature && supportsTemperature(model)) body.temperature = temperature;
  body[newTokenField ? 'max_completion_tokens' : 'max_tokens'] = maxTokens;
  return JSON.stringify(body);
}

/** 是否允许传 temperature：由模型配置字段决定（同步/手动时由管理员确认或上游能力标记） */
export function supportsTemperature(model: Pick<ModelConfig, 'supports_temperature'>): boolean {
  return model.supports_temperature !== 0;
}

/**
 * 发起 OpenAI 兼容流式请求，并按模型能力做一次参数纠正重试：
 * - 只认 max_completion_tokens 的新模型：换字段重试
 * - 推理模型 / 聚合网关拒绝 temperature：去掉该参数重试
 */
export async function requestChatStream(
  base: string,
  key: string,
  model: ModelConfig,
  prompt: string,
  maxTokens: number,
  temperature: number,
  signal?: AbortSignal
): Promise<Response> {
  const url = `${base}/chat/completions`;
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` };
  const preferNew = model.token_field === 'max_completion_tokens';
  const open = (newField: boolean, omitTemperature = false) =>
    fetch(url, {
      method: 'POST',
      headers,
      signal,
      body: chatBody(model, prompt, maxTokens, temperature, true, newField, omitTemperature),
    });

  let res = await open(preferNew);
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    if (res.status === 400 && /max_tokens|max_completion_tokens/i.test(text)) {
      res = await open(!preferNew);
    } else if (res.status === 400 && /temperature/i.test(text)) {
      res = await open(preferNew, true);
    }
    if (!res.ok) {
      const retryText = await res.text().catch(() => '');
      throw httpError(res.status, retryText);
    }
  }
  return res;
}

export async function callOpenAICompatible(
  base: string,
  key: string,
  model: ModelConfig,
  prompt: string,
  maxTokens: number,
  temperature: number
): Promise<{ content: string; inputTokens: number; outputTokens: number }> {
  const url = `${base}/chat/completions`;
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` };
  const preferNew = model.token_field === 'max_completion_tokens';
  let data: any;
  try {
    data = await requestJSON(url, {
      method: 'POST',
      headers,
      body: chatBody(model, prompt, maxTokens, temperature, false, preferNew),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : '';
    if (err instanceof AIError && err.code === 'PROVIDER_ERROR' && /temperature/i.test(message)) {
      // 部分推理模型或聚合网关仍会拒绝 temperature，去掉后重试一次
      data = await requestJSON(url, {
        method: 'POST',
        headers,
        body: chatBody(model, prompt, maxTokens, temperature, false, preferNew, true),
      });
    } else {
      // 参数名不对时互换重试一次，兼容只认 max_completion_tokens 的新模型
      const retryable =
        err instanceof AIError && err.code === 'PROVIDER_ERROR' && /max_tokens|max_completion_tokens/i.test(message);
      if (!retryable) throw err;
      data = await requestJSON(url, {
        method: 'POST',
        headers,
        body: chatBody(model, prompt, maxTokens, temperature, false, !preferNew),
      });
    }
  }
  const content = data?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) {
    throw new AIError('模型返回为空，可能触发了内容审核，请调整提示词后重试', 'EMPTY_RESPONSE');
  }
  return {
    content,
    inputTokens: data?.usage?.prompt_tokens ?? estimateTokens(prompt),
    outputTokens: data?.usage?.completion_tokens ?? estimateTokens(content),
  };
}

async function callAnthropic(
  base: string,
  key: string,
  model: ModelConfig,
  prompt: string,
  maxTokens: number,
  temperature: number
): Promise<{ content: string; inputTokens: number; outputTokens: number }> {
  const data = await requestJSON(`${base}/messages`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': key,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: model.model_id,
      max_tokens: maxTokens,
      ...(supportsTemperature(model) ? { temperature } : {}),
      system: SYSTEM_PROMPT,
      messages: [{ role: 'user', content: prompt }],
    }),
  });
  const content = (data?.content || []).map((c: any) => c?.text || '').join('\n');
  if (!content.trim()) {
    throw new AIError('模型返回为空，可能触发了内容审核，请调整提示词后重试', 'EMPTY_RESPONSE');
  }
  return {
    content,
    inputTokens: data?.usage?.input_tokens ?? estimateTokens(prompt),
    outputTokens: data?.usage?.output_tokens ?? estimateTokens(content),
  };
}

/** Anthropic 官方 Messages SSE 流式，兼容不支持 SSE 的代理（回退一次性 JSON） */
export async function callAnthropicStream(
  base: string,
  key: string,
  model: ModelConfig,
  prompt: string,
  maxTokens: number,
  temperature: number,
  onDelta: (text: string) => void,
  signal: AbortSignal
): Promise<{ content: string; inputTokens: number; outputTokens: number }> {
  const url = `${base}/messages`;
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'text/event-stream',
    'x-api-key': key,
    'anthropic-version': '2023-06-01',
  };
  const makeBody = (withTemperature: boolean) =>
    JSON.stringify({
      model: model.model_id,
      max_tokens: maxTokens,
      ...(withTemperature && supportsTemperature(model) ? { temperature } : {}),
      system: SYSTEM_PROMPT,
      messages: [{ role: 'user', content: prompt }],
      stream: true,
    });

  let res = await fetch(url, { method: 'POST', headers, signal, body: makeBody(true) });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    if (res.status === 400 && /temperature/i.test(text)) {
      res = await fetch(url, { method: 'POST', headers, signal, body: makeBody(false) });
      if (!res.ok) throw httpError(res.status, await res.text().catch(() => ''));
    } else {
      throw httpError(res.status, text);
    }
  }

  // 部分 Anthropic 兼容代理不支持 SSE，此时按普通 JSON 处理
  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('text/event-stream') || !res.body) {
    const data = await res.json().catch(() => null);
    const content = (data?.content || []).map((c: any) => c?.text || '').join('\n');
    if (!content.trim()) throw new AIError('模型返回为空，可能触发了内容审核，请调整提示词后重试', 'EMPTY_RESPONSE');
    onDelta(content);
    return {
      content,
      inputTokens: data?.usage?.input_tokens ?? estimateTokens(prompt),
      outputTokens: data?.usage?.output_tokens ?? estimateTokens(content),
    };
  }

  const parsed = await parseAnthropicStream(res.body, onDelta);
  return {
    content: parsed.content,
    inputTokens: parsed.inputTokens ?? estimateTokens(prompt),
    outputTokens: parsed.outputTokens ?? estimateTokens(parsed.content),
  };
}

const LIST_TIMEOUT_MS = 30000;

export interface UpstreamProbeResult {
  ok: boolean;
  latencyMs: number;
  errorCode?: string;
  errorMessage?: string;
}

const PROBE_TIMEOUT_MS = 15000;
const PROBE_MAX_TOKENS = 8;

/**
 * 最小请求探测：只发一次极短补全，用来判断「Key / Base / 模型 ID / 账户额度」是否真的可用。
 * - 文本模型走 chat/completions（OpenAI 兼容）或 messages（Anthropic）；
 * - 不重试、不流式、不写缓存，避免探测本身产生额外变量；
 * - 失败只返回分类后的错误码与中文摘要，由调用方落库展示。
 */
export async function probeTextModel(
  model: ModelConfig,
  timeoutMs = PROBE_TIMEOUT_MS
): Promise<UpstreamProbeResult> {
  const started = Date.now();
  try {
    const creds = resolveCredentials(model);
    if (!creds.base) throw new AIError('该模型没有配置服务地址（API Base）', 'NO_BASE');
    if (!creds.keys.length) throw new AIError(`模型「${model.label}」还没有配置 API Key`, 'NO_KEY');
    const proto = providerProtocolForModel(model);
    const url = proto === 'anthropic' ? `${creds.base}/messages` : `${creds.base}/chat/completions`;
    const headers: Record<string, string> =
      proto === 'anthropic'
        ? { 'Content-Type': 'application/json', 'x-api-key': creds.keys[0], 'anthropic-version': '2023-06-01' }
        : { 'Content-Type': 'application/json', Authorization: `Bearer ${creds.keys[0]}` };
    const makeBody = (tokenField: 'max_tokens' | 'max_completion_tokens', tokens: number) =>
      proto === 'anthropic'
        ? JSON.stringify({ model: model.model_id, max_tokens: tokens, messages: [{ role: 'user', content: 'ping' }] })
        : JSON.stringify({
            model: model.model_id,
            messages: [{ role: 'user', content: 'ping' }],
            [tokenField]: tokens,
            stream: false,
          });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const preferred = model.token_field === 'max_completion_tokens' ? 'max_completion_tokens' : 'max_tokens';
      const send = (field: 'max_tokens' | 'max_completion_tokens', tokens: number) =>
        fetch(url, { method: 'POST', headers, body: makeBody(field, tokens), signal: controller.signal });
      let res = await send(preferred, PROBE_MAX_TOKENS);
      let text = await res.text().catch(() => '');
      // 新旧 token 字段不兼容时换一次，探测仍只发两次以内的请求
      if (res.status === 400 && /max_tokens|max_completion_tokens|max output tokens/i.test(text)) {
        const alt = preferred === 'max_tokens' ? 'max_completion_tokens' : 'max_tokens';
        res = await send(alt, Math.max(PROBE_MAX_TOKENS, 16));
        text = await res.text().catch(() => '');
      }
      if (!res.ok) throw httpError(res.status, text);
      let data: any;
      try {
        data = JSON.parse(text);
      } catch {
        throw new AIError('模型返回不是合法 JSON，请检查 API Base 是否正确', 'BAD_RESPONSE');
      }
      if (data?.error) {
        const msg = String(data.error.message || data.error || '上游返回错误');
        throw new AIError(msg.slice(0, 160), 'PROVIDER_ERROR');
      }
      const hasContent =
        proto === 'anthropic' ? Array.isArray(data?.content) : Array.isArray(data?.choices);
      if (!hasContent) throw new AIError('模型返回结构异常，未找到补全结果', 'BAD_RESPONSE');
      return { ok: true, latencyMs: Date.now() - started };
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    const aborted = err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError');
    const code = err instanceof AIError ? err.code : aborted ? 'TIMEOUT' : 'NETWORK';
    const message =
      err instanceof AIError
        ? err.message
        : aborted
          ? `模型响应超时（${Math.round(timeoutMs / 1000)} 秒）`
          : err instanceof Error
            ? `无法连接模型服务：${err.message.slice(0, 140)}`
            : '探测失败';
    return { ok: false, latencyMs: Date.now() - started, errorCode: code, errorMessage: message };
  }
}


/** 拉取厂商可用模型清单：OpenAI 兼容 /models；Anthropic 走同构 /v1/models。未传 Key 时回落到环境变量 */
export async function listProviderModels(
  provider: string,
  apiKey?: string | null,
  apiBase?: string | null,
  protocol?: 'openai' | 'anthropic'
): Promise<{ id: string; name: string; capabilities: string[] }[]> {
  const proto = protocol ?? (provider === 'anthropic' ? 'anthropic' : 'openai');
  const base = (apiBase || DEFAULT_BASES[provider] || '').replace(/\/$/, '');
  if (!base) throw new AIError('该厂商没有默认服务地址，请先填写 API Base', 'NO_BASE');
  const key = (apiKey || '').trim() || process.env[ENV_KEYS[provider] || ''] || '';
  if (!key) throw new AIError('请填写该厂商的 API Key（或在服务器配置对应环境变量）后再拉取', 'NO_KEY');
  const headers: Record<string, string> =
    proto === 'anthropic'
      ? { 'x-api-key': key, 'anthropic-version': '2023-06-01' }
      : { Authorization: `Bearer ${key}` };
  const data = await requestJSON(`${base}/models`, { method: 'GET', headers }, LIST_TIMEOUT_MS);
  const rows: any[] = Array.isArray(data?.data) ? data.data : [];
  const list = rows
    .map((m) => ({
      id: String(m?.id ?? m?.name ?? '').trim(),
      name: String(m?.display_name ?? m?.name ?? m?.id ?? '').trim(),
      capabilities: extractCapabilities(m),
    }))
    .filter((m) => m.id)
    .sort((a, b) => a.id.localeCompare(b.id));
  if (!list.length) throw new AIError('该账号下没有可用模型，请检查 API Base 与账号权限', 'EMPTY_LIST');
  return list;
}

/** 协议以供应商档案为准；未登记时回落到旧约定（anthropic 走 Messages，其余 OpenAI 兼容） */
function providerProtocolForModel(model: ModelConfig): 'openai' | 'anthropic' {
  if (model.provider === 'anthropic') return 'anthropic';
  const row = getDb()
    .prepare(
      `SELECT protocol FROM model_providers WHERE provider = ?
       ORDER BY CASE WHEN COALESCE(api_base, '') = ? THEN 0 ELSE 1 END, id LIMIT 1`
    )
    .get(model.provider, model.api_base || '') as { protocol?: string } | undefined;
  return row?.protocol === 'anthropic' ? 'anthropic' : 'openai';
}

/** 兼容不同厂商的模型对象：capabilities 数组、type、architecture 字段都尽量读出来 */
function extractCapabilities(m: any): string[] {
  const out = new Set<string>();
  const push = (v: unknown) => {
    if (typeof v === 'string' && v.trim() && v.trim() !== 'model') out.add(v.trim().toLowerCase());
  };
  if (Array.isArray(m?.capabilities)) m.capabilities.forEach(push);
  if (Array.isArray(m?.type)) m.type.forEach(push); else push(m?.type);
  if (Array.isArray(m?.modalities)) m.modalities.forEach(push);
  if (Array.isArray(m?.architecture?.input_modalities)) {
    m.architecture.input_modalities.forEach((v: unknown) => typeof v === 'string' && out.add(`input:${v.toLowerCase()}`));
  }
  if (Array.isArray(m?.architecture?.output_modalities)) {
    m.architecture.output_modalities.forEach((v: unknown) => typeof v === 'string' && out.add(`output:${v.toLowerCase()}`));
  }
  return Array.from(out);
}

function cacheKey(model: ModelConfig, prompt: string, taskKey: string): string {
  return createHash('sha256').update(`${model.id}|${taskKey}|${prompt}`).digest('hex');
}

/**
 * 解析文本模型：
 * - 显式指定了模型就只认这一个，未定价 / 已下线 / 未启用都给出明确原因，不静默回退；
 * - 未指定时用作品锁定模型，其次全局默认，最后任意可用模型；一个都没有则提示管理员尚未配置。
 */
function resolveTextModel(modelId?: number | null, lockedModel?: string | null): ModelConfig {
  if (modelId) {
    const row = getModelById(modelId);
    if (!row) throw new AIError('该模型不存在或已被删除，请刷新页面后重试', 'MODEL_NOT_FOUND');
    if (row.kind !== 'text') throw new AIError('该模型不是文本模型，不能用于写作', 'MODEL_KIND');
    ensureModelUsable(row);
    return row;
  }
  const model = pickModel(lockedModel);
  if (!model) throw new AIError('管理员尚未配置可用的文本模型', 'NO_MODEL');
  return model;
}

/** 解析图像模型：显式指定时同样不做静默回退，未定价直接报错 */
function resolveImageModel(modelId?: number | null): ModelConfig {
  if (modelId) {
    const row = getModelById(modelId);
    if (!row) throw new AIError('该模型不存在或已被删除，请刷新页面后重试', 'MODEL_NOT_FOUND');
    if (row.kind !== 'image') throw new AIError('该模型不是图像模型，不能用于出图', 'MODEL_KIND');
    ensureModelUsable(row);
    return row;
  }
  const model = pickImageModel();
  if (!model) throw new AIError('管理员尚未配置可用的图像模型', 'NO_IMAGE_MODEL');
  return model;
}

export function previewCost(
  taskKey: string,
  user: User,
  inputTokens: number,
  outputTokens: number,
  modelId?: number | null,
  lockedModel?: string | null
) {
  const task = getTaskPrice(taskKey);
  const model = modelId ? (getModels().find((m) => m.id === modelId) ?? pickModel(lockedModel)) : pickModel(lockedModel);
  const cost = estimateCost(task, model, user.plan, inputTokens, outputTokens);
  return { cost, task, model, discount: getPlanDiscount(user.plan) };
}

/** 计费项必须有配置，缺失时明确报错，绝不按 0 计费 */
export function requireTaskPrice(taskKey: string) {
  const task = getTaskPrice(taskKey);
  if (!task) {
    throw new AIError(`计费项未配置：${taskKey}，请联系管理员在运营后台配置价格后再生成`, 'PRICE_MISSING');
  }
  return task;
}

export async function generate(opts: GenerateOptions): Promise<GenerateResult> {
  const db = getDb();
  const lockedModel = opts.workId
    ? ((db.prepare(`SELECT locked_model FROM works WHERE id = ?`).get(opts.workId) as { locked_model: string | null } | undefined)
        ?.locked_model ?? null)
    : null;
  const model = resolveTextModel(opts.modelId, lockedModel);
  const task = requireTaskPrice(opts.taskKey);
  if (model.whitelist_only && opts.user.plan === 'free' && opts.user.role !== 'admin') {
    throw new AIError('该模型仅对会员开放，请升级会员或在作品设置中切换模型', 'PLAN_REQUIRED');
  }
  const creds = resolveCredentials(model);
  if (!creds.keys.length) {
    throw new AIError(`模型「${model.label}」还没有配置 API Key，请联系管理员在运营后台配置后再使用`, 'NO_KEY');
  }
  if (!creds.base) {
    throw new AIError('该模型没有配置服务地址（API Base），请到运营后台补充后再生成', 'NO_BASE');
  }

  const inputTokens = estimateTokens(opts.prompt);
  const expectedOut = opts.expectedOutputTokens ?? 2000;
  const allowPromo = isPromoEligibleModel(model);
  const estimate = task || model.kind === 'image'
    ? estimateCost(task, model, opts.user.plan, inputTokens, expectedOut)
    : resolveTextPricePoints(model, {
        inputTokens,
        outputTokens: expectedOut,
        plan: opts.user.plan,
        vipTier: opts.user.vip_tier,
      });

  if (estimate > 0 && opts.user.role !== 'admin') {
    const balance = getUserSpendableBalance(opts.user.id, { allowPromo });
    if (balance.total < estimate) {
      throw new AIError(`积分不足。本任务预计消耗 ${estimate} 积分，当前可用余额 ${Math.round(balance.total)}。`, 'INSUFFICIENT');
    }
  }

  const useCache = opts.useCache ?? !['write_chapter', 'continue_chapter', 'chat_command'].includes(opts.taskKey);
  const key = cacheKey(model, opts.prompt, opts.taskKey);
  if (useCache) {
    const cached = db.prepare(`SELECT content FROM ai_cache WHERE hash = ?`).get(key) as { content: string } | undefined;
    if (cached) {
      // 旧缓存可能是上一版格式，校验不过就当未命中，避免把坏数据当成功计费
      let cacheOk = true;
      let cachedParsed: unknown;
      if (opts.validate) {
        try {
          cachedParsed = opts.validate(cached.content);
        } catch {
          cacheOk = false;
        }
      }
      if (cacheOk) {
      const cachedCost = cachedCostPoints(model, inputTokens, opts.user.plan);
      let charge = zeroCharge();
      if (cachedCost > 0 && opts.user.role !== 'admin') {
        charge = debitUser(opts.user, cachedCost, `缓存命中 · ${task?.name ?? opts.taskKey}`, { allowPromo });
      }
      db.prepare(
        `INSERT INTO usage_logs (user_id, work_id, chapter_id, module, task_key, model_label, model_id, price_in, price_out, price_unit, tier, input_tokens, output_tokens, points, status, cache_hit, note)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'success', 1, ?)`
      ).run(opts.user.id, opts.workId ?? null, opts.chapterId ?? null, opts.module, opts.taskKey, model.label, model.model_id, model.price_in, model.price_out, model.price_unit, model.tier, inputTokens, 0, cachedCost, '缓存命中，仅计增量成本');
      return {
        content: cached.content,
        modelLabel: model.label,
        tier: model.tier,
        inputTokens,
        outputTokens: 0,
        cost: cachedCost,
        cacheHit: true,
        via: 'api',
        taskKey: opts.taskKey,
        quotaUsed: charge.quotaUsed,
        pointsUsed: charge.pointsUsed,
        promoUsed: charge.promoUsed,
        subQuotaUsed: charge.subQuotaUsed,
        parsed: cachedParsed,
      };
      }
    }
  }

  let charged = zeroCharge();
  if (estimate > 0 && opts.user.role !== 'admin') {
    charged = debitUser(opts.user, estimate, `${task?.name ?? opts.taskKey} · ${model.label}`, { allowPromo });
  }

  let content: string;
  let finalIn = inputTokens;
  let finalOut = expectedOut;
  let cost = estimate;
  let parsedResult: unknown;

  try {
    const apiBase = creds.base;
    // 从轮询游标开始，遇限流、失效 Key 或厂商故障自动切下一把
    const start = keyCursor % creds.keys.length;
    keyCursor += 1;
    const ordered = [...creds.keys.slice(start), ...creds.keys.slice(0, start)];
    let result: { content: string; inputTokens: number; outputTokens: number } | null = null;
    let lastError: unknown = null;
    for (let i = 0; i < ordered.length; i++) {
      try {
        result =
          providerProtocolForModel(model) === 'anthropic'
            ? await callAnthropic(apiBase, ordered[i], model, opts.prompt, opts.maxTokens ?? 4096, opts.temperature ?? 0.7)
            : await callOpenAICompatible(apiBase, ordered[i], model, opts.prompt, opts.maxTokens ?? 4096, opts.temperature ?? 0.7);
        break;
      } catch (err) {
        lastError = err;
        if (!isRetryable(err) || i === ordered.length - 1) throw err;
      }
    }
    if (!result) {
      throw lastError instanceof Error ? lastError : new AIError('模型调用失败', 'PROVIDER_ERROR');
    }
    content = result.content;
    finalIn = result.inputTokens || inputTokens;
    finalOut = result.outputTokens || estimateTokens(content);
    // 结构化校验放在结算之前：解析/校验失败按失败处理并全额退款
    if (opts.validate) {
      try {
        parsedResult = opts.validate(content);
      } catch {
        throw new AIError('模型返回格式无法校验，本次不计费', 'INVALID_OUTPUT');
      }
    }
  } catch (err) {
    if (chargeTotal(charged) > 0) {
      refundUser(opts.user.id, charged, '生成失败 · 自动退还');
    }
    db.prepare(
      `INSERT INTO usage_logs (user_id, work_id, chapter_id, module, task_key, model_label, model_id, price_in, price_out, price_unit, tier, input_tokens, output_tokens, points, status, cache_hit, note)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 'failed', 0, ?)`
    ).run(
      opts.user.id,
      opts.workId ?? null,
      opts.chapterId ?? null,
      opts.module,
      opts.taskKey,
      model.label,
      model.model_id,
      model.price_in,
      model.price_out,
      model.price_unit,
      model.tier,
      inputTokens,
      err instanceof Error ? err.message.slice(0, 200) : '生成失败'
    );
    throw err instanceof AIError ? err : new AIError(err instanceof Error ? err.message : '生成失败', 'PROVIDER_ERROR');
  }

  const actualCost = resolveTextPricePoints(model, {
    inputTokens: finalIn,
    outputTokens: finalOut,
    plan: opts.user.plan,
    vipTier: opts.user.vip_tier,
  });
  const settled = settleChargeDiff(opts.user, model, charged, estimate, actualCost, task?.name ?? opts.taskKey);
  charged = settled.charged;
  cost = settled.finalCost;

  db.prepare(
    `INSERT INTO usage_logs (user_id, work_id, chapter_id, module, task_key, model_label, model_id, price_in, price_out, price_unit, tier, input_tokens, output_tokens, points, status, cache_hit, note)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'success', 0, ?)`
  ).run(
    opts.user.id,
    opts.workId ?? null,
    opts.chapterId ?? null,
    opts.module,
    opts.taskKey,
    model.label,
    model.model_id,
    model.price_in,
    model.price_out,
    model.price_unit,
    model.tier,
    finalIn,
    finalOut,
    cost,
    opts.note ?? ''
  );

  if (useCache) {
    db.prepare(`INSERT OR REPLACE INTO ai_cache (hash, task_key, content) VALUES (?, ?, ?)`).run(key, opts.taskKey, content);
  }

  return {
    content,
    modelLabel: model.label,
    tier: model.tier,
    inputTokens: finalIn,
    outputTokens: finalOut,
    cost,
    cacheHit: false,
    via: 'api',
    taskKey: opts.taskKey,
    quotaUsed: charged.quotaUsed,
    pointsUsed: charged.pointsUsed,
    parsed: parsedResult,
  };
}

const STREAM_TIMEOUT_MS = 240000;

/**
 * 流式生成：整章正文这类长任务原本要等 60—150 秒才有任何反馈，
 * 流式让首字节在 1—3 秒内到达，前端边收边渲染。
 *
 * 计费与非流式完全一致：开流前预扣 → 结束后按实际 token 结算 → 失败/中断全额退款。
 * 目前仅 OpenAI 兼容协议走流式；Anthropic 回退到一次性返回。
 */
export async function generateStream(
  opts: GenerateOptions,
  onDelta: (delta: string) => void,
  onModel?: (info: { model: string; modelId: number }) => void
): Promise<GenerateResult> {
  const db = getDb();
  const lockedModel = opts.workId
    ? ((db.prepare(`SELECT locked_model FROM works WHERE id = ?`).get(opts.workId) as { locked_model: string | null } | undefined)
        ?.locked_model ?? null)
    : null;
  const model = resolveTextModel(opts.modelId, lockedModel);
  const task = requireTaskPrice(opts.taskKey);
  if (model.whitelist_only && opts.user.plan === 'free' && opts.user.role !== 'admin') {
    throw new AIError('该模型仅对会员开放，请升级会员或在作品设置中切换模型', 'PLAN_REQUIRED');
  }
  const creds = resolveCredentials(model);
  if (!creds.keys.length) {
    throw new AIError(`模型「${model.label}」还没有配置 API Key，请联系管理员在运营后台配置后再使用`, 'NO_KEY');
  }
  if (!creds.base) {
    throw new AIError('该模型没有配置服务地址（API Base），请到运营后台补充后再生成', 'NO_BASE');
  }

  onModel?.({ model: model.label, modelId: model.id });

  const inputTokens = estimateTokens(opts.prompt);
  const expectedOut = opts.expectedOutputTokens ?? 2000;
  const allowPromo = isPromoEligibleModel(model);
  const estimate = task || model.kind === 'image'
    ? estimateCost(task, model, opts.user.plan, inputTokens, expectedOut)
    : resolveTextPricePoints(model, {
        inputTokens,
        outputTokens: expectedOut,
        plan: opts.user.plan,
        vipTier: opts.user.vip_tier,
      });

  if (estimate > 0 && opts.user.role !== 'admin') {
    const balance = getUserSpendableBalance(opts.user.id, { allowPromo });
    if (balance.total < estimate) {
      throw new AIError(
        `积分不足。本任务预计消耗 ${estimate} 积分，当前可用余额 ${Math.round(balance.total)}。`,
        'INSUFFICIENT'
      );
    }
  }

  let charged = zeroCharge();
  if (estimate > 0 && opts.user.role !== 'admin') {
    charged = debitUser(opts.user, estimate, `${task?.name ?? opts.taskKey} · ${model.label}`, { allowPromo });
  }

  const fail = (err: unknown, note: string) => {
    if (chargeTotal(charged) > 0) {
      refundUser(opts.user.id, charged, '生成中断 · 自动退还');
    }
    db.prepare(
      `INSERT INTO usage_logs (user_id, work_id, chapter_id, module, task_key, model_label, model_id, price_in, price_out, price_unit, tier, input_tokens, output_tokens, points, status, cache_hit, note)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 'failed', 0, ?)`
    ).run(
      opts.user.id,
      opts.workId ?? null,
      opts.chapterId ?? null,
      opts.module,
      opts.taskKey,
      model.label,
      model.model_id,
      model.price_in,
      model.price_out,
      model.price_unit,
      model.tier,
      inputTokens,
      note.slice(0, 200)
    );
    return err instanceof AIError ? err : new AIError(err instanceof Error ? err.message : '生成失败', 'PROVIDER_ERROR');
  };

  let content = '';
  let finalIn = inputTokens;
  let finalOut = expectedOut;
  let parsedResult: unknown;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), STREAM_TIMEOUT_MS);
  // 客户端断开（用户点停止 / 关页面）时同步中止上游，避免白烧 token
  const onAbort = () => controller.abort();
  if (opts.signal) {
    if (opts.signal.aborted) controller.abort();
    else opts.signal.addEventListener('abort', onAbort, { once: true });
  }

  try {
    try {
      if (providerProtocolForModel(model) === 'anthropic') {
        // 走官方 Messages SSE；代理不支持 SSE 时函数内部自动回退为一次性 JSON
        const r = await callAnthropicStream(
          creds.base,
          creds.keys[0],
          model,
          opts.prompt,
          opts.maxTokens ?? 4096,
          opts.temperature ?? 0.7,
          onDelta,
          controller.signal
        );
        content = r.content;
        finalIn = r.inputTokens;
        finalOut = r.outputTokens;
      } else {
        const res = await requestChatStream(
          creds.base,
          creds.keys[0],
          model,
          opts.prompt,
          opts.maxTokens ?? 4096,
          opts.temperature ?? 0.7,
          controller.signal
        );
        if (!res.body) throw new AIError('模型没有返回数据流', 'BAD_RESPONSE');

        const parsed = await parseOpenAIStream(res.body, onDelta);
        content = parsed.content;
        finalIn = parsed.inputTokens ?? inputTokens;
        finalOut = parsed.outputTokens ?? estimateTokens(content);
      }
    } finally {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
    }
  } catch (err) {
    const aborted = err instanceof Error && (err.name === 'AbortError' || opts.signal?.aborted);
    if (aborted) {
      throw fail(new AIError('已停止生成，本次消耗的积分已全额退回', 'ABORTED'), '用户中断');
    }
    throw fail(err, err instanceof Error ? err.message : '生成失败');
  }

  // 结构化校验放在结算之前：截断或格式错误同样按失败全额退款
  if (opts.validate) {
    try {
      parsedResult = opts.validate(content);
    } catch {
      throw fail(new AIError('模型返回格式无法校验（可能被截断），本次不计费', 'INVALID_OUTPUT'), '输出格式校验失败');
    }
  }

  const actualCost = resolveTextPricePoints(model, {
    inputTokens: finalIn,
    outputTokens: finalOut,
    plan: opts.user.plan,
    vipTier: opts.user.vip_tier,
  });
  const settled = settleChargeDiff(opts.user, model, charged, estimate, actualCost, task?.name ?? opts.taskKey);
  charged = settled.charged;

  db.prepare(
    `INSERT INTO usage_logs (user_id, work_id, chapter_id, module, task_key, model_label, model_id, price_in, price_out, price_unit, tier, input_tokens, output_tokens, points, status, cache_hit, note)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'success', 0, ?)`
  ).run(
    opts.user.id,
    opts.workId ?? null,
    opts.chapterId ?? null,
    opts.module,
    opts.taskKey,
    model.label,
    model.model_id,
    model.price_in,
    model.price_out,
    model.price_unit,
    model.tier,
    finalIn,
    finalOut,
    actualCost,
    opts.note ?? '流式生成'
  );

  return {
    content,
    modelLabel: model.label,
    tier: model.tier,
    inputTokens: finalIn,
    outputTokens: finalOut,
    cost: actualCost,
    cacheHit: false,
    via: 'api',
    taskKey: opts.taskKey,
    quotaUsed: charged.quotaUsed,
    pointsUsed: charged.pointsUsed,
    parsed: parsedResult,
  };
}

export interface ImageResult {
  buffer: Buffer;
  mime: string;
  cost: number;
  model: string;
}

const IMAGE_TIMEOUT_MS = 240000;

/** 从图片字节识别真实格式：上游 base64 常与声明的 mime 不一致，落盘扩展名跟着真实格式走 */
function detectImageMime(buffer: Buffer): string | null {
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return 'image/png';
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (
    buffer.length >= 12 &&
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

/**
 * 部分上游（OpenAI 系 gpt-image / dall-e）只接受固定尺寸，
 * 不接受按档位长边算出的任意像素；被拒后用最接近画幅比例的通用尺寸重试一次。
 */
function safeImageSize(ratio: string): string {
  const base = ratioValue(ratio);
  if (base.width === base.height) return '1024x1024';
  return base.height > base.width ? '1024x1536' : '1536x1024';
}

/**
 * 图像生成（封面用）。
 *
 * 与对话链路分开的原因：
 * - 走的是 `images/generations` 而不是 `chat/completions`；
 * - 按张或按实际 token 结算，取决于模型配置的 price_unit；
 * - 模型来源是 kind='image' 的那一份配置，跟正文模型互不干扰。
 *
 * 计费沿用同一套：先预扣，失败全额退。
 */
export async function generateImage(
  user: User,
  opts: {
    prompt: string;
    /** 画幅比例，例如 1024x1536；实际像素由该比例与档位长边计算 */
    size?: string;
    /** 清晰度档位 key，例如 1k / 1.5k / 2k / 4k；必须由调用方显式传入，不做默认兜底 */
    tier?: string;
    modelId?: number | null;
    taskKey?: string;
    workId?: number | null;
    module?: string;
    note?: string;
    /** 客户端中断信号：触发后中止上游请求并全额退款 */
    signal?: AbortSignal;
  }
): Promise<ImageResult> {
  const db = getDb();
  const taskKey = opts.taskKey ?? 'cover_image';
  const model = resolveImageModel(opts.modelId);
  const task = requireTaskPrice(taskKey);
  const creds = resolveCredentials(model);
  if (!creds.keys.length) throw new AIError(`图像模型「${model.label}」还没有配置 API Key`, 'NO_KEY');
  if (!creds.base) throw new AIError('图像模型没有配置服务地址（API Base）', 'NO_BASE');

  const tierConfig = parseImageTierConfig(model.image_tiers);
  const tierIssue = validateImageTierConfig(tierConfig);
  if (tierIssue) {
    throw new AIError(
      `图像模型「${model.label}」未配置可用的清晰度档位价格（${tierIssue}），请联系管理员在运营后台补全后再生成`,
      'PRICE_MISSING'
    );
  }
  const requestedKey = normalizeTierKey(opts.tier);
  if (!requestedKey) {
    throw new AIError('请先选择清晰度档位后再生成封面', 'IMAGE_TIER_REQUIRED');
  }
  const tier = findTier(tierConfig, requestedKey);
  if (!tier) {
    const supported = tierConfig.tiers.map((t) => tierLabel(t.key)).join(' / ');
    throw new AIError(
      `图像模型「${model.label}」不支持 ${tierLabel(requestedKey)} 档位；当前可选：${supported}`,
      'IMAGE_TIER_UNSUPPORTED'
    );
  }
  if (!(tier.price > 0)) {
    throw new AIError(
      `图像模型「${model.label}」的 ${tierLabel(tier.key)} 档位还没有配置价格，请联系管理员在运营后台补全`,
      'PRICE_MISSING'
    );
  }
  const preset = getTierPreset(tier.key);
  if (!preset) throw new AIError(`未知清晰度档位：${tier.key}`, 'IMAGE_TIER_UNSUPPORTED');
  const dims = tierDimensions(opts.size || '1024x1536', preset.longEdge);
  const tierNote = `${tierLabel(tier.key)} ${dims.width}x${dims.height}`;
  const tierPrice = tier.price;

  const promptTokens = estimateTokens(opts.prompt);
  const estimate = imageTierCostPoints(tierPrice, user.plan, 1);
  const allowPromo = isPromoEligibleModel(model);
  let charged = zeroCharge();

  if (estimate > 0 && user.role !== 'admin') {
    const balance = getUserSpendableBalance(user.id, { allowPromo });
    if (balance.total < estimate) {
      throw new AIError(`积分不足。本次图片生成预计需要 ${estimate} 积分。`, 'INSUFFICIENT');
    }
    charged = debitUser(user, estimate, `${task?.name ?? '图片生成'} · ${model.label} · ${tierNote}`, { allowPromo });
  }

  const logUsage = (status: string, note: string, points = 0, inputTokens = 0, outputTokens = 0) =>
    db
      .prepare(
        `INSERT INTO usage_logs (user_id, work_id, chapter_id, module, task_key, model_label, model_id, price_in, price_out, price_unit, tier, input_tokens, output_tokens, image_count, points, status, cache_hit, note)
         VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0, ?)`
      )
      .run(
        user.id,
        opts.workId ?? null,
        opts.module ?? '封面',
        taskKey,
        model.label,
        model.model_id,
        model.price_in,
        model.price_out,
        model.price_unit,
        model.tier,
        inputTokens,
        outputTokens,
        status === 'success' ? points : 0,
        status,
        note.slice(0, 200)
      );

  let buffer: Buffer | null = null;
  let mime = 'image/png';
  const requestedSize = `${dims.width}x${dims.height}`;
  let actualSize = requestedSize;
  let sizeAdapted = false;
  // 客户端中断 + 超时共用一个 controller：任一触发都会中止上游请求并进入退款分支
  const abortCtrl = new AbortController();
  const onAbort = () => abortCtrl.abort();
  if (opts.signal) {
    if (opts.signal.aborted) abortCtrl.abort();
    else opts.signal.addEventListener('abort', onAbort, { once: true });
  }
  const timer = setTimeout(() => abortCtrl.abort(), IMAGE_TIMEOUT_MS);

  const makePayload = (size?: string) => {
    // 不传 response_format：gpt-image 系模型不认该字段会直接 400，
    // 而它默认返回 b64_json；dall-e 默认返回 url，下面两种格式都能解析。
    const payload: Record<string, unknown> = { model: model.model_id, prompt: opts.prompt, n: 1 };
    if (tierConfig.mode === 'quality') {
      // 只认 quality 的厂商：优先用管理员配置的厂商参数（如 high / 2k），留空回退档位名；不传 size
      payload.quality = tierUpstreamLabel(tier);
    } else if (size) {
      // 默认传精确宽高：长边来自档位，短边按比例计算并对齐到 16，客户端无法伪造像素
      payload.size = size;
    }
    return payload;
  };

  const callImage = async (payload: Record<string, unknown>): Promise<any> => {
    const res = await fetch(`${creds.base}/images/generations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${creds.keys[0]}` },
      signal: abortCtrl.signal,
      body: JSON.stringify(payload),
    });
    const text = await res.text().catch(() => '');
    if (!res.ok) {
      const err = httpError(res.status, text);
      // 保留原始错误体，供尺寸不兼容时判断是否值得换标准尺寸重试
      (err as AIError & { upstreamDetail?: string }).upstreamDetail = text;
      throw err;
    }
    try {
      return JSON.parse(text);
    } catch {
      throw new AIError('图片接口返回不是合法 JSON，请检查 API Base 是否正确', 'BAD_RESPONSE');
    }
  };

  try {
    let data: any;
    try {
      data = await callImage(makePayload(tierConfig.mode === 'quality' ? undefined : requestedSize));
    } catch (err) {
      const detail = `${(err as { upstreamDetail?: string }).upstreamDetail ?? ''} ${
        err instanceof Error ? err.message : ''
      }`;
      const sizeRejected =
        tierConfig.mode === 'size' &&
        err instanceof AIError &&
        err.code === 'PROVIDER_ERROR' &&
        /size|width|height|dimension|resolution|invalid value|unsupported/i.test(detail);
      const fallback = safeImageSize(opts.size || '1024x1536');
      if (!sizeRejected || fallback === requestedSize) throw err;
      // 固定尺寸类上游：换最接近画幅比例的通用尺寸再试一次，避免整条出图链路直接失败
      actualSize = fallback;
      sizeAdapted = true;
      try {
        data = await callImage(makePayload(fallback));
      } catch (retryErr) {
        const message = retryErr instanceof Error ? retryErr.message : '图片生成失败';
        throw new AIError(
          `上游不接受 ${requestedSize} 尺寸，自动改用 ${fallback} 后仍失败：${message}`,
          'PROVIDER_ERROR'
        );
      }
    }

    const first = data?.data?.[0] ?? data?.images?.[0] ?? data?.output?.[0];
    const inline =
      data?.candidates?.[0]?.content?.parts?.find((p: any) => p?.inlineData?.data)?.inlineData ??
      data?.inline_data;
    const rawB64 =
      (typeof first === 'string'
        ? /^data:image\//i.test(first)
          ? first
          : /^https?:/i.test(first)
            ? ''
            : first
        : '') ||
      first?.b64_json ||
      first?.b64 ||
      first?.base64 ||
      first?.image_base64 ||
      inline?.data ||
      '';
    const b64 = typeof rawB64 === 'string' ? rawB64.replace(/^data:image\/[a-z0-9.+-]+;base64,/i, '') : '';
    const remoteUrl =
      typeof first === 'string'
        ? /^https?:/i.test(first)
          ? first
          : ''
        : typeof first?.url === 'string'
          ? first.url
          : typeof first?.image_url === 'string'
            ? first.image_url
            : typeof first?.image_url?.url === 'string'
              ? first.image_url.url
              : '';

    if (b64) {
      buffer = Buffer.from(b64, 'base64');
    } else if (remoteUrl) {
      // 部分厂商只回 URL，这里下载下来统一存本地，避免外链过期。
      // 走安全抓取层：公网地址校验（防 SSRF）、逐跳重定向、8MB 上限、15s 超时、
      // 按文件头只收位图（拒 SVG），不再直接 fetch 上游给的任意地址。
      try {
        const img = await safeFetchImage(remoteUrl, { signal: abortCtrl.signal, maxBytes: 8 * 1024 * 1024 });
        buffer = img.bytes;
        mime = img.contentType;
      } catch {
        throw new AIError('图片下载失败，请重试', 'BAD_RESPONSE');
      }
    }
    if (!buffer || buffer.length < 800) {
      throw new AIError('模型没有返回有效图片，请换一个图像模型或调整描述后重试', 'EMPTY_RESPONSE');
    }
    mime = detectImageMime(buffer) || mime;

    // 档位价是唯一结算依据：每张固定按所选档位价格，不再按 token 用量二次补扣
    const usageIn = Number(data?.usage?.input_tokens ?? data?.usage?.prompt_tokens ?? 0) || 0;
    const usageOut = Number(data?.usage?.output_tokens ?? data?.usage?.completion_tokens ?? 0) || 0;
    const actualCost = imageTierCostPoints(tierPrice, user.plan, 1);
    const sizeNote = `${tierLabel(tier.key)} ${actualSize}${sizeAdapted ? '（上游尺寸适配）' : ''}`;

    logUsage('success', `${opts.note ?? '封面生成'} · ${sizeNote}`, actualCost, usageIn || promptTokens, usageOut);
    return { buffer, mime, cost: actualCost, model: model.label };
  } catch (err) {
    if (chargeTotal(charged) > 0) {
      refundUser(user.id, charged, '封面生成失败 · 自动退还');
    }
    const userAborted = !!opts.signal?.aborted;
    // 注意：超时是我们自己的 timer 触发的 abort，此时 opts.signal 并没有被中止，
    // 不能把它当成用户中断，否则只会看到底层 "This operation was aborted"。
    const timedOut =
      !userAborted && err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError');
    const timeoutNote = `生成超时（${Math.round(IMAGE_TIMEOUT_MS / 1000)} 秒），已退款`;
    logUsage(
      'failed',
      userAborted ? '用户中断，已退款' : timedOut ? timeoutNote : err instanceof Error ? err.message : '封面生成失败'
    );
    if (userAborted) throw new AIError('已中断封面生成，本次费用已退还', 'ABORTED');
    if (timedOut) {
      throw new AIError(
        `图片生成超时（${Math.round(IMAGE_TIMEOUT_MS / 1000)} 秒），本次不计费。可稍后重试、减少候选张数，或换用更快的图像模型`,
        'TIMEOUT'
      );
    }
    throw err instanceof AIError ? err : new AIError(err instanceof Error ? err.message : '封面生成失败', 'PROVIDER_ERROR');
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener('abort', onAbort);
  }
}
