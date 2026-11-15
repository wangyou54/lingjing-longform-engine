import { getDb } from './db';

/**
 * AI 解读 / 榜单库（对应方案 6.30 扫榜 + 6.28 拆解分析）。
 *
 * 合规取舍：不内置任何站点爬虫。榜单数据由用户粘贴或导入——
 * 可来自平台后台导出、自己的表格、或公开榜单的人工整理。
 * 分析对象是「书名/分类/字数/票数/标签/简介」这类公开元数据，不复制正文。
 */

export interface MarketBook {
  id: number;
  user_id: number;
  list_name: string;
  category: string;
  rank: number;
  title: string;
  author: string;
  words: number;
  votes: number;
  tags: string;
  intro: string;
  cover_url: string;
  source: string;
  snapshot_at: string;
  created_at: string;
}

export interface MarketStats {
  total: number;
  medianWords: number;
  avgWords: number;
  categories: { name: string; count: number }[];
  tags: { name: string; count: number }[];
  topVotes: { title: string; votes: number }[];
  newRatio: number;
  /** 网文元素命中（书名/简介/标签含词表词）；无命中的元素不列 */
  elements: { name: string; count: number }[];
}

export interface MarketTopic {
  title: string;
  genre: string;
  hook: string;
  summary: string;
  reader: string;
  risk: string;
}

export interface ReportPayload {
  core_conclusion: string[];
  trend: string;
  settings: string[];
  booklist: string;
  topics: MarketTopic[];
}

export interface MarketReport {
  id: number;
  user_id: number;
  title: string;
  book_ids: string;
  stats: string;
  payload: string;
  status: string;
  model: string;
  cost: number;
  created_at: string;
  updated_at: string;
}

let schemaReady = false;

export function ensureInsightsSchema() {
  if (schemaReady) return;
  const db = getDb();
  db.exec(`
    CREATE TABLE IF NOT EXISTS market_books (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      list_name TEXT NOT NULL DEFAULT '未命名榜单',
      category TEXT NOT NULL DEFAULT '',
      rank INTEGER NOT NULL DEFAULT 0,
      title TEXT NOT NULL,
      author TEXT NOT NULL DEFAULT '',
      words INTEGER NOT NULL DEFAULT 0,
      votes INTEGER NOT NULL DEFAULT 0,
      tags TEXT NOT NULL DEFAULT '',
      intro TEXT NOT NULL DEFAULT '',
      cover_url TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT 'paste',
      snapshot_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );
    CREATE INDEX IF NOT EXISTS idx_market_books_user ON market_books(user_id, list_name, rank);
    CREATE TABLE IF NOT EXISTS market_reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL DEFAULT '未命名解读',
      book_ids TEXT NOT NULL DEFAULT '[]',
      stats TEXT NOT NULL DEFAULT '{}',
      payload TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'draft',
      model TEXT NOT NULL DEFAULT '',
      cost REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );
    CREATE INDEX IF NOT EXISTS idx_market_reports_user ON market_reports(user_id, id DESC);
  `);

  // 老库补封面列（只加列，不动数据）
  const cols = db.prepare(`PRAGMA table_info(market_books)`).all() as { name: string }[];
  if (!cols.some((c) => c.name === 'cover_url')) {
    db.exec(`ALTER TABLE market_books ADD COLUMN cover_url TEXT NOT NULL DEFAULT ''`);
  }

  db.exec(`INSERT OR IGNORE INTO task_prices (task_key, name, points, pricing_mode, enabled)
           VALUES ('market_report', '榜单多书解读', 30, 'token', 1);`);

  const tpl = db.prepare(`SELECT 1 FROM prompt_templates WHERE key = 'market_report' LIMIT 1`).get();
  if (!tpl) {
    db.prepare(
      `INSERT INTO prompt_templates (key, name, version, content, active) VALUES ('market_report', '榜单多书解读', 1, ?, 1)`
    ).run(MARKET_PROMPT);
  }

  schemaReady = true;
}

/**
 * 网文常见元素词表（照 WriterX Hermes rankElements 同款口径）：书名/简介/标签
 * 出现某个词，就算它带这个元素。`[显示名, 认哪些词]`。
 */
