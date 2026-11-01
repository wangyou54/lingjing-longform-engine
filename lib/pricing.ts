import type { ModelConfig, Plan, TaskPrice, User } from './types';

export const RECHARGE_PACKAGES = [
  { key: 'p1000', points: 1000, price: 10, bonus: 0, name: '尝鲜包' },
  { key: 'p3000', points: 3000, price: 28, bonus: 200, name: '日更包' },
  { key: 'p8000', points: 8000, price: 68, bonus: 800, name: '长稿包' },
  { key: 'p20000', points: 20000, price: 158, bonus: 3000, name: '工作室包' },
];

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

export function estimateCost(
  task: TaskPrice | undefined,
  model: ModelConfig | undefined,
  plan: Plan,
  inputTokens: number,
  outputTokens: number
): number {
  if (!task) return 0;
  const discount = planDiscount(plan);
  if (task.pricing_mode === 'task' || !model) {
    return round1(task.points * discount);
  }
  const raw = (inputTokens / 1000) * model.input_rate + (outputTokens / 1000) * model.output_rate;
  return round1(raw * discount);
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
