import { getDb } from './db';
import { getModelById, getTaskPrice, isModelPriced } from './billing';
import { parseImageTierConfig, tierLabel } from './image-tiers';
import {
  PLAN_INFO,
  imageCostPoints,
  modelPriceIn,
  modelPriceOut,
  planDiscount,
  round3,
  textCostPoints,
  yuanToPoints,
} from './pricing';
import { membershipSnapshot, type MembershipSnapshot } from './entitlements';
import type { ModelConfig, Plan, TaskPrice, User } from './types';

/**
 * 模型价格中心（方案 6.38）与图片按次计费（方案 6.39）。
 *
 * 三件事：
 * 1. 价格卡：每个模型一张独立价目表，不做「全平台统一价」；
 * 2. 报价快照：提交前先算 quote 并锁定价格版本，后台调价不影响已提交任务；
 * 3. 价格版本：把当时的任务价 / 模型价 / 会员折扣冻成一份可对账的快照。
 */

/** 批量出图折扣：只影响单张价格的合计，不改变已锁定的单张单价 */
export const IMAGE_BATCH_DISCOUNTS = [
  { min: 16, ratio: 0.88 },
  { min: 8, ratio: 0.92 },
  { min: 4, ratio: 0.96 },
];

export function batchDiscountFor(count: number): { ratio: number; label: string } {
  const hit = IMAGE_BATCH_DISCOUNTS.find((d) => count >= d.min);
  if (!hit) return { ratio: 1, label: '无批量折扣' };
  return { ratio: hit.ratio, label: `满 ${hit.min} 张 ${Math.round((1 - hit.ratio) * 100)}% off` };
}

export interface ModelPriceCard {
  model: ModelConfig;
  kind: 'text' | 'image';
  /** 文本：元 / 1M tokens；图片：元 / 张（最低档） */
  inputPrice: number;
  outputPrice: number;
  priceUnit: string;
  minPlan: Plan;
  /** 图片模型的清晰度档位与单价 */
  tiers: { key: string; label: string; price: number }[];
  /** 可读价格描述，列表页直接展示 */
  priceText: string;
  /** 该模型参与的任务及任务价（若配置了） */
  tasks: { taskKey: string; points: number; mode: string }[];
}

const PRICE_TASK_HINTS: Record<string, string[]> = {
  text: ['chapter_generate', 'chapter_revise', 'outline_generate', 'chat'],
  image: ['cover_generate'],
};

export function modelPriceCard(model: ModelConfig): ModelPriceCard {
  const isImage = model.kind === 'image';
  const cfg = isImage ? parseImageTierConfig(model.image_tiers) : null;
  const tiers = (cfg?.tiers || []).map((t) => ({ key: t.key, label: tierLabel(t.key), price: t.price }));
  const inputPrice = modelPriceIn(model);
  const outputPrice = modelPriceOut(model);
  const priceText = isImage
    ? tiers.length
      ? tiers.map((t) => `${t.label} ¥${t.price}/张`).join(' · ')
      : '未配置清晰度档位'
    : `输入 ¥${inputPrice}/1M · 输出 ¥${outputPrice}/1M`;

  const keys = PRICE_TASK_HINTS[isImage ? 'image' : 'text'] || [];
  const tasks = keys
    .map((k) => getTaskPrice(k))
    .filter((t): t is TaskPrice => !!t)
    .map((t) => ({ taskKey: t.task_key, points: t.points, mode: t.pricing_mode }));

  return {
    model,
    kind: isImage ? 'image' : 'text',
    inputPrice,
    outputPrice,
    priceUnit: model.price_unit,
    minPlan: (model.min_plan || 'free') as Plan,
    tiers,
    priceText,
    tasks,
  };
}

