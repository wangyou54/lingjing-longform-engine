import { getDb } from '../db';
import { assertWorkOwner } from '../auth';
import { buildMemoryBundle, buildChapterPrompt, formatCharacters, formatForeshadowings, memoryStats } from '../memory';
import { generate, type GenerateResult } from './gateway';
import type { Chapter, User, Work } from '../types';
import { countWords, extractJSON, parseJSON } from '../utils';
import { consistencyPrompt, polishPrompt, summaryPrompt, toolPrompt } from '../prompts';
import type { ConsistencyIssue } from '../checks';

export async function generateChapterContent(user: User, chapterId: number, modelId?: number | null) {
  const db = getDb();
  const chapter = db.prepare(`SELECT * FROM chapters WHERE id = ?`).get(chapterId) as Chapter | undefined;
  if (!chapter) throw new Error('章节不存在');
  assertWorkOwner(chapter.work_id, user);
  const bundle = buildMemoryBundle(chapter.work_id, chapterId);
  const { prompt, blocks } = buildChapterPrompt(bundle);
  const stats = memoryStats(bundle);
  const result: GenerateResult = await generate({
    taskKey: 'write_chapter',
    prompt,
    user,
    module: '写作台',
    workId: chapter.work_id,
    chapterId,
    modelId,
    expectedOutputTokens: bundle.work.chapter_words,
    maxTokens: Math.min(8192, Math.max(2000, bundle.work.chapter_words * 2)),
  });
  const content = result.content.trim();
  const words = countWords(content);
  // 已定稿章节重新生成时，先把定稿文本存档，再让新草稿成为当前正文
  if (chapter.final) {
    db.prepare(`INSERT INTO chapter_versions (chapter_id, label, content) VALUES (?, '定稿快照 · 重新生成前', ?)`).run(
      chapterId,
      chapter.final
    );
  }
  db.prepare(
    `UPDATE chapters SET draft = ?, word_count = ?, final = '', status = 'generated', updated_at = datetime('now','localtime') WHERE id = ?`
  ).run(content, words, chapterId);
  db.prepare(`INSERT INTO chapter_versions (chapter_id, label, content) VALUES (?, ?, ?)`).run(
    chapterId,
    `AI 初稿 · ${result.modelLabel}`,
    content
  );
  for (const rule of bundle.rules) {
    if (rule.rule_type === 'fixed') db.prepare(`UPDATE world_rules SET referenced = 1 WHERE id = ?`).run(rule.id);
  }
  // 记录本章命中的技能包，用于市场卡片统计
  if (bundle.skills.length) {
    const insertSkill = db.prepare(`INSERT INTO skill_usage (work_id, chapter_id, skill_key) VALUES (?, ?, ?)`);
    for (const key of bundle.skills) insertSkill.run(chapter.work_id, chapterId, key);
  }
  return { ...result, chapter, prompt, blocks, stats };
}

