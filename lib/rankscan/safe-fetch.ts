/**
 * 热榜风向 · 安全抓取层。
 *
 * 规则给出的地址会拼上参数后真正发请求，这里做统一约束（照 WriterX Hermes
 * safe-fetch 的取舍，按本项目体量收敛）：
 * - 仅 http/https，主机经 DNS 解析后校验非内网/回环/链路本地（SSRF 防护）；
 * - 重定向逐跳校验（≤10 跳）；跳回本串已访问过的地址视为站点验证圈，立即停
 *   （「先种 cookie 再放行」的防护页不走死循环）；
 * - 单响应 8MB 渐进封顶、单请求 15s 超时；网络错/超时/5xx/429 重试 ≤3 次，
 *   尊重 Retry-After；
 * - gzip/deflate/br 按头 + 魔数解压；转码链：指定 charset → 页面声明 → utf-8；
 * - fetchImage 额外按文件头认图片格式，拒 SVG（可带脚本）。
 */

import { lookup } from 'node:dns/promises';
import { gunzipSync, inflateSync, brotliDecompressSync } from 'node:zlib';

export const DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
export const MOBILE_UA =
  'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36';

const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 15_000;
const MAX_REDIRECTS = 10;
const MAX_ATTEMPTS = 3;

export class SafeFetchError extends Error {
  /** challenge：站点防护验证页/验证圈；forbidden：地址不过公网校验；fetch：网络层失败 */
  kind: 'challenge' | 'forbidden' | 'fetch';
  status?: number;
  retryable: boolean;
  /** 429 时站点要求的等待毫秒数 */
  retryAfterMs: number;
  constructor(kind: 'challenge' | 'forbidden' | 'fetch', message: string, opts: { status?: number; retryable?: boolean; retryAfterMs?: number } = {}) {
    super(message);
    this.kind = kind;
    this.status = opts.status;
    this.retryable = opts.retryable ?? kind === 'fetch';
    this.retryAfterMs = opts.retryAfterMs ?? 0;
  }
}

const PRIVATE_V4 = [
  /^0\./, // 0.0.0.0/8
  /^10\./, // 10/8
  /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./, // 100.64/10（CGNAT）
  /^127\./, // loopback
  /^169\.254\./, // link-local（含云元数据 169.254.169.254）
  /^172\.(1[6-9]|2\d|3[01])\./, // 172.16/12
  /^192\.168\./, // 192.168/16
  /^192\.0\.0\./, // 192.0.0/24
  /^198\.1[89]\./, // 198.18/15（基准测试）
];

const PRIVATE_V6 = [
  '::1',
  '::',
];

