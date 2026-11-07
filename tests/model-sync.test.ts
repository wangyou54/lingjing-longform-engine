import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { getDb } from '../lib/db';
import { getImageModels, getModels, modelCallBlockReason } from '../lib/billing';
import { applySyncChanges, computeModelDiff, suggestModel, syncAllSources, type ExistingModelRow, type UpstreamModel } from '../lib/model-sync';
import { encryptSecret } from '../lib/secrets';
import type { ModelConfig } from '../lib/types';

const db = getDb();

function existing(patch: Partial<ExistingModelRow> & Pick<ExistingModelRow, 'id' | 'model_id'>): ExistingModelRow {
  return {
    provider: 'openai',
    api_base: 'https://example.test/v1',
    label: patch.model_id,
    kind: 'text',
    status: 'active',
    source: 'manual',
    price_in: 1.26,
    price_out: 5.04,
    ...patch,
  };
}

function insertModel(patch: {
  modelId: string;
  kind?: string;
  status?: string;
  enabled?: number;
  priceIn?: number;
  priceOut?: number;
  group?: string;
  provider?: string;
  apiBase?: string;
  apiKey?: string;
}) {
  return Number(
    db
      .prepare(
        `INSERT INTO models (
           tier, provider, model_id, label, input_rate, output_rate, per1000, enabled, is_default, whitelist_only,
           api_base, api_key, kind, price_in, price_out, price_unit, group_name, source, status
         ) VALUES ('unified', ?, ?, ?, 0, 0, 0, ?, 0, 0, ?, ?, ?, ?, ?, ?, ?, 'manual', ?)`
      )
      .run(
        patch.provider ?? 'openai',
        patch.modelId,
        patch.modelId,
        patch.enabled ?? 1,
        patch.apiBase ?? 'https://example.test/v1',
        patch.apiKey ?? '',
        patch.kind ?? 'text',
        patch.priceIn ?? 1.26,
        patch.priceOut ?? 5.04,
        patch.kind === 'image' ? 'per_image' : 'per_1m_tokens',
        patch.group ?? '测试分组',
        patch.status ?? 'active'
      ).lastInsertRowid
  );
}

function asModel(row: Record<string, any>): ModelConfig {
  return row as unknown as ModelConfig;
}

test('同步差异：新增 / 已存在 / 上游已下线，已下线的本地模型不重复列入下线', () => {
  const rows: ExistingModelRow[] = [
    existing({ id: 1, model_id: 'alpha-model' }),
    existing({ id: 2, model_id: 'beta-model', status: 'retired', price_in: 0, price_out: 0 }),
    existing({ id: 3, model_id: 'delta-model' }),
  ];
  const upstream: UpstreamModel[] = [
    { id: 'alpha-model', name: 'Alpha', capabilities: ['text'] },
    { id: 'beta-model', name: 'Beta', capabilities: ['text'] },
    { id: 'gamma-model', name: 'Gamma', capabilities: ['text'] },
    { id: 'GAMMA-model', name: 'Gamma 重复项', capabilities: ['text'] },
  ];

  const diff = computeModelDiff(rows, upstream);
  assert.deepEqual(
    diff.added.map((m) => m.id),
    ['gamma-model'],
    '新增只保留首次出现的模型，大小写与分隔符差异视为同一模型'
  );
  assert.equal(diff.existing.length, 2, 'alpha 与已下线的 beta 都算已存在');
  assert.equal(diff.existing.find((m) => m.row.id === 2)?.recoverable, true, '已下线的本地记录可由管理员恢复');
  assert.deepEqual(
    diff.missing.map((m) => m.model_id).sort(),
    ['delta-model'],
    '上游没有且本地仍启用的才列为下线；已下线的 beta 不重复列入'
  );
});

test('分类建议：上游能力优先，embedding / audio / rerank 标记为不支持', () => {
  const embedding = suggestModel('vendor-embedding-v3', '向量模型', ['embedding']);
  assert.equal(embedding.kind, 'unsupported');
  assert.ok(embedding.unsupported);

  const image = suggestModel('vision-image-x', '图片模型', ['image_generation']);
  assert.equal(image.kind, 'image');

  const text = suggestModel('chat-model', '对话模型', ['text']);
  assert.equal(text.kind, 'text');
  assert.equal(text.unsupported, false);
});

test('未定价模型拒绝调用；已下线与不支持类型给出可读原因', () => {
  const base = {
    id: 1,
    tier: 'unified',
    provider: 'openai',
    model_id: 'test-model',
    label: '测试',
    input_rate: 0,
    output_rate: 0,
    per1000: 0,
    enabled: 0,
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
    source: 'sync',
    status: 'pending',
    discovered_at: null,
    retired_at: null,
    capabilities: '["text"]',
    supports_temperature: 1,
    token_field: 'max_tokens',
    updated_at: '',
  } as unknown as ModelConfig;

  assert.equal(modelCallBlockReason(base)?.code, 'MODEL_UNPRICED', '未定价的同步模型必须拒绝调用');
  assert.match(String(modelCallBlockReason(base)?.message), /尚未定价/);

  assert.equal(
    modelCallBlockReason({ ...base, status: 'retired', price_in: 1, price_out: 2 })?.code,
    'MODEL_RETIRED'
  );
  assert.equal(modelCallBlockReason({ ...base, kind: 'unsupported' })?.code, 'MODEL_UNSUPPORTED');
});

