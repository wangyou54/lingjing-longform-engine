import type Database from 'better-sqlite3';
import { getDb } from './db';

/**
 * 作品内全文检索。
 *
 * 章节正文走 FTS5，其余小表（人物/规则/伏笔/摘要）仍用 instr()：
 * - FTS5 的 unicode61 分词器不切中文词，所以索引与查询都先「按字切分」（每个汉字前后补空格），
 *   再用短语查询 `"龙 神"` 还原成连续子串匹配，1 字 / 2 字 / 3 字词都能命中，不依赖分词词典；
 * - trigram 分词器要求查询至少 3 个字符，「令牌」「伏笔」这类双字词会直接失效，因此没有采用；
 * - 索引按需增量同步（chapters_fts_meta 存签名），不要求各写入路径逐个埋点，老库首次搜索会自动补齐；
 * - FTS5 不可用或索引查询异常时，自动回退到原来的 instr() 全表扫描，功能不降级。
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

/* ------------------------------------------------------------------ *
 * FTS5：按字切分 + 增量同步
 * ------------------------------------------------------------------ */

const CJK = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;

/** 汉字前后补空格，让 unicode61 把每个汉字当成独立 token；拉丁字母/数字连写保持原样 */
export function segmentCJK(text: string) {
  return text
    .replace(/([\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff])/g, ' $1 ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 把用户输入转成 FTS5 查询：多个词之间是 AND，每个词按同样规则切分成短语 */
function ftsExpression(raw: string) {
  const terms = raw
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, 6);
  const parts = terms.map((t) => `"${segmentCJK(t).replace(/"/g, '""')}"`).filter((t) => t !== '""');
  return parts.join(' AND ');
}

let ftsReady: boolean | null = null;

/** 当前构建是否支持 FTS5 且索引表存在；结果按进程缓存，只探测一次 */
function ftsAvailable(db: Database.Database) {
  if (ftsReady === null) {
    try {
      db.prepare(`SELECT rowid FROM chapters_fts LIMIT 0`).all();
      ftsReady = true;
    } catch {
      ftsReady = false;
    }
  }
  return ftsReady;
}

const SIG_SQL = `(c.updated_at || '|' || LENGTH(c.title) || '|' || LENGTH(COALESCE(c.draft,'')) || '|' || LENGTH(COALESCE(c.final,'')))`;

/**
 * 增量同步某一部作品的分章索引。
 * 签名由 updated_at 与各字段长度组成：只要正文/标题发生写入就一定变化（写入路径都会更新 updated_at），
 * 即使个别路径漏更新，长度变化也能兜住。每次最多补 300 章，剩下的下次搜索继续。
 */
function syncChapterFts(db: Database.Database, workId: number) {
  // 作品级水位：章节数 / 最后写入时间 / 字数合计都没变，说明索引是最新的，直接返回
  const stat = db
    .prepare(`SELECT COUNT(*) AS n, COALESCE(MAX(updated_at),'') AS u, COALESCE(SUM(word_count),0) AS w FROM chapters WHERE work_id = ?`)
    .get(workId) as { n: number; u: string; w: number };
  const workSig = `${stat.n}|${stat.u}|${stat.w}`;
  const cached = db.prepare(`SELECT sig FROM chapters_fts_works WHERE work_id = ?`).get(workId) as { sig: string } | undefined;
  if (cached?.sig === workSig) return;

  // 已删除章节的索引先清掉，避免搜到不存在的章节（只看本部作品）
  const orphan = db
    .prepare(
      `SELECT m.chapter_id FROM chapters_fts_meta m LEFT JOIN chapters c ON c.id = m.chapter_id
       WHERE m.work_id = ? AND c.id IS NULL LIMIT 300`
    )
    .all(workId) as { chapter_id: number }[];
  if (orphan.length) {
    const del = db.prepare(`DELETE FROM chapters_fts WHERE rowid = ?`);
    const delMeta = db.prepare(`DELETE FROM chapters_fts_meta WHERE chapter_id = ?`);
    db.transaction(() => {
      for (const row of orphan) {
        del.run(row.chapter_id);
        delMeta.run(row.chapter_id);
      }
    })();
  }

  const stale = db
    .prepare(
      `SELECT c.id, ${SIG_SQL} AS sig
       FROM chapters c LEFT JOIN chapters_fts_meta m ON m.chapter_id = c.id
       WHERE c.work_id = ? AND (m.sig IS NULL OR m.sig <> ${SIG_SQL})
       LIMIT 300`
    )
    .all(workId) as { id: number; sig: string }[];
  if (stale.length) {
    const read = db.prepare(
      `SELECT id, title, COALESCE(final,'') AS final, COALESCE(draft,'') AS draft FROM chapters WHERE id = ?`
    );
    const upsert = db.prepare(`INSERT INTO chapters_fts (rowid, work_id, title, content) VALUES (?, ?, ?, ?)`);
    const clear = db.prepare(`DELETE FROM chapters_fts WHERE rowid = ?`);
    const saveMeta = db.prepare(
      `INSERT INTO chapters_fts_meta (chapter_id, work_id, sig) VALUES (?, ?, ?)
       ON CONFLICT(chapter_id) DO UPDATE SET work_id = excluded.work_id, sig = excluded.sig`
    );
    db.transaction(() => {
      for (const s of stale) {
        const row = read.get(s.id) as { id: number; title: string; final: string; draft: string } | undefined;
        if (!row) continue;
        // FTS5 虚表不支持 UPSERT，先删后插等价于替换
        clear.run(row.id);
        upsert.run(
          row.id,
          workId,
          segmentCJK(row.title || ''),
          segmentCJK([row.final, row.draft].filter(Boolean).join('\n'))
        );
        saveMeta.run(row.id, workId, s.sig);
      }
    })();
  }

  db.prepare(
    `INSERT INTO chapters_fts_works (work_id, sig) VALUES (?, ?)
     ON CONFLICT(work_id) DO UPDATE SET sig = excluded.sig`
  ).run(workId, workSig);
}

/** 在 final / draft 里挑真正命中的那一份，截取关键词附近的上下文（与 instr 版口径一致） */
function excerptOf(final: string, draft: string, query: string) {
  const terms = query.split(/\s+/).filter(Boolean);
  const locate = (text: string) => {
    const lower = text.toLowerCase();
    const useLower = lower.length === text.length;
    let at = -1;
    for (const t of terms) {
      const i = useLower ? lower.indexOf(t.toLowerCase()) : text.indexOf(t);
      if (i >= 0 && (at < 0 || i < at)) at = i;
    }
    return at;
  };
  const fAt = locate(final);
  const dAt = locate(draft);
  const useFinal = fAt >= 0 && (dAt < 0 || fAt <= dAt);
  const text = useFinal ? final : draft;
  const at = useFinal ? fAt : dAt;
  const start = at < 0 ? 0 : Math.max(0, at - SNIPPET_RADIUS);
  return text
    .slice(start, start + SNIPPET_LEN)
    .replace(/\s+/g, ' ')
    .trim();
}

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

  // 章节正文：优先走 FTS5；索引异常/不可用时回退 instr 全表扫描
  let chapterRows: { id: number; idx: number; title: string; snippet: string }[] = [];
  let titleRows: { id: number; idx: number; title: string }[] = [];
  let usedFts = false;
  if (ftsAvailable(db)) {
    const expr = ftsExpression(query);
    if (expr) {
      try {
        syncChapterFts(db, workId);
        // 不调用 snippet()：它要对每个命中行重新分词，实测占掉 80% 以上耗时。
        // 先让 FTS 只出 id，再对最终 LIMIT 出来的十几行取正文，在 JS 里截上下文，快一个数量级。
        const bodyRows = db
          .prepare(
            `SELECT c.id, c.idx, c.title, COALESCE(c.final,'') AS final, COALESCE(c.draft,'') AS draft
             FROM chapters_fts JOIN chapters c ON c.id = chapters_fts.rowid
             WHERE chapters_fts MATCH ? AND chapters_fts.work_id = ?
             ORDER BY c.idx LIMIT ?`
          )
          .all(`content : ${expr}`, workId, limitPerKind) as {
          id: number;
          idx: number;
          title: string;
          final: string;
          draft: string;
        }[];
        chapterRows = bodyRows.map((r) => ({
          id: r.id,
          idx: r.idx,
          title: r.title,
          snippet: excerptOf(r.final, r.draft, query),
        }));
        const bodyIds = chapterRows.map((r) => r.id);
        titleRows = db
          .prepare(
            `SELECT c.id, c.idx, c.title
             FROM chapters_fts JOIN chapters c ON c.id = chapters_fts.rowid
             WHERE chapters_fts MATCH ? AND chapters_fts.work_id = ?
               ${bodyIds.length ? `AND c.id NOT IN (${bodyIds.map(() => '?').join(',')})` : ''}
             ORDER BY c.idx LIMIT ?`
          )
          .all(`title : ${expr}`, workId, ...bodyIds, limitPerKind) as typeof titleRows;
        usedFts = true;
      } catch (e) {
        console.warn('[search] FTS 查询失败，回退 instr', e instanceof Error ? e.message : e);
      }
    }
  }

  if (!usedFts) {
    // 摘录必须从「真正命中的那个字段」截取：定稿后重新生成会让 final 与 draft 同时存在且内容不同，
    // 若一律取 final，搜索只在草稿里出现的关键词会显示成定稿开头，摘录与命中对不上。
    chapterRows = db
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
      ) as typeof chapterRows;

    // 章节标题单独命中（标题里有但正文没有）
    titleRows = db
      .prepare(
        `SELECT id, idx, title FROM chapters
         WHERE work_id = ? AND instr(title, ?) > 0
           AND NOT (instr(COALESCE(final,''), ?) > 0 OR instr(COALESCE(draft,''), ?) > 0)
         ORDER BY idx LIMIT ?`
      )
      .all(workId, query, query, query, limitPerKind) as typeof titleRows;
  }

  for (const r of chapterRows) {
    const text = usedFts ? r.snippet : (r.snippet || '').replace(/\s+/g, ' ').trim();
    hits.push({
      kind: 'chapter',
      id: r.id,
      idx: r.idx,
      title: `第 ${r.idx} 章 · ${r.title}`,
      snippet: `…${text}…`,
      href: `/app/works/${workId}/chapters/${r.id}`,
    });
  }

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
