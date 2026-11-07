import type Database from 'better-sqlite3';
import { createDatabaseBackup } from './db';
import { encryptSecret } from './secrets';

export type ProviderProtocol = 'openai' | 'anthropic';

export interface ProviderProfile {
  id: number;
  provider: string;
  displayName: string;
  apiBase: string;
  label: string;
  protocol: ProviderProtocol;
  groupName: string;
  vendor: string;
  notes: string;
  hasKey: boolean;
  enabled: number;
  updatedAt: string;
  modelCount: number;
  usageCount: number;
}

export interface SaveProviderInput {
  id?: number;
  provider: string;
  displayName?: string;
  apiBase: string;
  /** 新建时可为空；编辑时留空表示保持原 Key */
  apiKey?: string;
  protocol: ProviderProtocol;
  notes?: string;
}

export type SaveProviderResult =
  | { ok: true; id: number; created: boolean; modelsUpdated: number }
  | { ok: false; error: string };

export interface DeleteProviderResult {
  ok: true;
  provider: string;
  apiBase: string;
  modelsDeleted: number;
  usageReferenced: number;
}

export interface ClearModelResult {
  deleted: number;
  providers: number;
  usageSnapshots: number;
  backupPath: string;
}

function sourceLabel(provider: string, apiBase: string) {
  return `${provider}${apiBase ? ` · ${apiBase}` : ''}`;
}

/**
 * 把 models 行里的供应商信息抽到 model_providers，Key 保持加密原样。
 * 幂等：重复执行只会刷新已有供应商档案，不会覆盖已保存的 Key。
 */
export function extractProviderProfiles(db: Database.Database): number {
  const result = db
    .prepare(
      `INSERT INTO model_providers (provider, display_name, api_base, api_key, protocol, group_name, vendor, label, updated_at)
       SELECT m.provider,
              m.provider AS display_name,
              COALESCE(m.api_base, '') AS api_base,
              COALESCE((
                SELECT x.api_key FROM models x
                WHERE x.provider = m.provider AND COALESCE(x.api_base, '') = COALESCE(m.api_base, '')
                  AND x.api_key IS NOT NULL AND x.api_key <> ''
                ORDER BY x.id LIMIT 1
              ), '') AS api_key,
              CASE WHEN m.provider = 'anthropic' THEN 'anthropic' ELSE 'openai' END AS protocol,
              COALESCE((
                SELECT x.group_name FROM models x
                WHERE x.provider = m.provider AND COALESCE(x.api_base, '') = COALESCE(m.api_base, '')
                  AND x.group_name <> ''
                ORDER BY x.id LIMIT 1
              ), '') AS group_name,
              COALESCE((
                SELECT x.vendor FROM models x
                WHERE x.provider = m.provider AND COALESCE(x.api_base, '') = COALESCE(m.api_base, '')
                  AND x.vendor <> ''
                ORDER BY x.id LIMIT 1
              ), '') AS vendor,
              m.provider || CASE WHEN COALESCE(m.api_base, '') <> '' THEN ' · ' || m.api_base ELSE '' END AS label,
              datetime('now','localtime')
       FROM models m
       WHERE m.provider <> ''
       GROUP BY m.provider, COALESCE(m.api_base, '')
       ON CONFLICT(provider, api_base) DO UPDATE SET
         display_name = CASE WHEN model_providers.display_name = '' THEN excluded.display_name ELSE model_providers.display_name END,
         protocol = model_providers.protocol,
         api_key = CASE WHEN excluded.api_key <> '' THEN excluded.api_key ELSE model_providers.api_key END,
         group_name = CASE WHEN excluded.group_name <> '' THEN excluded.group_name ELSE model_providers.group_name END,
         vendor = CASE WHEN excluded.vendor <> '' THEN excluded.vendor ELSE model_providers.vendor END,
         label = CASE WHEN excluded.label <> '' THEN excluded.label ELSE model_providers.label END,
         updated_at = excluded.updated_at`
    )
    .run();
  return result.changes;
}

/** 手动新增/编辑模型时同步维护供应商档案，后续清空模型不会连带丢失 Key 与 Base。 */
export function upsertProviderProfile(
  db: Database.Database,
  data: { provider: string; apiBase?: string | null; apiKey?: string | null; groupName?: string | null; vendor?: string | null }
) {
  const provider = String(data.provider || '').trim();
  if (!provider) return;
  const apiBase = String(data.apiBase || '').trim();
  db.prepare(
    `INSERT INTO model_providers (provider, display_name, api_base, api_key, protocol, group_name, vendor, label, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now','localtime'))
     ON CONFLICT(provider, api_base) DO UPDATE SET
       api_key = CASE WHEN excluded.api_key <> '' THEN excluded.api_key ELSE model_providers.api_key END,
       group_name = CASE WHEN excluded.group_name <> '' THEN excluded.group_name ELSE model_providers.group_name END,
       vendor = CASE WHEN excluded.vendor <> '' THEN excluded.vendor ELSE model_providers.vendor END,
       label = CASE WHEN excluded.label <> '' THEN excluded.label ELSE model_providers.label END,
       updated_at = excluded.updated_at`
  ).run(
    provider,
    provider,
    apiBase,
    String(data.apiKey || ''),
    provider === 'anthropic' ? 'anthropic' : 'openai',
    String(data.groupName || '').trim(),
    String(data.vendor || '').trim(),
    sourceLabel(provider, apiBase)
  );
}

