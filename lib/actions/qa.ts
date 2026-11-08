'use server';

import { revalidatePath } from 'next/cache';
import { getDb } from '../db';
import { assertWorkOwner, getCurrentUser } from '../auth';
import { generate } from '../ai/gateway';
import { ensureQaSchema, qaPrompt, setupDigest } from '../qa';
import { chunkParagraphs, normalizeItems, numberedParagraphs, splitParagraphs } from '../qa-text';
import { extractDocxText } from '../qa-docx';
import type { QaItem } from '../qa-text';
import { saveChapterContentAction } from './write';
import type { DissectionChapterRow, DissectionRow } from '../qa';
import type { Work } from '../types';
import { countWords, extractJSON, parseJSON } from '../utils';

async function user() {
  const u = await getCurrentUser();
  if (!u) throw new Error('请先登录');
  return u;
}

function fail(e: unknown, fallback: string) {
  return { ok: false as const, error: e instanceof Error ? e.message : fallback };
}

export interface DissectBatchInput {
  workId: number;
  /** 首次调用传 null，服务端创建拆书任务；后续调用带 dissectionId 续写 */
  dissectionId: number | null;
  bookTitle?: string;
  sourceName?: string;
  chapters: { idx: number; title: string; body: string }[];
  /** 本次是否第一批（用于标题与来源登记） */
  isFirst: boolean;
  modelId?: number | null;
}

/**
 * AI 拆书：一次解析一批章节。
 * 客户端按章节切分后逐批调用，服务端每批独立预扣/结算/退款，进度由调用方推进。
 */
