/**
 * 热榜风向 · 真浏览器抓取（站点验证页的降级路线，照 novel-scope-api 的做法）。
 *
 * 起点等站点对数据中心 IP 返回 202 + probe.js 验证页。这不是代码问题而是 IP
 * 信誉问题，普通 HTTP 重试永远过不去。真浏览器（系统 Edge）加载页面时 probe.js
 * 正常执行、验证自然通过——用的是站点自己的验证流程，不破解、不伪造。
 *
 * 两级尝试：headless（服务端可用）→ 仍被拦且有显示器时升级有头（本机/桌面部署）。
 * headless 的 UA 带 HeadlessEdge 标记会被 WAF 识别，所以统一覆盖成真实 Edge UA。
 * 依赖 playwright-core + 系统 Edge（channel: 'msedge'，不另下浏览器）。
 * Edge 不存在/启动失败时抛 BrowserUnavailableError，调用方回落到原行为。
 */

import { chromium, type Browser, type BrowserContext } from 'playwright-core';

export class BrowserUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BrowserUnavailableError';
  }
}

export class ChallengePersistError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ChallengePersistError';
  }
}

const ACCESS_CONTROL_STATUSES = new Set([401, 403, 429]);

let headlessBrowser: Browser | null = null;
let headlessLaunching: Promise<Browser> | null = null;
let headedBrowser: Browser | null = null;
let headedLaunching: Promise<Browser> | null = null;
let active = 0;
const MAX_ACTIVE = 3;

async function launchBrowser(headed: boolean): Promise<Browser> {
  return chromium.launch({
    channel: 'msedge',
    headless: !headed,
    args: ['--disable-blink-features=AutomationControlled'],
  });
}

async function getBrowser(headed: boolean): Promise<Browser> {
  const cached = headed ? headedBrowser : headlessBrowser;
  if (cached?.isConnected()) return cached;
  const pending = headed ? headedLaunching : headlessLaunching;
  if (pending) return pending;
  const launching = launchBrowser(headed).then(
    (b) => {
      if (headed) headedBrowser = b;
      else headlessBrowser = b;
      return b;
    },
    (e) => {
      if (headed) headedLaunching = null;
      else headlessLaunching = null;
      throw new BrowserUnavailableError(`无法启动系统 Edge${headed ? '（有头）' : ''}：${String((e as Error)?.message || e).slice(0, 160)}`);
    }
  );
  if (headed) headedLaunching = launching;
  else headlessLaunching = launching;
  return launching;
}

/** 真实 Edge UA（headless 的 UA 带 HeadlessEdge 标记，会被 WAF 认出） */
function realEdgeUa(version: string): string {
  const v = version.match(/\d+\.\d+\.\d+\.\d+/)?.[0] || '150.0.0.0';
  return `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${v} Safari/537.36 Edg/${v}`;
}

const CHALLENGE_RE = /probe\.js|challenge-platform|cf_chl_|aliyun waf|请开启 JavaScript|访问验证/i;