export function allModelPriceCards(): ModelPriceCard[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT * FROM models WHERE kind IN ('text','image') AND status <> 'retired' AND enabled = 1
       ORDER BY kind DESC, price_in ASC, label ASC`
    )
    .all() as ModelConfig[];
  return rows.map(modelPriceCard);
}

// ── 价格版本 ────────────────────────────────────────────────────────────

export interface PriceVersion {
  id: number;
  label: string;
  payload: string;
  task_count: number;
  model_count: number;
  note: string;
  published_by: number | null;
  created_at: string;
}

export interface PriceSnapshot {
  plans: Record<string, { name: string; price: number; discount: number; quota: number }>;
  taskPrices: { task_key: string; points: number; pricing_mode: string; enabled: number }[];
  models: {
    id: number;
    label: string;
    kind: string;
    price_in: number;
    price_out: number;
    price_unit: string;
    image_tiers: string;
    min_plan: string;
  }[];
}

export function buildPriceSnapshot(): PriceSnapshot {
  const db = getDb();
  const taskPrices = db
    .prepare(`SELECT task_key, points, pricing_mode, enabled FROM task_prices ORDER BY task_key`)
    .all() as PriceSnapshot['taskPrices'];
  const models = db
    .prepare(
      `SELECT id, label, kind, price_in, price_out, price_unit, image_tiers, COALESCE(min_plan,'free') AS min_plan
       FROM models WHERE kind IN ('text','image') ORDER BY id`
    )
    .all() as PriceSnapshot['models'];
  const plans: PriceSnapshot['plans'] = {};
  for (const plan of ['free', 'vip', 'svip'] as Plan[]) {
    const info = PLAN_INFO[plan];
    plans[plan] = { name: info.name, price: info.price, discount: info.discount, quota: info.quota };
  }
  return { plans, taskPrices, models };
}

export function publishPriceVersion(input: { label?: string; note?: string; publishedBy?: number | null }): {
  ok: boolean;
  id?: number;
  taskCount?: number;
  modelCount?: number;
  error?: string;
} {
  const snap = buildPriceSnapshot();
  if (!snap.taskPrices.length && !snap.models.length) return { ok: false, error: '还没有任何价格配置，无法发布版本' };
  const stamp = new Date().toLocaleString('sv-SE').replace('T', ' ').slice(0, 16);
  const info = getDb()
    .prepare(
      `INSERT INTO price_versions (label, payload, task_count, model_count, note, published_by) VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(
      String(input.label || `价格版本 ${stamp}`).slice(0, 60),
      JSON.stringify(snap),
      snap.taskPrices.length,
      snap.models.length,
      String(input.note || '').slice(0, 300),
      input.publishedBy ?? null
    );
  return { ok: true, id: Number(info.lastInsertRowid), taskCount: snap.taskPrices.length, modelCount: snap.models.length };
}

export function listPriceVersions(limit = 20): PriceVersion[] {
  return getDb()
    .prepare(`SELECT * FROM price_versions ORDER BY id DESC LIMIT ?`)
    .all(limit) as PriceVersion[];
}

export function getPriceVersion(id: number): PriceVersion | undefined {
  return getDb().prepare(`SELECT * FROM price_versions WHERE id = ?`).get(id) as PriceVersion | undefined;
}

export function latestPriceVersionId(): number | null {
  const row = getDb().prepare(`SELECT id FROM price_versions ORDER BY id DESC LIMIT 1`).get() as { id: number } | undefined;
  return row?.id ?? null;
}

export interface PriceDiff {
  taskPrices: { key: string; from: number | null; to: number | null }[];
  models: { id: number; label: string; field: string; from: string | number | null; to: string | number | null }[];
  plans: { plan: string; field: string; from: string | number | null; to: string | number | null }[];
}

