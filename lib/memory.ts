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
import { skillBlockFor } from './skills';
import { resolveBookPlan, stageFor, wordLabel } from './plan';

export const TIER_LABEL: Record<string, string> = { lead: '主角 / 重要反派', support: '重要配角', extra: '龙套' };

export interface CharacterProfile {
  basic?: string;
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
  skills: string[];
  omitted: string[];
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
  const foreshadowings = allForeshadowings.filter(
    (f) => f.status === 'pending' && f.due_chapter <= idx + 4 && f.due_chapter >= idx - 6
  );
  const pendingOthers = allForeshadowings.filter((f) => f.status === 'pending' && !foreshadowings.includes(f));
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
    skills,
    omitted,
  };
}

export function formatCharacters(characters: Character[]): string {
  if (!characters.length) return '（暂无人物档案）';
  return characters
    .map((c) => {
      const p = profileOf(c);
      const lines = [
        `【${c.name}｜${TIER_LABEL[c.tier] ?? c.tier}】${c.archetype}`,
        p.outer && `外在：${p.outer}｜真实内在：${p.inner ?? '—'}｜特定情境：${p.situation ?? '—'}`,
        p.motive && `核心动机：${p.motive}`,
        p.fear && `恐惧与软肋：${p.fear}`,
        p.abilities && `能力与边界：${p.abilities}`,
        p.voice && `说话习惯：${p.voice}`,
        p.rules && `行为准则（硬约束）：${p.rules}`,
        c.current_state && `当前状态：${c.current_state}`,
      ].filter(Boolean);
      return lines.join('\n');
    })
    .join('\n\n');
}

export function formatRules(rules: WorldRule[], power: PowerSystem | null): string {
  const parts: string[] = [];
  if (rules.length) {
    parts.push(
      rules
        .filter((r) => r.rule_type === 'fixed')
        .map((r) => `· [${r.category}] ${r.content}`)
        .join('\n')
    );
    const blanks = rules.filter((r) => r.rule_type === 'blank');
    if (blanks.length) parts.push(`留白区（可补充，但不得与已定死规则冲突）：\n${blanks.map((r) => `· ${r.content}`).join('\n')}`);
  }
  if (power) {
    const tiers = parseJSON<{ name: string; condition: string; abilities: string; cost: string }[]>(power.tiers, []);
    if (tiers.length) {
      parts.push(
        `力量体系 · ${power.name}：\n` +
          tiers.map((t) => `· ${t.name}：升级条件 ${t.condition}；能力 ${t.abilities}；代价 ${t.cost}`).join('\n')
      );
    }
  }
  return parts.length ? parts.join('\n\n') : '（暂无世界观规则）';
}

