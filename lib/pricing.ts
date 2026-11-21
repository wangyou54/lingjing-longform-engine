import type { BillingMode, ModelConfig, Plan, SubTier, TaskPrice, User, VipTier } from './types';

export const BILLING_MODES: Record<
  BillingMode,
  { key: BillingMode; label: string; badge: string; desc: string; order: string }
> = {
  auto: {
    key: 'auto',
    label: '智能推荐（先限时后永久）',
    badge: '默认',
    desc: '优先消耗限时体验积分与周期/窗口刷新额度，最大限度保留永久算力积分。',
    order: '①体验池 → ②订阅窗口 → ③VIP周期 → ④永久算力',
  },
  prefer_sub: {
    key: 'prefer_sub',
    label: '优先消耗订阅窗口额度',
    badge: '重度刷新',
    desc: '直接消耗每 3~5 小时自动刷新的订阅池（未用完会重置），保留永久/VIP池备用。',
    order: '①订阅窗口 → ②体验池 → ③VIP周期 → ④永久算力',
  },
  prefer_vip: {
    key: 'prefer_vip',
    label: '优先消耗 VIP 周期额度',
    badge: 'VIP 优先',
    desc: '优先耗完当期 VIP/计量包周期池，体验池与永久算力积分暂存留作后备。',
    order: '①VIP周期 → ②体验池 → ③订阅窗口 → ④永久算力',
  },
  prefer_points: {
    key: 'prefer_points',
    label: '优先消耗永久算力积分',
    badge: '直扣积分',
    desc: '先使用充值的永久算力积分，保护订阅短窗与 VIP 周期额度留待突发长篇集中爆更。',
    order: '①永久算力 → ②VIP周期 → ③订阅窗口 → ④体验池',
  },
};

export const PERMANENT_PACKS = [
  { key: 'p450', name: '体验包', points: 450, bonus: 0, price: 5.9, unitNote: '¥1.31 / 百点' },
  { key: 'p780', name: '轻量包', points: 780, bonus: 0, price: 9.9, unitNote: '¥1.27 / 百点' },
  { key: 'p2450', name: '创作包', points: 2250, bonus: 200, price: 29.9, unitNote: '¥1.22 / 百点' },
  { key: 'p6800', name: '日更包', points: 6100, bonus: 700, price: 79, unitNote: '¥1.16 / 百点' },
  { key: 'p18000', name: '长篇大包', points: 15500, bonus: 2500, price: 198, unitNote: '¥1.10 / 百点' },
] as const;

export const RECHARGE_PACKAGES = PERMANENT_PACKS.map((p) => ({
  key: p.key,
  points: p.points,
  price: p.price,
  bonus: p.bonus,
  name: p.name,
}));

export const VIP_PLANS: Record<
  Exclude<VipTier, 'free'>,
  {
    key: Exclude<VipTier, 'free'>;
    name: string;
    price: number;
    days: number;
    quota: number;
    discount: number;
    mappedPlan: Plan;
    tagline: string;
    perks: string[];
  }
> = {
  vip_week: {
    key: 'vip_week',
    name: 'VIP 体验周卡',
    price: 4.9,
    days: 7,
    quota: 350,
    discount: 0.98,
    mappedPlan: 'vip',
    tagline: '新手低门槛体验 · 超值起步',
    perks: ['7 天 350 算力点（¥1.40/百点）', '解锁经济与主流写作模型', '积分消耗 98 折', '上下文长度全面开放'],
  },
  vip_mini: {
    key: 'vip_mini',
    name: 'VIP 入门月卡',
    price: 9.9,
    days: 30,
    quota: 750,
    discount: 0.95,
    mappedPlan: 'vip',
    tagline: '轻量化低门槛月卡 · 超越纯积分性价比',
    perks: ['30 天 750 算力点（¥1.32/百点）', '解锁免费 + 经济 + 主流模型', '积分消耗 95 折', '上下文长度全面开放'],
  },
  vip: {
    key: 'vip',
    name: 'VIP 标准月卡',
    price: 19.9,
    days: 30,
    quota: 1600,
    discount: 0.92,
    mappedPlan: 'vip',
    tagline: '日更主力性价比 · 兼顾长篇节奏',
    perks: ['30 天 1,600 算力点（¥1.24/百点）', '解锁中高端全线写作模型', '积分消耗 92 折', '支持多作品大纲与精修'],
  },
  svip: {
    key: 'svip',
    name: 'SVIP 尊享月卡',
    price: 39.9,
    days: 30,
    quota: 3600,
    discount: 0.85,
    mappedPlan: 'svip',
    tagline: '全系模型畅用 · 旗舰高性价比',
    perks: ['30 天 3,600 算力点（¥1.11/百点）', '解锁全系旗舰模型与图像生成', '积分消耗 85 折', '上下文全面开放 + 优先队列'],
  },
};

