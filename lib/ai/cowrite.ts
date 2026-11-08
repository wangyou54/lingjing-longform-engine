import { getDb } from '../db';
import { buildMemoryBundle, assembleChapterBlocks } from '../memory';
import { fiveStandardCheck } from '../checks';
import { generate, generateStream } from './gateway';
import { continueDirectionRules, polishDirectionRules } from './writing-directions';
import type { Chapter, User, Work } from '../types';

export type AssistMode =
  | 'continue'
  | 'polish'
  | 'options'
  | 'check'
  | 'proofread'
  | 'deslop'
  | 'screenplay'
  | 'expand'
  | 'condense'
  | 'rewrite'
  | 'from';

export interface AssistResult {
  content?: string;
  items?: ReturnType<typeof fiveStandardCheck>;
  meta?: { cost: number; model: string; via: string; cacheHit: boolean };
}

function contextBlock(work: Work, chapter: Chapter, blocks: Record<string, string>): string {
  return [
    `【作品】${work.title}｜${work.genre}｜${work.pov}｜${work.tone}`,
    `【本章】${blocks.chapter}｜任务类型：${blocks.task_type}｜节奏：${blocks.rhythm}｜钩子：${blocks.hook}`,
    `【本章任务】${blocks.task}`,
    `【记忆约束·人物】\n${blocks.characters}`,
    `【记忆约束·规则】\n${blocks.rules}`,
    `【前情提要】\n${blocks.recap}`,
    `【文风样本】\n${blocks.style}`,
  ].join('\n\n');
}

