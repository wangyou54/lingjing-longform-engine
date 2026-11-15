/**
 * 热榜风向 · 取榜流水线。
 *
 * 规则 → 抓榜单页（按规则翻页、去重、限速抖动、失败冷却）→ 解析 →
 * （可选）逐本补详情（并发 3、连败 5 本熔断）→ 出结果。
 * 全程尊重传入的 AbortSignal：界面点停止/浏览器断开即刻收手。
 */

import { buildListUrl, detailUrl, parseDetail, parseHtmlList, parseJsonList, ruleHostAllowed } from './engine';
import { looksLikeChallenge, safeFetch, SafeFetchError } from './safe-fetch';
import { browserFetchHtml, BrowserUnavailableError } from './browser-fetch';
import { decodePuaBooks } from './pua';
import { RankScanError } from './types';
import type { DetailRule, ItemRule, RankBook, RankList, RankRule } from './types';

const MAX_LIST_ITEMS = 100;
const DETAIL_CONCURRENCY = 3;
const DEFAULT_DETAIL_LIMIT = 30;
const MAX_DETAIL_LIMIT = 50;
const DETAIL_FAIL_BREAK = 5;
const PAGE_DELAY_BASE_MS = 450;
const PAGE_DELAY_JITTER_MS = 350;
const DETAIL_STAGGER_MS = 200;

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(new RankScanError('FETCH_FAILED', '已停止', false));
      },
      { once: true }
    );
  });

function hashString(text: string): number {
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) | 0;
  return Math.abs(hash);
}

/** 页间隔：450ms 起步 + 按地址哈希的固定抖动（同一地址每次一致，礼貌且可预期） */
export function pageDelayMs(url: string): number {
  return PAGE_DELAY_BASE_MS + (hashString(url) % PAGE_DELAY_JITTER_MS);
}

function toBookKey(b: { title: string; author: string; link?: string }): string {
  return (b.link || '').trim() || `${(b.title || '').trim()}|${(b.author || '').trim()}`;
}

export interface CrawlOptions {
  params?: Record<string, string>;
  limit?: number;
  signal?: AbortSignal;
  onProgress?: (text: string) => void;
}

export interface CrawlOutcome {
  books: RankBook[];
  listUrl: string;
  /** 详情补全是否中断（连败熔断/停止）：结果可用但标 incomplete */
  incomplete: boolean;
}

/** 参数校验：只接受规则 params 声明过的 option 值 */
function sanitizeParams(list: RankList, params: Record<string, string> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!params) return out;
  for (const p of list.params || []) {
    const value = params[p.key];
    if (value === undefined || value === '') continue;
    if (p.options.some((o) => o.value === value)) out[p.key] = value;
  }
  return out;
}

function ruleOf(list: RankList, platform: ItemRule | null): ItemRule {
  const rule = list.item || platform;
  if (!rule || !rule.name) {
    throw new RankScanError('RULE_INVALID', `榜单「${list.name}」缺条目解析规则`);
  }
  return rule;
}

