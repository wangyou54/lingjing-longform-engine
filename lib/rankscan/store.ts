/**
 * 热榜风向 · 存储层。
 *
 * 两张表（模块自管建表，照 lib/insights.ts 的 ensureXxxSchema 惯例）：
 * - rank_rules：榜单规则（运营后台可改），首次建库时从 rules-seed 幂等种入；
 * - rank_snapshots：取榜快照（每用户每榜 6 小时一轮），服务名次对比与走势。
 */

import { getDb } from '../db';
import { RANK_RULE_SEEDS } from './rules-seed';
import type { DetailRule, ItemRule, RankList, RankRule, RankSourceView } from './types';

let schemaReady = false;

export function ensureRankscanSchema() {
  if (schemaReady) return;
  const db = getDb();
  db.exec(`
    CREATE TABLE IF NOT EXISTS rank_rules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source_key TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      site TEXT NOT NULL DEFAULT '',
      base_url TEXT NOT NULL DEFAULT '',
      ua TEXT NOT NULL DEFAULT 'desktop',
      charset TEXT NOT NULL DEFAULT 'utf-8',
      item_rule TEXT NOT NULL DEFAULT '{}',
      detail_rule TEXT NOT NULL DEFAULT '{}',
      logo TEXT NOT NULL DEFAULT '',
      lists TEXT NOT NULL DEFAULT '[]',
      version INTEGER NOT NULL DEFAULT 1,
      enabled INTEGER NOT NULL DEFAULT 1,
      font_page TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );
    CREATE TABLE IF NOT EXISTS rank_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      list_key TEXT NOT NULL,
      platform TEXT NOT NULL DEFAULT '',
      list_name TEXT NOT NULL DEFAULT '',
      param_labels TEXT NOT NULL DEFAULT '',
      url TEXT NOT NULL DEFAULT '',
      books TEXT NOT NULL DEFAULT '[]',
      dropped TEXT NOT NULL DEFAULT '[]',
      incomplete INTEGER NOT NULL DEFAULT 0,
      round_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );
    CREATE INDEX IF NOT EXISTS idx_rank_snapshots_user ON rank_snapshots(user_id, list_key, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_rank_rules_enabled ON rank_rules(enabled, id);
  `);

  // 内置规则种子：只补缺，不覆盖后台改过的规则
  const insert = db.prepare(
    `INSERT OR IGNORE INTO rank_rules (source_key, name, site, base_url, ua, charset, item_rule, detail_rule, logo, lists, version, font_page)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const tx = db.transaction(() => {
    for (const seed of RANK_RULE_SEEDS) {
      insert.run(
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
        seed.version || 1,
        (seed as { fontPage?: string }).fontPage || ''
      );
    }
  });
  tx();

  // 老库补 font_page 列（只加列，不动数据）
  const cols = db.prepare(`PRAGMA table_info(rank_rules)`).all() as { name: string }[];
  if (!cols.some((c) => c.name === 'font_page')) {
    db.exec(`ALTER TABLE rank_rules ADD COLUMN font_page TEXT NOT NULL DEFAULT ''`);
  }
  schemaReady = true;
}

interface RankRuleRow {
  id: number;
  source_key: string;
  name: string;
  site: string;
  base_url: string;
  ua: string;
  charset: string;
  item_rule: string;
  detail_rule: string;
  logo: string;
  lists: string;
  version: number;
  enabled: number;
  font_page?: string;
  updated_at: string;
}

function rowToRule(row: RankRuleRow): RankRule {
  const parseJson = <T>(text: string, fallback: T): T => {
    try {
      const value = JSON.parse(text);
      return value && typeof value === 'object' && !Array.isArray(value) ? (value as T) : fallback;
    } catch {
      return fallback;
    }
  };
  let lists: RankList[] = [];
  try {
    const parsed = JSON.parse(row.lists);
    if (Array.isArray(parsed)) lists = parsed as RankList[];
  } catch {
    lists = [];
  }
  const item = parseJson<Record<string, unknown>>(row.item_rule, {});
  const detail = parseJson<Record<string, unknown>>(row.detail_rule, {});
  return {
    id: row.id,
    sourceKey: row.source_key,
    name: row.name,
    site: row.site,
    baseUrl: row.base_url,
    ua: row.ua === 'mobile' ? 'mobile' : 'desktop',
    charset: row.charset || 'utf-8',
    item: Object.keys(item).length ? (item as unknown as ItemRule) : null,
    detail: Object.keys(detail).length ? (detail as unknown as DetailRule) : null,
    logo: row.logo,
    lists,
    version: row.version,
    enabled: row.enabled === 1,
    fontPage: row.font_page || '',
  };
}

export function listRankRules(options: { enabledOnly?: boolean } = {}): RankRule[] {
  ensureRankscanSchema();
  const rows = (
    options.enabledOnly
      ? getDb().prepare(`SELECT * FROM rank_rules WHERE enabled = 1 ORDER BY id`).all()
      : getDb().prepare(`SELECT * FROM rank_rules ORDER BY id`).all()
  ) as RankRuleRow[];
  return rows.map(rowToRule);
}

export function getRankRule(sourceKey: string): RankRule | undefined {
  ensureRankscanSchema();
  const row = getDb().prepare(`SELECT * FROM rank_rules WHERE source_key = ?`).get(sourceKey) as RankRuleRow | undefined;
  return row ? rowToRule(row) : undefined;
}

/** 界面侧视图：平台 → 榜单（只给名字/参数/说明，不给网址/选择器/UA） */
export function listSourceViews(enabledOnly = true): RankSourceView[] {
  return listRankRules({ enabledOnly })
    .map((rule) => ({
      key: rule.sourceKey,
      name: rule.name,
      site: rule.site,
      logo: rule.logo,
      lists: rule.lists
        .filter((l) => l.enabled !== false)
        .map((l) => ({
          id: l.id,
          name: l.name,
          heatLabel: l.heatLabel || '',
          note: l.note || '',
          params: l.params || [],
        })),
    }))
    .filter((s) => s.lists.length > 0);
}

// ---------- 快照 ----------

export interface SnapshotBook {
  rank: number;
  title: string;
  author: string;
  category?: string;
  words?: number;
  votes?: number;
  tags?: string;
  intro?: string;
  cover?: string;
  status?: string;
  link?: string;
  prevRank?: number | null;
  isNew?: boolean;
}

export interface SnapshotRow {
  id: number;
  userId: number;
  listKey: string;
  platform: string;
  listName: string;
  paramLabels: string;
  url: string;
  books: SnapshotBook[];
  dropped: { title: string; author: string; prevRank: number }[];
  incomplete: boolean;
  roundAt: string;
  createdAt: string;
  createdAtMs: number;
}

interface SnapshotRawRow {
  id: number;
  user_id: number;
  list_key: string;
  platform: string;
  list_name: string;
  param_labels: string;
  url: string;
  books: string;
  dropped: string;
  incomplete: number;
  round_at: string;
  created_at: string;
}

function parseBooks(text: string): SnapshotBook[] {
  try {
    const value = JSON.parse(text);
    return Array.isArray(value) ? (value as SnapshotBook[]) : [];
  } catch {
    return [];
  }
}

function rowToSnapshot(row: SnapshotRawRow): SnapshotRow {
  let dropped: SnapshotRow['dropped'] = [];
  try {
    const parsed = JSON.parse(row.dropped);
    if (Array.isArray(parsed)) dropped = parsed;
  } catch {
    dropped = [];
  }
  return {
    id: row.id,
    userId: row.user_id,
    listKey: row.list_key,
    platform: row.platform,
    listName: row.list_name,
    paramLabels: row.param_labels,
    url: row.url,
    books: parseBooks(row.books),
    dropped,
    incomplete: row.incomplete === 1,
    roundAt: row.round_at,
    createdAt: row.created_at,
    // SQLite datetime('now','localtime') 无时区标记；按本地时区解读
    createdAtMs: Date.parse(row.created_at.replace(' ', 'T')) || 0,
  };
}

/** 榜单的稳定键：平台|榜|排序后的参数（与 WriterX listKeyId 同口径） */
export function listKeyId(sourceKey: string, listId: string, params: Record<string, string>): string {
  const ordered = Object.keys(params)
    .sort()
    .filter((k) => params[k] !== '' && params[k] !== undefined)
    .map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(params[k])}`)
    .join('&');
  return `${encodeURIComponent(sourceKey)}|${encodeURIComponent(listId)}${ordered ? `|${ordered}` : ''}`;
}

