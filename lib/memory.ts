import { getDb } from './db';
import type {
  Chapter,
  ChapterSummary,
  Character,
  Foreshadowing,
  PowerSystem,
  StyleSample,
  Volume,
  Work,
  WorldRule,
} from './types';
import { parseJSON } from './utils';
import { estimateTokens } from './pricing';
import { skillBlockFor, skillBlockReport } from './skills';
import { resolveBookPlan, stageFor, wordLabel } from './plan';
import { formatLayeredRecap, listArcSummaries, listCanonFacts } from './longform';
import { storylineContextForChapter } from './storyline';
import { formatEntityContext } from './entities';
import { activeStyleProfileForWork } from './styles';

export const TIER_LABEL: Record<string, string> = { lead: '主角 / 重要反派', support: '重要配角', extra: '龙套' };

export interface CharacterProfile {
  basic?: string;
  /** 外貌 */
  appearance?: string;
  /** 当前境界，与力量体系联动 */
  realm?: string;
  outer?: string;
  inner?: string;
  situation?: string;
  motive?: string;
  fear?: string;
  abilities?: string;
  voice?: string;
  relations?: string;
  arc?: string;
  rules?: string;
  appearances?: string;
}

export function profileOf(c: Character): CharacterProfile {
  return parseJSON<CharacterProfile>(c.profile, {});
}

/** 力量体系层级：允许嵌套子阶，字段全部向后兼容 */
export interface TierItem {
  name: string;
  condition?: string;
  abilities?: string;
  limit?: string;
  cost?: string;
  typical?: string;
  children?: TierItem[];
}

export interface MemoryBundle {
  work: Work;
  chapter: Chapter | null;
  volume: Volume | null;
  characters: Character[];
  allCharacters: Character[];
  rules: WorldRule[];
  allRules: WorldRule[];
  power: PowerSystem | null;
  foreshadowings: Foreshadowing[];
  allForeshadowings: Foreshadowing[];
  summaries: ChapterSummary[];
  allSummaries: (ChapterSummary & { chapter_idx: number })[];
  prevChapter: Chapter | null;
  style: StyleSample | null;
  /** 作品挂载的文风画像（独立 600 字预算，不占 style 的 900 字额度） */
  styleProfile: { id: number; name: string; instruction: string } | null;
  skills: string[];
  omitted: string[];
  /** 人物状态轨迹：只给最近几次变化，让 AI 写出「变过的人」而不是静态档案 */
  stateTrace: Record<number, { chapterIdx: number; state: string }[]>;
}

export function loadWork(workId: number): Work | null {
  return (getDb().prepare(`SELECT * FROM works WHERE id = ?`).get(workId) as Work) ?? null;
}

