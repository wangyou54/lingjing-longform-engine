import test from 'node:test';
import assert from 'node:assert/strict';
import type { ModelConfig } from '../lib/types';
import { cachedCostPoints, imageCostPoints, textCostPoints } from '../lib/pricing';
import { modelEnableIssue } from '../lib/billing';

function model(patch: Partial<ModelConfig>): ModelConfig {
  return {
    id: 1,
    tier: 'unified',
    provider: 'openai',
    model_id: 'test',
    label: '测试模型',
    input_rate: 0,
    output_rate: 0,
    per1000: 0,
    enabled: 1,
    is_default: 0,
    whitelist_only: 0,
    api_base: null,
    api_key: null,
    notes: '',
    kind: 'text',
    price_in: 0,
    price_out: 0,
    price_unit: 'per_1m_tokens',
    currency: 'CNY',
    group_name: '',
    vendor: '',
    official_ref: '',
    recharge_price: '',
    subscription_price: '',
    multiplier_in: 1,
    multiplier_out: 1,
    tags: '',
    image_tiers: '[]',
    image_tokens: 0,
    pricing_note: '',
    source: 'manual',
    status: 'active',
    discovered_at: null,
    retired_at: null,
    capabilities: '["text"]',
    supports_temperature: 1,
    token_field: 'max_tokens',
    updated_at: '',
    ...patch,
  };
}

test('文本计费：输入与输出 tokens 分别按单价结算（1 元 = 100 点）', () => {
  const m = model({ price_in: 1.26, price_out: 5.04 });
  // 6000 输入 tokens：6000/1M × 1.26 = 0.00756 元 → 0.756 点
  // 4500 输出 tokens：4500/1M × 5.04 = 0.02268 元 → 2.268 点
  assert.equal(textCostPoints(m, 6000, 4500, 'free'), 3.024);
  assert.equal(textCostPoints(m, 1_000_000, 0, 'free'), 126);
  assert.equal(textCostPoints(m, 0, 1_000_000, 'free'), 504);
  // VIP 九折：3.024 × 0.9 = 2.7216 → 保留三位
  assert.equal(textCostPoints(m, 6000, 4500, 'vip'), 2.722);
  assert.equal(textCostPoints(m, 6000, 4500, 'svip'), 2.117);
});

test('图片计费：按张结算，张数 × 每张单价', () => {
  const m = model({ kind: 'image', price_unit: 'per_image', price_in: 0.66, price_out: 0 });
  assert.equal(imageCostPoints(m, { count: 1 }, 'free'), 66);
  assert.equal(imageCostPoints(m, { count: 3 }, 'free'), 198);
  assert.equal(imageCostPoints(m, { count: 3 }, 'vip'), 178.2);
});

test('图片计费：渠道按 1M tokens 报价时按实际输入/输出 token 结算', () => {
  const m = model({ kind: 'image', price_unit: 'per_1m_tokens', price_in: 1.6, price_out: 9.6 });
  // 1000 输入 + 1056 输出：0.0016 + 0.0101376 = 0.0117376 元 → 1.17376 点
  assert.equal(imageCostPoints(m, { count: 1, inputTokens: 1000, outputTokens: 1056 }, 'free'), 1.174);
});

test('缓存命中：只按输入 token × 输入单价 × 30%，输出不计费', () => {
  const m = model({ price_in: 1.26, price_out: 5.04 });
  // 10000 输入：0.0126 元 → 1.26 点 → 30% = 0.378 点
  assert.equal(cachedCostPoints(m, 10_000, 'free'), 0.378);
  // 即使有输出 token 概念，缓存函数本身也不接受输出参数
  assert.equal(cachedCostPoints(m, 0, 'free'), 0);
});

test('启用校验：不填分组也能启用，只看类型与定价', () => {
  // 文本：类型 + 输入/输出价即可，分组留空不再拦截
  assert.equal(modelEnableIssue(model({ price_in: 1, price_out: 2, group_name: '' })), null);
  assert.match(
    String(modelEnableIssue(model({ price_in: 0, price_out: 2, group_name: '' }))),
    /输入价/
  );
  // 图像：清晰度档位已配即可，分组留空不再拦截
  assert.equal(
    modelEnableIssue(
      model({
        kind: 'image',
        price_in: 0.2,
        price_unit: 'per_image',
        image_tiers: '{"mode":"size","tiers":[{"key":"1k","price":0.2}]}',
        group_name: '',
      })
    ),
    null
  );
});