export const RANK_ELEMENTS: [string, string[]][] = [
  ['系统', ['系统']],
  ['重生', ['重生']],
  ['穿越', ['穿越', '穿成', '穿书']],
  ['修仙', ['修仙', '仙途', '仙族', '仙侠', '修真']],
  ['末世', ['末世', '末日', '废土', '天灾']],
  ['签到 / 加点', ['签到', '加点', '属性', '模拟器', '面板']],
  ['规则 / 怪谈', ['规则', '怪谈', '诡异', '怪事']],
  ['无限 / 副本', ['无限', '副本', '轮回']],
  ['神豪', ['神豪', '首富', '继承', '亿万']],
  ['赘婿 / 战神', ['赘婿', '战神', '龙王']],
  ['家族', ['家族', '族长']],
  ['种田', ['种田', '经营', '领主', '基建']],
  ['高武', ['高武', '武道', '武圣']],
  ['悬疑', ['悬疑', '破案', '刑侦', '推理']],
  ['甜宠', ['甜宠', '宠妻', '娇妻']],
  ['年代', ['年代', '八零', '七零', '九零']],
  ['宫斗 / 宅斗', ['宫斗', '宅斗', '嫡女', '庶女']],
  ['快穿', ['快穿']],
  ['娱乐圈', ['娱乐圈', '明星', '顶流']],
  ['校园', ['校园', '校花', '学霸', '高考']],
  ['御兽', ['御兽', '宠兽', '驭兽']],
  ['全民 / 求生', ['全民', '求生']],
  ['直播', ['直播']],
  ['神明', ['神明', '神祇', '成神', '神位']],
  ['克苏鲁 / 诡秘', ['克苏鲁', '诡秘', '旧日', '不可名状']],
  ['洪荒 / 诸天', ['洪荒', '诸天', '万界']],
  ['灵气复苏', ['灵气复苏']],
  ['苟道 / 稳健', ['苟道', '苟住', '稳健']],
  ['无敌', ['无敌', '满级']],
  ['盗墓 / 民俗', ['盗墓', '民俗', '风水', '出马']],
  ['真假千金', ['真假千金', '真千金', '假千金']],
  ['追妻火葬场', ['火葬场', '追妻']],
  ['先婚后爱', ['先婚后爱', '闪婚', '契约婚', '协议结婚']],
  ['替身', ['替身']],
  ['团宠 / 萌宝', ['团宠', '萌宝', '崽崽', '带球跑']],
  ['马甲', ['马甲']],
  ['女配 / 炮灰', ['女配', '炮灰']],
];

export const MARKET_PROMPT = `你是中文网文市场分析编辑。下面给出同一榜单/题材下若干本书的公开元数据（书名、作者、分类、字数、票数、标签、简介）与本地统计。请输出严格 JSON，不要输出解释：
{"core_conclusion":["3—5 条结论，每条都必须有数据依据，例如“5 本里有 3 本采用日式西幻框架”"],"trend":"200—300 字题材风向：读者正在追什么、什么已经开始饱和、哪些元素正在迁移","settings":["3—5 条可复用的设定或爽点结构，写成能直接放进大纲的句子"],"booklist":"120—180 字书单定位：这几本书各自占什么位置，彼此的差异在哪","topics":[{"title":"选题名","genre":"题材","hook":"一句话钩子","summary":"200 字左右故事梗概","reader":"目标读者与核心爽点","risk":"同质化或合规风险"}]}

硬约束：
- 只依据给出的元数据与统计，不要编造榜单外的书名、作者或数据；
- topics 固定给 4 个，四个选题之间必须有明显差异（主角身份、冲突类型、世界规则至少两项不同）；
- 不给“写得更爽”“加强冲突”这类空话；
- 不复制或改写任何正文，只分析公开元数据。

【本地统计】
{{stats}}

【书单快照】
{{books}}`;

export function marketPrompt(books: MarketBook[], stats: MarketStats) {
  const rows = books
    .map((b, i) => {
      const bits = [
        `${i + 1}. 《${b.title}》`,
        b.author ? `作者 ${b.author}` : '',
        b.category ? `分类 ${b.category}` : '',
        b.words ? `字数 ${b.words}` : '',
        b.votes ? `票数 ${b.votes}` : '',
        b.tags ? `标签 ${b.tags}` : '',
        b.intro ? `简介 ${b.intro.slice(0, 160)}` : '',
      ].filter(Boolean);
      return bits.join('｜');
    })
    .join('\n');

  const statsText = [
    `样本 ${stats.total} 本`,
    `字数中位 ${stats.medianWords}，均值 ${stats.avgWords}`,
    `分类分布：${stats.categories.map((c) => `${c.name} ${c.count}`).join('、') || '—'}`,
    `高频标签：${stats.tags.map((t) => `${t.name} ${t.count}`).join('、') || '—'}`,
    `高频元素：${stats.elements.map((e) => `${e.name} ${e.count}`).join('、') || '—'}`,
    `票数头部：${stats.topVotes.map((v) => `${v.title} ${v.votes}`).join('、') || '—'}`,
    `前五名占比 ${Math.round(stats.newRatio * 100)}%`,
  ].join('\n');

  return MARKET_PROMPT.replace('{{stats}}', statsText).replace('{{books}}', rows.slice(0, 12000));
}

