'use server';

import { revalidatePath } from 'next/cache';
import { getDb } from '../db';
import { assertWorkOwner, getCurrentUser } from '../auth';
import { generate } from '../ai/gateway';
import { continuationPrompt } from '../prompts';
import { countWords, extractJSON, parseJSON } from '../utils';
import type { Chapter } from '../types';

async function user() {
  const u = await getCurrentUser();
  if (!u) throw new Error('请先登录');
  return u;
}

function invalidate(workId: number) {
  revalidatePath(`/app/works/${workId}`);
}

export async function importContinuation(workId: number, rawText: string) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    if (rawText.trim().length < 200) return { ok: false, error: '请至少粘贴 200 字已有正文' };
    const db = getDb();
    const existing = db.prepare(`SELECT id FROM continuations WHERE work_id = ?`).get(workId) as { id: number } | undefined;
    if (existing) {
      db.prepare(
        `UPDATE continuations SET raw_text = ?, stage = 1, structure_summary = '', extraction = '{}', goals = '', redlines = '', scores = '{}', plan = '', break_type = '', scale = '', applied = 0, updated_at = datetime('now','localtime') WHERE id = ?`
      ).run(rawText.trim(), existing.id);
    } else {
      db.prepare(`INSERT INTO continuations (work_id, stage, raw_text) VALUES (?, 1, ?)`).run(workId, rawText.trim());
    }
    invalidate(workId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '导入失败' };
  }
}

export async function analyzeContinuation(workId: number, _modelId?: number | null) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    const db = getDb();
    const row = db.prepare(`SELECT * FROM continuations WHERE work_id = ?`).get(workId) as any;
    if (!row || !row.raw_text) return { ok: false, error: '请先导入正文' };
    const result = await generate({
      taskKey: 'extract_continuation',
      prompt: continuationPrompt(row.raw_text),
      user: u,
      module: '续写中心',
      workId,
      expectedOutputTokens: 2000,
      maxTokens: 4000,
      useCache: false,
    });
    const parsed = extractJSON<any>(result.content, null);
    if (!parsed) return { ok: false, error: '拆解结果无法解析，请重试' };
    const chars = countWords(row.raw_text);
    const structure =
      parsed.structure ||
      `全文约 ${chars} 字，已拆解出 ${parsed.characters?.length ?? 0} 个人物、${parsed.rules?.length ?? 0} 条规则与 ${parsed.style?.samples?.length ?? 0} 段风格样本。当前剧情位置：${parsed.position || '待评估'}。`;
    const extraction = {
      characters: parsed.characters || [],
      rules: parsed.rules || [],
      timeline: parsed.timeline || [],
      style: parsed.style || { features: '', samples: [] },
      conflicts: parsed.conflicts || '',
      readerWant: parsed.readerWant || '',
      position: parsed.position || '',
    };
    const goals = `续写目标：在不提前揭开核心真相的前提下，推进“${extraction.conflicts || '旧稿留下的未解冲突'}”，回应读者对“${extraction.readerWant || '真相与代价'}”的期待；每个情节段结束时留下一个可回收的新钩子，并让主角付出与旧稿一致的代价。`;
    const redlines = [
      '不得改变旧稿中人物的性格底色、核心动机与行为准则。',
      '不得违反已提取的已定死世界观规则；新增设定只能进入留白区。',
      '不得让角色突然获得超出旧稿能力上限的力量或信息。',
      '不得搬运原文词句填充字数；续写必须推进新事件。',
      '不得提前回收旧稿保留到后期的核心伏笔。',
    ].join('\n');
    db.prepare(
      `UPDATE continuations SET stage = 2, structure_summary = ?, extraction = ?, goals = ?, redlines = ?, updated_at = datetime('now','localtime') WHERE id = ?`
    ).run(structure, JSON.stringify(extraction), goals, redlines, row.id);
    invalidate(workId);
    return {
      ok: true,
      structure,
      extraction,
      goals,
      redlines,
      meta: { cost: result.cost, model: result.modelLabel, via: result.via },
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '拆解失败' };
  }
}