/** 内网/保留地址判定（导出供测试与规则校验使用） */
export function isPrivateIp(ip: string): boolean {
  if (!ip) return true;
  if (ip.includes(':')) {
    const lower = ip.toLowerCase();
    if (PRIVATE_V6.includes(lower)) return true;
    // IPv6 映射的 IPv4 ::ffff:127.0.0.1
    const mapped = lower.match(/::ffff:(\d+\.\d+\.\d+\.\d+)/);
    if (mapped) return isPrivateV4(mapped[1]);
    if (lower.startsWith('fc') || lower.startsWith('fd')) return true; // fc00::/7
    if (lower.startsWith('fe8') || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb')) return true; // fe80::/10
    return false;
  }
  return isPrivateV4(ip);
}

function isPrivateV4(ip: string): boolean {
  return PRIVATE_V4.some((re) => re.test(ip));
}

/** 解析主机并校验解析出的每个地址都是公网 */
async function assertPublicHost(hostname: string): Promise<void> {
  if (/^\d+\.\d+\.\d+\.\d+$/.test(hostname)) {
    if (isPrivateIp(hostname)) throw new SafeFetchError('forbidden', `目标地址不允许：${hostname} 是内网/保留地址`);
    return;
  }
  if (hostname.includes(':')) {
    if (isPrivateIp(hostname)) throw new SafeFetchError('forbidden', '目标地址不允许：内网/保留 IPv6');
    return;
  }
  let addrs: { address: string }[];
  try {
    addrs = await lookup(hostname, { all: true, verbatim: true });
  } catch {
    throw new SafeFetchError('fetch', `域名解析失败：${hostname}`);
  }
  if (!addrs.length) throw new SafeFetchError('fetch', `域名解析失败：${hostname}`);
  for (const a of addrs) {
    if (isPrivateIp(a.address)) {
      throw new SafeFetchError('forbidden', `目标地址不允许：${hostname} 解析到内网/保留地址`);
    }
  }
}

function assertHttpUrl(url: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new SafeFetchError('forbidden', `地址不合法：${url.slice(0, 120)}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new SafeFetchError('forbidden', `只允许 http/https 协议：${parsed.protocol}`);
  }
  if (!parsed.hostname) throw new SafeFetchError('forbidden', '地址缺少主机名');
  return parsed;
}

/** 防护页特征：阿里云 WAF、起点 probe、Cloudflare 质询（照 WriterX 的窄口径，防误判正常页） */
const CHALLENGE_MARKS = [
  'challenge-platform/h/',
  'cf_chl_',
  'just a moment',
  'aliyun waf',
  'captcha',
  '/probe.js',
];

export function looksLikeChallenge(html: string): boolean {
  const head = html.slice(0, 8000).toLowerCase();
  const title = html.match(/<title[^>]*>([\s\S]{0,200}?)<\/title>/i)?.[1]?.toLowerCase() || '';
  if (title.includes('just a moment') || title.includes('验证') || title.includes('access denied')) return true;
  return CHALLENGE_MARKS.some((m) => head.includes(m));
}

function magicSniff(bytes: Uint8Array): string | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  if (bytes.length >= 3 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return 'image/gif';
  if (bytes.length >= 12 && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return 'image/webp';
  if (bytes.length >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d) return 'image/bmp';
  if (bytes.length >= 4 && bytes[0] === 0x00 && bytes[1] === 0x00 && bytes[2] === 0x01 && bytes[3] === 0x00) return 'image/x-icon';
  if (bytes.length >= 12 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) return 'image/avif';
  if (bytes.length >= 5 && bytes[0] === 0x1f && bytes[1] === 0x8b) return 'gzip';
  if (bytes.length >= 2 && bytes[0] === 0x78 && (bytes[1] === 0x01 || bytes[1] === 0x9c || bytes[1] === 0xda)) return 'deflate';
  return null;
}

function decompress(bytes: Buffer, contentEncoding: string): Buffer {
  const enc = (contentEncoding || '').toLowerCase();
  const sniffed = magicSniff(bytes);
  try {
    if (enc.includes('gzip') || sniffed === 'gzip') return gunzipSync(bytes);
    if (enc.includes('deflate') || sniffed === 'deflate') return inflateSync(bytes);
    if (enc.includes('br')) return brotliDecompressSync(bytes);
  } catch {
    // 解不开就按原文交回（有的站声明 gzip 实际没压）
  }
  return bytes;
}

/** 页面声明的 charset（<meta charset> / content-type），供转码链第二级 */
function declaredCharset(head: string, contentType: string): string | null {
  const fromCt = contentType.match(/charset\s*=\s*"?([\w-]+)"?/i)?.[1];
  const fromMeta = head.match(/<meta[^>]+charset\s*=\s*"?([\w-]+)"?/i)?.[1];
  return (fromCt || fromMeta || null);
}

function decodeText(bytes: Buffer, preferred: string): string {
  const head = bytes.subarray(0, 2048).toString('latin1');
  const candidates = [preferred, declaredCharset(head, ''), 'utf-8'];
  for (const cs of candidates) {
    if (!cs) continue;
    try {
      const dec = new TextDecoder(cs, { fatal: true });
      return dec.decode(bytes);
    } catch {
      // fatal 解码失败（编码不符或缺该 label）→ 换下一级
    }
  }
  // 最后一级非 fatal，替换坏字节
  try {
    return new TextDecoder(preferred || 'utf-8').decode(bytes);
  } catch {
    return bytes.toString('utf-8');
  }
}

export interface SafeFetchOptions {
  ua?: 'desktop' | 'mobile';
  /** 规则指定的编码（转码链第一优先） */
  charset?: string;
  accept?: string;
  timeoutMs?: number;
  maxBytes?: number;
  signal?: AbortSignal;
}

export interface SafeFetchResult {
  status: number;
  url: string;
  bytes: Buffer;
  text: string;
  contentType: string;
}

async function readBody(res: Response, maxBytes: number, signal?: AbortSignal): Promise<Buffer> {
  if (!res.body) return Buffer.alloc(0);
  const reader = res.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (signal?.aborted) {
      try {
        await reader.cancel();
      } catch {
        // 中断时取消读取即可
      }
      throw new SafeFetchError('fetch', '读取被中止');
    }
    total += value?.length || 0;
    if (total > maxBytes) {
      try {
        await reader.cancel();
      } catch {
        // 超限后取消读取
      }
      throw new SafeFetchError('fetch', `响应超过 ${Math.round(maxBytes / 1024 / 1024)}MB 上限`);
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

async function attempt(
  target: string,
  opts: Required<Pick<SafeFetchOptions, 'timeoutMs' | 'maxBytes'>> & SafeFetchOptions,
  visited: string[]
): Promise<SafeFetchResult> {
  const parsed = assertHttpUrl(target);
  if (visited.includes(target)) {
    throw new SafeFetchError('challenge', '站点在做访问验证（页面反复跳转），过一阵再试');
  }
  await assertPublicHost(parsed.hostname);

  const timeout = AbortSignal.timeout(opts.timeoutMs);
  const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
  let res: Response;
  try {
    res = await fetch(parsed.href, {
      redirect: 'manual',
      cache: 'no-store',
      signal,
      headers: {
        'user-agent': opts.ua === 'mobile' ? MOBILE_UA : DESKTOP_UA,
        accept: opts.accept || '*/*',
        'accept-language': 'zh-CN,zh;q=0.9',
      },
    });
  } catch (e) {
    if (opts.signal?.aborted) throw new SafeFetchError('fetch', '请求被中止');
    if ((e as Error).name === 'TimeoutError') throw new SafeFetchError('fetch', `请求超时（${Math.round(opts.timeoutMs / 1000)}s）：${parsed.hostname}`);
    throw new SafeFetchError('fetch', `网络错误：${(e as Error).message || parsed.hostname}`);
  }

  // 重定向：逐跳校验；跳回已访问地址 → 验证圈
  if (res.status >= 300 && res.status < 400) {
    const location = res.headers.get('location');
    if (!location) throw new SafeFetchError('fetch', `站点返回 ${res.status}（无跳转地址）`);
    const next = new URL(location, parsed).href;
    if (visited.length >= MAX_REDIRECTS) {
      throw new SafeFetchError('challenge', `跳转超过 ${MAX_REDIRECTS} 次：站点可能在做访问验证`);
    }
    return attempt(next, opts, [...visited, target]);
  }

  if (res.status === 429 || res.status >= 500) {
    throw new SafeFetchError('fetch', `站点返回 ${res.status}`, {
      status: res.status,
      retryAfterMs: res.status === 429 ? parseRetryAfter(res.headers.get('retry-after')) : 0,
    });
  }
  if (!res.ok) {
    throw new SafeFetchError('fetch', `站点返回 ${res.status}`, { status: res.status, retryable: false });
  }

  const bytes = await readBody(res, opts.maxBytes, opts.signal);
  const contentType = res.headers.get('content-type') || '';
  const text = decodeText(decompress(bytes, res.headers.get('content-encoding') || ''), opts.charset || 'utf-8');
  return { status: res.status, url: parsed.href, bytes, text, contentType };
}

function parseRetryAfter(header: string | null): number {
  if (!header) return 0;
  const sec = Number(header);
  if (Number.isFinite(sec) && sec >= 0 && sec <= 30) return sec * 1000;
  const date = Date.parse(header);
  if (Number.isFinite(date)) return Math.min(30_000, Math.max(0, date - Date.now()));
  return 0;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** 安全抓取：返回解压转码后的文本与原始字节。失败按 SafeFetchError 抛出 */
export async function safeFetch(url: string, opts: SafeFetchOptions = {}): Promise<SafeFetchResult> {
  const merged = { timeoutMs: opts.timeoutMs || FETCH_TIMEOUT_MS, maxBytes: opts.maxBytes || MAX_RESPONSE_BYTES, ...opts };
  let lastError: SafeFetchError | null = null;
  for (let attemptNo = 1; attemptNo <= MAX_ATTEMPTS; attemptNo++) {
    try {
      return await attempt(url, merged, []);
    } catch (e) {
      const err = e instanceof SafeFetchError ? e : new SafeFetchError('fetch', String((e as Error)?.message || e));
      lastError = err;
      // 只对网络层可重试错误重试；防护/内网/4xx 直接抛
      if (!err.retryable || err.kind !== 'fetch') throw err;
      if (attemptNo < MAX_ATTEMPTS) {
        const wait = Math.min(8000, err.retryAfterMs || attemptNo * 1500);
        await sleep(wait);
      }
    }
  }
  throw lastError || new SafeFetchError('fetch', '请求失败');
}

export interface SafeImage {
  bytes: Buffer;
  contentType: string;
}

const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/bmp', 'image/x-icon', 'image/avif']);

/** 抓图片：按文件头认格式，拒 SVG 与超限图 */
export async function safeFetchImage(url: string, opts: SafeFetchOptions = {}): Promise<SafeImage> {
  // 调用方可指定更小的上限；但最多放宽到文本抓取的 8MB，避免一次下载吃满内存
  const limit = Math.min(opts.maxBytes ?? MAX_IMAGE_BYTES, MAX_RESPONSE_BYTES);
  const res = await safeFetch(url, { ...opts, maxBytes: limit, accept: 'image/*,*/*;q=0.8' });
  const sniffed = magicSniff(res.bytes.subarray(0, 16));
  if (!sniffed || !IMAGE_TYPES.has(sniffed)) {
    throw new SafeFetchError('fetch', '返回的不是受支持的图片格式', { retryable: false });
  }
  return { bytes: res.bytes, contentType: sniffed };
}
