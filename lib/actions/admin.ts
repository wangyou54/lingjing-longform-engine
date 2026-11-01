'use server';

import { revalidatePath } from 'next/cache';
import { getDb } from '../db';
import { getCurrentUser } from '../auth';
import { listProviderModels } from '../ai/gateway';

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
    const allowed = ['label', 'provider', 'model_id', 'input_rate', 'output_rate', 'per1000', 'enabled', 'is_default', 'whitelist_only', 'api_base', 'api_key'];
    for (const [k, v] of Object.entries(patch)) {
      if (allowed.includes(k)) {
        if (k === 'is_default' && v === 1) {
          db.prepare(`UPDATE models SET is_default = 0`).run();
        }
        db.prepare(`UPDATE models SET ${k} = ? WHERE id = ?`).run(v, id);
      }
    }
    // 审计日志不落明文 Key，只记录是否更新
    const safePatch = { ...patch };
    if ('api_key' in safePatch) safePatch.api_key = safePatch.api_key ? '已更新' : '已清空';
    db.prepare(`INSERT INTO audits (user_id, action, detail) VALUES (?, '更新模型配置', ?)`).run(a.id, JSON.stringify({ id, patch: safePatch }));
    revalidatePath('/admin/models');
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '保存失败' };
  }
}

export async function adminCreateModel(data: {
  provider: string;
  model_id: string;
  label: string;
  input_rate: number;
  output_rate: number;
  per1000: number;
  kind?: string;
}) {
  try {
    const a = await admin();
    if (!data.label || !data.model_id) return { ok: false, error: '请填写模型名称与模型 ID' };
    const db = getDb();
    db.prepare(
      `INSERT INTO models (tier, provider, model_id, label, input_rate, output_rate, per1000, enabled, is_default, whitelist_only, notes, kind)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, 0, 0, '运营手动接入', ?)`
    ).run(UNIFIED_TIER, data.provider, data.model_id, data.label, data.input_rate, data.output_rate, data.per1000, data.kind === 'image' ? 'image' : 'chat');
    db.prepare(`INSERT INTO audits (user_id, action, detail) VALUES (?, '新增模型', ?)`).run(
      a.id,
      `${data.provider} · ${data.label} · ${data.model_id}`
    );
    revalidatePath('/admin/models');
    return { ok: true };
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

export async function adminAdjustUser(
  userId: number,
  data: { pointsDelta?: number; plan?: string; role?: string; note?: string }
) {
  try {
    const a = await admin();
    const db = getDb();
    const target = db.prepare(`SELECT * FROM users WHERE id = ?`).get(userId) as any;
    if (!target) return { ok: false, error: '用户不存在' };
    if (data.pointsDelta) {
      const newPoints = target.points + data.pointsDelta;
      db.prepare(`UPDATE users SET points = ? WHERE id = ?`).run(newPoints, userId);
      db.prepare(`INSERT INTO transactions (user_id, kind, amount, balance, note) VALUES (?, 'grant', ?, ?, ?)`).run(
        userId,
        data.pointsDelta,
        newPoints,
        data.note || '管理员手动调账'
      );
    }
    if (data.plan && ['free', 'vip', 'svip'].includes(data.plan)) {
      db.prepare(`UPDATE users SET plan = ? WHERE id = ?`).run(data.plan, userId);
    }
    if (data.role && ['user', 'admin'].includes(data.role)) {
      db.prepare(`UPDATE users SET role = ? WHERE id = ?`).run(data.role, userId);
    }
    db.prepare(`INSERT INTO audits (user_id, action, detail) VALUES (?, '调整用户账务', ?)`).run(
      a.id,
      `${target.email} ${JSON.stringify(data)}`
    );
    revalidatePath('/admin/users');
    revalidatePath('/admin');
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '操作失败' };
  }
}

/** 从厂商 API 拉取可用模型清单。请求由服务端发起，Key 不落日志、不回传浏览器之外的地方 */
export async function adminFetchProviderModels(provider: string, apiKey: string, apiBase: string) {
  try {
    await admin();
    if (!MODEL_PROVIDERS.includes(provider)) return { ok: false, error: '不支持的厂商' };
    const models = await listProviderModels(provider, apiKey, apiBase.trim() || null);
    return { ok: true, models };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '拉取失败' };
  }
}

/** 批量接入模型：按 provider + model_id 去重，单次最多 60 条，全部留审计 */
export async function adminImportModels(
  items: Array<{
    provider: string;
    model_id: string;
    label: string;
    input_rate?: number;
    output_rate?: number;
    per1000?: number;
    api_key?: string;
    api_base?: string;
  }>
) {
  try {
    const a = await admin();
    if (!Array.isArray(items) || !items.length) return { ok: false, error: '没有勾选要导入的模型' };
    const db = getDb();
    let imported = 0;
    let skipped = 0;
    const names: string[] = [];
    let providerLabel = '';
    for (const raw of items.slice(0, 60)) {
      const modelId = String(raw?.model_id || '').trim();
      const provider = String(raw?.provider || '').trim();
      if (!modelId || !MODEL_PROVIDERS.includes(provider)) {
        skipped += 1;
        continue;
      }
      const dup = db.prepare(`SELECT id FROM models WHERE provider = ? AND model_id = ?`).get(provider, modelId);
      if (dup) {
        skipped += 1;
        continue;
      }
      const num = (v: unknown, fallback: number) =>
        Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : fallback;
      db.prepare(
        `INSERT INTO models (tier, provider, model_id, label, input_rate, output_rate, per1000, enabled, is_default, whitelist_only, api_base, api_key, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, 1, 0, 0, ?, ?, 'API 拉取接入')`
      ).run(
        UNIFIED_TIER,
        provider,
        modelId,
        String(raw?.label || '').trim() || modelId,
        num(raw?.input_rate, 1),
        num(raw?.output_rate, 2),
        num(raw?.per1000, 5),
        String(raw?.api_base || '').trim() || null,
        String(raw?.api_key || '').trim() || null
      );
      names.push(modelId);
      providerLabel = provider;
      imported += 1;
    }
    if (imported) {
      db.prepare(`INSERT INTO audits (user_id, action, detail) VALUES (?, '批量接入模型', ?)`).run(
        a.id,
        `${providerLabel} · 导入 ${imported} 个${skipped ? `，跳过 ${skipped} 个已存在` : ''}：${names.slice(0, 8).join('、')}${names.length > 8 ? ' 等' : ''}`
      );
    }
    revalidatePath('/admin/models');
    return { ok: true, imported, skipped };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '导入失败' };
  }
}