export async function applyExtraction(workId: number) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    const db = getDb();
    const row = db.prepare(`SELECT * FROM continuations WHERE work_id = ?`).get(workId) as any;
    if (!row) return { ok: false, error: '还没有拆解结果' };
    const ex = parseJSON<any>(row.extraction, {});
    let characters = 0;
    let rules = 0;
    let timeline = 0;
    for (const c of ex.characters || []) {
      if (!c.name) continue;
      const exists = db.prepare(`SELECT id FROM characters WHERE work_id = ? AND name = ?`).get(workId, c.name);
      if (exists) continue;
      db.prepare(
        `INSERT INTO characters (work_id, name, tier, archetype, profile, locked_fields, current_state, first_chapter)
         VALUES (?, ?, ?, ?, ?, ?, ?, 1)`
      ).run(
        workId,
        c.name,
        c.tier || (characters === 0 ? 'lead' : 'support'),
        c.archetype || '从旧稿逆向提取',
        JSON.stringify({
          basic: c.basic || '',
          outer: c.personality || '',
          inner: c.personality || '',
          motive: c.motive || '',
          fear: c.fear || '',
          abilities: c.abilities || '',
          voice: c.voice || '',
          rules: c.rules || '',
          relations: '',
          arc: '',
          appearances: c.evidence || '旧稿',
        }),
        JSON.stringify(['outer', 'inner', 'motive', 'fear', 'rules']),
        c.state || '旧稿结束时的状态',
        1
      );
      characters++;
    }
    for (const r of ex.rules || []) {
      if (!r.content) continue;
      const exists = db.prepare(`SELECT id FROM world_rules WHERE work_id = ? AND content = ?`).get(workId, r.content);
      if (exists) continue;
      db.prepare(`INSERT INTO world_rules (work_id, category, content, rule_type) VALUES (?, '续写提取', ?, ?)`).run(
        workId,
        r.content,
        r.type === 'blank' ? 'blank' : 'fixed'
      );
      rules++;
    }
    if (ex.style?.samples?.length) {
      db.prepare(`INSERT INTO style_samples (work_id, title, source, content) VALUES (?, '旧稿风格样本', '续写中心逆向提取', ?)`).run(
        workId,
        ex.style.samples.join('\n\n')
      );
    }
    for (const t of ex.timeline || []) {
      if (!t.event) continue;
      db.prepare(`INSERT INTO timeline (work_id, chapter_idx, event, time_span) VALUES (?, ?, ?, ?)`).run(
        workId,
        Number(t.chapter) || 1,
        t.event,
        t.time || '原文未标注'
      );
      timeline++;
    }
    db.prepare(`UPDATE continuations SET applied = 1, stage = 4, updated_at = datetime('now','localtime') WHERE id = ?`).run(row.id);
    invalidate(workId);
    return { ok: true, characters, rules, timeline };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '落库失败' };
  }
}

export async function saveContinuationNotes(workId: number, goals: string, redlines: string) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    const row = getDb().prepare(`SELECT id FROM continuations WHERE work_id = ?`).get(workId) as { id: number } | undefined;
    if (!row) return { ok: false, error: '请先导入正文' };
    getDb()
      .prepare(`UPDATE continuations SET goals = ?, redlines = ?, updated_at = datetime('now','localtime') WHERE id = ?`)
      .run(goals, redlines, row.id);
    invalidate(workId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '保存失败' };
  }
}

export async function saveContinuationPlan(workId: number, breakType: string, scale: string) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    const db = getDb();
    const row = db.prepare(`SELECT * FROM continuations WHERE work_id = ?`).get(workId) as any;
    if (!row) return { ok: false, error: '请先完成拆解' };
    const ex = parseJSON<any>(row.extraction, {});
    const strategies: Record<string, string> = {
      悬念当口: '开头接住悬而未决的问题，不解释，先让主角做一个错误但有理由的选择；在本段中段给出部分答案，结尾再抬出更大的问题。',
      冲突进行中: '直接从冲突的第二拍切入，先写代价，再写立场；不重复旧稿已经打过的架，把冲突转移到更难选择的地方。',
      自然段落: '用一个日常动作开场，让读者先回到人物的身体与生活，再在第三段引入新事件；避免开场即高潮。',
      时间跳跃: '用具体的时间标记与一个变了样的旧物件完成跳跃，交代变化但不解释过程，把解释留到人物对话里。',
    };
    const depths: Record<string, string> = {
      单章: '本段只做一章：完成一个明确的小任务，回收一条轻伏笔，结尾挂钩。',
      情节段: '本段做 3—8 章：按“入场—代价—小高潮—新钩子”推进，每两章至少回收一次前文信息。',
      整卷: '本卷先守住旧稿的主线方向，再拆新的卷级冲突；前 3 章承接，中段抬价，卷末兑现一次大承诺。',
    };
    const plan = `【开头策略】${strategies[breakType] || strategies['悬念当口']}

【规划深度】${depths[scale] || depths['情节段']}

【硬约束】
${row.redlines}

【第一节任务建议】
· 第一场：${ex.conflicts || '接住旧稿未解冲突'}，只推进一个事实。
· 第二场：让主角为推进付出一个可被后文记住的代价。
· 收尾：落在${ex.readerWant || '读者最想知道的答案'}的反面，留一个新的钩子。`;
    db.prepare(
      `UPDATE continuations SET break_type = ?, scale = ?, plan = ?, stage = 5, updated_at = datetime('now','localtime') WHERE id = ?`
    ).run(breakType, scale, plan, row.id);
    invalidate(workId);
    return { ok: true, plan };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '规划失败' };
  }
}

