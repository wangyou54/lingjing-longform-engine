/**
 * 热榜风向 · PUA 加密字解码（纯 JS，照 Qbook 的像素匹配方案）。
 *
 * 番茄等站点用自定义字体把部分汉字/数字映射到 Unicode 私有区（PUA，U+E000–F8FF）：
 * 页面配上字体显示正常，抓下来却是"加密字"，搜索/统计/AI 材料全废。
 *
 * 解法：下载站点的混淆字体 + 参照字体（思源黑体），把每个 PUA 字形与两万多
 * 个候选字渲染成 48×48 位图逐一比对，像素差 <10% 即认定同一字符。映射缓存到
 * data/rankscan/pua-decoder.json（按字体地址分键），站点换字体（文件名变）自动重建。
 *
 * 失败一律优雅降级：解码器建不出来就原样返回加密字，绝不阻塞抓榜。
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import * as fontkitModule from 'fontkit';
import { safeFetch } from './safe-fetch';
import { dataDir } from '../data-paths';
import type { RankBook, RankRule } from './types';

// fontkit 是纯 ESM 包：webpack/tsx 的 CJS 互操作下 default 可能为空，做一次兼容取命名空间
const fontkit = ((fontkitModule as unknown as { default?: typeof fontkitModule }).default ?? fontkitModule) as typeof fontkitModule;

const OUT = 48;
const DIFF_LIMIT = OUT * OUT * 0.1; // 与 Qbook 同阈值：10% 像素差
const MAX_FONT_CANDIDATES = 3;

const DATA_DIR = path.join(dataDir(), 'rankscan');
const FONT_DIR = path.join(DATA_DIR, 'fonts');
const CACHE_FILE = path.join(DATA_DIR, 'pua-decoder.json');
// 参照字体：思源黑体简体 Normal（Adobe 开源；约 16MB，下载一次缓存到 data/）
// jsdelivr 主站在部分网络不可达，按可用性依次回退
const REF_FONT_URLS = [
  'https://fastly.jsdelivr.net/gh/adobe-fonts/source-han-sans@release/OTF/SimplifiedChinese/SourceHanSansSC-Normal.otf',
  'https://cdn.jsdelivr.net/gh/adobe-fonts/source-han-sans@release/OTF/SimplifiedChinese/SourceHanSansSC-Normal.otf',
  'https://gcore.jsdelivr.net/gh/adobe-fonts/source-han-sans@release/OTF/SimplifiedChinese/SourceHanSansSC-Normal.otf',
];
const REF_FONT_FILE = path.join(FONT_DIR, 'SourceHanSansSC-Normal.otf');

/** 参照字符范围（照 Qbook：CJK + 标点 + 全角 + 常用符号 + 数字字母） */
const REF_RANGES: [number, number][] = [
  [0x4e00, 0x9fff],
  [0x3400, 0x4dbf],
  [0x3000, 0x303f],
  [0xff00, 0xffef],
  [0x2000, 0x206f],
  [0xf900, 0xfaff],
  [0x0030, 0x0039],
  [0x0041, 0x005a],
  [0x0061, 0x007a],
];

export function isPua(cp: number | undefined): cp is number {
  return cp !== undefined && cp >= 0xe000 && cp <= 0xf8ff;
}

export function hasPua(text: string | undefined): boolean {
  if (!text) return false;
  for (const ch of text) if (isPua(ch.codePointAt(0))) return true;
  return false;
}

/** 收集书目文本字段里出现过的全部 PUA 码位 */
export function collectPuaCodepoints(books: RankBook[]): number[] {
  const set = new Set<number>();
  const feed = (s?: string) => {
    if (!s) return;
    for (const ch of s) {
      const cp = ch.codePointAt(0);
      if (isPua(cp)) set.add(cp);
    }
  };
  for (const b of books) {
    feed(b.title);
    feed(b.author);
    feed(b.category);
    feed(b.sub);
    feed(b.tags);
    feed(b.intro);
    feed(b.status);
  }
  return [...set].sort((a, b) => a - b);
}

/** 用映射表替换文本里的 PUA 字符（映射外的原样保留） */
export function decodeTextWithMap(text: string, map: Map<number, string>): string {
  let changed = false;
  const out: string[] = [];
  for (const ch of text) {
    const cp = ch.codePointAt(0);
    if (isPua(cp) && map.has(cp)) {
      out.push(map.get(cp)!);
      changed = true;
    } else {
      out.push(ch);
    }
  }
  return changed ? out.join('') : text;
}

