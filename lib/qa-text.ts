/**
 * AI 文本质检的纯函数工具（可被客户端组件直接引用）。
 * 这里不引入 db / 提示词 / zlib 等仅服务端可用的模块，避免客户端打包时报错。
 */

export type QaKind = 'review' | 'proofread' | 'deai';
export type QaScope = 'chapter' | 'volume' | 'book';
export type QaLevel = 'certain' | 'suggest';
export type QaSeverity = 'red' | 'yellow' | 'green';

/** 逐条问题：before/after 都必须是正文里能逐字定位的片段 */
export interface QaItem {
  /** 段落序号（1 起，按整体正文顺序） */
  para: number;
  /** typo / punctuation / de_di / person / timeline / setting / repeat / ai_flavor / other */
  kind: string;
  level: QaLevel;
  /** 审稿用的严重程度 */
  severity?: QaSeverity;
  before: string;
  after: string;
  reason: string;
  /** 去痕命中的 AI 味类型 */
  flags?: string[];
  state?: 'pending' | 'applied' | 'ignored' | 'stale';
}

export interface ParagraphChunk {
  /** 本批第一段在整体正文里的段号（1 起） */
  start: number;
  paragraphs: string[];
}

/** 按换行切段，去掉空行；段号从 1 开始，与提示词里的段号一致 */
export function splitParagraphs(text: string): string[] {
  return text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

/** 分批：按段数或字数上限装箱，避免整本正文一次塞进请求 */
export function chunkParagraphs(paragraphs: string[], maxParagraphs = 12, maxChars = 2200): ParagraphChunk[] {
  const chunks: ParagraphChunk[] = [];
  let current: string[] = [];
  let chars = 0;
  let start = 1;
  paragraphs.forEach((p, i) => {
    if (current.length && (current.length >= maxParagraphs || chars + p.length > maxChars)) {
      chunks.push({ start, paragraphs: current });
      current = [];
      chars = 0;
      start = i + 1;
    }
    current.push(p);
    chars += p.length;
  });
  if (current.length) chunks.push({ start, paragraphs: current });
  return chunks;
}

/** 渲染成「[段号] 正文」，段号是整体正文里的绝对段号 */
export function numberedParagraphs(chunk: ParagraphChunk): string {
  return chunk.paragraphs.map((p, i) => `[${chunk.start + i}] ${p}`).join('\n');
}

/**
 * 本地可判定的确定错误：重复标点、明显叠字、中文语境里的英文标点。
 * 不调用模型、不计费，作为 AI 纠错的规则底稿先给出来。
 */
export function localProofread(paragraphs: string[]): QaItem[] {
  const items: QaItem[] = [];
  const dupChar = /(的的|了了|是是|在在|他他|她她|我我)/g;
  const punctMap: Record<string, string> = { ',': '，', '.': '。', '!': '！', '?': '？', ';': '；', ':': '：' };

  paragraphs.forEach((raw, i) => {
    const para = i + 1;
    const push = (before: string, after: string, kind: string, reason: string) => {
      if (!before || before === after) return;
      if (items.some((x) => x.para === para && x.before === before)) return;
      items.push({ para, kind, level: 'certain', before, after, reason, state: 'pending' });
    };

    // 连续重复标点，省略号与破折号不算
    for (const m of raw.match(/[，。！？、；：]{2,}/g) || []) {
      if (/^(……|——)$/.test(m)) continue;
      push(m, m[0], 'punctuation', `标点重复（${m}）`);
    }

    // 中文句子里的英文标点
    for (const m of raw.match(/[\u4e00-\u9fa5][,.;:!?]/g) || []) {
      push(m, m[0] + (punctMap[m[1]] ?? m[1]), 'punctuation', '中文语境里混用了英文标点');
    }

    // 明显的叠字错误
    for (const m of raw.match(dupChar) || []) {
      push(m, m[0], 'repeat', `疑似重复字「${m}」`);
    }
  });

  return items;
}

/** 单条应用：只替换对应段落里第一次出现的 before，找不到即视为失效 */
export function applyItemsToParagraphs(
  paragraphs: string[],
  items: { para: number; before: string; after: string }[]
): { paragraphs: string[]; applied: number[]; stale: number[] } {
  const next = [...paragraphs];
  const applied: number[] = [];
  const stale: number[] = [];
  items.forEach((item, index) => {
    const p = next[item.para - 1];
    if (typeof p !== 'string' || !item.before) {
      stale.push(index);
      return;
    }
    const at = p.indexOf(item.before);
    if (at < 0) {
      stale.push(index);
      return;
    }
    next[item.para - 1] = p.slice(0, at) + item.after + p.slice(at + item.before.length);
    applied.push(index);
  });
  return { paragraphs: next, applied, stale };
}

/** 校验模型返回：只保留能定位的结构，缺字段一律丢弃 */
export function normalizeItems(raw: unknown, chunkStart: number, chunkLen: number): QaItem[] {
  if (!Array.isArray(raw)) return [];
  const out: QaItem[] = [];
  raw.forEach((r: any) => {
    if (!r || typeof r !== 'object') return;
    const para = Number(r.para);
    if (!Number.isFinite(para) || para < chunkStart || para >= chunkStart + chunkLen) return;
    const before = String(r.before ?? '').trim();
    const after = String(r.after ?? '').trim();
    if (!before || !after) return;
    const level: QaLevel = r.level === 'certain' ? 'certain' : 'suggest';
    const severity: QaSeverity | undefined =
      r.severity === 'red' || r.severity === 'yellow' || r.severity === 'green' ? r.severity : undefined;
    out.push({
      para,
      kind: String(r.kind || (severity ? 'review' : 'other')).slice(0, 24),
      level,
      severity,
      before: before.slice(0, 200),
      after: after.slice(0, 600),
      reason: String(r.reason || r.issue || '').slice(0, 300),
      flags: Array.isArray(r.flags) ? r.flags.map((f: unknown) => String(f).slice(0, 20)).slice(0, 5) : undefined,
      state: 'pending',
    });
  });
  const seen = new Set<string>();
  return out.filter((i) => {
    const key = `${i.para}|${i.before}|${i.after}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** 参考作品分段：优先按「第 N 章」切；识别不到标记时按字数装箱当「片段」 */
export function splitReferenceChapters(text: string): { idx: number; title: string; body: string }[] {
  const normalized = text.replace(/\r\n?/g, '\n');
  const marker = /^[ \t　]*第[0-9一二三四五六七八九十百千零两]+[章节回][^\n]{0,40}$/m;
  const matches = Array.from(normalized.matchAll(new RegExp(marker.source, 'gm')));
  const result: { idx: number; title: string; body: string }[] = [];
  if (matches.length >= 2) {
    matches.forEach((m, i) => {
      const start = (m.index ?? 0) + m[0].length;
      const end = i + 1 < matches.length ? (matches[i + 1].index ?? normalized.length) : normalized.length;
      const title = m[0].trim().replace(/^[　\s]+/, '');
      const body = normalized.slice(start, end).trim();
      if (body) result.push({ idx: i + 1, title: title.slice(0, 40), body });
    });
    return result;
  }
  // 没有章节标记：按 3000 字左右切块，保证每一步都有可读的结构结论
  const paragraphs = splitParagraphs(normalized);
  let buffer: string[] = [];
  let chars = 0;
  paragraphs.forEach((p) => {
    buffer.push(p);
    chars += p.length;
    if (chars >= 3000) {
      result.push({ idx: result.length + 1, title: `片段 ${result.length + 1}`, body: buffer.join('\n') });
      buffer = [];
      chars = 0;
    }
  });
  if (buffer.length) result.push({ idx: result.length + 1, title: `片段 ${result.length + 1}`, body: buffer.join('\n') });
  return result;
}