export function buildMemoryBundle(workId: number, chapterId?: number | null, skillOverride?: string[]): MemoryBundle {
  const db = getDb();
  const work = loadWork(workId);
  if (!work) throw new Error('作品不存在');
  let chapter: Chapter | null = null;
  if (chapterId) {
    chapter = (db.prepare(`SELECT * FROM chapters WHERE id = ? AND work_id = ?`).get(chapterId, workId) as Chapter) ?? null;
  }
  if (!chapter) {
    chapter =
      (db
        .prepare(`SELECT * FROM chapters WHERE work_id = ? ORDER BY idx ASC LIMIT 1`)
        .get(workId) as Chapter) ?? null;
  }
  const allCharacters = db
    .prepare(`SELECT * FROM characters WHERE work_id = ? ORDER BY CASE tier WHEN 'lead' THEN 0 WHEN 'support' THEN 1 ELSE 2 END, id`)
    .all(workId) as Character[];
  const allRules = db.prepare(`SELECT * FROM world_rules WHERE work_id = ? ORDER BY id`).all(workId) as WorldRule[];
  const power =
    (db.prepare(`SELECT * FROM power_system WHERE work_id = ?`).get(workId) as PowerSystem) ?? null;
  const allForeshadowings = db
    .prepare(`SELECT * FROM foreshadowings WHERE work_id = ? ORDER BY due_chapter`)
    .all(workId) as Foreshadowing[];
  const style = (db.prepare(`SELECT * FROM style_samples WHERE work_id = ? ORDER BY id LIMIT 1`).get(workId) as StyleSample) ?? null;
  const styleProfile = activeStyleProfileForWork(workId);
  // skillOverride 用于「本次生成临时选择技能」：传了就用传入的，不传沿用作品挂载的
  const skills =
    skillOverride ??
    (db.prepare(`SELECT skill_key FROM work_skills WHERE work_id = ? ORDER BY id`).all(workId) as { skill_key: string }[]).map(
      (s) => s.skill_key
    );
  const volume = chapter
    ? ((db.prepare(`SELECT * FROM volumes WHERE id = ?`).get(chapter.volume_id) as Volume) ?? null)
    : null;
  const prevChapter = chapter
    ? ((db
        .prepare(`SELECT * FROM chapters WHERE work_id = ? AND idx < ? ORDER BY idx DESC LIMIT 1`)
        .get(workId, chapter.idx) as Chapter) ?? null)
    : null;
  const allSummaries = chapter
    ? (db
        .prepare(
          `SELECT s.*, c.idx AS chapter_idx FROM summaries s JOIN chapters c ON c.id = s.chapter_id
           WHERE s.work_id = ? AND c.idx <= ? AND s.confirmed = 1 ORDER BY c.idx ASC`
        )
        .all(workId, chapter.idx) as (ChapterSummary & { chapter_idx: number })[])
    : [];
  // 近章摘要用于逐字承接，长线摘要用于全书连续性
  const summaries = allSummaries.slice(-6);

  const text = chapter ? `${chapter.title} ${chapter.task_card} ${chapter.outline}` : '';
  const mentioned = allCharacters.filter((c) => text.includes(c.name));
  // 长篇作品里主角与重要反派必须始终在场，不能只靠本章文本命中
  const leads = allCharacters.filter((c) => c.tier === 'lead' && !mentioned.includes(c));
  let characters = [...leads.slice(0, 4), ...mentioned];
  const omitted: string[] = [];
  if (characters.length > 10) {
    omitted.push(`${characters.length - 10} 个次要角色未进入本章上下文`);
    characters = characters.slice(0, 10);
  }
  if (chapter) {
    const others = allCharacters.filter((c) => !characters.includes(c));
    if (others.length) omitted.push(`${others.length} 个未在本章出场的角色`);
  }

  // 人物立体性的关键：档案是静态的，状态轨迹才体现「这个人经历过什么」
  const stateTrace: Record<number, { chapterIdx: number; state: string }[]> = {};
  if (characters.length) {
    const ids = characters.map((c) => c.id);
    const rows = db
      .prepare(
        `SELECT cs.character_id, cs.state, c.idx AS chapter_idx FROM character_states cs
         JOIN chapters c ON c.id = cs.chapter_id
         WHERE cs.character_id IN (${ids.map(() => '?').join(',')}) ORDER BY c.idx DESC`
      )
      .all(...ids) as { character_id: number; state: string; chapter_idx: number }[];
    for (const r of rows) {
      const list = stateTrace[r.character_id] || (stateTrace[r.character_id] = []);
      if (list.length < 3) list.push({ chapterIdx: r.chapter_idx, state: r.state });
    }
  }

  const fixedRules = allRules.filter((r) => r.rule_type === 'fixed');
  let rules = fixedRules.filter((r) => {
    if (!text) return true;
    const keywords = r.content
      .split(/[，。；、：（）]/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 3)
      .slice(0, 4);
    return r.category === '力量体系' || keywords.some((k) => text.includes(k.slice(0, 3))) || text.includes(r.category);
  });
  if (rules.length < 3) rules = fixedRules;
  rules = rules.slice(0, 10);
  if (fixedRules.length > rules.length) omitted.push(`${fixedRules.length - rules.length} 条未直接关联的规则`);
  const rulesWithReferenced = allRules.map((r) => ({
    ...r,
    referenced: rules.some((x) => x.id === r.id) ? 1 : r.referenced,
  }));
  const idx = chapter?.idx ?? 1;
  const activeFs = allForeshadowings.filter((f) => f.status === 'pending');
  // 逾期伏笔不能像以前那样直接丢掉：长篇里逾期才是真正要报警的对象，取最老的 3 条强制进入上下文
  const overdueFs = activeFs
    .filter((f) => idx - f.due_chapter > 6)
    .sort((a, b) => a.due_chapter - b.due_chapter)
    .slice(0, 3);
  const nearFs = activeFs.filter((f) => f.due_chapter <= idx + 4 && f.due_chapter >= idx - 6);
  const foreshadowings = [...overdueFs, ...nearFs];
  const pendingOthers = activeFs.filter((f) => !foreshadowings.includes(f));
  if (pendingOthers.length) omitted.push(`${pendingOthers.length} 条暂未进入回收窗口的伏笔`);

  return {
    work,
    chapter,
    volume,
    characters,
    allCharacters,
    rules: rulesWithReferenced,
    allRules: rulesWithReferenced,
    power,
    foreshadowings,
    allForeshadowings,
    summaries,
    allSummaries,
    prevChapter,
    style,
    styleProfile,
    skills,
    omitted,
    stateTrace,
  };
}

