import { getDb } from './db';

/**
 * 读者模拟器（方案 6.42.4）。
 *
 * 只模拟「阅读偏好」，不生成新人物、不产生人物卡。
 * 所有结论都是**规则统计 + 原文证据**，界面上必须标注「模型反馈，不代表真实读者数据」。
 * 零模型成本：可以在章节保存后随时跑。
 */

export type PersonaKey = 'fast' | 'lore' | 'plot' | 'emotion' | 'serial';

export interface PersonaDef {
  key: PersonaKey;
  label: string;
  focus: string;
  output: string;
}

export const PERSONAS: PersonaDef[] = [
  { key: 'fast', label: '快速阅读型', focus: '开篇速度、冲突、章末钩子', output: '可能跳读/弃读的位置' },
  { key: 'lore', label: '设定党', focus: '世界规则、术语、因果与前后设定', output: '设定疑点与解释过量位置' },
  { key: 'plot', label: '剧情党', focus: '主线推进、目标、反转与回收', output: '有效剧情与无效段落' },
  { key: 'emotion', label: '情绪党', focus: '情绪铺垫、释放、共鸣与对白', output: '情绪曲线与断点' },
  { key: 'serial', label: '连载读者', focus: '更新节奏、章节长度、追更动力', output: '下一章期待点与连载风险' },
];

export interface FeedbackPoint {
  kind: 'good' | 'risk';
  text: string;
  /** 原文证据（截断到 40 字），没有具体位置时为空 */
  evidence: string;
  /** 在正文中的大致位置（字符偏移），用于跳到那一段 */
  offset?: number;
}

export interface PersonaFeedback {
  persona: PersonaKey;
  label: string;
  /** 0–100，仅用于排序与趋势，不当「总分」展示 */
  score: number;
  headline: string;
  points: FeedbackPoint[];
}

export interface ChapterSimulation {
  chapterId: number;
  chapterIdx: number;
  chapterTitle: string;
  words: number;
  hookType: string;
  feedback: PersonaFeedback[];
  /** 跨视角共识问题：两条以上视角都提到的，优先改这个 */
  consensus: string[];
  note: string;
}

const EMOTION_WORDS = ['怒', '惊', '喜', '悲', '惧', '痛', '颤', '冷笑', '咬牙', '喘', '哽', '颤声', '沉默', '发抖', '红着眼', '笑', '哭'];
const ACTION_WORDS = ['冲', '拔刀', '挥', '砸', '踢', '撞', '劈', '闪', '退', '扑', '抓住', '放开', '转身', '扑向', '按住'];
const EXPLAIN_MARKERS = ['原来', '因为', '由于', '所谓', '据说', '相传', '事实上', '也就是说', '这意味着', '换言之'];
const TURN_WORDS = ['却', '但', '然而', '没想到', '忽然', '突然', '不料', '谁知', '偏偏', '结果'];
const FILLER_WORDS = ['仿佛', '似乎', '好像', '不禁', '不由得', '缓缓', '淡淡', '微微'];

function splitParagraphs(text: string): { text: string; offset: number }[] {
  const out: { text: string; offset: number }[] = [];
  let offset = 0;
  for (const raw of text.split(/\n+/)) {
    const t = raw.trim();
    if (t) out.push({ text: t, offset });
    offset += raw.length + 1;
  }
  return out;
}

function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[。！？!?…])/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function countHits(text: string, words: string[]): number {
  let n = 0;
  for (const w of words) n += text.split(w).length - 1;
  return n;
}