function parseCount(raw: string): number {
  const text = String(raw ?? '').replace(/,/g, '');
  const m = text.match(/([\d.]+)\s*(亿|万)?/);
  if (!m) return 0;
  const n = Number(m[1]);
  if (!Number.isFinite(n)) return 0;
  const unit = m[2] === '亿' ? 1e8 : m[2] === '万' ? 1e4 : 1;
  return Math.round(n * unit);
}

export interface ParsedBook {
  title: string;
  author: string;
  category: string;
  rank: number;
  words: number;
  votes: number;
  tags: string;
  intro: string;
}

/**
 * 解析粘贴的榜单。支持：
 * - 竖线/制表符/全角竖线分隔：书名 | 作者 | 分类 | 字数 | 票数 | 标签 | 简介
 * - 首列为排名：1 | 书名 | 作者 | ...
 * - 简化行：1. 书名 - 作者
 */
export function parseMarketText(raw: string): ParsedBook[] {
  const lines = String(raw ?? '')
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  const out: ParsedBook[] = [];

  for (const line of lines) {
    if (/^(书名|排名|序号|title)\s*[|｜\t]/i.test(line)) continue;
    const parts = line.split(/\s*[|｜\t]\s*/).map((s) => s.trim()).filter(Boolean);
    let rank = 0;
    let title = '';
    let author = '';
    let category = '';
    let words = 0;
    let votes = 0;
    let tags = '';
    let intro = '';

    if (parts.length >= 2) {
      let i = 0;
      if (/^\d+$/.test(parts[0])) {
        rank = Number(parts[0]);
        i = 1;
      }
      title = parts[i++] || '';
      author = parts[i++] || '';
      category = parts[i++] || '';
      words = parseCount(parts[i++] || '');
      votes = parseCount(parts[i++] || '');
      tags = parts[i++] || '';
      intro = parts.slice(i).join(' | ');
    } else {
      const m = line.match(/^(\d+)[.、)]?\s*(.+?)(?:\s*[-—–]\s*(.+))?$/);
      if (!m) continue;
      rank = Number(m[1]);
      title = (m[2] || '').trim();
      author = (m[3] || '').trim();
    }

    title = title.replace(/^《|》$/g, '').trim();
    if (!title) continue;
    out.push({ title, author, category, rank, words, votes, tags, intro });
  }

  return out;
}

function countBy<T>(items: T[], key: (item: T) => string) {
  const map = new Map<string, number>();
  for (const item of items) {
    const k = key(item).trim();
    if (!k) continue;
    map.set(k, (map.get(k) || 0) + 1);
  }
  return Array.from(map.entries())
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 10);
}

export function computeMarketStats(books: MarketBook[]): MarketStats {
  const words = books.map((b) => b.words).filter((n) => n > 0).sort((a, b) => a - b);
  const medianWords = words.length ? words[Math.floor(words.length / 2)] : 0;
  const avgWords = words.length ? Math.round(words.reduce((s, n) => s + n, 0) / words.length) : 0;

  const topVotes = [...books]
    .filter((b) => b.votes > 0)
    .sort((a, b) => b.votes - a.votes)
    .slice(0, 6)
    .map((b) => ({ title: b.title, votes: b.votes }));

  const head = books.filter((b) => b.rank > 0 && b.rank <= 5).length;
  const newRatio = books.length ? head / books.length : 0;

  // 网文元素词表：书名/简介/标签命中哪个词就算带这个元素（与热榜风向共用一份）
  const elementHits = new Map<string, number>();
  for (const [element, words_] of RANK_ELEMENTS) {
    let count = 0;
    for (const b of books) {
      const haystack = `${b.title} ${b.tags} ${b.intro}`;
      if (words_.some((w) => haystack.includes(w))) count += 1;
    }
    if (count > 0) elementHits.set(element, count);
  }

  return {
    total: books.length,
    medianWords,
    avgWords,
    categories: countBy(books, (b) => b.category || '未分类'),
    tags: countBy(
      books.flatMap((b) =>
        String(b.tags || '')
          .split(/[、,，/;；\s]+/)
          .map((t) => t.trim())
          .filter(Boolean)
          .map((t) => ({ t }))
      ),
      (x) => x.t
    ),
    topVotes,
    newRatio,
    elements: Array.from(elementHits.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 10),
  };
}

export function listMarketBooks(userId: number, listName?: string): MarketBook[] {
  ensureInsightsSchema();
  const db = getDb();
  if (listName) {
    return db
      .prepare(`SELECT * FROM market_books WHERE user_id = ? AND list_name = ? ORDER BY rank, id`)
      .all(userId, listName) as MarketBook[];
  }
  return db
    .prepare(`SELECT * FROM market_books WHERE user_id = ? ORDER BY list_name, rank, id`)
    .all(userId) as MarketBook[];
}

export function listMarketLists(userId: number): { name: string; count: number }[] {
  ensureInsightsSchema();
  return getDb()
    .prepare(`SELECT list_name AS name, COUNT(*) AS count FROM market_books WHERE user_id = ? GROUP BY list_name ORDER BY MAX(id) DESC`)
    .all(userId) as { name: string; count: number }[];
}