export function formatCharacters(characters: Character[], stateTrace?: Record<number, { chapterIdx: number; state: string }[]>): string {
  if (!characters.length) return '（暂无人物档案）';
  return characters
    .map((c) => {
      const p = profileOf(c);
      const lines = [
        `【${c.name}｜${TIER_LABEL[c.tier] ?? c.tier}】${c.archetype}`,
        p.appearance && `外貌：${p.appearance}`,
        p.outer && `外在：${p.outer}｜真实内在：${p.inner ?? '—'}｜特定情境：${p.situation ?? '—'}`,
        p.motive && `核心动机：${p.motive}`,
        p.fear && `恐惧与软肋：${p.fear}`,
        p.abilities && `能力与边界：${p.abilities}`,
        p.realm && `当前境界：${p.realm}`,
        p.voice && `说话习惯：${p.voice}`,
        p.arc && `成长弧线：${p.arc}`,
        p.rules && `行为准则（硬约束）：${p.rules}`,
        c.first_chapter && `首次登场：第 ${c.first_chapter} 章`,
        c.current_state && `当前状态：${c.current_state}`,
      ].filter(Boolean);
      const trace = stateTrace?.[c.id];
      if (trace?.length) {
        lines.push(`状态轨迹：${trace.map((t) => `第 ${t.chapterIdx} 章 ${t.state}`).join(' → ')}`);
      }
      return lines.join('\n');
    })
    .join('\n\n');
}

export function formatRules(rules: WorldRule[], power: PowerSystem | null): string {
  const parts: string[] = [];
  if (rules.length) {
    const fixed = rules.filter((r) => r.rule_type === 'fixed');
    if (fixed.length) {
      parts.push(`硬约束（违反即打回）：\n${fixed.map((r) => `· [${r.category}] ${r.name ? `${r.name}：` : ''}${r.content}`).join('\n')}`);
    }
    const soft = rules.filter((r) => r.rule_type === 'soft');
    if (soft.length) {
      parts.push(`软约束（应尽量遵守）：\n${soft.map((r) => `· [${r.category}] ${r.name ? `${r.name}：` : ''}${r.content}`).join('\n')}`);
    }
    const blanks = rules.filter((r) => r.rule_type === 'blank');
    if (blanks.length) parts.push(`留白区（可补充，但不得与已定死规则冲突）：\n${blanks.map((r) => `· ${r.name ? `${r.name}：` : ''}${r.content}`).join('\n')}`);
  }
  if (power) {
    const tiers = parseJSON<TierItem[]>(power.tiers, []);
    const render = (t: TierItem, depth: number): string => {
      const pad = '  '.repeat(depth);
      const line = `${pad}· ${t.name}：升级条件 ${t.condition || '—'}；能力 ${t.abilities || '—'}${
        t.limit ? `；上限 ${t.limit}` : ''
      }${t.cost ? `；代价 ${t.cost}` : ''}${t.typical ? `；典型表现 ${t.typical}` : ''}`;
      if (!t.children?.length) return line;
      return [line, ...t.children.map((child) => render(child, depth + 1))].join('\n');
    };
    if (tiers.length) {
      parts.push(`力量体系 · ${power.name}：\n${tiers.map((t) => render(t, 0)).join('\n')}`);
    }
  }
  return parts.length ? parts.join('\n\n') : '（暂无世界观规则）';
}