export async function summarizeChapter(user: User, chapterId: number, modelId?: number | null) {
  const db = getDb();
  const chapter = db.prepare(`SELECT * FROM chapters WHERE id = ?`).get(chapterId) as Chapter | undefined;
  if (!chapter) throw new Error('章节不存在');
  assertWorkOwner(chapter.work_id, user);
  const content = chapter.final || chapter.draft;
  if (!content) throw new Error('本章还没有正文，无法生成摘要');
  const bundle = buildMemoryBundle(chapter.work_id, chapterId);
  const prompt = summaryPrompt(chapter, content);
  const result = await generate({
    taskKey: 'summarize_chapter',
    prompt,
    user,
    module: '章节摘要',
    workId: chapter.work_id,
    chapterId,
    modelId,
    expectedOutputTokens: 500,
    maxTokens: 1200,
    useCache: false,
  });
  const parsed = extractJSON<{
    core_event: string;
    character_changes: { name: string; state: string }[];
    reveals: string[];
    foreshadowing_in: string[];
    foreshadowing_out: string[];
  }>(result.content, {
    core_event: chapter.task_card || chapter.title,
    character_changes: [],
    reveals: [],
    foreshadowing_in: [],
    foreshadowing_out: [],
  });
  const existing = db.prepare(`SELECT id FROM summaries WHERE chapter_id = ?`).get(chapterId) as { id: number } | undefined;
  const values = {
    core_event: parsed.core_event || '',
    character_changes: JSON.stringify(parsed.character_changes || []),
    reveals: JSON.stringify(parsed.reveals || []),
    foreshadowing_in: JSON.stringify(parsed.foreshadowing_in || []),
    foreshadowing_out: JSON.stringify(parsed.foreshadowing_out || []),
  };
  let summaryId: number;
  if (existing) {
    db.prepare(
      `UPDATE summaries SET core_event = ?, character_changes = ?, reveals = ?, foreshadowing_in = ?, foreshadowing_out = ?, confirmed = 0 WHERE id = ?`
    ).run(values.core_event, values.character_changes, values.reveals, values.foreshadowing_in, values.foreshadowing_out, existing.id);
    summaryId = existing.id;
  } else {
    summaryId = Number(
      db
        .prepare(
          `INSERT INTO summaries (work_id, chapter_id, core_event, character_changes, reveals, foreshadowing_in, foreshadowing_out, confirmed)
           VALUES (?, ?, ?, ?, ?, ?, ?, 0)`
        )
        .run(
          chapter.work_id,
          chapterId,
          values.core_event,
          values.character_changes,
          values.reveals,
          values.foreshadowing_in,
          values.foreshadowing_out
        ).lastInsertRowid
    );
  }
  return { ...result, summaryId, parsed: { ...parsed, core_event: values.core_event } };
}

export async function polishChapterContent(
  user: User,
  chapterId: number,
  content: string,
  modelId?: number | null,
  characters?: { name: string; profile: string }[]
) {
  const db = getDb();
  const chapter = db.prepare(`SELECT * FROM chapters WHERE id = ?`).get(chapterId) as Chapter | undefined;
  if (!chapter) throw new Error('章节不存在');
  assertWorkOwner(chapter.work_id, user);
  const text = content.trim();
  if (!text) throw new Error('没有可润色的正文');
  const chars =
    characters && characters.length
      ? characters
      : (db.prepare(`SELECT name, profile FROM characters WHERE work_id = ?`).all(chapter.work_id) as {
          name: string;
          profile: string;
        }[]);
  const prompt = polishPrompt(chapter.work_id, chars, text);
  const result = await generate({
    taskKey: 'polish',
    prompt,
    user,
    module: '润色改写',
    workId: chapter.work_id,
    chapterId,
    modelId,
    expectedOutputTokens: countWords(text),
    maxTokens: Math.max(1200, countWords(text) * 2),
    useCache: false,
  });
  return { ...result, original: text };
}

export async function runConsistency(
  user: User,
  workId: number,
  volumeId: number | null,
  modelId?: number | null
) {
  const db = getDb();
  assertWorkOwner(workId, user);
  const work = db.prepare(`SELECT * FROM works WHERE id = ?`).get(workId) as Work;
  const volume = volumeId
    ? (db.prepare(`SELECT * FROM volumes WHERE id = ? AND work_id = ?`).get(volumeId, workId) as any)
    : null;
  const chapters = db
    .prepare(
      volumeId
        ? `SELECT * FROM chapters WHERE work_id = ? AND volume_id = ? AND (final != '' OR draft != '') ORDER BY idx`
        : `SELECT * FROM chapters WHERE work_id = ? AND (final != '' OR draft != '') ORDER BY idx`
    )
    .all(...(volumeId ? [workId, volumeId] : [workId])) as Chapter[];
  if (!chapters.length) throw new Error('本卷还没有正文可供审查');
  const bundle = buildMemoryBundle(workId, chapters[0].id);
  const prompt = consistencyPrompt(workId, volumeId ?? 0, volume?.title ?? '全书', chapters);
  const result = await generate({
    taskKey: 'consistency_check',
    prompt,
    user,
    module: '一致性检查',
    workId,
    chapterId: chapters[0].id,
    modelId,
    expectedOutputTokens: 1200,
    maxTokens: 2400,
    useCache: false,
  });
  const parsed = extractJSON<{ issues?: ConsistencyIssue[] } | ConsistencyIssue[]>(result.content, { issues: [] });
  const aiIssues = Array.isArray(parsed) ? parsed : parsed.issues ?? [];
  const reportId = Number(
    db
      .prepare(`INSERT INTO consistency_reports (work_id, volume_id, issues, summary) VALUES (?, ?, ?, ?)`)
      .run(
        workId,
        volumeId,
        JSON.stringify(aiIssues),
        `${volume?.title ?? '全书'}共审查 ${chapters.length} 章；AI 疑似问题 ${aiIssues.length} 条，另附结构化规则审查结果。`
      ).lastInsertRowid
  );
  return { ...result, reportId, aiIssues, chapters: chapters.length, volumeTitle: volume?.title ?? '全书' };
}

