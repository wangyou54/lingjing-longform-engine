import { getDb } from './db';
import { getTaskPrice } from './billing';
import { type MicroTask, type RescuePlan, type StallState } from './rescue-meta';

// 类型与标签统一从 rescue-meta 再导出，调用方仍然只 import '@/lib/rescue'
export * from './rescue-meta';

/**
 * 断更急救（方案 6.42.3）。
 *
 * 原则：只诊断 + 给低负担路径，**不强行批量生成**。
 * 三档方案按「最小动作 → 中等动作 → 重排规划」排序，用户挑一个，不做默认执行。
 * 所有判断都是纯规则，零模型成本，所以可以在总览里随时算。
 */

const DAY = 86400000;

function daysBetween(from: string, to = new Date()): number {
  const t = Date.parse(from.replace(' ', 'T'));
  if (Number.isNaN(t)) return 0;
  return Math.max(0, Math.floor((to.getTime() - t) / DAY));
}

export function stallState(workId: number): StallState {
  const db = getDb();
  const work = db.prepare(`SELECT * FROM works WHERE id = ?`).get(workId) as
    | { id: number; updated_at: string; chapter_words: number }
    | undefined;
  const rows = db
    .prepare(
      `SELECT id, idx, title, length(COALESCE(NULLIF(final,''), draft)) AS chars,
              COALESCE(NULLIF(final,''), draft) <> '' AS has_body, status, task_card, outline, updated_at
       FROM chapters WHERE work_id = ? ORDER BY idx ASC`
    )
    .all(workId) as {
    id: number;
    idx: number;
    title: string;
    chars: number;
    has_body: number;
    status: string;
    task_card: string;
    outline: string;
    updated_at: string;
  }[];

  const withBody = rows.filter((r) => r.has_body);
  const lastUpdate = withBody.length
    ? withBody.reduce((a, b) => (a.updated_at > b.updated_at ? a : b)).updated_at
    : work?.updated_at ?? null;
  const daysSince = lastUpdate ? daysBetween(lastUpdate) : 0;
  const level: StallState['level'] = daysSince >= 14 ? 3 : daysSince >= 7 ? 2 : daysSince >= 3 ? 1 : 0;

  const finals = rows.filter((r) => r.status === 'final' && r.has_body);
  const lastFinalIdx = finals.length ? Math.max(...finals.map((r) => r.idx)) : null;
  const openDrafts = rows
    .filter((r) => r.has_body && r.status !== 'final')
    .map((r) => ({ id: r.id, idx: r.idx, title: r.title, chars: Number(r.chars) }))
    .slice(0, 5);
  const outlineOnly = rows
    .filter((r) => !r.has_body && (r.outline || r.task_card))
    .map((r) => ({ id: r.id, idx: r.idx, title: r.title, hasTaskCard: !!r.task_card }))
    .slice(0, 3);

  const nextRow = rows.find((r) => r.status !== 'final');
  const nextTarget = nextRow
    ? { id: nextRow.id, idx: nextRow.idx, title: nextRow.title, hasOutline: !!nextRow.outline, hasTaskCard: !!nextRow.task_card }
    : null;

  const pendingForeshadow = (
    db.prepare(`SELECT COUNT(*) AS n FROM foreshadowings WHERE work_id = ? AND status IN ('pending','progress')`).get(workId) as { n: number }
  ).n;
  const pendingSummaries = (
    db
      .prepare(
        `SELECT COUNT(*) AS n FROM chapters c WHERE c.work_id = ?
           AND COALESCE(NULLIF(c.final,''), c.draft) <> ''
           AND NOT EXISTS (SELECT 1 FROM summaries s WHERE s.chapter_id = c.id AND s.confirmed = 1)`
      )
      .get(workId) as { n: number }
  ).n;

  const stallPoint = !withBody.length
    ? '还没写出任何正文，断点在开头：先把第一章的任务卡和第一段定下来。'
    : openDrafts.length
      ? `断点在第 ${openDrafts[0].idx} 章：已有 ${openDrafts[0].chars} 字草稿但没定稿。`
      : nextTarget
        ? `断点在第 ${nextTarget.idx} 章：上一章（第 ${lastFinalIdx ?? '—'} 章）已定稿，这一章还没开始。`
        : '全书章节都已定稿。';

  return {
    daysSince,
    level,
    lastUpdateAt: lastUpdate,
    lastFinalIdx,
    openDrafts,
    outlineOnly,
    nextTarget,
    pendingForeshadow,
    pendingSummaries,
    chapterCount: rows.length,
    finalCount: finals.length,
    totalWords: rows.reduce((s, r) => s + Number(r.chars || 0), 0),
    stallPoint,
  };
}

