/** 全书篇幅规划工具：纯函数，客户端与服务端均可使用 */

export interface BookPlanConfig {
  totalWords: number;
  chapterWords: number;
  totalChapters: number;
  chapterPerVolume: number;
  volumes: number;
}

export function clampNumber(n: number, min: number, max: number, fallback: number): number {
  const v = Number(n);
  if (!Number.isFinite(v)) return fallback;
  return Math.min(max, Math.max(min, v));
}

/** 按目标总字数与单章字数推算章节数、卷数与每卷章数 */
export function resolveBookPlan(totalWords: number, chapterWords: number): BookPlanConfig {
  const tw = clampNumber(totalWords, 10000, 3000000, 300000);
  const cw = clampNumber(chapterWords, 800, 12000, 3000);
  const totalChapters = Math.max(1, Math.ceil(tw / cw));
  // 单卷控制在 16—24 章，百万字作品约 15—20 卷
  let chapterPerVolume = 20;
  if (totalChapters <= 12) chapterPerVolume = totalChapters;
  else if (totalChapters <= 40) chapterPerVolume = 12;
  else if (totalChapters <= 80) chapterPerVolume = 16;
  const volumes = Math.max(1, Math.ceil(totalChapters / chapterPerVolume));
  // 实际分配后每卷章数，保证展示与写入的卷章规模一致
  const actualPerVolume = Math.ceil(totalChapters / volumes);
  return { totalWords: tw, chapterWords: cw, totalChapters, chapterPerVolume: actualPerVolume, volumes };
}

export function stageFor(idx: number, totalChapters: number) {
  const total = Math.max(1, totalChapters);
  const p = Math.min(1, Math.max(0, idx / total));
  if (p <= 0.08) return { key: 'opening', label: '开篇立局', guidance: '建立主角与核心困境，抛出第一条主线钩子；不得提前揭秘，不一次性倾倒设定。' };
  if (p <= 0.32) return { key: 'rise', label: '第一幕 · 入局与升级', guidance: '主角被迫进入主线，第一次付出代价；建立对手与规则边界，安排小高潮。' };
  if (p <= 0.55) return { key: 'twist', label: '第二幕前段 · 中段转折', guidance: '旧认知被推翻一次，同盟关系发生变化；回收早期伏笔的一条，同时埋下更深层矛盾。' };
  if (p <= 0.78) return { key: 'deep', label: '第二幕后段 · 深水区', guidance: '代价不可逆，主角做出第一次无法回头的选择；反派真实目的浮出水面，但真相仍不完整。' };
  if (p <= 0.92) return { key: 'climax', label: '第三幕 · 高潮', guidance: '主线冲突集中兑现，长线伏笔回收；主角必须在两个都不能失去的东西之间选择。' };
  return { key: 'ending', label: '收束', guidance: '完成人物弧线，给出代价与结果；只留下必要的余韵或下一部钩子，不再开新主线。' };
}

export interface PlannedVolume {
  idx: number;
  title: string;
  start_state: string;
  core_conflict: string;
  end_state: string;
  chapter_count: number;
  chapters?: { title: string; task_card: string }[];
}

export interface BookPlanDraft {
  mainline: {
    motivation: string;
    obstacle: string;
    goal: string;
    cost: string;
    growth: string;
    act1: string;
    act2: string;
    act3: string;
  };
  volumes: PlannedVolume[];
  notes?: string;
}

