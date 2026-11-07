import { getDb } from './db';
import { buildMemoryBundle, formatCharacters, formatForeshadowings, formatRecap, formatRules, getPromptTemplate, renderTemplate } from './memory';
import { resolveBookPlan, wordLabel } from './plan';
import type { Chapter, Work } from './types';
import { parseJSON } from './utils';

export function summaryPrompt(chapter: Chapter, content: string) {
  const tpl = getPromptTemplate('chapter_summary');
  return renderTemplate(tpl.content, { title: `第 ${chapter.idx} 章《${chapter.title}》`, content: content.slice(0, 12000) });
}

export function polishPrompt(workId: number, characters: { name: string; profile: string }[], content: string) {
  const bundle = buildMemoryBundle(workId);
  const tpl = getPromptTemplate('polish');
  const voices = characters
    .map((c) => {
      const p = parseJSON<Record<string, string>>(c.profile, {});
      return `${c.name}：${p.voice || '（未设置说话习惯）'}`;
    })
    .join('\n');
  return renderTemplate(tpl.content, {
    voice: voices || '（未指定）',
    style: bundle.style?.content?.slice(0, 800) || '（暂无风格样本）',
    content: content.slice(0, 10000),
  });
}

export function consistencyPrompt(workId: number, volumeId: number, volumeTitle: string, chapters: Chapter[]) {
  const bundle = buildMemoryBundle(workId);
  const tpl = getPromptTemplate('consistency_check');
  const timeline = getDb()
    .prepare(`SELECT chapter_idx, event, time_span FROM timeline WHERE work_id = ? ORDER BY chapter_idx`)
    .all(workId) as { chapter_idx: number; event: string; time_span: string }[];
  const volume = getDb().prepare(`SELECT * FROM volumes WHERE id = ?`).get(volumeId) as any;
  return renderTemplate(tpl.content, {
    rules: formatRules(bundle.allRules, bundle.power),
    characters: formatCharacters(bundle.allCharacters),
    timeline: timeline.map((t) => `第 ${t.chapter_idx} 章｜${t.time_span}｜${t.event}`).join('\n') || '（暂无）',
    foreshadowings: formatForeshadowings(bundle.allForeshadowings),
    volume: volume ? `${volume.title}｜${volume.start_state}｜${volume.core_conflict}｜${volume.end_state}` : volumeTitle,
    chapters: chapters
      .map((c) => `【第 ${c.idx} 章 ${c.title}】\n${(c.final || c.draft).slice(0, 1400)}`)
      .join('\n\n')
      .slice(0, 20000),
  });
}

export function continuationPrompt(raw: string) {
  const tpl = getPromptTemplate('continuation_extract');
  return renderTemplate(tpl.content, { content: raw.slice(0, 18000) });
}

export function chatPrompt(message: string, context: string) {
  const tpl = getPromptTemplate('chat_command');
  return renderTemplate(tpl.content, { context, message });
}

/** 长对话压缩：把旧消息压成一份可复用的上下文摘要 */
export function chatSummaryPrompt(history: string) {
  const tpl = getPromptTemplate('chat_context_summary');
  return renderTemplate(tpl.content, { history });
}

/** 设定冲突与缺漏检查：只出问题与可执行修复，不直接改库 */
export function setupCheckPrompt(ctx: { outline: string; rules: string; characters: string; power: string }) {
  const tpl = getPromptTemplate('setup_check');
  return renderTemplate(tpl.content, ctx);
}

/** AI 建议分派：把卷纲、待分派章节、成员范围与既有任务交给排期助手 */
export function collabAssignPrompt(ctx: { chapters: string; members: string; existing: string }) {
  const tpl = getPromptTemplate('collab_assign');
  return renderTemplate(tpl.content, ctx);
}

export function brainstormPrompt(topic: string) {
  const tpl = getPromptTemplate('brainstorm');
  return renderTemplate(tpl.content, { topic });
}

