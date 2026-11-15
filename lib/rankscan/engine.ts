/**
 * 热榜风向 · 规则 DSL 求值引擎。
 *
 * 规则来自运营后台（admin 半可信），求值只支持封闭语法：
 * - HTML（cheerio）：`选择器` / `选择器##正则`（第一捕获组）/ `选择器@属性`；
 * - JSON：点路径（`data.book_list`、`labels.0`、通配 `labels.*`）、
 *   模板拼接（`…/page/{{bookId}}`、`{{type}}{{finish_status}}`）、`字段##正则`、
 *   `statusMap` 枚举映射；
 * - 字段集与每项长度都封顶（钳制），异常数据不进结果。
 */

import * as cheerio from 'cheerio';
import type { Element } from 'domhandler';
import type { DetailRule, ItemRule, RankBook, RankList, RankParam } from './types';
import { RankScanError } from './types';

/** 条目字段白名单：规则里只认这些键 */
export const ITEM_FIELDS = ['name', 'link', 'author', 'category', 'sub', 'tags', 'words', 'status', 'intro', 'heat', 'cover'] as const;
export type ItemField = (typeof ITEM_FIELDS)[number];

// ---------- 钳制口径 ----------

const LIMITS = {
  title: 80,
  author: 40,
  category: 40,
  sub: 40,
  tags: 80,
  intro: 300,
  status: 12,
  link: 500,
  cover: 500,
  maxItemsPerPage: 500,
  maxListItems: 100,
};

/** 「12.3万」「1.2亿」「8,900」→ 数字；解析不出返回 0 */
export function parseCount(raw: string | number | null | undefined): number {
  const text = String(raw ?? '').replace(/,/g, '');
  const m = text.match(/([\d.]+)\s*(亿|万)?/);
  if (!m) return 0;
  const n = Number(m[1]);
  if (!Number.isFinite(n)) return 0;
  const unit = m[2] === '亿' ? 1e8 : m[2] === '万' ? 1e4 : 1;
  return Math.round(n * unit);
}

function clampText(value: unknown, max: number): string {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

// ---------- 正则安全（规则来自 admin，半可信；挡掉灾难回溯的写法） ----------

const MAX_REGEX_SOURCE = 200;

export function compileRuleRegex(source: string): RegExp | null {
  const trimmed = source.trim();
  if (!trimmed || trimmed.length > MAX_REGEX_SOURCE) return null;
  // 高危结构：量词直接套量词/组（(a+)+、(a|b)*b 回溯爆炸的典型形状）
  if (/([+*]\??\)|\{\d+(,\d*)?\}\??\))\s*[+*{]/.test(trimmed)) return null;
  try {
    return new RegExp(trimmed, 'u');
  } catch {
    try {
      return new RegExp(trimmed);
    } catch {
      return null;
    }
  }
}

/** 提取字段的 DSL 后缀：`expr##regex` → [expr, regex] */
function splitRegex(expr: string): { expr: string; regex: RegExp | null } {
  const idx = expr.indexOf('##');
  if (idx < 0) return { expr, regex: null };
  return { expr: expr.slice(0, idx), regex: compileRuleRegex(expr.slice(idx + 2)) };
}

// ---------- URL 模板 ----------

/**
 * 用规则参数填充 URL 模板。参数值必须是规则 params 里声明过的 option value
 * （界面下拉出来的，天然防注入）；没填的参数回退到第一个选项值——路径型模板
 * （起点月份「当月」）的第一选项本来就是空串，接口型模板（七猫 男生/日榜）
 * 的第一选项是接口要求的默认值。{{page}}/{{offset}} 由翻页逻辑经 extra 填。
 */
export function buildListUrl(list: RankList, params: Record<string, string>, extra: Record<string, string> = {}): string {
  const declared = new Set<string>();
  const defaults = new Map<string, string>();
  for (const p of list.params || []) {
    if (p.options[0]) defaults.set(p.key, p.options[0].value);
    for (const o of p.options) declared.add(`${p.key}=${o.value}`);
  }
  const template = list.url;
  return template.replace(/\{\{(\w+)\}\}/g, (_, key: string) => {
    if (key in extra) return extra[key];
    const picked = params[key];
    const value = picked !== undefined && picked !== '' ? picked : defaults.get(key) ?? '';
    if (value === '') return '';
    // 规则声明过的选项值原样进 URL（规则作者写的路径片段，如 202610/）；
    // 没声明过的值只在长得像安全路径片段时放行，否则丢弃
    if (declared.has(`${key}=${value}`)) return value;
    return /^[\w.\/=-]{0,60}$/.test(value) ? value : '';
  });
}