// ---------- 字体 URL 发现 ----------

/** 从页面 HTML/CSS 提取混淆字体候选地址（番茄的 @font-face 内联在 rank 页里） */
export function extractFontUrls(html: string): string[] {
  const normalized = html.replace(/\\u002[Ff]/g, '/').replace(/\\"/g, '"');
  const urls = new Set<string>();
  // 只看 @font-face 块里的字体地址，避免抓到页面里无关资源
  for (const block of normalized.matchAll(/@font-face\s*\{[^}]*\}/g)) {
    for (const m of block[0].matchAll(/url\(([^)]+)\)/g)) {
      const raw = m[1].replace(/['"]/g, '').trim();
      if (/^https?:\/\/[^\s)]+\.(woff2?|ttf|otf)(\?|$)/i.test(raw)) urls.add(raw);
    }
  }
  return [...urls].slice(0, 8);
}

// ---------- 字形光栅化（纯 JS：贝塞尔展平 + 扫描线填充） ----------

interface PathCommand {
  command: string;
  args: number[];
}

function pathBBox(commands: PathCommand[]): [number, number, number, number] | null {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  let any = false;
  for (const cmd of commands) {
    for (let i = 0; i + 1 < cmd.args.length; i += 2) {
      const x = cmd.args[i], y = cmd.args[i + 1];
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      any = true;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  return any ? [minX, minY, maxX, maxY] : null;
}

/** 把字形路径渲染成 OUT×OUT 的二值位图（bbox 居中缩放，y 翻转）；空字形返回 null */
export function rasterizePath(commands: PathCommand[]): Uint8Array | null {
  const bbox = pathBBox(commands);
  if (!bbox) return null;
  const [minX, minY, maxX, maxY] = bbox;
  const w = maxX - minX, h = maxY - minY;
  if (w <= 0 || h <= 0) return null;
  const pad = OUT * 0.08;
  const scale = (OUT - pad * 2) / Math.max(w, h);
  const ox = (OUT - w * scale) / 2 - minX * scale;
  const oy = (OUT - h * scale) / 2 - minY * scale;
  const tx = (x: number) => x * scale + ox;
  const ty = (y: number) => OUT - (y * scale + oy);

  // 贝塞尔展平成折线
  const polylines: number[][] = [];
  let cur: number[] | null = null;
  let startX = 0, startY = 0, lastX = 0, lastY = 0;
  const push = (x: number, y: number) => {
    cur!.push(tx(x), ty(y));
    lastX = x;
    lastY = y;
  };
  for (const cmd of commands) {
    const a = cmd.args;
    switch (cmd.command) {
      case 'moveTo':
        if (cur && cur.length >= 4) polylines.push(cur);
        cur = [tx(a[0]), ty(a[1])];
        startX = a[0];
        startY = a[1];
        lastX = a[0];
        lastY = a[1];
        break;
      case 'lineTo':
        if (cur) push(a[0], a[1]);
        break;
      case 'quadraticCurveTo':
        if (cur) {
          for (let i = 1; i <= 10; i++) {
            const t = i / 10, u = 1 - t;
            push(u * u * lastX + 2 * u * t * a[0] + t * t * a[2], u * u * lastY + 2 * u * t * a[1] + t * t * a[3]);
          }
        }
        break;
      case 'bezierCurveTo':
        if (cur) {
          for (let i = 1; i <= 14; i++) {
            const t = i / 14, u = 1 - t;
            push(
              u * u * u * lastX + 3 * u * u * t * a[0] + 3 * u * t * t * a[2] + t * t * t * a[4],
              u * u * u * lastY + 3 * u * u * t * a[1] + 3 * u * t * t * a[3] + t * t * t * a[5]
            );
          }
        }
        break;
      case 'closePath':
        if (cur && cur.length >= 4) {
          cur.push(tx(startX), ty(startY));
          polylines.push(cur);
          cur = null;
        }
        break;
    }
  }
  if (cur && cur.length >= 4) polylines.push(cur);

  const edges: number[] = [];
  for (const pl of polylines) {
    for (let i = 0; i + 3 < pl.length; i += 2) edges.push(pl[i], pl[i + 1], pl[i + 2], pl[i + 3]);
  }
  if (!edges.length) return null;

  // 扫描线偶奇填充
  const out = new Uint8Array(OUT * OUT);
  for (let r = 0; r < OUT; r++) {
    const yc = r + 0.5;
    const xs: number[] = [];
    for (let e = 0; e + 3 < edges.length; e += 4) {
      const y1 = edges[e + 1], y2 = edges[e + 3];
      if (y1 === y2 || y1 <= yc === y2 <= yc) continue;
      const x1 = edges[e], x2 = edges[e + 2];
      xs.push(x1 + ((yc - y1) * (x2 - x1)) / (y2 - y1));
    }
    if (xs.length < 2) continue;
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const from = Math.max(0, Math.ceil(xs[k] - 0.5));
      const to = Math.min(OUT - 1, Math.floor(xs[k + 1] - 0.5));
      for (let c = from; c <= to; c++) out[r * OUT + c] = 1;
    }
  }
  return out;
}

function filledCount(bmp: Uint8Array): number {
  let n = 0;
  for (let i = 0; i < bmp.length; i++) n += bmp[i];
  return n;
}

/** 48×48 位图按行打包成 uint32（每行 2 个字），比对时逐字 XOR+popcount */
function packRows(bmp: Uint8Array): Uint32Array {
  const words = new Uint32Array(OUT * 2);
  for (let r = 0; r < OUT; r++) {
    let lo = 0, hi = 0;
    for (let c = 0; c < 32; c++) if (bmp[r * OUT + c]) lo |= 1 << c;
    for (let c = 32; c < OUT; c++) if (bmp[r * OUT + c]) hi |= 1 << (c - 32);
    words[r * 2] = lo;
    words[r * 2 + 1] = hi;
  }
  return words;
}

const POP = new Uint8Array(1 << 16);
for (let i = 1; i < POP.length; i++) POP[i] = POP[i >> 1] + (i & 1);

function diffBits(a: Uint32Array, b: Uint32Array): number {
  let d = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i] ^ b[i];
    d += POP[x & 0xffff] + POP[x >>> 16];
  }
  return d;
}