export const SUBSCRIPTION_PLANS: Record<
  Exclude<SubTier, 'none'>,
  {
    key: Exclude<SubTier, 'none'>;
    name: string;
    price: number;
    days: number;
    /** 每次滚动窗口刷新的额度（同步兼容 dailyQuota 字段名） */
    dailyQuota: number;
    /** 滚动窗口时长（小时）：5h 参考 Claude Pro/Max，3h 参考 ChatGPT Plus/Pro */
    windowHours: number;
    /** 7 天总可用额度上限（参考 Claude 每周用量护栏） */
    weeklyCap: number;
    /** 参考窗口标签 */
    refreshStyle: string;
    monthlyMax: number;
    fastImages: number;
    seats: number;
    resetCardsIncluded: number;
    mappedPlan: Plan;
    tagline: string;
    perks: string[];
  }
> = {
  sub_lite: {
    key: 'sub_lite',
    name: 'Lite 轻享订阅',
    price: 49,
    days: 30,
    dailyQuota: 150,
    windowHours: 5,
    weeklyCap: 2200,
    refreshStyle: 'Claude 5h 滚动窗口',
    monthlyMax: 7800,
    fastImages: 0,
    seats: 1,
    resetCardsIncluded: 0,
    mappedPlan: 'vip',
    tagline: '参考 Claude 5 小时滚动刷新 + 周上限护航',
    perks: ['每 5 小时自动补满 150 点（周上限 2,200 点）', '主流 + 次旗舰模型全开', '支持使用「额度重置卡」单窗回血', '用超无缝衔接 VIP/永久池不中断写作'],
  },
  sub_pro: {
    key: 'sub_pro',
    name: 'Pro 创作订阅',
    price: 89,
    days: 30,
    dailyQuota: 300,
    windowHours: 5,
    weeklyCap: 4500,
    refreshStyle: 'Claude 5h 滚动窗口',
    monthlyMax: 15000,
    fastImages: 0,
    seats: 1,
    resetCardsIncluded: 0,
    mappedPlan: 'svip',
    tagline: '对标 Claude Pro · 5小时周期高频创作',
    perks: ['每 5 小时自动补满 300 点（周上限 4,500 点）', '全系旗舰长文本模型可用', '优先队列 · 并发不排队', '上下文全面开放 + 优先缓存计价'],
  },
  sub_max: {
    key: 'sub_max',
    name: 'Max 旗舰订阅',
    price: 168,
    days: 30,
    dailyQuota: 500,
    windowHours: 3,
    weeklyCap: 9000,
    refreshStyle: 'GPT 3h 高频滚动',
    monthlyMax: 30000,
    fastImages: 10,
    seats: 1,
    resetCardsIncluded: 0,
    mappedPlan: 'svip',
    tagline: '对标 ChatGPT Pro / Claude Max · 每 3 小时高频重置',
    perks: ['每 3 小时自动补满 500 点（周上限 9,000 点）', '每月赠 10 张高速 AI 封面出图', '全系顶级思考 / 长文模型全开', '最高并发与专属队列'],
  },
  sub_ultra: {
    key: 'sub_ultra',
    name: 'Ultra 工作室订阅',
    price: 368,
    days: 30,
    dailyQuota: 1200,
    windowHours: 3,
    weeklyCap: 20000,
    refreshStyle: 'GPT 3h 团队高配',
    monthlyMax: 69000,
    fastImages: 30,
    seats: 10,
    resetCardsIncluded: 1,
    mappedPlan: 'svip',
    tagline: '工作室旗舰 · 3小时超大窗口 + 多席位协作',
    perks: ['每 3 小时自动补满 1,200 点（周上限 20,000 点）', '支持最多 10 人团队协同工作台', '每月赠 30 张高速生图 + 1 张额度重置卡', '全模型与企业级审计日志'],
  },
};

export const RESET_CARDS = {
  quota_reset: {
    key: 'quota_reset' as const,
    name: '额度重置卡',
    price: 12.9,
    bundlePrice: 58,
    bundleCount: 5,
    maxCap: 1000,
    monthlyLimit: 0,
    tagline: '订阅用户单日爆肝救急',
    desc: '将今日订阅刷新池补齐至上限或最多 1,000 点（单张上限 1,000 点，防止 Ultra 套利）。',
  },
  points_reset: {
    key: 'points_reset' as const,
    name: '积分重置卡',
    price: 16.9,
    bundlePrice: 75,
    bundleCount: 5,
    maxCap: 1400,
    monthlyLimit: 3,
    tagline: 'VIP 用户高性价比回血',
    desc: '将 VIP 周期池补齐至等级基线或 1,400 点（取小值，单卡最多补齐 1,400 点，每月限用 3 张）。',
  },
} as const;

/** 算力点与人民币的统一换算：100 点 = ¥1，即 1 元 = 100 点 */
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
    perks: ['注册赠 200 体验积分', '每日签到领积分', '基础模型可用 · 上下文全面开放', '单章消耗上限 150'],
  },
  vip: {
    name: 'VIP',
    price: 19.9,
    discount: 0.9,
    quota: 1800,
    chapterLimit: 400,
    tagline: '超高性价比入门，随写随扣更灵活',
    perks: ['每月 1800 额度积分', '中阶主力模型可用', '积分消耗九折', '上下文全面开放', '单章消耗上限 400'],
  },
  svip: {
    name: 'SVIP',
    price: 89,
    discount: 0.7,
    quota: 7500,
    chapterLimit: 900,
    tagline: '旗舰模型全开，大额度长篇主力',
    perks: ['每月 7500 额度积分', '全系列旗舰模型解锁', '积分消耗七折', '上下文全面开放 + 高并发', '多作品协作 + 优先队列'],
  },
};

