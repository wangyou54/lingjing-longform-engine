import type Database from 'better-sqlite3';
import { defaultApiBase, hasProviderEnvKey, listProviderModels } from './ai/gateway';
import { decryptSecret, isEncryptedSecret } from './secrets';
import type { ModelKind, ModelStatus } from './types';

export interface UpstreamModel {
  id: string;
  name: string;
  capabilities: string[];
}

export interface ExistingModelRow {
  id: number;
  provider: string;
  api_base: string;
  model_id: string;
  label: string;
  kind: ModelKind;
  status: ModelStatus;
  source: string;
  price_in: number;
  price_out: number;
}

export interface ModelDiff {
  added: UpstreamModel[];
  existing: { upstream: UpstreamModel; row: ExistingModelRow; recoverable: boolean }[];
  missing: ExistingModelRow[];
}

export interface ConfiguredSource {
  provider: string;
  apiBase: string;
  displayName: string;
  /** 供应商档案里保存的协议；空字符串表示尚未设置，同步前会给出明确提示 */
  protocol: 'openai' | 'anthropic' | '';
  label: string;
  modelCount: number;
  hasKey: boolean;
}

export interface SyncSourceIssue {
  code: 'NO_KEY' | 'NO_BASE' | 'BAD_BASE' | 'NO_PROTOCOL';
  message: string;
}

export interface SyncState {
  at: string;
  ok: boolean;
  message: string;
  added: number;
  existing: number;
  missing: number;
}

export interface SyncSourceResult extends SyncState {
  provider: string;
  apiBase: string;
  label: string;
  addedModels: (UpstreamModel & { kind: ModelKind; unsupported: boolean; reason: string })[];
  existingModels: {
    id: number;
    modelId: string;
    label: string;
    status: ModelStatus;
    source: string;
    recoverable: boolean;
  }[];
  missingModels: ExistingModelRow[];
}

export interface ApplySyncPayload {
  provider: string;
  apiBase: string;
  add?: { modelId: string; label?: string; kind?: ModelKind; capabilities?: string[] }[];
  retireIds?: number[];
  restoreIds?: number[];
}

export function normalizeModelKey(id: string): string {
  return String(id || '')
    .trim()
    .toLowerCase()
    .replace(/[._]/g, '-');
}