export function formatForeshadowings(fs: Foreshadowing[]): string {
  if (!fs.length) return '（本章无临近回收的伏笔）';
  return fs
    .map(
      (f) =>
        `· ${f.title}（埋于第 ${f.planted_chapter} 章，计划第 ${f.due_chapter} 章回收）\n  内容：${f.content}\n  回收方式：${f.resolve_plan || '待定'}`
    )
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

export function formatLongRecap(summaries: (ChapterSummary & { chapter_idx: number })[], currentIdx: number): string {
  const rows = summaries.filter((s) => s.confirmed === 1 && s.chapter_idx < currentIdx);
  if (!rows.length) return '（尚无已确认的前情）';
  const picks = rows.length <= 24 ? rows : rows.filter((_, i) => i % 4 === 0 || i >= rows.length - 6);
  const lines = picks.map((s) => `· 第 ${s.chapter_idx} 章：${(s.core_event || '').replace(/\s+/g, ' ').slice(0, 70)}`);
  return lines.join('\n').slice(0, 2600);
}

export function formatVolumePlan(bundle: MemoryBundle): string {
  const { work, chapter, volume } = bundle;
  if (!volume) return '（尚未建立卷级计划）';
  const rows = getDb()
    .prepare(`SELECT idx, title, task_card, status, word_count FROM chapters WHERE work_id = ? AND volume_id = ? ORDER BY idx`)
    .all(work.id, volume.id) as { idx: number; title: string; task_card: string; status: string; word_count: number }[];
  const currentIdx = chapter?.idx ?? 0;
  const lines = rows.slice(0, 40).map((c) => {
    const mark = c.idx === currentIdx ? '→ 当前' : c.status === 'final' ? '已定稿' : c.word_count > 0 ? '已有草稿' : '待写';
    return `· 第 ${c.idx} 章《${c.title}》｜${mark}｜${(c.task_card || '任务卡待补').slice(0, 70)}`;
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
    volume ? `当前卷《${volume.title}》｜${position}｜起点：${volume.start_state || '—'}|核心冲突：${volume.core_conflict || '—'}|终点：${volume.end_state || '—'}` : '',
  ].filter(Boolean).join('\n');
}

export function assembleChapterBlocks(bundle: MemoryBundle) {
  const { work, chapter, volume } = bundle;
  const pw = bundle.power;
  return {
    characters: formatCharacters(bundle.characters),
    rules: formatRules(bundle.rules, pw),
    foreshadowings: formatForeshadowings(bundle.foreshadowings),
    recap: formatRecap(bundle.summaries, bundle.prevChapter),
    plan: formatPlanContext(bundle),
    long_recap: formatLongRecap(bundle.allSummaries, chapter?.idx ?? 1),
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
    style: bundle.style?.content?.slice(0, 900) || '（暂无风格样本）',
  } as Record<string, string>;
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
5. 若本章涉及旧人物或旧事件，必须与「全书关键情节回放」保持一致，不得改写已发生的事实。`;

export function buildChapterPrompt(bundle: MemoryBundle, extraVars: Record<string, string> = {}) {
  const blocks = assembleChapterBlocks(bundle);
  const tpl = getPromptTemplate('chapter_generate');
  const rendered = renderTemplate(tpl.content, { ...blocks, ...extraVars });
  // 旧模板没有长线区块时，在这里补齐；新模板已含 {{plan}} 时不重复追加
  const chain = /\{\{plan\}\}/.test(tpl.content)
    ? ''
    : `【五、全书长线连续性】\n${blocks.plan}\n\n【六、全书关键情节回放】\n${blocks.long_recap}\n\n【七、本卷章节计划】\n${blocks.volume_plan}\n\n${LONG_FORM_RULES}`;
  // 挂载的技能包以硬约束形式追加在提示词末尾，不改动可配置模板
  const extra = skillBlockFor(bundle.skills);
  const prompt = [rendered, chain, extra].filter(Boolean).join('\n\n');
  return { prompt, blocks, template: tpl };
}

export interface MemoryStat {
  files: number;
  tokens: number;
  characters: number;
  rules: number;
  foreshadowings: number;
  summaries: number;
  omitted: string[];
}

export function memoryStats(bundle: MemoryBundle): MemoryStat {
  const blocks = assembleChapterBlocks(bundle);
  const skillText = skillBlockFor(bundle.skills);
  const files =
    bundle.characters.length +
    bundle.rules.length +
    bundle.foreshadowings.length +
    bundle.allSummaries.length +
    (bundle.style ? 1 : 0) +
    1 +
    bundle.skills.length;
  const tokens = estimateTokens(
    `${blocks.characters}\n${blocks.rules}\n${blocks.foreshadowings}\n${blocks.recap}\n${blocks.plan}\n${blocks.long_recap}\n${blocks.volume_plan}\n${blocks.chapter}\n${blocks.task}\n${blocks.volume}\n${blocks.style}\n${skillText}`
  );
  return {
    files,
    tokens,
    characters: bundle.characters.length,
    rules: bundle.rules.length,
    foreshadowings: bundle.foreshadowings.length,
    summaries: bundle.allSummaries.length,
    omitted: bundle.omitted,
  };
}
