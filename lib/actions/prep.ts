'use server';

import { revalidatePath } from 'next/cache';
import { getDb } from '../db';
import { assertWorkOwner, getCurrentUser } from '../auth';
import { buildMemoryBundle } from '../memory';
import { toolPrompt } from '../prompts';
import { generate } from '../ai/gateway';
import { extractJSON, parseJSON } from '../utils';
import type { Character, CharacterCard, WorldRule } from '../types';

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
  data: { id?: number; category?: string; content: string; rule_type?: string; referenced?: number }
) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    if (!data.content.trim()) return { ok: false, error: '规则不能为空' };
    const db = getDb();
    if (data.id) {
      db.prepare(`UPDATE world_rules SET category = ?, content = ?, rule_type = ?, referenced = ? WHERE id = ? AND work_id = ?`).run(
        data.category || '其他',
        data.content.trim(),
        data.rule_type || 'fixed',
        data.referenced ?? 0,
        data.id,
        workId
      );
    } else {
      db.prepare(`INSERT INTO world_rules (work_id, category, content, rule_type, referenced) VALUES (?, ?, ?, ?, ?)`).run(
        workId,
        data.category || '其他',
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

export async function aiGenerateCharacters(workId: number, keyword: string) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    const bundle = buildMemoryBundle(workId);
    const result = await generate({
      taskKey: 'generate_characters',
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

export async function aiGenerateRules(workId: number, keyword: string) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    const bundle = buildMemoryBundle(workId);
    const result = await generate({
      taskKey: 'generate_rules',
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