// ---------- cmap 查表 ----------
// fontkit 对 WOFF2 重组出的 cmap 不做预处理（glyphForCodePoint 恒返 .notdef），
// 这里自己解析 format 4 / format 12 原始分段表，兜住两种字体来源。

/** restructure 的 LazyArray 要 toArray() 才是普通数组 */
function asArray(v: unknown): number[] {
  if (Array.isArray(v)) return v as number[];
  const obj = v as { toArray?: () => number[]; get?: (i: number) => number; length?: number };
  if (obj && typeof obj.toArray === 'function') return obj.toArray();
  if (obj && typeof obj.get === 'function' && typeof obj.length === 'number') {
    const get = obj.get;
    return Array.from({ length: obj.length }, (_, i) => get(i));
  }
  return [];
}

function parseFormat4(raw: {
  segCount: number;
  startCode: unknown;
  endCode: unknown;
  idDelta: unknown;
  idRangeOffset: unknown;
  glyphIndexArray: unknown;
}): Map<number, number> {
  const startCode = asArray(raw.startCode);
  const endCode = asArray(raw.endCode);
  const idDelta = asArray(raw.idDelta);
  const idRangeOffset = asArray(raw.idRangeOffset);
  const glyphIndexArray = asArray(raw.glyphIndexArray);
  const map = new Map<number, number>();
  for (let i = 0; i < startCode.length; i++) {
    const start = startCode[i];
    const end = endCode[i];
    const delta = idDelta[i] | 0;
    const offset = idRangeOffset[i];
    if (start === 0xffff) continue;
    for (let cp = start; cp <= end && cp !== 0xffff; cp++) {
      let gid: number;
      if (offset === 0) {
        gid = (cp + delta) & 0xffff;
      } else {
        const idx = offset / 2 + (cp - start) + (i - startCode.length);
        const r = glyphIndexArray[idx];
        if (r === undefined) continue;
        gid = (r + delta) & 0xffff;
      }
      if (gid) map.set(cp, gid);
    }
  }
  return map;
}

function parseFormat12(raw: { groups?: unknown }): Map<number, number> {
  const map = new Map<number, number>();
  for (const g of asArray(raw.groups) as unknown as { startCharCode: number; endCharCode: number; glyphID: number }[]) {
    for (let cp = g.startCharCode; cp <= g.endCharCode && cp - g.startCharCode < 65536; cp++) {
      map.set(cp, g.glyphID + (cp - g.startCharCode));
    }
  }
  return map;
}

interface FontLike {
  glyphForCodePoint(cp: number): { id: number } | null | undefined;
  getGlyph(id: number): { path?: { commands?: unknown[] } } | null | undefined;
  cmap?: { tables?: { table?: unknown }[] };
}

