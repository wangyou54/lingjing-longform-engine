import { getDb } from './db';

/**
 * 一键出版包（方案 6.42.8）。
 *
 * 出版包 = 一次交付的冻结快照：正文清单 + 完稿检查结果 + 宣传素材 + 导出格式清单。
 * 两个硬规则：
 * - **不替用户发布到外部平台**，只产出本地可导出的包；
 * - **不覆盖正式作品**，新包只新增版本，旧包标记 superseded，可回滚查看。
 */

export interface PackCheck {
  code: string;
  level: 'error' | 'warn' | 'info';
  title: string;
  detail: string;
  chapterIdx?: number;
}

export interface PackManifest {
  title: string;
  author: string;
  genre: string;
  platform: string;
  synopsis: string;
  coverUrl: string;
  totalWords: number;
  chapterCount: number;
  volumes: { idx: number; title: string; chapters: number; words: number }[];
  chapters: { id: number; idx: number; title: string; words: number; volume: number }[];
  /** 宣传素材：书名候选 / 标签 / 金句 */
  marketing: { titles: string[]; tags: string[]; quotes: string[] };
  /** 导出格式清单（对应 lib/export 已有能力） */
  formats: { key: string; label: string; available: boolean; note: string }[];
  frozenAt: string;
}

const EXPORT_FORMATS = [
  { key: 'txt', label: 'TXT', note: '纯文本，平台投稿最通用' },
  { key: 'md', label: 'Markdown', note: '带标题层级，便于二次编辑' },
  { key: 'docx', label: 'Word', note: '可加封面页与版权信息' },
  { key: 'pdf', label: 'PDF', note: '排版交付，适合打印与审阅' },
  { key: 'epub', label: 'EPUB', note: '电子书格式，带目录' },
  { key: 'script', label: '剧本格式', note: '转影视/有声改编用' },
];

/** 完稿检查：只报事实与可修项，不输出模糊总分 */
export function packChecks(workId: number): PackCheck[] {
  const db = getDb();
  const out: PackCheck[] = [];
  const work = db.prepare(`SELECT * FROM works WHERE id = ?`).get(workId) as
    | { title: string; synopsis: string; cover_url: string | null; status: string }
    | undefined;
  if (!work) return [{ code: 'no_work', level: 'error', title: '作品不存在', detail: '' }];

  const rows = db
    .prepare(
      `SELECT id, idx, title, status, length(COALESCE(NULLIF(final,''), draft)) AS chars,
              COALESCE(NULLIF(final,''), draft) <> '' AS has_body, volume_id
       FROM chapters WHERE work_id = ? ORDER BY idx ASC`
    )
    .all(workId) as { id: number; idx: number; title: string; status: string; chars: number; has_body: number; volume_id: number }[];

  if (!rows.length) return [{ code: 'no_chapter', level: 'error', title: '还没有章节', detail: '至少要先有章节才能生成出版包。' }];

  const empty = rows.filter((r) => !r.has_body);
  if (empty.length) {
    out.push({
      code: 'empty_chapter',
      level: 'error',
      title: `${empty.length} 章没有正文`,
      detail: `第 ${empty.slice(0, 6).map((r) => r.idx).join('、')} 章为空。出版包要求每章都有章名和正文。`,
      chapterIdx: empty[0].idx,
    });
  }

  const nameless = rows.filter((r) => !String(r.title || '').trim() || /^第\s*\d+\s*章$/.test(String(r.title).trim()));
  if (nameless.length) {
    out.push({
      code: 'placeholder_title',
      level: 'warn',
      title: `${nameless.length} 章仍是占位章名`,
      detail: `第 ${nameless.slice(0, 6).map((r) => r.idx).join('、')} 章的章名只有「第 N 章」，读者在目录里看不出内容。`,
      chapterIdx: nameless[0].idx,
    });
  }

  // 章节序号连续性
  const idxs = rows.map((r) => r.idx);
  const gaps: number[] = [];
  for (let i = 1; i < idxs.length; i++) if (idxs[i] !== idxs[i - 1] + 1) gaps.push(idxs[i - 1]);
  if (gaps.length) {
    out.push({
      code: 'idx_gap',
      level: 'warn',
      title: `章节序号有 ${gaps.length} 处跳号`,
      detail: `断点在第 ${gaps.slice(0, 5).join('、')} 章之后。导出时目录会显得不连续。`,
    });
  }

  const drafts = rows.filter((r) => r.has_body && r.status !== 'final');
  if (drafts.length) {
    out.push({
      code: 'not_final',
      level: 'warn',
      title: `${drafts.length} 章仍是草稿`,
      detail: `第 ${drafts.slice(0, 6).map((r) => r.idx).join('、')} 章没定稿。出版包会冻结当前内容，定稿后建议重新生成新版本。`,
      chapterIdx: drafts[0].idx,
    });
  }

  const short = rows.filter((r) => r.has_body && Number(r.chars) < 800);
  if (short.length) {
    out.push({
      code: 'too_short',
      level: 'warn',
      title: `${short.length} 章不足 800 字`,
      detail: `第 ${short.slice(0, 6).map((r) => r.idx).join('、')} 章偏短，可能是残章。`,
      chapterIdx: short[0].idx,
    });
  }

  const pendingFs = (
    db.prepare(`SELECT COUNT(*) AS n FROM foreshadowings WHERE work_id = ? AND status IN ('pending','progress')`).get(workId) as { n: number }
  ).n;
  if (pendingFs) {
    out.push({
      code: 'foreshadow_open',
      level: 'warn',
      title: `${pendingFs} 条伏笔未回收`,
      detail: '完稿前建议先过一遍伏笔保险箱，确认哪些是留给续作的、哪些是漏掉的。',
    });
  }

  const unconfirmed = (
    db
      .prepare(
        `SELECT COUNT(*) AS n FROM chapters c WHERE c.work_id = ?
           AND COALESCE(NULLIF(c.final,''), c.draft) <> ''
           AND NOT EXISTS (SELECT 1 FROM summaries s WHERE s.chapter_id = c.id AND s.confirmed = 1)`
      )
      .get(workId) as { n: number }
  ).n;
  if (unconfirmed) {
    out.push({
      code: 'summary_pending',
      level: 'info',
      title: `${unconfirmed} 章摘要未确认`,
      detail: '不影响导出，但会影响后续续写与记忆一致性。',
    });
  }

  if (!String(work.synopsis || '').trim()) {
    out.push({ code: 'no_synopsis', level: 'warn', title: '还没有简介', detail: '出版包的宣传素材需要简介，投稿平台也必填。' });
  }
  if (!work.cover_url) {
    out.push({ code: 'no_cover', level: 'info', title: '还没有封面', detail: '可以用「能力广场」生成封面后再生成出版包。' });
  }

  return out;
}

