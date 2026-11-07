import { getDb } from '../db';
import { buildMemoryBundle, formatCharacters, formatRules, getPromptTemplate, renderTemplate } from '../memory';
import { resolveBookPlan, wordLabel } from '../plan';
import type { User } from '../types';
import { AIError } from './error';
import { generateStream } from './gateway';

export type PrepKind = 'world' | 'characters' | 'power' | 'volume' | 'chapters';

export interface PrepInput {
  /** 作者补充要求 / 单条重生成时带上原条目信息 */
  requirement?: string;
  /** 生成条数 */
  count?: number;
  /** 世界观目标分组 */
  groups?: string[];
  /** 单条重生成的原条目 */
  target?: unknown;
  /** 卷纲：目标卷 */
  volumeId?: number;
  targetWords?: number;
  chapterWords?: number;
  /** 拆章：起止章节 */
  startIdx?: number;
  endIdx?: number;
}

export interface PrepDraft {
  world?: WorldDraftItem[];
  characters?: CharacterDraftItem[];
  power?: PowerDraft;
  volume?: VolumeDraft;
  chapters?: ChapterDraftItem[];
}

export interface WorldDraftItem {
  name: string;
  category: string;
  content: string;
  strength: 'fixed' | 'soft' | 'blank';
}

export interface CharacterDraftItem {
  name: string;
  tier: 'lead' | 'support' | 'extra';
  archetype: string;
  profile: Record<string, string>;
  first_chapter: number;
}

export interface TierDraft {
  name: string;
  condition: string;
  abilities: string;
  limit: string;
  typical: string;
  cost: string;
  children?: TierDraft[];
}

export interface PowerDraft {
  name: string;
  tiers: TierDraft[];
  note: string;
}

export interface VolumeDraft {
  title: string;
  start_state: string;
  core_conflict: string;
  end_state: string;
  main_events: string;
  key_characters: string;
  hook: string;
  target_words: number;
}

export interface ChapterDraftItem {
  idx: number;
  title: string;
  task_card: string;
  scenes: string;
  word_budget: number;
  cast: string;
  foreshadow: string;
  task_type: '推进' | '揭示' | '情绪';
  rhythm: '日常铺垫' | '推进' | '小高潮' | '过渡';
  hook_type: '悬念' | '反转' | '冲突' | '新信息' | '两难';
}

export const PREP_TASK_KEYS: Record<PrepKind, string> = {
  world: 'setup.world',
  characters: 'setup.characters',
  power: 'setup.power',
  volume: 'outline.volume',
  chapters: 'outline.chapters',
};

const TASK_NAMES: Record<PrepKind, string> = {
  world: '世界观规则',
  characters: '人物设定卡',
  power: '力量体系',
  volume: '卷纲',
  chapters: '章节拆分',
};

const WORLD_CATEGORIES = [
  '地理格局',
  '势力组织',
  '社会制度',
  '历史沿革',
  '禁忌',
  '力量体系',
  '经济与日常',
  '其他',
];

function str(value: unknown, max = 2000): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function num(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(0, Math.round(n)) : fallback;
}