/** 两个价格版本的差异，用于「这次调价到底动了什么」 */
export function diffPriceVersions(fromId: number, toId: number): PriceDiff | { error: string } {
  const a = getPriceVersion(fromId);
  const b = getPriceVersion(toId);
  if (!a || !b) return { error: '价格版本不存在' };
  const pa = JSON.parse(a.payload) as PriceSnapshot;
  const pb = JSON.parse(b.payload) as PriceSnapshot;

  const taskPrices: PriceDiff['taskPrices'] = [];
  const keys = new Set([...pa.taskPrices.map((t) => t.task_key), ...pb.taskPrices.map((t) => t.task_key)]);
  for (const key of keys) {
    const from = pa.taskPrices.find((t) => t.task_key === key)?.points ?? null;
    const to = pb.taskPrices.find((t) => t.task_key === key)?.points ?? null;
    if (from !== to) taskPrices.push({ key, from, to });
  }

  const models: PriceDiff['models'] = [];
  for (const mb of pb.models) {
    const ma = pa.models.find((m) => m.id === mb.id);
    if (!ma) {
      models.push({ id: mb.id, label: mb.label, field: '新增模型', from: null, to: mb.label });
      continue;
    }
    for (const field of ['price_in', 'price_out', 'min_plan'] as const) {
      if (ma[field] !== mb[field]) models.push({ id: mb.id, label: mb.label, field, from: ma[field], to: mb[field] });
    }
  }

  const plans: PriceDiff['plans'] = [];
  for (const plan of Object.keys(pb.plans)) {
    const a1 = pa.plans[plan];
    const b1 = pb.plans[plan];
    if (!a1) continue;
    for (const field of ['price', 'discount', 'quota'] as const) {
      if (a1[field] !== b1[field]) plans.push({ plan, field, from: a1[field], to: b1[field] });
    }
  }

  return { taskPrices, models, plans };
}

// ── 报价快照 ────────────────────────────────────────────────────────────

export interface Quote {
  id: number;
  user_id: number;
  work_id: number | null;
  kind: 'text' | 'image';
  task_key: string;
  model_id: number | null;
  price_version_id: number | null;
  unit: string;
  estimate: string;
  points: number;
  status: 'open' | 'locked' | 'settled' | 'void';
  expires_at: string | null;
  task_id: string;
  settled_points: number | null;
  created_at: string;
  settled_at: string | null;
}

export interface QuoteView {
  quoteId: number;
  kind: 'text' | 'image';
  taskKey: string;
  modelId: number | null;
  modelLabel: string;
  priceVersion: number | null;
  unitPrices: Record<string, number | string>;
  estimate: Record<string, number | string>;
  /** 会员折扣系数（1 表示无折扣） */
  membershipDiscount: number;
  /** 会员状态快照，界面用来提示「到期后价格会变」 */
  membership: MembershipSnapshot;
  points: number;
  /** 预计最低/最高：文本按 ±30% 输出波动给区间，图片按张数固定 */
  minPoints: number;
  maxPoints: number;
  deductible: { quota: number; points: number };
  expiresAt: string;
}

function expiresIn(minutes: number): string {
  const d = new Date(Date.now() + minutes * 60_000);
  return d.toLocaleString('sv-SE').replace('T', ' ').slice(0, 19);
}

/**
 * 文本报价（方案 6.38.2）。输入用量是已知的，输出给区间：
 * 用户看到的是「预计最高花多少」，不是事后才知道的一条账单。
 */
