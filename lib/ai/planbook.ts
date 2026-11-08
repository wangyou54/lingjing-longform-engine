/**
 * 全书规划的分阶段生成内核。
 *
 * 为什么拆阶段：
 * - 旧实现一次请求要让模型同时输出「三幕主线 + 全部卷的起点/冲突/终点 + 首卷 20 张章节卡」，
 *   输出体量大、首字节要等到全部生成完（非流式），百万字作品常在 100 秒以上，且有 150 秒超时风险。
 * - 新实现按「骨架 → 卷细节（并行分块） → 分卷拆章（并行批次）」三段推进：
 *   每段输出更短，可流式回传进度，后段可并行；卷与卷之间的起点由上一卷终点直接承接，不额外生成。
 *
 * 计费：每次上游调用都走 lib/ai/gateway 的预扣 → 实际用量结算 → 失败/中断全额退款；
 * 这里只负责汇总各段的实际消耗，不改变计费口径。
 */
import { getDb } from '../db';
import { generateStream, type GenerateResult } from './gateway';
import {
  normalizeBookPlan,
  planSummaryText,
  resolveBookPlan,
  type BookPlanConfig,
  type BookPlanDraft,
} from '../plan';
import { extractJSON } from '../utils';
import type { User, Work } from '../types';

export type PlanStage = 'skeleton' | 'details' | 'chapters';

export interface PlanDeltaEvent {
  stage: PlanStage;
  /** 章节阶段为卷序号，其余为 null */
  volumeIdx?: number | null;
  /** 章节阶段的章节区间，例如「第 1—10 章」 */
  range?: string;
  delta: string;
}

export interface PlanHooks {
  onStatus?: (text: string) => void;
  onDelta?: (ev: PlanDeltaEvent) => void;
  /** 每次上游调用结算后回调（后台任务用它逐笔累计成本，中断时也不会漏记已完成的调用） */
  onCall?: (meta: PlanCallMeta) => void;
  signal?: AbortSignal;
}

export interface PlanCallMeta {
  cost: number;
  inputTokens: number;
  outputTokens: number;
  model: string;
  via: string;
}

export interface SkeletonResult {
  plan: BookPlanDraft;
  config: BookPlanConfig;
  meta: PlanCallMeta;
  warnings: string[];
  /** 省钱模式一次调用就带回首卷章节卡，预览阶段无需再拆章 */
  includesChapters: boolean;
}

/** 生成档位：economy=少拆分少并行（默认，便宜）；fast=多段并行（快但输入重复、积分更高） */
export type PlanMode = 'economy' | 'fast';

export function resolvePlanMode(value: unknown): PlanMode {
  return value === 'fast' ? 'fast' : 'economy';
}

export interface VolumeChaptersResult {
  chapters: { idx: number; title: string; task_card: string }[];
  chapterStart: number;
  chapterEnd: number;
  meta: PlanCallMeta;
  warnings: string[];
}

export const EMPTY_META: PlanCallMeta = { cost: 0, inputTokens: 0, outputTokens: 0, model: '', via: 'api' };

export function addMeta(a: PlanCallMeta, b: PlanCallMeta): PlanCallMeta {
  return {
    cost: a.cost + b.cost,
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    model: a.model || b.model,
    via: a.via || b.via,
  };
}

export function metaOf(r: GenerateResult): PlanCallMeta {
  return {
    cost: r.cost,
    inputTokens: r.inputTokens,
    outputTokens: r.outputTokens,
    model: r.modelLabel,
    via: r.via,
  };
}

/** 并行执行，带并发上限；中断信号触发后不再领取新任务 */
async function runPool<T>(items: T[], limit: number, fn: (item: T, i: number) => Promise<void>, signal?: AbortSignal) {
  let next = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (true) {
      if (signal?.aborted) return;
      const i = next++;
      if (i >= items.length) return;
      await fn(items[i], i);
    }
  });
  await Promise.all(workers);
}

export function loadPlanContext(workId: number) {
  const db = getDb();
  const work = db.prepare(`SELECT * FROM works WHERE id = ?`).get(workId) as Work | undefined;
  if (!work) throw new Error('作品不存在');
  const config = resolveBookPlan(work.total_words || 300000, work.chapter_words || 3000);
  return { work, config, brief: workBrief(work, config), memory: memoryBrief(workId) };
}