export async function generateChapterOutlineAI(
  user: User,
  chapterId: number,
  modelId?: number | null,
  requirement = ''
) {
  const db = getDb();
  const chapter = db.prepare(`SELECT * FROM chapters WHERE id = ?`).get(chapterId) as Chapter | undefined;
  if (!chapter) throw new Error('章节不存在');
  assertWorkOwner(chapter.work_id, user);
  const work = db.prepare(`SELECT * FROM works WHERE id = ?`).get(chapter.work_id) as Work;
  const result = await generate({
    taskKey: 'outline_chapter',
    prompt: toolPrompt('chapter_outline', work, {
      idx: String(chapter.idx),
      title: chapter.title,
      task: chapter.task_card,
      task_type: chapter.task_type,
      rhythm: chapter.rhythm,
      hook: chapter.hook_type,
      requirement: requirement.trim(),
    }),
    user,
    module: '大纲规划',
    workId: chapter.work_id,
    chapterId,
    modelId,
    expectedOutputTokens: 800,
    useCache: false,
  });
  db.prepare(`UPDATE chapters SET outline = ?, updated_at = datetime('now','localtime') WHERE id = ?`).run(
    result.content.trim(),
    chapterId
  );
  return result;
}

export async function generateVolumeOutlineAI(
  user: User,
  workId: number,
  data: { title: string; start_state?: string; core_conflict?: string; end_state?: string; chapter_count?: number; requirement?: string },
  modelId?: number | null
) {
  const db = getDb();
  assertWorkOwner(workId, user);
  const work = db.prepare(`SELECT * FROM works WHERE id = ?`).get(workId) as Work;
  const mainline = db.prepare(`SELECT * FROM mainlines WHERE work_id = ?`).get(workId) as any;
  const mainlineText = mainline
    ? `动机：${mainline.motivation}｜阻力：${mainline.obstacle}｜目标：${mainline.goal}｜代价：${mainline.cost}｜成长：${mainline.growth}`
    : '';
  return generate({
    taskKey: 'outline_volume',
    prompt: toolPrompt('volume_outline', work, {
      mainline: mainlineText,
      title: data.title,
      start_state: data.start_state || '',
      core_conflict: data.core_conflict || '',
      end_state: data.end_state || '',
      chapter_count: data.chapter_count ? String(data.chapter_count) : '',
      requirement: data.requirement || '',
    }),
    user,
    module: '大纲规划',
    workId,
    modelId,
    expectedOutputTokens: 1200,
    useCache: false,
  });
}

export function parsedSummary(summary: any) {
  return {
    id: summary.id,
    core_event: summary.core_event,
    character_changes: parseJSON(summary.character_changes, []),
    reveals: parseJSON(summary.reveals, []),
    foreshadowing_in: parseJSON(summary.foreshadowing_in, []),
    foreshadowing_out: parseJSON(summary.foreshadowing_out, []),
    confirmed: summary.confirmed,
  };
}

export function characterBlockForQuickCheck(workId: number) {
  const bundle = buildMemoryBundle(workId);
  return formatCharacters(bundle.characters);
}

export function foreshadowBlock(workId: number) {
  const bundle = buildMemoryBundle(workId);
  return formatForeshadowings(bundle.allForeshadowings);
}
