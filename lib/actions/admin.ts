'use server';

import { revalidatePath } from 'next/cache';
import { getDb } from '../db';
import { getCurrentUser } from '../auth';
import { decryptSecret, encryptSecret } from '../secrets';
import { modelEnableIssue } from '../billing';
import { lowestTierPrice, parseImageTierConfig, serializeImageTierConfig, validateImageTierConfig } from '../image-tiers';
import { applySyncChanges, isSyncSourceRegistered, syncAllSources, type ApplySyncPayload } from '../model-sync';
import { listProviderModels } from '../ai/gateway';
import { listProbeCandidates, probeModel, probeModels, type ModelProbeResult } from '../model-probe';
import {
  clearModelConfigs,
  deleteProviderProfile,
  saveProviderProfile,
  upsertProviderProfile,
  type ProviderProtocol,
  type SaveProviderInput,
} from '../model-cleanup';
import { savePurchaseUrlsConfig, type PurchaseUrlsConfig } from '../purchase-urls';

const MODEL_PROVIDERS = ['deepseek', 'openai', 'qwen', 'gemini', 'anthropic'];
const UNIFIED_TIER = 'unified';

async function admin() {
  const u = await getCurrentUser();
  if (!u || u.role !== 'admin') throw new Error('需要管理员权限');
  return u;
}

export async function adminUpdateModel(id: number, patch: Record<string, string | number | null>) {
  try {
    const a = await admin();
    const db = getDb();
    const before = db.prepare(`SELECT * FROM models WHERE id = ?`).get(id) as Record<string, any> | undefined;
    if (!before) return { ok: false, error: '模型不存在' };
    if (typeof patch.image_tiers === 'string') {
      const tierIssue = validateImageTierConfig(patch.image_tiers);
      if (tierIssue) return { ok: false, error: tierIssue };
      patch.image_tiers = serializeImageTierConfig(parseImageTierConfig(patch.image_tiers));
    }
    const allowed = [
      'label',
      'provider',
      'model_id',
      'enabled',
      'is_default',
      'whitelist_only',
      'api_base',
      'api_key',
      'kind',
      'price_in',
      'price_out',
      'price_unit',
      'currency',
      'group_name',
      'vendor',
      'official_ref',
      'recharge_price',
      'subscription_price',
      'multiplier_in',
      'multiplier_out',
      'tags',
      'image_tiers',
      'image_tokens',
      'pricing_note',
      'capabilities',
      'supports_temperature',
      'token_field',
      'min_plan',
      'cost_in',
      'cost_out',
      'context_tier_threshold',
      'price_in_long',
      'price_out_long',
      'price_cache_write',
      'price_cache_read',
      'peak_multiplier',
    ];
    const statusPatch = typeof patch.status === 'string' ? patch.status : null;
    for (const [k, v] of Object.entries(patch)) {
      if (!allowed.includes(k)) continue;
      if (k === 'api_key') {
        // 空值表示保持原 Key；非空值先加密再落库，绝不明文写入
        const plain = String(v ?? '').trim();
        if (!plain) continue;
        db.prepare(`UPDATE models SET api_key = ? WHERE id = ?`).run(encryptSecret(plain), id);
        continue;
      }
      if (k === 'kind') {
        const kind = v === 'image' ? 'image' : v === 'unsupported' ? 'unsupported' : v === 'legacy' ? 'legacy' : 'text';
        db.prepare(`UPDATE models SET kind = ? WHERE id = ?`).run(kind, id);
        continue;
      }
      if (k === 'token_field') {
        db.prepare(`UPDATE models SET token_field = ?, updated_at = datetime('now','localtime') WHERE id = ?`).run(
          v === 'max_completion_tokens' ? 'max_completion_tokens' : 'max_tokens',
          id
        );
        continue;
      }
      if (k === 'is_default' && v === 1) {
        // 默认模型按「文本 / 图片」分开，避免把另一个类别的默认清掉
        const row = db.prepare(`SELECT kind FROM models WHERE id = ?`).get(id) as { kind: string } | undefined;
        db.prepare(`UPDATE models SET is_default = 0 WHERE kind = ?`).run(row?.kind ?? 'text');
      }
      db.prepare(`UPDATE models SET ${k} = ? WHERE id = ?`).run(v, id);
    }
    syncDerivedRates(db, id);
    // 供应商 / Base / 模型 ID / Key 变化后，旧探测结论不再可信，重置为「未验证」
    if (['provider', 'model_id', 'api_base', 'api_key'].some((k) => k in patch)) {
      db.prepare(
        `UPDATE models SET probe_status = 'unknown', probe_at = NULL, probe_latency_ms = 0,
                probe_error_code = '', probe_error = '' WHERE id = ?`
      ).run(id);
    }
    // 档位价是计费唯一依据；price_in 只同步为最低档「起步价」，让旧的价格列与可用模型 SQL 继续有效
    if (typeof patch.image_tiers === 'string') {
      const rowKind = db.prepare(`SELECT kind FROM models WHERE id = ?`).get(id) as { kind: string } | undefined;
      if (rowKind?.kind === 'image') {
        const lowest = lowestTierPrice(parseImageTierConfig(patch.image_tiers));
        db.prepare(`UPDATE models SET price_in = ?, price_unit = 'per_image', image_tokens = 0 WHERE id = ?`).run(lowest, id);
      }
    }

    const row = db.prepare(`SELECT * FROM models WHERE id = ?`).get(id) as any;
    // 只有「已定价 + 类型支持」才允许上线；未定价一律留在待配置（分组仅作备注，不参与判断）
    if (statusPatch === 'retired') {
      db.prepare(
        `UPDATE models SET status = 'retired', enabled = 0, is_default = 0, retired_at = datetime('now','localtime') WHERE id = ?`
      ).run(id);
    } else if (statusPatch === 'pending') {
      db.prepare(`UPDATE models SET status = 'pending', enabled = 0, is_default = 0 WHERE id = ?`).run(id);
    } else if (statusPatch === 'active' || patch.enabled === 1) {
      const issue = modelEnableIssue(row);
      if (issue) return { ok: false, error: issue };
      db.prepare(
        `UPDATE models SET status = 'active', enabled = 1, retired_at = NULL, updated_at = datetime('now','localtime') WHERE id = ?`
      ).run(id);
    } else if (patch.enabled === 0) {
      const status = row.status === 'retired' ? 'retired' : 'pending';
      db.prepare(`UPDATE models SET status = ?, enabled = 0 WHERE id = ?`).run(status, id);
    } else if (row.kind === 'unsupported' || row.kind === 'legacy') {
      db.prepare(`UPDATE models SET status = 'pending', enabled = 0 WHERE id = ?`).run(id);
    }

    // 价格闭环：任何改动后都不允许「已启用但未定价」的模型留在可用状态
    const finalRow = db.prepare(`SELECT * FROM models WHERE id = ?`).get(id) as any;
    if (finalRow && finalRow.enabled === 1 && modelEnableIssue(finalRow)) {
      db.prepare(`UPDATE models SET status = 'pending', enabled = 0, is_default = 0 WHERE id = ?`).run(id);
    }

    upsertProviderProfile(db, {
      provider: row.provider,
      apiBase: row.api_base,
      apiKey: row.api_key,
      groupName: row.group_name,
      vendor: row.vendor,
    });

    // 审计日志不落明文 Key，只记录是否更新
    const safePatch = { ...patch };
    if ('api_key' in safePatch) safePatch.api_key = safePatch.api_key ? '已更新' : '已清空';
    db.prepare(`INSERT INTO audits (user_id, action, detail) VALUES (?, '更新模型配置', ?)`).run(a.id, JSON.stringify({ id, patch: safePatch }));
    revalidatePath('/admin/models');
    revalidatePath('/admin/pricing');
    revalidatePath('/app/billing');
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '保存失败' };
  }
}

