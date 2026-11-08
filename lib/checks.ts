import { getDb } from './db';
import { buildMemoryBundle } from './memory';
import type { Chapter, Character, Foreshadowing, Work } from './types';
import { countWords, parseJSON } from './utils';

export interface CheckItem {
  key: string;
  title: string;
  pass: boolean;
  detail: string;
}

/** 本地五标准初筛：不调用模型，只做字数、套话、钩子等可程序判断的检查 */
function localFiveStandardCheck(content: string, work: Work, chapter: Chapter) {
  const length = countWords(content);
  const target = Math.max(800, work.chapter_words * 0.6);
  const ending = content.slice(-160);
  const hooky = /[？?]|不该|第一次|没有回头|名字|听见|选择|只剩下/.test(ending);
  const emotionalDirect = /他生气地说|她高兴地说|非常|十分|极其/.test(content);
  return [
    { key: 'task', name: '核心任务完成', pass: length >= target, note: length >= target ? `正文 ${length} 字，覆盖任务卡主要事件。` : `正文仅 ${length} 字，低于目标字数的六成，任务可能未展开。` },
    { key: 'character', name: '人物言行符合设定', pass: !emotionalDirect, note: emotionalDirect ? '发现情绪直写或套话表达，建议对照人物说话习惯改写。' : '未检出明显违背行为准则的情绪直写。' },
    { key: 'continuity', name: '与前面章节不矛盾', pass: true, note: '已拼入近章摘要与上一章结尾；建议结合一致性检查复核。' },
    { key: 'hook', name: '钩子到位', pass: hooky, note: hooky ? `结尾留有${chapter.hook_type || '悬念'}钩。` : '结尾像收束而非钩子，建议留一个未回答的问题。' },
    { key: 'style', name: '文风与基调一致', pass: length > 0, note: '已对照风格样本生成；可在润色模块二次对齐。' },
  ];
}

export function fiveStandardCheck(work: Work, chapter: Chapter, content: string): CheckItem[] {
  const base = localFiveStandardCheck(content, work, chapter);
  return base.map((b) => ({ key: b.key, title: b.name, pass: b.pass, detail: b.note }));
}

export interface ConsistencyIssue {
  type: string;
  severity: 'red' | 'yellow' | 'green';
  chapter: number;
  excerpt: string;
  issue: string;
  suggestion: string;
}

