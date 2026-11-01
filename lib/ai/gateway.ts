import { createHash } from 'crypto';
import { getDb } from '../db';
import { debitUser, getModels, getPlanDiscount, getTaskPrice, pickImageModel, pickModel, refundUser } from '../billing';
import { estimateCost, estimateTokens, round1 } from '../pricing';
import type { ModelConfig, User } from '../types';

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
}

export class AIError extends Error {
  code: string;
  constructor(message: string, code = 'AI_ERROR') {
    super(message);
    this.code = code;
  }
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
  // Key 只来自运营后台的模型配置或服务器环境变量，不接受用户端传入
  const fromModel = model.api_key;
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
  if (status === 401 || status === 403) {
    return new AIError('API Key 无效或没有该模型权限，请在设置中检查密钥与账号额度', 'AUTH_ERROR');
  }
  if (status === 404) {
    return new AIError('模型接口不存在，请检查 API Base 与模型 ID 配置', 'NOT_FOUND');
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
      throw new AIError('模型响应超时（150 秒），本次不计费', 'TIMEOUT');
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
 * 2. GPT-5 / o 系新模型只认 max_completion_tokens，传 max_tokens 会 400。
 *    这里先按老字段发，被拒后再换新字段重试一次（见 requestChat）。
 */
function chatBody(
  model: ModelConfig,
  prompt: string,
  maxTokens: number,
  temperature: number,
  stream: boolean,
  newTokenField = false
) {
  const body: Record<string, unknown> = {
    model: model.model_id,
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: prompt },
    ],
    temperature,
    stream,
  };
  body[newTokenField ? 'max_completion_tokens' : 'max_tokens'] = maxTokens;
  return JSON.stringify(body);
}

/** 是否属于只认 max_completion_tokens 的新模型命名（GPT-5 / GPT-6 / o1 / o3 系） */
function prefersNewTokenField(modelId: string): boolean {
  return /^(gpt-5|gpt-6|o1|o3|o4)/i.test(modelId);
}