/**
 * 新价格字段是唯一计费依据；input_rate / output_rate / per1000 是按 1 元 = 100 点派生出来的旧字段，
 * 写回后旧页面（章节估算、还能写多少字）不会失准。
 */
function syncDerivedRates(db: ReturnType<typeof getDb>, id: number) {
  const row = db
    .prepare(`SELECT kind, price_in, price_out, price_unit FROM models WHERE id = ?`)
    .get(id) as { kind: string; price_in: number; price_out: number; price_unit: string } | undefined;
  if (!row) return;
  if (row.kind === 'text') {
    db.prepare(
      `UPDATE models SET input_rate = ?, output_rate = ?, per1000 = ?, updated_at = datetime('now','localtime') WHERE id = ?`
    ).run(
      Math.round(row.price_in * 0.1 * 1000) / 1000,
      Math.round(row.price_out * 0.1 * 1000) / 1000,
      Math.round(row.price_out * 0.09 * 100) / 100,
      id
    );
  } else {
    db.prepare(
      `UPDATE models SET input_rate = 0, output_rate = 0, per1000 = 0, updated_at = datetime('now','localtime') WHERE id = ?`
    ).run(id);
  }
}

export async function adminSavePurchaseUrls(input: Partial<PurchaseUrlsConfig>) {
  try {
    const a = await admin();
    const saved = savePurchaseUrlsConfig(input);
    getDb()
      .prepare(`INSERT INTO audits (user_id, action, detail) VALUES (?, '配置外链购买地址', ?)`)
      .run(a.id, JSON.stringify({ globalUrl: saved.globalUrl, skuCount: Object.keys(saved.skuUrls).length }));
    revalidatePath('/admin/pricing');
    revalidatePath('/admin/coupons');
    revalidatePath('/app/billing');
    return { ok: true as const, config: saved };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : '保存失败' };
  }
}

/**
 * 双向批量快速调价：
 * - 支持涨价与降价（-80% ~ +300%），或一键还原至上游成本基线（reset_cost）；
 * - 支持全量、按类型（text/image）、按供应商、或勾选指定模型子集调整；
 * - 同步缩放主价、长上下文阶梯价、缓存读写价及图像清晰度档位价。
 */