export async function dissectBatchAction(input: DissectBatchInput) {
  try {
    ensureQaSchema();
    const u = await user();
    assertWorkOwner(input.workId, u);
    if (!input.chapters.length) throw new Error('本批没有可解析的章节');
    const db = getDb();
    const work = db.prepare(`SELECT * FROM works WHERE id = ?`).get(input.workId) as Work | undefined;
    if (!work) throw new Error('作品不存在');

    // 单章正文上限 2500 字，整批上限 7000 字，避免一次请求塞进整本书
    const body = input.chapters
      .map((c) => `【第 ${c.idx} 段 · ${c.title}】\n${c.body.slice(0, 2500)}`)
      .join('\n\n')
      .slice(0, 7000);

    const prompt = qaPrompt('qa_dissect', {
      work: `${input.bookTitle || input.sourceName || '参考作品'}（未署名，仅作结构参考）`,
      range: input.isFirst ? '开头部分' : '后续部分',
      content: body,
    });

    const result = await generate({
      taskKey: 'book_dissect',
      prompt,
      user: u,
      module: 'AI 拆书',
      workId: input.workId,
      modelId: input.modelId ?? null,
      expectedOutputTokens: 1300,
      maxTokens: 2600,
      useCache: false,
      validate: (content) => {
        const parsed = extractJSON<{ chapters?: unknown }>(content, {});
        if (!parsed || !Array.isArray(parsed.chapters)) throw new Error('结构解析失败');
        return parsed;
      },
    });
    const parsed = extractJSON<{ chapters?: any[]; book?: Record<string, string> }>(result.content, {});

    // 首次调用创建拆书任务记录
    let dissectionId = input.dissectionId;
    if (!dissectionId) {
      dissectionId = Number(
        db
          .prepare(`INSERT INTO book_dissections (work_id, title, source_name, total_chapters, meta) VALUES (?, ?, ?, 0, '{}')`)
          .run(
            input.workId,
            String(input.bookTitle || input.sourceName || `拆书 ${new Date().toLocaleString('zh-CN', { hour12: false }).slice(0, 16)}`).slice(0, 60),
            String(input.sourceName || '').slice(0, 80)
          ).lastInsertRowid
      );
    }
    const dissection = db.prepare(`SELECT * FROM book_dissections WHERE id = ? AND work_id = ?`).get(dissectionId, input.workId) as
      | DissectionRow
      | undefined;
    if (!dissection) throw new Error('拆书任务不存在');

    // 模型返回的章节按 idx 对回本批实际章节，序号对不上的丢弃，避免错位
    const upsert = db.prepare(
      `INSERT INTO book_dissection_chapters (dissection_id, idx, title, word_count, functions, rhythm, hooks, characters, highlights, summary, raw)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(dissection_id, idx) DO UPDATE SET
         title = excluded.title, word_count = excluded.word_count, functions = excluded.functions, rhythm = excluded.rhythm,
         hooks = excluded.hooks, characters = excluded.characters, highlights = excluded.highlights,
         summary = excluded.summary, raw = excluded.raw`
    );
    const tx = db.transaction(() => {
      (parsed.chapters || []).forEach((raw: any) => {
        const idx = Number(raw?.idx);
        const target = input.chapters.find((c) => c.idx === idx);
        if (!target) return;
        const list = (v: unknown) => JSON.stringify(Array.isArray(v) ? v.map((s) => String(s).slice(0, 120)).slice(0, 8) : []);
        upsert.run(
          dissectionId,
          idx,
          String(raw?.title || target.title).slice(0, 80),
          Number(raw?.word_count) || countWords(target.body),
          list(raw?.functions),
          String(raw?.rhythm || '').slice(0, 40),
          list(raw?.hooks),
          list(raw?.characters),
          list(raw?.highlights),
          String(raw?.summary || '').slice(0, 200),
          JSON.stringify(raw ?? {}).slice(0, 6000)
        );
      });
      // 汇总信息只在字段非空时覆盖，避免后一批的空字段冲掉前一批结论
      const prevMeta = parseJSON<Record<string, string>>(dissection.meta, {});
      const nextBook = { ...prevMeta };
      Object.entries(parsed.book || {}).forEach(([k, v]) => {
        if (typeof v === 'string' && v.trim()) nextBook[k] = v.trim();
      });
      const total = db
        .prepare(`SELECT COUNT(*) AS n, COALESCE(MAX(idx), 0) AS maxIdx FROM book_dissection_chapters WHERE dissection_id = ?`)
        .get(dissectionId) as { n: number; maxIdx: number };
      const summary =
        nextBook.structure || nextBook.pace
          ? `结构：${(nextBook.structure || '').slice(0, 60)}；节奏：${(nextBook.pace || '').slice(0, 60)}`
          : dissection.summary;
      db.prepare(`UPDATE book_dissections SET total_chapters = ?, summary = ?, meta = ? WHERE id = ?`).run(
        total.n,
        summary.slice(0, 200),
        JSON.stringify(nextBook),
        dissectionId
      );
    });
    tx();

    const saved = db
      .prepare(`SELECT * FROM book_dissection_chapters WHERE dissection_id = ? ORDER BY idx`)
      .all(dissectionId) as DissectionChapterRow[];

    revalidatePath(`/app/works/${input.workId}`);
    return {
      ok: true as const,
      dissectionId,
      chapters: saved.map((r) => ({
        idx: r.idx,
        title: r.title,
        functions: parseJSON<string[]>(r.functions, []),
        rhythm: r.rhythm,
        hooks: parseJSON<string[]>(r.hooks, []),
        summary: r.summary,
      })) as any,
      book: parseJSON<Record<string, string>>(
        (db.prepare(`SELECT meta FROM book_dissections WHERE id = ?`).get(dissectionId) as { meta: string }).meta,
        {}
      ),
      meta: { cost: result.cost, model: result.modelLabel },
    };
  } catch (e) {
    return fail(e, '拆书失败');
  }
}

/**
 * 读取参考作品文件：txt/md 直接读，docx 服务端解包。
 * 只用于拆书输入，不落盘、不产生临时文件。
 */
export async function parseReferenceFileAction(formData: FormData) {
  try {
    await user();
    const file = formData.get('file');
    if (!(file instanceof File)) throw new Error('没有收到文件');
    if (file.size > 12 * 1024 * 1024) throw new Error('文件超过 12MB，请拆分后再上传');
    const name = file.name || '';
    const buffer = Buffer.from(await file.arrayBuffer());
    if (/\.docx$/i.test(name)) return { ok: true as const, text: extractDocxText(buffer) };
    if (/\.(txt|md)$/i.test(name)) return { ok: true as const, text: buffer.toString('utf8') };
    throw new Error('只支持 txt / md / docx');
  } catch (e) {
    return fail(e, '读取文件失败');
  }
}

