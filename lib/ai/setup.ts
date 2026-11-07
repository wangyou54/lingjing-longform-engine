import { assertWorkManager, assertWorkOwner } from '../auth';
import { getDb } from '../db';
import { generate } from './gateway';
import {
  hookTypeFor,
  normalizeBookPlan,
  planSummaryText,
  resolveBookPlan,
  rhythmFor,
  stageFor,
  taskTypeFor,
  type BookPlanConfig,
  type BookPlanDraft,
} from '../plan';
import { extractJSON } from '../utils';
import type { Chapter, User, Volume, Work } from '../types';

const GENRES = ['古风悬疑', '玄幻', '仙侠', '都市', '科幻', '悬疑', '历史', '言情', '无限流', '其他'];
const PLATFORMS = ['起点中文网', '番茄小说', '晋江文学城', '七猫中文网', '出版向'];
const POVS = ['第三人称限知', '第三人称全知', '第一人称', '双线视角'];
const TONES = ['冷峻克制', '悬疑压抑', '轻快明亮', '热血爽利', '温柔细腻', '荒诞黑色'];
const COVERS = ['mist', 'night', 'cinnabar', 'jade', 'ink'];
const HOOKS = ['悬念', '反转', '冲突', '新信息', '两难'] as const;

export interface WorkDraftInput {
  title?: string;
  genre?: string;
  synopsis?: string;
  reader_profile?: string;
  platform?: string;
  pov?: string;
  tone?: string;
  total_words?: number;
  chapter_words?: number;
  cover_style?: string;
  requirement?: string;
  modelId?: number | null;
}

export interface WorkDraft {
  title: string;
  genre: string;
  synopsis: string;
  reader_profile: string;
  platform: string;
  pov: string;
  tone: string;
  total_words: number;
  chapter_words: number;
  cover_style: string;
  reason?: string;
}

function pickEnum(value: unknown, allowed: string[], fallback: string): string {
  const v = String(value || '').trim();
  if (allowed.includes(v)) return v;
  const hit = allowed.find((a) => v.includes(a) || a.includes(v));
  return hit || fallback;
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.round(Math.min(max, Math.max(min, n)));
}

function normalizeDraft(raw: any, input: WorkDraftInput): WorkDraft | null {
  if (!raw || typeof raw !== 'object') return null;
  const total = clampInt(raw.total_words ?? input.total_words, 10000, 3000000, 600000);
  const plan = resolveBookPlan(total, clampInt(raw.chapter_words ?? input.chapter_words, 800, 12000, 3000));
  const title = String(raw.title || input.title || '').trim().slice(0, 30);
  const synopsis = String(raw.synopsis || input.synopsis || '').trim();
  if (!title || !synopsis) return null;
  return {
    title,
    genre: pickEnum(raw.genre ?? input.genre, GENRES, '古风悬疑'),
    synopsis,
    reader_profile: String(raw.reader_profile || input.reader_profile || '').trim(),
    platform: pickEnum(raw.platform ?? input.platform, PLATFORMS, '起点中文网'),
    pov: pickEnum(raw.pov ?? input.pov, POVS, '第三人称限知'),
    tone: pickEnum(raw.tone ?? input.tone, TONES, '冷峻克制'),
    total_words: plan.totalWords,
    chapter_words: plan.chapterWords,
    cover_style: pickEnum(raw.cover_style ?? input.cover_style, COVERS, 'mist'),
    reason: String(raw.reason || '').trim(),
  };
}

export async function draftWorkAI(user: User, input: WorkDraftInput) {
  const requirement = (input.requirement || '').trim();
  const config = resolveBookPlan(input.total_words || 600000, input.chapter_words || 3000);
  const prompt = `你是「灵境·长文引擎」的开书策划。请根据作者的要求，一次性给出可直接开始写作的开书方案。
作者要求：${requirement || '（没有特别要求，请自由发挥，但必须便于长篇连载）'}
当前已知：书名「${input.title || '未定'}」｜题材「${input.genre || '未定'}」｜已有梗概：${input.synopsis || '（空）'}
篇幅基准（系统按字数推算，不得随意偏离）：${planSummaryText(config)}。

请输出严格 JSON（不要解释、不要 markdown）：
{"title":"2—10 字书名","genre":"${GENRES.join('|')} 中选一个","synopsis":"200—300 字梗概，写清主角是谁、困境、目标、与众不同设定与一句话卖点","reader_profile":"50—100 字读者画像","platform":"${PLATFORMS.join('|')} 中选一个","pov":"${POVS.join('|')} 中选一个","tone":"${TONES.join('|')} 中选一个","total_words":数字,"chapter_words":数字,"cover_style":"${COVERS.join('|')} 中选一个","reason":"一句话说明这样的篇幅与文风为什么适合这个故事"}

硬约束：书名不撞热门作品；梗概先抛冲突再给追读理由，不剧透结局；总字数与单章字数必须匹配系统给出的章节与卷数规模。`;
  const result = await generate({
    taskKey: 'work_setup',
    prompt,
    user,
    module: '新建作品',
    modelId: input.modelId ?? null,
    expectedOutputTokens: 900,
    maxTokens: 2200,
    useCache: false,
  });
  const draft = normalizeDraft(extractJSON<any>(result.content, {}), input);
  if (!draft) throw new Error('模型返回的开书方案格式无法解析，请重试');
  return { draft, meta: { cost: result.cost, model: result.modelLabel, via: result.via } };
}