export function planDiscount(plan: Plan): number {
  return PLAN_INFO[plan]?.discount ?? 1;
}

/** 根据用户实际生效的 VIP 细分等级计算折扣；未单独设 vip_tier 时回退到兼容的 plan 折扣 */
export function effectiveUserDiscount(user: Pick<User, 'plan' | 'vip_tier'>): number {
  const vt = user.vip_tier;
  if (vt && vt !== 'free' && vt in VIP_PLANS) {
    return VIP_PLANS[vt as Exclude<VipTier, 'free'>].discount;
  }
  return planDiscount(user.plan);
}

/** 北京时间 16:30 ~ 次日 00:30 为模型高峰时段（如 DeepSeek 晚高峰 2× 计费窗口） */
export function isBeijingPeakHour(now = new Date()): boolean {
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Shanghai',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const parts = formatter.formatToParts(now);
  const hh = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
  const mm = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  const mins = hh * 60 + mm;
  return mins >= 16 * 60 + 30 || mins < 30;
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
  return resolveTextPricePoints(model, {
    inputTokens,
    outputTokens,
    discountOverride: planDiscount(plan),
    applyPeak: false,
  });
}

/**
 * 商业化 v3.2 全量文本计价函数：
 * - 长上下文分段：超过 context_tier_threshold 时自动切换 price_in_long / price_out_long；
 * - 独立缓存读取/写入价：优先读 price_cache_read / price_cache_write；
 * - 高峰时段倍率：当模型启用 peak_multiplier > 1 且处于北京时间 16:30~00:30 时自动叠加。
 */
export function resolveTextPricePoints(
  model: ModelConfig | undefined,
  opts: {
    inputTokens: number;
    outputTokens: number;
    cachedInputTokens?: number;
    cacheWriteTokens?: number;
    plan?: Plan;
    vipTier?: VipTier;
    discountOverride?: number;
    applyPeak?: boolean;
    atDate?: Date;
  }
): number {
  if (!model) return 0;
  const threshold = Number(model.context_tier_threshold ?? 0);
  const inTokens = Math.max(0, Number(opts.inputTokens) || 0);
  const outTokens = Math.max(0, Number(opts.outputTokens) || 0);
  const cachedIn = Math.max(0, Math.min(inTokens, Number(opts.cachedInputTokens) || 0));
  const cacheWrite = Math.max(0, Number(opts.cacheWriteTokens) || 0);
  const normalIn = Math.max(0, inTokens - cachedIn);

  const isLong = threshold > 0 && inTokens > threshold;
  const baseIn = modelPriceIn(model);
  const baseOut = modelPriceOut(model);
  const inPrice = isLong && Number(model.price_in_long ?? 0) > 0 ? Number(model.price_in_long) : baseIn;
  const outPrice = isLong && Number(model.price_out_long ?? 0) > 0 ? Number(model.price_out_long) : baseOut;
  const cacheReadPrice = Number(model.price_cache_read ?? 0) > 0 ? Number(model.price_cache_read) : inPrice * CACHE_HIT_INPUT_RATIO;
  const cacheWritePrice = Number(model.price_cache_write ?? 0) > 0 ? Number(model.price_cache_write) : 0;

  let yuan =
    (normalIn / 1_000_000) * inPrice +
    (cachedIn / 1_000_000) * cacheReadPrice +
    (cacheWrite / 1_000_000) * cacheWritePrice +
    (outTokens / 1_000_000) * outPrice;

  const peakMul = Number(model.peak_multiplier ?? 1);
  if (opts.applyPeak !== false && peakMul > 1 && isBeijingPeakHour(opts.atDate)) {
    yuan *= peakMul;
  }

  const discount =
    opts.discountOverride !== undefined
      ? opts.discountOverride
      : opts.vipTier
        ? effectiveUserDiscount({ plan: opts.plan ?? 'free', vip_tier: opts.vipTier })
        : planDiscount(opts.plan ?? 'free');

  return round3(yuanToPoints(yuan) * discount);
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
  const readPrice = Number(model.price_cache_read ?? 0);
  if (readPrice > 0) {
    const readPoints = yuanToPoints((Math.max(0, inputTokens) / 1_000_000) * readPrice);
    return round3(readPoints * planDiscount(plan));
  }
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
  const rate = (model?.per1000 ?? 6.2) * effectiveUserDiscount(user);
  const total =
    Number(user.promo_points ?? 0) +
    Number(user.sub_quota_points ?? 0) +
    Number(user.quota_points ?? 0) +
    Number(user.points ?? 0);
  if (rate <= 0) return 0;
  return Math.round((total / rate) * 1000);
}
