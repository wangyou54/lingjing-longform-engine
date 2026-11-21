import { getDb } from '../db';
import { assertWorkOwner, workRoleFor } from '../auth';
import { buildMemoryBundle, buildChapterPrompt, formatCharacters, formatForeshadowings, memoryStats } from '../memory';
import { addRunStep, finishRun, startRun } from '../run-trace';
import { generate, generateStream, type GenerateResult } from './gateway';
import type { Chapter, User, Work } from '../types';
import { countWords, extractJSON, parseJSON } from '../utils';
import { consistencyPrompt, polishPrompt, summaryPrompt, toolPrompt } from '../prompts';
import type { ConsistencyIssue } from '../checks';

export async function generateChapterContent(user: User, chapterId: number, modelId?: number | null, skillKeys?: string[]) {
  const db = getDb();
  const chapter = db.prepare(`SELECT * FROM chapters WHERE id = ?`).get(chapterId) as Chapter | undefined;
  if (!chapter) throw new Error('章节不存在');
  assertWorkOwner(chapter.work_id, user);
  const started = Date.now();
  const runId = startRun({ workId: chapter.work_id, chapterId, taskKey: 'write_chapter', module: '写作台' });
  const bundle = buildMemoryBundle(chapter.work_id, chapterId, skillKeys);
  const { prompt, blocks, skillReport } = buildChapterPrompt(bundle);
  const stats = memoryStats(bundle);
  addRunStep(runId, {
    name: '装配上下文',
    outputSummary: `${stats.characters} 个人物 / ${stats.rules} 条规则 / ${stats.summaries} 条摘要 / ${stats.foreshadowings} 条伏笔`,
    operation: 'buildMemoryBundle',
  });
  addRunStep(runId, {
    name: '组装提示词',
    outputSummary: `${prompt.length} 字 · ${Object.keys(blocks).length} 个上下文块`,
    operation: 'buildChapterPrompt',
  });
  let result: GenerateResult;
  try {
    result = await generate({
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
  } catch (e) {
    finishRun(runId, {
      status: 'failed',
      latencyMs: Date.now() - started,
      errorMessage: e instanceof Error ? e.message : '生成失败',
    });
    throw e;
  }
  addRunStep(runId, {
    name: '模型生成',
    outputSummary: `${result.modelLabel} · ${result.outputTokens} tokens`,
    operation: 'chat.completions',
    latencyMs: Date.now() - started,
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
  addRunStep(runId, {
    name: '写入草稿',
    outputSummary: `${words} 字 · 已留版本快照`,
    operation: 'chapters.update',
  });
  finishRun(runId, {
    status: 'success',
    model: result.modelLabel,
    inputTokens: result.inputTokens,
    outputTokens: result.outputTokens,
    points: result.cost,
    latencyMs: Date.now() - started,
  });
  return { ...result, chapter, prompt, blocks, stats, skillReport };
}

/**
 * 只生成不落库：给多模型对比用。
 * generateChapterContent 会直接覆盖 draft 并写版本，两次调用会互相覆盖，
 * 所以对比场景需要这个只读版本，由用户选定后再显式写入。
 */
export async function previewChapterContent(user: User, chapterId: number, modelId: number) {
  const db = getDb();
  const chapter = db.prepare(`SELECT * FROM chapters WHERE id = ?`).get(chapterId) as Chapter | undefined;
  if (!chapter) throw new Error('章节不存在');
  const role = workRoleFor(chapter.work_id, user);
  if (!role) throw new Error('无权访问该作品');
  if (role !== 'owner' && role !== 'editor') throw new Error(role === 'reviewer' ? '审阅成员不能使用 AI 生成' : '只读成员不能使用 AI 生成');
  const bundle = buildMemoryBundle(chapter.work_id, chapterId);
  const { prompt } = buildChapterPrompt(bundle);
  const result = await generate({
    taskKey: 'write_chapter',
    prompt,
    user,
    module: '多模型对比',
    workId: chapter.work_id,
    chapterId,
    modelId,
    expectedOutputTokens: bundle.work.chapter_words,
    maxTokens: Math.min(8192, Math.max(2000, bundle.work.chapter_words * 2)),
    useCache: false,
  });
  return {
    content: result.content.trim(),
    model: result.modelLabel,
    cost: result.cost,
    words: countWords(result.content),
  };
}

/**
 * 流式生成整章：边生成边回传，落库逻辑与 generateChapterContent 保持一致。
 * 中断（用户点停止 / 连接断开）时已扣积分按失败全额退还。
 */
export async function generateChapterStream(
  user: User,
  chapterId: number,
  modelId: number | null | undefined,
  onDelta: (delta: string) => void,
  onModel?: (info: { model: string; modelId: number }) => void,
  signal?: AbortSignal,
  skillKeys?: string[]
) {
  const db = getDb();
  const chapter = db.prepare(`SELECT * FROM chapters WHERE id = ?`).get(chapterId) as Chapter | undefined;
  if (!chapter) throw new Error('章节不存在');
  assertWorkOwner(chapter.work_id, user);
  const started = Date.now();
  const runId = startRun({ workId: chapter.work_id, chapterId, taskKey: 'write_chapter', module: '写作台 · 流式' });
  const bundle = buildMemoryBundle(chapter.work_id, chapterId, skillKeys);
  const { prompt, blocks, skillReport } = buildChapterPrompt(bundle);
  const stats = memoryStats(bundle);
  addRunStep(runId, {
    name: '装配上下文',
    outputSummary: `${stats.characters} 个人物 / ${stats.rules} 条规则 / ${stats.summaries} 条摘要 / ${stats.foreshadowings} 条伏笔`,
    operation: 'buildMemoryBundle',
  });
  addRunStep(runId, {
    name: '组装提示词',
    outputSummary: `${prompt.length} 字 · ${Object.keys(blocks).length} 个上下文块`,
    operation: 'buildChapterPrompt',
  });

  let result: GenerateResult;
  try {
    result = await generateStream(
      {
        taskKey: 'write_chapter',
        prompt,
        user,
        module: '写作台',
        workId: chapter.work_id,
        chapterId,
        modelId: modelId ?? null,
        expectedOutputTokens: bundle.work.chapter_words,
        maxTokens: Math.min(8192, Math.max(2000, bundle.work.chapter_words * 2)),
        note: '流式生成整章',
        signal,
      },
      onDelta,
      onModel
    );
  } catch (e) {
    finishRun(runId, {
      status: signal?.aborted ? 'cancelled' : 'failed',
      latencyMs: Date.now() - started,
      errorMessage: e instanceof Error ? e.message : signal?.aborted ? '用户停止生成' : '生成失败',
    });
    throw e;
  }
  addRunStep(runId, {
    name: '模型生成',
    outputSummary: `${result.modelLabel} · ${result.outputTokens} tokens`,
    operation: 'chat.completions · stream',
    latencyMs: Date.now() - started,
  });

  const content = result.content.trim();
  const words = countWords(content);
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
    `AI 初稿 · ${result.modelLabel}（流式）`,
    content
  );
  for (const rule of bundle.rules) {
    if (rule.rule_type === 'fixed') db.prepare(`UPDATE world_rules SET referenced = 1 WHERE id = ?`).run(rule.id);
  }
  if (bundle.skills.length) {
    const insertSkill = db.prepare(`INSERT INTO skill_usage (work_id, chapter_id, skill_key) VALUES (?, ?, ?)`);
    for (const key of bundle.skills) insertSkill.run(chapter.work_id, chapterId, key);
  }
  addRunStep(runId, {
    name: '写入草稿',
    outputSummary: `${words} 字 · 已留版本快照`,
    operation: 'chapters.update',
  });
  finishRun(runId, {
    status: 'success',
    model: result.modelLabel,
    inputTokens: result.inputTokens,
    outputTokens: result.outputTokens,
    points: result.cost,
    latencyMs: Date.now() - started,
  });
  return { ...result, chapter, stats, words, skillReport };
}

/**
 * 分段生成长章：超过单次输出上限时长章容易被截断或后段走样，
 * 这里按约 900 字一段接力生成，每段都带着「已写部分的末尾片段」，保证衔接。
 * 计费用按 token 计费的任务键，多段累加与一次性生成成本相当，不会重复收整章固定价。
 */
export async function generateChapterSegments(
  user: User,
  chapterId: number,
  modelId: number | null | undefined,
  onDelta: (delta: string) => void,
  onStatus?: (text: string) => void,
  signal?: AbortSignal,
  skillKeys?: string[]
) {
  const db = getDb();
  const chapter = db.prepare(`SELECT * FROM chapters WHERE id = ?`).get(chapterId) as Chapter | undefined;
  if (!chapter) throw new Error('章节不存在');
  assertWorkOwner(chapter.work_id, user);

  const bundle = buildMemoryBundle(chapter.work_id, chapterId, skillKeys);
  const { prompt: basePrompt, skillReport } = buildChapterPrompt(bundle);
  const stats = memoryStats(bundle);

  const target = Math.max(1200, bundle.work.chapter_words || 3000);
  const segmentWords = 900;
  // 段数限制在 2—4 段：每段按固定价计费，控制在 80—160 积分，与整章一口价基本对齐
  const total = Math.max(2, Math.min(4, Math.ceil(target / segmentWords)));

  let full = '';
  let totalCost = 0;
  let lastIn = 0;
  let lastOut = 0;
  let modelLabel = '';
  let interrupted = false;
  let failReason = '';

  for (let i = 1; i <= total; i++) {
    if (signal?.aborted) {
      interrupted = true;
      failReason = '已停止生成';
      break;
    }
    onStatus?.(`正在生成第 ${i} / ${total} 段…`);
    const tail = full.slice(-500);
    const segPrompt = `${basePrompt}

【分段写作说明】
本章共分 ${total} 段生成，你正在写第 ${i} 段，本段约 ${segmentWords} 字。

【已写部分（末尾片段）】
${tail || '（这是本章开头，还没有任何内容）'}

【本段要求】
1. ${i === 1 ? '从本章开头写起' : '严格承接上面的结尾继续写，不要复述、不要总结上文' }；
2. 只写本段，约 ${segmentWords} 字，在自然停顿处收束；
3. ${i === total ? '这是最后一段，把本章该落的钩子落下，收在本章该停的地方。' : '不要提前把本章写完，给后续段留出空间。'}
4. 只输出本段正文，不要段号、不要“第 X 段”之类的提示。`;

    const result = await (async () => {
      try {
        return await generateStream(
          {
            taskKey: 'write_chapter_seg',
            prompt: segPrompt,
            user,
            module: '写作台',
            workId: chapter.work_id,
            chapterId,
            modelId: modelId ?? null,
            expectedOutputTokens: segmentWords,
            maxTokens: Math.min(4096, segmentWords * 3),
            note: `分段生成 第 ${i}/${total} 段`,
            signal,
          },
          (delta) => {
            full += delta;
            onDelta(delta);
          }
        );
      } catch (e) {
        // 第一段就失败：没有可保留的内容，直接抛给调用方
        if (!full.trim()) throw e;
        // 后续段失败：保留已生成的部分，不让前面的努力白费
        interrupted = true;
        failReason = e instanceof Error ? e.message : '生成失败';
        return null;
      }
    })();

    if (!result) break;

    totalCost += result.cost;
    lastIn += result.inputTokens;
    lastOut += result.outputTokens;
    modelLabel = result.modelLabel;

    if (i < total) {
      full += '\n\n';
      onDelta('\n\n');
    }
  }

  const content = full.trim();
  if (!content) throw new Error('分段生成返回为空，请重试');
  const words = countWords(content);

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
    `AI 初稿 · ${modelLabel}（分段 ${total} 段）`,
    content
  );
  for (const rule of bundle.rules) {
    if (rule.rule_type === 'fixed') db.prepare(`UPDATE world_rules SET referenced = 1 WHERE id = ?`).run(rule.id);
  }
  if (bundle.skills.length) {
    const insertSkill = db.prepare(`INSERT INTO skill_usage (work_id, chapter_id, skill_key) VALUES (?, ?, ?)`);
    for (const key of bundle.skills) insertSkill.run(chapter.work_id, chapterId, key);
  }

  return {
    chapter,
    content,
    words,
    segments: total,
    stats,
    skillReport,
    cost: Math.round(totalCost * 10) / 10,
    inputTokens: lastIn,
    outputTokens: lastOut,
    modelLabel,
    interrupted,
    failReason,
  };
}

export async function summarizeChapter(user: User, chapterId: number, modelId?: number | null) {
  const db = getDb();
  const chapter = db.prepare(`SELECT * FROM chapters WHERE id = ?`).get(chapterId) as Chapter | undefined;
  if (!chapter) throw new Error('章节不存在');
  assertWorkOwner(chapter.work_id, user);
  const content = chapter.final || chapter.draft;
  if (!content) throw new Error('本章还没有正文，无法生成摘要');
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
    entity_changes: { type?: string; name: string; state?: string; note?: string }[];
    reveals: string[];
    foreshadowing_in: string[];
    foreshadowing_out: string[];
  }>(result.content, {
    core_event: chapter.task_card || chapter.title,
    character_changes: [],
    entity_changes: [],
    reveals: [],
    foreshadowing_in: [],
    foreshadowing_out: [],
  });
  const existing = db.prepare(`SELECT id FROM summaries WHERE chapter_id = ?`).get(chapterId) as { id: number } | undefined;
  const values = {
    core_event: parsed.core_event || '',
    character_changes: JSON.stringify(parsed.character_changes || []),
    entity_changes: JSON.stringify(parsed.entity_changes || []),
    reveals: JSON.stringify(parsed.reveals || []),
    foreshadowing_in: JSON.stringify(parsed.foreshadowing_in || []),
    foreshadowing_out: JSON.stringify(parsed.foreshadowing_out || []),
  };
  let summaryId: number;
  if (existing) {
    db.prepare(
      `UPDATE summaries SET core_event = ?, character_changes = ?, entity_changes = ?, reveals = ?, foreshadowing_in = ?, foreshadowing_out = ?, confirmed = 0 WHERE id = ?`
    ).run(
      values.core_event,
      values.character_changes,
      values.entity_changes,
      values.reveals,
      values.foreshadowing_in,
      values.foreshadowing_out,
      existing.id
    );
    summaryId = existing.id;
  } else {
    summaryId = Number(
      db
        .prepare(
          `INSERT INTO summaries (work_id, chapter_id, core_event, character_changes, entity_changes, reveals, foreshadowing_in, foreshadowing_out, confirmed)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)`
        )
        .run(
          chapter.work_id,
          chapterId,
          values.core_event,
          values.character_changes,
          values.entity_changes,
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

/**
 * 前情提要：只读已确认的章节摘要，不重读正文，边际成本极低。
 * voice=author 面向作者自己（我写到哪了）；voice=reader 可直接发平台当简介。
 */
export async function generateRecap(
  user: User,
  workId: number,
  opts: { scope?: 'recent' | 'all'; voice?: 'author' | 'reader'; modelId?: number | null } = {}
) {
  const db = getDb();
  const work = db.prepare(`SELECT * FROM works WHERE id = ?`).get(workId) as Work | undefined;
  if (!work) throw new Error('作品不存在');
  const role = workRoleFor(workId, user);
  if (!role) throw new Error('无权访问该作品');
  if (role !== 'owner' && role !== 'editor') throw new Error(role === 'reviewer' ? '审阅成员不能使用 AI 生成' : '只读成员不能使用 AI 生成');

  const scope = opts.scope ?? 'recent';
  const voice = opts.voice ?? 'author';
  const rows = db
    .prepare(
      `SELECT c.idx, c.title, s.core_event, s.character_changes, s.reveals, s.foreshadowing_in, s.foreshadowing_out
       FROM summaries s JOIN chapters c ON c.id = s.chapter_id
       WHERE s.work_id = ? AND s.confirmed = 1
       ORDER BY c.idx`
    )
    .all(workId) as {
    idx: number;
    title: string;
    core_event: string;
    character_changes: string;
    reveals: string;
    foreshadowing_in: string;
    foreshadowing_out: string;
  }[];

  if (!rows.length) throw new Error('还没有已确认的章节摘要。先在写作台生成并确认摘要，再生成前情提要。');

  const picked = scope === 'all' ? rows : rows.slice(-12);
  const lines = picked.map((r) => {
    const parts = [`第 ${r.idx} 章《${r.title}》：${r.core_event}`];
    const changes = parseJSON<string[]>(r.character_changes, []);
    const reveals = parseJSON<string[]>(r.reveals, []);
    const fin = parseJSON<string[]>(r.foreshadowing_in, []);
    if (changes.length) parts.push(`人物变化：${changes.join('；')}`);
    if (reveals.length) parts.push(`揭示：${reveals.join('；')}`);
    if (fin.length) parts.push(`埋下：${fin.join('；')}`);
    return parts.join('｜');
  });

  const prompt =
    voice === 'author'
      ? `你是作者的写作助理。根据下面的章节摘要，写一份给作者自己看的「写到哪了」回顾，帮助他快速接上状态。

【作品】${work.title}｜${work.genre}｜${work.pov}｜${work.tone}
【已确认摘要】
${lines.join('\n')}

【要求】
1. 500 字以内，用 3—5 个自然段，不要分条罗列，不要编号；
2. 说清三件事：主线推进到哪一步、主角当前处境与代价、还有哪些伏笔悬着未收；
3. 只输出回顾正文，不要标题、不要“以下是”之类的提示。`
      : `你是小说运营。根据下面的章节摘要，为读者写一段可直接放在作品简介或章节开头的「前情提要」。

【作品】${work.title}｜${work.genre}
【已确认摘要】
${lines.join('\n')}

【要求】
1. 300—400 字，一段或两段，语气克制不剧透结局；
2. 只交代读者此刻需要知道的前情，不评价、不用“本书讲述了”这类套话；
3. 只输出提要正文，不要标题。`;

  const result = await generate({
    taskKey: 'recap_generate',
    prompt,
    user,
    module: '前情提要',
    workId,
    modelId: opts.modelId ?? null,
    expectedOutputTokens: 600,
    maxTokens: 1200,
    useCache: true,
  });

  return {
    content: result.content.trim(),
    chapters: picked.length,
    voice,
    cost: result.cost,
    model: result.modelLabel,
    cacheHit: result.cacheHit,
  };
}
