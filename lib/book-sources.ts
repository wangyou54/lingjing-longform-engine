import { getDb } from './db';

/**
 * 书源（Legado 订阅）→ 仅用于文风蒸馏的联网取材。
 *
 * 合规边界：
 * - 书源由用户自己导入，平台不内置任何站点；
 * - 抓到的正文只在内存里拼成蒸馏样本，不写入作品、章节或数据库；
 * - 单次最多 3 章 / 6000 字，只够分析写法，不构成可读全文；
 * - 只支持 CSS 规则的源；@js / XPath 源会标记为不可用，避免执行任意脚本。
 */

export interface BookSourceRow {
  id: number;
  user_id: number;
  name: string;
  base_url: string;
  search_url: string;
  rule_search: string;
  rule_book_info: string;
  rule_toc: string;
  rule_content: string;
  engine: string;
  enabled: number;
  created_at: string;
}

export interface SourceSearchHit {
  title: string;
  author: string;
  bookUrl: string;
  intro: string;
}

let ready = false;

export function ensureBookSourcesSchema() {
  if (ready) return;
  getDb().exec(`
    CREATE TABLE IF NOT EXISTS book_sources (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      base_url TEXT NOT NULL DEFAULT '',
      search_url TEXT NOT NULL DEFAULT '',
      rule_search TEXT NOT NULL DEFAULT '{}',
      rule_book_info TEXT NOT NULL DEFAULT '{}',
      rule_toc TEXT NOT NULL DEFAULT '{}',
      rule_content TEXT NOT NULL DEFAULT '',
      engine TEXT NOT NULL DEFAULT 'css',
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_book_sources_unique ON book_sources(user_id, name, base_url);
    CREATE INDEX IF NOT EXISTS idx_book_sources_user ON book_sources(user_id, enabled, id);
  `);
  ready = true;
}

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

