// 灵境星系的数据层：六大能力域 = 六颗行星，每颗行星的卫星 = 该域的功能点。
// 只放数据与配色，不含任何渲染与交互逻辑（见 SolarSystem.tsx）。
// 文案均取自产品真实能力，不夸大：分层记忆、整章流式、卷级审查、
// 创作工具箱、热榜风向（15 平台 93 榜）、技能广场与文风蒸馏。

export type Moon = {
  /** lucide 图标名，渲染端通过 ICONS 表解析 */
  icon: string;
  title: string;
  desc: string;
};

export type Planet = {
  id: string;
  name: string;
  en: string;
  /** 主色（球体亮面） */
  color: string;
  /** 暗面（背阳侧） */
  dark: string;
  /** 光晕（rgba） */
  glow: string;
  /** 球体基准直径 px */
  size: number;
  /** 轨道序号 0-5，0 最靠恒星 */
  orbit: number;
  /** 角速度 rad/s，按轨道半径递减（开普勒式） */
  speed: number;
  /** 初始相位角 rad */
  phase: number;
  /** 类土星环 */
  ring?: boolean;
  tagline: string;
  stat: { value: number; suffix: string; label: string };
  moons: Moon[];
};

export const PLANETS: Planet[] = [
  {
    id: 'memory',
    name: '记忆星',
    en: 'Memory',
    color: '#6fbfa0',
    dark: '#16352a',
    glow: 'rgba(111, 191, 160, .5)',
    size: 20,
    orbit: 0,
    speed: 0.42,
    phase: 0.7,
    tagline: '整座星系围绕它运转。人物、世界观、时间线与伏笔住进外置记忆库，写前按需检索，写后自动回写——写到第五十章的夜里也不崩。',
    stat: { value: 4, suffix: ' 层', label: '段 · 卷 · 全书 · 事实台账' },
    moons: [
      { icon: 'Database', title: '分层记忆', desc: '段 / 卷 / 全书 / 事实台账四层外置记忆，百万字按需取用。' },
      { icon: 'Search', title: '写前检索', desc: '只把本章出场人物、相关规则、临近伏笔与近三章摘要拼进提示词。' },
      { icon: 'Repeat2', title: '自动回写', desc: '章节摘要固定四字段，确认后分发到人物档案与时间线。' },
      { icon: 'GitBranch', title: '冲突检测', desc: '新增设定先与既有记忆比对，矛盾当场标记，不埋雷。' },
    ],
  },
  {
    id: 'chapter',
    name: '章节星',
    en: 'Chapter',
    color: '#e2c07f',
    dark: '#3a2f14',
    glow: 'rgba(226, 192, 127, .5)',
    size: 24,
    orbit: 1,
    speed: 0.24,
    phase: 2.4,
    tagline: '一次一整章，而不是一句一句挤。按任务卡与记忆包流式生成整章；批量排程的章节在服务端排队，重启后从断点继续。',
    stat: { value: 1, suffix: ' 章', label: '一次生成 · 可中断 · 自动退款' },
    moons: [
      { icon: 'Zap', title: '整章流式', desc: '按任务卡与记忆包一次生成整章，逐字流式返回。' },
      { icon: 'ListChecks', title: '批量续跑', desc: '一次排定多章，服务端顺序执行，断点续跑不丢进度。' },
      { icon: 'Clock3', title: '可中断退款', desc: '随时中断，已写部分保留为草稿；失败按实际用量退回积分。' },
      { icon: 'Layers', title: '提示词组装', desc: '大纲、记忆、前文与任务卡四块自动拼装成提示词。' },
    ],
  },
  {
    id: 'review',
    name: '审查星',
    en: 'Review',
    color: '#e08a6a',
    dark: '#3c1f16',
    glow: 'rgba(224, 138, 106, .5)',
    size: 22,
    orbit: 2,
    speed: 0.17,
    phase: 4.6,
    tagline: 'AI 写完，先过护盾再见你。整卷正文连同五类记忆文件全量审查；行为准则写进人设卡，违反即标记打回，不与作者商量。',
    stat: { value: 6, suffix: ' 项', label: '卷级一致性审查清单' },
    moons: [
      { icon: 'ShieldCheck', title: '卷级审查', desc: '整卷正文连同五类记忆文件全量喂入，按清单输出疑似问题。' },
      { icon: 'Fingerprint', title: '硬约束拦截', desc: '行为准则、说话习惯写进人设卡，违反即标记打回。' },
      { icon: 'Activity', title: '节奏体检', desc: '连续三章日常、五章无小高潮直接提醒，钩子健康可见。' },
      { icon: 'Check', title: '通病防控', desc: '常见网文通病内置为技能，生成前注入、生成后校验。' },
    ],
  },
  {
    id: 'studio',
    name: '工坊星',
    en: 'Studio',
    color: '#b39ce0',
    dark: '#241d38',
    glow: 'rgba(179, 156, 224, .5)',
    size: 26,
    orbit: 3,
    speed: 0.13,
    phase: 1.2,
    tagline: '灵感不是等来的，是造出来的。脑洞、书名、黄金开篇、封面候选与对标拆解，点开即用，产出自动落进作品资产。',
    stat: { value: 7, suffix: ' 类工具', label: '点开即用 · 产出落库' },
    moons: [
      { icon: 'Wand2', title: '创作工具箱', desc: '脑洞、名字、书名、简介，每个工具点开即用、一次多版。' },
      { icon: 'BookOpen', title: '黄金开篇', desc: '按钩子密度生成开篇候选，前三章留住读者。' },
      { icon: 'Palette', title: '封面候选', desc: '文生图封面一次多版，按清晰度分档出图。' },
      { icon: 'Layers', title: '对标拆解', desc: '投喂对标作品，拆解结构与节奏为可复用任务卡。' },
    ],
  },
  {
    id: 'insight',
    name: '洞察星',
    en: 'Insight',
    color: '#8fb7e0',
    dark: '#16263c',
    glow: 'rgba(143, 183, 224, .5)',
    size: 30,
    orbit: 4,
    speed: 0.105,
    phase: 3.6,
    tagline: '让市场的风，吹进你的选题。15 家平台、93 个榜单的规则引擎在本地安全抓取解析；一键导入榜单，生成解读与选题。',
    stat: { value: 93, suffix: ' 榜', label: '15 家平台 · 规则驱动抓取' },
    moons: [
      { icon: 'TrendingUp', title: '热榜风向', desc: '规则驱动的榜单引擎，本地安全抓取与解析，6 小时一轮对比走势。' },
      { icon: 'Sparkles', title: '榜单解读', desc: '一键把榜单导入解读库，生成题材风向与元素命中分析。' },
      { icon: 'Lightbulb', title: '选题生成', desc: '从榜单与解读里生成可写选题，直接进入选题池。' },
      { icon: 'BarChart3', title: '数据洞察', desc: '网文元素词表命中统计，题材走势可画折线。' },
    ],
  },
  {
    id: 'skills',
    name: '技能星',
    en: 'Skills',
    color: '#c9ccd4',
    dark: '#2a2c33',
    glow: 'rgba(201, 204, 212, .45)',
    size: 34,
    orbit: 5,
    speed: 0.088,
    phase: 5.5,
    ring: true,
    tagline: '方法论可打包，可复用，可共享。把创作方法论打包成技能注入生成流程；文风从你的正文里蒸馏成可解释画像。',
    stat: { value: 4, suffix: ' 项', label: '广场 · 上传 · 蒸馏 · 多智能体' },
    moons: [
      { icon: 'Store', title: '技能广场', desc: '内置通病防控技能即插即用，也可浏览他人共享的技能包。' },
      { icon: 'Upload', title: '上传审核', desc: '把方法论打包成技能上传，先审后发，质量有人把关。' },
      { icon: 'Fingerprint', title: '文风蒸馏', desc: '从你的正文提取句长、对白比例与用词偏好，生成可解释画像。' },
      { icon: 'Users', title: '多智能体', desc: '按创作流程自定义部门与智能体，任务自动流转到审校。' },
    ],
  },
];

/** 轨道压扁系数：椭圆的短轴比例，制造俯视透视 */
export const ORBIT_SQUASH = 0.38;

/** 每颗行星的轨道半径系数（0.30 → 1.0，乘以场景基准半径） */
export const orbitFactor = (k: number) => 0.3 + k * 0.14;