/** 校验最终请求地址的主机在规则推导的允许集合内（平台 host 及其子域） */
export function isHostAllowed(url: string, baseUrl: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    const base = new URL(baseUrl).hostname.toLowerCase();
    return host === base || host.endsWith(`.${base}`);
  } catch {
    return false;
  }
}

/** 主机的可注册父域（约等于最后两段；qimao.com 之于 api-www.qimao.com） */
function parentDomain(host: string): string {
  const parts = host.split('.');
  return parts.length <= 2 ? host : parts.slice(-2).join('.');
}

/**
 * 规则级主机白名单：平台主页、每个榜单页/接口、详情模板里写明的主机，加上
 * 它们所在站点（父域）的子域名——七猫接口在 api-www.qimao.com、详情页常在同
 * 站其它子域上，单看 base_url 会误拒。模板里 {{占位}} 之后的部分不参与推导。
 */
export function ruleHostAllowed(
  url: string,
  rule: { baseUrl: string; lists: { url: string }[]; detail?: { url?: string } | null }
): boolean {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  const bases: string[] = [];
  const collect = (raw?: string) => {
    if (!raw) return;
    try {
      const parsed = new URL(raw.split('{{')[0]);
      if (parsed.hostname) bases.push(parsed.hostname.toLowerCase());
    } catch {
      // 模板残段不是完整地址，跳过
    }
  };
  collect(rule.baseUrl);
  for (const list of rule.lists) collect(list.url);
  collect(rule.detail?.url);
  if (!bases.length) return false;
  const parent = parentDomain(host);
  return bases.some((b) => b === host || parentDomain(b) === parent);
}

export function detailUrl(rule: DetailRule, link: string): string {
  const template = (rule.url || '').trim();
  return template ? template.split('{{url}}').join(link) : link;
}

// ---------- HTML 求值 ----------

type Node = cheerio.Cheerio<Element>;

function evalHtmlField($: cheerio.CheerioAPI, root: Node, spec: string, _baseUrl: string): string {
  // _baseUrl 预留：链接/封面的相对地址补全在外层统一做（absolutize）
  void _baseUrl;
  const { expr, regex } = splitRegex(spec);
  if (!expr) return '';
  const atMatch = expr.match(/^(.*?)@([\w-]+)$/);
  const selector = atMatch ? atMatch[1] : expr;
  const attr = atMatch ? atMatch[2] : null;
  if (!selector) return '';
  let found: Node;
  try {
    found = root.find(selector);
  } catch {
    return '';
  }
  if (found.length === 0) return '';
  const first = found.eq(0);
  const raw = attr ? first.attr(attr) || '' : first.text();
  const value = raw.trim();
  if (!regex) return value;
  const m = value.match(regex);
  return m ? (m[1] ?? m[0]).trim() : '';
}

function absolutize(url: string, baseUrl: string): string {
  if (!url || /^https?:\/\//i.test(url)) return url;
  try {
    return new URL(url, baseUrl).href;
  } catch {
    return url;
  }
}

/** 榜单页 HTML → 书目（名次按页面顺序从 1 起；书名取不到的条目跳过） */
export function parseHtmlList(html: string, rule: ItemRule, baseUrl: string): RankBook[] {
  if (!rule.item) return [];
  let $: cheerio.CheerioAPI;
  try {
    $ = cheerio.load(html);
  } catch {
    throw new RankScanError('PARSE_FAILED', '页面解析失败：返回内容不是有效 HTML');
  }
  let roots: Node;
  try {
    // 无 scope 时从文档根找（$.root() 是 Document，不是 Element，这里只做 find）
    roots = (rule.scope ? $(rule.scope) : ($.root() as unknown as Node)).find(rule.item);
  } catch {
    return [];
  }
  const books: RankBook[] = [];
  roots.each((_, el) => {
    if (books.length >= LIMITS.maxItemsPerPage) return false;
    const node = $(el);
    const title = clampText(evalHtmlField($, node, rule.name || '', baseUrl), LIMITS.title);
    if (!title) return;
    const link = absolutize(evalHtmlField($, node, rule.link || '', baseUrl).split('{{')[0], baseUrl);
    const book: RankBook = {
      rank: books.length + 1,
      title,
      author: clampText(evalHtmlField($, node, rule.author || '', baseUrl), LIMITS.author),
      category: clampText(evalHtmlField($, node, rule.category || '', baseUrl), LIMITS.category),
      sub: clampText(evalHtmlField($, node, rule.sub || '', baseUrl), LIMITS.sub),
      words: parseCount(evalHtmlField($, node, rule.words || '', baseUrl)),
      votes: parseCount(evalHtmlField($, node, rule.heat || '', baseUrl)),
      tags: clampText(evalHtmlField($, node, rule.tags || '', baseUrl), LIMITS.tags),
      intro: clampText(evalHtmlField($, node, rule.intro || '', baseUrl), LIMITS.intro),
      cover: absolutize(clampText(evalHtmlField($, node, rule.cover || '', baseUrl), LIMITS.cover), baseUrl),
      status: clampText(evalHtmlField($, node, rule.status || '', baseUrl), LIMITS.status),
      link: clampText(link, LIMITS.link),
    };
    if (rule.statusMap) book.status = rule.statusMap[book.status] ?? book.status;
    books.push(book);
    return undefined;
  });
  return books;
}

// ---------- JSON 求值 ----------

function pickPath(obj: unknown, path: string): unknown {
  if (!path) return undefined;
  return path.split('.').reduce<unknown>((acc, key) => {
    if (acc === null || acc === undefined) return undefined;
    if (Array.isArray(acc)) {
      const idx = Number(key);
      return Number.isInteger(idx) ? acc[idx] : undefined;
    }
    if (typeof acc === 'object') return (acc as Record<string, unknown>)[key];
    return undefined;
  }, obj);
}

/** 求值一条 JSON 字段 DSL：点路径 / {{模板}} / 字段##正则 */
function evalJsonField(entry: Record<string, unknown>, spec: string): string {
  const { expr, regex } = splitRegex(spec);
  if (!expr) return '';
  let value: unknown;
  if (expr.includes('{{')) {
    value = expr.replace(/\{\{([\w.]+)\}\}/g, (_, path: string) => {
      const v = pickPath(entry, path);
      return v === null || v === undefined ? '' : String(v);
    });
  } else {
    value = pickPath(entry, expr);
  }
  const text = value === null || value === undefined ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);
  if (!regex) return text.trim();
  const m = text.match(regex);
  return m ? (m[1] ?? m[0]).trim() : '';
}