export async function createContinuationChapter(workId: number) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    const db = getDb();
    const row = db.prepare(`SELECT * FROM continuations WHERE work_id = ?`).get(workId) as any;
    if (!row?.plan) return { ok: false, error: '请先生成续写规划' };
    const volume = db.prepare(`SELECT * FROM volumes WHERE work_id = ? ORDER BY idx DESC LIMIT 1`).get(workId) as any;
    if (!volume) return { ok: false, error: '作品还没有卷，请先在大纲中建卷' };
    const max = db.prepare(`SELECT MAX(idx) as m FROM chapters WHERE work_id = ?`).get(workId) as { m: number | null };
    const idx = (max.m ?? 0) + 1;
    const chapterId = Number(
      db
        .prepare(
          `INSERT INTO chapters (work_id, volume_id, idx, title, task_card, task_type, rhythm, hook_type, hook_due_idx)
           VALUES (?, ?, ?, ?, ?, '推进', '推进', '悬念', ?)`
        )
        .run(
          workId,
          volume.id,
          idx,
          `续写 · 第 ${idx} 章`,
          `按续写规划推进：${row.plan.split('\n').filter(Boolean).slice(3, 5).join(' ').slice(0, 120)}`,
          idx + 2
        ).lastInsertRowid
    );
    db.prepare(`UPDATE continuations SET stage = 6, updated_at = datetime('now','localtime') WHERE id = ?`).run(row.id);
    invalidate(workId);
    return { ok: true, chapterId };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '创建失败' };
  }
}

export async function evaluateContinuation(workId: number, chapterId?: number) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    const db = getDb();
    const row = db.prepare(`SELECT * FROM continuations WHERE work_id = ?`).get(workId) as any;
    if (!row?.raw_text) return { ok: false, error: '请先导入旧稿' };
    const chapter = chapterId
      ? (db.prepare(`SELECT * FROM chapters WHERE id = ?`).get(chapterId) as Chapter)
      : (db
          .prepare(`SELECT * FROM chapters WHERE work_id = ? AND (final != '' OR draft != '') ORDER BY idx DESC LIMIT 1`)
          .get(workId) as Chapter);
    if (!chapter) return { ok: false, error: '还没有可验收的续写正文' };
    const continuation = (chapter.final || chapter.draft).trim();
    const result = await generate({
      taskKey: 'evaluate_continuation',
      prompt: `你是长篇小说的续写验收编辑。请对照旧稿结尾与续写正文，按五个维度打 1—5 分，并给出可执行的修改建议。
旧稿结尾（最后 3000 字）：
${row.raw_text.slice(-3000)}
续写正文：
${continuation.slice(0, 6000)}

输出严格 JSON：
{"score":{"continuity":数字,"character":数字,"world":数字,"style":数字,"foreshadowing":数字},"total":数字,"pass":布尔,"notes":["每条一句具体建议"]}
硬约束：continuity 看衔接与因果；character 看言行是否符合人物；world 看是否违背已定规则；style 看文风是否统一；foreshadowing 看是否提前揭底或漏收伏笔。总分低于 20 或任一项低于 3 判为不通过。`,
      user: u,
      module: '续写中心',
      workId,
      chapterId: chapter.id,
      expectedOutputTokens: 600,
      maxTokens: 1400,
      useCache: false,
    });
    const parsed = extractJSON<any>(result.content, null);
    const score = parsed?.score || {};
    const normalized = {
      score: {
        continuity: Number(score.continuity) || 0,
        character: Number(score.character) || 0,
        world: Number(score.world) || 0,
        style: Number(score.style) || 0,
        foreshadowing: Number(score.foreshadowing) || 0,
      },
      total: Number(parsed?.total) || Object.values(score).reduce((s: number, v: any) => s + (Number(v) || 0), 0),
      pass: !!parsed?.pass,
      notes: Array.isArray(parsed?.notes) ? parsed.notes.map((n: any) => String(n)).slice(0, 6) : [],
    };
    if (!normalized.total) throw new Error('模型返回的验收结果格式无法解析，请重试');
    db.prepare(`UPDATE continuations SET scores = ?, stage = 7, updated_at = datetime('now','localtime') WHERE id = ?`).run(
      JSON.stringify(normalized),
      row.id
    );
    invalidate(workId);
    return {
      ok: true,
      ...normalized,
      chapterId: chapter.id,
      chapterTitle: chapter.title,
      chars: countWords(continuation),
      meta: { cost: result.cost, model: result.modelLabel, via: result.via },
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '验收失败' };
  }
}