export function workBrief(work: Work, config: BookPlanConfig) {
  return `作品：《${work.title}》｜题材：${work.genre}｜视角：${work.pov}｜文风：${work.tone}｜平台：${work.platform}
梗概：${work.synopsis || '（空）'}
读者画像：${work.reader_profile || '（空）'}
篇幅基准：${planSummaryText(config)}`;
}

export function memoryBrief(workId: number) {
  const db = getDb();
  const chars = db
    .prepare(`SELECT name, tier FROM characters WHERE work_id = ? ORDER BY CASE tier WHEN 'lead' THEN 0 ELSE 1 END, id LIMIT 12`)
    .all(workId) as { name: string; tier: string }[];
  const rules = db
    .prepare(`SELECT category, content FROM world_rules WHERE work_id = ? AND rule_type = 'fixed' ORDER BY id LIMIT 10`)
    .all(workId) as { category: string; content: string }[];
  const volumes = db.prepare(`SELECT idx, title, end_state FROM volumes WHERE work_id = ? ORDER BY idx`).all(workId) as any[];
  return {
    chars: chars.map((c) => c.name).join('、') || '（暂无）',
    rules: rules.map((r) => `[${r.category}] ${r.content}`).join('\n') || '（暂无）',
    volumes: volumes.map((v) => `第 ${v.idx} 卷《${v.title}》→ ${v.end_state || '（未写终点）'}`).join('\n') || '（暂无）',
  };
}

function clampInt(n: unknown, min: number, max: number, fallback: number) {
  const v = Number(n);
  if (!Number.isFinite(v)) return fallback;
  return Math.min(max, Math.max(min, Math.round(v)));
}

function parseStrict<T>(content: string, check: (v: any) => T | null): T {
  const raw = extractJSON<any>(content, null);
  const out = raw ? check(raw) : null;
  if (!out) throw new Error('模型返回的规划格式无法解析（可能被截断）');
  return out;
}

type IndexVolume = { title: string; focus: string; chapter_count: number };
type DetailVolume = { core_conflict: string; end_state: string };

function shortBrief(work: Work, config: BookPlanConfig) {
  return `《${work.title}》｜${work.genre}｜${work.tone}｜${work.pov}｜${planSummaryText(config)}
梗概：${(work.synopsis || '（空）').slice(0, 90)}`;
}

/** 并行子调用只带与本次范围相关的最小上下文，避免把同一份全书设定重复塞进每次请求 */
function rulesShort(memory: { rules: string }) {
  return memory.rules
    .split('\n')
    .filter(Boolean)
    .slice(0, 5)
    .join('\n');
}

function mainlineCore(mainline: any) {
  const fields: [string, string][] = [
    ['goal', '最终目标'],
    ['cost', '不可逆代价'],
    ['growth', '人物弧线'],
    ['act1', '第一幕'],
    ['act2', '第二幕'],
    ['act3', '第三幕'],
  ];
  return fields.map(([k, label]) => `${label}：${String(mainline?.[k] || '').slice(0, 50) || '（未写）'}`).join('\n');
}

/**
 * 阶段一 + 阶段二：三幕主线 + 分卷索引（1 次调用），再并行细化每卷核心冲突/终点（≤3 路并发）。
 */
