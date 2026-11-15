'use server';

import { revalidatePath } from 'next/cache';
import { getDb } from '../db';
import { getCurrentUser } from '../auth';
import { buildListUrl, ruleHostAllowed, validateRuleJson } from '../rankscan/engine';
import { crawlRankList } from '../rankscan/crawl';
import { getRankRule, listRankRules } from '../rankscan/store';
import { RANK_RULE_SEEDS } from '../rankscan/rules-seed';

async function admin() {
  const u = await getCurrentUser();
  if (!u || u.role !== 'admin') throw new Error('需要管理员权限');
  return u;
}

function fail(e: unknown, fallback: string) {
  return { ok: false as const, error: e instanceof Error ? e.message : fallback };
}

function audit(userId: number, action: string, detail: string) {
  getDb().prepare(`INSERT INTO audits (user_id, action, detail) VALUES (?, ?, ?)`).run(userId, action, detail.slice(0, 400));
}

function refresh() {
  revalidatePath('/admin/rank-rules');
  revalidatePath('/app/rankscan');
}

interface RuleFormInput {
  sourceKey: string;
  name: string;
  site: string;
  baseUrl: string;
  ua: string;
  charset: string;
  logo: string;
  itemJson: string;
  detailJson: string;
  listsJson: string;
}

/** 解析并校验表单里的 JSON 段；出错抛带字段名的异常 */
function parseForm(form: RuleFormInput) {
  const parseJson = (text: string, label: string): unknown => {
    if (!text.trim()) return null;
    try {
      return JSON.parse(text);
    } catch (e) {
      throw new Error(`${label} 不是合法 JSON：${(e as Error).message}`);
    }
  };
  const item = parseJson(form.itemJson, '条目规则');
  const detail = parseJson(form.detailJson, '详情规则');
  const lists = parseJson(form.listsJson, '榜单规则');
  const validated = validateRuleJson({ item, detail, lists });
  if (validated.issues.length) {
    const first = validated.issues[0];
    throw new Error(`${first.path}：${first.message}${validated.issues.length > 1 ? `（共 ${validated.issues.length} 处问题）` : ''}`);
  }
  return validated;
}

