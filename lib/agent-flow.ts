import type { Department } from './types';

/**
 * 多智能体流水线的共享执行逻辑：
 * - 组装真实上下文（章节细纲、最近摘要、人物状态、故事线节点、未回收伏笔、质量问题），
 *   每个部门基于同一份上下文执行自己的职责，而不是各自重复查库。
 * - 部门提示词与规则引擎兜底是纯函数，便于单测；真正的模型调用在 actions/team.ts。
 */

export type FlowChapter = { id: number; idx: number; title: string; outline: string; task_card: string; status: string };
export type FlowCharacter = { name: string; current_state: string };
export type FlowNode = { title: string; summary: string; kind: string; status: string; start_chapter: number; end_chapter: number };

export type FlowContext = {
  workTitle: string;
  genre: string;
  synopsis: string;
  tone: string;
  chapter: FlowChapter | null;
  lastSummary: string;
  characters: FlowCharacter[];
  nodes: FlowNode[];
  openForeshadows: number;
  redIssues: number;
  worldConflicts: number;
  rhythmIssue: string;
};

export type FlowStep = {
  deptId: number | null;
  name: string;
  duty: string;
  agents: number;
  status: 'done' | 'waiting';
  at: string;
  log: string;
  output: string;
  /** 该步是否来自真实模型；false = 规则引擎兜底 */
  via?: 'model' | 'rules';
  modelLabel?: string;
  cost?: number;
};

export const DEPT_TASK_KEY = 'agent_dept';

/** 部门职责 → 指令角色。识别不到时走通用职责提示词。 */
export function deptRole(dep: Department): 'secretary' | 'writer' | 'world' | 'character' | 'reviewer' | 'qc' | 'general' {
  const n = dep.name;
  if (n.includes('秘书')) return 'secretary';
  if (n.includes('编辑') || n.includes('创作')) return 'writer';
  if (n.includes('设定') || n.includes('世界观')) return 'world';
  if (n.includes('角色') || n.includes('人物')) return 'character';
  if (n.includes('审校') || n.includes('审核')) return 'reviewer';
  if (n.includes('质控') || n.includes('质检')) return 'qc';
  return 'general';
}