export async function generateBookSkeleton(
  user: User,
  workId: number,
  requirement: string,
  modelId: number | null,
  mode: PlanMode = 'economy',
  hooks: PlanHooks = {}
): Promise<SkeletonResult> {
  const ctx = loadPlanContext(workId);
  const { work, config, brief, memory } = ctx;
  const warnings: string[] = [];
  const reqText = (requirement || '').trim() || '（无特别要求，请按题材与篇幅做出合理判断）';

  if (mode === 'economy') return generateEconomyPlan(user, workId, ctx, modelId, reqText, hooks);

  hooks.onStatus?.(`正在规划全书骨架：${config.volumes} 卷 / ${config.totalChapters} 章`);
  const indexPrompt = `你是百万字长篇小说的总规划师。请先给出三幕主线与分卷索引，只出骨架，不展开每卷细节与章节。
${brief}

已有角色：${memory.chars}
已定死规则：
${memory.rules}
已有卷（若有，请在此基础上延续，不要重复）：
${memory.volumes}

作者要求：${reqText}

系统推算（必须遵守）：共 ${config.totalChapters} 章，分 ${config.volumes} 卷，每卷约 ${config.chapterPerVolume} 章。

【阶段一·卷骨架】
输出严格 JSON（不要解释、不要 markdown）：
{"mainline":{"motivation":"","obstacle":"","goal":"","cost":"","growth":"","act1":"","act2":"","act3":""},
"volumes":[{"title":"第一卷 · 卷名","focus":"本卷在全书中的功能，一句话","chapter_count":${config.chapterPerVolume}}],
"notes":"长线节奏、伏笔与人物弧线安排"}

硬约束：
1. volumes 数组数量必须是 ${config.volumes}；各卷 chapter_count 之和必须是 ${config.totalChapters}（最后一卷可少）。
2. 百万字长篇必须安排：开篇立局、阶段升级、不可逆代价、长线伏笔、关系变化；首卷不得揭底，卷末必须留下可回收的钩子。
3. 每卷 focus 必须说明本卷在全书推进中的不可替代作用，不得写成空话。
4. 人物与已定死规则不得违背；不新增与已有主线冲突的设定。`;

  const indexRes = await generateStream(
    {
      taskKey: 'book_plan',
      prompt: indexPrompt,
      user,
      modelId,
      module: '大纲规划',
      workId,
      expectedOutputTokens: 320 + config.volumes * 55,
      maxTokens: Math.min(4096, Math.max(2048, 400 + config.volumes * 90)),
      useCache: false,
      signal: hooks.signal,
      validate: (content) =>
        parseStrict(content, (v) => {
          if (!v || typeof v !== 'object') return null;
          const vols = Array.isArray(v.volumes) ? v.volumes : null;
          if (!vols || !vols.length) return null;
          const mainline = v.mainline && typeof v.mainline === 'object' ? v.mainline : null;
          if (!mainline) return null;
          return v;
        }),
    },
    (delta) => hooks.onDelta?.({ stage: 'skeleton', delta })
  );

  const raw = indexRes.parsed as any;
  hooks.onCall?.(metaOf(indexRes));
  const mainline = {
    motivation: String(raw.mainline?.motivation || ''),
    obstacle: String(raw.mainline?.obstacle || ''),
    goal: String(raw.mainline?.goal || ''),
    cost: String(raw.mainline?.cost || ''),
    growth: String(raw.mainline?.growth || ''),
    act1: String(raw.mainline?.act1 || ''),
    act2: String(raw.mainline?.act2 || ''),
    act3: String(raw.mainline?.act3 || ''),
  };
  const indexVolumes: IndexVolume[] = (raw.volumes as any[]).slice(0, 36).map((v, i) => ({
    title: String(v?.title || `第 ${i + 1} 卷`).slice(0, 80),
    focus: String(v?.focus || '').slice(0, 120),
    chapter_count: clampInt(v?.chapter_count, 1, 60, config.chapterPerVolume),
  }));

  // 阶段二：按卷分块并行细化「核心冲突 / 本卷终点」。块内按序、块与块之间有骨架约束。
  const chunkSize = indexVolumes.length <= 4 ? indexVolumes.length : Math.ceil(indexVolumes.length / 3);
  const chunks: { start: number; end: number }[] = [];
  for (let i = 0; i < indexVolumes.length; i += chunkSize) {
    chunks.push({ start: i + 1, end: Math.min(indexVolumes.length, i + chunkSize) });
  }
  const short = shortBrief(work, config);
  const rules = rulesShort(memory);

  hooks.onStatus?.(`骨架已出（${indexVolumes.length} 卷），正在并行细化各卷冲突与终点`);
  const details = new Map<number, DetailVolume>();
  let cost = metaOf(indexRes);

  await runPool(
    chunks,
    3,
    async (chunk) => {
      // 只带本块 + 相邻一卷的索引，避免把全书设定重复注入每次并行请求
      const from = Math.max(1, chunk.start - 1);
      const to = Math.min(indexVolumes.length, chunk.end + 1);
      const neighborList = indexVolumes
        .slice(from - 1, to)
        .map((v, i) => `第 ${from + i} 卷《${v.title}》｜定位：${v.focus || '（未写）'}`)
        .join('\n');
      const prompt = `你是长篇小说的卷纲细化师。请只细化指定范围内的卷，不要重复写三幕主线，也不要展开章节。
${short}

全书三幕主线（节选）：
${mainlineCore(mainline)}

分卷索引（仅列出本块与相邻卷，供你判断前后衔接；不要越界写作）：
${neighborList}

已有角色：${memory.chars}
关键规则：
${rules}

作者要求：${reqText}

你只负责第 ${chunk.start}—${chunk.end} 卷：
${indexVolumes
  .slice(chunk.start - 1, chunk.end)
  .map((v, i) => `第 ${chunk.start + i} 卷《${v.title}》｜定位：${v.focus || '（未写）'}`)
  .join('\n')}

【阶段二·卷细节】
输出严格 JSON 数组（不要解释、不要 markdown）：
[{"idx":${chunk.start},"core_conflict":"本卷核心冲突，一句话","end_state":"本卷终点状态，必须真的发生变化"}]

硬约束：
1. idx 必须覆盖 ${chunk.start}—${chunk.end}，一项不漏。
2. start_state 不需要写：第 1 卷起点由第一幕承接，后续卷起点直接承接上一卷终点。
3. 不得提前完成后续卷的核心冲突；本卷终点必须给出可判断的新局面，并给下一卷留钩子。
4. 人物与已定死规则不得违背。`;

      const res = await generateStream(
        {
          taskKey: 'book_plan',
          prompt,
          user,
          modelId,
          module: '大纲规划',
          workId,
          expectedOutputTokens: 60 + (chunk.end - chunk.start + 1) * 70,
          maxTokens: 3000,
          useCache: false,
          signal: hooks.signal,
          validate: (content) =>
            parseStrict(content, (v) => {
              const rows = Array.isArray(v) ? v : Array.isArray(v?.volumes) ? v.volumes : null;
              return rows && rows.length ? rows : null;
            }),
        },
        (delta) => hooks.onDelta?.({ stage: 'details', delta })
      );
      const rows = res.parsed as any[];
      for (const row of rows) {
        const idx = Number(row?.idx);
        if (!Number.isFinite(idx) || idx < chunk.start || idx > chunk.end) continue;
        details.set(idx, {
          core_conflict: String(row?.core_conflict || '').slice(0, 160),
          end_state: String(row?.end_state || '').slice(0, 160),
        });
      }
      cost = addMeta(cost, metaOf(res));
      hooks.onCall?.(metaOf(res));
    },
    hooks.signal
  );

  if (hooks.signal?.aborted) throw new Error('已停止生成');

  // 逐卷组装：起点严格承接上一卷终点，避免再让模型重复生成 start_state
  const volumes: any[] = [];
  indexVolumes.forEach((v, i) => {
    const idx = i + 1;
    const detail = details.get(idx);
    if (!detail) warnings.push(`第 ${idx} 卷未拿到细节，已用本卷定位兜底`);
    const core_conflict = detail?.core_conflict || v.focus || '推进本卷核心矛盾';
    const end_state = detail?.end_state || v.focus || '本卷结束时局面发生不可逆变化';
    const start_state =
      i === 0
        ? mainline.act1
          ? `开篇：${mainline.act1}`
          : '开篇立局'
        : String(volumes[i - 1]?.end_state || volumes[i - 1]?.focus || '承接上一卷结果');
    volumes.push({ idx, title: v.title, focus: v.focus, start_state, core_conflict, end_state, chapter_count: v.chapter_count });
  });

  const plan = normalizeBookPlan({ mainline, volumes, notes: String(raw.notes || '') }, config);
  if (!plan) throw new Error('模型返回的规划无法解析，请重试');

  return { plan, config, meta: cost, warnings, includesChapters: false };
}