/** 6 小时取整：同一轮内重复取不新增快照 */
export function roundFloor(date = new Date()): string {
  const ms = date.getTime();
  const round = 6 * 60 * 60 * 1000;
  return new Date(Math.floor(ms / round) * round).toISOString().replace('T', ' ').slice(0, 19);
}

export function saveSnapshot(input: {
  userId: number;
  listKey: string;
  platform: string;
  listName: string;
  paramLabels: string;
  url: string;
  books: SnapshotBook[];
  dropped: SnapshotRow['dropped'];
  incomplete: boolean;
}): number {
  ensureRankscanSchema();
  const db = getDb();
  const roundAt = roundFloor();
  const existing = db
    .prepare(`SELECT id FROM rank_snapshots WHERE user_id = ? AND list_key = ? AND round_at = ?`)
    .get(input.userId, input.listKey, roundAt) as { id: number } | undefined;
  const run = db.prepare(
    `INSERT INTO rank_snapshots (user_id, list_key, platform, list_name, param_labels, url, books, dropped, incomplete, round_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  if (existing) {
    // 同一轮重取：用更完整的结果替换（补全失败标 incomplete 的让位给完整的）
    db.prepare(
      `UPDATE rank_snapshots SET books = ?, dropped = ?, incomplete = ?, url = ?, platform = ?, list_name = ?, param_labels = ?
        WHERE id = ?`
    ).run(
      JSON.stringify(input.books),
      JSON.stringify(input.dropped),
      input.incomplete ? 1 : 0,
      input.url,
      input.platform,
      input.listName,
      input.paramLabels,
      existing.id
    );
    return existing.id;
  }
  const info = run.run(
    input.userId,
    input.listKey,
    input.platform,
    input.listName,
    input.paramLabels,
    input.url,
    JSON.stringify(input.books),
    JSON.stringify(input.dropped),
    input.incomplete ? 1 : 0,
    roundAt
  );
  return Number(info.lastInsertRowid);
}

export function latestSnapshot(userId: number, listKey: string): SnapshotRow | undefined {
  ensureRankscanSchema();
  const row = getDb()
    .prepare(`SELECT * FROM rank_snapshots WHERE user_id = ? AND list_key = ? ORDER BY created_at DESC, id DESC LIMIT 1`)
    .get(userId, listKey) as SnapshotRawRow | undefined;
  return row ? rowToSnapshot(row) : undefined;
}

/** 某榜的快照历史（新→旧，最多 count 轮），用于走势 */
export function snapshotRounds(userId: number, listKey: string, count = 30): SnapshotRow[] {
  ensureRankscanSchema();
  const rows = getDb()
    .prepare(`SELECT * FROM rank_snapshots WHERE user_id = ? AND list_key = ? ORDER BY created_at DESC, id DESC LIMIT ?`)
    .all(userId, listKey, count) as SnapshotRawRow[];
  return rows.map(rowToSnapshot).sort((a, b) => a.createdAtMs - b.createdAtMs);
}

/** 最近看过的榜（每 list_key 取最新一份，新的在前） */
export function recentLists(userId: number, count = 20): SnapshotRow[] {
  ensureRankscanSchema();
  const rows = getDb()
    .prepare(
      `SELECT s.* FROM rank_snapshots s
        JOIN (SELECT list_key, MAX(id) AS max_id FROM rank_snapshots WHERE user_id = ? GROUP BY list_key) m
          ON s.list_key = m.list_key AND s.id = m.max_id
       WHERE s.user_id = ?
       ORDER BY s.created_at DESC LIMIT ?`
    )
    .all(userId, userId, count) as SnapshotRawRow[];
  return rows.map(rowToSnapshot);
}

/** 一本书跨轮次的名次走势 */
export interface TrendPoint {
  at: string;
  rank: number | null;
}

export function trendOf(userId: number, listKey: string, bookKey: string): TrendPoint[] {
  return snapshotRounds(userId, listKey).map((snap) => {
    const hit = snap.books.find((b) => {
      const link = (b.link || '').trim();
      const key = link || `${(b.title || '').trim()}|${(b.author || '').trim()}`;
      return key === bookKey;
    });
    return { at: snap.createdAt, rank: hit ? hit.rank : null };
  });
}

export function deleteListSnapshots(userId: number, listKey: string): void {
  ensureRankscanSchema();
  getDb().prepare(`DELETE FROM rank_snapshots WHERE user_id = ? AND list_key = ?`).run(userId, listKey);
}