async function callOpenAICompatible(
  base: string,
  key: string,
  model: ModelConfig,
  prompt: string,
  maxTokens: number,
  temperature: number
): Promise<{ content: string; inputTokens: number; outputTokens: number }> {
  const url = `${base}/chat/completions`;
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` };
  const preferNew = prefersNewTokenField(model.model_id);
  let data: any;
  try {
    data = await requestJSON(url, {
      method: 'POST',
      headers,
      body: chatBody(model, prompt, maxTokens, temperature, false, preferNew),
    });
  } catch (err) {
    // 参数名不对时互换重试一次，兼容只认 max_completion_tokens 的新模型
    const retryable =
      err instanceof AIError && err.code === 'PROVIDER_ERROR' && /max_tokens|max_completion_tokens/i.test(err.message);
    if (!retryable) throw err;
    data = await requestJSON(url, {
      method: 'POST',
      headers,
      body: chatBody(model, prompt, maxTokens, temperature, false, !preferNew),
    });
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
      temperature,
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

const LIST_TIMEOUT_MS = 30000;

/** 拉取厂商可用模型清单：OpenAI 兼容 /models；Anthropic 走同构 /v1/models。未传 Key 时回落到环境变量 */
export async function listProviderModels(
  provider: string,
  apiKey?: string | null,
  apiBase?: string | null
): Promise<{ id: string; name: string }[]> {
  const base = (apiBase || DEFAULT_BASES[provider] || '').replace(/\/$/, '');
  if (!base) throw new AIError('该厂商没有默认服务地址，请先填写 API Base', 'NO_BASE');
  const key = (apiKey || '').trim() || process.env[ENV_KEYS[provider] || ''] || '';
  if (!key) throw new AIError('请填写该厂商的 API Key（或在服务器配置对应环境变量）后再拉取', 'NO_KEY');
  const headers: Record<string, string> =
    provider === 'anthropic'
      ? { 'x-api-key': key, 'anthropic-version': '2023-06-01' }
      : { Authorization: `Bearer ${key}` };
  const data = await requestJSON(`${base}/models`, { method: 'GET', headers }, LIST_TIMEOUT_MS);
  const rows: any[] = Array.isArray(data?.data) ? data.data : [];
  const list = rows
    .map((m) => ({ id: String(m?.id ?? m?.name ?? '').trim(), name: String(m?.display_name ?? m?.id ?? '').trim() }))
    .filter((m) => m.id)
    .sort((a, b) => a.id.localeCompare(b.id));
  if (!list.length) throw new AIError('该账号下没有可用模型，请检查 API Base 与账号权限', 'EMPTY_LIST');
  return list;
}

function cacheKey(model: ModelConfig, prompt: string, taskKey: string): string {
  return createHash('sha256').update(`${model.id}|${taskKey}|${prompt}`).digest('hex');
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

export async function generate(opts: GenerateOptions): Promise<GenerateResult> {
  const db = getDb();
  const task = getTaskPrice(opts.taskKey);
  const lockedModel = opts.workId
    ? ((db.prepare(`SELECT locked_model FROM works WHERE id = ?`).get(opts.workId) as { locked_model: string | null } | undefined)
        ?.locked_model ?? null)
    : null;
  const model = opts.modelId
    ? (getModels().find((m) => m.id === opts.modelId) ?? pickModel(lockedModel))
    : pickModel(lockedModel);
  if (!model) throw new AIError('没有可用的模型配置，请先在运营后台接入并启用模型', 'NO_MODEL');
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
  const estimate = estimateCost(task, model, opts.user.plan, inputTokens, expectedOut);

  if (task && estimate > 0 && opts.user.role !== 'admin') {
    const balance = db.prepare(`SELECT points, quota_points FROM users WHERE id = ?`).get(opts.user.id) as
      | { points: number; quota_points: number }
      | undefined;
    if (!balance || balance.points + balance.quota_points < estimate) {
      throw new AIError(`积分不足。本任务预计消耗 ${estimate} 积分，当前余额 ${Math.round((balance?.points ?? 0) + (balance?.quota_points ?? 0))}。`, 'INSUFFICIENT');
    }
  }

  const useCache = opts.useCache ?? !['write_chapter', 'continue_chapter', 'chat_command'].includes(opts.taskKey);
  const key = cacheKey(model, opts.prompt, opts.taskKey);
  if (useCache) {
    const cached = db.prepare(`SELECT content FROM ai_cache WHERE hash = ?`).get(key) as { content: string } | undefined;
    if (cached) {
      const cachedCost = task ? round1(estimate * 0.3) : 0;
      let quotaUsed = 0;
      let pointsUsed = 0;
      if (cachedCost > 0 && opts.user.role !== 'admin') {
        const charged = debitUser(opts.user, cachedCost, `缓存命中 · ${task?.name ?? opts.taskKey}`);
        quotaUsed = charged.quotaUsed;
        pointsUsed = charged.pointsUsed;
      }
      db.prepare(
        `INSERT INTO usage_logs (user_id, work_id, chapter_id, module, task_key, model_label, tier, input_tokens, output_tokens, points, status, cache_hit, note)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'success', 1, ?)`
      ).run(opts.user.id, opts.workId ?? null, opts.chapterId ?? null, opts.module, opts.taskKey, model.label, model.tier, inputTokens, 0, cachedCost, '缓存命中，仅计增量成本');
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
        quotaUsed,
        pointsUsed,
      };
    }
  }

  let charged = { quotaUsed: 0, pointsUsed: 0 };
  if (task && estimate > 0 && opts.user.role !== 'admin') {
    charged = debitUser(opts.user, estimate, `${task.name} · ${model.label}`);
  }

  let content: string;
  let finalIn = inputTokens;
  let finalOut = expectedOut;
  let cost = estimate;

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
          model.provider === 'anthropic'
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
  } catch (err) {
    if (charged.quotaUsed || charged.pointsUsed) {
      refundUser(opts.user.id, charged.quotaUsed, charged.pointsUsed, '生成失败 · 自动退还');
    }
    db.prepare(
      `INSERT INTO usage_logs (user_id, work_id, chapter_id, module, task_key, model_label, tier, input_tokens, output_tokens, points, status, cache_hit, note)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 'failed', 0, ?)`
    ).run(
      opts.user.id,
      opts.workId ?? null,
      opts.chapterId ?? null,
      opts.module,
      opts.taskKey,
      model.label,
      model.tier,
      inputTokens,
      err instanceof Error ? err.message.slice(0, 200) : '生成失败'
    );
    throw err instanceof AIError ? err : new AIError(err instanceof Error ? err.message : '生成失败', 'PROVIDER_ERROR');
  }

  const actualCost = task ? estimateCost(task, model, opts.user.plan, finalIn, finalOut) : 0;
  cost = actualCost;
  if (opts.user.role !== 'admin' && task) {
    const diff = round1(actualCost - estimate);
    if (diff > 0.05) {
      try {
        const extra = debitUser(opts.user, diff, `${task.name} · 用量补扣`);
        charged = { quotaUsed: charged.quotaUsed + extra.quotaUsed, pointsUsed: charged.pointsUsed + extra.pointsUsed };
      } catch {
        // 补扣失败不阻断产出，按预扣结算
      }
    } else if (diff < -0.05) {
      const refundTotal = Math.min(round1(-diff), charged.quotaUsed + charged.pointsUsed);
      const refundPoints = Math.min(refundTotal, charged.pointsUsed);
      const refundQuota = Math.min(round1(refundTotal - refundPoints), charged.quotaUsed);
      if (refundPoints + refundQuota > 0) {
        refundUser(opts.user.id, refundQuota, refundPoints, '用量结算 · 退还差额');
        charged.quotaUsed = round1(charged.quotaUsed - refundQuota);
        charged.pointsUsed = round1(charged.pointsUsed - refundPoints);
        cost = round1(estimate - refundTotal);
      }
    }
  }

  db.prepare(
    `INSERT INTO usage_logs (user_id, work_id, chapter_id, module, task_key, model_label, tier, input_tokens, output_tokens, points, status, cache_hit, note)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'success', 0, ?)`
  ).run(
    opts.user.id,
    opts.workId ?? null,
    opts.chapterId ?? null,
    opts.module,
    opts.taskKey,
    model.label,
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
  const task = getTaskPrice(opts.taskKey);
  const lockedModel = opts.workId
    ? ((db.prepare(`SELECT locked_model FROM works WHERE id = ?`).get(opts.workId) as { locked_model: string | null } | undefined)
        ?.locked_model ?? null)
    : null;
  const model = opts.modelId ? (getModels().find((m) => m.id === opts.modelId) ?? pickModel(lockedModel)) : pickModel(lockedModel);
  if (!model) throw new AIError('没有可用的模型配置，请先在运营后台接入并启用模型', 'NO_MODEL');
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
  const estimate = estimateCost(task, model, opts.user.plan, inputTokens, expectedOut);

  if (task && estimate > 0 && opts.user.role !== 'admin') {
    const balance = db.prepare(`SELECT points, quota_points FROM users WHERE id = ?`).get(opts.user.id) as
      | { points: number; quota_points: number }
      | undefined;
    if (!balance || balance.points + balance.quota_points < estimate) {
      throw new AIError(
        `积分不足。本任务预计消耗 ${estimate} 积分，当前余额 ${Math.round((balance?.points ?? 0) + (balance?.quota_points ?? 0))}。`,
        'INSUFFICIENT'
      );
    }
  }

  let charged = { quotaUsed: 0, pointsUsed: 0 };
  if (task && estimate > 0 && opts.user.role !== 'admin') {
    charged = debitUser(opts.user, estimate, `${task.name} · ${model.label}`);
  }

  const fail = (err: unknown, note: string) => {
    if (charged.quotaUsed || charged.pointsUsed) {
      refundUser(opts.user.id, charged.quotaUsed, charged.pointsUsed, '生成中断 · 自动退还');
    }
    db.prepare(
      `INSERT INTO usage_logs (user_id, work_id, chapter_id, module, task_key, model_label, tier, input_tokens, output_tokens, points, status, cache_hit, note)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 'failed', 0, ?)`
    ).run(
      opts.user.id,
      opts.workId ?? null,
      opts.chapterId ?? null,
      opts.module,
      opts.taskKey,
      model.label,
      model.tier,
      inputTokens,
      note.slice(0, 200)
    );
    return err instanceof AIError ? err : new AIError(err instanceof Error ? err.message : '生成失败', 'PROVIDER_ERROR');
  };

  let content = '';
  let finalIn = inputTokens;
  let finalOut = expectedOut;

  try {
    if (model.provider === 'anthropic') {
      // Anthropic 走一次性返回，行为与非流式一致
      const r = await callAnthropic(creds.base, creds.keys[0], model, opts.prompt, opts.maxTokens ?? 4096, opts.temperature ?? 0.7);
      content = r.content;
      finalIn = r.inputTokens;
      finalOut = r.outputTokens;
      onDelta(content);
    } else {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), STREAM_TIMEOUT_MS);
      // 客户端断开（用户点停止 / 关页面）时同步中止上游，避免白烧 token
      const onAbort = () => controller.abort();
      if (opts.signal) {
        if (opts.signal.aborted) controller.abort();
        else opts.signal.addEventListener('abort', onAbort, { once: true });
      }
      let usage: { prompt_tokens?: number; completion_tokens?: number } | null = null;
      try {
        const streamUrl = `${creds.base}/chat/completions`;
        const streamHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${creds.keys[0]}` };
        const maxTok = opts.maxTokens ?? 4096;
        const temp = opts.temperature ?? 0.7;
        const preferNew = prefersNewTokenField(model.model_id);

        const openStream = (newField: boolean) =>
          fetch(streamUrl, {
            method: 'POST',
            headers: streamHeaders,
            signal: controller.signal,
            body: chatBody(model, opts.prompt, maxTok, temp, true, newField),
          });

        let res = await openStream(preferNew);
        if (!res.ok) {
          const text = await res.text().catch(() => '');
          // 只认 max_completion_tokens 的模型：换字段再试一次
          if (res.status === 400 && /max_tokens|max_completion_tokens/i.test(text)) {
            res = await openStream(!preferNew);
            if (!res.ok) {
              const retryText = await res.text().catch(() => '');
              throw httpError(res.status, retryText);
            }
          } else {
            throw httpError(res.status, text);
          }
        }
        if (!res.body) throw new AIError('模型没有返回数据流', 'BAD_RESPONSE');

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';
          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed.startsWith('data:')) continue;
            const payload = trimmed.slice(5).trim();
            if (!payload || payload === '[DONE]') continue;
            try {
              const json = JSON.parse(payload);
              const delta = json?.choices?.[0]?.delta?.content;
              if (typeof delta === 'string' && delta) {
                content += delta;
                onDelta(delta);
              }
              if (json?.usage) usage = json.usage;
            } catch {
              // 单行解析失败不影响整体流
            }
          }
        }
      } finally {
        clearTimeout(timer);
        opts.signal?.removeEventListener('abort', onAbort);
      }

      if (!content.trim()) {
        throw new AIError('模型返回为空，可能触发了内容审核，请调整提示词后重试', 'EMPTY_RESPONSE');
      }
      finalIn = usage?.prompt_tokens ?? inputTokens;
      finalOut = usage?.completion_tokens ?? estimateTokens(content);
    }
  } catch (err) {
    const aborted = err instanceof Error && (err.name === 'AbortError' || opts.signal?.aborted);
    if (aborted) {
      throw fail(new AIError('已停止生成，本次消耗的积分已全额退回', 'ABORTED'), '用户中断');
    }
    throw fail(err, err instanceof Error ? err.message : '生成失败');
  }

  const actualCost = task ? estimateCost(task, model, opts.user.plan, finalIn, finalOut) : 0;
  if (opts.user.role !== 'admin' && task) {
    const diff = round1(actualCost - estimate);
    if (diff > 0.05) {
      try {
        const extra = debitUser(opts.user, diff, `${task.name} · 用量补扣`);
        charged = { quotaUsed: charged.quotaUsed + extra.quotaUsed, pointsUsed: charged.pointsUsed + extra.pointsUsed };
      } catch {
        // 补扣失败不阻断产出，按预扣结算
      }
    } else if (diff < -0.05) {
      const refundTotal = Math.min(round1(-diff), charged.quotaUsed + charged.pointsUsed);
      const refundPoints = Math.min(refundTotal, charged.pointsUsed);
      const refundQuota = Math.min(round1(refundTotal - refundPoints), charged.quotaUsed);
      if (refundPoints + refundQuota > 0) {
        refundUser(opts.user.id, refundQuota, refundPoints, '用量结算 · 退还差额');
        charged.quotaUsed = round1(charged.quotaUsed - refundQuota);
        charged.pointsUsed = round1(charged.pointsUsed - refundPoints);
      }
    }
  }

  db.prepare(
    `INSERT INTO usage_logs (user_id, work_id, chapter_id, module, task_key, model_label, tier, input_tokens, output_tokens, points, status, cache_hit, note)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'success', 0, ?)`
  ).run(
    opts.user.id,
    opts.workId ?? null,
    opts.chapterId ?? null,
    opts.module,
    opts.taskKey,
    model.label,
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
  };
}

