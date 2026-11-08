import type { ModelConfig, Plan, TaskPrice, User } from './types';

export const RECHARGE_PACKAGES = [
  { key: 'p1000', points: 1000, price: 10, bonus: 0, name: '尝鲜包' },
  { key: 'p3000', points: 3000, price: 28, bonus: 200, name: '日更包' },
  { key: 'p8000', points: 8000, price: 68, bonus: 800, name: '长稿包' },
  { key: 'p20000', points: 20000, price: 158, bonus: 3000, name: '工作室包' },
];

/** 算力点与人民币的统一换算：1000 点 = ¥10，即 1 元 = 100 点 */
export const POINTS_PER_YUAN = 100;

/** 缓存命中折扣：只对输入 token 计费，并按输入单价的 30% 结算（输出不计费） */
export const CACHE_HIT_INPUT_RATIO = 0.3;

export const PLAN_INFO: Record<
  Plan,
  {
    name: string;
    price: number;
    discount: number;
    quota: number;
    chapterLimit: number;
    perks: string[];
    tagline: string;
  }
> = {
  free: {
    name: '免费',
    price: 0,
    discount: 1,
    quota: 0,
    chapterLimit: 150,
    tagline: '尝鲜全部模块，标准模型可用',
    perks: ['注册赠 8000 积分', '每日签到领积分', '标准档模型', '单章消耗上限 150'],
  },
  vip: {
    name: 'VIP',
    price: 39,
    discount: 0.9,
    quota: 12000,
    chapterLimit: 400,
    tagline: '每月额度稳定日更，旗舰模型用得起',
    perks: ['每月 12000 额度积分', '全部模型可用', '积分消耗九折', '优先队列路由', '单章消耗上限 400'],
  },
  svip: {
    name: 'SVIP',
    price: 99,
    discount: 0.7,
    quota: 40000,
    chapterLimit: 900,
    tagline: '写作成本降到最低，新能力第一时间用上',
    perks: ['每月 40000 额度积分', '旗舰模型不限次', '积分消耗七折', '上下文优化全量放开', '应急透支 + 多作品协作'],
  },
};

export function planDiscount(plan: Plan): number {
  return PLAN_INFO[plan]?.discount ?? 1;
}

export function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/** 计费最小粒度 0.001 点，避免低价模型的小请求被抹成 0 */
export function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

export function yuanToPoints(yuan: number): number {
  return round3(yuan * POINTS_PER_YUAN);
}

/** 文本模型输入价（元 / 1M tokens），兼容旧模型未写新字段的情况 */
export function modelPriceIn(model: ModelConfig): number {
  if (model.price_in > 0) return model.price_in;
  return round3((model.input_rate ?? 0) * 10);
}

/** 文本模型输出价（元 / 1M tokens） */
export function modelPriceOut(model: ModelConfig): number {
  if (model.price_out > 0) return model.price_out;
  return round3((model.output_rate ?? 0) * 10);
}

/**
 * 文本结算公式：
 *   元 = 输入 tokens / 1M × 输入单价 + 输出 tokens / 1M × 输出单价
 *   算力点 = 元 × 100 × 会员折扣
 */
export function textCostPoints(
  model: ModelConfig | undefined,
  inputTokens: number,
  outputTokens: number,
  plan: Plan
): number {
  if (!model) return 0;
  const yuan =
    (Math.max(0, inputTokens) / 1_000_000) * modelPriceIn(model) +
    (Math.max(0, outputTokens) / 1_000_000) * modelPriceOut(model);
  return round3(yuanToPoints(yuan) * planDiscount(plan));
}

/**
 * 图片结算公式：
 *  - 按张：元 = 张数 × 每张单价；
 *  - 按 token（渠道按 1M tokens 报价的图片模型）：元 = 输入 / 1M × 输入价 + 输出 / 1M × 输出价。
 */
export function imageCostPoints(
  model: ModelConfig | undefined,
  opts: { count: number; inputTokens?: number; outputTokens?: number },
  plan: Plan
): number {
  if (!model) return 0;
  const count = Math.max(1, Number(opts.count) || 1);
  const yuan =
    model.price_unit === 'per_image'
      ? modelPriceIn(model) * count
      : ((Math.max(0, opts.inputTokens ?? 0) / 1_000_000) * modelPriceIn(model) +
        (Math.max(0, opts.outputTokens ?? 0) / 1_000_000) * modelPriceOut(model));
  return round3(yuanToPoints(yuan) * planDiscount(plan));
}

/**
 * 封面按清晰度档位结算：每张价格来自模型档位配置（元 / 张），再按会员折扣换算成积分。
 * 不读 price_in，避免不同档位被统一价格覆盖。
 */
export function imageTierCostPoints(tierPrice: number, plan: Plan, count = 1): number {
  const yuan = Math.max(0, Number(tierPrice) || 0) * Math.max(1, Number(count) || 1);
  return round3(yuanToPoints(yuan) * planDiscount(plan));
}

/**
 * 缓存命中结算：只对输入 token 计费，输入单价打 30%，输出 token 不计费。
 */
export function cachedCostPoints(model: ModelConfig | undefined, inputTokens: number, plan: Plan): number {
  if (!model) return 0;
  const inputPoints = yuanToPoints((Math.max(0, inputTokens) / 1_000_000) * modelPriceIn(model));
  return round3(inputPoints * CACHE_HIT_INPUT_RATIO * planDiscount(plan));
}

/**
 * 兼容旧调用方：文本按单价 × 实际 token；图片模型按张；没有模型时只回退到历史任务价。
 */
export function estimateCost(
  task: TaskPrice | undefined,
  model: ModelConfig | undefined,
  plan: Plan,
  inputTokens: number,
  outputTokens: number
): number {
  if (!model) return round1((task?.points ?? 0) * planDiscount(plan));
  if (model.kind === 'image') {
    if (model.price_unit === 'per_image') return imageCostPoints(model, { count: 1 }, plan);
    return imageCostPoints(model, { count: 1, inputTokens, outputTokens }, plan);
  }
  return textCostPoints(model, inputTokens, outputTokens, plan);
}

export function estimateTokens(text: string): number {
  const cjk = (text.match(/[\u4e00-\u9fa5]/g) || []).length;
  const other = text.length - cjk;
  return Math.max(1, Math.round(cjk * 0.9 + other * 0.3));
}

export function wordsRemaining(user: User, model: ModelConfig | undefined): number {
  const rate = (model?.per1000 ?? 6.2) * planDiscount(user.plan);
  const total = user.points + user.quota_points;
  if (rate <= 0) return 0;
  return Math.round((total / rate) * 1000);
}