/** JSON 接口响应 → 书目（baseUrl 用于把相对链接补全成绝对地址） */
export function parseJsonList(payload: unknown, rule: ItemRule, baseUrl = ''): RankBook[] {
  const rows = pickPath(payload, rule.item);
  if (!Array.isArray(rows)) return [];
  const books: RankBook[] = [];
  for (const row of rows) {
    if (books.length >= LIMITS.maxItemsPerPage) break;
    if (row === null || typeof row !== 'object') continue;
    const entry = row as Record<string, unknown>;
    const title = clampText(evalJsonField(entry, rule.name || ''), LIMITS.title);
    if (!title) continue;
    const link = absolutize(evalJsonField(entry, rule.link || ''), baseUrl);
    const book: RankBook = {
      rank: books.length + 1,
      title,
      author: clampText(evalJsonField(entry, rule.author || ''), LIMITS.author),
      category: clampText(evalJsonField(entry, rule.category || ''), LIMITS.category),
      sub: clampText(evalJsonField(entry, rule.sub || ''), LIMITS.sub),
      words: parseCount(evalJsonField(entry, rule.words || '')),
      votes: parseCount(evalJsonField(entry, rule.heat || '')),
      tags: clampText(
        evalJsonField(entry, rule.tags || '')
          .split(/[,，、;；\s]+/)
          .filter(Boolean)
          .slice(0, 10)
          .join('、'),
        LIMITS.tags
      ),
      intro: clampText(evalJsonField(entry, rule.intro || ''), LIMITS.intro),
      cover: absolutize(clampText(evalJsonField(entry, rule.cover || ''), LIMITS.cover), baseUrl),
      status: clampText(evalJsonField(entry, rule.status || ''), LIMITS.status),
      link: clampText(link, LIMITS.link),
    };
    if (rule.statusMap) {
      const rawStatus = evalJsonField(entry, rule.status || '');
      book.status = rule.statusMap[rawStatus] ?? book.status;
    }
    books.push(book);
  }
  return books;
}

// ---------- 详情补全 ----------