function nowText(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/** 同步状态存 meta，键按供应商 + Base 区分；不覆盖模型本身 */
export function syncStateKey(provider: string, apiBase: string): string {
  return `model_sync:${provider}:${apiBase || 'default'}`;
}

const UNSUPPORTED_PATTERN = /(embedding|embed|audio|tts|speech|whisper|rerank|moderation)/i;
const IMAGE_PATTERN = /(image|dall-?e|imagen|flux|sdxl|stable-diffusion|midjourney|seedream|kolors)/i;
const VISION_PATTERN = /(vision|multimodal|vl-|-vl)/i;

/**
 * 分类建议：先看上游能力字段，再看名称特征；只作为建议，最终必须由管理员确认。
 * embedding / audio / rerank 这类超出文本、图片两条链路的能力直接标记为不支持。
 */
export function suggestModel(
  id: string,
  name: string,
  upstreamCapabilities: string[] = []
): { kind: ModelKind; capabilities: string[]; unsupported: boolean; reason: string } {
  const caps = new Set(upstreamCapabilities.map((c) => c.toLowerCase()));
  const text = `${id} ${name}`.toLowerCase();
  const has = (pattern: RegExp) => pattern.test(text);

  const unsupportedByCaps = Array.from(caps).some((c) => UNSUPPORTED_PATTERN.test(c));
  if (unsupportedByCaps || has(UNSUPPORTED_PATTERN)) {
    const matched = Array.from(caps).filter((c) => UNSUPPORTED_PATTERN.test(c));
    return {
      kind: 'unsupported',
      capabilities: Array.from(caps),
      unsupported: true,
      reason: matched.length ? `上游能力标记为 ${matched.join(', ')}` : '模型名包含 embedding / audio / rerank 等特征',
    };
  }

  const imageByCaps = Array.from(caps).some((c) => c.includes('output:image') || c === 'image_generation' || c === 'images');
  const imageByName = has(IMAGE_PATTERN) && !has(/image-to-|image_edit|imageedit/);
  if (imageByCaps || imageByName) {
    return {
      kind: 'image',
      capabilities: ['image', ...Array.from(caps)],
      unsupported: false,
      reason: imageByCaps ? '上游能力标记为图片输出' : '模型名包含 image / dalle / imagen 等特征',
    };
  }

  const vision = Array.from(caps).some((c) => c.includes('vision') || c.includes('input:image')) || has(VISION_PATTERN);
  return {
    kind: 'text',
    capabilities: vision ? ['text', 'vision', ...Array.from(caps)] : ['text', ...Array.from(caps)],
    unsupported: false,
    reason: vision ? '上游能力或名称显示支持图片输入（视觉），仍按文本模型建议' : '默认为文本对话模型',
  };
}

/** 纯函数差异计算：新增 / 已存在 / 上游已下线；已下线的不重复列入 missing */
export function computeModelDiff(existing: ExistingModelRow[], upstream: UpstreamModel[]): ModelDiff {
  const rowsByKey = new Map<string, ExistingModelRow>();
  for (const row of existing) rowsByKey.set(normalizeModelKey(row.model_id), row);

  const upstreamKeys = new Set<string>();
  const added: UpstreamModel[] = [];
  const matched: ModelDiff['existing'] = [];
  for (const item of upstream) {
    const key = normalizeModelKey(item.id);
    if (upstreamKeys.has(key)) continue;
    upstreamKeys.add(key);
    const row = rowsByKey.get(key);
    if (row) matched.push({ upstream: item, row, recoverable: row.status === 'retired' });
    else added.push(item);
  }

  const missing = existing.filter((row) => row.status !== 'retired' && !upstreamKeys.has(normalizeModelKey(row.model_id)));
  return { added, existing: matched, missing };
}

export function getConfiguredSources(db: Database.Database): ConfiguredSource[] {
  // 清空模型后供应商档案仍保留；老库尚未抽取时回退到 models 行里的配置。
  const modelRows = db
    .prepare(
      `SELECT provider, COALESCE(api_base, '') AS api_base, COUNT(*) AS model_count,
              MAX(CASE WHEN api_key IS NOT NULL AND api_key <> '' THEN 1 ELSE 0 END) AS has_key
       FROM models
       WHERE provider <> ''
       GROUP BY provider, COALESCE(api_base, '')
       ORDER BY provider, api_base`
    )
    .all() as { provider: string; api_base: string; model_count: number; has_key: number }[];
  const providerRows = db
    .prepare(
      `SELECT provider, COALESCE(display_name, '') AS display_name, COALESCE(api_base, '') AS api_base,
              protocol,
              CASE WHEN api_key IS NOT NULL AND api_key <> '' THEN 1 ELSE 0 END AS has_key
       FROM model_providers
       WHERE provider <> ''`
    )
    .all() as {
    provider: string;
    display_name: string;
    api_base: string;
    protocol: string;
    has_key: number;
  }[];

  const merged = new Map<
    string,
    { provider: string; apiBase: string; displayName: string; protocol: 'openai' | 'anthropic' | ''; modelCount: number; hasKey: boolean }
  >();
  for (const r of modelRows) {
    merged.set(`${r.provider}\u0000${r.api_base}`, {
      provider: r.provider,
      apiBase: r.api_base,
      displayName: r.provider,
      protocol: r.provider === 'anthropic' ? 'anthropic' : 'openai',
      modelCount: r.model_count,
      hasKey: r.has_key === 1,
    });
  }
  for (const r of providerRows) {
    const key = `${r.provider}\u0000${r.api_base}`;
    const cur = merged.get(key);
    merged.set(key, {
      provider: r.provider,
      apiBase: r.api_base,
      displayName: r.display_name || r.provider,
      protocol: r.protocol === 'anthropic' ? 'anthropic' : r.protocol === 'openai' ? 'openai' : '',
      modelCount: cur?.modelCount ?? 0,
      hasKey: r.has_key === 1 || (cur?.hasKey ?? false),
    });
  }
  return Array.from(merged.values())
    .sort((a, b) => `${a.provider}${a.apiBase}`.localeCompare(`${b.provider}${b.apiBase}`))
    .map((r) => ({
      provider: r.provider,
      apiBase: r.apiBase,
      displayName: r.displayName,
      protocol: r.protocol,
      label: `${r.displayName}${r.apiBase ? ` · ${r.apiBase}` : ''}`,
      modelCount: r.modelCount,
      hasKey: r.hasKey,
    }));
}

function sourceTitle(source: Pick<ConfiguredSource, 'provider' | 'displayName'>): string {
  return source.displayName && source.displayName !== source.provider
    ? `${source.displayName}（${source.provider}）`
    : source.provider;
}

/**
 * 同步前的可操作校验：缺 Key / Base 为空或非法 / 协议未设置，各自给出下一步该做什么。
 * 解密失败在读取 Key 时单独抛出，避免与配置缺失混淆。
 */
export function validateSyncSource(db: Database.Database, source: ConfiguredSource): SyncSourceIssue | null {
  const title = sourceTitle(source);
  const base = String(source.apiBase || '').trim() || defaultApiBase(source.provider);
  if (!base) {
    return {
      code: 'NO_BASE',
      message: `供应商「${title}」未填写 API Base：请在「供应商」中编辑它，填写完整地址（例如 https://api.deepseek.com 或 https://openox.tech/v1）并保存后重试。`,
    };
  }
  let parsed: URL;
  try {
    parsed = new URL(base);
  } catch {
    return {
      code: 'BAD_BASE',
      message: `供应商「${title}」的 API Base 非法（当前为「${source.apiBase || '空'}」）：请填写以 http:// 或 https:// 开头的完整地址，例如 https://openox.tech/v1，保存后重试。`,
    };
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    return {
      code: 'BAD_BASE',
      message: `供应商「${title}」的 API Base 非法（当前为「${source.apiBase}」，只支持 http/https）：请改成完整地址（例如 https://openox.tech/v1）并保存后重试。`,
    };
  }
  if (!source.protocol) {
    return {
      code: 'NO_PROTOCOL',
      message: `供应商「${title}」未设置协议类型：请在「供应商」中编辑它，选择「OpenAI 兼容」或「Anthropic」并保存后重试。`,
    };
  }
  if (!storedSourceKey(db, source.provider, source.apiBase) && !hasProviderEnvKey(source.provider)) {
    return {
      code: 'NO_KEY',
      message: `供应商「${title}」未配置 API Key：请在「供应商」中编辑它并填写 Key（保存后加密存储），或为内置供应商配置环境变量，再重新同步。`,
    };
  }
  return null;
}

/** 该供应商（含 Base）是否已在供应商档案或模型配置中登记；用于确认同步写入，不再依赖固定厂商枚举 */
export function isSyncSourceRegistered(db: Database.Database, provider: string, apiBase: string): boolean {
  const row = db
    .prepare(
      `SELECT 1 AS ok FROM model_providers WHERE provider = ? AND COALESCE(api_base, '') = ?
       UNION ALL
       SELECT 1 AS ok FROM models WHERE provider = ? AND COALESCE(api_base, '') = ?
       LIMIT 1`
    )
    .get(provider, apiBase, provider, apiBase) as { ok: number } | undefined;
  return !!row;
}

function existingRowsForSource(db: Database.Database, provider: string, apiBase: string): ExistingModelRow[] {
  return db
    .prepare(
      `SELECT id, provider, COALESCE(api_base, '') AS api_base, model_id, label, kind, status, source, price_in, price_out
       FROM models
       WHERE provider = ? AND COALESCE(api_base, '') = ?
       ORDER BY id`
    )
    .all(provider, apiBase) as ExistingModelRow[];
}

/** 取该供应商已保存的加密 Key：优先独立供应商档案，其次旧 models 行。 */
function storedSourceKey(db: Database.Database, provider: string, apiBase: string): string {
  const fromProvider = db
    .prepare(
      `SELECT api_key FROM model_providers
       WHERE provider = ? AND COALESCE(api_base, '') = ? AND api_key IS NOT NULL AND api_key <> ''
       ORDER BY id LIMIT 1`
    )
    .get(provider, apiBase) as { api_key: string } | undefined;
  if (fromProvider) return fromProvider.api_key;
  const fromModel = db
    .prepare(
      `SELECT api_key FROM models
       WHERE provider = ? AND COALESCE(api_base, '') = ? AND api_key IS NOT NULL AND api_key <> ''
       ORDER BY id LIMIT 1`
    )
    .get(provider, apiBase) as { api_key: string } | undefined;
  return fromModel?.api_key ?? '';
}

/** 取该供应商任意一条已保存的加密 Key；没有则交给环境变量兜底 */
function sourceKey(db: Database.Database, provider: string, apiBase: string): string {
  const stored = storedSourceKey(db, provider, apiBase);
  if (!stored) return '';
  if (isEncryptedSecret(stored)) {
    try {
      return decryptSecret(stored);
    } catch (e) {
      throw new Error(
        `供应商「${provider}」的 API Key 解密失败：${e instanceof Error ? e.message : '未知错误'}。` +
          '请在「供应商」中重新填写 Key 并保存；若刚更换过服务端 LJ_KEY_ENCRYPTION_SECRET，请恢复原密钥后重试。'
      );
    }
  }
  throw new Error(`供应商「${provider}」的 API Key 未加密存储：请在「供应商」中重新保存 Key 后再同步。`);
}

export function saveSyncState(db: Database.Database, provider: string, apiBase: string, state: SyncState) {
  db.prepare(`INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)`).run(
    syncStateKey(provider, apiBase),
    JSON.stringify(state)
  );
}

export function getSyncStates(db: Database.Database): Record<string, SyncState> {
  const rows = db.prepare(`SELECT k, v FROM meta WHERE k LIKE 'model_sync:%'`).all() as { k: string; v: string }[];
  const out: Record<string, SyncState> = {};
  for (const row of rows) {
    try {
      out[row.k] = JSON.parse(row.v) as SyncState;
    } catch {
      // 历史脏数据忽略，下一次同步会覆盖
    }
  }
  return out;
}

/**
 * 逐个供应商拉取模型。单个失败只记录该供应商的错误，不影响其他供应商。
 * 只发 GET /models，不消耗生成额度。
 */
export async function syncAllSources(db: Database.Database): Promise<SyncSourceResult[]> {
  const sources = getConfiguredSources(db);
  return Promise.all(
    sources.map(async (source): Promise<SyncSourceResult> => {
      const at = nowText();
      try {
        const issue = validateSyncSource(db, source);
        if (issue) throw new Error(issue.message);
        const key = sourceKey(db, source.provider, source.apiBase);
        const upstream = await listProviderModels(
          source.provider,
          key,
          source.apiBase || null,
          source.protocol || 'openai'
        );
        const diff = computeModelDiff(existingRowsForSource(db, source.provider, source.apiBase), upstream);
        const message = diff.added.length || diff.missing.length
          ? `新增 ${diff.added.length} 个，上游已下线 ${diff.missing.length} 个`
          : '上游模型清单无变化';
        const state: SyncState = {
          at,
          ok: true,
          message,
          added: diff.added.length,
          existing: diff.existing.length,
          missing: diff.missing.length,
        };
        saveSyncState(db, source.provider, source.apiBase, state);
        return {
          ...state,
          provider: source.provider,
          apiBase: source.apiBase,
          label: source.label,
          addedModels: diff.added.map((item) => {
            const suggestion = suggestModel(item.id, item.name, item.capabilities);
            return {
              ...item,
              kind: suggestion.kind,
              unsupported: suggestion.unsupported,
              reason: suggestion.reason,
            };
          }),
          existingModels: diff.existing.map((item) => ({
            id: item.row.id,
            modelId: item.upstream.id,
            label: item.upstream.name || item.upstream.id,
            status: item.row.status,
            source: item.row.source,
            recoverable: item.recoverable,
          })),
          missingModels: diff.missing,
        };
      } catch (e) {
        const message = e instanceof Error ? e.message : '拉取失败';
        const state: SyncState = { at, ok: false, message, added: 0, existing: 0, missing: 0 };
        saveSyncState(db, source.provider, source.apiBase, state);
        return {
          ...state,
          provider: source.provider,
          apiBase: source.apiBase,
          label: source.label,
          addedModels: [],
          existingModels: [],
          missingModels: [],
        };
      }
    })
  );
}

/**
 * 管理员确认后写入：新增一律 pending（等定价），下线只改状态不删除，恢复回到 pending 由管理员确认启用。
 */
export function applySyncChanges(db: Database.Database, payload: ApplySyncPayload) {
  const provider = payload.provider;
  const apiBase = payload.apiBase;
  const insert = db.prepare(
    `INSERT INTO models (
       tier, provider, model_id, label, input_rate, output_rate, per1000, enabled, is_default, whitelist_only,
       api_base, api_key, notes, kind, price_in, price_out, price_unit, currency, group_name, vendor,
       official_ref, recharge_price, subscription_price, multiplier_in, multiplier_out, tags, image_tiers,
       image_tokens, pricing_note, source, status, discovered_at, retired_at, capabilities,
       supports_temperature, token_field, updated_at
     ) VALUES (
       'unified', ?, ?, ?, 0, 0, 0, 0, 0, 0,
       ?, ?, '从上游模型接口同步，等待管理员确认类型与价格', ?, 0, 0, ?, 'CNY', '', ?,
       '', '', '', 0, 0, '[]', '[]',
       0, '同步发现，尚未定价', 'sync', 'pending', ?, NULL, ?,
       1, 'max_tokens', datetime('now','localtime')
     )`
  );
  const donorKey = storedSourceKey(db, provider, apiBase);

  const tx = db.transaction(() => {
    let added = 0;
    let skipped = 0;
    let retired = 0;
    let restored = 0;
    const seen = new Set<string>();
    const existingKeys = new Set(
      existingRowsForSource(db, provider, apiBase).map((r) => normalizeModelKey(r.model_id))
    );

    for (const item of payload.add ?? []) {
      const modelId = String(item.modelId || '').trim();
      if (!modelId) continue;
      const key = normalizeModelKey(modelId);
      if (seen.has(key) || existingKeys.has(key)) {
        skipped += 1;
        continue;
      }
      seen.add(key);
      existingKeys.add(key);
      const suggestion = suggestModel(modelId, item.label || modelId, item.capabilities);
      const kind: ModelKind = item.kind && item.kind !== 'legacy' ? item.kind : suggestion.kind;
      const priceUnit = kind === 'image' ? 'per_image' : 'per_1m_tokens';
      insert.run(
        provider,
        modelId,
        (item.label || modelId).slice(0, 120),
        apiBase,
        donorKey,
        kind,
        priceUnit,
        provider,
        nowText(),
        JSON.stringify(item.capabilities?.length ? item.capabilities : suggestion.capabilities)
      );
      added += 1;
    }

    for (const id of payload.retireIds ?? []) {
      const changed = db
        .prepare(
          `UPDATE models SET status = 'retired', enabled = 0, is_default = 0, retired_at = datetime('now','localtime'),
             updated_at = datetime('now','localtime')
           WHERE id = ? AND provider = ? AND COALESCE(api_base, '') = ? AND status <> 'retired'`
        )
        .run(id, provider, apiBase);
      retired += changed.changes;
    }

    for (const id of payload.restoreIds ?? []) {
      const changed = db
        .prepare(
          `UPDATE models SET status = 'pending', enabled = 0, retired_at = NULL,
             updated_at = datetime('now','localtime')
           WHERE id = ? AND provider = ? AND COALESCE(api_base, '') = ? AND status = 'retired'`
        )
        .run(id, provider, apiBase);
      restored += changed.changes;
    }

    return { added, skipped, retired, restored };
  });
  return tx();
}