const cut = (s: string | null | undefined, n: number) => (s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

export function buildContextBlock(ctx: FlowContext): string {
  const lines: string[] = [];
  lines.push(`【作品】${ctx.workTitle}（${ctx.genre}）基调：${cut(ctx.tone, 40) || '未设定'}`);
  if (ctx.synopsis) lines.push(`【梗概】${cut(ctx.synopsis, 220)}`);
  if (ctx.chapter) {
    lines.push(`【本章】第 ${ctx.chapter.idx} 章《${ctx.chapter.title}》状态：${ctx.chapter.status}`);
    if (ctx.chapter.outline) lines.push(`【章纲】${cut(ctx.chapter.outline, 500)}`);
    if (ctx.chapter.task_card) lines.push(`【任务卡】${cut(ctx.chapter.task_card, 300)}`);
  } else {
    lines.push('【本章】未指定目标章节，请基于全书进度给出建议。');
  }
  if (ctx.lastSummary) lines.push(`【上一章摘要】${cut(ctx.lastSummary, 300)}`);
  if (ctx.characters.length) {
    lines.push(
      `【人物现状】${ctx.characters
        .slice(0, 6)
        .map((c) => `${c.name}：${cut(c.current_state, 60) || '暂无状态'}`)
        .join('；')}`
    );
  }
  if (ctx.nodes.length) {
    lines.push(
      `【进行中的故事线节点】${ctx.nodes
        .slice(0, 5)
        .map((n) => `《${cut(n.title, 24)}》(${n.kind}·${n.status}·${n.start_chapter}-${n.end_chapter}章)`)
        .join('、')}`
    );
  }
  lines.push(`【质量概况】红色问题 ${ctx.redIssues} 个；疑似世界观冲突 ${ctx.worldConflicts} 处；未回收伏笔 ${ctx.openForeshadows} 条${ctx.rhythmIssue ? `；节奏提醒：${cut(ctx.rhythmIssue, 60)}` : ''}`);
  return lines.join('\n');
}

const DEPT_INSTRUCTIONS: Record<ReturnType<typeof deptRole>, string> = {
  secretary: '你是秘书部。基于以上材料拆解本章执行任务：列出 3-5 条按顺序执行的子任务（每条不超过 24 字），并标注哪一条最关键。直接输出条目，不要寒暄。',
  writer: '你是编辑部。根据章纲与上一章摘要写本章开篇段落（300-500 字）：直接进入场景与冲突，承接上一章结尾，不重复设定说明，结尾留出继续推进的钩子。只输出正文段落。',
  world: '你是设定部。对照作品材料做世界观一致性检查：逐条列出可能违反规则的写法风险（没有则明确说"未发现冲突"），每条给出依据与建议。最多 5 条。',
  character: '你是角色部。对照人物现状检查本章人物行为：指出与既有人物动机、称呼、状态不一致的风险点（没有则明确说明），并给出对白与行为校准建议。最多 5 条。',
  reviewer: '你是审校部。对材料做审稿：列出红色级问题（事实/时间线/人物状态）与黄色级提醒（节奏/表达），每条带定位建议。最多 6 条。',
  qc: '你是质控部。检查伏笔与逻辑：列出未回收伏笔的处理建议、本章需要回收或推进的节点，以及一个本章结尾钩子方案。直接输出清单。',
  general: '你是多智能体流水线中的一个部门。基于以上材料，按部门职责产出该环节的工作成果与建议，控制在 300 字以内，直接输出内容。',
};

export function buildDeptPrompt(dep: Department, ctx: FlowContext): string {
  return `${buildContextBlock(ctx)}\n\n${DEPT_INSTRUCTIONS[deptRole(dep)]}`;
}

/** 无模型/余额不足时的规则引擎兜底，保持与旧版行为一致但标注来源。 */
export function ruleFallbackStep(dep: Department, ctx: FlowContext, at: string, reason: string): FlowStep {
  const role = deptRole(dep);
  let log = '';
  let output = '';
  if (role === 'secretary') {
    log = '读取作者目标，拆分本章任务并核对大纲进度。';
    output = ctx.chapter ? `第 ${ctx.chapter.idx} 章任务卡：${cut(ctx.chapter.task_card || ctx.chapter.outline, 80) || ctx.chapter.title}` : ctx.workTitle;
  } else if (role === 'writer') {
    log = `组装上下文：${dep.input_spec || '任务卡 + 记忆片段'}，按六步循环产出初稿。`;
    output = '章节初稿（待审）';
  } else if (role === 'world') {
    log = `对照世界观规则库与力量体系校验。`;
    output = `规则冲突报告：疑似冲突 ${ctx.worldConflicts} 处`;
  } else if (role === 'character') {
    log = '对照人物卡的行为准则与说话习惯，校准对白长度与称呼。';
    output = '对白校准建议';
  } else if (role === 'reviewer') {
    log = `核对人物状态与时间线。`;
    output = `审校意见：红色问题 ${ctx.redIssues} 个`;
  } else if (role === 'qc') {
    log = `检查逻辑与伏笔回收${ctx.rhythmIssue ? `；节奏提醒：${cut(ctx.rhythmIssue, 40)}` : ''}。`;
    output = `待修订清单：未回收伏笔 ${ctx.openForeshadows} 条`;
  } else {
    log = `按职责「${dep.duty}」执行，读取最新上下文。`;
    output = dep.output_spec || '环节产出';
  }
  return {
    deptId: dep.id,
    name: dep.name,
    duty: dep.duty,
    agents: dep.agent_count,
    status: 'done',
    at,
    log: `[规则引擎 · ${reason}] ${log}`,
    output,
    via: 'rules',
  };
}