export function formatForeshadowings(fs: Foreshadowing[], currentIdx?: number): string {
  if (!fs.length) return '（本章无临近回收的伏笔）';
  return fs
    .map((f) => {
      // 逾期伏笔必须显式报警：长篇里最忌讳埋了就忘，AI 看到才知道该收了
      const late = currentIdx && f.status === 'pending' && currentIdx - f.due_chapter > 6 ? `【已逾期 ${currentIdx - f.due_chapter} 章，本章须回收或给出交代】` : '';
      return `· ${late}${f.title}（埋于第 ${f.planted_chapter} 章，计划第 ${f.due_chapter} 章回收）\n  内容：${f.content}\n  回收方式：${f.resolve_plan || '待定'}`;
    })
    .join('\n');
}

export function formatRecap(summaries: ChapterSummary[], prev: Chapter | null): string {
  const parts: string[] = [];
  for (const s of summaries) {
    const idx = (s as ChapterSummary & { chapter_idx?: number }).chapter_idx;
    parts.push(`· 第 ${idx ?? '?'} 章摘要：${s.core_event}`);
    const changes = parseJSON<{ name: string; state: string }[]>(s.character_changes, []);
    if (changes.length) parts.push(`  状态变化：${changes.map((c) => `${c.name}—${c.state}`).join('；')}`);
  }
  if (prev?.final || prev?.draft) {
    const text = (prev.final || prev.draft).trim();
    parts.push(`· 上一章结尾：${text.slice(-520)}`);
  }
  return parts.length ? parts.join('\n') : '（尚无前情摘要，这是开篇章节）';
}

/**
 * 全书前情回放。
 * 旧实现把已确认的逐章摘要线性摊开再 slice(0, 2600)——按章号从头截，
 * 实测第 334 章只覆盖到第 245 章，最近 85 章反而被砍掉，属方向性错误。
 * 现改为分层装配（近章 → 段落 → 卷 → 全书 → 事实台账），每层预算恒定，
 * 且分配方向是「从最新往回」，超限先丢最旧的。
 */
export function formatLongRecap(workId: number, currentIdx: number): string {
  return formatLayeredRecap(workId, currentIdx).text;
}

export function formatVolumePlan(bundle: MemoryBundle): string {
  const { work, chapter, volume } = bundle;
  if (!volume) return '（尚未建立卷级计划）';
  const rows = getDb()
    .prepare(
      `SELECT idx, title, task_card, status, word_count, word_budget, "cast" AS cast, foreshadow
       FROM chapters WHERE work_id = ? AND volume_id = ? ORDER BY idx`
    )
    .all(work.id, volume.id) as {
    idx: number;
    title: string;
    task_card: string;
    status: string;
    word_count: number;
    word_budget: number;
    cast: string;
    foreshadow: string;
  }[];
  const currentIdx = chapter?.idx ?? 0;
  const lines = rows.slice(0, 40).map((c) => {
    const mark = c.idx === currentIdx ? '→ 当前' : c.status === 'final' ? '已定稿' : c.word_count > 0 ? '已有草稿' : '待写';
    const extra = [
      c.word_budget > 0 ? `预算 ${c.word_budget} 字` : '',
      c.cast ? `人物 ${c.cast}` : '',
      c.foreshadow ? `伏笔 ${c.foreshadow}` : '',
    ]
      .filter(Boolean)
      .join('｜');
    return `· 第 ${c.idx} 章《${c.title}》｜${mark}｜${(c.task_card || '任务卡待补').slice(0, 70)}${
      extra ? `｜${extra}` : ''
    }`;
  });
  return lines.join('\n') || '（本卷还没有章节计划）';
}