function dialogueRatio(text: string): number {
  const lines = text.split(/\n+/).filter(Boolean);
  if (!lines.length) return 0;
  const withQuote = lines.filter((l) => /[「“"']/.test(l)).length;
  return withQuote / lines.length;
}

function clip(s: string, n = 40): string {
  return s.length <= n ? s : `${s.slice(0, n)}…`;
}

/**
 * 对单章做多视角模拟。text 为空时返回空结论而不是给 0 分——
 * 「没写」和「写得差」必须区分开。
 */
export function simulateText(text: string, opts: { hookType?: string; chapterWords?: number } = {}): { feedback: PersonaFeedback[]; consensus: string[]; words: number } {
  const body = (text || '').trim();
  const words = body.length;
  if (!body) {
    return {
      words: 0,
      feedback: PERSONAS.map((p) => ({
        persona: p.key,
        label: p.label,
        score: 0,
        headline: '还没有正文，无法模拟',
        points: [],
      })),
      consensus: [],
    };
  }

  const paras = splitParagraphs(body);
  const sentences = splitSentences(body);
  const opening = body.slice(0, 300);
  const ending = body.slice(-200);
  const emotion = countHits(body, EMOTION_WORDS);
  const explain = countHits(body, EXPLAIN_MARKERS);
  const turns = countHits(body, TURN_WORDS);
  const filler = countHits(body, FILLER_WORDS);
  const dialog = dialogueRatio(body);
  const avgPara = paras.length ? Math.round(words / paras.length) : words;
  const longParas = paras.filter((p) => p.text.length > 220);

  const feedback: PersonaFeedback[] = [];

  // ── 快速阅读型：开篇 300 字有没有事发生、章末有没有钩子
  {
    const openAction = countHits(opening, ACTION_WORDS);
    const openDialog = /[「“"]/.test(opening);
    const points: FeedbackPoint[] = [];
    if (openAction === 0 && !openDialog) {
      points.push({
        kind: 'risk',
        text: '开篇 300 字没有动作也没有对话，快速阅读型读者很可能在这里划走',
        evidence: clip(opening),
        offset: 0,
      });
    } else {
      points.push({ kind: 'good', text: '开篇就有动作或对话，进入速度可以', evidence: clip(opening, 30), offset: 0 });
    }
    if (longParas.length) {
      points.push({
        kind: 'risk',
        text: `有 ${longParas.length} 段超过 220 字，手机上会变成一整屏文字，是最常见的跳读点`,
        evidence: clip(longParas[0].text),
        offset: longParas[0].offset,
      });
    }
    if (!opts.hookType) {
      points.push({ kind: 'risk', text: '这一章没设置章末钩子类型，追更读者缺少「下一章要看什么」', evidence: clip(ending) });
    } else {
      points.push({ kind: 'good', text: `章末钩子类型：${opts.hookType}`, evidence: clip(ending, 30) });
    }
    const score = Math.max(20, 85 - (openAction === 0 && !openDialog ? 25 : 0) - longParas.length * 6 - (opts.hookType ? 0 : 10));
    feedback.push({
      persona: 'fast',
      label: '快速阅读型',
      score,
      headline: openAction === 0 && !openDialog ? '开篇偏慢，容易被划走' : '节奏能撑住第一屏',
      points,
    });
  }

  // ── 设定党：术语与解释
  {
    const points: FeedbackPoint[] = [];
    // 「解释以动」：一句话里带解释类连接词且长度偏大，读起来就是设定说明而不是情节
    const dullSentences = sentences.filter((s) => s.length > 24 && countHits(s, EXPLAIN_MARKERS) > 0);
    if (dullSentences.length) {
      points.push({
        kind: 'risk',
        text: `有 ${dullSentences.length} 处「先解释再推进」的长句，设定党会觉得罗嗦、其他读者会直接跳过`,
        evidence: clip(dullSentences[0]),
        offset: body.indexOf(dullSentences[0]),
      });
    }
    if (explain === 0) points.push({ kind: 'good', text: '没有大段设定说明，规则靠情节带出', evidence: '' });
    const score = Math.max(25, 88 - dullSentences.length * 8 - Math.max(0, explain - 2) * 3);
    feedback.push({
      persona: 'lore',
      label: '设定党',
      score,
      headline: dullSentences.length ? '解释段偏多' : '设定靠情节带出，读起来不费劲',
      points,
    });
  }

  // ── 剧情党：有效推进
  {
    const points: FeedbackPoint[] = [];
    const turnSentence = sentences.find((s) => countHits(s, TURN_WORDS) > 0);
    if (turns === 0) {
      points.push({ kind: 'risk', text: '全章没有转折词驱动的情节变化，剧情党会觉得「这一章没发生什么」', evidence: clip(ending) });
    } else {
      points.push({ kind: 'good', text: `出现 ${turns} 处转折，情节有推进`, evidence: clip(turnSentence || '', 30), offset: turnSentence ? body.indexOf(turnSentence) : undefined });
    }
    const fillerRate = words ? (filler / words) * 1000 : 0;
    if (fillerRate > 8) {
      points.push({ kind: 'risk', text: `虚词密度偏高（约 ${fillerRate.toFixed(1)}/千字），有凑字感`, evidence: '' });
    }
    const score = Math.max(25, 80 + (turns ? 8 : -20) - Math.max(0, fillerRate - 8) * 2);
    feedback.push({
      persona: 'plot',
      label: '剧情党',
      score,
      headline: turns ? '主线有实际推进' : '缺少情节变化',
      points,
    });
  }

  // ── 情绪党：情绪密度与断点
  {
    const points: FeedbackPoint[] = [];
    const density = words ? (emotion / words) * 1000 : 0;
    if (density < 1.5) points.push({ kind: 'risk', text: `情绪词密度偏低（约 ${density.toFixed(1)}/千字），读起来会偏「说明书」`, evidence: clip(body.slice(0, 120)) });
    else points.push({ kind: 'good', text: `情绪词密度约 ${density.toFixed(1)}/千字，情绪有落点`, evidence: '' });

    // 情绪断点：连续 3 段以上没有任何情绪词，视为情绪掉线
    let run = 0;
    let breakAt: { text: string; offset: number } | null = null;
    for (const p of paras) {
      if (countHits(p.text, EMOTION_WORDS) === 0) {
        run += 1;
        if (run >= 3 && !breakAt) breakAt = p;
      } else run = 0;
    }
    if (breakAt) {
      points.push({ kind: 'risk', text: '有连续 3 段以上没有任何情绪落点，是常见的情绪断点', evidence: clip(breakAt.text), offset: breakAt.offset });
    }
    if (dialog < 0.15) points.push({ kind: 'risk', text: '对白占比很低，情绪党会觉得人物在「被叙述」而不是在说话', evidence: '' });
    const score = Math.max(25, 82 + Math.min(10, density * 2) - (breakAt ? 12 : 0) - (dialog < 0.15 ? 8 : 0));
    feedback.push({
      persona: 'emotion',
      label: '情绪党',
      score,
      headline: breakAt ? '中段情绪掉线' : '情绪线基本连贯',
      points,
    });
  }

  // ── 连载读者：字数与追更动力
  {
    const points: FeedbackPoint[] = [];
    const target = opts.chapterWords || 3000;
    if (words < target * 0.6) points.push({ kind: 'risk', text: `本章 ${words} 字，明显短于目标 ${target} 字，追更读者会觉得「没看够」`, evidence: '' });
    else if (words > target * 1.6) points.push({ kind: 'risk', text: `本章 ${words} 字，超出目标较多，手机阅读容易中途放弃`, evidence: '' });
    else points.push({ kind: 'good', text: `本章 ${words} 字，与目标 ${target} 字基本匹配`, evidence: '' });

    if (!opts.hookType) points.push({ kind: 'risk', text: '没有明确的下一章期待点，连载追更动力不足', evidence: clip(ending) });
    const avgParaRisk = avgPara > 150;
    if (avgParaRisk) points.push({ kind: 'risk', text: `平均段长 ${avgPara} 字，手机上偏长`, evidence: '' });
    const score = Math.max(25, 80 + (Math.abs(words - target) < target * 0.4 ? 10 : -12) + (opts.hookType ? 6 : -10));
    feedback.push({
      persona: 'serial',
      label: '连载读者',
      score,
      headline: opts.hookType ? '有追更钩子' : '缺少下一章期待点',
      points,
    });
  }

  // 共识问题：两条以上视角都标了 risk 的同类问题
  const riskTexts = feedback.flatMap((f) => f.points.filter((p) => p.kind === 'risk').map((p) => p.text));
  const groups: Record<string, RegExp> = {
    开篇太慢: /开篇/,
    段落过长: /段超过|平均段长/,
    缺章末钩子: /钩子|期待点/,
    解释过量: /解释/,
    情绪断点: /情绪/,
  };
  const consensus = Object.entries(groups)
    .filter(([, re]) => riskTexts.filter((t) => re.test(t)).length >= 2)
    .map(([k]) => k);

  return { feedback, consensus, words };
}

function chapterText(row: { final: string; draft: string }): string {
  return (row.final || '').trim() || (row.draft || '').trim();
}

export function simulateChapter(workId: number, chapterId: number): ChapterSimulation | { error: string } {
  const db = getDb();
  const row = db
    .prepare(`SELECT id, idx, title, draft, final, hook_type FROM chapters WHERE id = ? AND work_id = ?`)
    .get(chapterId, workId) as
    | { id: number; idx: number; title: string; draft: string; final: string; hook_type: string }
    | undefined;
  if (!row) return { error: '章节不存在' };
  const work = db.prepare(`SELECT chapter_words FROM works WHERE id = ?`).get(workId) as { chapter_words: number } | undefined;
  const text = chapterText(row);
  if (!text) return { error: '这一章还没有正文，先写一段再模拟' };

  const sim = simulateText(text, { hookType: row.hook_type, chapterWords: work?.chapter_words });
  return {
    chapterId: row.id,
    chapterIdx: row.idx,
    chapterTitle: row.title,
    words: sim.words,
    hookType: row.hook_type,
    feedback: sim.feedback,
    consensus: sim.consensus,
    note: '以上为模型按规则给出的阅读反馈，只作为修改建议，不代表真实读者数据。',
  };
}

/** 最近若干章的模拟概览：用来找「哪一章最可能掉读者」 */
export function simulateRecent(workId: number, limit = 3): ChapterSimulation[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT id FROM chapters WHERE work_id = ? AND COALESCE(NULLIF(final,''), draft) <> '' ORDER BY idx DESC LIMIT ?`
    )
    .all(workId, limit) as { id: number }[];
  return rows
    .map((r) => simulateChapter(workId, r.id))
    .filter((x): x is ChapterSimulation => !('error' in x))
    .sort((a, b) => a.chapterIdx - b.chapterIdx);
}