function looksLikeChallengePage(html: string): boolean {
  const head = html.slice(0, 8000);
  const title = html.match(/<title[^>]*>([\s\S]{0,200}?)<\/title>/i)?.[1]?.toLowerCase() || '';
  if (title.includes('just a moment') || title.includes('验证') || title.includes('access denied')) return true;
  return CHALLENGE_RE.test(head);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function attemptWithBrowser(
  b: Browser,
  url: string,
  opts: { timeoutMs?: number; signal?: AbortSignal; allowedOrigin: string }
): Promise<string> {
  const context = await b.newContext({
    locale: 'zh-CN',
    viewport: { width: 1920, height: 1080 },
    userAgent: realEdgeUa(b.version()),
  });
  try {
    const page = await context.newPage();
    await page.goto(url, { timeout: opts.timeoutMs || 30000, waitUntil: 'load' });

    // probe.js 种 cookie 后通常自行重载；轮询等验证放行，最多等满超时。
    // 跳转链进行中 page.content() 会抛「page is navigating」，容错重试。
    const deadline = Date.now() + Math.min(opts.timeoutMs || 30000, 25000);
    let html = '';
    let navigated = false;
    const readContent = async (): Promise<string | null> => {
      try {
        return await page.content();
      } catch {
        // 正在导航：等下一轮
        try {
          await page.waitForNavigation({ timeout: 1500 }).catch(() => undefined);
        } catch {
          // 超时即继续
        }
        return null;
      }
    };
    for (;;) {
      const c = await readContent();
      if (c !== null) {
        html = c;
        if (!looksLikeChallengePage(html) && (navigated || html.length > 2000)) break;
        if (looksLikeChallengePage(html)) navigated = true;
      }
      if (Date.now() >= deadline) break;
      await sleep(700);
      // 有的验证流程需要一次显式重载才放行（只触发一次）
      if (navigated && Date.now() < deadline) {
        navigated = false;
        await page.reload({ waitUntil: 'load', timeout: 15000 }).catch(() => undefined);
      }
    }

    const finalUrl = page.url();
    if (new URL(finalUrl).origin !== opts.allowedOrigin) {
      throw new BrowserUnavailableError(`页面跳转到了非允许的域：${new URL(finalUrl).hostname}`);
    }
    return html;
  } finally {
    await context.close().catch(() => undefined);
  }
}

export interface BrowserFetchOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
  /** 跳转后只允许落在这个 origin（SSRF 纪律，与 safe-fetch 同口径） */
  allowedOrigin?: string;
}

export interface BrowserFetchResult {
  text: string;
  finalUrl: string;
  /** 本次用了有头模式（有显示器环境才可能） */
  headed: boolean;
}

/** 用系统 Edge 抓一个页面：验证页会被浏览器自身的流程放行 */
export async function browserFetchHtml(url: string, opts: BrowserFetchOptions = {}): Promise<BrowserFetchResult> {
  const allowedOrigin = opts.allowedOrigin ? new URL(opts.allowedOrigin).origin : new URL(url).origin;
  const runOpts = { timeoutMs: opts.timeoutMs, signal: opts.signal, allowedOrigin };

  // 并发闸：最多 MAX_ACTIVE 个页面同时开着
  while (active >= MAX_ACTIVE) {
    if (opts.signal?.aborted) throw new Error('已停止');
    await sleep(150);
  }
  active += 1;
  try {
    // 第一级：headless（服务端可用）
    const b1 = await getBrowser(false);
    const text1 = await attemptWithBrowser(b1, url, runOpts);
    if (!looksLikeChallengePage(text1)) return { text: text1, finalUrl: url, headed: false };

    // 第二级：有头（本机/桌面部署才有显示器；服务器上会启动失败并回落报错）
    try {
      const b2 = await getBrowser(true);
      const text2 = await attemptWithBrowser(b2, url, runOpts);
      if (!looksLikeChallengePage(text2)) return { text: text2, finalUrl: url, headed: true };
      throw new ChallengePersistError('真浏览器后仍是验证页');
    } catch (e) {
      if (e instanceof ChallengePersistError) throw e;
      throw new ChallengePersistError(`有头浏览器不可用：${String((e as Error)?.message || e).slice(0, 120)}`);
    }
  } catch (e) {
    if (e instanceof BrowserUnavailableError || e instanceof ChallengePersistError) throw e;
    throw new BrowserUnavailableError(String((e as Error)?.message || e).slice(0, 160));
  } finally {
    active -= 1;
  }
}

/** 关闭复用的浏览器（测试收尾用；生产进程常驻不主动关） */
export async function closeBrowser(): Promise<void> {
  for (const [slot, get] of [
    ['headless', () => headlessBrowser],
    ['headed', () => headedBrowser],
  ] as const) {
    const b = get();
    if (b) {
      if (slot === 'headless') headlessBrowser = null;
      else headedBrowser = null;
      await b.close().catch(() => undefined);
    }
  }
  headlessLaunching = null;
  headedLaunching = null;
}