/** 抓一个榜单：翻页 + 解析 + 详情补全。抛 RankScanError */
export async function crawlRankList(rule: RankRule, list: RankList, opts: CrawlOptions = {}): Promise<CrawlOutcome> {
  const params = sanitizeParams(list, opts.params);
  const limit = Math.max(5, Math.min(MAX_LIST_ITEMS, Math.round(opts.limit || 30)));
  const itemRule = ruleOf(list, rule.item);
  const isJson = list.format === 'json';
  const baseUrl = rule.baseUrl || new URL(list.url).origin;
  const pages = Math.max(0, Math.min(5, Math.round(list.pages || 0)));
  const totalPages = Math.max(1, pages);
  const pageSize = Math.max(1, Math.min(100, Math.round(list.pageSize || 20)));
  const seen = new Set<string>();
  const books: RankBook[] = [];
  let firstUrl = '';
  let firstPageHtml = '';

  for (let page = 1; page <= totalPages; page++) {
    const url = isJson
      ? buildListUrl(list, params, { page: String(page), offset: String((page - 1) * pageSize) })
      : buildListUrl(list, params, { page: String(page) });
    if (!ruleHostAllowed(url, rule)) {
      throw new RankScanError('FORBIDDEN_ADDRESS', `榜单地址不在平台允许的域内：${new URL(url).hostname}`);
    }
    opts.onProgress?.(`抓取榜单页 ${page}/${totalPages}…`);

    // 先走安全抓取；撞到验证页时降级到系统 Edge 真浏览器（probe.js 自然执行，非绕过）
    let text: string;
    try {
      const fetched = await safeFetch(url, { ua: rule.ua, charset: rule.charset, signal: opts.signal });
      text = fetched.text;
    } catch (e) {
      throw translateFetchError(e, page === 1);
    }
    if (looksLikeChallenge(text)) {
      opts.onProgress?.('站点出验证页，改用系统 Edge 真浏览器抓取…');
      try {
        const res = await browserFetchHtml(url, { allowedOrigin: new URL(url).origin, timeoutMs: 30000, signal: opts.signal });
        text = res.text;
      } catch (e) {
        if (e instanceof BrowserUnavailableError) {
          throw new RankScanError('SITE_CHALLENGE', `站点要求访问验证（真浏览器降级不可用：${e.message}）`, true);
        }
        if (opts.signal?.aborted) throw new RankScanError('FETCH_FAILED', '已停止', false);
        throw new RankScanError('SITE_CHALLENGE', '站点要求访问验证，过一阵再试', true);
      }
      if (looksLikeChallenge(text)) {
        throw new RankScanError('SITE_CHALLENGE', '真浏览器后仍是验证页：这个网络被站点盯得很紧，过一阵再试', true);
      }
    }
    if (!firstUrl) {
      firstUrl = url;
      firstPageHtml = text;
    }

    let parsed: RankBook[];
    try {
      if (isJson) {
        parsed = parseJsonList(JSON.parse(text), itemRule, baseUrl);
      } else {
        parsed = parseHtmlList(text, itemRule, baseUrl);
      }
    } catch (e) {
      if (e instanceof RankScanError) throw e;
      throw new RankScanError('PARSE_FAILED', '解析榜单失败：规则或页面格式不对');
    }

    if (parsed.length === 0) {
      if (page === 1) throw new RankScanError('LIST_EMPTY', '没解析到书目：站点可能改版了，稍后重试或先「重置为内置规则」', true);
      break;
    }
    for (const b of parsed) {
      if (books.length >= limit) break;
      const key = toBookKey(b);
      if (seen.has(key)) continue;
      seen.add(key);
      b.rank = books.length + 1;
      books.push(b);
    }
    if (books.length >= limit) break;
    if (page < totalPages) await sleep(pageDelayMs(url), opts.signal);
  }

  if (books.length === 0) throw new RankScanError('LIST_EMPTY', '没解析到书目：站点可能改版了', true);

  // 详情补全（可选）：并发 3，头一批按序错开；连败 5 本熔断
  const detailRule = rule.detail;
  let incomplete = false;
  if (detailRule && hasDetailFields(detailRule)) {
    const detailLimit = Math.min(Math.max(0, Math.round(Number(detailRule.limit) || DEFAULT_DETAIL_LIMIT)), MAX_DETAIL_LIMIT, books.length);
    opts.onProgress?.(`补全详情 0/${detailLimit}…`);
    let done = 0;
    let failStreak = 0;
    let nextIndex = 0;
    const aborted = () => incomplete;

    const worker = async () => {
      for (;;) {
        if (failStreak >= DETAIL_FAIL_BREAK || aborted()) return;
        const index = nextIndex++;
        if (index >= detailLimit) return;
        const book = books[index];
        const url = detailUrl(detailRule, book.link);
        if (!url || !ruleHostAllowed(url, rule)) return;
        if (index >= DETAIL_CONCURRENCY) await sleep(DETAIL_STAGGER_MS, opts.signal).catch(() => undefined);
        try {
          const res = await safeFetch(url, { ua: rule.ua, charset: rule.charset, signal: opts.signal });
          if (looksLikeChallenge(res.text)) {
            failStreak = DETAIL_FAIL_BREAK;
            return;
          }
          const patch = parseDetail(res.text, detailRule, baseUrl);
          Object.assign(book, patch, { rank: book.rank });
          failStreak = 0;
        } catch (e) {
          if (opts.signal?.aborted) {
            incomplete = true;
            return;
          }
          failStreak += 1;
          if (e instanceof SafeFetchError && e.kind === 'challenge') failStreak = DETAIL_FAIL_BREAK;
        } finally {
          done += 1;
          opts.onProgress?.(`补全详情 ${done}/${detailLimit}…`);
        }
      }
    };
    await Promise.all(Array.from({ length: DETAIL_CONCURRENCY }, () => worker()));
    if (failStreak >= DETAIL_FAIL_BREAK) incomplete = true;
  }

  // PUA 加密字解码（番茄等站点）：失败优雅降级，原样返回
  if (hasPuaText(books)) {
    await decodePuaBooks(rule, books, {
      pageHtml: isJson ? undefined : firstPageHtml,
      onProgress: opts.onProgress,
    });
  }

  return { books, listUrl: firstUrl, incomplete };
}

function hasPuaText(books: RankBook[]): boolean {
  for (const b of books) {
    if (
      (b.title && /[\uE000-\uF8FF]/.test(b.title)) ||
      (b.author && /[\uE000-\uF8FF]/.test(b.author)) ||
      (b.intro && /[\uE000-\uF8FF]/.test(b.intro))
    ) {
      return true;
    }
  }
  return false;
}

function hasDetailFields(rule: DetailRule): boolean {
  return ['name', 'author', 'category', 'sub', 'tags', 'words', 'status', 'intro', 'heat', 'cover'].some(
    (f) => (rule as unknown as Record<string, unknown>)[f]
  );
}

function translateFetchError(e: unknown, isFirstPage: boolean): RankScanError {
  if (e instanceof RankScanError) return e;
  if (e instanceof SafeFetchError) {
    if (e.kind === 'challenge') return new RankScanError('SITE_CHALLENGE', '站点要求访问验证，过一阵再试', true);
    if (e.kind === 'forbidden') return new RankScanError('FORBIDDEN_ADDRESS', e.message, false);
    return new RankScanError('FETCH_FAILED', `${e.message}${isFirstPage ? '；稍后可重试' : ''}`, true);
  }
  return new RankScanError('FETCH_FAILED', String((e as Error)?.message || '抓取失败'), true);
}