export function quoteText(
  user: Pick<User, 'id' | 'plan' | 'points' | 'quota_points'> & Parameters<typeof membershipSnapshot>[0],
  input: { modelId: number; inputTokens: number; outputTokens: number; taskKey?: string; workId?: number | null }
): QuoteView | { error: string } {
  const model = getModelById(input.modelId);
  if (!model) return { error: '模型不存在' };
  if (model.kind !== 'text') return { error: '该模型不是文本模型' };
  if (!isModelPriced(model)) return { error: '该模型尚未定价，不能报价' };

  const snap = membershipSnapshot(user);
  const discount = planDiscount(snap.effectivePlan as Plan);
  const inTokens = Math.max(0, Math.round(input.inputTokens));
  const outTokens = Math.max(1, Math.round(input.outputTokens));
  const points = textCostPoints(model, inTokens, outTokens, snap.effectivePlan as Plan);
  const minPoints = textCostPoints(model, inTokens, Math.round(outTokens * 0.7), snap.effectivePlan as Plan);
  const maxPoints = textCostPoints(model, inTokens, Math.round(outTokens * 1.3), snap.effectivePlan as Plan);

  const db = getDb();
  const pv = latestPriceVersionId();
  const info = db
    .prepare(
      `INSERT INTO billing_quotes (user_id, work_id, kind, task_key, model_id, price_version_id, unit, estimate, points, status, expires_at)
       VALUES (?, ?, 'text', ?, ?, ?, ?, ?, ?, 'open', ?)`
    )
    .run(
      user.id,
      input.workId ?? null,
      String(input.taskKey || 'text_generate'),
      model.id,
      pv,
      JSON.stringify({ priceIn: modelPriceIn(model), priceOut: modelPriceOut(model), currency: model.currency, per: '1M tokens' }),
      JSON.stringify({ inputTokens: inTokens, outputTokens: outTokens }),
      points,
      expiresIn(30)
    );

  return {
    quoteId: Number(info.lastInsertRowid),
    kind: 'text',
    taskKey: String(input.taskKey || 'text_generate'),
    modelId: model.id,
    modelLabel: model.label,
    priceVersion: pv,
    unitPrices: { 输入: modelPriceIn(model), 输出: modelPriceOut(model), 币种: model.currency },
    estimate: { 输入tokens: inTokens, 输出tokens: outTokens },
    membershipDiscount: discount,
    membership: snap,
    points,
    minPoints,
    maxPoints,
    deductible: { quota: Number(user.quota_points ?? 0), points: Number(user.points ?? 0) },
    expiresAt: expiresIn(30),
  };
}

/**
 * 图片报价（方案 6.39.3）：
 * 单张价 × 张数 × 批量折扣 − 会员折扣，按次计费，不按 token。
 */
export function quoteImage(
  user: Pick<User, 'id' | 'plan' | 'points' | 'quota_points'> & Parameters<typeof membershipSnapshot>[0],
  input: { modelId: number; tier: string; count: number; taskKey?: string; workId?: number | null }
): QuoteView | { error: string } {
  // 图片模型的价格在 image_tiers 里，不依赖 price_in，所以这里不用 getImageModels 的「已定价」过滤
  const model = getModelById(input.modelId);
  if (!model || model.kind !== 'image') return { error: '图片模型不存在或不是图片类型' };
  if (model.status !== 'active' || model.enabled !== 1) return { error: '该图片模型未启用，不能报价' };
  const cfg = parseImageTierConfig(model.image_tiers);
  const tier = cfg.tiers.find((t) => t.key === input.tier) || cfg.tiers[0];
  if (!tier || tier.price <= 0) return { error: '该模型没有可用的清晰度档位价格' };

  const snap = membershipSnapshot(user);
  const count = Math.max(1, Math.min(50, Math.round(input.count) || 1));
  const batch = batchDiscountFor(count);
  const perImagePoints = round3(yuanToPoints(tier.price) * planDiscount(snap.effectivePlan as Plan));
  // 批量折扣作用在合计上，账单里仍能看到原始单张价
  const points = round3(perImagePoints * count * batch.ratio);

  const pv = latestPriceVersionId();
  const info = getDb()
    .prepare(
      `INSERT INTO billing_quotes (user_id, work_id, kind, task_key, model_id, price_version_id, unit, estimate, points, status, expires_at)
       VALUES (?, ?, 'image', ?, ?, ?, ?, ?, ?, 'open', ?)`
    )
    .run(
      user.id,
      input.workId ?? null,
      String(input.taskKey || 'cover_generate'),
      model.id,
      pv,
      JSON.stringify({ perImageYuan: tier.price, tier: tier.key, currency: model.currency, mode: cfg.mode }),
      JSON.stringify({ count, batchRatio: batch.ratio }),
      points,
      expiresIn(30)
    );

  return {
    quoteId: Number(info.lastInsertRowid),
    kind: 'image',
    taskKey: String(input.taskKey || 'cover_generate'),
    modelId: model.id,
    modelLabel: model.label,
    priceVersion: pv,
    unitPrices: { 单张: tier.price, 档位: tierLabel(tier.key), 币种: model.currency },
    estimate: { 张数: count, 批量折扣: batch.label },
    membershipDiscount: planDiscount(snap.effectivePlan as Plan),
    membership: snap,
    points,
    minPoints: points,
    maxPoints: points,
    deductible: { quota: Number(user.quota_points ?? 0), points: Number(user.points ?? 0) },
    expiresAt: expiresIn(30),
  };
}