/** 拆书报告列表（工具箱里按作品展示，可继续浏览） */
export async function listDissectionsAction(workId: number) {
  try {
    ensureQaSchema();
    const u = await user();
    assertWorkOwner(workId, u);
    const rows = getDb()
      .prepare(`SELECT * FROM book_dissections WHERE work_id = ? ORDER BY id DESC LIMIT 20`)
      .all(workId) as DissectionRow[];
    return {
      ok: true as const,
      items: rows.map((r) => ({
        id: r.id,
        title: r.title,
        sourceName: r.source_name,
        totalChapters: r.total_chapters,
        summary: r.summary,
        createdAt: r.created_at,
      })),
    };
  } catch (e) {
    return fail(e, '读取拆书报告失败');
  }
}

/** 单份拆书报告详情：按章节浏览用 */
export async function dissectionDetailAction(workId: number, dissectionId: number) {
  try {
    ensureQaSchema();
    const u = await user();
    assertWorkOwner(workId, u);
    const db = getDb();
    const head = db
      .prepare(`SELECT * FROM book_dissections WHERE id = ? AND work_id = ?`)
      .get(dissectionId, workId) as DissectionRow | undefined;
    if (!head) throw new Error('拆书报告不存在');
    const chapters = db
      .prepare(`SELECT * FROM book_dissection_chapters WHERE dissection_id = ? ORDER BY idx`)
      .all(dissectionId) as DissectionChapterRow[];
    return {
      ok: true as const,
      report: {
        id: head.id,
        title: head.title,
        sourceName: head.source_name,
        totalChapters: head.total_chapters,
        summary: head.summary,
        book: parseJSON<Record<string, string>>(head.meta, {}),
      },
      chapters: chapters.map((c) => ({
        idx: c.idx,
        title: c.title,
        wordCount: c.word_count,
        functions: parseJSON<string[]>(c.functions, []),
        rhythm: c.rhythm,
        hooks: parseJSON<string[]>(c.hooks, []),
        characters: parseJSON<string[]>(c.characters, []),
        highlights: parseJSON<string[]>(c.highlights, []),
        summary: c.summary,
      })),
    };
  } catch (e) {
    return fail(e, '读取拆书报告失败');
  }
}

/**
 * 把拆书报告转成我的东西：
 * - outline：新建一卷，按拆解结论生成章节任务卡（不改动已有章节）；
 * - setup：写进作品资产，作为可评审的设定迁移清单。
 */