export function formatPlanContext(bundle: MemoryBundle): string {
  const { work, chapter, volume } = bundle;
  const plan = resolveBookPlan(work.total_words || 300000, work.chapter_words || 3000);
  const db = getDb();
  const rows = db.prepare(`SELECT idx, status, word_count FROM chapters WHERE work_id = ? ORDER BY idx`).all(work.id) as {
    idx: number;
    status: string;
    word_count: number;
  }[];
  const written = rows.filter((c) => (c.word_count || 0) > 0).length;
  const finalCount = rows.filter((c) => c.status === 'final').length;
  const writtenWords = rows.reduce((sum, c) => sum + (c.word_count || 0), 0);
  const idx = chapter?.idx ?? 1;
  // 全书主线是「剧情合理」的锚点：没有它，写到中后段必然跑偏，因此常驻提示词
  const m = db.prepare(`SELECT * FROM mainlines WHERE work_id = ?`).get(work.id) as
    | { motivation: string; obstacle: string; goal: string; cost: string; growth: string; act1: string; act2: string; act3: string }
    | undefined;
  const mainline = m
    ? `全书主线｜动机：${m.motivation || '—'}｜障碍：${m.obstacle || '—'}｜目标：${m.goal || '—'}｜代价：${m.cost || '—'}｜成长：${m.growth || '—'}\n三幕：一幕 ${m.act1 || '—'}；二幕 ${m.act2 || '—'}；三幕 ${m.act3 || '—'}`
    : '（尚未设定全书主线，请先在大纲规划中生成）';
  const stage = stageFor(idx, plan.totalChapters);
  const volumeRows = db
    .prepare(`SELECT idx, title FROM chapters WHERE work_id = ? AND volume_id = ? ORDER BY idx`)
    .all(work.id, volume?.id ?? 0) as { idx: number; title: string }[];
  const position = volume ? `本卷第 ${Math.max(1, volumeRows.findIndex((c) => c.idx === idx) + 1)} / ${volumeRows.length} 章` : '';
  return [
    `全书目标 ${wordLabel(plan.totalWords)}字，每章约 ${plan.chapterWords} 字，预计 ${plan.totalChapters} 章 / ${plan.volumes} 卷。`,
    `已写 ${written} 章（${wordLabel(writtenWords)}字），已定稿 ${finalCount} 章，当前进度 ${Math.min(100, Math.round((written / Math.max(1, plan.totalChapters)) * 100))}%。`,
    `当前为第 ${idx} 章，处于全书 ${Math.min(100, Math.round((idx / plan.totalChapters) * 100))}% 位置｜阶段：${stage.label}。`,
    stage.guidance,
    mainline,
    volume
      ? `当前卷《${volume.title}》｜${position}｜起点：${volume.start_state || '—'}|核心冲突：${volume.core_conflict || '—'}|终点：${
          volume.end_state || '—'
        }${volume.main_events ? `|主要事件：${volume.main_events}` : ''}${
          volume.key_characters ? `|出场人物：${volume.key_characters}` : ''
        }${volume.hook ? `|卷末钩子：${volume.hook}` : ''}${volume.target_words ? `|目标字数：${volume.target_words}` : ''}`
      : '',
  ].filter(Boolean).join('\n');
}

/**
 * 整章 prompt 的分块字数预算。
 * 百万字后期真正的风险不是「记不住」，而是每个块都随章节数增长把 prompt 撑爆；
 * 这里给每个块一个硬上限，超限保留开头并留下截断标记，取舍规则固定、可观测。
 */