const FIELD_HINTS: Record<string, string> = {
  title: '只给一个书名（2—10 字），要有记忆点、不撞热门作品。',
  synopsis: '写 200—300 字梗概：主角是谁、面临什么困境、要达成什么目标、与众不同的设定，最后给一句话卖点；不剧透结局。',
  reader_profile: '写 50—100 字读者画像：年龄层、偏好、雷点。',
  pov: `从 ${POVS.join('、')} 中选一个最适合长篇叙事的视角，只输出该词。`,
  tone: `从 ${TONES.join('、')} 中选一个最贴合故事的情绪基调，只输出该词。`,
  genre: `从 ${GENRES.join('、')} 中选一个最合适的题材，只输出该词。`,
  platform: `从 ${PLATFORMS.join('、')} 中选一个目标平台，只输出该词。`,
  cover_style: `从 ${COVERS.join('、')} 中选一个封面气质代码，只输出该词。`,
  length: '给出合理的 total_words（总字数）与 chapter_words（每章字数）两个整数，并说明预计章节数与卷数。长篇优先 3000 字/章。',
};

export async function assistFieldAI(user: User, input: WorkDraftInput, field: string) {
  if (!FIELD_HINTS[field]) throw new Error('不支持的字段');
  const config = resolveBookPlan(input.total_words || 600000, input.chapter_words || 3000);
  const prompt = `你是「灵境·长文引擎」的开书助理。作者正在填写开书信息，请为指定字段生成一个可直接使用的内容。
作者要求：${(input.requirement || '').trim() || '（无特别要求，请与已有信息保持一致）'}
已有信息：书名「${input.title || '未定'}」｜题材「${input.genre || '未定'}」｜梗概：${input.synopsis || '（空）'}｜读者画像：${input.reader_profile || '（空）'}｜篇幅：${planSummaryText(config)}
当前字段：${field}
要求：${FIELD_HINTS[field]}
输出严格 JSON：${field === 'length' ? '{"total_words":数字,"chapter_words":数字,"reason":"说明"}' : '{"value":"字段内容","note":"一句简短说明"}'}`;
  const result = await generate({
    taskKey: 'field_assist',
    prompt,
    user,
    module: '新建作品',
    modelId: input.modelId ?? null,
    expectedOutputTokens: field === 'synopsis' ? 600 : 200,
    maxTokens: 900,
    useCache: false,
  });
  const parsed = extractJSON<any>(result.content, {});
  if (field === 'length') {
    const total = clampInt(parsed.total_words, 10000, 3000000, 600000);
    const chapterWords = clampInt(parsed.chapter_words, 800, 12000, 3000);
    return {
      field,
      value: '',
      total_words: total,
      chapter_words: chapterWords,
      note: String(parsed.reason || '').trim(),
      meta: { cost: result.cost, model: result.modelLabel, via: result.via },
    };
  }
  const value = String(parsed.value || '').trim();
  if (!value) throw new Error('模型返回内容为空，请重试');
  const allowed = field === 'genre' ? GENRES : field === 'pov' ? POVS : field === 'tone' ? TONES : field === 'platform' ? PLATFORMS : field === 'cover_style' ? COVERS : null;
  return {
    field,
    value: allowed ? pickEnum(value, allowed, allowed[0]) : value,
    note: String(parsed.note || '').trim(),
    meta: { cost: result.cost, model: result.modelLabel, via: result.via },
  };
}

function workBrief(work: Work, config: BookPlanConfig) {
  return `作品：《${work.title}》｜题材：${work.genre}｜视角：${work.pov}｜文风：${work.tone}｜平台：${work.platform}
梗概：${work.synopsis || '（空）'}
读者画像：${work.reader_profile || '（空）'}
篇幅基准：${planSummaryText(config)}`;
}

function memoryBrief(workId: number) {
  const db = getDb();
  const chars = db.prepare(`SELECT name, tier FROM characters WHERE work_id = ? ORDER BY CASE tier WHEN 'lead' THEN 0 ELSE 1 END, id LIMIT 12`).all(workId) as { name: string; tier: string }[];
  const rules = db.prepare(`SELECT category, content FROM world_rules WHERE work_id = ? AND rule_type = 'fixed' ORDER BY id LIMIT 10`).all(workId) as { category: string; content: string }[];
  const volumes = db.prepare(`SELECT idx, title, end_state FROM volumes WHERE work_id = ? ORDER BY idx`).all(workId) as any[];
  return {
    chars: chars.map((c) => c.name).join('、') || '（暂无）',
    rules: rules.map((r) => `[${r.category}] ${r.content}`).join('\n') || '（暂无）',
    volumes: volumes.map((v) => `第 ${v.idx} 卷《${v.title}》→ ${v.end_state || '（未写终点）'}`).join('\n') || '（暂无）',
  };
}