export interface ImageResult {
  buffer: Buffer;
  mime: string;
  cost: number;
  model: string;
}

const IMAGE_TIMEOUT_MS = 180000;

/**
 * 图像生成（封面用）。
 *
 * 与对话链路分开的原因：
 * - 走的是 `images/generations` 而不是 `chat/completions`；
 * - 按「次」计费，不按 token；
 * - 模型来源是 kind='image' 的那一份配置，跟正文模型互不干扰。
 *
 * 计费沿用同一套：先预扣，失败全额退。
 */
export async function generateImage(
  user: User,
  opts: {
    prompt: string;
    size?: string;
    modelId?: number | null;
    taskKey?: string;
    workId?: number | null;
    module?: string;
    note?: string;
  }
): Promise<ImageResult> {
  const db = getDb();
  const taskKey = opts.taskKey ?? 'cover_image';
  const task = getTaskPrice(taskKey);
  const model = pickImageModel(opts.modelId);
  if (!model) {
    throw new AIError('还没有配置图像模型。请到运营后台新增一个模型，并把类型设为「图像」', 'NO_IMAGE_MODEL');
  }
  const creds = resolveCredentials(model);
  if (!creds.keys.length) throw new AIError(`图像模型「${model.label}」还没有配置 API Key`, 'NO_KEY');
  if (!creds.base) throw new AIError('图像模型没有配置服务地址（API Base）', 'NO_BASE');

  const estimate = task ? round1(task.points * getPlanDiscount(user.plan)) : 0;
  let charged = { quotaUsed: 0, pointsUsed: 0 };

  if (estimate > 0 && user.role !== 'admin') {
    const balance = db.prepare(`SELECT points, quota_points FROM users WHERE id = ?`).get(user.id) as
      | { points: number; quota_points: number }
      | undefined;
    if (!balance || balance.points + balance.quota_points < estimate) {
      throw new AIError(`积分不足。封面生成需要 ${estimate} 积分。`, 'INSUFFICIENT');
    }
    charged = debitUser(user, estimate, `${task!.name} · ${model.label}`);
  }

  const logUsage = (status: string, note: string) =>
    db
      .prepare(
        `INSERT INTO usage_logs (user_id, work_id, chapter_id, module, task_key, model_label, tier, input_tokens, output_tokens, points, status, cache_hit, note)
         VALUES (?, ?, NULL, ?, ?, ?, ?, 0, 0, ?, ?, 0, ?)`
      )
      .run(user.id, opts.workId ?? null, opts.module ?? '封面', taskKey, model.label, model.tier, status === 'success' ? estimate : 0, status, note.slice(0, 200));

  let buffer: Buffer | null = null;
  let mime = 'image/png';

  try {
    const res = await fetch(`${creds.base}/images/generations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${creds.keys[0]}` },
      signal: AbortSignal.timeout(IMAGE_TIMEOUT_MS),
      body: JSON.stringify({
        model: model.model_id,
        prompt: opts.prompt,
        n: 1,
        size: opts.size ?? '1024x1536',
        response_format: 'b64_json',
      }),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw httpError(res.status, text);
    }
    const data: any = await res.json();
    const item = data?.data?.[0];
    if (typeof item?.b64_json === 'string' && item.b64_json) {
      buffer = Buffer.from(item.b64_json, 'base64');
    } else if (typeof item?.url === 'string' && item.url) {
      // 部分厂商只回 URL，这里下载下来统一存本地，避免外链过期
      const img = await fetch(item.url, { signal: AbortSignal.timeout(60000) });
      if (!img.ok) throw new AIError('图片下载失败，请重试', 'BAD_RESPONSE');
      buffer = Buffer.from(await img.arrayBuffer());
      mime = img.headers.get('content-type') || 'image/png';
    }
    if (!buffer || buffer.length < 800) {
      throw new AIError('模型没有返回有效图片，请换一个图像模型或调整描述后重试', 'EMPTY_RESPONSE');
    }

    logUsage('success', opts.note ?? '封面生成');
    return { buffer, mime, cost: estimate, model: model.label };
  } catch (err) {
    if (charged.quotaUsed || charged.pointsUsed) {
      refundUser(user.id, charged.quotaUsed, charged.pointsUsed, '封面生成失败 · 自动退还');
    }
    logUsage('failed', err instanceof Error ? err.message : '封面生成失败');
    throw err instanceof AIError ? err : new AIError(err instanceof Error ? err.message : '封面生成失败', 'PROVIDER_ERROR');
  }
}
