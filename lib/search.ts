import { getDb } from './db';

/**
 * 作品内全文检索。
 *
 * 技术选型说明（实测数据见 docs/update-plan-v2.md）：
 * - FTS5 的 unicode61 分词器不切中文词，整句会被当成一个 token，等于搜不到；
 * - FTS5 的 trigram 分词器要求查询至少 3 个字符，「令牌」「伏笔」这类双字词直接失效；
 * - 改用 instr() 子串匹配：中文精确、无分词问题、无需维护索引与触发器。
 *   实测 300 章 / 90 万字全表扫描 13 ms，百万字级完全够用。
 *   若将来进入千万字量级，再迁移到 trigram + 前端强制 3 字以上查询。
 */

export type SearchKind = 'chapter' | 'character' | 'rule' | 'foreshadowing' | 'summary';

export interface SearchHit {
  kind: SearchKind;
  id: number;
  /** 章节号，仅 chapter 命中时有值 */
  idx?: number;
  title: string;
  snippet: string;
  href: string;
}

export interface SearchResult {
  query: string;
  hits: SearchHit[];
  counts: Record<SearchKind, number>;
  tookMs: number;
}

const SNIPPET_RADIUS = 34;
const SNIPPET_LEN = 110;

/** 从原文里截一段包含关键词的上下文 */
function snippetAround(text: string, query: string): string {
  const pos = text.indexOf(query);
  if (pos < 0) return text.slice(0, SNIPPET_LEN).replace(/\s+/g, ' ').trim();
  const start = Math.max(0, pos - SNIPPET_RADIUS);
  const raw = text.slice(start, start + SNIPPET_LEN).replace(/\s+/g, ' ').trim();
  return `${start > 0 ? '…' : ''}${raw}${start + SNIPPET_LEN < text.length ? '…' : ''}`;
}

