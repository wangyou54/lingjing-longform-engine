/**
 * 断更急救的类型与等级标签。
 *
 * 不引用数据库，客户端组件可以直接 import；诊断逻辑在 lib/rescue.ts（服务端）。
 */

export interface StallState {
  /** 距最后一次正文变动多少天 */
  daysSince: number;
  /** 0 正常 / 1 提醒(3天) / 2 警告(7天) / 3 危险(14天) */
  level: 0 | 1 | 2 | 3;
  lastUpdateAt: string | null;
  lastFinalIdx: number | null;
  /** 有草稿但没定稿的章节 */
  openDrafts: { id: number; idx: number; title: string; chars: number }[];
  /** 有计划但还没写正文的章节（按序，只取最近 3 章） */
  outlineOnly: { id: number; idx: number; title: string; hasTaskCard: boolean }[];
  /** 下一章目标 */
  nextTarget: { id: number; idx: number; title: string; hasOutline: boolean; hasTaskCard: boolean } | null;
  pendingForeshadow: number;
  pendingSummaries: number;
  chapterCount: number;
  finalCount: number;
  totalWords: number;
  /** 断点位置描述，直接展示给用户 */
  stallPoint: string;
}

export const STALL_LEVEL_LABEL: Record<StallState['level'], string> = {
  0: '节奏正常',
  1: '三天未更新',
  2: '一周未更新',
  3: '两周未更新',
};

export interface RescuePlan {
  key: 'minimal' | 'outline_lite' | 'replan';
  title: string;
  desc: string;
  steps: string[];
  /** 预计耗时（分钟，人工 + AI 协作的粗估） */
  estMinutes: number;
  /** 预计消耗积分；0 表示纯手动、不扣费 */
  estPoints: number;
  /** 是否会扩大创作范围——急救方案一律为 false，只有 replan 会提示后续需要重新确认 */
  expandsScope: boolean;
  /** 建议先做这个 */
  recommended: boolean;
}

export interface MicroTask {
  key: string;
  words: 300 | 800 | 1500;
  title: string;
  prompt: string;
  estPoints: number;
  /** 适合卡在什么状态时用 */
  when: string;
}