export const CONTEXT_BUDGET = {
  recap: 2600,
  long_recap: 3900,
  characters: 2600,
  entities: 400,
  rules: 1400,
  foreshadowings: 900,
  plan: 1200,
  volume_plan: 1600,
  style: 900,
  style_profile: 600,
} as const;

export interface ContextBudgetSection {
  key: string;
  label: string;
  chars: number;
  budget: number;
  trimmed: boolean;
}

const BUDGET_LABEL: Record<string, string> = {
  recap: '近章摘要与上一章结尾',
  long_recap: '分层长线回放',
  characters: '人物档案与状态轨迹',
  entities: '地点与物品状态',
  rules: '世界观规则',
  foreshadowings: '伏笔窗口',
  plan: '全书进度与主线',
  volume_plan: '本卷章节计划',
  style: '风格样本',
  style_profile: '文风画像',
};

/** 超过预算时保留开头（本章最相关的设定通常在前），末尾加统一标记 */
export function truncateByBudget(text: string, budget: number): { text: string; trimmed: boolean } {
  if (text.length <= budget) return { text, trimmed: false };
  return { text: `${text.slice(0, Math.max(1, budget - 12))}\n…（已按预算截断）`, trimmed: true };
}

export interface StyleProfilePromptPreview {
  /** 实际拼进提示词的那一段文本（含独立段标题或原位替换内容） */
  block: string;
  /** 画像正文实际占用字数 */
  chars: number;
  budget: number;
  trimmed: boolean;
  /** appended：模板无 {{style_profile}} 时独立追加；template：模板内原位替换 */
  mode: 'appended' | 'template';
  /** template 模式下替换发生在模板第几行（从 1 开始） */
  line: number | null;
}

/**
 * 预览画像在实际生成提示词里的样子。
 * 复用 buildChapterPrompt 的同一套拼装规则：模板含 {{style_profile}} 时原位替换，
 * 否则以「【文风画像】」独立段追加在提示词末尾（技能包之前），预算同样取 CONTEXT_BUDGET.style_profile。
 * 预览与生成共用 truncateByBudget，截断标记与占用字数完全一致。
 */
export function previewStyleProfilePrompt(instruction: string): StyleProfilePromptPreview {
  const tpl = getPromptTemplate('chapter_generate');
  const budget = CONTEXT_BUDGET.style_profile;
  const fitted = truncateByBudget((instruction || '').trim().slice(0, budget), budget);
  const match = tpl.content.match(/\{\{style_profile\}\}/);
  const mode: 'appended' | 'template' = match ? 'template' : 'appended';
  const line =
    match && match.index != null
      ? tpl.content.slice(0, match.index).split('\n').length
      : null;
  return {
    block: mode === 'template' ? fitted.text : `【文风画像】\n${fitted.text}`,
    chars: fitted.text.length,
    budget,
    trimmed: fitted.trimmed,
    mode,
    line,
  };
}

export interface ChapterBlocksDetail {
  blocks: Record<string, string>;
  budget: {
    sections: ContextBudgetSection[];
    totalChars: number;
    totalTokens: number;
    overBudget: boolean;
  };
}