/** 构建 cp → glyph id 查表：fontkit 原生优先，失败回退到原始分段表 */
function buildCmapIndex(font: unknown): (cp: number) => number {
  const f = font as FontLike;
  const rawMaps: Map<number, number>[] = [];
  try {
    for (const st of f.cmap?.tables ?? []) {
      const t = st?.table as Record<string, unknown> | undefined;
      if (!t) continue;
      if (Array.isArray(t.endCode) && Array.isArray(t.startCode)) {
        rawMaps.push(parseFormat4(t as never));
      } else if (Array.isArray(t.groups)) {
        rawMaps.push(parseFormat12(t as never));
      }
    }
  } catch {
    // 原生路径可用就不需要原始表
  }
  return (cp: number) => {
    try {
      const g = f.glyphForCodePoint(cp);
      if (g && g.id) return g.id;
    } catch {
      // 走原始表
    }
    for (const m of rawMaps) {
      const gid = m.get(cp);
      if (gid) return gid;
    }
    return 0;
  };
}

function glyphBitmap(font: unknown, cp: number, lookup: (cp: number) => number): Uint32Array | null {
  const f = font as FontLike;
  const gid = lookup(cp);
  if (!gid) return null;
  let glyph: { path?: { commands?: unknown[] } } | null | undefined = null;
  try {
    glyph = f.getGlyph(gid);
  } catch {
    return null;
  }
  const commands = glyph?.path?.commands as unknown as PathCommand[] | undefined;
  if (!commands || !commands.length) return null;
  const bmp = rasterizePath(commands);
  if (!bmp || filledCount(bmp) < 4) return null;
  return packRows(bmp);
}

// ---------- 映射构建与缓存 ----------

type DecoderCache = Record<string, Record<string, string>>;

function sha16(text: string): string {
  return crypto.createHash('sha256').update(text).digest('hex').slice(0, 16);
}

function loadCache(): DecoderCache {
  try {
    const parsed = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'));
    return parsed && typeof parsed === 'object' ? (parsed as DecoderCache) : {};
  } catch {
    return {};
  }
}

async function buildMapping(fontBuf: Buffer, puaCps: number[], onProgress?: (text: string) => void): Promise<Map<number, string>> {
  const obfFont = fontkit.create(fontBuf) as unknown;
  const refFont = fontkit.create(fs.readFileSync(REF_FONT_FILE)) as unknown;
  const obfLookup = buildCmapIndex(obfFont);
  const refLookup = buildCmapIndex(refFont);

  // 参照字形：按范围过滤后逐个渲染（一次性，几秒）
  onProgress?.('渲染参照字形…');
  const refRows: Uint32Array[] = [];
  const refCps: number[] = [];
  for (const [lo, hi] of REF_RANGES) {
    for (let cp = lo; cp <= hi; cp++) {
      const rows = glyphBitmap(refFont, cp, refLookup);
      if (!rows) continue;
      refRows.push(rows);
      refCps.push(cp);
    }
  }
  if (!refRows.length) throw new Error('参照字体渲染失败');

  onProgress?.(`像素匹配 ${puaCps.length} 个加密字 × ${refRows.length} 个参照字…`);
  const map = new Map<number, string>();
  for (const cp of puaCps) {
    const rows = glyphBitmap(obfFont, cp, obfLookup);
    if (!rows) continue;
    let bestCp = -1;
    let bestDiff = Infinity;
    for (let i = 0; i < refRows.length; i++) {
      const d = diffBits(rows, refRows[i]);
      if (d < bestDiff) {
        bestDiff = d;
        bestCp = refCps[i];
      }
    }
    if (bestCp >= 0 && bestDiff < DIFF_LIMIT) map.set(cp, String.fromCodePoint(bestCp));
  }
  return map;
}

let memMapping: Map<number, string> | null = null;
let memKey = '';
let building: Promise<Map<number, string>> | null = null;

