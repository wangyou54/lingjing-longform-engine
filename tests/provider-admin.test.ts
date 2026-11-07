import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { getDb } from '../lib/db';
import {
  deleteProviderProfile,
  listProviderProfiles,
  saveProviderProfile,
} from '../lib/model-cleanup';
import { getConfiguredSources, syncAllSources } from '../lib/model-sync';
import { decryptSecret, encryptSecret } from '../lib/secrets';

const db = getDb();
const testUserId = Number(
  db
    .prepare(`INSERT INTO users (email, password_hash, name, points) VALUES ('provider-test@local', 'x', '供应商测试', 100)`)
    .run().lastInsertRowid
);

function insertModel(modelId: string, provider: string, apiBase: string, label: string) {
  db.prepare(
    `INSERT INTO models (
       tier, provider, model_id, label, input_rate, output_rate, per1000, enabled, is_default, whitelist_only,
       api_base, api_key, kind, price_in, price_out, price_unit, group_name, source, status
     ) VALUES ('unified', ?, ?, ?, 0, 0, 0, 1, 0, 0, ?, ?, 'text', 1.26, 5.04, 'per_1m_tokens', '默认分组', 'manual', 'active')`
  ).run(provider, modelId, label, apiBase, encryptSecret('model-key'));
}

test('新增供应商后同步链路立即可用，Key 加密存储且使用新 Base', async () => {
  const res = saveProviderProfile(db, {
    provider: 'temp-provider',
    displayName: '临时供应商',
    apiBase: 'https://temp.test/v1',
    apiKey: 'temp-key-123',
    protocol: 'openai',
    notes: '临时测试供应商',
  });
  assert.ok(res.ok, res.ok ? '' : res.error);
  if (!res.ok) return;

  const profile = listProviderProfiles(db).find((p) => p.id === res.id)!;
  assert.equal(profile.displayName, '临时供应商');
  assert.equal(profile.protocol, 'openai');
  assert.equal(profile.hasKey, true);
  assert.equal(profile.modelCount, 0);

  const stored = db.prepare(`SELECT api_key FROM model_providers WHERE id = ?`).get(res.id) as { api_key: string };
  assert.match(stored.api_key, /^enc:v1:/, 'Key 必须加密存储');
  assert.equal(decryptSecret(stored.api_key), 'temp-key-123');

  const sources = getConfiguredSources(db).filter((s) => s.provider === 'temp-provider');
  assert.equal(sources.length, 1);
  assert.equal(sources[0].hasKey, true);
  assert.equal(sources[0].protocol, 'openai');

  const originalFetch = globalThis.fetch;
  const urls: string[] = [];
  const headers: string[] = [];
  globalThis.fetch = (async (input: any, init?: any) => {
    urls.push(String(input));
    headers.push(String((init?.headers ?? {})?.Authorization || ''));
    return new Response(
      JSON.stringify({ data: [{ id: 'temp-model-1', display_name: 'Temp Model', capabilities: ['text'] }] }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  }) as typeof fetch;
  try {
    const results = await syncAllSources(db);
    const temp = results.find((r) => r.provider === 'temp-provider');
    assert.ok(temp?.ok, '新增供应商后应能直接同步');
    assert.equal(temp?.addedModels[0].id, 'temp-model-1');
    assert.ok(urls.some((u) => u === 'https://temp.test/v1/models'), '同步使用新供应商的 Base');
    assert.ok(headers.some((h) => h.includes('temp-key-123')), '同步使用新供应商的加密 Key');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('重名供应商被拒绝，Base 不合法也给出提示', () => {
  const duplicate = saveProviderProfile(db, {
    provider: 'TEMP-PROVIDER',
    apiBase: 'https://another.test/v1',
    protocol: 'openai',
  });
  assert.ok(!duplicate.ok);
  if (!duplicate.ok) assert.match(duplicate.error, /已存在/);

  const badBase = saveProviderProfile(db, {
    provider: 'bad-base',
    apiBase: 'not-a-url',
    protocol: 'openai',
  });
  assert.ok(!badBase.ok);
  if (!badBase.ok) assert.match(badBase.error, /URL|http/);

  const emptyName = saveProviderProfile(db, {
    provider: '   ',
    apiBase: 'https://x.test/v1',
    protocol: 'openai',
  });
  assert.ok(!emptyName.ok);
});

test('编辑供应商可改名/换 Base，模型跟随；改名冲突拒绝', () => {
  const created = saveProviderProfile(db, {
    provider: 'edit-a',
    displayName: '编辑前',
    apiBase: 'https://edit-a.test/v1',
    apiKey: 'edit-key',
    protocol: 'openai',
  });
  assert.ok(created.ok);
  if (!created.ok) return;
  insertModel('edit-model', 'edit-a', 'https://edit-a.test/v1', 'Edit 模型');

  const renamed = saveProviderProfile(db, {
    id: created.id,
    provider: 'edit-b',
    displayName: '编辑后',
    apiBase: 'https://edit-b.test/v1',
    protocol: 'anthropic',
  });
  assert.ok(renamed.ok);
  if (!renamed.ok) return;
  assert.equal(renamed.modelsUpdated, 1, '供应商改名/换 Base 后已有模型跟随');
  const model = db.prepare(`SELECT provider, api_base FROM models WHERE model_id = 'edit-model'`).get() as {
    provider: string;
    api_base: string;
  };
  assert.equal(model.provider, 'edit-b');
  assert.equal(model.api_base, 'https://edit-b.test/v1');

  const profile = listProviderProfiles(db).find((p) => p.id === created.id)!;
  assert.equal(profile.displayName, '编辑后');
  assert.equal(profile.protocol, 'anthropic');
  assert.equal(profile.hasKey, true, '编辑时 Key 留空应保持不变');

  const conflict = saveProviderProfile(db, {
    id: created.id,
    provider: 'temp-provider',
    apiBase: 'https://edit-b.test/v1',
    protocol: 'openai',
  });
  assert.ok(!conflict.ok);
  if (!conflict.ok) assert.match(conflict.error, /已存在/);
});

test('删除供应商连带清理模型，历史用量与流水保留快照', () => {
  const created = saveProviderProfile(db, {
    provider: 'del-provider',
    displayName: '待删除供应商',
    apiBase: 'https://del.test/v1',
    apiKey: 'del-key',
    protocol: 'openai',
  });
  assert.ok(created.ok);
  if (!created.ok) return;
  insertModel('del-model-1', 'del-provider', 'https://del.test/v1', 'Del 模型一');
  insertModel('del-model-2', 'del-provider', 'https://del.test/v1', 'Del 模型二');

  db.prepare(
    `INSERT INTO usage_logs (user_id, work_id, chapter_id, module, task_key, model_label, tier,
       input_tokens, output_tokens, points, status, cache_hit, note, created_at)
     VALUES (?, NULL, NULL, '正文', 'chapter.write', 'Del 模型一', 'pro', 100, 200, 12.5, 'success', 0, '', datetime('now','localtime'))`
  ).run(testUserId);
  db.prepare(
    `INSERT INTO transactions (user_id, kind, amount, balance, note, created_at)
     VALUES (?, 'consume', -12.5, 100, '生成正文 · Del 模型一', datetime('now','localtime'))`
  ).run(testUserId);

  const usageBefore = (db.prepare(`SELECT COUNT(*) AS n FROM usage_logs`).get() as { n: number }).n;
  const txBefore = (db.prepare(`SELECT COUNT(*) AS n FROM transactions`).get() as { n: number }).n;

  const result = deleteProviderProfile(db, created.id);
  assert.ok(result.ok);
  if (!result.ok) return;
  assert.equal(result.modelsDeleted, 2);
  assert.ok(result.usageReferenced >= 1);

  const usageAfter = (db.prepare(`SELECT COUNT(*) AS n FROM usage_logs`).get() as { n: number }).n;
  const txAfter = (db.prepare(`SELECT COUNT(*) AS n FROM transactions`).get() as { n: number }).n;
  assert.equal(usageAfter, usageBefore, '历史用量条数不变');
  assert.equal(txAfter, txBefore, '交易流水条数不变');

  const usage = db
    .prepare(`SELECT model_label, model_id, price_in, price_out, price_unit FROM usage_logs ORDER BY id DESC LIMIT 1`)
    .get() as { model_label: string; model_id: string; price_in: number; price_out: number; price_unit: string };
  assert.equal(usage.model_label, 'Del 模型一');
  assert.equal(usage.model_id, 'del-model-1', '删除前补全历史用量快照');
  assert.equal(usage.price_in, 1.26);
  assert.equal(usage.price_out, 5.04);
  assert.equal(usage.price_unit, 'per_1m_tokens');

  const tx = db.prepare(`SELECT note FROM transactions ORDER BY id DESC LIMIT 1`).get() as { note: string };
  assert.match(tx.note, /Del 模型一/);

  assert.equal(listProviderProfiles(db).some((p) => p.provider === 'del-provider'), false);
  assert.equal(getConfiguredSources(db).some((s) => s.provider === 'del-provider'), false, '删除后不再被同步');
  assert.equal((db.prepare(`SELECT COUNT(*) AS n FROM models`).get() as { n: number }).n, 1, '只剩编辑测试留下的模型');
});

test('删除全部供应商后，来源列表与供应商列表为空（页面显示先添加供应商）', () => {
  for (const profile of listProviderProfiles(db)) {
    const result = deleteProviderProfile(db, profile.id);
    assert.ok(result.ok);
  }
  assert.deepEqual(listProviderProfiles(db), []);
  assert.deepEqual(getConfiguredSources(db), []);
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
      fs.rmSync(`${dbPath}${suffix}`, { force: true });
    } catch {
      /* 忽略清理失败 */
    }
  }
});