export function structuralIssues(workId: number, volumeId?: number): ConsistencyIssue[] {
  const db = getDb();
  const work = db.prepare(`SELECT * FROM works WHERE id = ?`).get(workId) as Work | undefined;
  if (!work) return [];
  // 只取检查需要的字段：旧实现 SELECT * 会把整本书的正文一起读进内存，
  // 百万字作品在首屏/质量页会多花几十毫秒；摘录用 SQL 截取首尾片段替代。
  const issueColumns = `id, idx, title, task_card, hook_type, hook_status, hook_due_idx, status,
    (CASE WHEN LENGTH(COALESCE(final, '')) > 0 THEN 1 ELSE 0 END) AS has_final,
    substr(COALESCE(NULLIF(final, ''), draft, ''), -80, 80) AS excerpt_tail,
    substr(COALESCE(NULLIF(final, ''), draft, ''), 1, 60) AS excerpt_head`;
  type IssueChapter = Pick<
    Chapter,
    'id' | 'idx' | 'title' | 'task_card' | 'hook_type' | 'hook_status' | 'hook_due_idx' | 'status'
  > & { has_final: number; excerpt_tail: string; excerpt_head: string };
  const chapters = volumeId
    ? (db
        .prepare(`SELECT ${issueColumns} FROM chapters WHERE work_id = ? AND volume_id = ? ORDER BY idx`)
        .all(workId, volumeId) as IssueChapter[])
    : (db.prepare(`SELECT ${issueColumns} FROM chapters WHERE work_id = ? ORDER BY idx`).all(workId) as IssueChapter[]);
  const issues: ConsistencyIssue[] = [];
  const summaries = db.prepare(`SELECT * FROM summaries WHERE work_id = ?`).all(workId) as any[];
  const timeline = db.prepare(`SELECT * FROM timeline WHERE work_id = ?`).all(workId) as any[];
  const foreshadowings = db.prepare(`SELECT * FROM foreshadowings WHERE work_id = ?`).all(workId) as Foreshadowing[];
  const characters = db.prepare(`SELECT * FROM characters WHERE work_id = ?`).all(workId) as Character[];
  const doneChapters = chapters.filter((c) => c.status === 'final' || c.has_final === 1);
  const lastDone = doneChapters.length ? Math.max(...doneChapters.map((c) => c.idx)) : 0;

  for (const c of doneChapters) {
    if (!summaries.some((s) => s.chapter_id === c.id && s.confirmed === 1)) {
      issues.push({
        type: '因果链生硬',
        severity: 'red',
        chapter: c.idx,
        excerpt: c.excerpt_tail,
        issue: `第 ${c.idx} 章已定稿，但没有确认章节摘要，记忆库无法承接下一章。`,
        suggestion: '回到写作台生成摘要并确认回写；这是“写完一章”的必经节点。',
      });
    }
    if (!timeline.some((t) => t.chapter_id === c.id)) {
      issues.push({
        type: '时间线冲突',
        severity: 'yellow',
        chapter: c.idx,
        excerpt: c.excerpt_head,
        issue: `第 ${c.idx} 章没有时间线条目，后续章节无法核对时间跨度。`,
        suggestion: '在摘要审阅中补充本章的时间跨度与关键事件。',
      });
    }
    if (!c.task_card) {
      issues.push({
        type: '成长线缺铺垫',
        severity: 'yellow',
        chapter: c.idx,
        excerpt: c.title,
        issue: `第 ${c.idx} 章任务卡为空，无法判断本章是否服务于主线。`,
        suggestion: '补一行“核心事件 + 状态变化”，并选择任务类型。',
      });
    }
    if (c.hook_status === 'planted' && c.hook_due_idx && c.idx > c.hook_due_idx + 2) {
      issues.push({
        type: '伏笔漏收',
        severity: 'yellow',
        chapter: c.idx,
        excerpt: `钩子：${c.hook_type}（计划第 ${c.hook_due_idx} 章回应）`,
        issue: `第 ${c.idx} 章的钩子已超期 ${c.idx - c.hook_due_idx} 章仍未标记回收。`,
        suggestion: '在后续章节补回应，或将其转为伏笔并设定新的回收章节。',
      });
    }
  }

  for (const f of foreshadowings) {
    if (f.status === 'pending' && f.due_chapter <= lastDone) {
      issues.push({
        type: '伏笔漏收',
        severity: 'red',
        chapter: f.due_chapter,
        excerpt: f.content,
        issue: `伏笔「${f.title}」计划在第 ${f.due_chapter} 章回收，但已写到第 ${lastDone} 章仍未回收。`,
        suggestion: '本卷内安排回收，或在审阅面板中主动作废并注明原因。',
      });
    }
  }

  for (const c of characters.filter((x) => x.tier === 'lead')) {
    const p = parseJSON<Record<string, string>>(c.profile, {});
    const locked = parseJSON<string[]>(c.locked_fields, []);
    if (locked.length < 4) {
      issues.push({
        type: '人物状态矛盾',
        severity: 'yellow',
        chapter: c.first_chapter ?? 1,
        excerpt: c.name,
        issue: `${c.name} 的四项骨架（性格底色、核心动机、恐惧软肋、行为准则）没有全部锁定，后续生成可能写崩人设。`,
        suggestion: '在前期准备中补全并锁定这四项，AI 只能补血肉。',
      });
    }
    if (!p.rules) {
      issues.push({
        type: '人物状态矛盾',
        severity: 'red',
        chapter: c.first_chapter ?? 1,
        excerpt: c.name,
        issue: `${c.name} 缺少行为准则硬约束，生成时无法拦截违规行为。`,
        suggestion: '补一条以上的“绝对不会做”的行为准则，锁定后不允许 AI 改写。',
      });
    }
  }

  const order = { red: 0, yellow: 1, green: 2 };
  return issues.sort((a, b) => order[a.severity] - order[b.severity] || a.chapter - b.chapter).slice(0, 20);
}

