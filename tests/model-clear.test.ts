import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { getDb } from '../lib/db';
import { getModels } from '../lib/billing';
import { getConfiguredSources, syncAllSources, applySyncChanges } from '../lib/model-sync';
import { clearModelConfigs, listProviderProfiles } from '../lib/model-cleanup';
import { decryptSecret, encryptSecret } from '../lib/secrets';

const db = getDb();
const backupPaths: string[] = [];
db.prepare(`INSERT INTO users (email, password_hash, name, points) VALUES ('clear-test@local', 'x', '清空测试', 100)`).run();

function insertModel(patch: {
  modelId: string;
  label?: string;
  provider: string;
  apiBase: string;
  apiKey: string;
  group?: string;
  priceIn?: number;
  priceOut?: number;
  kind?: string;
}) {
  return Number(
    db
      .prepare(
        `INSERT INTO models (
           tier, provider, model_id, label, input_rate, output_rate, per1000, enabled, is_default, whitelist_only,
           api_base, api_key, kind, price_in, price_out, price_unit, group_name, source, status
         ) VALUES ('unified', ?, ?, ?, 0, 0, 0, 1, 0, 0, ?, ?, ?, ?, ?, ?, ?, 'manual', 'active')`
      )
      .run(
        patch.provider,
        patch.modelId,
        patch.label ?? patch.modelId,
        patch.apiBase,
        encryptSecret(patch.apiKey),
        patch.kind ?? 'text',
        patch.priceIn ?? 1.26,
        patch.priceOut ?? 5.04,
        patch.kind === 'image' ? 'per_image' : 'per_1m_tokens',
        patch.group ?? '默认分组'
      ).lastInsertRowid
  );
}

function insertUsage(modelLabel: string) {
  db.prepare(
    `INSERT INTO usage_logs (user_id, work_id, chapter_id, module, task_key, model_label, tier,
       input_tokens, output_tokens, points, status, cache_hit, note, created_at)
     VALUES (1, NULL, NULL, '正文', 'chapter.write', ?, 'pro', 100, 200, 12.5, 'success', 0, '', datetime('now','localtime'))`
  ).run(modelLabel);
}

test('清空模型：先备份、抽取供应商 Key、回填历史流水快照，再删除模型', () => {
  insertModel({ modelId: 'alpha-model', label: 'Alpha 模型', provider: 'openai', apiBase: 'https://a.test/v1', apiKey: 'key-alpha' });
  insertModel({ modelId: 'beta-model', label: 'Beta 模型', provider: 'anthropic', apiBase: 'https://b.test', apiKey: 'key-beta' });
  insertModel({ modelId: 'gamma-image', label: 'Gamma 图片', provider: 'openai', apiBase: 'https://a.test/v1', apiKey: 'key-alpha', kind: 'image' });
  insertUsage('Alpha 模型');
  db.prepare(
    `INSERT INTO transactions (user_id, kind, amount, balance, note, created_at)
     VALUES (1, 'consume', -12.5, 100, '生成正文 · Alpha 模型', datetime('now','localtime'))`
  ).run();

  const result = clearModelConfigs(db);
  backupPaths.push(result.backupPath);
  assert.equal(result.deleted, 3);
  assert.ok(fs.existsSync(result.backupPath), '删除前必须生成数据库备份');
  assert.match(result.backupPath, /lingjing-pre-model-clear-\d{8}-\d{6}-\d{3}\.db$/);

  assert.equal((db.prepare(`SELECT COUNT(*) AS n FROM models`).get() as { n: number }).n, 0, '模型配置清空');
  const profiles = listProviderProfiles(db);
  assert.equal(profiles.length, 2, '供应商档案按 provider + api_base 保留');
  assert.ok(profiles.every((p) => p.hasKey), '加密 Key 保留');
  const rawKeys = db.prepare(`SELECT api_key FROM model_providers ORDER BY provider`).all() as { api_key: string }[];
  assert.deepEqual(rawKeys.map((r) => decryptSecret(r.api_key)).sort(), ['key-alpha', 'key-beta']);

  const usage = db.prepare(`SELECT * FROM usage_logs ORDER BY id DESC LIMIT 1`).get() as any;
  assert.equal(usage.model_label, 'Alpha 模型', '历史模型名保留为快照');
  assert.equal(usage.model_id, 'alpha-model');
  assert.equal(usage.price_in, 1.26, '历史单价已回填');
  assert.equal(usage.price_out, 5.04);
  assert.equal(usage.price_unit, 'per_1m_tokens');
  assert.equal(
    (db.prepare(`SELECT note FROM transactions ORDER BY id DESC LIMIT 1`).get() as any).note,
    '生成正文 · Alpha 模型',
    '流水备注中的模型名不因清空而改变'
  );

  const sources = getConfiguredSources(db);
  assert.deepEqual(sources.map((s) => s.apiBase).sort(), ['https://a.test/v1', 'https://b.test']);
  assert.ok(sources.every((s) => s.modelCount === 0), '模型清空后供应商档案仍在，模型数为 0');
  assert.ok(sources.every((s) => s.hasKey), '供应商 Key 仍可用于重新同步');
});

test('清空后仍能从上游同步并写入待配置模型，且新模型复用供应商 Key', async () => {
  const originalFetch = globalThis.fetch;
  const authHeaders: string[] = [];
  globalThis.fetch = (async (input: any, init?: any) => {
    const url = String(input);
    const headers = (init?.headers ?? {}) as Record<string, string>;
    authHeaders.push(String(headers.Authorization || headers['x-api-key'] || ''));
    return new Response(
      JSON.stringify({ data: [{ id: url.includes('b.test') ? 'mock-anthropic' : 'mock-openai', display_name: 'Mock', capabilities: ['text'] }] }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    const synced = await syncAllSources(db);
    assert.ok(synced.every((r) => r.ok), '清空后供应商 Key 仍可发起同步');
    assert.ok(authHeaders.some((h) => h.includes('key-alpha')), '同步使用保留的加密 Key');

    applySyncChanges(db, {
      provider: 'openai',
      apiBase: 'https://a.test/v1',
      add: [{ modelId: 'mock-openai', label: '重同步模型', kind: 'text', capabilities: ['text'] }],
    });
    const row = db.prepare(`SELECT * FROM models WHERE model_id = 'mock-openai'`).get() as any;
    assert.equal(row.status, 'pending');
    assert.equal(row.enabled, 0);
    assert.equal(decryptSecret(row.api_key), 'key-alpha', '同步新模型复用供应商档案里的 Key');
    assert.deepEqual(getModels(), [], '未定价模型不会出现在用户端');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('清空操作可重复执行：第二次只生成备份并返回删除 0 条', () => {
  const first = clearModelConfigs(db);
  backupPaths.push(first.backupPath);
  assert.equal(first.deleted, 1, '第二次清空前已重新同步进来 1 个待配置模型');
  const again = clearModelConfigs(db);
  backupPaths.push(again.backupPath);
  assert.equal(again.deleted, 0);
  assert.ok(fs.existsSync(again.backupPath));
  assert.equal(listProviderProfiles(db).length, 2, '重复执行不会删除供应商档案');
});

after(() => {
  const dbPath = process.env.LJ_DB_PATH!;
  try {
    db.close();
  } catch {
    /* 已关闭 */
  }
  for (const backup of backupPaths) {
    try {
      fs.rmSync(backup, { force: true });
    } catch {
      /* 忽略 */
    }
  }
  for (const suffix of ['', '-wal', '-shm']) {
    try {
      fs.rmSync(dbPath + suffix, { force: true });
    } catch {
      /* 忽略 */
    }
  }
});