export function listProviderProfiles(db: Database.Database): ProviderProfile[] {
  return (
    db
      .prepare(
        `SELECT p.id, p.provider, COALESCE(p.display_name, '') AS displayName,
                COALESCE(p.api_base, '') AS apiBase, p.label, p.protocol,
                p.group_name AS groupName, p.vendor, COALESCE(p.notes, '') AS notes,
                CASE WHEN p.api_key IS NOT NULL AND p.api_key <> '' THEN 1 ELSE 0 END AS hasKey,
                p.enabled, p.updated_at AS updatedAt,
                (SELECT COUNT(*) FROM models m WHERE m.provider = p.provider) AS modelCount,
                (SELECT COUNT(*) FROM usage_logs u
                 WHERE u.model_id IN (SELECT m.model_id FROM models m
                                      WHERE m.provider = p.provider AND m.model_id IS NOT NULL AND m.model_id <> '')
                    OR (COALESCE(u.model_id, '') = ''
                        AND u.model_label IN (SELECT m.label FROM models m WHERE m.provider = p.provider))) AS usageCount
         FROM model_providers p
         ORDER BY p.provider, p.api_base`
      )
      .all() as (Omit<ProviderProfile, 'hasKey'> & { hasKey: number })[]
  ).map((p) => ({ ...p, hasKey: p.hasKey === 1 }));
}

function normalizedBase(raw: string): string {
  return String(raw || '').trim().replace(/\/+$/, '');
}

function providerMetaKey(provider: string, apiBase: string) {
  return `model_sync:${provider}:${apiBase || 'default'}`;
}

/** 新增或编辑供应商：校验名称/Base/重名，Key 加密存储；改名或换 Base 时同步迁移已接入的模型。 */
export function saveProviderProfile(db: Database.Database, input: SaveProviderInput): SaveProviderResult {
  const provider = String(input.provider || '').trim();
  if (!provider) return { ok: false, error: '供应商名称必填' };
  if (provider.length > 40) return { ok: false, error: '供应商名称最长 40 个字符' };
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(provider)) {
    return { ok: false, error: '供应商名称只能是字母、数字、点、下划线或短横线，且以字母或数字开头' };
  }
  const apiBase = normalizedBase(input.apiBase);
  if (!apiBase) return { ok: false, error: 'API Base 必填' };
  let parsed: URL;
  try {
    parsed = new URL(apiBase);
  } catch {
    return { ok: false, error: 'API Base 必须是完整的 URL，例如 https://api.openai.com/v1' };
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    return { ok: false, error: 'API Base 必须以 http:// 或 https:// 开头' };
  }
  const displayName = String(input.displayName || '').trim().slice(0, 60);
  const notes = String(input.notes || '').trim().slice(0, 500);
  const protocol: ProviderProtocol = input.protocol === 'anthropic' ? 'anthropic' : 'openai';
  const plainKey = String(input.apiKey || '').trim();

  const conflict = db
    .prepare(
      `SELECT id, provider FROM model_providers
       WHERE lower(provider) = lower(?) AND id <> ?
       ORDER BY id LIMIT 1`
    )
    .get(provider, Number(input.id ?? 0)) as { id: number; provider: string } | undefined;
  if (conflict) {
    return { ok: false, error: `供应商名称「${conflict.provider}」已存在，请换一个唯一标识` };
  }

  const label = displayName || provider;

  if (input.id) {
    const row = db
      .prepare(`SELECT id, provider, COALESCE(api_base, '') AS api_base FROM model_providers WHERE id = ?`)
      .get(Number(input.id)) as { id: number; provider: string; api_base: string } | undefined;
    if (!row) return { ok: false, error: '供应商不存在或已被删除' };

    const tx = db.transaction(() => {
      db.prepare(
        `UPDATE model_providers SET provider = ?, display_name = ?, api_base = ?, protocol = ?, notes = ?, label = ?,
           updated_at = datetime('now','localtime') WHERE id = ?`
      ).run(provider, displayName, apiBase, protocol, notes, label, row.id);
      if (plainKey) {
        db.prepare(`UPDATE model_providers SET api_key = ? WHERE id = ?`).run(encryptSecret(plainKey), row.id);
      }
      if (row.provider !== provider || row.api_base !== apiBase) {
        // 供应商标识或 Base 变更后，已接入的模型跟随新配置，避免成为无主模型
        const updated = db
          .prepare(
            `UPDATE models SET provider = ?, api_base = ?, updated_at = datetime('now','localtime')
             WHERE provider = ?`
          )
          .run(provider, apiBase, row.provider);
        db.prepare(`DELETE FROM meta WHERE k = ?`).run(providerMetaKey(row.provider, row.api_base));
        return updated.changes;
      }
      return 0;
    });
    return { ok: true, id: row.id, created: false, modelsUpdated: tx() };
  }

  const encrypted = plainKey ? encryptSecret(plainKey) : '';
  const result = db
    .prepare(
      `INSERT INTO model_providers (provider, display_name, api_base, api_key, protocol, notes, label, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now','localtime'))`
    )
    .run(provider, displayName, apiBase, encrypted, protocol, notes, label);
  return { ok: true, id: Number(result.lastInsertRowid), created: true, modelsUpdated: 0 };
}

