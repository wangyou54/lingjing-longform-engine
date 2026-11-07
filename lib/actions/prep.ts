'use server';

import { revalidatePath } from 'next/cache';
import { getDb } from '../db';
import { assertWorkOwner, getCurrentUser } from '../auth';
import { buildMemoryBundle } from '../memory';
import { toolPrompt } from '../prompts';
import { generate } from '../ai/gateway';
import { extractJSON, parseJSON } from '../utils';
import type { Character, CharacterCard } from '../types';

async function user() {
  const u = await getCurrentUser();
  if (!u) throw new Error('请先登录');
  return u;
}

function invalidate(workId: number) {
  revalidatePath(`/app/works/${workId}`);
}

export async function saveCharacter(
  workId: number,
  data: {
    id?: number;
    name: string;
    tier?: string;
    archetype?: string;
    profile: CharacterCard;
    locked_fields?: string[];
    current_state?: string;
    first_chapter?: number;
  }
) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    const db = getDb();
    if (data.id) {
      const old = db.prepare(`SELECT * FROM characters WHERE id = ? AND work_id = ?`).get(data.id, workId) as Character;
      const merged = { ...parseJSON<CharacterCard>(old.profile, {}), ...data.profile };
      db.prepare(
        `UPDATE characters SET name = ?, tier = ?, archetype = ?, profile = ?, locked_fields = ?, current_state = ?, first_chapter = ?, updated_at = datetime('now','localtime') WHERE id = ?`
      ).run(
        data.name,
        data.tier || old.tier,
        data.archetype || old.archetype,
        JSON.stringify(merged),
        JSON.stringify(data.locked_fields ?? parseJSON<string[]>(old.locked_fields, [])),
        data.current_state ?? old.current_state,
        data.first_chapter ?? old.first_chapter,
        data.id
      );
    } else {
      if (!data.name.trim()) return { ok: false, error: '请填写角色名' };
      db.prepare(
        `INSERT INTO characters (work_id, name, tier, archetype, profile, locked_fields, current_state, first_chapter)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        workId,
        data.name.trim(),
        data.tier || 'support',
        data.archetype || '',
        JSON.stringify(data.profile || {}),
        JSON.stringify(data.locked_fields || ['outer', 'inner', 'motive', 'fear', 'rules']),
        data.current_state || '',
        data.first_chapter ?? null
      );
    }
    invalidate(workId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '保存失败' };
  }
}

export async function deleteCharacter(workId: number, id: number) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    getDb().prepare(`DELETE FROM characters WHERE id = ? AND work_id = ?`).run(id, workId);
    invalidate(workId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '删除失败' };
  }
}

export async function appendCharacterState(workId: number, characterId: number, state: string, chapterId?: number) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    const db = getDb();
    db.prepare(`UPDATE characters SET current_state = ?, updated_at = datetime('now','localtime') WHERE id = ?`).run(
      state,
      characterId
    );
    db.prepare(`INSERT INTO character_states (work_id, character_id, chapter_id, state) VALUES (?, ?, ?, ?)`).run(
      workId,
      characterId,
      chapterId ?? null,
      state
    );
    invalidate(workId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '保存失败' };
  }
}

export async function saveRule(
  workId: number,
  data: {
    id?: number;
    category?: string;
    name?: string;
    content: string;
    rule_type?: string;
    referenced?: number;
  }
) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    if (!data.content.trim()) return { ok: false, error: '规则不能为空' };
    const db = getDb();
    if (data.id) {
      db.prepare(
        `UPDATE world_rules SET category = ?, name = ?, content = ?, rule_type = ?, referenced = ? WHERE id = ? AND work_id = ?`
      ).run(
        data.category || '其他',
        (data.name || '').trim(),
        data.content.trim(),
        data.rule_type || 'fixed',
        data.referenced ?? 0,
        data.id,
        workId
      );
    } else {
      db.prepare(
        `INSERT INTO world_rules (work_id, category, name, content, rule_type, referenced) VALUES (?, ?, ?, ?, ?, ?)`
      ).run(
        workId,
        data.category || '其他',
        (data.name || '').trim(),
        data.content.trim(),
        data.rule_type || 'fixed',
        data.referenced ?? 0
      );
    }
    invalidate(workId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '保存失败' };
  }
}

export async function deleteRule(workId: number, id: number) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    getDb().prepare(`DELETE FROM world_rules WHERE id = ? AND work_id = ?`).run(id, workId);
    invalidate(workId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '删除失败' };
  }
}

export async function savePowerSystem(workId: number, name: string, tiers: unknown[]) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    const db = getDb();
    const exists = db.prepare(`SELECT id FROM power_system WHERE work_id = ?`).get(workId);
    if (exists) {
      db.prepare(`UPDATE power_system SET name = ?, tiers = ? WHERE work_id = ?`).run(name, JSON.stringify(tiers), workId);
    } else {
      db.prepare(`INSERT INTO power_system (work_id, name, tiers) VALUES (?, ?, ?)`).run(workId, name, JSON.stringify(tiers));
    }
    invalidate(workId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '保存失败' };
  }
}

export async function saveStyleSample(workId: number, title: string, content: string, source = '作者手写') {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    if (!content.trim()) return { ok: false, error: '请粘贴风格样本' };
    getDb()
      .prepare(`INSERT INTO style_samples (work_id, title, source, content) VALUES (?, ?, ?, ?)`)
      .run(workId, title || '风格样本', source, content.trim());
    invalidate(workId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '保存失败' };
  }
}

export async function deleteStyleSample(workId: number, id: number) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    getDb().prepare(`DELETE FROM style_samples WHERE id = ? AND work_id = ?`).run(id, workId);
    invalidate(workId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '删除失败' };
  }
}

/** 记住用户上次选择的模型，供后续所有生成入口默认选中 */
export async function setPreferredModel(modelId: number | null) {
  try {
    const u = await user();
    getDb().prepare(`UPDATE users SET default_model_id = ? WHERE id = ?`).run(modelId, u.id);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '保存失败' };
  }
}

/** 只写被采纳的卷纲字段，未传的字段保持原值 */
export async function applyVolumePlan(
  workId: number,
  volumeId: number,
  plan: {
    title?: string;
    start_state?: string;
    core_conflict?: string;
    end_state?: string;
    main_events?: string;
    key_characters?: string;
    hook?: string;
    target_words?: number;
  }
) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    const db = getDb();
    const volume = db.prepare(`SELECT id FROM volumes WHERE id = ? AND work_id = ?`).get(volumeId, workId);
    if (!volume) return { ok: false, error: '卷不存在' };
    const fields: (keyof typeof plan)[] = [
      'title',
      'start_state',
      'core_conflict',
      'end_state',
      'main_events',
      'key_characters',
      'hook',
      'target_words',
    ];
    const sets: string[] = [];
    const params: unknown[] = [];
    for (const key of fields) {
      const value = plan[key];
      if (value === undefined) continue;
      sets.push(`${key} = ?`);
      params.push(key === 'target_words' ? Math.max(0, Math.round(Number(value) || 0)) : String(value ?? '').trim());
    }
    if (!sets.length) return { ok: false, error: '没有可写入的字段' };
    db.prepare(`UPDATE volumes SET ${sets.join(', ')} WHERE id = ? AND work_id = ?`).run(...params, volumeId, workId);
    invalidate(workId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '保存失败' };
  }
}

/**
 * 写入拆章计划：只更新计划字段，永不触碰 draft / final 正文。
 * 章节不存在时按 idx 新建，便于「由卷纲拆出章节」。
 */
export async function applyChapterPlans(
  workId: number,
  volumeId: number,
  plans: {
    idx: number;
    title: string;
    task_card?: string;
    scenes?: string;
    word_budget?: number;
    cast?: string;
    foreshadow?: string;
    task_type?: string;
    rhythm?: string;
    hook_type?: string;
  }[]
) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    const db = getDb();
    const volume = db.prepare(`SELECT id FROM volumes WHERE id = ? AND work_id = ?`).get(volumeId, workId);
    if (!volume) return { ok: false, error: '卷不存在' };
    if (!Array.isArray(plans) || !plans.length) return { ok: false, error: '没有可采纳的章节' };

    const tx = db.transaction(() => {
      for (const p of plans) {
        const idx = Math.max(1, Math.round(Number(p.idx) || 0));
        const title = (p.title || '').trim();
        if (!idx || !title) continue;
        const exists = db
          .prepare(`SELECT id FROM chapters WHERE work_id = ? AND idx = ?`)
          .get(workId, idx) as { id: number } | undefined;
        const values = {
          task_card: (p.task_card || '').trim(),
          outline: (p.scenes || '').trim(),
          word_budget: Math.max(0, Math.round(Number(p.word_budget) || 0)),
          cast: (p.cast || '').trim(),
          foreshadow: (p.foreshadow || '').trim(),
          task_type: p.task_type || '推进',
          rhythm: p.rhythm || '推进',
          hook_type: p.hook_type || '悬念',
        };
        if (exists) {
          db.prepare(
            `UPDATE chapters SET volume_id = ?, title = ?, task_card = ?, outline = ?, word_budget = ?, "cast" = ?, foreshadow = ?, task_type = ?, rhythm = ?, hook_type = ?, updated_at = datetime('now','localtime') WHERE id = ?`
          ).run(
            volumeId,
            title,
            values.task_card,
            values.outline,
            values.word_budget,
            values.cast,
            values.foreshadow,
            values.task_type,
            values.rhythm,
            values.hook_type,
            exists.id
          );
        } else {
          db.prepare(
            `INSERT INTO chapters (work_id, volume_id, idx, title, task_card, outline, word_budget, "cast", foreshadow, task_type, rhythm, hook_type)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            workId,
            volumeId,
            idx,
            title,
            values.task_card,
            values.outline,
            values.word_budget,
            values.cast,
            values.foreshadow,
            values.task_type,
            values.rhythm,
            values.hook_type
          );
        }
      }
    });
    tx();
    invalidate(workId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '保存失败' };
  }
}