export async function previewBookPlanAI(user: User, workId: number, requirement: string, modelId: number | null = null) {
  assertWorkOwner(workId, user);
  const db = getDb();
  const work = db.prepare(`SELECT * FROM works WHERE id = ?`).get(workId) as Work | undefined;
  if (!work) throw new Error('作品不存在');
  const config = resolveBookPlan(work.total_words || 300000, work.chapter_words || 3000);
  const brief = workBrief(work, config);
  const memory = memoryBrief(workId);
  const firstVolumeCount = Math.min(config.chapterPerVolume, config.totalChapters);
  const prompt = `你是百万字长篇小说的总规划师。请按下面的篇幅与作者要求，给出可直接拆章的全书卷级规划。
${brief}

已有角色：${memory.chars}
已定死规则：
${memory.rules}
已有卷（若有，请在此基础上延续，不要重复）：
${memory.volumes}

作者要求：${requirement || '（无特别要求，请按题材与篇幅做出合理判断）'}

系统推算（必须遵守）：共 ${config.totalChapters} 章，分 ${config.volumes} 卷，每卷约 ${config.chapterPerVolume} 章。

输出严格 JSON（不要解释、不要 markdown）：
{"mainline":{"motivation":"","obstacle":"","goal":"","cost":"","growth":"","act1":"","act2":"","act3":""},
"volumes":[{"title":"第一卷 · 卷名","start_state":"本卷起点状态，必须具体","core_conflict":"本卷核心冲突","end_state":"本卷终点状态，必须真的发生变化","chapter_count":${config.chapterPerVolume},"chapters":[{"title":"第1章 标题","task_card":"核心事件 + 结束时状态变化"}]}],
"notes":"长线节奏、伏笔与人物弧线安排"}

硬约束：
1. volumes 数组数量必须是 ${config.volumes}；各卷 chapter_count 之和必须是 ${config.totalChapters}（最后一卷可少）。
2. 第一卷 chapters 必须完整列出 ${firstVolumeCount} 条，后续卷可省略 chapters，只给起点/冲突/终点与章数。
3. 百万字长篇必须安排：开篇立局、阶段升级、不可逆代价、长线伏笔、关系变化；首卷不得揭底，卷末必须留下可回收的钩子。
4. 每章任务卡一句话：核心事件 + 结束时状态变化，必须可被后文判断是否完成。
5. 人物与已定死规则不得违背；不新增与已有主线冲突的设定。`;
  const result = await generate({
    taskKey: 'book_plan',
    prompt,
    user,
    modelId,
    module: '大纲规划',
    workId,
    expectedOutputTokens: 3200,
    maxTokens: 8192,
    useCache: false,
  });
  const plan = normalizeBookPlan(extractJSON<any>(result.content, {}), config);
  if (!plan) throw new Error('模型返回的规划无法解析，请重试');
  const hasBody = (db.prepare(`SELECT COUNT(*) AS n FROM chapters WHERE work_id = ? AND (draft != '' OR final != '')`).get(workId) as { n: number }).n > 0;
  return {
    plan,
    config,
    hasBody,
    meta: { cost: result.cost, model: result.modelLabel, via: result.via },
  };
}