/** 用户主导的辅助写作：一次只处理一段，结果由用户决定是否插入 */
export async function runAssist(
  user: User,
  workId: number,
  chapterId: number,
  mode: AssistMode,
  content: string,
  selection?: { start: number; end: number } | null,
  instruction?: string,
  skillKeys?: string[],
  opts?: {
    stream?: boolean;
    signal?: AbortSignal;
    onDelta?: (text: string) => void;
    modelId?: number | null;
    /** 方向 key，见 lib/ai/writing-directions.ts */
    directions?: string[];
    /** 续写目标字数；不传按各模式默认值 */
    targetWords?: number;
    /** 从光标处续写：只读取光标前的正文作为上下文 */
    cursor?: number | null;
  }
): Promise<AssistResult> {
  const db = getDb();
  /** 同一个辅助任务，流式与否只在这里分岔，其余分支共享同一份参数 */
  const run = (taskKey: string, prompt: string, expected: number, max: number) => {
    const base = {
      taskKey,
      prompt,
      user,
      module: '辅助写作' as const,
      workId,
      chapterId,
      expectedOutputTokens: expected,
      maxTokens: max,
      useCache: false,
      modelId: opts?.modelId ?? null,
    };
    if (opts?.stream && opts.onDelta) {
      const { signal } = opts;
      return generateStream({ ...base, signal }, opts.onDelta);
    }
    return generate(base);
  };
  const work = db.prepare(`SELECT * FROM works WHERE id = ?`).get(workId) as Work | undefined;
  if (!work) throw new Error('作品不存在');
  const chapter = db.prepare(`SELECT * FROM chapters WHERE id = ? AND work_id = ?`).get(chapterId, workId) as Chapter | undefined;
  if (!chapter) throw new Error('章节不存在');

  if (mode === 'check') {
    const text = content.trim();
    if (!text) throw new Error('先写一点内容再检查');
    return { items: fiveStandardCheck(work, chapter, text) };
  }

  const bundle = buildMemoryBundle(workId, chapterId, skillKeys);
  const blocks = assembleChapterBlocks(bundle);
  const context = contextBlock(work, chapter, blocks);
  const text = content.trim();
  const selected =
    selection && selection.end > selection.start ? content.slice(selection.start, selection.end).trim() : '';
  const tail = text.slice(-1200);

  if (mode === 'continue') {
    if (!text) throw new Error('先写一段，再从结尾继续');
    const prompt = `你在协助作者续写长篇小说。作者自己写作，只让你补下一段，不要整章代写。

${context}

【作者已写到】
${tail}

【要求】
1. 从作者最后一句自然接续 250—400 字，不重复已写内容；
2. 人物言行严格符合上述人物卡与说话习惯，不新增未登记设定；
3. 只输出续写正文，不要标题、解释、编号或“以下是续写”等提示；
4. 结尾留一个能继续写下去的细微钩子。`;
    const result = await run('assist_continue', prompt, 400, 900);
    return {
      content: result.content.trim(),
      meta: { cost: result.cost, model: result.modelLabel, via: result.via, cacheHit: result.cacheHit },
    };
  }

  if (mode === 'polish') {
    const target = selected || tail;
    if (!target) throw new Error('先选中要润色的段落，或先写一段');
    const directionRules = polishDirectionRules(opts?.directions);
    const prompt = `你是小说润色助手。只润色下面这段，不改情节、信息与人物动作顺序，只改表达与节奏。

${context}

【待润色段落】
${target}
${directionRules ? `\n【本次方向（优先满足）】\n${directionRules}\n` : ''}
【要求】
1. 对齐上述文风与人物说话习惯，对白不写成解释性旁白；
2. 删掉“非常、十分、极其”这类空泛程度词，情绪落到动作与停顿；
3. 输出润色后的段落即可，不要标题、解释或对照说明。`;
    const result = await run('assist_polish', prompt, Math.max(200, Math.min(700, target.length)), Math.max(600, Math.min(1600, target.length * 2)));
    return {
      content: result.content.trim(),
      meta: { cost: result.cost, model: result.modelLabel, via: result.via, cacheHit: result.cacheHit },
    };
  }

  // 段落级四件套：扩写 / 缩写 / 改写 / 按续
  if (mode === 'expand' || mode === 'condense' || mode === 'rewrite' || mode === 'from') {
    // 续写支持从光标处接：只把光标前的正文交给模型，且不覆盖光标后的内容
    const cursor = typeof opts?.cursor === 'number' ? Math.max(0, Math.min(content.length, opts.cursor)) : null;
    const prefixTail = cursor != null ? content.slice(0, cursor).slice(-1200) : tail;
    // 没选中时统一取正文末尾片段：把整章塞进 prompt 既贵又容易让模型丢失重点
    const target = mode === 'from' ? selected || prefixTail : selected || tail;
    if (!target) throw new Error('先选中要处理的段落，或先写一段');
    const extra = (instruction || '').trim().slice(0, 200);
    const directionRules = polishDirectionRules(opts?.directions);
    const continueRules = continueDirectionRules(opts?.directions);
    const targetWords = Math.max(120, Math.min(1200, Math.round(opts?.targetWords || 400)));

    const specs: Record<
      string,
      { taskKey: string; intro: string; rules: string; outMul: number; maxMul: number }
    > = {
      expand: {
        taskKey: 'assist_expand',
        intro: '你是小说扩写助手。把下面这段写得更饱满，情节点、人物动作顺序与信息出现的先后都不能变。',
        rules: `1. 补感官细节、动作分解与环境反馈，不新增未登记的设定与人物；
2. 篇幅扩到原文的 1.5—2 倍，不注水、不写同义句重复凑数；
3. 情绪落到动作与身体反应，不用“非常、十分、极其”这类空泛程度词；
4. 只输出扩写后的正文，不要标题、解释或原文对照。`,
        outMul: 2,
        maxMul: 4,
      },
      condense: {
        taskKey: 'assist_condense',
        intro: '你是小说精简助手。压缩下面这段，保留全部情节点与关键对白。',
        rules: `1. 压到原文的 50%—70%；
2. 删重复修饰、说明性句子与可推断的动作，不删信息点与伏笔；
3. 不改人物说话习惯；
4. 只输出精简后的正文。`,
        outMul: 0.7,
        maxMul: 2,
      },
      rewrite: {
        taskKey: 'assist_rewrite',
        intro: '你是小说改写助手。换一种叙述角度与句式重写下面这段，情节、人物、信息完全不变。',
        rules: `1. 换掉原句骨架与开头方式，不要同义词替换式的假改写；
2. 保持本章的人称、时态与文风；
3. 篇幅与原文相当；
4. 只输出改写后的正文。`,
        outMul: 1,
        maxMul: 2.5,
      },
      from: {
        taskKey: 'assist_from',
        intro: '你是协助作者续写的助手。从下面这段之后的停顿处继续写，不要重写已有内容。',
        rules: `1. 严格按作者意图推进：${extra || '顺着当前情绪与冲突往下走'}；
2. 约 ${targetWords} 字，人物言行符合人物卡与说话习惯；
3. 只输出续写正文，不要标题、解释或“以下是”之类的提示。`,
        outMul: 0.5,
        maxMul: 1.5,
      },
    };
    const spec = specs[mode];
    const extraRules = mode === 'from' ? continueRules : directionRules;
    const prompt = `${spec.intro}

${context}

【待处理段落】
${target}

【要求】
${spec.rules}${extraRules ? `\n${extraRules}` : ''}`;
    const base = Math.max(200, target.length);
    const expected =
      mode === 'from' ? Math.round(Math.min(1600, targetWords)) : Math.round(Math.min(1200, base * spec.outMul));
    const max = mode === 'from' ? Math.round(Math.min(2400, targetWords * 2)) : Math.round(Math.min(2400, base * spec.maxMul));
    const result = await run(spec.taskKey, prompt, expected, max);
    return {
      content: result.content.trim(),
      meta: { cost: result.cost, model: result.modelLabel, via: result.via, cacheHit: result.cacheHit },
    };
  }

  if (mode === 'proofread' || mode === 'deslop') {
    const target = (selected || text).trim();
    if (!target) throw new Error('没有可处理的正文');
    const proofread = mode === 'proofread';
    const prompt = proofread
      ? `你是中文校对助手。只修正下面正文中的错别字、标点误用与重复词，不改情节、句式和用词风格，不增删段落。

${context}

【待校对正文】
${target}

只输出校对后的正文，不要解释。`
      : `你是小说去 AI 腔助手。删除下面正文中的空泛总结、套话、过度排比与抽象形容，保留人物动作、对白与情节信息。

${context}

【待处理正文】
${target}

只输出改写后的正文，不要解释。`;
    const result = await run('assist_polish', prompt, Math.max(200, Math.min(700, target.length)), Math.max(600, Math.min(1800, target.length * 2)));
    return {
      content: result.content.trim(),
      meta: { cost: result.cost, model: result.modelLabel, via: result.via, cacheHit: result.cacheHit },
    };
  }

  if (mode === 'screenplay') {
    if (!text) throw new Error('正文为空，无法改编');
    const prompt = `你是剧本改编助手。把下面这一章正文改编为可读的剧本片段，保留主要情节与人物关系。

${context}

【正文】
${tail}

【格式要求】
1. 按“【场景一｜地点｜时间】”分场，每场写清出场人物；
2. 动作行用“△”开头，对白用“人物：台词”；
3. 只输出剧本正文，不要解释与总结。`;
    const result = await run('assist_screenplay', prompt, 700, 1400);
    return {
      content: result.content.trim(),
      meta: { cost: result.cost, model: result.modelLabel, via: result.via, cacheHit: result.cacheHit },
    };
  }

  // options：给出三个可以继续走的方向，作者自己选
  const prompt = `你在给作者提供写作方向，不写正文。

${context}

【作者已写到】
${tail || '（本章刚开头）'}

【要求】
给出三个接下来可以走的情节方向，每行一个，严格用“方向｜爽点｜风险”的格式；每个方向不超过 30 字，不要编号，不要解释。`;
  const result = await run('assist_options', prompt, 200, 400);
  return {
    content: result.content.trim(),
    meta: { cost: result.cost, model: result.modelLabel, via: result.via, cacheHit: result.cacheHit },
  };
}