export function searchWork(workId: number, rawQuery: string, limitPerKind = 12): SearchResult {
  const started = performance.now();
  const query = (rawQuery || '').trim().slice(0, 60);
  const empty: Record<SearchKind, number> = { chapter: 0, character: 0, rule: 0, foreshadowing: 0, summary: 0 };
  if (query.length < 1) {
    return { query, hits: [], counts: empty, tookMs: 0 };
  }

  const db = getDb();
  const hits: SearchHit[] = [];

  // 章节正文：SQL 里截片段，避免把整章正文传出来。
  // 摘录必须从「真正命中的那个字段」截取：定稿后重新生成会让 final 与 draft 同时存在且内容不同，
  // 若一律取 final，搜索只在草稿里出现的关键词会显示成定稿开头，摘录与命中对不上。
  const chapterRows = db
    .prepare(
      `SELECT id, idx, title,
              CASE WHEN instr(COALESCE(final,''), ?) > 0
                   THEN substr(final, MAX(1, instr(final, ?) - ?), ?)
                   ELSE substr(COALESCE(draft,''), MAX(1, instr(COALESCE(draft,''), ?) - ?), ?)
              END AS snippet
       FROM chapters
       WHERE work_id = ?
         AND (instr(COALESCE(final,''), ?) > 0 OR instr(COALESCE(draft,''), ?) > 0)
       ORDER BY idx
       LIMIT ?`
    )
    .all(
      query,
      query,
      SNIPPET_RADIUS,
      SNIPPET_LEN,
      query,
      SNIPPET_RADIUS,
      SNIPPET_LEN,
      workId,
      query,
      query,
      limitPerKind
    ) as {
    id: number;
    idx: number;
    title: string;
    snippet: string;
  }[];

  for (const r of chapterRows) {
    hits.push({
      kind: 'chapter',
      id: r.id,
      idx: r.idx,
      title: `第 ${r.idx} 章 · ${r.title}`,
      snippet: `…${(r.snippet || '').replace(/\s+/g, ' ').trim()}…`,
      href: `/app/works/${workId}/chapters/${r.id}`,
    });
  }

  // 章节标题单独命中（标题里有但正文没有）
  const titleRows = db
    .prepare(
      `SELECT id, idx, title FROM chapters
       WHERE work_id = ? AND instr(title, ?) > 0
         AND NOT (instr(COALESCE(final,''), ?) > 0 OR instr(COALESCE(draft,''), ?) > 0)
       ORDER BY idx LIMIT ?`
    )
    .all(workId, query, query, query, limitPerKind) as { id: number; idx: number; title: string }[];
  for (const r of titleRows) {
    hits.push({
      kind: 'chapter',
      id: r.id,
      idx: r.idx,
      title: `第 ${r.idx} 章 · ${r.title}`,
      snippet: '标题命中',
      href: `/app/works/${workId}/chapters/${r.id}`,
    });
  }

  // 人物卡：姓名 + 四维档案
  const characterRows = db
    .prepare(
      `SELECT id, name, tier, profile FROM characters
       WHERE work_id = ? AND (instr(name, ?) > 0 OR instr(profile, ?) > 0)
       ORDER BY CASE tier WHEN 'lead' THEN 0 WHEN 'support' THEN 1 ELSE 2 END, id
       LIMIT ?`
    )
    .all(workId, query, query, limitPerKind) as { id: number; name: string; tier: string; profile: string }[];
  for (const r of characterRows) {
    hits.push({
      kind: 'character',
      id: r.id,
      title: r.name,
      snippet: snippetAround(r.profile || '人物卡', query),
      href: `/app/works/${workId}?tab=prep`,
    });
  }

  // 世界规则
  const ruleRows = db
    .prepare(
      `SELECT id, category, content FROM world_rules
       WHERE work_id = ? AND instr(content, ?) > 0
       ORDER BY id LIMIT ?`
    )
    .all(workId, query, limitPerKind) as { id: number; category: string; content: string }[];
  for (const r of ruleRows) {
    hits.push({
      kind: 'rule',
      id: r.id,
      title: r.category || '世界规则',
      snippet: snippetAround(r.content, query),
      href: `/app/works/${workId}?tab=memory`,
    });
  }

  // 伏笔
  const foreshadowRows = db
    .prepare(
      `SELECT id, title, content, due_chapter, status FROM foreshadowings
       WHERE work_id = ? AND (instr(title, ?) > 0 OR instr(content, ?) > 0)
       ORDER BY due_chapter LIMIT ?`
    )
    .all(workId, query, query, limitPerKind) as {
    id: number;
    title: string;
    content: string;
    due_chapter: number;
    status: string;
  }[];
  for (const r of foreshadowRows) {
    const tag = r.status === 'resolved' ? '已回收' : r.status === 'void' ? '已作废' : `计划第 ${r.due_chapter} 章回收`;
    hits.push({
      kind: 'foreshadowing',
      id: r.id,
      title: r.title,
      snippet: `${tag}｜${snippetAround(r.content, query)}`,
      href: `/app/works/${workId}?tab=memory`,
    });
  }

  // 章节摘要
  const summaryRows = db
    .prepare(
      `SELECT s.id, s.core_event, c.idx, c.title FROM summaries s JOIN chapters c ON c.id = s.chapter_id
       WHERE s.work_id = ? AND (instr(s.core_event, ?) > 0 OR instr(s.reveals, ?) > 0)
       ORDER BY c.idx LIMIT ?`
    )
    .all(workId, query, query, limitPerKind) as { id: number; core_event: string; idx: number; title: string }[];
  for (const r of summaryRows) {
    hits.push({
      kind: 'summary',
      id: r.id,
      title: `第 ${r.idx} 章摘要 · ${r.title}`,
      snippet: snippetAround(r.core_event, query),
      href: `/app/works/${workId}?tab=memory`,
    });
  }

  const counts = { ...empty };
  for (const h of hits) counts[h.kind] += 1;

  return { query, hits, counts, tookMs: Math.round((performance.now() - started) * 10) / 10 };
}