test('用户端模型清单：只出现已定价且启用的模型，下线后立即消失', () => {
  const activeId = insertModel({ modelId: 'user-visible-model', status: 'active', enabled: 1 });
  insertModel({ modelId: 'user-unpriced-model', status: 'pending', enabled: 0, priceIn: 0, priceOut: 0 });
  insertModel({ modelId: 'user-retired-model', status: 'retired', enabled: 0 });
  insertModel({ modelId: 'user-unsupported-model', kind: 'unsupported', status: 'active', enabled: 1 });
  insertModel({ modelId: 'user-image-model', kind: 'image', status: 'active', enabled: 1, priceIn: 0.8, priceOut: 0 });

  const textIds = getModels().map((m) => m.model_id);
  assert.deepEqual(textIds, ['user-visible-model'], '待配置、已下线、不支持类型都不能出现在用户端');

  const imageIds = getImageModels().map((m) => m.model_id);
  assert.deepEqual(imageIds, ['user-image-model']);

  // 管理员确认同步后，新模型先进入待配置；不能再被用户端选中
  applySyncChanges(db, {
    provider: 'openai',
    apiBase: 'https://example.test/v1',
    add: [{ modelId: 'synced-new-model', label: '同步新模型', kind: 'text', capabilities: ['text'] }],
  });
  const synced = asModel(
    db.prepare(`SELECT * FROM models WHERE model_id = 'synced-new-model'`).get() as Record<string, any>
  );
  assert.equal(synced.status, 'pending');
  assert.equal(synced.enabled, 0);
  assert.equal(synced.source, 'sync');
  assert.equal(modelCallBlockReason(synced)?.code, 'MODEL_UNPRICED');
  assert.ok(!getModels().some((m) => m.model_id === 'synced-new-model'));

  // 上游下线只改状态、不删记录；用户端立刻不可选
  applySyncChanges(db, {
    provider: 'openai',
    apiBase: 'https://example.test/v1',
    retireIds: [activeId],
  });
  assert.equal(
    (db.prepare(`SELECT status, enabled FROM models WHERE id = ?`).get(activeId) as any).status,
    'retired'
  );
  assert.ok(!getModels().some((m) => m.id === activeId), '已下线模型不能再出现在用户端');
  assert.ok(
    (db.prepare(`SELECT COUNT(*) AS n FROM models WHERE id = ?`).get(activeId) as any).n === 1,
    '下线不删除历史记录'
  );
});

test('上游同步：单个供应商 401 不影响其他供应商，使用本地 mock 不消耗额度', async () => {
  db.prepare('DELETE FROM models').run();
  insertModel({
    modelId: 'source-good',
    provider: 'anthropic',
    apiBase: 'https://good.test',
    apiKey: encryptSecret('good-key'),
  });
  insertModel({
    modelId: 'source-bad',
    provider: 'openai',
    apiBase: 'https://bad.test/v1',
    apiKey: encryptSecret('bad-key'),
  });

  const originalFetch = globalThis.fetch;
  const seenUrls: string[] = [];
  globalThis.fetch = (async (input: any) => {
    const url = String(input);
    seenUrls.push(url);
    if (url.includes('bad.test')) {
      return new Response('unauthorized', { status: 401, headers: { 'content-type': 'text/plain' } });
    }
    return new Response(
      JSON.stringify({ data: [{ id: 'synced-from-mock', display_name: 'Mock 模型', capabilities: ['text'] }] }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    const results = await syncAllSources(db);
    assert.equal(results.length, 2, '两个供应商分别同步');
    const bad = results.find((r) => r.provider === 'openai');
    assert.equal(bad?.ok, false, '401 只让该供应商失败');
    assert.match(String(bad?.message), /API Key|401|鉴权|权限/, '失败原因可读');
    const good = results.find((r) => r.provider === 'anthropic');
    assert.equal(good?.ok, true);
    assert.equal(good?.addedModels?.[0]?.id, 'synced-from-mock');
    assert.ok(!seenUrls.some((u) => u.includes('/chat/completions')), '同步只请求 /models，不调用生成接口');

    const count = (db.prepare(`SELECT COUNT(*) AS n FROM models`).get() as { n: number }).n;
    assert.equal(count, 2, '同步只计算差异，管理员确认前不写入模型');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

after(() => {
  const dbPath = process.env.LJ_DB_PATH!;
  try {
    db.close();
  } catch {
    /* 已关闭 */
  }
  for (const suffix of ['', '-wal', '-shm']) {
    try {
      fs.rmSync(dbPath + suffix, { force: true });
    } catch {
      /* 忽略清理失败 */
    }
  }
});
