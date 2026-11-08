export type ChatIntent = 'chat' | 'request' | 'revise' | 'continue' | 'setup' | 'plan';

/**
 * 对话即创作的输入上限。
 * 只用于拦截「误把整本书粘进对话框」这类极端请求，不再按 800 字截断正常指令；
 * 前后端共用同一个数，避免出现「能输入但提交报错」或「静默截断」。
 */
export const CHAT_INPUT_MAX = 8000;

/** 超长输入的统一提示；空内容由各调用方单独处理 */
export function overChatInputLimit(text: string): string | null {
  return text.length > CHAT_INPUT_MAX ? `单条指令最多 ${CHAT_INPUT_MAX} 字，请分段发送` : null;
}

/** 对话里可直接产出的四类设定，落库动作与「设定构建」完全一致 */
export type SetupTarget = 'outline' | 'world' | 'characters' | 'power';

export const SETUP_TARGETS: { value: SetupTarget; label: string; hint: string }[] = [
  { value: 'outline', label: '大纲', hint: '生成一卷可执行的卷纲，采纳后写入卷' },
  { value: 'world', label: '世界观', hint: '生成可判定的世界规则，采纳后写入规则库' },
  { value: 'characters', label: '人物', hint: '生成人物卡，采纳后写入人物档案' },
  { value: 'power', label: '力量体系', hint: '生成境界与代价，采纳后写入力量体系' },
];

export const SETUP_TARGET_LABEL: Record<SetupTarget, string> = {
  outline: '大纲',
  world: '世界观',
  characters: '人物',
  power: '力量体系',
};

/** 生成逻辑与「设定构建」共用，只是把 PrepKind 映射过去 */
export const SETUP_TARGET_KIND: Record<SetupTarget, 'volume' | 'world' | 'characters' | 'power'> = {
  outline: 'volume',
  world: 'world',
  characters: 'characters',
  power: 'power',
};

const SETUP_KEYWORDS: { target: SetupTarget; words: { word: string; weight: number }[] }[] = [
  {
    target: 'outline',
    words: [
      { word: '大纲', weight: 2 },
      { word: '卷纲', weight: 3 },
      { word: '分卷', weight: 2 },
      { word: '章节规划', weight: 3 },
      { word: '拆章', weight: 3 },
      { word: '目录', weight: 1 },
    ],
  },
  {
    target: 'world',
    words: [
      { word: '世界观', weight: 3 },
      { word: '世界规则', weight: 3 },
      { word: '规则库', weight: 2 },
      { word: '背景设定', weight: 2 },
      { word: '设定', weight: 1 },
    ],
  },
  {
    target: 'characters',
    words: [
      { word: '人物卡', weight: 3 },
      { word: '人物设定', weight: 3 },
      { word: '人设', weight: 2 },
      { word: '角色', weight: 1 },
      { word: '人物', weight: 1 },
    ],
  },
  {
    target: 'power',
    words: [
      { word: '力量体系', weight: 3 },
      { word: '境界体系', weight: 3 },
      { word: '修炼体系', weight: 3 },
      { word: '境界', weight: 2 },
      { word: '修为', weight: 1 },
      { word: '等级体系', weight: 2 },
    ],
  },
];

/**
 * 从作者的话里识别要搭哪类设定。
 * 只做确定性的关键词打分，不额外调用模型：命中越多、越具体的目标胜出；都没有则返回 null。
 */
export function detectSetupTarget(text: string): SetupTarget | null {
  const t = (text || '').trim();
  if (!t) return null;
  let best: { target: SetupTarget; score: number } | null = null;
  for (const group of SETUP_KEYWORDS) {
    let score = 0;
    for (const { word, weight } of group.words) {
      if (t.includes(word)) score += weight;
    }
    if (score > 0 && (!best || score > best.score)) best = { target: group.target, score };
  }
  return best?.target ?? null;
}

/**
 * 把对话草案的一条映射成保存动作的入参。
 * 映射规则与「设定构建」一致：字段缺失就明确报错，不做静默兜底。
 */