/** 详情页（HTML）补全：有值的字段才合并进原条目 */
export function parseDetail(html: string, rule: DetailRule, baseUrl: string): Partial<RankBook> {
  let $: cheerio.CheerioAPI;
  try {
    $ = cheerio.load(html);
  } catch {
    return {};
  }
  const root = $.root() as unknown as Node;
  const patch: Partial<RankBook> = {};
  const assign = (field: keyof RankBook, value: string) => {
    if (value) (patch as Record<string, unknown>)[field] = value;
  };
  assign('author', clampText(evalHtmlField($, root, rule.author || '', baseUrl), LIMITS.author));
  assign('category', clampText(evalHtmlField($, root, rule.category || '', baseUrl), LIMITS.category));
  assign('sub', clampText(evalHtmlField($, root, rule.sub || '', baseUrl), LIMITS.sub));
  const tags = clampText(evalHtmlField($, root, rule.tags || '', baseUrl), LIMITS.tags);
  if (tags) patch.tags = tags;
  const words = evalHtmlField($, root, rule.words || '', baseUrl);
  if (words) patch.words = parseCount(words);
  const heat = evalHtmlField($, root, rule.heat || '', baseUrl);
  if (heat) patch.votes = parseCount(heat);
  assign('intro', clampText(evalHtmlField($, root, rule.intro || '', baseUrl), LIMITS.intro));
  assign('status', clampText(evalHtmlField($, root, rule.status || '', baseUrl), LIMITS.status));
  const cover = absolutize(clampText(evalHtmlField($, root, rule.cover || '', baseUrl), LIMITS.cover), baseUrl);
  if (cover && /^https?:\/\//i.test(cover)) patch.cover = cover;
  return patch;
}

// ---------- 规则校验（admin 保存前） ----------

const MAX_LISTS = 30;
const MAX_PARAMS = 6;
const MAX_OPTIONS = 100;

export interface RuleValidationIssue {
  path: string;
  message: string;
}

/** 校验平台规则 JSON 的结构；返回问题列表（空 = 通过）。宽松校验：结构对得上就能存 */
export function validateRuleJson(input: {
  item?: unknown;
  detail?: unknown;
  lists?: unknown;
}): { item: ItemRule | null; detail: DetailRule | null; lists: RankList[]; issues: RuleValidationIssue[] } {
  const issues: RuleValidationIssue[] = [];

  let item: ItemRule | null = null;
  if (input.item !== undefined && input.item !== null && input.item !== '') {
    if (typeof input.item !== 'object') issues.push({ path: 'item', message: '条目规则必须是对象' });
    else {
      const raw = input.item as Record<string, unknown>;
      if (!raw.item || typeof raw.item !== 'string') issues.push({ path: 'item.item', message: '缺少容器选择器 item' });
      else if (!raw.name || typeof raw.name !== 'string') issues.push({ path: 'item.name', message: '缺少书名字段 name' });
      item = raw as unknown as ItemRule;
    }
  }

  let detail: DetailRule | null = null;
  if (input.detail !== undefined && input.detail !== null && input.detail !== '') {
    if (typeof input.detail !== 'object') issues.push({ path: 'detail', message: '详情规则必须是对象' });
    else detail = input.detail as DetailRule;
  }

  const lists: RankList[] = [];
  if (input.lists !== undefined) {
    if (!Array.isArray(input.lists)) {
      issues.push({ path: 'lists', message: '榜单必须是数组' });
    } else {
      if (input.lists.length > MAX_LISTS) {
        issues.push({ path: 'lists', message: `榜单最多 ${MAX_LISTS} 个` });
      }
      for (const [i, raw] of input.lists.slice(0, MAX_LISTS).entries()) {
        const list = raw as Partial<RankList>;
        const at = `lists[${i}]`;
        if (!list.id || !/^[\w-]{1,40}$/.test(String(list.id))) {
          issues.push({ path: `${at}.id`, message: '榜单 id 必填（字母/数字/-，≤40 字）' });
        }
        if (!list.name || typeof list.name !== 'string') {
          issues.push({ path: `${at}.name`, message: '榜单名称必填' });
        }
        if (!list.url || typeof list.url !== 'string' || !/^https?:\/\//.test(list.url)) {
          issues.push({ path: `${at}.url`, message: '榜单地址必须以 http(s):// 开头' });
        }
        if (issues.some((x) => x.path.startsWith(at))) continue;
        const params: RankParam[] = Array.isArray(list.params)
          ? list.params.slice(0, MAX_PARAMS).map((p) => ({
              key: String(p?.key || '').slice(0, 40),
              label: String(p?.label || '').slice(0, 20),
              options: Array.isArray(p?.options) ? p.options.slice(0, MAX_OPTIONS).map((o) => ({ label: String(o?.label || '').slice(0, 20), value: String(o?.value ?? '').slice(0, 60) })) : [],
            }))
          : [];
        lists.push({
          id: String(list.id),
          name: String(list.name).slice(0, 40),
          url: String(list.url),
          heatLabel: String(list.heatLabel || '').slice(0, 12),
          note: String(list.note || '').slice(0, 120),
          pages: Math.max(0, Math.min(5, Math.round(Number(list.pages) || 0))),
          params,
          format: list.format === 'json' ? 'json' : 'html',
          pageSize: Math.max(1, Math.min(100, Math.round(Number(list.pageSize) || 0)) || 20),
          item: (list.item && typeof list.item === 'object' ? list.item : undefined) as ItemRule | undefined,
          enabled: list.enabled !== false,
        });
      }
    }
  }

  return { item, detail, lists, issues };
}