export async function adminAdjustModelPrices(input: {
  percent: number;
  scope?: 'all' | 'text' | 'image' | 'selected';
  modelIds?: number[];
  provider?: string;
  mode?: 'percent' | 'reset_cost';
}) {
  try {
    const a = await admin();
    const mode = input?.mode === 'reset_cost' ? 'reset_cost' : 'percent';
    const percent = Number(input?.percent ?? 0);
    if (mode === 'percent') {
      if (!Number.isFinite(percent)) return { ok: false as const, error: '调价幅度无效' };
      if (percent < -80 || percent > 300) return { ok: false as const, error: '调价幅度需在 -80% ~ +300% 之间' };
    }
    const scope =
      input?.scope === 'text' || input?.scope === 'image' || input?.scope === 'selected' ? input.scope : 'all';
    const selectedSet = new Set((input?.modelIds ?? []).map((n) => Number(n)).filter((n) => Number.isFinite(n) && n > 0));
    if (scope === 'selected' && selectedSet.size === 0) {
      return { ok: false as const, error: '请先在下方列表勾选要调价的模型' };
    }
    const providerFilter = String(input?.provider ?? '').trim();
    const factor = 1 + percent / 100;
    const round4 = (v: number) => Math.round(v * 10000) / 10000;
    const round3 = (v: number) => Math.round(v * 1000) / 1000;
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT id, provider, kind, price_in, price_out, cost_in, cost_out,
                price_in_long, price_out_long, price_cache_write, price_cache_read, image_tiers
         FROM models WHERE kind IN ('text', 'image')`
      )
      .all() as {
      id: number;
      provider: string;
      kind: string;
      price_in: number;
      price_out: number;
      cost_in: number;
      cost_out: number;
      price_in_long: number;
      price_out_long: number;
      price_cache_write: number;
      price_cache_read: number;
      image_tiers: string;
    }[];

    let updated = 0;
    let belowCostCount = 0;
    const tx = db.transaction(() => {
      for (const row of rows) {
        if (scope === 'selected' && !selectedSet.has(row.id)) continue;
        if ((scope === 'text' || scope === 'image') && row.kind !== scope) continue;
        if (providerFilter && row.provider !== providerFilter) continue;

        if (row.kind === 'text') {
          if (mode === 'reset_cost') {
            if (!(row.cost_in > 0) || !(row.cost_out > 0)) continue;
            db.prepare(
              `UPDATE models SET price_in = ?, price_out = ?, updated_at = datetime('now','localtime') WHERE id = ?`
            ).run(round4(row.cost_in), round4(row.cost_out), row.id);
            syncDerivedRates(db, row.id);
            updated += 1;
            continue;
          }
          if (!(row.price_in > 0) || !(row.price_out > 0)) continue;
          const nextIn = round4(row.price_in * factor);
          const nextOut = round4(row.price_out * factor);
          if (nextIn <= 0 || nextOut <= 0) continue;
          const nextInLong = row.price_in_long > 0 ? round4(row.price_in_long * factor) : 0;
          const nextOutLong = row.price_out_long > 0 ? round4(row.price_out_long * factor) : 0;
          const nextCW = row.price_cache_write > 0 ? round4(row.price_cache_write * factor) : 0;
          const nextCR = row.price_cache_read > 0 ? round4(row.price_cache_read * factor) : 0;
          if ((row.cost_in > 0 && nextIn < row.cost_in) || (row.cost_out > 0 && nextOut < row.cost_out) || factor < 1) {
            belowCostCount += 1;
          }
          db.prepare(
            `UPDATE models
             SET price_in = ?, price_out = ?, price_in_long = ?, price_out_long = ?,
                 price_cache_write = ?, price_cache_read = ?, updated_at = datetime('now','localtime')
             WHERE id = ?`
          ).run(nextIn, nextOut, nextInLong, nextOutLong, nextCW, nextCR, row.id);
          syncDerivedRates(db, row.id);
          updated += 1;
        } else {
          if (mode === 'reset_cost') {
            if (!(row.cost_in > 0)) continue;
            const config = parseImageTierConfig(row.image_tiers);
            const nextTiers = config.tiers.map((t, i) => (i === 0 ? { ...t, price: round3(row.cost_in) } : t));
            const next = { ...config, tiers: nextTiers };
            db.prepare(
              `UPDATE models SET image_tiers = ?, price_in = ?, price_unit = 'per_image', image_tokens = 0,
                      updated_at = datetime('now','localtime') WHERE id = ?`
            ).run(serializeImageTierConfig(next), round3(row.cost_in), row.id);
            updated += 1;
            continue;
          }
          const config = parseImageTierConfig(row.image_tiers);
          const priced = config.tiers.filter((t) => t.price > 0);
          if (!priced.length) {
            if (!(row.price_in > 0)) continue;
            const nextIn = round3(row.price_in * factor);
            if (nextIn <= 0) continue;
            if ((row.cost_in > 0 && nextIn < row.cost_in) || factor < 1) belowCostCount += 1;
            db.prepare(`UPDATE models SET price_in = ?, updated_at = datetime('now','localtime') WHERE id = ?`).run(
              nextIn,
              row.id
            );
            updated += 1;
            continue;
          }
          const tiers = priced.map((t) => ({ ...t, price: round3(t.price * factor) }));
          if (tiers.some((t) => !(t.price > 0))) continue;
          const next = { ...config, tiers };
          const lowest = lowestTierPrice(next);
          if ((row.cost_in > 0 && lowest < row.cost_in) || factor < 1) belowCostCount += 1;
          db.prepare(
            `UPDATE models SET image_tiers = ?, price_in = ?, price_unit = 'per_image', image_tokens = 0,
                    updated_at = datetime('now','localtime') WHERE id = ?`
          ).run(serializeImageTierConfig(next), lowest, row.id);
          updated += 1;
        }
      }
    });
    tx();

    if (!updated) return { ok: false as const, error: '没有符合条件的已定价（或已填成本）模型' };
    db.prepare(`INSERT INTO audits (user_id, action, detail) VALUES (?, '批量调整模型价格', ?)`).run(
      a.id,
      JSON.stringify({ mode, percent, scope, provider: providerFilter, selectedCount: selectedSet.size, updated, belowCostCount })
    );
    revalidatePath('/admin/pricing');
    revalidatePath('/admin/models');
    revalidatePath('/app/billing');
    return { ok: true as const, updated, belowCostCount };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : '调价失败' };
  }
}

export async function adminCreateModel(data: {
  provider: string;
  model_id: string;
  label: string;
  kind?: string;
  api_base?: string;
  api_key?: string;
  price_in?: number;
  price_out?: number;
  price_unit?: string;
  group_name?: string;
  vendor?: string;
  image_tokens?: number;
  image_tiers?: string;
  pricing_note?: string;
  capabilities?: string;
  supports_temperature?: number;
  token_field?: string;
  enabled?: number;
}) {
  try {
    const a = await admin();
    if (!data.label || !data.model_id) return { ok: false, error: '请填写模型名称与模型 ID' };
    const db = getDb();
    const provider = String(data.provider || '').trim();
    const providerRegistered =
      MODEL_PROVIDERS.includes(provider) ||
      !!db.prepare(`SELECT 1 AS ok FROM model_providers WHERE provider = ? LIMIT 1`).get(provider);
    if (!providerRegistered) {
      return {
        ok: false,
        error: `厂商「${provider || '空'}」尚未登记：请先在「供应商」中添加该供应商并保存 API Base 与 Key，再手动接入模型。`,
      };
    }
    const apiBase = String(data.api_base || '').trim();
    const dup = db
      .prepare(`SELECT id FROM models WHERE provider = ? AND COALESCE(api_base, '') = ? AND model_id = ?`)
      .get(provider, apiBase, data.model_id.trim());
    if (dup) return { ok: false, error: '该厂商下已存在相同模型 ID，请直接编辑已有记录' };

    const apiKey = String(data.api_key || '').trim();
    const encryptedKey = apiKey ? encryptSecret(apiKey) : null;
    const kind = data.kind === 'image' ? 'image' : data.kind === 'unsupported' ? 'unsupported' : 'text';
    let imageTiers = '[]';
    if (kind === 'image') {
      const tierIssue = validateImageTierConfig(String(data.image_tiers || '[]'));
      if (tierIssue) return { ok: false, error: `图像模型需先配置清晰度档位：${tierIssue}` };
      imageTiers = serializeImageTierConfig(parseImageTierConfig(String(data.image_tiers)));
    }
    const tierStartPrice = kind === 'image' ? lowestTierPrice(parseImageTierConfig(imageTiers)) : 0;
    const priceIn = (kind === 'image' ? tierStartPrice : Number(data.price_in ?? 0)) || 0;
    const priceOut = Number(data.price_out ?? 0) || 0;
    const priceUnit = kind === 'image' ? 'per_image' : data.price_unit === 'per_image' ? 'per_image' : 'per_1m_tokens';
    const inputRate = kind === 'text' && priceUnit === 'per_1m_tokens' ? Math.round(priceIn * 0.1 * 1000) / 1000 : 0;
    const outputRate = kind === 'text' && priceUnit === 'per_1m_tokens' ? Math.round(priceOut * 0.1 * 1000) / 1000 : 0;
    const per1000 = kind === 'text' && priceUnit === 'per_1m_tokens' ? Math.round(priceOut * 0.09 * 100) / 100 : 0;
    const groupName = String(data.group_name || '').trim();
    const candidate = { kind, price_in: priceIn, price_out: priceOut, price_unit: priceUnit, image_tokens: Number(data.image_tokens ?? 0) || 0, image_tiers: imageTiers, group_name: groupName };
    const wantEnable = Number(data.enabled ?? 1) === 1;
    const issue = modelEnableIssue({ ...candidate, status: 'pending' } as any);
    const status = wantEnable && !issue ? 'active' : 'pending';
    const enabled = status === 'active' ? 1 : 0;
    const newId = Number(
      db
        .prepare(
          `INSERT INTO models (
             tier, provider, model_id, label, input_rate, output_rate, per1000, enabled, is_default, whitelist_only,
             notes, kind, api_base, api_key, price_in, price_out, price_unit, group_name, vendor, image_tokens,
             image_tiers, pricing_note, source, status, capabilities, supports_temperature, token_field, discovered_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, '运营手动接入', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'manual', ?, ?, ?, ?, NULL)`
        )
        .run(
          UNIFIED_TIER,
          provider,
          data.model_id.trim(),
          data.label.trim(),
          inputRate,
          outputRate,
          per1000,
          enabled,
          kind,
          apiBase || null,
          encryptedKey,
          priceIn,
          priceOut,
          priceUnit,
          groupName,
          String(data.vendor || '').trim(),
          Number(data.image_tokens ?? 0) || 0,
          imageTiers,
          String(data.pricing_note || '').trim(),
          status,
          String(data.capabilities || '[]'),
          Number(data.supports_temperature ?? 1) === 0 ? 0 : 1,
          data.token_field === 'max_completion_tokens' ? 'max_completion_tokens' : 'max_tokens'
        ).lastInsertRowid
    );
    db.prepare(`INSERT INTO audits (user_id, action, detail) VALUES (?, '新增模型', ?)`).run(
      a.id,
      `${provider} · ${data.label} · ${data.model_id} · ${kind} · ¥${priceIn}/${priceOut} ${priceUnit} · ${status}`
    );
    upsertProviderProfile(db, {
      provider: provider,
      apiBase,
      apiKey: encryptedKey,
      groupName,
      vendor: String(data.vendor || '').trim(),
    });
    revalidatePath('/admin/models');
    revalidatePath('/admin/pricing');
    revalidatePath('/app/billing');
    return { ok: true, id: newId, status, warning: wantEnable && issue ? issue : null };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '添加失败' };
  }
}

export async function adminUpdateTaskPrice(id: number, points: number, enabled: number) {
  try {
    const a = await admin();
    const db = getDb();
    const before = db.prepare(`SELECT name, points, enabled FROM task_prices WHERE id = ?`).get(id) as
      | { name: string; points: number; enabled: number }
      | undefined;
    db.prepare(`UPDATE task_prices SET points = ?, enabled = ? WHERE id = ?`).run(points, enabled, id);
    db.prepare(`INSERT INTO audits (user_id, action, detail) VALUES (?, '更新任务价目', ?)`).run(
      a.id,
      `${before?.name ?? id}：${before?.points ?? '?'} → ${points} 积分，${enabled ? '启用' : '停用'}`
    );
    revalidatePath('/admin/pricing');
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '保存失败' };
  }
}

export async function adminSaveTemplate(key: string, name: string, content: string) {
  try {
    const a = await admin();
    if (!content.trim()) return { ok: false, error: '模板内容不能为空' };
    const db = getDb();
    const max = db.prepare(`SELECT MAX(version) as m FROM prompt_templates WHERE key = ?`).get(key) as { m: number | null };
    db.prepare(`UPDATE prompt_templates SET active = 0 WHERE key = ?`).run(key);
    db.prepare(`INSERT INTO prompt_templates (key, name, version, content, active) VALUES (?, ?, ?, ?, 1)`).run(
      key,
      name,
      (max.m ?? 0) + 1,
      content
    );
    db.prepare(`INSERT INTO audits (user_id, action, detail) VALUES (?, '更新提示词模板', ?)`).run(a.id, `${key} v${(max.m ?? 0) + 1}`);
    revalidatePath('/admin/templates');
    return { ok: true, version: (max.m ?? 0) + 1 };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '保存失败' };
  }
}

export async function adminActivateTemplate(id: number, key: string) {
  try {
    const a = await admin();
    const db = getDb();
    const target = db.prepare(`SELECT version FROM prompt_templates WHERE id = ?`).get(id) as { version: number } | undefined;
    db.prepare(`UPDATE prompt_templates SET active = 0 WHERE key = ?`).run(key);
    db.prepare(`UPDATE prompt_templates SET active = 1 WHERE id = ?`).run(id);
    db.prepare(`INSERT INTO audits (user_id, action, detail) VALUES (?, '启用提示词模板', ?)`).run(
      a.id,
      `${key} v${target?.version ?? '?'}`
    );
    revalidatePath('/admin/templates');
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '操作失败' };
  }
}

export async function adminSaveLotteryBudget(dailyBudget: number) {
  try {
    const a = await admin();
    const clean = Math.max(100, Math.min(1_000_000, Math.round(Number(dailyBudget) || 0)));
    const db = getDb();
    db.prepare(`INSERT OR REPLACE INTO meta (k, v) VALUES ('lottery_daily_budget', ?)`).run(String(clean));
    db.prepare(`INSERT INTO audits (user_id, action, detail) VALUES (?, '配置抽奖日预算', ?)`).run(a.id, `${clean} 点/日`);
    revalidatePath('/admin/coupons');
    revalidatePath('/admin');
    revalidatePath('/app/billing');
    return { ok: true as const, budget: clean };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : '保存失败' };
  }
}

export async function adminAdjustUser(
  userId: number,
  data: {
    pointsDelta?: number;
    quotaDelta?: number;
    subQuotaDelta?: number;
    promoDelta?: number;
    plan?: string;
    vipTier?: string;
    vipDays?: number;
    subTier?: string;
    subDays?: number;
    quotaResetCards?: number;
    pointsResetCards?: number;
    lotteryTicketsDelta?: number;
    role?: string;
    note?: string;
  }
) {
  try {
    const a = await admin();
    const db = getDb();
    const target = db.prepare(`SELECT * FROM users WHERE id = ?`).get(userId) as any;
    if (!target) return { ok: false, error: '用户不存在' };

    const { applySubscriptionTierInTx, applyVipTierInTx, grantUserCard } = await import('../subscription');
    const { SUBSCRIPTION_PLANS, VIP_PLANS } = await import('../pricing');
    const { addDays } = await import('../utils');

    const tx = db.transaction(() => {
      const note = (data.note || '管理员手动调账').trim();
      const promoExpiry = addDays(new Date(), 7).slice(0, 10);

      if (data.pointsDelta) {
        const updated = db
          .prepare(`UPDATE users SET points = points + ? WHERE id = ? AND points + ? >= 0 RETURNING points`)
          .get(data.pointsDelta, userId, data.pointsDelta) as { points: number } | undefined;
        if (!updated) throw new Error('调账后永久积分不能为负数');
        db.prepare(`INSERT INTO transactions (user_id, kind, amount, balance, note) VALUES (?, 'grant', ?, ?, ?)`).run(
          userId,
          data.pointsDelta,
          updated.points,
          `${note}（永久算力池）`
        );
      }

      if (data.quotaDelta) {
        const updated = db
          .prepare(
            `UPDATE users SET quota_points = quota_points + ? WHERE id = ? AND quota_points + ? >= 0 RETURNING points`
          )
          .get(data.quotaDelta, userId, data.quotaDelta) as { points: number } | undefined;
        if (!updated) throw new Error('调账后 VIP 周期池不能为负数');
        db.prepare(`INSERT INTO transactions (user_id, kind, amount, balance, note) VALUES (?, 'grant', ?, ?, ?)`).run(
          userId,
          data.quotaDelta,
          updated.points,
          `${note}（VIP 周期池）`
        );
      }

      if (data.subQuotaDelta) {
        const updated = db
          .prepare(
            `UPDATE users SET sub_quota_points = sub_quota_points + ? WHERE id = ? AND sub_quota_points + ? >= 0 RETURNING points`
          )
          .get(data.subQuotaDelta, userId, data.subQuotaDelta) as { points: number } | undefined;
        if (!updated) throw new Error('调账后订阅窗口池不能为负数');
        db.prepare(`INSERT INTO transactions (user_id, kind, amount, balance, note) VALUES (?, 'grant', ?, ?, ?)`).run(
          userId,
          data.subQuotaDelta,
          updated.points,
          `${note}（订阅窗口池）`
        );
      }

      if (data.promoDelta) {
        const updated = db
          .prepare(
            `UPDATE users
             SET promo_points = promo_points + ?,
                 promo_expires_at = CASE WHEN ? > 0 AND (promo_expires_at IS NULL OR promo_expires_at < ?) THEN ? ELSE promo_expires_at END
             WHERE id = ? AND promo_points + ? >= 0 RETURNING points`
          )
          .get(data.promoDelta, data.promoDelta, promoExpiry, promoExpiry, userId, data.promoDelta) as
          | { points: number }
          | undefined;
        if (!updated) throw new Error('调账后限时体验池不能为负数');
        db.prepare(`INSERT INTO transactions (user_id, kind, amount, balance, note) VALUES (?, 'grant', ?, ?, ?)`).run(
          userId,
          data.promoDelta,
          updated.points,
          `${note}（限时体验池）`
        );
      }

      if (data.vipTier && data.vipTier !== 'unchanged') {
        if (data.vipTier === 'free') {
          db.prepare(
            `UPDATE users SET vip_tier = 'free', plan = CASE WHEN sub_tier IN ('sub_pro','sub_max','sub_ultra') THEN 'svip' WHEN sub_tier = 'sub_lite' THEN 'vip' ELSE 'free' END, plan_expires_at = NULL, quota_points = 0 WHERE id = ?`
          ).run(userId);
        } else if (data.vipTier in VIP_PLANS) {
          const days = Math.max(1, Math.round(Number(data.vipDays) || 30));
          applyVipTierInTx(userId, data.vipTier as keyof typeof VIP_PLANS, days, note);
        }
      } else if (data.plan && ['free', 'vip', 'svip'].includes(data.plan)) {
        db.prepare(`UPDATE users SET plan = ? WHERE id = ?`).run(data.plan, userId);
      }

      if (data.subTier && data.subTier !== 'unchanged') {
        if (data.subTier === 'none') {
          db.prepare(
            `UPDATE users SET sub_tier = 'none', sub_expires_at = NULL, sub_quota_points = 0, sub_quota_cap = 0, sub_refresh_date = NULL, sub_window_reset_at = NULL WHERE id = ?`
          ).run(userId);
        } else if (data.subTier in SUBSCRIPTION_PLANS) {
          const days = Math.max(1, Math.round(Number(data.subDays) || 30));
          applySubscriptionTierInTx(userId, data.subTier as keyof typeof SUBSCRIPTION_PLANS, days, note);
        }
      }

      if (data.quotaResetCards && data.quotaResetCards > 0) {
        grantUserCard(userId, 'quota_reset', Math.round(data.quotaResetCards), `后台发放 · ${note}`);
      }
      if (data.pointsResetCards && data.pointsResetCards > 0) {
        grantUserCard(userId, 'points_reset', Math.round(data.pointsResetCards), `后台发放 · ${note}`);
      }
      if (data.lotteryTicketsDelta) {
        const updated = db
          .prepare(
            `UPDATE users SET lottery_tickets = lottery_tickets + ? WHERE id = ? AND lottery_tickets + ? >= 0 RETURNING lottery_tickets`
          )
          .get(Math.round(data.lotteryTicketsDelta), userId, Math.round(data.lotteryTicketsDelta));
        if (!updated) throw new Error('调整后抽奖券不能为负数');
      }

      if (data.role && ['user', 'admin'].includes(data.role) && data.role !== target.role) {
        if (target.role === 'admin' && data.role === 'user') {
          const adminCount = (db.prepare(`SELECT COUNT(*) AS n FROM users WHERE role = 'admin'`).get() as { n: number }).n;
          if (adminCount <= 1) throw new Error('系统至少保留 1 位管理员，不能撤销最后一位管理员权限');
        }
        db.prepare(`UPDATE users SET role = ? WHERE id = ?`).run(data.role, userId);
      }
    });
    tx.immediate();
    db.prepare(`INSERT INTO audits (user_id, action, detail) VALUES (?, '调整用户账务', ?)`).run(
      a.id,
      `${target.email} ${JSON.stringify(data)}`
    );
    revalidatePath('/admin/users');
    revalidatePath('/admin');
    revalidatePath('/app');
    revalidatePath('/app/billing');
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '操作失败' };
  }
}

/**
 * 从已配置的供应商上游拉取模型清单并计算差异。只发 GET /models，不消耗生成额度。
 * 单个供应商失败会带上原因返回，不影响其他供应商。
 */
export async function adminSyncModels() {
  try {
    const a = await admin();
    const db = getDb();
    const results = await syncAllSources(db);
    const okCount = results.filter((r) => r.ok).length;
    db.prepare(`INSERT INTO audits (user_id, action, detail) VALUES (?, '同步上游模型', ?)`).run(
      a.id,
      `${okCount}/${results.length} 个供应商成功；${results
        .filter((r) => !r.ok)
        .map((r) => `${r.label}：${r.message.slice(0, 80)}`)
        .join('；')}`
    );
    return { ok: true, results };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '同步失败', results: [] };
  }
}

/** 管理员确认差异后写入：新增进待配置，下线只标状态，不删历史记录 */
export async function adminApplyModelSync(payload: ApplySyncPayload) {
  try {
    const a = await admin();
    const db = getDb();
    const provider = String(payload?.provider || '').trim();
    const apiBase = String(payload?.apiBase || '').trim();
    // 供应商标识由管理员自定义（例如 DeepSeek / openox），不能再用固定厂商枚举校验；
    // 只要该供应商（含 Base）已在供应商档案或模型配置中登记，就允许确认写入。
    if (!provider) {
      return { ok: false, error: '同步参数无效：缺少供应商标识，请重新点击「从上游同步模型」。' };
    }
    if (!isSyncSourceRegistered(db, provider, apiBase)) {
      return {
        ok: false,
        error: `供应商「${provider}」未在供应商列表中登记（Base：${apiBase || '默认'}）：请先在「供应商」中添加它并填写 API Base 与 Key，再重新同步。`,
      };
    }
    const add = Array.isArray(payload.add) ? payload.add.slice(0, 200) : [];
    const retireIds = Array.isArray(payload.retireIds) ? payload.retireIds.map(Number).filter(Number.isFinite) : [];
    const restoreIds = Array.isArray(payload.restoreIds) ? payload.restoreIds.map(Number).filter(Number.isFinite) : [];
    if (!add.length && !retireIds.length && !restoreIds.length) return { ok: false, error: '没有需要写入的变更' };
    const result = applySyncChanges(db, {
      provider,
      apiBase,
      add: add.map((m) => ({
        modelId: String(m.modelId || '').trim(),
        label: String(m.label || '').trim() || undefined,
        kind: m.kind,
        capabilities: Array.isArray(m.capabilities) ? m.capabilities.slice(0, 30) : undefined,
      })),
      retireIds,
      restoreIds,
    });
    db.prepare(`INSERT INTO audits (user_id, action, detail) VALUES (?, '确认模型同步', ?)`).run(
      a.id,
      `${provider}${apiBase ? ` · ${apiBase}` : ''}：新增 ${result.added}，下线 ${result.retired}，恢复 ${result.restored}${result.skipped ? `，跳过重复 ${result.skipped}` : ''}`
    );
    revalidatePath('/admin/models');
    revalidatePath('/admin/pricing');
    revalidatePath('/app/billing');
    return { ok: true, ...result };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '写入失败' };
  }
}

/**
 * 显式清空模型配置：先备份数据库，再把供应商 Key 抽到 model_providers，
 * 回填用量流水的模型名/单价快照，最后清空 models。可重复执行，供应商与历史流水保留。
 */
export async function adminClearModels(): Promise<
  | { ok: true; deleted: number; providers: number; usageSnapshots: number; backupPath: string }
  | { ok: false; error: string }
> {
  try {
    const a = await admin();
    const db = getDb();
    const result = clearModelConfigs(db);
    db.prepare(`INSERT INTO audits (user_id, action, detail) VALUES (?, '清空模型配置', ?)`).run(
      a.id,
      `删除 ${result.deleted} 个模型；保留供应商 ${result.providers} 个；回填用量快照 ${result.usageSnapshots} 条；备份 ${result.backupPath}`
    );
    revalidatePath('/admin/models');
    revalidatePath('/admin/pricing');
    revalidatePath('/app');
    revalidatePath('/app/billing');
    return { ok: true, ...result };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '清空失败' };
  }
}

export interface SaveProviderPayload {
  id?: number;
  provider: string;
  displayName?: string;
  apiBase: string;
  apiKey?: string;
  protocol: ProviderProtocol;
  notes?: string;
}

export type SaveProviderActionResult =
  | {
      ok: true;
      id: number;
      created: boolean;
      modelsUpdated: number;
      test?: { ok: boolean; message: string };
    }
  | { ok: false; error: string };

/** 新增/编辑供应商；可选连通性测试（只发 GET /models，测试失败不阻止保存） */
export async function adminSaveProvider(
  payload: SaveProviderPayload,
  testConnection = false
): Promise<SaveProviderActionResult> {
  try {
    const a = await admin();
    const db = getDb();
    const input: SaveProviderInput = {
      id: payload.id,
      provider: payload.provider,
      displayName: payload.displayName,
      apiBase: payload.apiBase,
      apiKey: payload.apiKey,
      protocol: payload.protocol,
      notes: payload.notes,
    };
    const res = saveProviderProfile(db, input);
    if (!res.ok) return res;

    let test: { ok: boolean; message: string } | undefined;
    if (testConnection) {
      try {
        const stored = db
          .prepare(`SELECT api_key FROM model_providers WHERE id = ?`)
          .get(res.id) as { api_key: string | null } | undefined;
        const key = String(payload.apiKey || '').trim() || (stored?.api_key ? decryptSecret(stored.api_key) : '');
        if (!key) {
          test = { ok: false, message: '尚未配置 API Key，已保存但无法测试连通性' };
        } else {
          const list = await listProviderModels(
            payload.provider.trim(),
            key,
            String(payload.apiBase || '').trim().replace(/\/+$/, ''),
            payload.protocol
          );
          test = { ok: true, message: `连通性正常，上游返回 ${list.length} 个模型` };
        }
      } catch (e) {
        test = { ok: false, message: e instanceof Error ? e.message : '连通性测试失败' };
      }
    }

    db.prepare(`INSERT INTO audits (user_id, action, detail) VALUES (?, ?, ?)`).run(
      a.id,
      res.created ? '新增供应商' : '更新供应商',
      `${payload.provider.trim()} · ${payload.apiBase.trim()} · ${payload.protocol}${
        payload.apiKey?.trim() ? ' · Key 已更新' : ' · Key 未变'
      }${test ? ` · 测试${test.ok ? '通过' : '失败'}` : ''}`
    );
    revalidatePath('/admin/models');
    revalidatePath('/app');
    revalidatePath('/app/billing');
    return { ok: true, id: res.id, created: res.created, modelsUpdated: res.modelsUpdated, test };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '保存供应商失败' };
  }
}

/** 删除供应商：连带清理该供应商下的模型配置，历史用量与流水保留快照 */
export async function adminDeleteProvider(id: number) {
  try {
    const a = await admin();
    const db = getDb();
    const res = deleteProviderProfile(db, id);
    if (!res.ok) return res;
    db.prepare(`INSERT INTO audits (user_id, action, detail) VALUES (?, '删除供应商', ?)`).run(
      a.id,
      `${res.provider} · ${res.apiBase} · 清理模型 ${res.modelsDeleted} 个 · 关联历史用量 ${res.usageReferenced} 条（保留快照）`
    );
    revalidatePath('/admin/models');
    revalidatePath('/app');
    revalidatePath('/app/billing');
    return res;
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : '删除供应商失败' };
  }
}

export interface ProbeActionResult {
  ok: boolean;
  error?: string;
  results?: ModelProbeResult[];
  summary?: { total: number; ok: number; failed: number; skipped: number };
}

function probeSummary(results: ModelProbeResult[]) {
  return {
    total: results.length,
    ok: results.filter((r) => r.ok).length,
    failed: results.filter((r) => !r.ok && r.status !== 'skipped').length,
    skipped: results.filter((r) => r.status === 'skipped').length,
  };
}

/** 单条探测：发一次极短补全，结果落库，失败不抛异常 */
export async function adminProbeModel(id: number): Promise<ProbeActionResult> {
  try {
    const a = await admin();
    const result = await probeModel(id);
    getDb()
      .prepare(`INSERT INTO audits (user_id, action, detail) VALUES (?, '探测模型可用性', ?)`)
      .run(
        a.id,
        JSON.stringify({
          modelId: result.modelId,
          label: result.label,
          status: result.status,
          code: result.code,
          message: result.message.slice(0, 160),
          latencyMs: result.latencyMs,
        })
      );
    revalidatePath('/admin/models');
    return { ok: true, results: [result], summary: probeSummary([result]) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '探测失败' };
  }
}

/** 批量探测已启用文本模型：并发上限 3，避免一次打出几十个请求 */
export async function adminProbeEnabledModels(): Promise<ProbeActionResult> {
  try {
    const a = await admin();
    const ids = listProbeCandidates().map((m) => m.id);
    if (!ids.length) return { ok: false, error: '没有已启用的文本模型可探测' };
    const results = await probeModels(ids);
    const summary = probeSummary(results);
    getDb()
      .prepare(`INSERT INTO audits (user_id, action, detail) VALUES (?, '批量探测模型可用性', ?)`)
      .run(
        a.id,
        JSON.stringify({
          ...summary,
          failedModels: results.filter((r) => !r.ok).map((r) => ({ id: r.modelId, code: r.code })),
        })
      );
    revalidatePath('/admin/models');
    return { ok: true, results, summary };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '批量探测失败' };
  }
}

/**
 * 发布价格版本（方案 6.38.8 / 6.35.9）。
 * 只冻结当前价目表，不改任何价格——调价与发布分开，避免「点了发布顺便改了价」。
 */
export async function adminPublishPriceVersion(label?: string, note?: string) {
  try {
    const a = await admin();
    const { publishPriceVersion } = await import('../pricing-center');
    const r = publishPriceVersion({ label, note, publishedBy: a.id });
    if (!r.ok) return r;
    getDb()
      .prepare(`INSERT INTO audits (user_id, action, detail) VALUES (?, '发布价格版本', ?)`)
      .run(a.id, JSON.stringify({ id: r.id, taskCount: r.taskCount, modelCount: r.modelCount, note: note || '' }));
    revalidatePath('/admin/models');
    revalidatePath('/app/billing');
    return r;
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : '发布失败' };
  }
}