export async function applyBookPlanAI(
  user: User,
  workId: number,
  rawPlan: BookPlanDraft,
  opts: { fillFirstVolume?: boolean } = {}
) {
  assertWorkManager(workId, user);
  const db = getDb();
  const work = db.prepare(`SELECT * FROM works WHERE id = ?`).get(workId) as Work | undefined;
  if (!work) throw new Error('作品不存在');
  const config = resolveBookPlan(work.total_words || 300000, work.chapter_words || 3000);
  const plan = normalizeBookPlan(rawPlan, config);
  if (!plan) throw new Error('规划数据无效，请重新生成');

  const ml = plan.mainline;
  const exists = db.prepare(`SELECT id FROM mainlines WHERE work_id = ?`).get(workId);
  if (exists) {
    db.prepare(
      `UPDATE mainlines SET motivation = ?, obstacle = ?, goal = ?, cost = ?, growth = ?, act1 = ?, act2 = ?, act3 = ?, updated_at = datetime('now','localtime') WHERE work_id = ?`
    ).run(ml.motivation, ml.obstacle, ml.goal, ml.cost, ml.growth, ml.act1, ml.act2, ml.act3, workId);
  } else {
    db.prepare(
      `INSERT INTO mainlines (work_id, motivation, obstacle, goal, cost, growth, act1, act2, act3) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(workId, ml.motivation, ml.obstacle, ml.goal, ml.cost, ml.growth, ml.act1, ml.act2, ml.act3);
  }

  const hasBody = (db.prepare(`SELECT COUNT(*) AS n FROM chapters WHERE work_id = ? AND (draft != '' OR final != '')`).get(workId) as { n: number }).n > 0;
  if (hasBody) {
    db.prepare(`UPDATE works SET updated_at = datetime('now','localtime') WHERE id = ?`).run(workId);
    return {
      applied: 'mainline' as const,
      volumes: 0,
      chapters: 0,
      filled: 0,
      note: '作品已有正文，为避免破坏已写内容，本次只回写三幕主线；卷章结构请使用单卷 AI 拆章逐卷补充。',
    };
  }

  db.prepare(`DELETE FROM volumes WHERE work_id = ?`).run(workId);
  let globalIdx = 1;
  let volumeCount = 0;
  let chapterCount = 0;
  let firstVolumeId = 0;
  for (const volume of plan.volumes) {
    const vid = Number(
      db
        .prepare(
          `INSERT INTO volumes (work_id, idx, title, start_state, core_conflict, end_state) VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(
          workId,
          volume.idx,
          volume.title,
          volume.start_state,
          volume.core_conflict,
          volume.end_state
        ).lastInsertRowid
    );
    if (!firstVolumeId) firstVolumeId = vid;
    volumeCount++;
    const count = Math.min(60, Math.max(1, volume.chapter_count));
    for (let i = 1; i <= count; i++) {
      const detail = volume.chapters?.[i - 1];
      const title = detail?.title?.trim() || `第 ${globalIdx} 章 · 未命名`;
      const fallbackTask =
        i === 1
          ? `进入本卷新局：${volume.start_state || '承接上一卷结果'}；结束时确认本卷核心问题。`
          : i === count
            ? `兑现本卷终点：${volume.end_state || '主角付出代价并得到结果'}；为下一卷留下钩子。`
            : `推进本卷核心冲突一步：${volume.core_conflict || '对手开始反击'}；结束时主角的判断或处境发生一次变化。`;
      const task = detail?.task_card?.trim() || fallbackTask;
      const rhythm = rhythmFor(i, count);
      const taskType = taskTypeFor(i);
      const hook = hookTypeFor(i, count);
      db.prepare(
        `INSERT INTO chapters (work_id, volume_id, idx, title, task_card, task_type, rhythm, hook_type, hook_status, hook_due_idx)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'planted', ?)`
      ).run(workId, vid, globalIdx, title, task, taskType, rhythm, hook, Math.min(config.totalChapters, globalIdx + 3));
      chapterCount++;
      globalIdx++;
    }
  }
  db.prepare(`UPDATE works SET updated_at = datetime('now','localtime') WHERE id = ?`).run(workId);

  let filled = 0;
  if (opts.fillFirstVolume && firstVolumeId) {
    const first = plan.volumes[0];
    const detailComplete = first?.chapters && first.chapters.length >= first.chapter_count;
    if (!detailComplete) {
      try {
        const res = await planVolumeChaptersAI(user, workId, firstVolumeId, '', true);
        filled = res.updated;
      } catch {
        filled = 0;
      }
    }
  }

  return {
    applied: 'full' as const,
    volumes: volumeCount,
    chapters: chapterCount,
    filled,
    note: `已按 ${config.totalChapters} 章 / ${config.volumes} 卷重建全书结构。`,
  };
}