/** 严格 JSON 解析：允许 ```json 围栏与前置说明，但解析失败必须抛错（触发退款） */
export function strictJSON<T>(content: string): T {
  let text = content.trim();
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) text = fence[1].trim();
  const first = text.search(/[\[{]/);
  const last = Math.max(text.lastIndexOf(']'), text.lastIndexOf('}'));
  if (first < 0 || last < first) throw new AIError('模型没有返回 JSON', 'INVALID_OUTPUT');
  try {
    return JSON.parse(text.slice(first, last + 1)) as T;
  } catch {
    throw new AIError('模型返回的 JSON 无法解析', 'INVALID_OUTPUT');
  }
}

function normalizeWorld(raw: unknown): WorldDraftItem[] {
  const list = Array.isArray(raw) ? raw : [];
  const items = list
    .map((item: any) => {
      const content = str(item?.content ?? item?.description ?? item, 1200);
      if (!content) return null;
      const category = WORLD_CATEGORIES.includes(item?.category) ? item.category : '其他';
      const strength = ['fixed', 'soft', 'blank'].includes(item?.strength) ? item.strength : 'fixed';
      return {
        name: str(item?.name ?? item?.title, 40) || content.slice(0, 12),
        category,
        content,
        strength: strength as WorldDraftItem['strength'],
      };
    })
    .filter(Boolean) as WorldDraftItem[];
  if (!items.length) throw new AIError('模型没有返回可用的世界观规则', 'INVALID_OUTPUT');
  return items.slice(0, 40);
}

function normalizeCharacters(raw: unknown): CharacterDraftItem[] {
  const list = Array.isArray(raw) ? raw : [];
  const items = list
    .map((item: any) => {
      const name = str(item?.name, 40);
      if (!name) return null;
      const tier = ['lead', 'support', 'extra'].includes(item?.tier) ? item.tier : 'support';
      const profile: Record<string, string> = {};
      const src = typeof item?.profile === 'object' && item.profile ? item.profile : {};
      for (const key of [
        'basic',
        'appearance',
        'outer',
        'inner',
        'situation',
        'motive',
        'fear',
        'abilities',
        'voice',
        'relations',
        'arc',
        'rules',
        'appearances',
        'realm',
      ]) {
        const value = str(src[key], 1200);
        if (value) profile[key] = value;
      }
      return {
        name,
        tier: tier as CharacterDraftItem['tier'],
        archetype: str(item?.archetype, 200),
        profile,
        first_chapter: Math.max(1, num(item?.first_chapter, 1)),
      };
    })
    .filter(Boolean) as CharacterDraftItem[];
  if (!items.length) throw new AIError('模型没有返回可用的人物卡', 'INVALID_OUTPUT');
  return items.slice(0, 12);
}

function normalizeTier(item: any, depth = 0): TierDraft | null {
  const name = str(item?.name, 40);
  if (!name) return null;
  return {
    name,
    condition: str(item?.condition, 600),
    abilities: str(item?.abilities, 800),
    limit: str(item?.limit, 600),
    typical: str(item?.typical, 600),
    cost: str(item?.cost, 600),
    children:
      depth < 2 && Array.isArray(item?.children)
        ? (item.children.map((c: any) => normalizeTier(c, depth + 1)).filter(Boolean) as TierDraft[])
        : undefined,
  };
}

function normalizePower(raw: unknown): PowerDraft {
  const obj: any = typeof raw === 'object' && raw ? raw : {};
  const tiers = (Array.isArray(obj.tiers) ? obj.tiers : []).map((t: any) => normalizeTier(t)).filter(Boolean) as TierDraft[];
  if (!tiers.length) throw new AIError('模型没有返回可用的力量体系层级', 'INVALID_OUTPUT');
  return {
    name: str(obj.name, 80) || '力量体系',
    tiers: tiers.slice(0, 30),
    note: str(obj.note, 1000),
  };
}

function normalizeVolume(raw: unknown): VolumeDraft {
  const obj: any = typeof raw === 'object' && raw ? raw : {};
  const title = str(obj.title, 80);
  if (!title) throw new AIError('模型没有返回卷名', 'INVALID_OUTPUT');
  return {
    title,
    start_state: str(obj.start_state, 1200),
    core_conflict: str(obj.core_conflict, 1200),
    end_state: str(obj.end_state, 1200),
    main_events: str(obj.main_events, 2000),
    key_characters: str(obj.key_characters, 600),
    hook: str(obj.hook, 600),
    target_words: num(obj.target_words, 0),
  };
}

const TASK_TYPES = ['推进', '揭示', '情绪'] as const;
const RHYTHMS = ['日常铺垫', '推进', '小高潮', '过渡'] as const;
const HOOKS = ['悬念', '反转', '冲突', '新信息', '两难'] as const;

function normalizeChapters(raw: unknown): ChapterDraftItem[] {
  const list = Array.isArray(raw) ? raw : [];
  const items = list
    .map((item: any) => {
      const idx = num(item?.idx, 0);
      const title = str(item?.title, 80);
      if (!idx || !title) return null;
      return {
        idx,
        title,
        task_card: str(item?.task_card, 1500),
        scenes: str(item?.scenes, 2000),
        word_budget: num(item?.word_budget, 0),
        cast: str(item?.cast, 400),
        foreshadow: str(item?.foreshadow, 600),
        task_type: TASK_TYPES.includes(item?.task_type) ? item.task_type : '推进',
        rhythm: RHYTHMS.includes(item?.rhythm) ? item.rhythm : '推进',
        hook_type: HOOKS.includes(item?.hook_type) ? item.hook_type : '悬念',
      };
    })
    .filter(Boolean) as ChapterDraftItem[];
  if (!items.length) throw new AIError('模型没有返回可用的章节计划', 'INVALID_OUTPUT');
  return items.slice(0, 60);
}

function workBrief(workId: number): string {
  const db = getDb();
  const work = db.prepare(`SELECT * FROM works WHERE id = ?`).get(workId) as any;
  if (!work) throw new AIError('作品不存在', 'WORK_NOT_FOUND');
  const plan = resolveBookPlan(work.total_words || 300000, work.chapter_words || 3000);
  return `作品《${work.title}》｜题材：${work.genre}｜文风：${work.tone}｜视角：${work.pov}
篇幅：全书目标 ${wordLabel(plan.totalWords)}字，每章约 ${plan.chapterWords} 字，预计 ${plan.totalChapters} 章 / ${plan.volumes} 卷
梗概：${work.synopsis || '（暂无）'}`;
}

function existingRules(workId: number): string {
  const rows = getDb()
    .prepare(`SELECT category, name, content, rule_type FROM world_rules WHERE work_id = ? ORDER BY id`)
    .all(workId) as { category: string; name: string; content: string; rule_type: string }[];
  if (!rows.length) return '（暂无）';
  return rows
    .slice(0, 40)
    .map((r) => `· [${r.category}] ${r.name ? `${r.name}：` : ''}${r.content}（${r.rule_type}）`)
    .join('\n');
}

function existingCharacters(workId: number): string {
  const bundle = buildMemoryBundle(workId);
  return formatCharacters(bundle.allCharacters).slice(0, 4000);
}

function volumeContext(workId: number): string {
  const db = getDb();
  const volumes = db.prepare(`SELECT * FROM volumes WHERE work_id = ? ORDER BY idx`).all(workId) as any[];
  const mainline = db.prepare(`SELECT * FROM mainlines WHERE work_id = ?`).get(workId) as any;
  const parts: string[] = [];
  if (mainline) {
    parts.push(
      `全书主线｜动机：${mainline.motivation || '—'}｜障碍：${mainline.obstacle || '—'}｜目标：${mainline.goal || '—'}｜代价：${
        mainline.cost || '—'
      }｜成长：${mainline.growth || '—'}`
    );
  }
  if (volumes.length) {
    parts.push(
      volumes
        .map(
          (v) =>
            `· 第 ${v.idx} 卷《${v.title}》｜起点：${v.start_state || '—'}｜冲突：${v.core_conflict || '—'}｜终点：${
              v.end_state || '—'
            }｜事件：${v.main_events || '—'}｜人物：${v.key_characters || '—'}｜钩子：${v.hook || '—'}`
        )
        .join('\n')
    );
  }
  return parts.join('\n\n') || '（尚未建立卷结构）';
}

function chapterContext(workId: number, volumeId: number): string {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT idx, title, task_card, outline, status, word_count, word_budget, "cast" AS cast, foreshadow
       FROM chapters WHERE work_id = ? AND volume_id = ? ORDER BY idx`
    )
    .all(workId, volumeId) as any[];
  if (!rows.length) return '（本卷还没有章节）';
  return rows
    .slice(0, 60)
    .map(
      (c) =>
        `· 第 ${c.idx} 章《${c.title}》｜${c.status}｜${c.word_count || 0} 字｜预算 ${c.word_budget || 0}｜${
          c.task_card || '任务卡待补'
        }`
    )
    .join('\n');
}

function volumeInfo(workId: number, volumeId?: number) {
  if (!volumeId) return null;
  const db = getDb();
  return (db.prepare(`SELECT * FROM volumes WHERE id = ? AND work_id = ?`).get(volumeId, workId) as any) ?? null;
}

/**
 * 统一的前期准备生成入口。
 * 只产出草稿，不写库；写入由采纳 action 负责，保证「先预览再落库」。
 */
export async function generatePrepDraft(
  user: User,
  workId: number,
  kind: PrepKind,
  input: PrepInput,
  modelId: number | null,
  onDelta: (delta: string) => void,
  signal?: AbortSignal
) {
  const db = getDb();
  const work = db.prepare(`SELECT * FROM works WHERE id = ?`).get(workId) as any;
  if (!work) throw new AIError('作品不存在', 'WORK_NOT_FOUND');

  let prompt = '';
  let validate: (content: string) => unknown = strictJSON;
  let maxTokens = 3000;
  let expectedOutputTokens = 2500;
  const requirement = input.requirement?.trim() || '（无特别要求）';
  const base = { brief: workBrief(workId), requirement, count: String(input.count ?? 4) };

  if (kind === 'world') {
    const bundle = buildMemoryBundle(workId);
    const groups = Array.isArray(input.groups) && input.groups.length ? input.groups.join('、') : '不限（覆盖多个维度）';
    const tpl = getPromptTemplate('setup_world');
    prompt = renderTemplate(tpl.content, {
      ...base,
      existing: existingRules(workId),
      requirement: `${requirement}\n目标分组：${groups}`,
      count: String(input.count ?? 6),
    });
    validate = (content) => normalizeWorld(strictJSON(content));
    maxTokens = 3500;
    expectedOutputTokens = 3000;
    void bundle;
  } else if (kind === 'characters') {
    const bundle = buildMemoryBundle(workId);
    const tpl = getPromptTemplate('setup_characters');
    prompt = renderTemplate(tpl.content, {
      ...base,
      world: formatRules(bundle.allRules, bundle.power).slice(0, 3000),
      existing: existingCharacters(workId),
    });
    validate = (content) => normalizeCharacters(strictJSON(content));
    maxTokens = 4500;
    expectedOutputTokens = 4000;
  } else if (kind === 'power') {
    const bundle = buildMemoryBundle(workId);
    const tpl = getPromptTemplate('setup_power');
    prompt = renderTemplate(tpl.content, {
      ...base,
      world: formatRules(bundle.allRules, bundle.power).slice(0, 3500),
    });
    validate = (content) => normalizePower(strictJSON(content));
    maxTokens = 3500;
    expectedOutputTokens = 3000;
  } else if (kind === 'volume') {
    const volume = volumeInfo(workId, input.volumeId);
    const tpl = getPromptTemplate('outline_volume');
    prompt = renderTemplate(tpl.content, {
      ...base,
      existing: volumeContext(workId),
      target_words: String(input.targetWords || work.total_words || 0),
      count: String(input.count ?? Math.max(6, Math.round((work.chapter_words || 3000) > 0 ? 20 : 20))),
      requirement: `${requirement}${
        volume ? `\n目标卷：第 ${volume.idx} 卷（现有标题：${volume.title}）` : ''
      }${input.target ? `\n已有卷纲（可在此基础上补全）：${JSON.stringify(input.target).slice(0, 2000)}` : ''}`,
    });
    validate = (content) => normalizeVolume(strictJSON(content));
    maxTokens = 2500;
    expectedOutputTokens = 1800;
  } else {
    const volume = volumeInfo(workId, input.volumeId);
    if (!volume) throw new AIError('请先创建卷，再使用 AI 拆章', 'VOLUME_MISSING');
    const startIdx = Math.max(1, num(input.startIdx, volume.idx > 1 ? 1 : 1));
    const count = Math.max(1, Math.min(60, num(input.count, 10)));
    const endIdx = input.endIdx ? Math.max(startIdx, num(input.endIdx, startIdx + count - 1)) : startIdx + count - 1;
    const perChapter = num(input.chapterWords, num(input.targetWords, work.chapter_words || 3000) / count) || 3000;
    const tpl = getPromptTemplate('outline_chapters');
    prompt = renderTemplate(tpl.content, {
      ...base,
      existing: `第 ${volume.idx} 卷《${volume.title}》｜起点：${volume.start_state || '—'}｜冲突：${
        volume.core_conflict || '—'
      }｜终点：${volume.end_state || '—'}｜主要事件：${volume.main_events || '—'}｜人物：${
        volume.key_characters || '—'
      }｜卷末钩子：${volume.hook || '—'}`,
      chapters: chapterContext(workId, volume.id),
      start_idx: String(startIdx),
      end_idx: String(endIdx),
      target_words: String(num(input.targetWords, perChapter * count)),
      count: String(perChapter),
      requirement,
    });
    validate = (content) => {
      const items = normalizeChapters(strictJSON(content));
      return items.map((item) => ({ ...item, idx: Math.min(endIdx, Math.max(startIdx, item.idx)) }));
    };
    maxTokens = 5500;
    expectedOutputTokens = 5000;
  }

  const result = await generateStream(
    {
      taskKey: PREP_TASK_KEYS[kind],
      prompt,
      user,
      module: 'prep',
      workId,
      modelId,
      maxTokens,
      temperature: 0.7,
      expectedOutputTokens,
      signal,
      validate,
      useCache: false,
    },
    onDelta
  );

  return {
    draft: result.parsed as PrepDraft,
    meta: {
      model: result.modelLabel,
      cost: result.cost,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
      taskKey: result.taskKey,
      taskName: TASK_NAMES[kind],
    },
  };
}