export function importMarketBooks(userId: number, listName: string, raw: string, source = 'paste') {
  ensureInsightsSchema();
  const books = parseMarketText(raw);
  if (!books.length) throw new Error('没有解析到书籍，请检查格式：书名 | 作者 | 分类 | 字数 | 票数 | 标签 | 简介');
  const db = getDb();
  const name = listName.trim().slice(0, 40) || '未命名榜单';
  const insert = db.prepare(
    `INSERT INTO market_books (user_id, list_name, category, rank, title, author, words, votes, tags, intro, source)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const tx = db.transaction(() => {
    for (const b of books) {
      insert.run(userId, name, b.category, b.rank, b.title, b.author, b.words, b.votes, b.tags, b.intro, source);
    }
  });
  tx();
  return { count: books.length, listName: name };
}

/** 抓取结果直接落库：字段在这里统一截断，避免脏数据进报告 */
export function importParsedBooks(
  userId: number,
  listName: string,
  books: {
    rank?: number;
    title: string;
    author?: string;
    category?: string;
    words?: number;
    votes?: number;
    tags?: string;
    intro?: string;
    cover?: string;
  }[],
  source = 'crawl'
) {
  ensureInsightsSchema();
  const clean = books
    .filter((b) => b && String(b.title || '').trim())
    .slice(0, 100)
    .map((b) => ({
      rank: Math.max(0, Math.round(Number(b.rank) || 0)),
      title: String(b.title).trim().slice(0, 80),
      author: String(b.author || '').trim().slice(0, 40),
      category: String(b.category || '').trim().slice(0, 40),
      words: Math.max(0, Math.round(Number(b.words) || 0)),
      votes: Math.max(0, Math.round(Number(b.votes) || 0)),
      tags: String(b.tags || '').trim().slice(0, 80),
      intro: String(b.intro || '').trim().slice(0, 300),
      cover: String(b.cover || '').trim().slice(0, 500),
    }));
  if (!clean.length) throw new Error('没有可导入的书籍');

  const db = getDb();
  const name = listName.trim().slice(0, 40) || '未命名榜单';
  const insert = db.prepare(
    `INSERT INTO market_books (user_id, list_name, category, rank, title, author, words, votes, tags, intro, cover_url, source)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const tx = db.transaction(() => {
    for (const b of clean) {
      insert.run(userId, name, b.category, b.rank, b.title, b.author, b.words, b.votes, b.tags, b.intro, b.cover, source);
    }
  });
  tx();
  return { count: clean.length, listName: name };
}

export function clearMarketList(userId: number, listName: string) {
  ensureInsightsSchema();
  getDb().prepare(`DELETE FROM market_books WHERE user_id = ? AND list_name = ?`).run(userId, listName);
}

export function listReports(userId: number): MarketReport[] {
  ensureInsightsSchema();
  return getDb()
    .prepare(`SELECT * FROM market_reports WHERE user_id = ? ORDER BY id DESC LIMIT 30`)
    .all(userId) as MarketReport[];
}

export function getReport(userId: number, id: number): MarketReport | undefined {
  ensureInsightsSchema();
  return getDb().prepare(`SELECT * FROM market_reports WHERE id = ? AND user_id = ?`).get(id, userId) as
    | MarketReport
    | undefined;
}

export function createReport(userId: number, title: string, books: MarketBook[]) {
  ensureInsightsSchema();
  const stats = computeMarketStats(books);
  const info = getDb()
    .prepare(
      `INSERT INTO market_reports (user_id, title, book_ids, stats, payload, status)
       VALUES (?, ?, ?, ?, '{}', 'draft')`
    )
    .run(
      userId,
      title.trim().slice(0, 60) || '未命名解读',
      JSON.stringify(books.map((b) => b.id)),
      JSON.stringify(stats)
    );
  return { id: Number(info.lastInsertRowid), stats };
}

export function saveReportPayload(
  userId: number,
  id: number,
  payload: ReportPayload,
  meta: { model?: string; cost?: number; status?: string }
) {
  ensureInsightsSchema();
  getDb()
    .prepare(
      `UPDATE market_reports
          SET payload = ?, status = ?, model = ?, cost = ?, updated_at = datetime('now','localtime')
        WHERE id = ? AND user_id = ?`
    )
    .run(
      JSON.stringify(payload),
      meta.status || 'ready',
      (meta.model || '').slice(0, 120),
      Number(meta.cost || 0),
      id,
      userId
    );
}

export function deleteReport(userId: number, id: number) {
  ensureInsightsSchema();
  getDb().prepare(`DELETE FROM market_reports WHERE id = ? AND user_id = ?`).run(id, userId);
}