export async function planVolumeChaptersAI(
  user: User,
  workId: number,
  volumeId: number,
  requirement: string,
  skipAuth = false,
  modelId: number | null = null
) {
  if (!skipAuth) assertWorkOwner(workId, user);
  const db = getDb();
  const work = db.prepare(`SELECT * FROM works WHERE id = ?`).get(workId) as Work | undefined;
  if (!work) throw new Error('作品不存在');
  const volume = db.prepare(`SELECT * FROM volumes WHERE id = ? AND work_id = ?`).get(volumeId, workId) as Volume | undefined;
  if (!volume) throw new Error('卷不存在');
  const config = resolveBookPlan(work.total_words || 300000, work.chapter_words || 3000);
  const chapters = db
    .prepare(`SELECT * FROM chapters WHERE work_id = ? AND volume_id = ? ORDER BY idx`)
    .all(workId, volumeId) as Chapter[];
  if (!chapters.length) throw new Error('本卷还没有章节，请先创建章节');
  const targets = chapters.filter((c) => c.status !== 'final' && !(c.draft || '').trim() && !(c.final || '').trim()).slice(0, 40);
  if (!targets.length) return { updated: 0, note: '本卷章节都已有正文或已定稿，无需拆章。' };

  const prev = db
    .prepare(
      `SELECT c.idx, c.title, c.task_card FROM chapters c JOIN volumes v ON v.id = c.volume_id
       WHERE c.work_id = ? AND v.idx < ? ORDER BY c.idx DESC LIMIT 3`
    )
    .all(workId, volume.idx) as { idx: number; title: string; task_card: string }[];
  const nextVolumes = db.prepare(`SELECT idx, title, start_state FROM volumes WHERE work_id = ? AND idx > ? ORDER BY idx LIMIT 2`).all(workId, volume.idx) as any[];
  const memory = memoryBrief(workId);
  const startIdx = targets[0].idx;
  const endIdx = targets[targets.length - 1].idx;
  const prompt = `你是长篇小说的分卷拆章师。请为下面这一卷拆出可执行的章节任务卡。
${workBrief(work, config)}

本卷：第 ${volume.idx} 卷《${volume.title}》
起点状态：${volume.start_state || '（未填写）'}
核心冲突：${volume.core_conflict || '（未填写）'}
终点状态：${volume.end_state || '（未填写）'}
本卷章节号：第 ${startIdx}—${endIdx} 章，共 ${targets.length} 章需要拆解。
上一卷末章：${prev.map((p) => `第 ${p.idx} 章《${p.title}》｜${p.task_card}`).join('；') || '（这是第一卷）'}
下一卷起点：${nextVolumes.map((v) => `第 ${v.idx} 卷《${v.title}》：${v.start_state}`).join('；') || '（本卷为末卷）'}
已有角色：${memory.chars}

作者要求：${(requirement || '').trim() || '（无特别要求，按本卷三句话自然展开）'}

请输出严格 JSON 数组（不要解释、不要 markdown），每项：
{"idx":章节全局序号,"title":"第 N 章 · 标题","task_card":"核心事件 + 结束时状态变化","task_type":"推进|揭示|情绪","rhythm":"日常铺垫|推进|小高潮|过渡","hook_type":"悬念|反转|冲突|新信息|两难"}

硬约束：
1. idx 必须覆盖 ${startIdx}—${endIdx}，一项不漏。
2. 每章只承担一个可判断的推进；不得提前完成本卷终点，不得提前回收未到期伏笔。
3. 每 5—6 章安排一次小高潮；卷末必须兑现核心冲突并留下下一卷钩子。
4. 开头前三章承接上一卷结尾，人物状态连续；不得引入与已定死规则冲突的新设定。`;
  const result = await generate({
    taskKey: 'outline.chapters',
    prompt,
    user,
    modelId,
    module: '大纲规划',
    workId,
    expectedOutputTokens: 2400,
    maxTokens: 5000,
    useCache: false,
  });
  const parsed = extractJSON<any>(result.content, []);
  const rows: any[] = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.chapters) ? parsed.chapters : [];
  if (!rows.length) throw new Error('模型返回的章节拆解无法解析，请重试');
  const byIdx = new Map<number, any>();
  for (const row of rows) {
    const idx = Number(row?.idx);
    if (Number.isFinite(idx)) byIdx.set(idx, row);
  }
  let updated = 0;
  targets.forEach((chapter, i) => {
    const row = byIdx.get(chapter.idx) || rows[i];
    if (!row) return;
    const genericTitle = !chapter.title.trim() || /未命名/.test(chapter.title) || new RegExp(`^第\\s*${chapter.idx}\\s*章$`).test(chapter.title.trim());
    const title = genericTitle && row.title ? String(row.title).slice(0, 60) : chapter.title;
    const placeholderTask = /进入本卷新局|推进本卷核心冲突一步|兑现本卷终点/.test(chapter.task_card);
    const task = chapter.task_card.trim() && !placeholderTask ? chapter.task_card : String(row.task_card || '').slice(0, 200);
    const taskType = ['推进', '揭示', '情绪'].includes(row.task_type) ? row.task_type : taskTypeFor(i + 1);
    const rhythm = ['日常铺垫', '推进', '小高潮', '过渡'].includes(row.rhythm) ? row.rhythm : rhythmFor(i + 1, targets.length);
    const hook = (HOOKS as readonly string[]).includes(row.hook_type) ? row.hook_type : hookTypeFor(i + 1, targets.length);
    db.prepare(
      `UPDATE chapters SET title = ?, task_card = ?, task_type = ?, rhythm = ?, hook_type = ?, hook_due_idx = ?, updated_at = datetime('now','localtime') WHERE id = ?`
    ).run(title, task, taskType, rhythm, hook, Math.min(config.totalChapters, chapter.idx + 3), chapter.id);
    updated++;
  });
  db.prepare(`UPDATE works SET updated_at = datetime('now','localtime') WHERE id = ?`).run(workId);
  return {
    updated,
    meta: { cost: result.cost, model: result.modelLabel, via: result.via },
  };
}

export async function mainlineAI(user: User, workId: number, requirement: string, modelId: number | null = null) {
  assertWorkOwner(workId, user);
  const db = getDb();
  const work = db.prepare(`SELECT * FROM works WHERE id = ?`).get(workId) as Work | undefined;
  if (!work) throw new Error('作品不存在');
  const volumes = db.prepare(`SELECT * FROM volumes WHERE work_id = ? ORDER BY idx`).all(workId) as Volume[];
  const memory = memoryBrief(workId);
  const prompt = `你是长篇小说结构顾问。请为下面这部作品写一条可执行的三幕主线。
作品：《${work.title}》｜题材：${work.genre}｜文风：${work.tone}｜视角：${work.pov}
梗概：${work.synopsis || '（空）'}
已有卷：${memory.volumes}
作者要求：${requirement || '（无特别要求）'}
输出严格 JSON：{"motivation":"","obstacle":"","goal":"","cost":"","growth":"","act1":"","act2":"","act3":""}
硬约束：动机、阻力、目标、代价、成长必须互相咬合；三幕各一句核心事件，且事件之间必须有不可逆的升级。`;
  const result = await generate({
    taskKey: 'outline_mainline',
    prompt,
    user,
    modelId,
    module: '大纲规划',
    workId,
    expectedOutputTokens: 500,
    maxTokens: 1200,
    useCache: false,
  });
  const raw = extractJSON<any>(result.content, {});
  const keys = ['motivation', 'obstacle', 'goal', 'cost', 'growth', 'act1', 'act2', 'act3'];
  if (!keys.some((k) => String(raw?.[k] || '').trim())) throw new Error('模型返回的主线格式无法解析，请重试');
  return {
    mainline: Object.fromEntries(keys.map((k) => [k, String(raw?.[k] || '').trim()])),
    meta: { cost: result.cost, model: result.modelLabel, via: result.via },
  };
}