/**
 * 省钱模式：1 次调用直接产出「三幕主线 + 全部分卷（起点/冲突/终点/章数）+ 首卷章节卡」。
 * 输出更长、首字节等待更久，但只有 1 份输入与 1 次计费，积分更低（是默认档）。
 */
async function generateEconomyPlan(
  user: User,
  workId: number,
  ctx: { work: Work; config: BookPlanConfig; brief: string; memory: ReturnType<typeof memoryBrief> },
  modelId: number | null,
  reqText: string,
  hooks: PlanHooks
): Promise<SkeletonResult> {
  const { config, brief, memory } = ctx;
  const firstVolumeCount = Math.min(config.chapterPerVolume, config.totalChapters);
  hooks.onStatus?.(`正在一次性生成全书规划（省钱模式）：${config.volumes} 卷 / ${config.totalChapters} 章`);
  const prompt = `你是百万字长篇小说的总规划师。请按下面的篇幅与作者要求，给出可直接拆章的全书卷级规划。
${brief}

已有角色：${memory.chars}
已定死规则：
${memory.rules}
已有卷（若有，请在此基础上延续，不要重复）：
${memory.volumes}

作者要求：${reqText}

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

  const res = await generateStream(
    {
      taskKey: 'book_plan',
      prompt,
      user,
      modelId,
      module: '大纲规划',
      workId,
      expectedOutputTokens: 3200,
      maxTokens: 8192,
      useCache: false,
      signal: hooks.signal,
      validate: (content) =>
        parseStrict(content, (v) => {
          if (!v || typeof v !== 'object') return null;
          if (!Array.isArray(v.volumes) || !v.volumes.length) return null;
          if (!v.mainline || typeof v.mainline !== 'object') return null;
          return v;
        }),
    },
    (delta) => hooks.onDelta?.({ stage: 'skeleton', delta })
  );

  hooks.onStatus?.('正在整理卷章结构');
  hooks.onCall?.(metaOf(res));
  const plan = normalizeBookPlan(res.parsed, config);
  if (!plan) throw new Error('模型返回的规划无法解析，请重试');
  return { plan, config, meta: metaOf(res), warnings: [], includesChapters: true };
}

/** 章节任务卡的分批并发上限（单卷内） */
const CHAPTER_BATCH = 10;
const CHAPTER_BATCH_CONCURRENCY = 2;

/**
 * 阶段三：为指定卷生成章节任务卡。按 10 章一批、最多 2 批并发；
 * 某批失败只影响该批，返回 warnings，已成功批次照常返回（对应章节后续可用占位卡补齐）。
 */
export async function generateVolumeChapters(
  user: User,
  workId: number,
  volume: {
    idx: number;
    title: string;
    start_state?: string;
    core_conflict?: string;
    end_state?: string;
    chapter_count: number;
    chapter_start: number;
  },
  requirement: string,
  modelId: number | null,
  hooks: PlanHooks = {}
): Promise<VolumeChaptersResult> {
  const { work, config, memory } = loadPlanContext(workId);
  const short = shortBrief(work, config);
  const rules = rulesShort(memory);
  const count = Math.min(60, Math.max(1, volume.chapter_count));
  const start = volume.chapter_start;
  const end = start + count - 1;
  const warnings: string[] = [];
  let cost = EMPTY_META;

  const batches: { from: number; to: number }[] = [];
  for (let i = 0; i < count; i += CHAPTER_BATCH) {
    batches.push({ from: start + i, to: Math.min(end, start + i + CHAPTER_BATCH - 1) });
  }

  hooks.onStatus?.(`正在拆解第 ${volume.idx} 卷章节（共 ${count} 章，${batches.length} 批并行）`);
  const found = new Map<number, { idx: number; title: string; task_card: string }>();

  await runPool(
    batches,
    CHAPTER_BATCH_CONCURRENCY,
    async (batch, bi) => {
      const batchCount = batch.to - batch.from + 1;
      const position = bi === 0 ? '本批为卷首' : bi === batches.length - 1 ? '本批为卷末' : '本批位于卷中段';
      const prompt = `你是长篇小说的分卷拆章师。请为指定卷、指定区间拆出可执行的章节任务卡，不写正文。
${short}

本卷：第 ${volume.idx} 卷《${volume.title}》
起点状态：${volume.start_state || '（未填写）'}
核心冲突：${volume.core_conflict || '（未填写）'}
终点状态：${volume.end_state || '（未填写）'}
本卷章节号：第 ${start}—${end} 章，共 ${count} 章。
本批范围：第 ${batch.from}—${batch.to} 章，共 ${batchCount} 章（${position}，${Math.round(((bi * CHAPTER_BATCH) / count) * 100)}% 位置）
已有角色：${memory.chars}
关键规则：
${rules}

作者要求：${(requirement || '').trim() || '（无特别要求，按本卷三句话自然展开）'}

【阶段三·分卷拆章】
输出严格 JSON 数组（不要解释、不要 markdown），每项：
{"idx":章节全局序号,"title":"第 N 章 · 标题","task_card":"核心事件 + 结束时状态变化"}

硬约束：
1. idx 必须覆盖 ${batch.from}—${batch.to}，一项不漏，且必须落在本卷 ${start}—${end} 的范围内。
2. 每章只承担一个可判断的推进；不得提前完成本卷终点，不得提前回收未到期伏笔。
3. 每 5—6 章安排一次小高潮；卷末必须兑现核心冲突并留下下一卷钩子。
4. 人物与已定死规则不得违背；不引入新的冲突设定。`;

      try {
        const res = await generateStream(
          {
            taskKey: 'outline.chapters',
            prompt,
            user,
            modelId,
            module: '大纲规划',
            workId,
            expectedOutputTokens: 200 + batchCount * 55,
            maxTokens: 4096,
            useCache: false,
            signal: hooks.signal,
            validate: (content) =>
              parseStrict(content, (v) => {
                const rows = Array.isArray(v) ? v : Array.isArray(v?.chapters) ? v.chapters : null;
                return rows && rows.length ? rows : null;
              }),
          },
          (delta) =>
            hooks.onDelta?.({ stage: 'chapters', volumeIdx: volume.idx, range: `第 ${batch.from}—${batch.to} 章`, delta })
        );
        const rows = res.parsed as any[];
        for (const row of rows) {
          const idx = Number(row?.idx);
          if (!Number.isFinite(idx) || idx < batch.from || idx > batch.to) continue;
          if (found.has(idx)) continue;
          found.set(idx, {
            idx,
            title: String(row?.title || `第 ${idx} 章 · 未命名`).slice(0, 80),
            task_card: String(row?.task_card || '').slice(0, 200),
          });
        }
        cost = addMeta(cost, metaOf(res));
        hooks.onCall?.(metaOf(res));
      } catch (e) {
        if (hooks.signal?.aborted) throw e;
        warnings.push(`第 ${batch.from}—${batch.to} 章拆解失败：${e instanceof Error ? e.message : '未知错误'}`);
      }
    },
    hooks.signal
  );

  if (hooks.signal?.aborted) throw new Error('已停止生成');

  const chapters = Array.from(found.values()).sort((a, b) => a.idx - b.idx);
  const missing = count - chapters.length;
  if (missing > 0) warnings.push(`${missing} 章未拿到任务卡，采纳时会用占位卡补齐并可单卷重试`);
  // 整卷所有批次都失败：明确抛错，让后台任务把它标成「失败」，可单卷重试，而不是当成已完成
  if (!chapters.length && warnings.length) {
    throw new Error(`本卷章节生成全部失败：${warnings[0]}`);
  }

  return {
    chapters,
    chapterStart: start,
    chapterEnd: end,
    meta: cost,
    warnings,
  };
}

/** 首卷拆章（大纲页预览只需要首卷） */
export async function generateFirstVolumeChapters(
  user: User,
  workId: number,
  plan: BookPlanDraft,
  config: BookPlanConfig,
  requirement: string,
  modelId: number | null,
  hooks: PlanHooks = {}
): Promise<VolumeChaptersResult> {
  const first = plan.volumes[0];
  if (!first) return { chapters: [], chapterStart: 1, chapterEnd: 0, meta: EMPTY_META, warnings: ['没有可拆解的首卷'] };
  return generateVolumeChapters(
    user,
    workId,
    {
      idx: 1,
      title: first.title,
      start_state: first.start_state,
      core_conflict: first.core_conflict,
      end_state: first.end_state,
      chapter_count: Math.min(first.chapter_count, config.chapterPerVolume),
      chapter_start: 1,
    },
    requirement,
    modelId,
    hooks
  );
}
