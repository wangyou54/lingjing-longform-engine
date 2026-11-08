/**
 * 写作内动作的方向选项。
 *
 * 组件只传方向 key，具体提示词由服务端在这里统一拼装，
 * 避免把提示词散落在组件里。本文件不依赖数据库，前后端都可引用。
 */

export interface WritingDirection {
  key: string;
  label: string;
  /** 服务端拼进提示词的约束；组件不展示这段文字 */
  rule: string;
}

export const POLISH_DIRECTIONS: WritingDirection[] = [
  {
    key: 'vivid',
    label: '更有画面感',
    rule: '补足可视化的场景、动作与感官细节，让读者能“看见”这一场；不新增未登记的设定。',
  },
  {
    key: 'tighten',
    label: '收紧节奏',
    rule: '删掉拖沓铺垫与重复解释，提高信息密度；不删情节点与关键对白。',
  },
  {
    key: 'colloquial',
    label: '口语化',
    rule: '把书面化、解释性的表达改成自然口语，对白更像真人说话。',
  },
  {
    key: 'dedupe',
    label: '去掉重复句',
    rule: '删除同义重复、反复强调同一情绪的句子；只保留必要信息。',
  },
  {
    key: 'restrained',
    label: '更克制',
    rule: '减少直白情绪与形容词，用动作、停顿和留白表达情绪。',
  },
  {
    key: 'refine',
    label: '逐句精修',
    rule: '逐句打磨用词与句式，消除病句、歧义与翻译腔；原意、情节与信息完全不变。',
  },
];

export const CONTINUE_DIRECTIONS: WritingDirection[] = [
  { key: 'advance', label: '推进剧情', rule: '让事件明确向前推进一步，出现新的行动或决定。' },
  { key: 'close', label: '收束本段', rule: '把当前这一段冲突或情绪收住，落到一个阶段性结果上。' },
  { key: 'dialogue', label: '补对话', rule: '以对话推进，带出人物态度差异；对白符合人物说话习惯。' },
  { key: 'conflict', label: '制造冲突', rule: '引入一个新的阻力或分歧，让场面产生张力。' },
  { key: 'atmosphere', label: '氛围过渡', rule: '用环境与感官细节完成场景过渡，信息量不空转。' },
  { key: 'hook', label: '留钩子', rule: '结尾留一个能继续写下去的细小钩子。' },
];

export const CONTINUE_WORD_OPTIONS = [200, 300, 400, 600, 800] as const;

function pickRules(directions: WritingDirection[], keys?: string[]) {
  if (!keys?.length) return '';
  const picked = directions.filter((d) => keys.includes(d.key));
  if (!picked.length) return '';
  return picked.map((d, i) => `${i + 1}. ${d.rule}`).join('\n');
}

/** 润色/精修方向 → 提示词约束 */
export function polishDirectionRules(keys?: string[]) {
  return pickRules(POLISH_DIRECTIONS, keys);
}

/** 续写走向 → 提示词约束 */
export function continueDirectionRules(keys?: string[]) {
  return pickRules(CONTINUE_DIRECTIONS, keys);
}