export function setupItemPayload(
  target: SetupTarget,
  raw: unknown
): { ok: true; value: Record<string, unknown> } | { ok: false; error: string } {
  const item = (raw || {}) as Record<string, any>;
  if (target === 'world') {
    const name = String(item.name || '').trim();
    const content = String(item.content || '').trim();
    if (!name || !content) return { ok: false, error: '有一条规则缺少名称或内容' };
    return {
      ok: true,
      value: {
        name: name.slice(0, 40),
        category: String(item.category || '其他').slice(0, 20),
        content: content.slice(0, 2000),
        rule_type: item.strength === 'fixed' ? 'fixed' : item.strength === 'blank' ? 'blank' : 'soft',
      },
    };
  }
  if (target === 'characters') {
    const name = String(item.name || '').trim();
    if (!name) return { ok: false, error: '有一张人物卡缺少姓名' };
    return {
      ok: true,
      value: {
        name: name.slice(0, 40),
        tier: item.tier === 'lead' ? 'lead' : item.tier === 'support' ? 'support' : 'extra',
        archetype: String(item.archetype || '').slice(0, 80),
        profile: item.profile || {},
        first_chapter: Number(item.first_chapter) || 0,
      },
    };
  }
  if (target === 'power') {
    const tiers = Array.isArray(item.tiers) ? item.tiers : [];
    if (!item.name || !tiers.length) return { ok: false, error: '力量体系缺少名称或层级' };
    return {
      ok: true,
      value: { name: String(item.name).slice(0, 60), tiers },
    };
  }
  const title = String(item.title || '').trim();
  if (!title) return { ok: false, error: '卷纲缺少卷名' };
  return {
    ok: true,
    value: {
      title: title.slice(0, 60),
      start_state: String(item.start_state || '').slice(0, 800),
      core_conflict: String(item.core_conflict || '').slice(0, 800),
      end_state: String(item.end_state || '').slice(0, 800),
      main_events: String(item.main_events || '').slice(0, 1200),
      key_characters: String(item.key_characters || '').slice(0, 500),
      hook: String(item.hook || '').slice(0, 500),
      target_words: Number(item.target_words) || 0,
    },
  };
}

export interface ChatLocus {
  chapter_id: number;
  chapter_idx: number;
  paragraph_index: number;
  quote: string;
}

/** 段落编号口径与批注、编辑器一致：以空行为界 */
export function paragraphIndexAt(text: string, pos: number) {
  return Math.max(0, text.slice(0, Math.max(0, pos)).split(/\n{2,}/).length - 1);
}

/** 按段落号取「该段末尾」的字符偏移，用于插入到定位段之后 */
export function paragraphEndOffset(text: string, index: number) {
  if (index < 0) return text.length;
  const re = /\n{2,}/g;
  let count = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (count === index) return m.index + m[0].length;
    count++;
  }
  return text.length;
}

/** 把 AI 返回的段落号换算成编辑器里的插入位置；章节与正文不一致时回退到末尾 */
export function insertionOffsetForLocus(body: string, locus: ChatLocus | null | undefined) {
  if (!locus) return body.length;
  return paragraphEndOffset(body, locus.paragraph_index);
}

export const INTENT_LABEL: Record<ChatIntent, string> = {
  chat: '闲聊',
  request: '提要求',
  revise: '改稿',
  continue: '续写',
  setup: '搭设定',
  plan: '全书规划',
};

export const INTENT_DESC: Record<ChatIntent, string> = {
  chat: '只讨论，不改任何文件',
  request: '改设定、角色档案或章节任务卡',
  revise: '润色、扩写、缩写、改写选中段落',
  continue: '从当前位置往下续写一段',
  setup: '生成大纲/世界观/人物/力量体系草案，确认后才写入',
  plan: '从一句需求生成 300+ 章全书规划：分卷逐卷拆章，后台续跑，确认后才写入',
};