/** 从正文里挑可用于宣传的句子：短、有情绪或转折、不是对话标签 */
function pickQuotes(texts: string[], limit = 5): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const t of texts) {
    for (const raw of t.split(/(?<=[。！？…])/)) {
      const s = raw.trim().replace(/^[「“"]|[」”"]$/g, '');
      if (s.length < 12 || s.length > 48) continue;
      if (/^(他|她|我)?(说|问|答|道)[：:]?$/.test(s)) continue;
      if (!/[，。！？…—]/.test(s)) continue;
      if (seen.has(s)) continue;
      seen.add(s);
      out.push(s);
      if (out.length >= limit) return out;
    }
  }
  return out;
}

export function buildManifest(workId: number): PackManifest | null {
  const db = getDb();
  const work = db
    .prepare(`SELECT w.*, u.name AS author FROM works w JOIN users u ON u.id = w.user_id WHERE w.id = ?`)
    .get(workId) as
    | { title: string; genre: string; platform: string; synopsis: string; cover_url: string | null; author: string }
    | undefined;
  if (!work) return null;

  const rows = db
    .prepare(
      `SELECT c.id, c.idx, c.title, c.volume_id, v.idx AS volume_idx, v.title AS volume_title,
              length(COALESCE(NULLIF(c.final,''), c.draft)) AS chars,
              COALESCE(NULLIF(c.final,''), c.draft) AS body
       FROM chapters c JOIN volumes v ON v.id = c.volume_id
       WHERE c.work_id = ? ORDER BY c.idx ASC`
    )
    .all(workId) as {
    id: number;
    idx: number;
    title: string;
    volume_id: number;
    volume_idx: number;
    volume_title: string;
    chars: number;
    body: string;
  }[];

  const volumesMap = new Map<number, { idx: number; title: string; chapters: number; words: number }>();
  for (const r of rows) {
    const cur = volumesMap.get(r.volume_id) || { idx: r.volume_idx, title: r.volume_title, chapters: 0, words: 0 };
    cur.chapters += 1;
    cur.words += Number(r.chars || 0);
    volumesMap.set(r.volume_id, cur);
  }

  const totalWords = rows.reduce((s, r) => s + Number(r.chars || 0), 0);
  const tags = [work.genre, '长篇连载', work.platform].filter(Boolean);
  const titles = [work.title, `${work.title}（完结）`, `${work.title}·终章`].filter((v, i, a) => a.indexOf(v) === i);

  return {
    title: work.title,
    author: work.author,
    genre: work.genre,
    platform: work.platform,
    synopsis: work.synopsis,
    coverUrl: work.cover_url || '',
    totalWords,
    chapterCount: rows.length,
    volumes: [...volumesMap.values()].sort((a, b) => a.idx - b.idx),
    chapters: rows.map((r) => ({ id: r.id, idx: r.idx, title: r.title, words: Number(r.chars || 0), volume: r.volume_idx })),
    marketing: {
      titles,
      tags,
      quotes: pickQuotes(rows.slice(0, 20).map((r) => r.body).filter(Boolean)),
    },
    formats: EXPORT_FORMATS.map((f) => ({
      ...f,
      available: rows.some((r) => r.chars > 0),
    })),
    frozenAt: new Date().toLocaleString('sv-SE').replace('T', ' ').slice(0, 19),
  };
}