export function normalizeBookPlan(raw: any, config: BookPlanConfig): BookPlanDraft | null {
  if (!raw || typeof raw !== 'object') return null;
  const mainline = raw.mainline || {};
  const mainlineOut = {
    motivation: String(mainline.motivation || ''),
    obstacle: String(mainline.obstacle || ''),
    goal: String(mainline.goal || ''),
    cost: String(mainline.cost || ''),
    growth: String(mainline.growth || ''),
    act1: String(mainline.act1 || ''),
    act2: String(mainline.act2 || ''),
    act3: String(mainline.act3 || ''),
  };
  const rawVolumes = Array.isArray(raw.volumes) ? raw.volumes : [];
  let volumes: PlannedVolume[] = rawVolumes
    .slice(0, 36)
    .map((v: any, i: number) => ({
      idx: i + 1,
      title: String(v?.title || `第 ${i + 1} 卷`),
      start_state: String(v?.start_state || ''),
      core_conflict: String(v?.core_conflict || ''),
      end_state: String(v?.end_state || ''),
      chapter_count: clampNumber(v?.chapter_count, 1, 60, config.chapterPerVolume),
      chapters: Array.isArray(v?.chapters)
        ? v.chapters.slice(0, 60).map((c: any) => ({
            title: String(c?.title || ''),
            task_card: String(c?.task_card || ''),
          }))
        : undefined,
    }))
    .filter((v: { title: string }) => v.title.trim());
  if (!volumes.length) return null;
  // 按系统推算的卷数校准：AI 少给或多给时，补齐或合并
  if (volumes.length > config.volumes) volumes = volumes.slice(0, config.volumes);
  while (volumes.length < config.volumes) {
    const i = volumes.length + 1;
    volumes.push({
      idx: i,
      title: `第 ${i} 卷`,
      start_state: '承接上一卷结果，带着未解决的问题进入新局。',
      core_conflict: '本卷核心对抗升级，主角必须在两个选项之间取舍。',
      end_state: '主角付出新的代价，线索与人物关系向前推进。',
      chapter_count: 1,
    });
  }
  // AI 给出的卷章数之和正确时保留其分配，否则按总章数重新均衡分配
  const sum = volumes.reduce((s, v) => s + v.chapter_count, 0);
  if (sum !== config.totalChapters) {
    let remaining = config.totalChapters;
    for (let i = 0; i < volumes.length; i++) {
      const left = volumes.length - i;
      const ideal = Math.max(1, Math.min(60, Math.round(remaining / left)));
      volumes[i].chapter_count = Math.min(ideal, Math.max(1, remaining - (left - 1)));
      remaining -= volumes[i].chapter_count;
    }
  }
  return { mainline: mainlineOut, volumes, notes: String(raw.notes || '') };
}

export function rhythmFor(idxInVolume: number, countInVolume: number): '日常铺垫' | '推进' | '小高潮' | '过渡' {
  if (idxInVolume <= 2) return '日常铺垫';
  if (idxInVolume === countInVolume) return '小高潮';
  if (idxInVolume % 6 === 0) return '小高潮';
  if (idxInVolume % 4 === 0) return '过渡';
  return '推进';
}

export function taskTypeFor(idxInVolume: number): '推进' | '揭示' | '情绪' {
  if (idxInVolume % 7 === 0) return '揭示';
  if (idxInVolume % 8 === 0) return '情绪';
  return '推进';
}

export function hookTypeFor(idxInVolume: number, countInVolume: number): '悬念' | '反转' | '冲突' | '新信息' | '两难' {
  if (idxInVolume <= 3) return '悬念';
  if (idxInVolume >= countInVolume) return '两难';
  const cycle: ('悬念' | '反转' | '冲突' | '新信息' | '两难')[] = ['新信息', '冲突', '悬念', '反转', '两难'];
  return cycle[idxInVolume % cycle.length];
}

/** 中文可读的字数标签，例如 1000000 → 100 万 */
export function wordLabel(n: number): string {
  if (!n) return '0';
  if (n >= 10000) {
    const w = n / 10000;
    return `${Number(w.toFixed(w >= 100 ? 0 : 1))} 万`;
  }
  return n.toLocaleString('zh-CN');
}

export function planSummaryText(config: BookPlanConfig): string {
  return `目标 ${wordLabel(config.totalWords)}字 · 每章约 ${config.chapterWords} 字 · 预计 ${config.totalChapters} 章 / ${config.volumes} 卷 · 每卷约 ${config.chapterPerVolume} 章`;
}