export function toolPrompt(kind: string, work: Work, extra: Record<string, string> = {}) {
  const plan = resolveBookPlan(work.total_words || 300000, work.chapter_words || 3000);
  const common = `作品：${work.title}｜题材：${work.genre}｜文风：${work.tone}｜视角：${work.pov}\n篇幅：全书目标 ${wordLabel(plan.totalWords)}字，每章约 ${plan.chapterWords} 字，预计 ${plan.totalChapters} 章 / ${plan.volumes} 卷\n梗概：${work.synopsis}`;
  const requirement = extra.requirement ? `\n作者要求（必须遵守）：${extra.requirement}` : '';
  const prompts: Record<string, string> = {
    characters: `你是长篇小说的人设总监。${common}\n关键词/要求：${extra.keyword || '无'}${requirement}\n请生成 4 个角色初稿（严格 JSON 数组，每项包含 name、tier(lead/support/extra)、archetype、profile{basic,outer,inner,situation,motive,fear,abilities,voice,relations,arc,rules,appearances}、locked_fields）。四项骨架（outer/inner/motive/fear/rules）必须锁死且不落俗套，禁止写成完美模板化人物；长篇必须为主角与重要反派预留成长空间。`,
    rules: `你是世界观架构师。${common}\n关键词/要求：${extra.keyword || '无'}${requirement}\n请生成 6 条可判断对错的世界规则（严格 JSON 数组，每项 category、content、rule_type(fixed/blank)）。每条一句话，具体到可被程序校验，避免“越强越厉害”这类空话；至少一条与长篇主线的代价机制直接相关。`,
    titles: `为下面这本小说生成 5 个书名候选，输出 JSON 数组 [{title,note,score}]。${common}\n卖点：${extra.keyword || work.synopsis.slice(0, 100)}${requirement}`,
    names: `按题材批量生成名字。${common}\n类别：${extra.kind || '人名'}\n生成 12 个，每个附一句短释义，用中文列表输出。${requirement}`,
    synopsis: `按平台简介写法为这本小说写一段简介，300 字以内，先抛冲突，再给追读理由，不剧透结局。${common}\n黄金三章信息：${extra.keyword || ''}${requirement}`,
    opening: `为这本小说写三版黄金开篇（冲突切入、悬念切入、反差切入），每版 300—500 字，场景具体，不要旁白式设定倾倒。${common}${requirement}`,
    volume_outline: `按三幕结构扩写卷级大纲，给出本卷起点状态、核心冲突、终点状态，并推荐 8—20 章的章节拆分。${common}\n已有主线：${extra.mainline || ''}\n本卷标题：${extra.title || ''}\n本卷计划章数：${extra.chapter_count || '未定'}${requirement}`,
    chapter_outline: `把本章任务卡扩成逐场景细纲，保留任务类型、节奏标签与钩子。${common}\n章节：第 ${extra.idx} 章《${extra.title}》\n任务卡：${extra.task}\n类型：${extra.task_type}｜节奏：${extra.rhythm}｜钩子：${extra.hook}${requirement}\n硬约束：细纲只展开本章任务卡，不得提前完成后续章节任务。`,
    quick_check: `对照五标准检查下面章节初稿：任务完成、人物符合设定、与前文不矛盾、钩子到位、文风一致。指出具体段落与修改建议。${common}\n人物规则：${extra.characters || ''}\n正文：${extra.content || ''}${requirement}`,
  };
  return prompts[kind] || prompts.characters;
}

export function memoryContextForChat(
  workId: number,
  recentMessages?: { role: string; content: string }[],
  opts?: { summary?: string; chapterId?: number | null }
) {
  const bundle = buildMemoryBundle(workId, opts?.chapterId ?? null);
  // 角色带关键档案：AI 才能引用真实设定生成 profilePatch，而不是凭名字瞎编
  const characters = bundle.allCharacters
    .slice(0, 8)
    .map((c) => {
      let outer = '';
      let rules = '';
      try {
        const p = JSON.parse(c.profile || '{}');
        outer = p.outer || '';
        rules = p.rules || '';
      } catch {
        /* 档案不是 JSON 时只有名字 */
      }
      return `- ${c.name}${outer ? `（${outer.slice(0, 60)}）` : ''}${rules ? `｜铁律：${rules.slice(0, 50)}` : ''}`;
    })
    .join('\n');
  // 规则传内容：避免 rule_add 加出重复规则
  const rules = bundle.allRules
    .slice(0, 12)
    .map((r) => `- ${r.category}｜${r.rule_type === 'fixed' ? '已定死' : '留白'}｜${r.content.slice(0, 60)}`)
    .join('\n');
  const foreshadowings = bundle.allForeshadowings
    .slice(0, 8)
    .map((f) => `- 第${f.planted_chapter ?? '?'}章埋｜${f.title}${f.due_chapter ? `（计划第${f.due_chapter}章回收）` : ''}`)
    .join('\n');

  // 最近对话：让 AI 记得上一轮说了什么，"把刚才那条改一下"才有迹可循
  const recent = (recentMessages || [])
    .slice(-6)
    .map((m) => `${m.role === 'user' ? '作者' : 'AI'}：${m.content.slice(0, 150)}`)
    .join('\n');

  // 章节索引只给「开头 / 结尾 / 当前章附近」：长篇全书 300+ 章，全量塞进 prompt 会稳定烧钱
  const chapterRows = getDb()
    .prepare(`SELECT idx, title, status FROM chapters WHERE work_id = ? ORDER BY idx`)
    .all(workId) as { idx: number; title: string; status: string }[];
  const currentIdx = bundle.chapter?.idx ?? null;
  const digest = chapterRows
    .filter((c) => c.idx <= 6 || c.idx >= chapterRows.length - 5 || (currentIdx !== null && Math.abs(c.idx - currentIdx) <= 5))
    .map((c) => `第${c.idx}章《${c.title}》${c.status === 'final' ? '已定稿' : ''}`)
    .join('；');
  const chapterLine = chapterRows.length
    ? `全书 ${chapterRows.length} 章。${digest || '暂无章节'}`
    : '暂无章节';

  return `作品《${bundle.work.title}》，当前章节：${
    bundle.chapter ? `第${bundle.chapter.idx}章《${bundle.chapter.title}》，任务：${bundle.chapter.task_card}` : '无'
  }
【章节索引】${chapterLine}
【历史摘要】${opts?.summary || '（暂无，最近对话见下）'}
【角色】${characters || '（暂无）'}
【世界观规则】${rules || '（暂无）'}
【伏笔】${foreshadowings || '（暂无）'}
【最近对话】${recent || '（新对话）'}`;
}