export async function saveRankRuleAction(form: RuleFormInput) {
  try {
    const a = await admin();
    const sourceKey = String(form.sourceKey || '').trim().slice(0, 40);
    const name = String(form.name || '').trim().slice(0, 40);
    const baseUrl = String(form.baseUrl || '').trim().slice(0, 300);
    if (!sourceKey || !/^[\w-]+$/.test(sourceKey)) return { ok: false as const, error: '平台标识必填（字母/数字/-）' };
    if (!name) return { ok: false as const, error: '平台名称必填' };
    if (!/^https?:\/\//.test(baseUrl)) return { ok: false as const, error: '平台主页必须以 http(s):// 开头' };

    const parsed = parseForm(form);
    if (!parsed.lists.length) return { ok: false as const, error: '至少要有一个榜单' };
    // 榜单地址必须落在规则推导的主机集合内（平台域/接口域及其父域的子域）
    for (const list of parsed.lists) {
      if (!ruleHostAllowed(list.url, { baseUrl, lists: parsed.lists, detail: parsed.detail })) {
        return { ok: false as const, error: `榜单「${list.name}」的地址不在 ${baseUrl} 所属站点的域内` };
      }
      // 模板冒烟：按默认参数拼一次，能拼出合法地址
      const defaults: Record<string, string> = {};
      for (const p of list.params || []) if (p.options[0]) defaults[p.key] = p.options[0].value;
      try {
        const url = buildListUrl(list, defaults, { page: '1', offset: '0', pageSize: String(list.pageSize || 20) });
        if (!/^https?:\/\//.test(url)) throw new Error('拼不出合法地址');
      } catch {
        return { ok: false as const, error: `榜单「${list.name}」的地址模板有问题` };
      }
    }

    const db = getDb();
    const ua = form.ua === 'mobile' ? 'mobile' : 'desktop';
    const charset = String(form.charset || 'utf-8').trim().slice(0, 30) || 'utf-8';
    const logo = String(form.logo || '').trim().slice(0, 300);
    const existing = db.prepare(`SELECT id FROM rank_rules WHERE source_key = ?`).get(sourceKey) as { id: number } | undefined;
    if (existing) {
      db.prepare(
        `UPDATE rank_rules SET name = ?, site = ?, base_url = ?, ua = ?, charset = ?, logo = ?, item_rule = ?, detail_rule = ?, lists = ?, version = version + 1, updated_at = datetime('now','localtime')
         WHERE source_key = ?`
      ).run(
        name,
        String(form.site || '').trim().slice(0, 40),
        baseUrl,
        ua,
        charset,
        logo,
        JSON.stringify(parsed.item || {}),
        JSON.stringify(parsed.detail || {}),
        JSON.stringify(parsed.lists),
        sourceKey
      );
      audit(a.id, '修改榜单规则', sourceKey);
    } else {
      db.prepare(
        `INSERT INTO rank_rules (source_key, name, site, base_url, ua, charset, logo, item_rule, detail_rule, lists, version)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
      ).run(
        sourceKey,
        name,
        String(form.site || '').trim().slice(0, 40),
        baseUrl,
        ua,
        charset,
        logo,
        JSON.stringify(parsed.item || {}),
        JSON.stringify(parsed.detail || {}),
        JSON.stringify(parsed.lists)
      );
      audit(a.id, '新增榜单规则', sourceKey);
    }
    refresh();
    return { ok: true as const };
  } catch (e) {
    return fail(e, '保存榜单规则失败');
  }
}

export async function toggleRankRuleAction(sourceKey: string) {
  try {
    const a = await admin();
    const db = getDb();
    const row = db.prepare(`SELECT id, name, enabled FROM rank_rules WHERE source_key = ?`).get(String(sourceKey || '').slice(0, 40)) as
      | { id: number; name: string; enabled: number }
      | undefined;
    if (!row) return { ok: false as const, error: '规则不存在' };
    db.prepare(`UPDATE rank_rules SET enabled = ?, updated_at = datetime('now','localtime') WHERE id = ?`).run(row.enabled ? 0 : 1, row.id);
    audit(a.id, row.enabled ? '停用榜单规则' : '启用榜单规则', row.name);
    refresh();
    return { ok: true as const };
  } catch (e) {
    return fail(e, '切换启停失败');
  }
}

export async function deleteRankRuleAction(sourceKey: string) {
  try {
    const a = await admin();
    const db = getDb();
    const row = db.prepare(`SELECT name FROM rank_rules WHERE source_key = ?`).get(String(sourceKey || '').slice(0, 40)) as { name: string } | undefined;
    if (!row) return { ok: false as const, error: '规则不存在' };
    db.prepare(`DELETE FROM rank_rules WHERE source_key = ?`).run(String(sourceKey));
    audit(a.id, '删除榜单规则', `${row.name}（${sourceKey}）`);
    refresh();
    return { ok: true as const };
  } catch (e) {
    return fail(e, '删除榜单规则失败');
  }
}

/** 恢复内置规则：种子里的平台用种子覆盖（种子外的新增规则不动） */
export async function resetRankRulesAction() {
  try {
    const a = await admin();
    const db = getDb();
    const tx = db.transaction(() => {
      for (const seed of RANK_RULE_SEEDS) {
        db.prepare(
          `INSERT INTO rank_rules (source_key, name, site, base_url, ua, charset, item_rule, detail_rule, logo, lists, version)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(source_key) DO UPDATE SET
             name = excluded.name, site = excluded.site, base_url = excluded.base_url, ua = excluded.ua,
             charset = excluded.charset, item_rule = excluded.item_rule, detail_rule = excluded.detail_rule,
             logo = excluded.logo, lists = excluded.lists, version = excluded.version,
             enabled = 1, updated_at = datetime('now','localtime')`
        ).run(
          seed.sourceKey,
          seed.name,
          seed.site,
          seed.baseUrl,
          seed.ua,
          seed.charset,
          JSON.stringify(seed.item || {}),
          JSON.stringify(seed.detail || {}),
          seed.logo || '',
          JSON.stringify(seed.lists || []),
          seed.version || 1
        );
      }
    });
    tx();
    audit(a.id, '重置榜单规则', `恢复 ${RANK_RULE_SEEDS.length} 家内置规则`);
    refresh();
    return { ok: true as const };
  } catch (e) {
    return fail(e, '重置失败');
  }
}

/** 试抓一个榜单的前几本，供后台核对规则 */
export async function testRankRuleAction(sourceKey: string, listId: string, limit = 5) {
  try {
    await admin();
    const rule = getRankRule(String(sourceKey || '').slice(0, 40));
    if (!rule) return { ok: false as const, error: '规则不存在（先保存再试抓）' };
    const list = rule.lists.find((l) => l.id === String(listId || '')) || rule.lists[0];
    if (!list) return { ok: false as const, error: '这条规则没有榜单' };
    const outcome = await crawlRankList(rule, list, { limit: Math.max(1, Math.min(10, limit)) });
    return {
      ok: true as const,
      list: `${rule.name} · ${list.name}`,
      books: outcome.books.slice(0, limit).map((b) => ({
        rank: b.rank,
        title: b.title,
        author: b.author,
        category: b.category,
        votes: b.votes,
        intro: b.intro.slice(0, 80),
      })),
    };
  } catch (e) {
    return fail(e, '试抓失败');
  }
}

/** 后台列表（页面上直接查库也行，这里给 action 版本备用） */
export async function listRankRulesAdminAction() {
  try {
    await admin();
    return { ok: true as const, items: listRankRules() };
  } catch (e) {
    return fail(e, '读取规则失败');
  }
}