export function assembleChapterBlocksDetailed(bundle: MemoryBundle): ChapterBlocksDetail {
  const { work, chapter, volume } = bundle;
  const pw = bundle.power;
  const idx = chapter?.idx ?? 1;
  const layered = formatLayeredRecap(bundle.work.id, idx);
  const canonRows = listCanonFacts(bundle.work.id, 24);
  const raw: Record<string, string> = {
    characters: formatCharacters(bundle.characters, bundle.stateTrace),
    rules: formatRules(bundle.rules, pw),
    foreshadowings: formatForeshadowings(bundle.foreshadowings, idx),
    recap: formatRecap(bundle.summaries, bundle.prevChapter),
    plan: formatPlanContext(bundle),
    long_recap: layered.text,
    canon: canonRows.length ? canonRows.map((f) => `· 第 ${f.source_chapter} 章已坐实：${f.fact}`).join('\n') : '（暂无已坐实事实）',
    volume_plan: formatVolumePlan(bundle),
    chapter: chapter ? `第 ${chapter.idx} 章《${chapter.title}》` : '未命名章节',
    task: chapter?.task_card || '（未填写任务卡）',
    task_type: chapter?.task_type || '推进',
    rhythm: chapter?.rhythm || '推进',
    hook: chapter?.hook_type ? `${chapter.hook_type}钩，需在第 ${chapter.hook_due_idx ?? (chapter.idx + 2)} 章前后回应` : '（未指定钩子）',
    volume: volume
      ? `《${volume.title}》｜起点：${volume.start_state || '—'}｜核心冲突：${volume.core_conflict || '—'}｜终点：${volume.end_state || '—'}`
      : '（未设置卷）',
    tone: work.tone,
    pov: work.pov,
    words: String(work.chapter_words),
    storyline: storylineContextForChapter(bundle.work.id, idx),
    entities: formatEntityContext(bundle.work.id, 10),
    style: bundle.style?.content?.slice(0, 900) || '（暂无风格样本）',
    // 文风画像是独立额度：没有挂载时为空，不进入预算区块，也不挤压风格样本
    style_profile: bundle.styleProfile?.instruction?.slice(0, 600) || '',
  };
  const blocks: Record<string, string> = {};
  const sections: ContextBudgetSection[] = [];
  for (const key of Object.keys(raw)) {
    const budget = (CONTEXT_BUDGET as Record<string, number>)[key];
    if (!budget) {
      blocks[key] = raw[key];
      continue;
    }
    const fitted = truncateByBudget(raw[key], budget);
    blocks[key] = fitted.text;
    sections.push({
      key,
      label: BUDGET_LABEL[key] || key,
      chars: fitted.text.length,
      budget,
      trimmed: fitted.trimmed,
    });
  }
  const all = Object.values(blocks).join('\n');
  return {
    blocks,
    budget: {
      sections,
      totalChars: all.length,
      totalTokens: estimateTokens(all),
      overBudget: sections.some((s) => s.trimmed),
    },
  };
}

export function assembleChapterBlocks(bundle: MemoryBundle): Record<string, string> {
  return assembleChapterBlocksDetailed(bundle).blocks;
}

export function renderTemplate(template: string, vars: Record<string, string>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_, key: string) => vars[key] ?? `（${key} 未提供）`);
}

export function getPromptTemplate(key: string): { content: string; version: number; name: string } {
  const row = getDb()
    .prepare(`SELECT * FROM prompt_templates WHERE key = ? AND active = 1 ORDER BY version DESC LIMIT 1`)
    .get(key) as { content: string; version: number; name: string } | undefined;
  if (row) return row;
  return { content: '{{content}}', version: 1, name: key };
}

const LONG_FORM_RULES = `【长线连续性硬约束】
1. 只写本章任务卡范围内的事件，不得提前完成后续章节的任务，也不得提前揭示未到期的伏笔。
2. 人物当前状态、能力边界、已定死世界观规则不得矛盾；未确认的设定只能作为传闻或留白，不得写成事实。
3. 长篇节奏：开篇立局、中段升级、卷末兑现；每一章至少推进一件事，并留下一个具体钩子。
4. 对话必须符合人物说话习惯；不要用旁白解释情绪，把情绪落在动作、物件与选择上。
5. 若本章涉及旧人物或旧事件，必须与「全书关键情节回放」保持一致，不得改写已发生的事实。
6. 「已坐实事实台账」里的每一条都是已发生的事实，本章不得推翻、不得给出矛盾版本；需要颠覆时必须先写颠覆过程。
7. 标注为「已逾期」的伏笔，本章必须回收或至少给出明确交代，不得继续悬着。
8. 人物立体性：主角与重要配角在本章要有一次体现其内在矛盾的具体选择或行为（恐惧、软肋、行为准则三者至少命中一个），不允许只推进剧情不塑造人物。`;

