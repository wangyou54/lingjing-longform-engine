'use server';

import { revalidatePath } from 'next/cache';
import { getDb } from '../db';
import { assertWorkOwner, getCurrentUser } from '../auth';
import { generate } from '../ai/gateway';
import { setupCheckPrompt } from '../prompts';
import { extractJSON, parseJSON } from '../utils';
import { saveCharacter, savePowerSystem, saveRule } from './prep';
import type { Character, CharacterCard } from '../types';

export type SetupFix =
  | { kind: 'rule_add'; payload: { category?: string; name?: string; content?: string; strength?: string } }
  | { kind: 'character_patch'; payload: { name?: string; profilePatch?: Record<string, string> } }
  | { kind: 'power_tier'; payload: Record<string, string> }
  | { kind: 'note'; payload: { text?: string } };

export interface SetupIssue {
  type: string;
  severity: 'red' | 'yellow' | 'green';
  target: string;
  issue: string;
  evidence: string;
  fix: SetupFix;
}

async function user() {
  const u = await getCurrentUser();
  if (!u) throw new Error('请先登录');
  return u;
}

function invalidate(workId: number) {
  revalidatePath(`/app/works/${workId}`);
}

/** 五步流程的最后一步：只读检查，不写库；每条问题的修复要单独点采纳 */
export async function checkSetupAction(workId: number, modelId?: number | null) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    const db = getDb();
    const work = db
      .prepare(`SELECT title, genre, synopsis, reader_profile, total_words, chapter_words FROM works WHERE id = ?`)
      .get(workId) as
      | { title: string; genre: string; synopsis: string; reader_profile: string; total_words: number; chapter_words: number }
      | undefined;
    if (!work) return { ok: false as const, error: '作品不存在' };
    const mainline = db
      .prepare(`SELECT motivation, obstacle, goal, cost, growth, act1, act2, act3 FROM mainlines WHERE work_id = ?`)
      .get(workId) as
      | { motivation: string; obstacle: string; goal: string; cost: string; growth: string; act1: string; act2: string; act3: string }
      | undefined;

    const volumes = db
      .prepare(`SELECT idx, title, core_conflict, main_events, hook FROM volumes WHERE work_id = ? ORDER BY idx`)
      .all(workId) as { idx: number; title: string; core_conflict: string; main_events: string; hook: string }[];
    const chapters = db
      .prepare(`SELECT idx, title, task_card, status FROM chapters WHERE work_id = ? ORDER BY idx LIMIT 20`)
      .all(workId) as { idx: number; title: string; task_card: string; status: string }[];
    const rules = db
      .prepare(`SELECT category, name, content, rule_type FROM world_rules WHERE work_id = ? ORDER BY id`)
      .all(workId) as { category: string; name: string; content: string; rule_type: string }[];
    const characters = db
      .prepare(`SELECT name, tier, archetype, profile, locked_fields FROM characters WHERE work_id = ? ORDER BY id`)
      .all(workId) as { name: string; tier: string; archetype: string; profile: string; locked_fields: string }[];
    const power = db.prepare(`SELECT name, tiers FROM power_system WHERE work_id = ?`).get(workId) as
      | { name: string; tiers: string }
      | undefined;

    if (!rules.length && !characters.length && !power) {
      return { ok: false as const, error: '还没有可检查的设定，先把世界观、人物与力量体系建起来' };
    }

    const gen = await generate({
      taskKey: 'setup.check',
      prompt: setupCheckPrompt({
        outline: [
          `书名：${work.title}｜类型：${work.genre || '未填'}｜简介：${(work.synopsis || '未填').slice(0, 200)}`,
          `读者定位：${work.reader_profile || '未填'}｜总目标字数：${work.total_words || 0}｜每章约 ${work.chapter_words || 0} 字`,
          mainline
            ? `主线：动机 ${mainline.motivation || '—'}｜障碍 ${mainline.obstacle || '—'}｜目标 ${mainline.goal || '—'}｜代价 ${
                mainline.cost || '—'
              }｜成长 ${mainline.growth || '—'}｜三幕 ${mainline.act1 || '—'} / ${mainline.act2 || '—'} / ${mainline.act3 || '—'}`
            : '暂无主线',
          volumes.length
            ? `分卷：${volumes
                .map((v) => `第 ${v.idx} 卷《${v.title}》冲突：${v.core_conflict || '—'}；事件：${v.main_events || '—'}；钩子：${v.hook || '—'}`)
                .join('\n')}`
            : '暂无分卷',
          chapters.length
            ? `章节：${chapters
                .map((c) => `第 ${c.idx} 章《${c.title}》${c.status === 'final' ? '已定稿' : ''}｜${(c.task_card || '无任务卡').slice(0, 60)}`)
                .join('\n')}`
            : '暂无章节',
        ]
          .filter(Boolean)
          .join('\n'),
        rules:
          rules
            .map((r) => `[${r.rule_type}] ${r.category}｜${r.name || '未命名'}：${r.content}`)
            .join('\n') || '暂无',
        characters:
          characters
            .map((c) => {
              const p = parseJSON<CharacterCard>(c.profile, {});
              return `${c.name}（${c.tier}，${c.archetype || '无定位'}）｜动机：${p.motive || '缺'}｜恐惧：${p.fear || '缺'}｜准则：${
                p.rules || '缺'
              }｜外貌：${p.appearance ? '有' : '缺'}`;
            })
            .join('\n') || '暂无',
        power: power
          ? `${power.name}｜${parseJSON<{ name: string; condition?: string; cost?: string }[]>(power.tiers, [])
              .map((t) => `${t.name}（条件：${t.condition || '缺'}；代价：${t.cost || '缺'}）`)
              .join(' → ')}`
          : '暂无',
      }),
      user: u,
      module: '设定构建',
      workId,
      expectedOutputTokens: 1400,
      maxTokens: 2200,
      useCache: false,
      modelId: modelId ?? null,
    });

    const raw = extractJSON<Partial<SetupIssue>[]>(gen.content, []);
    const issues = (Array.isArray(raw) ? raw : [])
      .slice(0, 12)
      .map((item) => ({
        type: String(item.type || '其他').slice(0, 24),
        severity: (item.severity === 'red' || item.severity === 'yellow' ? item.severity : 'green') as SetupIssue['severity'],
        target: String(item.target || '').slice(0, 60),
        issue: String(item.issue || '').slice(0, 300),
        evidence: String(item.evidence || '').slice(0, 300),
        fix: (item.fix && typeof item.fix === 'object' ? item.fix : { kind: 'note', payload: {} }) as SetupFix,
      }))
      .filter((i) => i.issue);

    return { ok: true as const, issues, cost: gen.cost, model: gen.modelLabel };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : '检查失败' };
  }
}