export function getQuote(id: number): Quote | undefined {
  return getDb().prepare(`SELECT * FROM billing_quotes WHERE id = ?`).get(id) as Quote | undefined;
}

/** 锁定报价：写入 task_id，此后调价不影响这一单 */
export function lockQuote(userId: number, quoteId: number, taskId: string): { ok: boolean; error?: string } {
  const q = getQuote(quoteId);
  if (!q) return { ok: false, error: '报价不存在' };
  if (q.user_id !== userId) return { ok: false, error: '无权使用该报价' };
  if (q.status !== 'open') return { ok: false, error: `该报价当前状态为 ${q.status}，不能重复锁定` };
  const r = getDb()
    .prepare(`UPDATE billing_quotes SET status = 'locked', task_id = ? WHERE id = ? AND status = 'open'`)
    .run(taskId.slice(0, 80), quoteId);
  return r.changes ? { ok: true } : { ok: false, error: '锁定失败，请重新报价' };
}

/**
 * 结算：按实际用量结算，同一 quote 只能结算一次（6.38.7 幂等要求）。
 * settledPoints 允许与预估价不同（文本输出量不可预知），但必须带同一个 quoteId。
 */
export function settleQuote(userId: number, quoteId: number, settledPoints: number): { ok: boolean; error?: string } {
  const q = getQuote(quoteId);
  if (!q) return { ok: false, error: '报价不存在' };
  if (q.user_id !== userId) return { ok: false, error: '无权结算该报价' };
  if (q.status === 'settled') return { ok: false, error: '该报价已结算过，不能重复扣费' };
  if (q.status === 'void') return { ok: false, error: '该报价已作废' };
  const value = round3(Math.max(0, Number(settledPoints) || 0));
  const r = getDb()
    .prepare(
      `UPDATE billing_quotes SET status = 'settled', settled_points = ?, settled_at = datetime('now','localtime') WHERE id = ? AND status IN ('open','locked')`
    )
    .run(value, quoteId);
  return r.changes ? { ok: true } : { ok: false, error: '结算失败，请重试' };
}

/** 作废：失败/取消时释放冻结额，不产生账单 */
export function voidQuote(userId: number, quoteId: number): { ok: boolean; error?: string } {
  const q = getQuote(quoteId);
  if (!q) return { ok: false, error: '报价不存在' };
  if (q.user_id !== userId) return { ok: false, error: '无权操作该报价' };
  if (q.status === 'settled') return { ok: false, error: '已结算的报价不能作废' };
  getDb().prepare(`UPDATE billing_quotes SET status = 'void' WHERE id = ?`).run(quoteId);
  return { ok: true };
}

export function listQuotes(userId: number, limit = 20): Quote[] {
  return getDb()
    .prepare(`SELECT * FROM billing_quotes WHERE user_id = ? ORDER BY id DESC LIMIT ?`)
    .all(userId, limit) as Quote[];
}

/** 图片任务结果对账：请求张数 vs 成功张数，按成功张数结算（6.39.3） */
export function imageSettlementPoints(points: number, requested: number, succeeded: number): number {
  const req = Math.max(1, requested);
  const ok = Math.max(0, Math.min(req, succeeded));
  return round3((points / req) * ok);
}

/** 生成前展示用：不同档位 × 张数的价格矩阵，避免用户点开才知道多少钱 */
export function imagePriceMatrix(model: ModelConfig, plan: Plan, counts = [1, 4, 8]) {
  const cfg = parseImageTierConfig(model.image_tiers);
  return cfg.tiers.map((t) => ({
    tier: t.key,
    label: tierLabel(t.key),
    perImage: t.price,
    rows: counts.map((count) => ({
      count,
      points: round3(yuanToPoints(t.price) * planDiscount(plan) * count * batchDiscountFor(count).ratio),
    })),
  }));
}

export { imageCostPoints };