/** 删除供应商：同供应商下的模型配置一并删除，历史用量/流水只保留快照、不做删除。 */
export function deleteProviderProfile(db: Database.Database, id: number): DeleteProviderResult | { ok: false; error: string } {
  const row = db
    .prepare(`SELECT id, provider, COALESCE(api_base, '') AS api_base, display_name FROM model_providers WHERE id = ?`)
    .get(Number(id)) as { id: number; provider: string; api_base: string; display_name: string } | undefined;
  if (!row) return { ok: false, error: '供应商不存在或已被删除' };

  const modelsDeleted = (
    db.prepare(`SELECT COUNT(*) AS n FROM models WHERE provider = ?`).get(row.provider) as { n: number }
  ).n;
  const usageReferenced = (
    db
      .prepare(
        `SELECT COUNT(*) AS n FROM usage_logs
         WHERE model_id IN (SELECT model_id FROM models
                            WHERE provider = ? AND model_id IS NOT NULL AND model_id <> '')
            OR (COALESCE(model_id, '') = ''
                AND model_label IN (SELECT label FROM models WHERE provider = ?))`
      )
      .get(row.provider, row.provider) as { n: number }
  ).n;

  const tx = db.transaction(() => {
    // 删除模型前先补全历史流水快照，旧账里的模型名与单价不依赖 models 表
    backfillUsageSnapshots(db);
    db.prepare(`DELETE FROM models WHERE provider = ?`).run(row.provider);
    db.prepare(`DELETE FROM model_providers WHERE id = ?`).run(row.id);
    db.prepare(`DELETE FROM meta WHERE k = ?`).run(providerMetaKey(row.provider, row.api_base));
  });
  tx();
  return {
    ok: true,
    provider: row.provider,
    apiBase: row.api_base,
    modelsDeleted,
    usageReferenced,
  };
}

/**
 * 清空前把当时的模型 ID 与单价写进 usage_logs。
 * 名称字段 model_label 一直是快照，不依赖 models 表；这里补上单价，保证旧账还能显示计费口径。
 */
export function backfillUsageSnapshots(db: Database.Database): number {
  return db
    .prepare(
      `UPDATE usage_logs AS u SET
         model_id = (SELECT m.model_id FROM models m WHERE m.label = u.model_label ORDER BY m.id DESC LIMIT 1),
         price_in = COALESCE((SELECT m.price_in FROM models m WHERE m.label = u.model_label ORDER BY m.id DESC LIMIT 1), 0),
         price_out = COALESCE((SELECT m.price_out FROM models m WHERE m.label = u.model_label ORDER BY m.id DESC LIMIT 1), 0),
         price_unit = COALESCE((SELECT m.price_unit FROM models m WHERE m.label = u.model_label ORDER BY m.id DESC LIMIT 1), u.price_unit)
       WHERE u.model_id IS NULL`
    )
    .run().changes;
}

/**
 * 管理员显式操作：先备份 → 抽取供应商档案 → 回填用量快照 → 清空 models。
 * 不做任何启动时自动清理；可重复执行，第二次只留下备份并返回 0 条删除。
 */
export function clearModelConfigs(db: Database.Database): ClearModelResult {
  const backupPath = createDatabaseBackup(db, 'lingjing-pre-model-clear');
  let deleted = 0;
  let providers = 0;
  let usageSnapshots = 0;
  const tx = db.transaction(() => {
    deleted = (db.prepare(`SELECT COUNT(*) AS n FROM models`).get() as { n: number }).n;
    providers = extractProviderProfiles(db);
    usageSnapshots = backfillUsageSnapshots(db);
    db.prepare(`DELETE FROM models`).run();
  });
  tx();
  return { deleted, providers, usageSnapshots, backupPath };
}