function taskPoints(taskKey: string): number {
  const t = getTaskPrice(taskKey);
  return t ? Number(t.points) : 0;
}

export function rescuePlans(workId: number): RescuePlan[] {
  const s = stallState(workId);
  const target = s.nextTarget;
  const chatPoints = taskPoints('chat');
  const chapterPoints = taskPoints('chapter_generate');

  const minimal: RescuePlan = {
    key: 'minimal',
    title: '最小续写',
    desc: '只接下一段，不碰章节结构。最适合「知道要写什么但提不起劲」。',
    steps: [
      target ? `打开第 ${target.idx} 章，读一遍任务卡` : '打开当前章，读一遍任务卡',
      '自己先手写 200 字开头（哪怕很粗糙）',
      `让 AI 顺着这 200 字接 300 字（对话里说「顺着这里往下写 300 字」）`,
      '今天就到这，不要求写完一章',
    ],
    estMinutes: 25,
    estPoints: chatPoints,
    expandsScope: false,
    recommended: s.level >= 2,
  };

  const outlineLite: RescuePlan = {
    key: 'outline_lite',
    title: '轻量补纲',
    desc: '不写正文，只把下一章的任务卡与钩子补齐。适合「不知道下一章该发生什么」。',
    steps: [
      target ? `给第 ${target.idx} 章补一条任务卡：谁、想干什么、被什么挡住、代价是什么` : '给当前章补任务卡',
      '确认这一章的章末钩子类型（悬念 / 反转 / 情绪 / 信息）',
      '检查上一章留下的未回收伏笔，挑一条在这一章推进',
      '补完就停，明天再动笔',
    ],
    estMinutes: 15,
    estPoints: chatPoints,
    expandsScope: false,
    recommended: s.level < 2,
  };

  const replan: RescuePlan = {
    key: 'replan',
    title: '重新规划',
    desc: '结构层面出了问题才用：主线目标模糊、卷纲跑偏、写着写着没动力。会重排后续章纲。',
    steps: [
      '先看一遍主线四要素（动机 / 阻碍 / 目标 / 三幕）是否还成立',
      `检查第 ${s.lastFinalIdx ?? 1} 章之后是否有 3 章以上没有推进主线`,
      '用「大纲规划」重新出卷纲，只保留还需要写的章节',
      '重排后先只确认下一章，不要一次确认整卷',
    ],
    estMinutes: 60,
    estPoints: taskPoints('outline_generate') || chapterPoints,
    expandsScope: true,
    recommended: false,
  };

  return [minimal, outlineLite, replan];
}

/** 300 / 800 / 1500 字小步任务：把「写一章」拆成「写一段」 */
export function microTasks(workId: number): MicroTask[] {
  const s = stallState(workId);
  const target = s.nextTarget;
  const where = target ? `第 ${target.idx} 章「${target.title}」` : '当前章节';
  const draft = s.openDrafts[0];
  const chatPoints = taskPoints('chat');

  return [
    {
      key: 'micro_300',
      words: 300,
      title: `300 字 · 先动起来`,
      prompt: `在${where}${draft ? `（已有 ${draft.chars} 字草稿）` : ''}接 300 字：只写一个动作或一段对话，不要总结、不要收尾。`,
      estPoints: chatPoints,
      when: '完全不想写、只想先破冰的时候',
    },
    {
      key: 'micro_800',
      words: 800,
      title: `800 字 · 补完一个场景`,
      prompt: `在${where}补完一个完整场景：目标 → 阻碍 → 结果，结尾留一个未解决的问题。800 字左右。`,
      estPoints: chatPoints,
      when: '思路清楚但没力气写整章的时候',
    },
    {
      key: 'micro_1500',
      words: 1500,
      title: `1500 字 · 半章推进`,
      prompt: `在${where}推进半章：完成本章核心冲突的第一回合，并让主角付出一个具体代价。1500 字左右。`,
      estPoints: chatPoints,
      when: '已经恢复状态、准备回到正常日更的时候',
    },
  ];
}

/** 急救时不该做的事：明确列出来，避免用户越急越乱 */
export function rescueDonts(state: StallState): string[] {
  const out = ['不要一次性批量生成一整卷——断更期最怕的是「生成很多但都不想改」'];
  if (state.pendingSummaries > 3) out.push(`有 ${state.pendingSummaries} 章摘要没确认，先补 2 章再往下写，否则 AI 会记错前文`);
  if (state.pendingForeshadow > 5) out.push(`有 ${state.pendingForeshadow} 条伏笔未回收，别急着加新伏笔`);
  if (state.openDrafts.length > 1) out.push(`有 ${state.openDrafts.length} 章都是半截草稿，先定稿一章，不要开新坑`);
  return out;
}