export interface PublishPack {
  id: number;
  work_id: number;
  version: number;
  label: string;
  manifest: string;
  checks: string;
  chapter_count: number;
  word_count: number;
  formats: string;
  status: 'frozen' | 'superseded';
  created_by: number | null;
  note: string;
  created_at: string;
}

/** 生成新出版包：有 error 级检查时拒绝冻结，避免交付残稿 */
export function buildPublishPack(
  workId: number,
  userId: number,
  opts: { label?: string; note?: string; force?: boolean } = {}
): { ok: boolean; id?: number; version?: number; error?: string; checks?: PackCheck[] } {
  const db = getDb();
  const checks = packChecks(workId);
  const blocking = checks.filter((c) => c.level === 'error');
  if (blocking.length && !opts.force) {
    return { ok: false, error: `有 ${blocking.length} 个阻断项，先修好再生成出版包：${blocking[0].title}`, checks };
  }

  const manifest = buildManifest(workId);
  if (!manifest) return { ok: false, error: '作品不存在', checks };

  const last = db.prepare(`SELECT MAX(version) AS v FROM publish_packs WHERE work_id = ?`).get(workId) as { v: number | null };
  const version = Number(last.v || 0) + 1;

  const info = db
    .prepare(
      `INSERT INTO publish_packs (work_id, version, label, manifest, checks, chapter_count, word_count, formats, status, created_by, note)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'frozen', ?, ?)`
    )
    .run(
      workId,
      version,
      String(opts.label || `出版包 v${version}`).slice(0, 60),
      JSON.stringify(manifest),
      JSON.stringify(checks),
      manifest.chapterCount,
      manifest.totalWords,
      JSON.stringify(manifest.formats.map((f) => f.key)),
      userId,
      String(opts.note || '').slice(0, 300)
    );

  // 旧版本统一标记为 superseded：可回看、可重导，但不作为当前交付物
  db.prepare(`UPDATE publish_packs SET status = 'superseded' WHERE work_id = ? AND id <> ? AND status = 'frozen'`).run(
    workId,
    Number(info.lastInsertRowid)
  );

  return { ok: true, id: Number(info.lastInsertRowid), version, checks };
}

export function listPacks(workId: number): PublishPack[] {
  return getDb().prepare(`SELECT * FROM publish_packs WHERE work_id = ? ORDER BY id DESC`).all(workId) as PublishPack[];
}

export function getPack(workId: number, id: number): PublishPack | undefined {
  return getDb().prepare(`SELECT * FROM publish_packs WHERE id = ? AND work_id = ?`).get(id, workId) as PublishPack | undefined;
}

/** 回滚：把指定版本重新设为当前交付物，不修改正文 */
export function restorePack(workId: number, id: number): { ok: boolean; error?: string } {
  const db = getDb();
  const pack = getPack(workId, id);
  if (!pack) return { ok: false, error: '出版包不存在' };
  db.prepare(`UPDATE publish_packs SET status = 'superseded' WHERE work_id = ? AND id <> ?`).run(workId, id);
  db.prepare(`UPDATE publish_packs SET status = 'frozen' WHERE id = ?`).run(id);
  return { ok: true };
}

export function deletePack(workId: number, id: number): { ok: boolean; error?: string } {
  const r = getDb().prepare(`DELETE FROM publish_packs WHERE id = ? AND work_id = ? AND status = 'superseded'`).run(id, workId);
  return r.changes ? { ok: true } : { ok: false, error: '只能删除已被替换的旧版本' };
}

/**
 * 重导时的差异：当前正文与某个出版包冻结时的差异，用于「只重导受影响文件」。
 * 只比章节集合与字数，不 diff 全文（全文 diff 放在版本时光机里做）。
 */
export function packDiff(workId: number, packId: number): { changed: string[]; added: number; removed: number } | { error: string } {
  const pack = getPack(workId, packId);
  if (!pack) return { error: '出版包不存在' };
  const frozen = JSON.parse(pack.manifest) as PackManifest;
  const current = buildManifest(workId);
  if (!current) return { error: '作品不存在' };

  const changed: string[] = [];
  for (const c of current.chapters) {
    const old = frozen.chapters.find((x) => x.id === c.id);
    if (!old) changed.push(`新增第 ${c.idx} 章「${c.title}」`);
    else if (old.words !== c.words) changed.push(`第 ${c.idx} 章字数 ${old.words} → ${c.words}`);
    else if (old.title !== c.title) changed.push(`第 ${c.idx} 章章名已改`);
  }
  const removed = frozen.chapters.filter((x) => !current.chapters.some((c) => c.id === x.id)).length;
  return { changed, added: changed.length, removed };
}