export function buildChapterPrompt(bundle: MemoryBundle, extraVars: Record<string, string> = {}) {
  const blocks = assembleChapterBlocks(bundle);
  const tpl = getPromptTemplate('chapter_generate');
  const rendered = renderTemplate(tpl.content, { ...blocks, ...extraVars });
  // 旧模板没有长线区块时，在这里补齐；新模板已含 {{plan}} 时不重复追加
  const chain = /\{\{plan\}\}/.test(tpl.content)
    ? ''
    : `【五、全书长线连续性】\n${blocks.plan}\n\n【六、全书关键情节回放】\n${blocks.long_recap}\n\n【七、本卷章节计划】\n${blocks.volume_plan}\n\n${LONG_FORM_RULES}`;
  // 故事线节点：模板没有 {{storyline}} 时独立追加，确保「本章该推进哪条线」一定进入上下文
  const storylineBlock =
    blocks.storyline && !/\{\{storyline\}\}/.test(tpl.content) ? `【本章故事线】\n${blocks.storyline}` : '';
  // 文风画像：模板自带 {{style_profile}} 时已渲染；旧模板没有则独立追加，且不占 style 预算
  const styleProfileBlock =
    bundle.styleProfile && !/\{\{style_profile\}\}/.test(tpl.content) && blocks.style_profile
      ? `【文风画像】\n${blocks.style_profile}`
      : '';
  // 挂载的技能包以硬约束形式追加在提示词末尾，不改动可配置模板；同时带回逐条注入明细
  const { text: extra, report: skillReport } = skillBlockReport(bundle.skills);
  // 地点/物品状态：模板没有 {{entities}} 时独立追加，避免同一地点被反复写成「第一次到达」
  const entityBlock = blocks.entities && !/\{\{entities\}\}/.test(tpl.content) ? `【地点与物品现状】\n${blocks.entities}` : '';
  const prompt = [rendered, chain, storylineBlock, entityBlock, styleProfileBlock, extra].filter(Boolean).join('\n\n');
  return { prompt, blocks, template: tpl, skillReport };
}

export interface MemoryStat {
  files: number;
  tokens: number;
  characters: number;
  rules: number;
  foreshadowings: number;
  summaries: number;
  omitted: string[];
  /** 分层记忆各层的条目数，长线是否真的建起来了看这里 */
  layers?: { arc: number; volume: number; book: number; canon: number };
  /** 分块字数预算与实际占用：超预算时哪一块被截断，前端据此展示 */
  budget: ChapterBlocksDetail['budget'];
}

export function memoryStats(bundle: MemoryBundle): MemoryStat {
  const { blocks, budget } = assembleChapterBlocksDetailed(bundle);
  const skillText = skillBlockFor(bundle.skills);
  const arcs = listArcSummaries(bundle.work.id);
  const canonCount = listCanonFacts(bundle.work.id, 999).length;
  const files =
    bundle.characters.length +
    bundle.rules.length +
    bundle.foreshadowings.length +
    bundle.allSummaries.length +
    (bundle.style ? 1 : 0) +
    (bundle.styleProfile ? 1 : 0) +
    1 +
    bundle.skills.length +
    arcs.length +
    canonCount;
  const tokens = estimateTokens(
    // canon 已作为分层回放的第一段并入 long_recap，这里不重复计入，否则 token 会虚高
    `${blocks.characters}\n${blocks.rules}\n${blocks.foreshadowings}\n${blocks.recap}\n${blocks.plan}\n${blocks.long_recap}\n${blocks.volume_plan}\n${blocks.chapter}\n${blocks.task}\n${blocks.volume}\n${blocks.style}\n${blocks.style_profile}\n${skillText}`
  );
  return {
    files,
    tokens,
    characters: bundle.characters.length,
    rules: bundle.rules.length,
    foreshadowings: bundle.foreshadowings.length,
    summaries: bundle.allSummaries.length,
    omitted: bundle.omitted,
    layers: {
      arc: arcs.filter((a) => a.level === 'arc').length,
      volume: arcs.filter((a) => a.level === 'volume').length,
      book: arcs.filter((a) => a.level === 'book').length,
      canon: canonCount,
    },
    budget,
  };
}