/** 确保解码器可用：缓存命中直接用；否则挑覆盖度最高的候选字体现场构建 */
async function ensureDecoder(
  fontUrls: string[],
  puaCps: number[],
  onProgress?: (text: string) => void
): Promise<Map<number, string>> {
  if (memMapping && puaCps.every((cp) => memMapping!.has(cp))) return memMapping;

  const cache = loadCache();
  for (const url of fontUrls) {
    const entry = cache[sha16(url)];
    if (!entry) continue;
    const m = new Map(Object.entries(entry).map(([k, v]) => [Number(k), v as string]));
    const covered = puaCps.filter((cp) => m.has(cp)).length;
    if (puaCps.length === 0 || covered / puaCps.length >= 0.8) {
      memMapping = m;
      memKey = url;
      return m;
    }
  }

  if (building) return building;
  building = (async () => {
    fs.mkdirSync(FONT_DIR, { recursive: true });

    if (!fs.existsSync(REF_FONT_FILE)) {
      onProgress?.('下载参照字体（思源黑体，约 16MB，仅首次）…');
      let downloaded = false;
      let lastError: unknown = null;
      for (const url of REF_FONT_URLS) {
        try {
          const res = await safeFetch(url, { maxBytes: 48 * 1024 * 1024, timeoutMs: 120000, accept: '*/*' });
          const tmp = `${REF_FONT_FILE}.tmp`;
          fs.writeFileSync(tmp, res.bytes);
          fs.renameSync(tmp, REF_FONT_FILE);
          downloaded = true;
          break;
        } catch (e) {
          lastError = e;
          continue;
        }
      }
      if (!downloaded) throw lastError || new Error('参照字体下载失败');
    }

    let best: Map<number, string> | null = null;
    let bestUrl = '';
    for (const url of fontUrls.slice(0, MAX_FONT_CANDIDATES)) {
      try {
        onProgress?.('下载站点混淆字体…');
        const res = await safeFetch(url, { maxBytes: 16 * 1024 * 1024, timeoutMs: 30000, accept: '*/*' });
        const ext = path.extname(new URL(url).pathname) || '.woff2';
        const fontFile = path.join(FONT_DIR, sha16(url) + ext);
        fs.writeFileSync(fontFile, res.bytes);
        const font = fontkit.create(fs.readFileSync(fontFile)) as unknown;
        // 只有真的能查到 PUA 码位的字体才是混淆字体（页面常带多个正文字体）
        const lookup = buildCmapIndex(font);
        if (!puaCps.some((cp) => lookup(cp))) continue;

        const map = await buildMapping(res.bytes, puaCps, onProgress);
        if (!best || map.size > best.size) {
          best = map;
          bestUrl = url;
        }
        if (best.size >= puaCps.length * 0.8) break;
      } catch {
        // 换下一个候选字体
        continue;
      }
    }

    if (best && best.size) {
      const cache2 = loadCache();
      cache2[sha16(bestUrl)] = Object.fromEntries(best);
      const tmp = `${CACHE_FILE}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(cache2));
      fs.renameSync(tmp, CACHE_FILE);
      memMapping = best;
      memKey = bestUrl;
    }
    return best ?? new Map<number, string>();
  })().finally(() => {
    building = null;
  });
  return building;
}

export interface PuaDecodeOptions {
  /** HTML 榜单页的原文（@font-face 内联在里面，优先从这里发现字体） */
  pageHtml?: string;
  onProgress?: (text: string) => void;
}

/**
 * 解码书目字段里的 PUA 加密字。没有 PUA / 找不到字体 / 构建失败都原样返回。
 * 内存映射按字体地址 memo；站点换字体（地址变）自动重建。
 */
export async function decodePuaBooks(rule: RankRule, books: RankBook[], opts: PuaDecodeOptions = {}): Promise<RankBook[]> {
  const cps = collectPuaCodepoints(books);
  if (!cps.length) return books;

  try {
    let fontUrls = opts.pageHtml ? extractFontUrls(opts.pageHtml) : [];
    if (!fontUrls.length && rule.fontPage) {
      const page = await safeFetch(rule.fontPage, { ua: rule.ua, charset: rule.charset, timeoutMs: 20000 });
      fontUrls = extractFontUrls(page.text);
    }
    if (!fontUrls.length) return books;

    const map = await ensureDecoder(fontUrls, cps, opts.onProgress);
    if (!map.size) return books;

    const dec = (s?: string) => (s ? decodeTextWithMap(s, map) : '');
    for (const b of books) {
      b.title = dec(b.title);
      b.author = dec(b.author);
      b.category = dec(b.category);
      b.sub = dec(b.sub) || undefined;
      b.tags = dec(b.tags);
      b.intro = dec(b.intro);
      b.status = dec(b.status);
    }
    return books;
  } catch {
    return books;
  }
}

/** 供测试与调试：内存映射属于哪个字体地址 */
export function currentDecoderKey(): string {
  return memKey;
}