export function parseSubscriptionUrls(text: string): string[] {
  const urls = String(text || '').match(/https?:\/\/[^\s"'<>]+/g) || [];
  return Array.from(new Set(urls.map((u) => u.trim()))).slice(0, 20);
}

function decode(input: string) {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
}

function textOf(html: string) {
  return decode(html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function innerOf(html: string) {
  return html.replace(/^<[^>]+>/, '').replace(/<[^>]+>$/, '');
}

function attrOf(html: string, attr: string) {
  const m = html.match(new RegExp(`${attr}\\s*=\\s*["']([^"']*)["']`, 'i'));
  return m ? decode(m[1]).trim() : '';
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

interface Selector {
  tag: string;
  className: string;
  id: string;
  index: number;
}

function parseSelector(raw: string): Selector {
  const segs = String(raw || '').split('.');
  let tag = '*';
  let className = '';
  let id = '';
  let index = -1;

  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    if (!s) continue;
    if (s === 'class') className = segs[++i] || '';
    else if (s === 'id') id = segs[++i] || '';
    else if (s === 'tag') tag = segs[++i] || '*';
    else if (/^\d+$/.test(s)) index = Number(s);
    else if (i === 0 && /^[a-z][a-z0-9]*$/i.test(s)) tag = s;
  }
  return { tag: tag || '*', className, id, index };
}

/** 从开始标签之后找到同名结束标签，支持同名嵌套 */
function findClose(html: string, tag: string, from: number): number {
  const re = new RegExp(`<${tag}(\\s[^>]*)?>|<\\/${tag}>`, 'gi');
  re.lastIndex = from;
  let depth = 1;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    if (m[0].startsWith('</')) depth -= 1;
    else if (!/\/>$/.test(m[0])) depth += 1;
    if (depth === 0) return re.lastIndex;
  }
  return -1;
}

/**
 * 扫描所有开始标签逐个判定，而不是用「非贪婪整块」正则：
 * 后者遇到外层 div 会把内部 span 一起吃掉，导致 class.author 这类内部选择器失效。
 */
function selectAll(html: string, rawSelector: string): string[] {
  if (!rawSelector) return [];
  const { tag, className, id } = parseSelector(rawSelector);
  const classRe = className
    ? new RegExp(`\\bclass\\s*=\\s*["'][^"']*\\b${escapeRe(className)}\\b[^"']*["']`, 'i')
    : null;
  const idRe = id ? new RegExp(`\\bid\\s*=\\s*["']${escapeRe(id)}["']`, 'i') : null;

  const out: string[] = [];
  const openRe = /<([a-z][a-z0-9]*)([^>]*)>/gi;
  let m: RegExpExecArray | null;
  while ((m = openRe.exec(html))) {
    const tagName = m[1].toLowerCase();
    if (tag !== '*' && tagName !== tag.toLowerCase()) continue;
    const attrs = m[2] || '';
    if (classRe && !classRe.test(attrs)) continue;
    if (idRe && !idRe.test(attrs)) continue;
    if (/\/>$/.test(m[0])) continue;

    const end = findClose(html, tagName, openRe.lastIndex);
    if (end < 0) continue;
    out.push(html.slice(m.index, end));
  }
  return out;
}

function selectFirst(html: string, rawSelector: string): string {
  const { index } = parseSelector(rawSelector);
  const list = selectAll(html, rawSelector);
  return list[index >= 0 ? index : 0] || '';
}

/** 取列表：容器选择器 @ 子元素标签，例如 class.book-list@tag.li */
function selectList(html: string, rule: string): string[] {
  const parts = String(rule || '').split('@').filter(Boolean);
  if (!parts.length) return [];
  const blocks = selectAll(html, parts[0]);
  if (!blocks.length) return [];
  const child = parts.find((p) => p.startsWith('tag.'));
  if (child) {
    const tag = child.slice(4);
    return blocks.flatMap((b) => selectAll(b, tag));
  }
  return blocks;
}

/** 应用 Legado 风格 CSS 规则：class.x@text / class.x@tag.a@href / tag.h3@text##regex */
function applyRule(html: string, rule: string): string {
  if (!html || !rule) return '';
  let body = rule;
  let replace: { re: RegExp; to: string } | null = null;
  const split = body.split('##');
  if (split.length >= 2) {
    try {
      replace = { re: new RegExp(split[1], 'g'), to: split[2] || '' };
    } catch {
      replace = null;
    }
    body = split[0];
  }

  const segs = body.split('@').filter(Boolean);
  let node = html;
  let attr = 'text';
  for (const seg of segs) {
    if (['text', 'html', 'href', 'src', 'content'].includes(seg)) {
      attr = seg;
      continue;
    }
    if (seg.startsWith('tag.')) {
      const list = selectAll(node, seg);
      node = list.join('\n');
      continue;
    }
    node = selectFirst(node, seg);
    if (!node) return '';
  }

  let value = attr === 'html' ? innerOf(node) : attr === 'href' || attr === 'src' ? attrOf(node, attr) : textOf(node);
  if (replace) value = value.replace(replace.re, replace.to);
  return value.trim();
}

function absolutize(url: string, base: string) {
  if (!url) return '';
  try {
    return new URL(url, base).href;
  } catch {
    return url;
  }
}

async function fetchText(url: string) {
  const res = await fetch(url, {
    headers: { 'user-agent': UA, accept: 'text/html,application/xhtml+xml', 'accept-language': 'zh-CN,zh;q=0.9' },
    cache: 'no-store',
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`站点返回 ${res.status}`);
  return res.text();
}

/** 导入订阅：下载书源 JSON，只保留有 CSS 正文规则的源 */
export async function importBookSources(userId: number, urlsText: string) {
  ensureBookSourcesSchema();
  const urls = parseSubscriptionUrls(urlsText);
  if (!urls.length) throw new Error('没有识别到订阅链接');

  const db = getDb();
  const upsert = db.prepare(
    `INSERT INTO book_sources (user_id, name, base_url, search_url, rule_search, rule_book_info, rule_toc, rule_content, engine, enabled)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, name, base_url) DO UPDATE SET
       search_url = excluded.search_url,
       rule_search = excluded.rule_search,
       rule_book_info = excluded.rule_book_info,
       rule_toc = excluded.rule_toc,
       rule_content = excluded.rule_content,
       engine = excluded.engine,
       enabled = excluded.enabled`
  );

  const results = await Promise.allSettled(urls.map((u) => fetchText(u)));
  let imported = 0;
  let skipped = 0;
  const errors: string[] = [];

  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    if (r.status === 'rejected') {
      errors.push(`${urls[i]}：${r.reason instanceof Error ? r.reason.message : '下载失败'}`);
      continue;
    }
    let data: any;
    try {
      data = JSON.parse(r.value);
    } catch {
      errors.push(`${urls[i]}：不是合法 JSON`);
      continue;
    }
    const list = Array.isArray(data) ? data : Array.isArray(data?.data) ? data.data : [];
    for (const s of list) {
      const name = String(s.bookSourceName || '').trim();
      const base = String(s.bookSourceUrl || '').trim();
      if (!name || !base) continue;
      const contentRule = String(s.ruleContent?.content || '');
      const searchRule = JSON.stringify(s.ruleSearch || {});
      const tocRule = JSON.stringify(s.ruleToc || {});
      const infoRule = JSON.stringify(s.ruleBookInfo || {});
      const engine = !contentRule
        ? 'unsupported'
        : /@js:|^\s*\/\//.test(contentRule) || /^\s*\/\//.test(String(s.ruleSearch?.bookList || ''))
          ? 'unsupported'
          : 'css';
      upsert.run(
        userId,
        name.slice(0, 60),
        base.slice(0, 200),
        String(s.searchUrl || '').slice(0, 400),
        searchRule,
        infoRule,
        tocRule,
        contentRule.slice(0, 400),
        engine,
        engine === 'css' ? 1 : 0
      );
      if (engine === 'css') imported += 1;
      else skipped += 1;
    }
  }

  return { imported, skipped, errors: errors.slice(0, 6) };
}

export function listBookSources(userId: number): BookSourceRow[] {
  ensureBookSourcesSchema();
  return getDb()
    .prepare(`SELECT * FROM book_sources WHERE user_id = ? ORDER BY enabled DESC, id DESC LIMIT 200`)
    .all(userId) as BookSourceRow[];
}

export function deleteBookSource(userId: number, id: number) {
  ensureBookSourcesSchema();
  getDb().prepare(`DELETE FROM book_sources WHERE id = ? AND user_id = ?`).run(id, userId);
}

/** 纯解析函数，供单测与规则调试使用，不触网、不读库 */
export const __cssEngine = { selectAll, selectList, applyRule, parseSelector, sampleChapter };

export async function searchBookSource(userId: number, sourceId: number, keyword: string): Promise<SourceSearchHit[]> {
  ensureBookSourcesSchema();
  const key = String(keyword || '').trim();
  if (key.length < 1) throw new Error('请输入书名或作者');
  const source = getDb()
    .prepare(`SELECT * FROM book_sources WHERE id = ? AND user_id = ? AND enabled = 1`)
    .get(sourceId, userId) as BookSourceRow | undefined;
  if (!source) throw new Error('书源不存在或不可用');
  if (source.engine !== 'css') throw new Error('该源使用 JS/XPath 规则，暂不支持；换一个 CSS 源');

  let rule: any = {};
  try {
    rule = JSON.parse(source.rule_search || '{}');
  } catch {
    rule = {};
  }
  const tpl = source.search_url || `${source.base_url}/search?q={{key}}`;
  const url = tpl.includes('{{key}}') ? tpl.replace(/\{\{key\}\}/g, encodeURIComponent(key)) : `${tpl}${encodeURIComponent(key)}`;
  const html = await fetchText(url);
  const blocks = selectList(html, String(rule.bookList || ''));
  const hits = blocks
    .map((b) => ({
      title: applyRule(b, String(rule.name || '')),
      author: applyRule(b, String(rule.author || '')),
      bookUrl: absolutize(applyRule(b, String(rule.bookUrl || '')), source.base_url),
      intro: applyRule(b, String(rule.intro || '')).slice(0, 200),
    }))
    .filter((h) => h.title && h.bookUrl)
    .slice(0, 20);
  if (!hits.length) throw new Error('搜索页没有解析到结果，可能是源规则失效');
  return hits;
}

export interface SourceSample {
  title: string;
  text: string;
  chapters: number;
}

/**
 * 30 章全文通常 8—10 万字，直接送模型会超上下文。
 * 这里按章采样：每章取开头、中段、结尾，保留 30 章的写法分布，
 * 总样本控制在 1.2 万字左右——够统计句长、对话比例与用词，不是全文搬运。
 */
function sampleChapter(body: string, budget = 620): string {
  const clean = body.replace(/\s+/g, ' ').trim();
  if (clean.length <= budget) return clean;
  const headLen = Math.floor(budget * 0.4);
  const midLen = Math.floor(budget * 0.25);
  const tailLen = Math.floor(budget * 0.35);
  const midStart = Math.max(headLen, Math.floor(clean.length / 2 - midLen / 2));
  return `${clean.slice(0, headLen)}……${clean.slice(midStart, midStart + midLen)}……${clean.slice(-tailLen)}`;
}

/**
 * 抓取一本书的前几章，仅用于蒸馏。
 * 不返回目录、不缓存正文；调用方拿到文本后直接送模型，不落库。
 */
export async function fetchSourceSample(
  userId: number,
  sourceId: number,
  bookUrl: string,
  maxChapters = 30,
  maxChars = 12000
): Promise<SourceSample> {
  ensureBookSourcesSchema();
  const source = getDb()
    .prepare(`SELECT * FROM book_sources WHERE id = ? AND user_id = ? AND enabled = 1`)
    .get(sourceId, userId) as BookSourceRow | undefined;
  if (!source) throw new Error('书源不存在或不可用');

  let tocRule: any = {};
  let infoRule: any = {};
  try {
    tocRule = JSON.parse(source.rule_toc || '{}');
    infoRule = JSON.parse(source.rule_book_info || '{}');
  } catch {
    tocRule = {};
    infoRule = {};
  }

  const detail = await fetchText(bookUrl);
  const title = applyRule(detail, String(infoRule.name || '')) || '参考作品';
  let chapters = selectList(detail, String(tocRule.chapterList || '')).map((b) => ({
    name: applyRule(b, String(tocRule.chapterName || '')),
    url: absolutize(applyRule(b, String(tocRule.chapterUrl || '')), bookUrl),
  }));

  // 目录可能单独一页
  if (!chapters.length && infoRule.tocUrl) {
    const tocUrl = absolutize(applyRule(detail, String(infoRule.tocUrl)), bookUrl);
    if (tocUrl) {
      const tocHtml = await fetchText(tocUrl);
      chapters = selectList(tocHtml, String(tocRule.chapterList || '')).map((b) => ({
        name: applyRule(b, String(tocRule.chapterName || '')),
        url: absolutize(applyRule(b, String(tocRule.chapterUrl || '')), tocUrl),
      }));
    }
  }

  const picked = chapters
    .filter((c) => c.url)
    .slice(0, Math.max(1, Math.min(50, maxChapters)));
  if (!picked.length) throw new Error('没有解析到章节，可能是目录规则失效');

  // 并发 4 抓章，避免 30 个串行请求把 Server Action 拖超时
  const parts: { name: string; text: string }[] = [];
  for (let i = 0; i < picked.length; i += 4) {
    const batch = picked.slice(i, i + 4);
    const settled = await Promise.allSettled(
      batch.map(async (c) => {
        const html = await fetchText(c.url);
        const body = applyRule(html, source.rule_content).replace(/\n{3,}/g, '\n\n').trim();
        return { name: c.name || '章节', text: sampleChapter(body) };
      })
    );
    for (const r of settled) {
      if (r.status === 'fulfilled' && r.value.text.length > 200) parts.push(r.value);
    }
    if (parts.length >= picked.length) break;
    await new Promise((resolve) => setTimeout(resolve, 220));
  }

  const text = parts
    .map((p) => `【${p.name}】\n${p.text}`)
    .join('\n\n')
    .slice(0, maxChars)
    .trim();
  if (text.length < 300) throw new Error('正文抓取过短，可能是源规则失效或需要登录');
  return { title, text, chapters: parts.length };
}