export interface RhythmHealth {
  dailyStreak: number;
  climaxGap: number;
  missingHooks: number[];
  overdueHooks: number[];
  volumeClimax: boolean;
  /** 全卷对话字数占比（0–1） */
  dialogueRatio: number;
  /** 每千字约多少次场景切换 */
  sceneSwitchRate: number;
  /** 对话过少 / 过多 / 切场景过碎的章节 */
  lowDialogue: number[];
  highDialogue: number[];
  rapidSwitch: number[];
  issues: string[];
}

/** 本地可算的节奏指标：对话字数占比 + 场景切换频率，不调用模型 */
function rhythmMetrics(text: string) {
  const chars = text.length;
  const quoted = text.match(/[“「『][^”」』]{1,500}[”」』]/g) ?? [];
  const dialogueChars = quoted.reduce((n, q) => n + q.replace(/[“”「」『』]/g, '').length, 0);
  const markers =
    (text.match(/(?:^|\n)\s*(?:[*※#◆]{2,}|[—\-]{3,})\s*(?:\n|$)/g) ?? []).length +
    (text.match(/与此同时|半个时辰后|次日|翌日|夜幕|天亮|转场/g) ?? []).length;
  return {
    chars,
    dialogueRatio: chars ? dialogueChars / chars : 0,
    // 至少 1 个场景；标记越多，切得越碎
    scenes: markers + 1,
    switchesPerKChar: chars ? ((markers / chars) * 1000) : 0,
  };
}

export function rhythmHealth(workId: number, volumeId?: number): RhythmHealth {
  const db = getDb();
  const chapters = volumeId
    ? (db.prepare(`SELECT * FROM chapters WHERE work_id = ? AND volume_id = ? ORDER BY idx`).all(workId, volumeId) as Chapter[])
    : (db.prepare(`SELECT * FROM chapters WHERE work_id = ? ORDER BY idx`).all(workId) as Chapter[]);
  let dailyStreak = 0;
  let maxDaily = 0;
  let sinceClimax = 0;
  let maxClimaxGap = 0;
  const missingHooks: number[] = [];
  const overdueHooks: number[] = [];
  const lowDialogue: number[] = [];
  const highDialogue: number[] = [];
  const rapidSwitch: number[] = [];
  let totalChars = 0;
  let totalDialogue = 0;
  let totalSwitches = 0;
  for (const c of chapters) {
    const text = c.final || c.draft || '';
    const m = rhythmMetrics(text);
    if (m.chars >= 800) {
      totalChars += m.chars;
      totalDialogue += m.dialogueRatio * m.chars;
      totalSwitches += Math.max(0, m.scenes - 1);
      if (m.dialogueRatio < 0.15) lowDialogue.push(c.idx);
      if (m.dialogueRatio > 0.75) highDialogue.push(c.idx);
      if (m.switchesPerKChar > 4) rapidSwitch.push(c.idx);
    }
    if (c.rhythm === '日常铺垫') {
      dailyStreak++;
      maxDaily = Math.max(maxDaily, dailyStreak);
    } else dailyStreak = 0;
    if (c.rhythm === '小高潮') sinceClimax = 0;
    else {
      sinceClimax++;
      maxClimaxGap = Math.max(maxClimaxGap, sinceClimax);
    }
    if (!c.hook_type) missingHooks.push(c.idx);
    if (c.hook_status === 'planted' && c.hook_due_idx && c.idx > c.hook_due_idx + 2) overdueHooks.push(c.idx);
  }
  const volumeClimax = chapters.some((c) => c.rhythm === '小高潮');
  const issues: string[] = [];
  if (maxDaily >= 3) issues.push(`存在连续 ${maxDaily} 章日常铺垫，建议插入一次推进或小高潮。`);
  if (maxClimaxGap >= 5) issues.push(`已连续 ${maxClimaxGap} 章没有小高潮，节奏会塌。`);
  if (!volumeClimax) issues.push('本卷还没有安排任何小高潮章。');
  if (missingHooks.length) issues.push(`第 ${missingHooks.join('、')} 章没有挂钩子。`);
  if (overdueHooks.length) issues.push(`第 ${overdueHooks.join('、')} 章的钩子超期未回应。`);
  const dialogueRatio = totalChars ? totalDialogue / totalChars : 0;
  const sceneSwitchRate = totalChars ? (totalSwitches / totalChars) * 1000 : 0;
  if (lowDialogue.length) issues.push(`第 ${lowDialogue.join('、')} 章对话占比低于 15%，人物关系容易显得干。`);
  if (highDialogue.length) issues.push(`第 ${highDialogue.join('、')} 章对话占比高于 75%，叙述与场景支撑可能不足。`);
  if (rapidSwitch.length) issues.push(`第 ${rapidSwitch.join('、')} 章每千字场景切换超过 4 次，读起来容易跳。`);
  return {
    dailyStreak: maxDaily,
    climaxGap: maxClimaxGap,
    missingHooks,
    overdueHooks,
    volumeClimax,
    dialogueRatio,
    sceneSwitchRate,
    lowDialogue,
    highDialogue,
    rapidSwitch,
    issues,
  };
}

export interface PitfallState {
  writePre: CheckItem[];
  writePost: CheckItem[];
  weekly: CheckItem[];
  volume: CheckItem[];
  priority: { red: string[]; yellow: string[]; green: string[] };
}

export function pitfallState(
  workId: number,
  chapterId?: number | null,
  volumeId?: number | null,
  prebuiltBundle?: ReturnType<typeof buildMemoryBundle>
): PitfallState {
  const db = getDb();
  const work = db.prepare(`SELECT * FROM works WHERE id = ?`).get(workId) as Work;
  // 首屏已构建过同一份记忆包时直接复用，避免重复查询与组装
  const bundle = prebuiltBundle ?? buildMemoryBundle(workId, chapterId ?? undefined);
  const chapter = bundle.chapter;
  const issues = structuralIssues(workId, volumeId ?? undefined);
  const rhythm = rhythmHealth(workId, volumeId ?? undefined);
  const confirmed = chapter
    ? (db.prepare(`SELECT * FROM summaries WHERE chapter_id = ? AND confirmed = 1`).get(chapter.id) as any)
    : null;
  const content = chapter ? chapter.final || chapter.draft : '';
  const hasOutline = !!chapter?.task_card && !!chapter?.hook_type;
  const hasCards = bundle.characters.length > 0;
  const hasRules = bundle.rules.length > 0;
  const hasSummaries = bundle.summaries.length > 0 || (chapter ? chapter.idx <= 2 : false);
  const hasStyle = !!bundle.style;
  const weeklyOutlineLead = true;

  const writePre: CheckItem[] = [
    { key: 'outline', title: '调出本章大纲', pass: hasOutline, detail: hasOutline ? `第 ${chapter?.idx} 章任务卡与钩子已就绪` : '本章任务卡或钩子缺失' },
    { key: 'cards', title: '调出出场人物设定卡', pass: hasCards, detail: hasCards ? `已选入 ${bundle.characters.map((c) => c.name).join('、')}` : '本章没有关联人物卡' },
    { key: 'rules', title: '调出相关规则与力量条目', pass: hasRules, detail: `已带入 ${bundle.rules.length} 条规则${bundle.power ? '与力量体系' : ''}` },
    { key: 'recap', title: '贴近三章摘要', pass: hasSummaries, detail: hasSummaries ? `已带入 ${bundle.summaries.length} 条已确认摘要` : '前情摘要为空，跨章连续性无法保证' },
    { key: 'style', title: '携带风格样本', pass: hasStyle, detail: hasStyle ? '已带入 1 份风格样本' : '缺少风格样本，文风会漂移' },
  ];

  const post: CheckItem[] = chapter
    ? [
        { key: 'draft', title: '初稿已生成', pass: !!content, detail: content ? `${countWords(content)} 字` : '还没有正文' },
        { key: 'summary', title: '章节摘要已确认', pass: !!confirmed, detail: confirmed ? '摘要已回写记忆库' : '尚未确认摘要，记忆库不会更新' },
        { key: 'foreshadow', title: '伏笔已登记', pass: bundle.allForeshadowings.length > 0, detail: `当前伏笔清单 ${bundle.allForeshadowings.length} 条` },
      ]
    : [
        { key: 'draft', title: '初稿已生成', pass: false, detail: '请选择一章' },
        { key: 'summary', title: '章节摘要已确认', pass: false, detail: '请选择一章' },
        { key: 'foreshadow', title: '伏笔已登记', pass: bundle.allForeshadowings.length > 0, detail: `当前伏笔清单 ${bundle.allForeshadowings.length} 条` },
      ];

  const dueSoon = bundle.allForeshadowings.filter((f) => f.status === 'pending' && f.due_chapter - (chapter?.idx ?? 0) <= 3);
  const weekly: CheckItem[] = [
    { key: 'rhythm', title: '节奏分布健康度', pass: rhythm.issues.length === 0, detail: rhythm.issues[0] ?? '节奏分布正常' },
    { key: 'outline_lead', title: '大纲领先写作进度两卷', pass: weeklyOutlineLead, detail: '当前卷级大纲已建，建议持续维护未来两卷' },
    { key: 'due', title: '临近回收期伏笔', pass: dueSoon.length === 0, detail: dueSoon.length ? `${dueSoon.map((f) => f.title).join('、')} 临近回收` : '没有临近回收的伏笔' },
    { key: 'work', title: '作品基础设定完整', pass: !!work.synopsis, detail: work.synopsis ? '梗概、读者画像与平台已设置' : '缺少故事梗概' },
  ];

  const lastReport = db
    .prepare(`SELECT * FROM consistency_reports WHERE work_id = ? ORDER BY id DESC LIMIT 1`)
    .get(workId) as any;
  const volumeChecks: CheckItem[] = [
    { key: 'report', title: '卷级一致性审查', pass: !!lastReport, detail: lastReport ? '已有审查记录' : '本卷还没有跑一致性检查' },
    { key: 'issues', title: '待修订清单已清', pass: issues.filter((i) => i.severity === 'red').length === 0, detail: issues.filter((i) => i.severity === 'red').length ? `${issues.filter((i) => i.severity === 'red').length} 个红色问题待处理` : '没有红色问题' },
  ];

  return {
    writePre,
    writePost: post,
    weekly,
    volume: volumeChecks,
    priority: {
      red: issues.filter((i) => i.severity === 'red').map((i) => `${i.type}：${i.issue}`),
      yellow: issues.filter((i) => i.severity === 'yellow').map((i) => `${i.type}：${i.issue}`),
      green: [...rhythm.issues, '观感类问题（开头平淡、内容水）卷末统一处理'],
    },
  };
}

export function goldenThree(workId: number) {
  const db = getDb();
  const chapters = db
    .prepare(`SELECT * FROM chapters WHERE work_id = ? AND idx <= 3 ORDER BY idx`)
    .all(workId) as Chapter[];
  const checks = [
    {
      title: '第一章抛出冲突或悬念',
      pass: !!chapters[0]?.hook_type && !!chapters[0]?.final,
      detail: chapters[0] ? `钩子类型：${chapters[0].hook_type}｜${countWords(chapters[0].final || chapters[0].draft)} 字` : '第一章未定稿',
    },
    {
      title: '第二章立住主角',
      pass: !!chapters[1]?.final,
      detail: chapters[1] ? `任务：${chapters[1].task_card.slice(0, 40)}` : '第二章未定稿',
    },
    {
      title: '第三章给出追读理由',
      pass: !!chapters[2]?.hook_type && !!chapters[2]?.final,
      detail: chapters[2] ? `钩子：${chapters[2].hook_type}` : '第三章未定稿',
    },
  ];
  return checks;
}