export async function convertDissectionAction(workId: number, dissectionId: number, target: 'outline' | 'setup') {
  try {
    ensureQaSchema();
    const u = await user();
    assertWorkOwner(workId, u);
    const db = getDb();
    const head = db
      .prepare(`SELECT * FROM book_dissections WHERE id = ? AND work_id = ?`)
      .get(dissectionId, workId) as DissectionRow | undefined;
    if (!head) throw new Error('拆书报告不存在');
    const chapters = db
      .prepare(`SELECT * FROM book_dissection_chapters WHERE dissection_id = ? ORDER BY idx`)
      .all(dissectionId) as DissectionChapterRow[];
    if (!chapters.length) throw new Error('这份拆解报告还没有章节结论');
    const book = parseJSON<Record<string, string>>(head.meta, {});

    if (target === 'setup') {
      const lines = [
        `# 结构迁移清单 · ${head.title}`,
        '',
        `【开局】${book.premise || '（无）'}`,
        `【结构骨架】${book.structure || '（无）'}`,
        `【节奏曲线】${book.pace || '（无）'}`,
        `【爽点分布】${book.highlight_distribution || '（无）'}`,
        `【钩子分布】${book.hook_distribution || '（无）'}`,
        `【人物关系】${book.character_relations || '（无）'}`,
        `【可迁移写法】${book.transferable || '（无）'}`,
        '',
        '## 逐章功能',
        ...chapters.map((c) => {
          const fns = parseJSON<string[]>(c.functions, []);
          return `- 第 ${c.idx} 章 · ${c.title}｜节奏：${c.rhythm || '未判定'}｜功能：${fns.join('、') || '未标注'}｜钩子：${parseJSON<string[]>(c.hooks, []).join('、') || '无'}`;
        }),
      ];
      const assetId = Number(
        db
          .prepare(`INSERT INTO assets (work_id, kind, title, content, meta) VALUES (?, 'dissect_setup', ?, ?, ?)`)
          .run(
            workId,
            `结构迁移清单 · ${head.title}`.slice(0, 80),
            lines.join('\n'),
            JSON.stringify({ tool: 'bookDissect', dissectionId })
          ).lastInsertRowid
      );
      revalidatePath(`/app/works/${workId}`);
      return { ok: true as const, assetId, chapters: chapters.length };
    }

    const volumeMax = db.prepare(`SELECT COALESCE(MAX(idx), 0) AS n FROM volumes WHERE work_id = ?`).get(workId) as { n: number };
    const chapterMax = db.prepare(`SELECT COALESCE(MAX(idx), 0) AS n FROM chapters WHERE work_id = ?`).get(workId) as { n: number };
    let volumeId = 0;
    let created = 0;
    const tx = db.transaction(() => {
      volumeId = Number(
        db
          .prepare(
            `INSERT INTO volumes (work_id, idx, title, start_state, core_conflict, end_state, main_events, key_characters, hook, target_words)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            workId,
            volumeMax.n + 1,
            `结构迁移 · ${head.title}`.slice(0, 60),
            (book.premise || '').slice(0, 200),
            (book.structure || '').slice(0, 200),
            (book.transferable || '').slice(0, 200),
            '',
            (book.character_relations || '').slice(0, 200),
            (book.hook_distribution || '').slice(0, 100),
            0
          ).lastInsertRowid
      );
      const ins = db.prepare(
        `INSERT INTO chapters (work_id, volume_id, idx, title, task_card, task_type, rhythm, hook_type, hook_status, status)
         VALUES (?, ?, ?, ?, ?, '推进', ?, ?, 'planted', 'empty')`
      );
      chapters.forEach((c, i) => {
        const fns = parseJSON<string[]>(c.functions, []);
        const hooks = parseJSON<string[]>(c.hooks, []);
        const rhythmRaw = c.rhythm || '';
        const rhythm = /高潮/.test(rhythmRaw) ? '小高潮' : /铺垫|过渡/.test(rhythmRaw) ? '日常铺垫' : '推进';
        ins.run(
          workId,
          volumeId,
          chapterMax.n + i + 1,
          (c.title || `迁移章 ${c.idx}`).slice(0, 60),
          [...fns, c.summary].filter(Boolean).join('｜').slice(0, 400),
          rhythm,
          (hooks[0] || '悬念').slice(0, 30)
        );
        created++;
      });
    });
    tx();
    revalidatePath(`/app/works/${workId}`);
    return { ok: true as const, volumeId, chapters: created };
  } catch (e) {
    return fail(e, '转换失败');
  }
}

/** 删除一份拆书报告（含逐章结论） */
export async function deleteDissectionAction(workId: number, dissectionId: number) {
  try {
    ensureQaSchema();
    const u = await user();
    assertWorkOwner(workId, u);
    getDb().prepare(`DELETE FROM book_dissections WHERE id = ? AND work_id = ?`).run(dissectionId, workId);
    revalidatePath(`/app/works/${workId}`);
    return { ok: true as const };
  } catch (e) {
    return fail(e, '删除失败');
  }
}

export interface ReviewIssue {
  severity: 'red' | 'yellow' | 'green';
  type: string;
  /** 章节序号，与质量防线里的「第 N 章」口径一致 */
  chapter: number;
  /** 章节内的段落序号，1 起 */
  para: number;
  excerpt: string;
  issue: string;
  suggestion: string;
}

/** 审稿结果只保留能定位到段落的条目，按严重程度排序后返回 */
function normalizeReviewItems(raw: unknown, chunkStart: number, chunkLen: number, chapterIdx: number): ReviewIssue[] {
  if (!Array.isArray(raw)) return [];
  const out: ReviewIssue[] = [];
  raw.forEach((r: any) => {
    if (!r || typeof r !== 'object') return;
    const para = Number(r.para);
    if (!Number.isFinite(para) || para < chunkStart || para >= chunkStart + chunkLen) return;
    const excerpt = String(r.excerpt ?? '').trim();
    const issue = String(r.issue ?? '').trim();
    const suggestion = String(r.suggestion ?? '').trim();
    if (!issue) return;
    const severity = r.severity === 'red' || r.severity === 'yellow' ? r.severity : 'green';
    out.push({
      severity,
      type: String(r.type || '逻辑').slice(0, 12),
      chapter: chapterIdx,
      para,
      excerpt: excerpt.slice(0, 120),
      issue: issue.slice(0, 300),
      suggestion: suggestion.slice(0, 400),
    });
  });
  return out.slice(0, 16);
}

/**
 * AI 审稿 · 单章分批。
 * 客户端按批推进，每批独立预扣/结算/退款；报告逐批累加，中途失败保留已完成部分。
 */
export async function reviewChapterBatchAction(input: {
  workId: number;
  chapterId: number;
  reportId: number | null;
  batchIndex: number;
  modelId?: number | null;
}) {
  try {
    ensureQaSchema();
    const u = await user();
    assertWorkOwner(input.workId, u);
    const db = getDb();
    const chapter = db
      .prepare(`SELECT id, idx, title, draft, final FROM chapters WHERE id = ? AND work_id = ?`)
      .get(input.chapterId, input.workId) as
      | { id: number; idx: number; title: string; draft: string; final: string }
      | undefined;
    if (!chapter) throw new Error('章节不存在');
    // 优先读草稿；定稿章没有草稿时回退到定稿正文
    const paragraphs = splitParagraphs(chapter.draft || chapter.final || '');
    if (!paragraphs.length) throw new Error('本章还没有正文，先写一点再来审稿');
    const chunks = chunkParagraphs(paragraphs, 12, 2200);
    if (input.batchIndex < 0 || input.batchIndex >= chunks.length) throw new Error('本批已超出正文范围');
    const chunk = chunks[input.batchIndex];

    const characters = db.prepare(`SELECT name, profile FROM characters WHERE work_id = ?`).all(input.workId) as {
      name: string;
      profile: string;
    }[];
    const rules = db.prepare(`SELECT content FROM world_rules WHERE work_id = ?`).all(input.workId) as { content: string }[];

    const prompt = qaPrompt('qa_review_chapter', {
      chapter: `第 ${chapter.idx} 章 · ${chapter.title}｜本章共 ${paragraphs.length} 段，分 ${chunks.length} 批审读，本批为第 ${input.batchIndex + 1} 批`,
      setup: setupDigest(characters, rules),
      paragraphs: numberedParagraphs(chunk),
    });

    const result = await generate({
      taskKey: 'review_chapter',
      prompt,
      user: u,
      module: 'AI 审稿',
      workId: input.workId,
      chapterId: chapter.id,
      modelId: input.modelId ?? null,
      expectedOutputTokens: 900,
      maxTokens: 1800,
      temperature: 0.3,
      useCache: false,
      validate: (content) => {
        const parsed = extractJSON<{ items?: unknown }>(content, {});
        if (!parsed || !Array.isArray(parsed.items)) throw new Error('评审结构解析失败');
        return parsed;
      },
    });
    const parsed = extractJSON<{ score?: number; verdict?: string; strengths?: string[]; items?: unknown }>(result.content, {});
    const issues = normalizeReviewItems(parsed.items, chunk.start, chunk.paragraphs.length, chapter.idx);
    const score = Math.max(0, Math.min(100, Number(parsed.score) || 0));

    // 报告按批累加，中途失败时已完成的一致性结论不会丢
    let reportId = input.reportId;
    if (!reportId) {
      reportId = Number(
        db
          .prepare(
            `INSERT INTO qa_reports (work_id, kind, scope, scope_id, scope_label, status, items, summary, meta)
             VALUES (?, 'review', 'chapter', ?, ?, 'partial', '[]', '', '{}')`
          )
          .run(input.workId, chapter.id, `第 ${chapter.idx} 章 · ${chapter.title}`.slice(0, 60)).lastInsertRowid
      );
    }
    const existing = db.prepare(`SELECT items, meta FROM qa_reports WHERE id = ? AND work_id = ?`).get(reportId, input.workId) as
      | { items: string; meta: string }
      | undefined;
    if (!existing) throw new Error('评审报告不存在');
    const prevItems = parseJSON<ReviewIssue[]>(existing.items, []);
    const prevMeta = parseJSON<{
      scores?: number[];
      verdicts?: string[];
      strengths?: string[];
      batchTotal?: number;
      doneBatches?: number;
      model?: string;
      cost?: number;
    }>(existing.meta, {});
    const meta = {
      scores: [...(prevMeta.scores || []), score],
      verdicts: [...(prevMeta.verdicts || []), String(parsed.verdict || '').slice(0, 120)].filter(Boolean),
      strengths: Array.from(
        new Set([...(prevMeta.strengths || []), ...(Array.isArray(parsed.strengths) ? parsed.strengths.map((s) => String(s).slice(0, 80)) : [])])
      ).slice(0, 6),
      batchTotal: chunks.length,
      doneBatches: Math.max(prevMeta.doneBatches || 0, input.batchIndex + 1),
      model: result.modelLabel,
      cost: (prevMeta.cost || 0) + (result.cost || 0),
    };
    const merged = [...prevItems, ...issues]
      .filter((it, i, arr) => arr.findIndex((x) => x.para === it.para && x.issue === it.issue) === i)
      .sort((a, b) => {
        const rank = { red: 0, yellow: 1, green: 2 } as const;
        return rank[a.severity] - rank[b.severity] || a.para - b.para;
      });
    const done = meta.doneBatches >= chunks.length;
    const avg = meta.scores.length ? Math.round(meta.scores.reduce((s, n) => s + n, 0) / meta.scores.length) : 0;
    db.prepare(`UPDATE qa_reports SET items = ?, summary = ?, meta = ?, status = ? WHERE id = ?`).run(
      JSON.stringify(merged),
      `本章 ${avg} 分 · ${meta.verdicts[meta.verdicts.length - 1] || '暂无总评'}`.slice(0, 200),
      JSON.stringify(meta),
      done ? 'ready' : 'partial',
      reportId
    );

    return {
      ok: true as const,
      reportId,
      issues,
      progress: { done: meta.doneBatches, total: chunks.length },
      score: avg,
      verdict: meta.verdicts[meta.verdicts.length - 1] || '',
      strengths: meta.strengths,
      meta: { cost: result.cost, model: result.modelLabel },
    };
  } catch (e) {
    return fail(e, '审稿失败');
  }
}

/** 读取某章上一次的审稿报告，用于刷新后继续看结论 */
export async function latestReviewReportAction(workId: number, chapterId: number) {
  try {
    ensureQaSchema();
    const u = await user();
    assertWorkOwner(workId, u);
    const row = getDb()
      .prepare(`SELECT * FROM qa_reports WHERE work_id = ? AND kind = 'review' AND scope_id = ? ORDER BY id DESC LIMIT 1`)
      .get(workId, chapterId) as
      | { id: number; items: string; summary: string; meta: string; status: string; created_at: string }
      | undefined;
    if (!row) return { ok: true as const, report: null };
    const meta = parseJSON<{ scores?: number[]; verdicts?: string[]; strengths?: string[] }>(row.meta, {});
    return {
      ok: true as const,
      report: {
        id: row.id,
        issues: parseJSON<ReviewIssue[]>(row.items, []),
        summary: row.summary,
        status: row.status,
        createdAt: row.created_at,
        score: meta.scores?.length ? Math.round(meta.scores.reduce((s, n) => s + n, 0) / meta.scores.length) : 0,
        verdict: meta.verdicts?.[meta.verdicts.length - 1] || '',
        strengths: meta.strengths || [],
      },
    };
  } catch (e) {
    return fail(e, '读取审稿报告失败');
  }
}

/** 读取本章正文：纠错 / 去痕先在客户端做免费的本地规则检查，避免为规则问题付费 */
export async function chapterTextAction(workId: number, chapterId: number) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    const row = getDb()
      .prepare(`SELECT id, idx, title, draft, final, status FROM chapters WHERE id = ? AND work_id = ?`)
      .get(chapterId, workId) as
      | { id: number; idx: number; title: string; draft: string; final: string; status: string }
      | undefined;
    if (!row) throw new Error('章节不存在');
    const body = row.draft || row.final || '';
    return {
      ok: true as const,
      chapter: { id: row.id, idx: row.idx, title: row.title, status: row.status },
      body,
      source: row.draft ? ('draft' as const) : ('final' as const),
      paragraphs: splitParagraphs(body).length,
    };
  } catch (e) {
    return fail(e, '读取正文失败');
  }
}

async function runTextQaBatch(
  kind: 'proofread' | 'deai',
  input: { workId: number; chapterId: number; reportId: number | null; batchIndex: number; modelId?: number | null }
) {
  ensureQaSchema();
  const u = await user();
  assertWorkOwner(input.workId, u);
  const db = getDb();
  const chapter = db
    .prepare(`SELECT id, idx, title, draft, final FROM chapters WHERE id = ? AND work_id = ?`)
    .get(input.chapterId, input.workId) as
    | { id: number; idx: number; title: string; draft: string; final: string }
    | undefined;
  if (!chapter) throw new Error('章节不存在');
  const paragraphs = splitParagraphs(chapter.draft || chapter.final || '');
  if (!paragraphs.length) throw new Error('本章还没有正文');
  const chunks = chunkParagraphs(paragraphs, 12, 2200);
  if (input.batchIndex < 0 || input.batchIndex >= chunks.length) throw new Error('本批已超出正文范围');
  const chunk = chunks[input.batchIndex];

  const characters = db.prepare(`SELECT name, profile FROM characters WHERE work_id = ?`).all(input.workId) as {
    name: string;
    profile: string;
  }[];
  const rules = db.prepare(`SELECT content FROM world_rules WHERE work_id = ?`).all(input.workId) as { content: string }[];

  const prompt = qaPrompt(kind === 'proofread' ? 'qa_proofread' : 'qa_deai', {
    setup: setupDigest(characters, rules),
    paragraphs: numberedParagraphs(chunk),
  });

  const result = await generate({
    taskKey: kind,
    prompt,
    user: u,
    module: kind === 'proofread' ? 'AI 纠错' : 'AI 去痕',
    workId: input.workId,
    chapterId: chapter.id,
    modelId: input.modelId ?? null,
    expectedOutputTokens: 1200,
    maxTokens: 2400,
    temperature: kind === 'proofread' ? 0.2 : 0.6,
    useCache: false,
    validate: (content) => {
      const parsed = extractJSON<{ items?: unknown }>(content, {});
      if (!parsed || !Array.isArray(parsed.items)) throw new Error('校对结构解析失败');
      return parsed;
    },
  });
  const parsed = extractJSON<{ items?: unknown }>(result.content, {});
  const items = normalizeItems(parsed.items, chunk.start, chunk.paragraphs.length);
  if (kind === 'deai') {
    // 去痕不区分确定/建议，统一按建议处理
    items.forEach((it) => {
      it.level = 'suggest';
      it.kind = 'ai_flavor';
    });
  }

  let reportId = input.reportId;
  if (!reportId) {
    reportId = Number(
      db
        .prepare(
          `INSERT INTO qa_reports (work_id, kind, scope, scope_id, scope_label, status, items, summary, meta)
           VALUES (?, ?, 'chapter', ?, ?, 'partial', '[]', '', '{}')`
        )
        .run(
          input.workId,
          kind,
          chapter.id,
          `${kind === 'proofread' ? '纠错' : '去痕'} · 第 ${chapter.idx} 章 · ${chapter.title}`.slice(0, 60)
        ).lastInsertRowid
    );
  }
  const existing = db.prepare(`SELECT items, meta FROM qa_reports WHERE id = ? AND work_id = ?`).get(reportId, input.workId) as
    | { items: string; meta: string }
    | undefined;
  if (!existing) throw new Error('报告不存在');
  const prevItems = parseJSON<QaItem[]>(existing.items, []);
  const prevMeta = parseJSON<{ doneBatches?: number; batchTotal?: number; cost?: number }>(existing.meta, {});
  const merged = [...prevItems, ...items]
    .filter((it, i, arr) => arr.findIndex((x) => x.para === it.para && x.before === it.before && x.after === it.after) === i)
    .map((it) => ({ ...it, state: it.state ?? 'pending' }));
  const doneBatches = Math.max(prevMeta.doneBatches || 0, input.batchIndex + 1);
  const meta = { doneBatches, batchTotal: chunks.length, cost: (prevMeta.cost || 0) + (result.cost || 0) };
  db.prepare(`UPDATE qa_reports SET items = ?, meta = ?, status = ?, summary = ? WHERE id = ?`).run(
    JSON.stringify(merged),
    JSON.stringify(meta),
    doneBatches >= chunks.length ? 'ready' : 'partial',
    kind === 'proofread' ? `确定 ${merged.filter((i) => i.level === 'certain').length} 条 · 建议 ${merged.filter((i) => i.level === 'suggest').length} 条` : `共 ${merged.length} 处 AI 味`,
    reportId
  );

  return {
    ok: true as const,
    reportId,
    items,
    progress: { done: doneBatches, total: chunks.length },
    meta: { cost: result.cost, model: result.modelLabel },
  };
}

/** AI 纠错 · 单章分批 */
export async function proofreadBatchAction(input: {
  workId: number;
  chapterId: number;
  reportId: number | null;
  batchIndex: number;
  modelId?: number | null;
}) {
  try {
    return await runTextQaBatch('proofread', input);
  } catch (e) {
    return fail(e, '纠错失败');
  }
}

/** AI 去痕 · 单章分批 */
export async function deaiBatchAction(input: {
  workId: number;
  chapterId: number;
  reportId: number | null;
  batchIndex: number;
  modelId?: number | null;
}) {
  try {
    return await runTextQaBatch('deai', input);
  } catch (e) {
    return fail(e, '去痕失败');
  }
}

/**
 * 应用纠错 / 去痕结果：只替换逐字定位到的片段，找不到的条目返回 stale，不做模糊替换。
 * 走编辑器同一条保存链路，保留章节版本与字数统计口径。
 */
export async function applyQaFixesAction(
  workId: number,
  chapterId: number,
  items: { para: number; before: string; after: string }[]
) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    if (!items.length) throw new Error('没有可应用的修改');
    const row = getDb()
      .prepare(`SELECT id, draft, final FROM chapters WHERE id = ? AND work_id = ?`)
      .get(chapterId, workId) as { id: number; draft: string; final: string } | undefined;
    if (!row) throw new Error('章节不存在');
    const raw = row.draft || row.final || '';
    const paragraphs = splitParagraphs(raw);

    // 段落在原文中的偏移，用于「只改这一段里的这一处」
    const positions: ({ start: number; end: number } | null)[] = [];
    let cursor = 0;
    for (const p of paragraphs) {
      const at = raw.indexOf(p, cursor);
      if (at < 0) {
        positions.push(null);
        continue;
      }
      positions.push({ start: at, end: at + p.length });
      cursor = at + p.length;
    }

    const applied: number[] = [];
    const stale: number[] = [];
    const byPara = new Map<number, { index: number; before: string; after: string }[]>();
    items.forEach((it, index) => {
      const list = byPara.get(it.para) || [];
      list.push({ index, before: it.before, after: it.after });
      byPara.set(it.para, list);
    });

    let out = raw;
    // 从后往前改，避免前面的替换影响后面的偏移
    for (const [para, list] of Array.from(byPara.entries()).sort((a, b) => b[0] - a[0])) {
      const pos = positions[para - 1];
      if (!pos) {
        list.forEach((it) => stale.push(it.index));
        continue;
      }
      let seg = out.slice(pos.start, pos.end);
      for (const it of list) {
        const at = seg.indexOf(it.before);
        if (at < 0) {
          stale.push(it.index);
          continue;
        }
        seg = seg.slice(0, at) + it.after + seg.slice(at + it.before.length);
        applied.push(it.index);
      }
      out = out.slice(0, pos.start) + seg + out.slice(pos.end);
    }

    if (!applied.length) return { ok: true as const, applied: [] as number[], appliedCount: 0, stale: stale.length, words: 0 };
    const saved = await saveChapterContentAction(chapterId, out);
    if (!saved.ok) throw new Error(saved.error || '保存失败');
    revalidatePath(`/app/works/${workId}`);
    return { ok: true as const, applied, appliedCount: applied.length, stale: stale.length, words: countWords(out) };
  } catch (e) {
    return fail(e, '应用修改失败');
  }
}