export async function powerAI(user: User, workId: number, requirement: string, modelId: number | null = null) {
  assertWorkOwner(workId, user);
  const db = getDb();
  const work = db.prepare(`SELECT * FROM works WHERE id = ?`).get(workId) as Work | undefined;
  if (!work) throw new Error('作品不存在');
  const prompt = `你是世界观架构师。请为下面这部作品设计一套可用于长篇连载的力量体系。
作品：《${work.title}》｜题材：${work.genre}｜文风：${work.tone}
梗概：${work.synopsis || '（空）'}
作者要求：${requirement || '（无特别要求）'}
输出严格 JSON：{"name":"体系名","tiers":[{"name":"阶名","condition":"升级条件","abilities":"能力边界","cost":"不可逆代价"}],"note":"一句设计说明"}
硬约束：4—6 阶；每阶必须有可验证的升级条件与不可逆代价；不得出现无成本开挂；能力边界要具体。`;
  const result = await generate({
    taskKey: 'setup.power',
    prompt,
    user,
    modelId,
    module: '前期准备',
    workId,
    expectedOutputTokens: 700,
    maxTokens: 1600,
    useCache: false,
  });
  const raw = extractJSON<any>(result.content, {});
  const tiers = Array.isArray(raw?.tiers) ? raw.tiers : [];
  if (!tiers.length) throw new Error('模型返回的力量体系无法解析，请重试');
  return {
    name: String(raw?.name || '力量体系').slice(0, 40),
    tiers: tiers.slice(0, 8).map((t: any) => ({
      name: String(t?.name || ''),
      condition: String(t?.condition || ''),
      abilities: String(t?.abilities || ''),
      cost: String(t?.cost || ''),
    })),
    note: String(raw?.note || '').trim(),
    meta: { cost: result.cost, model: result.modelLabel, via: result.via },
  };
}

export async function styleAI(user: User, workId: number, requirement: string) {
  assertWorkOwner(workId, user);
  const db = getDb();
  const work = db.prepare(`SELECT * FROM works WHERE id = ?`).get(workId) as Work | undefined;
  if (!work) throw new Error('作品不存在');
  const prompt = `你是小说文风编辑。请为下面这部作品写一段 300—500 字的文风样本，作为后续生成与润色的基准。
作品：《${work.title}》｜题材：${work.genre}｜基调：${work.tone}｜视角：${work.pov}
梗概：${work.synopsis || '（空）'}
作者要求：${requirement || '（无特别要求）'}
硬约束：只写一个具体场景；短句与动作细节为主；不写设定说明；不出现真实人名；情绪不直写；结尾留一个具体物件或未回答的问题。只输出正文，不要标题或解释。`;
  const result = await generate({
    taskKey: 'generate_style',
    prompt,
    user,
    module: '前期准备',
    workId,
    expectedOutputTokens: 600,
    maxTokens: 1200,
    useCache: false,
  });
  const content = result.content.trim();
  if (!content) throw new Error('模型返回为空，请重试');
  return { content, meta: { cost: result.cost, model: result.modelLabel, via: result.via } };
}