export async function aiGenerateCharacters(workId: number, keyword: string, modelId?: number | null) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    const bundle = buildMemoryBundle(workId);
    const result = await generate({
      taskKey: 'setup.characters',
      modelId: modelId ?? null,
      prompt: toolPrompt('characters', bundle.work, { keyword }),
      user: u,
      module: '前期准备',
      workId,
      expectedOutputTokens: 1800,
      useCache: false,
    });
    const candidates = extractJSON<any[]>(result.content, []);
    invalidate(workId);
    return {
      ok: true,
      candidates,
      meta: { cost: result.cost, model: result.modelLabel, via: result.via },
      error: candidates.length ? undefined : '模型返回格式无法解析，请重试',
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '生成失败' };
  }
}

export async function aiGenerateRules(workId: number, keyword: string, modelId?: number | null) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    const bundle = buildMemoryBundle(workId);
    const result = await generate({
      taskKey: 'setup.world',
      modelId: modelId ?? null,
      prompt: toolPrompt('rules', bundle.work, { keyword }),
      user: u,
      module: '前期准备',
      workId,
      expectedOutputTokens: 1000,
      useCache: false,
    });
    const candidates = extractJSON<any[]>(result.content, []);
    invalidate(workId);
    return {
      ok: true,
      candidates,
      meta: { cost: result.cost, model: result.modelLabel, via: result.via },
      error: candidates.length ? undefined : '模型返回格式无法解析，请重试',
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '生成失败' };
  }
}

export async function aiQuickBuild(workId: number, keyword: string, mode: 'characters' | 'rules') {
  return mode === 'characters' ? aiGenerateCharacters(workId, keyword) : aiGenerateRules(workId, keyword);
}

export async function suggestSynopsis(title: string, genre: string, keywords: string) {
  try {
    const u = await user();
    const result = await generate({
      taskKey: 'synopsis',
      prompt: `为书名《${title}》题材「${genre}」的小说写一段 200 字以内的故事梗概，必须包含：主角是谁、面临什么困境、要达成什么目标、有什么与众不同的设定。\n关键词：${keywords}`,
      user: u,
      module: '新建作品',
      expectedOutputTokens: 500,
      useCache: true,
    });
    return { ok: true, content: result.content, meta: { cost: result.cost, model: result.modelLabel, via: result.via } };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '生成失败' };
  }
}
