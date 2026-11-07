import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { getDb } from '../lib/db';
import {
  applySyncChanges,
  getConfiguredSources,
  isSyncSourceRegistered,
  syncAllSources,
  validateSyncSource,
} from '../lib/model-sync';
import { decryptSecret, encryptSecret } from '../lib/secrets';

const db = getDb();

function insertProvider(patch: {
  provider: string;
  apiBase: string;
  apiKey?: string;
  protocol?: string;
  displayName?: string;
}) {
  db.prepare(
    `INSERT INTO model_providers (provider, display_name, api_base, api_key, protocol)
     VALUES (?, ?, ?, ?, ?)`
  ).run(
    patch.provider,
    patch.displayName ?? patch.provider,
    patch.apiBase,
    patch.apiKey ?? '',
    patch.protocol ?? 'openai'
  );
}

function sourceOf(provider: string) {
  const source = getConfiguredSources(db).find((s) => s.provider === provider);
  assert.ok(source, `供应商 ${provider} 应能进入同步清单`);
  return source;
}

test('自定义供应商标识（DeepSeek / openox）可直接同步，Base 不再依赖固定厂商枚举', async () => {
  insertProvider({
    provider: 'DeepSeek',
    displayName: 'DeepSeek官方渠道',
    apiBase: 'https://api.deepseek.com',
    apiKey: encryptSecret('deepseek-key'),
  });
  insertProvider({
    provider: 'openox',
    displayName: 'OpenOx 网关',
    apiBase: 'https://openox.tech/v1',
    apiKey: encryptSecret('openox-key'),
  });

  const seen: { url: string; auth: string }[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: any, init?: any) => {
    const url = String(input);
    const headers = (init?.headers ?? {}) as Record<string, string>;
    seen.push({ url, auth: String(headers.Authorization || headers['x-api-key'] || '') });
    return new Response(
      JSON.stringify({ data: [{ id: url.includes('openox') ? 'ox-model' : 'deepseek-chat', capabilities: ['text'] }] }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    const results = await syncAllSources(db);
    assert.equal(results.length, 2);
    assert.ok(results.every((r) => r.ok), '两个真实供应商都能进入可同步状态');
    assert.deepEqual(
      seen.map((s) => s.url).sort(),
      ['https://api.deepseek.com/models', 'https://openox.tech/v1/models'],
      '按供应商档案的 Base 拉取 /models'
    );
    assert.ok(seen.some((s) => s.auth.includes('deepseek-key')));
    assert.ok(seen.some((s) => s.auth.includes('openox-key')));

    for (const provider of ['DeepSeek', 'openox']) {
      const source = sourceOf(provider);
      assert.equal(validateSyncSource(db, source), null, `${provider} 不应再有阻断性配置问题`);
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('同步前校验区分四类问题并给出下一步操作', () => {
  insertProvider({ provider: 'no-key', apiBase: 'https://no-key.test/v1', apiKey: '' });
  insertProvider({ provider: 'bad-base', apiBase: 'ftp://bad-base.test', apiKey: encryptSecret('k') });
  insertProvider({ provider: 'no-base', apiBase: '', apiKey: encryptSecret('k') });
  insertProvider({ provider: 'no-protocol', apiBase: 'https://no-protocol.test/v1', apiKey: encryptSecret('k'), protocol: '' });

  const noKey = validateSyncSource(db, sourceOf('no-key'));
  assert.equal(noKey?.code, 'NO_KEY');
  assert.match(String(noKey?.message), /未配置 API Key/);
  assert.match(String(noKey?.message), /供应商/, '提示应指向供应商配置入口');

  const badBase = validateSyncSource(db, sourceOf('bad-base'));
  assert.equal(badBase?.code, 'BAD_BASE');
  assert.match(String(badBase?.message), /API Base 非法/);
  assert.match(String(badBase?.message), /https:\/\//, '应给出合法地址示例');

  const noBase = validateSyncSource(db, sourceOf('no-base'));
  assert.equal(noBase?.code, 'NO_BASE');
  assert.match(String(noBase?.message), /未填写 API Base/);

  const noProtocol = validateSyncSource(db, sourceOf('no-protocol'));
  assert.equal(noProtocol?.code, 'NO_PROTOCOL');
  assert.match(String(noProtocol?.message), /未设置协议类型/);
  assert.match(String(noProtocol?.message), /OpenAI 兼容/, '应提示可选协议');
});

test('确认写入按已登记供应商校验（不再命中「供应商参数无效」）', () => {
  assert.equal(isSyncSourceRegistered(db, 'DeepSeek', 'https://api.deepseek.com'), true);
  assert.equal(isSyncSourceRegistered(db, 'openox', 'https://openox.tech/v1'), true);
  assert.equal(
    isSyncSourceRegistered(db, 'DeepSeek', 'https://api.deepseek.com/v1'),
    false,
    'Base 与登记的供应商档案不匹配时不应放行'
  );
  assert.equal(isSyncSourceRegistered(db, 'not-registered', ''), false);

  const result = applySyncChanges(db, {
    provider: 'DeepSeek',
    apiBase: 'https://api.deepseek.com',
    add: [{ modelId: 'deepseek-chat', label: 'DeepSeek Chat', kind: 'text', capabilities: ['text'] }],
  });
  assert.equal(result.added, 1);
  const row = db.prepare(`SELECT * FROM models WHERE model_id = 'deepseek-chat'`).get() as any;
  assert.equal(row.provider, 'DeepSeek');
  assert.equal(row.status, 'pending');
  assert.equal(decryptSecret(row.api_key), 'deepseek-key', '新模型复用供应商档案中的加密 Key');
});

test('Key 解密失败单独给出原因，且不会发起上游请求', async () => {
  // 只保留一个配置损坏的供应商，避免其他供应商（含 models 回退源）的请求干扰计数
  db.prepare(`DELETE FROM model_providers`).run();
  db.prepare(`DELETE FROM models`).run();
  insertProvider({ provider: 'broken-key', apiBase: 'https://broken-key.test/v1', apiKey: 'enc:v1:broken' });

  let calls = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    calls += 1;
    return new Response('{}', { status: 200 });
  }) as typeof fetch;
  try {
    const results = await syncAllSources(db);
    const broken = results.find((r) => r.provider === 'broken-key');
    assert.equal(broken?.ok, false);
    assert.match(String(broken?.message), /解密失败/);
    assert.match(String(broken?.message), /重新填写 Key/, '解密失败要给出恢复动作');
    assert.equal(calls, 0, '配置问题不应打到真实上游');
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