/** 前期准备一次性生成：补全缺失的人物、规则、力量体系与风格样本 */
export async function prepBundleAI(user: User, workId: number, requirement: string) {
  assertWorkOwner(workId, user);
  const db = getDb();
  const work = db.prepare(`SELECT * FROM works WHERE id = ?`).get(workId) as Work | undefined;
  if (!work) throw new Error('作品不存在');
  const charCount = (db.prepare(`SELECT COUNT(1) AS n FROM characters WHERE work_id = ?`).get(workId) as { n: number }).n;
  const ruleCount = (
    db.prepare(`SELECT COUNT(1) AS n FROM world_rules WHERE work_id = ? AND rule_type = 'fixed'`).get(workId) as { n: number }
  ).n;
  const hasPower = !!db.prepare(`SELECT id FROM power_system WHERE work_id = ?`).get(workId);
  const styleCount = (db.prepare(`SELECT COUNT(1) AS n FROM style_samples WHERE work_id = ?`).get(workId) as { n: number }).n;
  const need = {
    characters: charCount < 2,
    rules: ruleCount < 3,
    power: !hasPower,
    style: styleCount === 0,
  };
  if (!need.characters && !need.rules && !need.power && !need.style) {
    return { skipped: true, counts: { characters: 0, rules: 0, power: 0, style: 0 }, note: '前期准备已经齐全，无需再生成。' };
  }
  const config = resolveBookPlan(work.total_words || 300000, work.chapter_words || 3000);
  const memory = memoryBrief(workId);
  const missingText = [
    need.characters ? '4 个角色（至少 1 主角、1 重要反派）' : '',
    need.rules ? '6 条可判断对错的固定规则' : '',
    need.power ? '1 套力量体系（4—6 阶）' : '',
    need.style ? '1 段 300—500 字文风样本' : '',
  ]
    .filter(Boolean)
    .join('、');
  const prompt = `你是长篇小说的开书总监。请一次性补齐这部作品缺失的前期准备材料。
${workBrief(work, config)}
已有角色：${memory.chars}
已有规则：${memory.rules}
作者要求：${requirement || '（无特别要求，按题材与篇幅做出合理判断）'}
需要生成：${missingText}

输出严格 JSON（只输出需要的字段，不要解释）：
{"characters":[{"name":"","tier":"lead|support|extra","archetype":"","profile":{"basic":"","outer":"","inner":"","situation":"","motive":"","fear":"","abilities":"","voice":"","relations":"","arc":"","rules":"","appearances":""},"locked_fields":["outer","inner","motive","fear","rules"],"current_state":""}],
"rules":[{"category":"时代背景|地理格局|社会结构|力量体系|经济与日常|核心矛盾|留白","content":"","rule_type":"fixed|blank"}],
"power":{"name":"","tiers":[{"name":"","condition":"","abilities":"","cost":""}]},"style":"文风样本文本"}

硬约束：人物四项骨架（外在、内在、动机、恐惧、准则）必须锁死且不模板化；规则每条一句话、可被程序校验；力量体系每阶都有升级条件与不可逆代价；文风样本只写具体场景，不写设定说明。`;
  const result = await generate({
    taskKey: 'prep_bundle',
    prompt,
    user,
    module: '前期准备',
    workId,
    expectedOutputTokens: 3000,
    maxTokens: 6000,
    useCache: false,
  });
  const raw = extractJSON<any>(result.content, {});
  const counts = { characters: 0, rules: 0, power: 0, style: 0 };
  if (need.characters && Array.isArray(raw?.characters)) {
    for (const c of raw.characters.slice(0, 6)) {
      if (!c?.name) continue;
      db.prepare(
        `INSERT INTO characters (work_id, name, tier, archetype, profile, locked_fields, current_state, first_chapter)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        workId,
        String(c.name).slice(0, 30),
        ['lead', 'support', 'extra'].includes(c.tier) ? c.tier : 'support',
        String(c.archetype || ''),
        JSON.stringify(c.profile || {}),
        JSON.stringify(Array.isArray(c.locked_fields) ? c.locked_fields : ['outer', 'inner', 'motive', 'fear', 'rules']),
        String(c.current_state || ''),
        Number(c.first_chapter) || 1
      );
      counts.characters++;
    }
  }
  if (need.rules && Array.isArray(raw?.rules)) {
    for (const r of raw.rules.slice(0, 10)) {
      const content = String(r?.content || '').trim();
      if (!content) continue;
      db.prepare(
        `INSERT INTO world_rules (work_id, category, content, rule_type, referenced) VALUES (?, ?, ?, ?, 0)`
      ).run(workId, String(r?.category || '其他').slice(0, 20), content, r?.rule_type === 'blank' ? 'blank' : 'fixed');
      counts.rules++;
    }
  }
  if (need.power && raw?.power && Array.isArray(raw.power.tiers) && raw.power.tiers.length) {
    db.prepare(`INSERT INTO power_system (work_id, name, tiers) VALUES (?, ?, ?)`).run(
      workId,
      String(raw.power.name || '力量体系').slice(0, 40),
      JSON.stringify(raw.power.tiers.slice(0, 8))
    );
    counts.power = 1;
  }
  if (need.style && typeof raw?.style === 'string' && raw.style.trim()) {
    db.prepare(`INSERT INTO style_samples (work_id, title, source, content) VALUES (?, ?, ?, ?)`).run(
      workId,
      'AI 开书风格样本',
      'AI 生成',
      raw.style.trim().slice(0, 1200)
    );
    counts.style = 1;
  }
  db.prepare(`UPDATE works SET updated_at = datetime('now','localtime') WHERE id = ?`).run(workId);
  return {
    skipped: false,
    counts,
    note: `已补齐 ${counts.characters} 个人物、${counts.rules} 条规则、${counts.power} 套力量体系、${counts.style} 份风格样本。`,
    meta: { cost: result.cost, model: result.modelLabel, via: result.via },
  };
}

/** AI 为单章生成标题与任务卡，结果先返回给作者确认 */
export async function chapterTaskAI(
  user: User,
  chapterId: number,
  requirement: string,
  modelId: number | null = null
) {
  const db = getDb();
  const chapter = db.prepare(`SELECT * FROM chapters WHERE id = ?`).get(chapterId) as Chapter | undefined;
  if (!chapter) throw new Error('章节不存在');
  assertWorkOwner(chapter.work_id, user);
  const work = db.prepare(`SELECT * FROM works WHERE id = ?`).get(chapter.work_id) as Work | undefined;
  if (!work) throw new Error('作品不存在');
  const volume = db.prepare(`SELECT * FROM volumes WHERE id = ?`).get(chapter.volume_id) as Volume | undefined;
  const config = resolveBookPlan(work.total_words || 300000, work.chapter_words || 3000);
  const stage = stageFor(chapter.idx, config.totalChapters);
  const prev = db
    .prepare(`SELECT idx, title, task_card FROM chapters WHERE work_id = ? AND idx < ? ORDER BY idx DESC LIMIT 2`)
    .all(chapter.work_id, chapter.idx) as { idx: number; title: string; task_card: string }[];
  const next = db
    .prepare(`SELECT idx, title, task_card FROM chapters WHERE work_id = ? AND idx > ? ORDER BY idx ASC LIMIT 2`)
    .all(chapter.work_id, chapter.idx) as { idx: number; title: string; task_card: string }[];
  const prompt = `你是长篇小说的大纲编辑。请为指定章节写标题与任务卡。
${workBrief(work, config)}
本卷：${volume ? `${volume.title}｜起点：${volume.start_state || '—'}｜冲突：${volume.core_conflict || '—'}｜终点：${volume.end_state || '—'}` : '（未设置卷）'}
当前章节：第 ${chapter.idx} 章，处于全书 ${Math.min(100, Math.round((chapter.idx / config.totalChapters) * 100))}% 位置｜阶段：${stage.label}｜${stage.guidance}
上一章任务：${prev.map((p) => `第 ${p.idx} 章《${p.title}》｜${p.task_card}`).join('；') || '（开篇）'}
下一章任务：${next.map((p) => `第 ${p.idx} 章《${p.title}》｜${p.task_card}`).join('；') || '（本卷末）'}
作者要求：${requirement || '（无特别要求）'}
输出严格 JSON：{"title":"第 ${chapter.idx} 章 · 标题","task_card":"核心事件 + 结束时状态变化","task_type":"推进|揭示|情绪","rhythm":"日常铺垫|推进|小高潮|过渡","hook_type":"悬念|反转|冲突|新信息|两难"}
硬约束：只承担本章该推进的一件事，不得提前完成下一章任务；标题不超过 18 字；任务卡一句话，必须可判断是否完成。`;
  const result = await generate({
    taskKey: 'chapter_task',
    prompt,
    user,
    modelId,
    module: '大纲规划',
    workId: chapter.work_id,
    chapterId,
    expectedOutputTokens: 400,
    maxTokens: 900,
    useCache: false,
  });
  const raw = extractJSON<any>(result.content, {});
  const rawTitle = String(raw?.title || '').trim();
  const task = String(raw?.task_card || '').trim();
  if (!rawTitle || !task) throw new Error('模型返回的任务卡格式无法解析，请重试');
  const title = /^第\s*\d+\s*章/.test(rawTitle) ? rawTitle : `第 ${chapter.idx} 章 · ${rawTitle}`;
  return {
    title: title.slice(0, 60),
    task_card: task.slice(0, 200),
    task_type: ['推进', '揭示', '情绪'].includes(raw?.task_type) ? raw.task_type : '推进',
    rhythm: ['日常铺垫', '推进', '小高潮', '过渡'].includes(raw?.rhythm) ? raw.rhythm : '推进',
    hook_type: ['悬念', '反转', '冲突', '新信息', '两难'].includes(raw?.hook_type) ? raw.hook_type : '悬念',
    meta: { cost: result.cost, model: result.modelLabel, via: result.via },
  };
}

/** AI 建议下一卷的卷纲与章节数 */
export async function nextVolumeAI(user: User, workId: number, requirement: string, modelId: number | null = null) {
  assertWorkOwner(workId, user);
  const db = getDb();
  const work = db.prepare(`SELECT * FROM works WHERE id = ?`).get(workId) as Work | undefined;
  if (!work) throw new Error('作品不存在');
  const config = resolveBookPlan(work.total_words || 300000, work.chapter_words || 3000);
  const volumes = db.prepare(`SELECT * FROM volumes WHERE work_id = ? ORDER BY idx`).all(workId) as Volume[];
  const totalChapters = (db.prepare(`SELECT COUNT(1) AS n FROM chapters WHERE work_id = ?`).get(workId) as { n: number }).n;
  const nextIdx = (volumes[volumes.length - 1]?.idx ?? 0) + 1;
  const remaining = Math.max(1, config.totalChapters - totalChapters);
  const chapterCount = Math.min(config.chapterPerVolume, remaining);
  const memory = memoryBrief(workId);
  const prompt = `你是长篇小说的大纲规划师。请为作品《${work.title}》规划下一卷（第 ${nextIdx} 卷）。
${workBrief(work, config)}
已有卷：
${memory.volumes || '（暂无）'}
已有角色：${memory.chars}
作者要求：${requirement || '（无特别要求）'}
建议本卷章数：${chapterCount}（剩余 ${remaining} 章额度，可按需调整但不要超过 30 章）
输出严格 JSON：{"title":"第 ${nextIdx} 卷 · 卷名","start_state":"","core_conflict":"","end_state":"","chapter_count":数字,"reason":"一句规划说明"}
硬约束：起点必须承接上一卷终点；核心冲突必须升级而不是重复；终点必须留下下一卷钩子；章节数不超过剩余额度。`;
  const result = await generate({
    taskKey: 'outline.volume',
    prompt,
    user,
    modelId,
    module: '大纲规划',
    workId,
    expectedOutputTokens: 500,
    maxTokens: 1200,
    useCache: false,
  });
  const raw = extractJSON<any>(result.content, {});
  const title = String(raw?.title || '').trim();
  if (!title) throw new Error('模型返回的卷纲格式无法解析，请重试');
  return {
    title: title.slice(0, 60),
    start_state: String(raw?.start_state || '').trim(),
    core_conflict: String(raw?.core_conflict || '').trim(),
    end_state: String(raw?.end_state || '').trim(),
    chapter_count: clampInt(raw?.chapter_count, 1, Math.min(30, remaining), chapterCount),
    reason: String(raw?.reason || '').trim(),
    meta: { cost: result.cost, model: result.modelLabel, via: result.via },
  };
}