/** 单条应用修复：rule_add / character_patch / power_tier；note 类型只给建议，不写库 */
export async function applySetupFixAction(workId: number, issue: SetupIssue) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    const db = getDb();
    const fix = issue.fix;
    if (!fix || typeof fix !== 'object') return { ok: false, error: '这条没有可应用的修改' };

    if (fix.kind === 'rule_add') {
      const p = fix.payload || {};
      if (!p.content?.trim()) return { ok: false, error: '修复内容为空' };
      const res = await saveRule(workId, {
        category: p.category || '其他',
        name: p.name || '',
        content: p.content,
        rule_type: p.strength === 'soft' || p.strength === 'blank' ? p.strength : 'fixed',
      });
      if (!res.ok) return { ok: false, error: res.error };
      invalidate(workId);
      return { ok: true, applied: '已新增一条世界观规则' };
    }

    if (fix.kind === 'character_patch') {
      const p = fix.payload || {};
      const name = (p.name || issue.target || '').trim();
      const patch = p.profilePatch || {};
      const row = db.prepare(`SELECT * FROM characters WHERE work_id = ? AND name = ?`).get(workId, name) as Character | undefined;
      if (!row) return { ok: false, error: `找不到人物「${name}」，请手动补充` };
      const locked = parseJSON<string[]>(row.locked_fields, []);
      const profile = { ...parseJSON<CharacterCard>(row.profile, {}) };
      let touched = 0;
      for (const [k, v] of Object.entries(patch)) {
        if (typeof v !== 'string' || !v.trim() || locked.includes(k)) continue;
        profile[k as keyof CharacterCard] = v;
        touched++;
      }
      if (!touched) return { ok: false, error: '要改的字段都被锁定或为空' };
      const res = await saveCharacter(workId, {
        id: row.id,
        name: row.name,
        tier: row.tier,
        archetype: row.archetype,
        profile,
        locked_fields: locked,
        current_state: row.current_state,
        first_chapter: row.first_chapter ?? undefined,
      });
      if (!res.ok) return { ok: false, error: res.error };
      invalidate(workId);
      return { ok: true, applied: `已补充人物「${row.name}」${touched} 个字段` };
    }

    if (fix.kind === 'power_tier') {
      const tier = fix.payload || {};
      if (!tier.name?.trim()) return { ok: false, error: '层级名称为空' };
      const power = db.prepare(`SELECT name, tiers FROM power_system WHERE work_id = ?`).get(workId) as
        | { name: string; tiers: string }
        | undefined;
      if (!power) return { ok: false, error: '还没有力量体系，请先在第四步生成' };
      const tiers = parseJSON<Record<string, unknown>[]>(power.tiers, []);
      tiers.push({
        name: tier.name,
        condition: tier.condition || '',
        abilities: tier.abilities || '',
        limit: tier.limit || '',
        typical: tier.typical || '',
        cost: tier.cost || '',
      });
      const res = await savePowerSystem(workId, power.name, tiers);
      if (!res.ok) return { ok: false, error: res.error };
      invalidate(workId);
      return { ok: true, applied: `已追加「${tier.name}」这一阶` };
    }

    return { ok: false, error: '这条只能手动修改，已附具体建议' };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '应用失败' };
  }
}
