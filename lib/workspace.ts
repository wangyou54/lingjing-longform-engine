import { getDb } from './db';
import { MODEL_USABLE_SQL, MODEL_PICKER_ORDER_SQL } from './billing';
import { buildMemoryBundle, memoryStats } from './memory';
import { structuralIssues, rhythmHealth, pitfallState, goldenThree } from './checks';
import { writingStats } from './writing-stats';
import { detectMemoryConflicts } from './memory-conflicts';
import { getWorkActivities } from './activity';
import { listNotifications, unreadNotificationCount, type NotificationRow } from './notifications';
import { listSkills, type SkillRecord } from './skills';
import {
  ARC_SPAN,
  formatLayeredRecap,
  listArcSummaries,
  listCanonFacts,
  listMemoryGatePending,
  longformHealth,
  memoryBudget,
  pendingSegments,
} from './longform';
import {
  listStorylines,
  storylineDiagnostics,
  storylineStats,
  type StorylineDiagnostics,
  type StorylineStats,
} from './storyline';
import { emptyProgress, workProgress, type WorkProgress } from './progress';
import { listEntities } from './entities';
import { journeyState, type JourneyState } from './journey';
import { vaultState, type VaultState } from './foreshadow-vault';
import { listWriteIntents, type WriteIntent } from './write-intent';
import { emptyMapState, mapState, type MapState } from './map';
import type {
  AgentTask,
  AiDraft,
  Asset,
  ChapterAssignment,
  ChapterMeta,
  ChapterSummary,
  Character,
  CharacterState,
  ChatMessage,
  ChatSummary,
  CommentWithUser,
  ConsistencyReport,
  Continuation,
  Department,
  Feedback,
  Foreshadowing,
  Mainline,
  MemoryCandidate,
  ModelConfig,
  PowerSystem,
  StoryEntity,
  StorylineWithNodes,
  StyleSample,
  TaskPrice,
  TimelineEntry,
  Volume,
  Work,
  WorkActivity,
  WorkGroup,
  WorldRule,
} from './types';

export interface WorkMemberInfo {
  user_id: number;
  role: string;
  name: string;
  email: string;
  created_at: string;
  group_id?: number | null;
  scope_volumes?: string;
  scope_chapters?: string;
  style_profile_id?: number | null;
}

export interface WorkspaceData {
  work: Work;
  workOwner: { id: number; name: string; email: string } | null;
  workMembers: WorkMemberInfo[];
  /** 人类团队分组（与 AI 智能体部门分开） */
  workGroups: WorkGroup[];
  viewerId?: number;
  /** 当前用户上次选择的模型，用于统一模型选择器的默认值 */
  preferredModelId?: number | null;
  canManageMembers?: boolean;
  workRole?: 'owner' | 'editor' | 'reviewer' | 'viewer';
  mainline: Mainline | null;
  volumes: Volume[];
  chapters: ChapterMeta[];
  characters: Character[];
  rules: WorldRule[];
  power: PowerSystem | null;
  styles: StyleSample[];
  foreshadowings: Foreshadowing[];
  timeline: TimelineEntry[];
  characterStates: CharacterState[];
  summaries: (ChapterSummary & { chapter_idx: number; chapter_title: string })[];
  departments: Department[];
  skills: string[];
  /** 技能广场里可挂载的技能（团队页的技能市场用它渲染，不再读硬编码常量） */
  skillsPool: SkillRecord[];
  skillUsage: Record<string, number>;
  agentTasks: AgentTask[];
  assignments: ChapterAssignment[];
  /** 指派给当前用户的任务（含逾期标记），总览「协作待办」与协作 Tab 角标用 */
  myAssignments: (ChapterAssignment & { overdue: boolean })[];
  /** 当前用户的站内提醒（跨作品最近若干条） */
  notifications: NotificationRow[];
  /** 当前用户的未读提醒数 */
  unreadNotifications: number;
  /** 审阅批注：只读成员也能看，用于「谁提、改没改、是否解决」 */
  comments: CommentWithUser[];
  /** 成员可绑定的文风画像（只取 id 与名称，团队页下拉用） */
  styleProfiles: { id: number; name: string }[];
  activities: WorkActivity[];
  memoryCandidates: MemoryCandidate[];
  conflicts: ReturnType<typeof detectMemoryConflicts>;
  writingStats: ReturnType<typeof writingStats>;
  continuation: Continuation | null;
  assets: Asset[];
  feedback: Feedback[];
  reports: ConsistencyReport[];
  models: ModelConfig[];
  /** 封面生成用的图像模型（已启用、已定价），与文本模型分开 */
  imageModels: ModelConfig[];
  taskPrices: TaskPrice[];
  usage: any[];
  chat: ChatMessage[];
  /** 当前用户的滚动对话摘要：长对话只带摘要 + 最近几条，避免越聊越贵 */
  chatSummary: ChatSummary | null;
  /** 从对话另存的草稿，未应用前不写正文 */
  drafts: AiDraft[];
  issues: ReturnType<typeof structuralIssues>;
  rhythm: ReturnType<typeof rhythmHealth>;
  pitfalls: ReturnType<typeof pitfallState>;
  golden: ReturnType<typeof goldenThree>;
  /** 百万字长线体检：分层记忆覆盖率、逾期伏笔、失联人物等结构性缺口 */
  longform: ReturnType<typeof longformHealth>;
  /** 分层记忆明细：段落 / 卷 / 全书 / 事实台账，用于「长线」Tab 渲染 */
  longformLayers: {
    arcs: ReturnType<typeof listArcSummaries>;
    volumes: ReturnType<typeof listArcSummaries>;
    book: ReturnType<typeof listArcSummaries>[number] | null;
    facts: ReturnType<typeof listCanonFacts>;
    pending: ReturnType<typeof pendingSegments>;
    arcSpan: number;
    /** 自动记忆触顶后的待确认项与当前预算 */
    gate: {
      pending: ReturnType<typeof listMemoryGatePending>;
      budget: ReturnType<typeof memoryBudget>;
    };
    /** 下一章实际会用到的分层回放：覆盖区间与各层字数占比 */
    recap: ReturnType<typeof formatLayeredRecap>;
  };
  /** 故事线台账：主线/支线节点、完成率与规则诊断（纯规则计算，不消耗积分） */
  storyline: {
    rows: StorylineWithNodes[];
    stats: StorylineStats;
    diagnostics: StorylineDiagnostics;
  };
  /** 多层进度：全书/卷/章节阶段/伏笔/记忆/后台任务 */
  progress: WorkProgress;
  /** 慢速创作旅程：S0–S8 阶段闸门 + 黄金三章闸门（纯规则计算，不消耗积分） */
  journey: JourneyState;
  /** 伏笔保险箱：独立台账、风险、时间轴与写作前提醒 */
  vault: VaultState;
  /** 最近的 AI 写入记录（可撤销）：配合 WriteIntent 支持「刚采纳错了马上撤」 */
  writeIntents: WriteIntent[];
  /** 地图与势力：多层地图、地点/区域/路线、势力控制时间线与纯规则校验 */
  map: MapState;
  /** 地点 / 物品 / 组织档案：确认摘要后自动更新 */
  entities: StoryEntity[];
  memoryPreview: {
    chapter: ChapterMeta | null;
    stats: ReturnType<typeof memoryStats>;
    characters: string[];
    rules: number;
    foreshadowings: (Foreshadowing & { chapter_idx?: number })[];
    summaries: number;
  };
  stats: {
    totalWords: number;
    finalChapters: number;
    totalChapters: number;
    pendingForeshadow: number;
    unconfirmedSummaries: number;
  };
}

/**
 * 各 Tab 真正需要的派生数据。
 * 这些计算（冲突检测 / 写作统计 / 质量四件套 / 记忆包）原先无论切到哪个 Tab 都全量执行，
 * 而它们各自只被 1—2 个 Tab 消费，按 Tab 跳过可显著减少单次渲染的查询与计算量。
 */
type WorkspaceSection =
  | 'conflicts'
  | 'stats'
  | 'issues'
  | 'rhythm'
  | 'pitfalls'
  | 'golden'
  | 'preview'
  | 'chat'
  | 'usage'
  | 'skillspool'
  | 'longform'
  | 'storyline'
  | 'comments'
  | 'map';

const TAB_SECTIONS: Record<string, WorkspaceSection[]> = {
  overview: ['issues', 'pitfalls', 'preview', 'usage'],
  stats: ['stats'],
  outline: ['rhythm'],
  memory: ['conflicts', 'preview'],
  quality: ['issues', 'rhythm', 'pitfalls', 'golden'],
  publish: ['golden'],
  write: ['preview'],
  chat: ['preview', 'chat', 'skillspool'],
  team: ['preview', 'skillspool', 'comments'],
  toolbox: ['usage'],
  longform: ['longform'],
  storyline: ['storyline'],
  map: ['map'],
};

const ALL_SECTIONS: WorkspaceSection[] = [
  'conflicts',
  'stats',
  'issues',
  'rhythm',
  'pitfalls',
  'golden',
  'preview',
  'chat',
  'usage',
  'skillspool',
  'longform',
  'storyline',
  'comments',
  'map',
];

function sectionsFor(tab?: string): Set<WorkspaceSection> {
  // 未指定 tab、或 tab 不在映射表里（例如只读成员被回退到 overview），一律按全量计算，
  // 保证任何异常路由都不会因为缺少派生数据而渲染崩溃。
  if (!tab) return new Set(ALL_SECTIONS);
  const list = TAB_SECTIONS[tab];
  if (!list) return new Set(ALL_SECTIONS);
  return new Set(list);
}

/** 未计算时的安全空值：结构完整，避免消费方读到 undefined 而崩溃 */
const EMPTY_WRITING_STATS: ReturnType<typeof writingStats> = {
  totalWords: 0,
  finalWords: 0,
  draftWords: 0,
  totalChapters: 0,
  finalChapters: 0,
  avgWords: 0,
  versions: 0,
  todayWords: 0,
  weekWords: 0,
  bestDay: 0,
  streak: 0,
  activeDays: 0,
  days: [],
};

const EMPTY_RHYTHM: ReturnType<typeof rhythmHealth> = {
  dailyStreak: 0,
  climaxGap: 0,
  missingHooks: [],
  overdueHooks: [],
  volumeClimax: false,
  dialogueRatio: 0,
  sceneSwitchRate: 0,
  lowDialogue: [],
  highDialogue: [],
  rapidSwitch: [],
  issues: [],
};

const EMPTY_PITFALLS: ReturnType<typeof pitfallState> = {
  writePre: [],
  writePost: [],
  weekly: [],
  volume: [],
  priority: { red: [], yellow: [], green: [] },
};

const EMPTY_MEMORY_STATS: ReturnType<typeof memoryStats> = {
  files: 0,
  tokens: 0,
  characters: 0,
  rules: 0,
  foreshadowings: 0,
  summaries: 0,
  omitted: [],
  budget: { sections: [], totalChars: 0, totalTokens: 0, overBudget: false },
};

/** 长线体检 / 分层记忆未计算时的空值：结构完整，避免长线 Tab 读到 undefined */
const EMPTY_LONGFORM: ReturnType<typeof longformHealth> = {
  score: 0,
  issues: [],
  coverage: { totalChapters: 0, writtenChapters: 0, summarized: 0, arcSegments: 0, volumeSegments: 0, bookLevel: 0, canonFacts: 0, recallChars: 0 },
  progress: { targetChapters: 0, targetWords: 0, writtenWords: 0, percent: 0, volumes: 0 },
  overdue: [],
  coldCharacters: [],
  layers: [],
};

const EMPTY_STORYLINE: WorkspaceData['storyline'] = {
  rows: [],
  stats: { main: 0, sub: 0, nodes: 0, done: 0, open: 0, unreturned: 0, progress: 0 },
  diagnostics: { score: 100, issues: [] },
};

const EMPTY_VAULT: VaultState = {
  items: [],
  stats: { total: 0, candidate: 0, pending: 0, progress: 0, resolved: 0, paused: 0, void: 0, risk: 0, core: 0 },
  latestIdx: 0,
};

const EMPTY_LONGFORM_LAYERS: WorkspaceData['longformLayers'] = {
  arcs: [],
  volumes: [],
  book: null,
  facts: [],
  pending: [],
  arcSpan: ARC_SPAN,
  gate: { pending: [], budget: { enabled: true, singleLimit: 20, dailyLimit: 100, dailySpent: 0 } },
  recap: { text: '', parts: [], fromIdx: 0, toIdx: 0, counts: { arc: 0, volume: 0, book: 0, canon: 0 } },
};

export function loadWorkspace(workId: number, tab?: string, viewerId?: number): WorkspaceData {
  const db = getDb();
  const needs = sectionsFor(tab);
  const work = db.prepare(`SELECT * FROM works WHERE id = ?`).get(workId) as Work;
  if (!work) throw new Error('作品不存在');
  const mainline = (db.prepare(`SELECT * FROM mainlines WHERE work_id = ?`).get(workId) as Mainline) ?? null;
  const volumes = db.prepare(`SELECT * FROM volumes WHERE work_id = ? ORDER BY idx`).all(workId) as Volume[];
  // 只取元数据：正文（draft / final）需要时走 getChapterContentAction 单独读取。
  // 整书正文随列表下发的代价见 docs/update-plan-v2.md（实测单次切 Tab 传输 1.34MB）。
  const chapters = db
    .prepare(
      `SELECT id, work_id, volume_id, idx, title, task_card, task_type, rhythm,
              hook_type, hook_status, hook_due_idx, outline, word_count, status,
              created_at, updated_at,
              CASE WHEN TRIM(COALESCE(final, '')) <> '' OR TRIM(COALESCE(draft, '')) <> ''
                   THEN 1 ELSE 0 END AS has_body,
              LENGTH(TRIM(COALESCE(NULLIF(final, ''), draft, ''))) AS body_chars
       FROM chapters WHERE work_id = ? ORDER BY idx`
    )
    .all(workId) as ChapterMeta[];
  const characters = db.prepare(`SELECT * FROM characters WHERE work_id = ? ORDER BY CASE tier WHEN 'lead' THEN 0 WHEN 'support' THEN 1 ELSE 2 END, id`).all(workId) as Character[];
  const rules = db.prepare(`SELECT * FROM world_rules WHERE work_id = ? ORDER BY id`).all(workId) as WorldRule[];
  const power = (db.prepare(`SELECT * FROM power_system WHERE work_id = ?`).get(workId) as PowerSystem) ?? null;
  const styles = db.prepare(`SELECT * FROM style_samples WHERE work_id = ? ORDER BY id`).all(workId) as StyleSample[];
  const foreshadowings = db.prepare(`SELECT * FROM foreshadowings WHERE work_id = ? ORDER BY due_chapter`).all(workId) as Foreshadowing[];
  const timeline = db.prepare(`SELECT * FROM timeline WHERE work_id = ? ORDER BY chapter_idx, id`).all(workId) as TimelineEntry[];
  const characterStates = db
    .prepare(
      `SELECT cs.*, c.idx AS chapter_idx, c.title AS chapter_title
       FROM character_states cs LEFT JOIN chapters c ON c.id = cs.chapter_id
       WHERE cs.work_id = ? ORDER BY cs.id DESC`
    )
    .all(workId) as CharacterState[];
  const summaries = db
    .prepare(
      `SELECT s.*, c.idx AS chapter_idx, c.title AS chapter_title FROM summaries s
       JOIN chapters c ON c.id = s.chapter_id WHERE s.work_id = ? ORDER BY c.idx`
    )
    .all(workId) as (ChapterSummary & { chapter_idx: number; chapter_title: string })[];
  const departments = db.prepare(`SELECT * FROM departments WHERE work_id = ? ORDER BY sort, id`).all(workId) as Department[];
  const skillsPool = needs.has('skillspool') ? listSkills() : [];
  const workMembers = db
    .prepare(
      `SELECT m.user_id, m.role, m.created_at, m.group_id, m.scope_volumes, m.scope_chapters, m.style_profile_id,
              u.name, u.email
       FROM work_members m JOIN users u ON u.id = m.user_id
       WHERE m.work_id = ? ORDER BY m.id`
    )
    .all(workId) as WorkMemberInfo[];
  const workGroups = db.prepare(`SELECT * FROM work_groups WHERE work_id = ? ORDER BY sort, id`).all(workId) as WorkGroup[];
  const workOwner =
    (db.prepare(`SELECT id, name, email FROM users WHERE id = ?`).get(work.user_id) as {
      id: number;
      name: string;
      email: string;
    } | undefined) ?? null;
  const assignments = db
    .prepare(
      `SELECT a.*, u.name AS assignee_name, u.email AS assignee_email,
              c.idx AS chapter_idx, c.title AS chapter_title
       FROM chapter_assignments a
       JOIN users u ON u.id = a.assignee_id
       LEFT JOIN chapters c ON c.id = a.chapter_id
       WHERE a.work_id = ?
       ORDER BY CASE a.status WHEN 'todo' THEN 0 WHEN 'doing' THEN 1 WHEN 'review' THEN 2 WHEN 'approved' THEN 3 ELSE 4 END, a.id DESC`
    )
    .all(workId) as ChapterAssignment[];
  const comments = needs.has('comments')
    ? (db
        .prepare(
          `SELECT c.*, u.name AS user_name, u.email AS user_email
           FROM comments c JOIN users u ON u.id = c.user_id
           WHERE c.work_id = ?
           ORDER BY c.resolved ASC, c.id DESC LIMIT 200`
        )
        .all(workId) as CommentWithUser[])
    : [];
  const styleProfiles = needs.has('comments')
    ? (db
        .prepare(
          `SELECT id, name FROM style_profiles
           WHERE (owner_id = ? AND status IN ('draft','published'))
              OR (visibility = 'public' AND status = 'published')
           ORDER BY id DESC LIMIT 40`
        )
        .all(work.user_id) as { id: number; name: string }[])
    : [];
  const activities = getWorkActivities(workId, 40);
  // 我的待办只取本作品内指派给当前用户、且尚未有结论的任务；逾期用本地日期比较
  const now = new Date();
  const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const myAssignments = viewerId
    ? assignments
        .filter((a) => a.assignee_id === viewerId && a.status !== 'approved' && a.status !== 'done')
        .map((a) => ({ ...a, overdue: !!(a.due_date && a.due_date < todayStr) }))
    : [];
  // 提醒跨作品：总览卡与协作 Tab 角标共用同一份最近记录
  const notifications = viewerId ? listNotifications(viewerId, 12) : [];
  const unreadNotifications = viewerId ? unreadNotificationCount(viewerId) : 0;
  const memoryCandidates = db
    .prepare(
      `SELECT m.*, c.idx AS chapter_idx
       FROM memory_candidates m LEFT JOIN chapters c ON c.id = m.chapter_id
       WHERE m.work_id = ? AND m.status = 'pending' ORDER BY m.id DESC`
    )
    .all(workId) as MemoryCandidate[];
  const conflicts = needs.has('conflicts') ? detectMemoryConflicts(workId) : [];
  const writeStats = needs.has('stats') ? writingStats(workId) : EMPTY_WRITING_STATS;
  const agentTasks = db.prepare(`SELECT * FROM agent_tasks WHERE work_id = ? ORDER BY updated_at DESC`).all(workId) as AgentTask[];
  const continuation = (db.prepare(`SELECT * FROM continuations WHERE work_id = ?`).get(workId) as Continuation) ?? null;
  const assets = db.prepare(`SELECT * FROM assets WHERE work_id = ? ORDER BY id DESC`).all(workId) as Asset[];
  const feedback = db.prepare(`SELECT * FROM feedback WHERE work_id = ? ORDER BY id DESC LIMIT 50`).all(workId) as Feedback[];
  const skillUsage = Object.fromEntries(
    (
      db.prepare(`SELECT skill_key, COUNT(*) AS calls FROM skill_usage WHERE work_id = ? GROUP BY skill_key`).all(workId) as {
        skill_key: string;
        calls: number;
      }[]
    ).map((row) => [row.skill_key, row.calls])
  );
  const reports = db
    .prepare(`SELECT * FROM consistency_reports WHERE work_id = ? ORDER BY id DESC LIMIT 5`)
    .all(workId) as ConsistencyReport[];
  // 只下发模型的基础展示字段，API Key / API Base 不出服务端
  const models = (
    db
      .prepare(
        `SELECT id, provider, model_id, label, input_rate, output_rate, per1000, price_in, price_out, price_unit,
                kind, group_name, enabled, is_default, whitelist_only, notes, status,
                probe_status, probe_at, probe_error_code, probe_error
         FROM models WHERE kind = 'text' AND ${MODEL_USABLE_SQL} ORDER BY ${MODEL_PICKER_ORDER_SQL}`
      )
      .all() as any[]
  ).map((m) => ({ ...m, tier: 'unified', api_key: null, api_base: null })) as ModelConfig[];
  const imageModels = (
    db
      .prepare(
        `SELECT id, provider, model_id, label, input_rate, output_rate, per1000, price_in, price_out, price_unit,
                kind, group_name, enabled, is_default, whitelist_only, notes, status, image_tokens, image_tiers,
                probe_status, probe_at, probe_error_code, probe_error
         FROM models WHERE kind = 'image' AND ${MODEL_USABLE_SQL} ORDER BY ${MODEL_PICKER_ORDER_SQL}`
      )
      .all() as any[]
  ).map((m) => ({ ...m, tier: 'unified', api_key: null, api_base: null })) as ModelConfig[];
  const taskPrices = db.prepare(`SELECT * FROM task_prices WHERE enabled = 1 ORDER BY points DESC`).all() as TaskPrice[];
  // 聊天记录最长 80 条、用量日志只被总览与工具箱展示，按 Tab 取，避免每次切换都带上
  const usage = needs.has('usage')
    ? (db.prepare(`SELECT * FROM usage_logs WHERE work_id = ? ORDER BY id DESC LIMIT 10`).all(workId) as any[])
    : [];
  const chat = needs.has('chat')
    ? // 对话按用户隔离：只读本人的线程，其他协作者的记录留在库里但不展示。
      // 必须取「最近」80 条再正序排，避免聊过 80 条后新消息被截断。
      (db
        .prepare(
          `SELECT * FROM (SELECT * FROM chat_messages WHERE work_id = ? AND user_id = ? ORDER BY id DESC LIMIT 80) ORDER BY id ASC`
        )
        .all(workId, viewerId ?? -1) as ChatMessage[])
    : [];
  const chatSummary = needs.has('chat') && viewerId
    ? ((db
        .prepare(`SELECT * FROM chat_summaries WHERE work_id = ? AND user_id = ? ORDER BY id DESC LIMIT 1`)
        .get(workId, viewerId) as ChatSummary | undefined) ?? null)
    : null;
  const drafts = needs.has('chat') && viewerId
    ? (db
        .prepare(`SELECT * FROM ai_drafts WHERE work_id = ? AND status = 'draft' ORDER BY id DESC LIMIT 20`)
        .all(workId) as AiDraft[])
    : [];

  const nextChapter =
    chapters.find((c) => c.status !== 'final') ?? chapters[chapters.length - 1] ?? null;
  const memoryBundle = needs.has('preview') ? buildMemoryBundle(workId, nextChapter?.id ?? null) : null;
  const stats = memoryBundle ? memoryStats(memoryBundle) : EMPTY_MEMORY_STATS;
  const issues = needs.has('issues') ? structuralIssues(workId) : [];
  const rhythm = needs.has('rhythm') ? rhythmHealth(workId) : EMPTY_RHYTHM;
  const pitfalls = needs.has('pitfalls')
    ? pitfallState(workId, nextChapter?.id ?? null, nextChapter?.volume_id ?? null, memoryBundle ?? undefined)
    : EMPTY_PITFALLS;
  const golden = needs.has('golden') ? goldenThree(workId) : [];
  const longform = needs.has('longform') ? longformHealth(workId) : EMPTY_LONGFORM;
  const longformLayers = needs.has('longform')
    ? (() => {
        const rows = listArcSummaries(workId);
        const latestIdx = chapters.length ? chapters[chapters.length - 1].idx : 1;
        return {
          arcs: rows.filter((r) => r.level === 'arc'),
          volumes: rows.filter((r) => r.level === 'volume'),
          book: rows.find((r) => r.level === 'book') ?? null,
          facts: listCanonFacts(workId, 60),
          pending: pendingSegments(workId),
          arcSpan: ARC_SPAN,
          gate: {
            pending: listMemoryGatePending(workId),
            budget: memoryBudget(viewerId ?? work.user_id),
          },
          recap: formatLayeredRecap(workId, latestIdx + 1),
        };
      })()
    : EMPTY_LONGFORM_LAYERS;

  const storyline = needs.has('storyline')
    ? (() => {
        const rows = listStorylines(workId);
        return { rows, stats: storylineStats(rows), diagnostics: storylineDiagnostics(workId, rows) };
      })()
    : EMPTY_STORYLINE;

  const progress = needs.has('stats') ? workProgress(workId, storyline.rows) : emptyProgress();
  // 慢速创作旅程（方案 6.46/6.47）：查询都很轻（索引命中），固定计算，总览卡直接可用
  const journey = journeyState(workId);
  // 伏笔保险箱（方案 6.42.2 / 6.17.2）：规则计算风险与回收距离，不调用模型；
  // 只在会展示记忆/上下文的 Tab 读取，避免每个 Tab 多一次伏笔查询
  const vault = needs.has('chat') || needs.has('preview') ? vaultState(workId) : EMPTY_VAULT;
  // 写入记录只在对话 Tab 需要：展示最近 12 条并支持逐条撤销
  const writeIntents = needs.has('chat') ? listWriteIntents(workId, 12) : [];
  // 地点/物品档案只在需要上下文预览或记忆库时读取，避免每个 Tab 都多一次查询
  const entities = needs.has('preview') ? listEntities(workId) : [];
  // 地图与势力：只有地图 Tab 需要；纯规则校验，不调用模型
  const map = needs.has('map') ? mapState(workId) : emptyMapState();

  const totalWords = chapters.reduce((sum, c) => sum + (c.word_count || 0), 0);
  const finalChapters = chapters.filter((c) => c.status === 'final').length;
  const pendingForeshadow = foreshadowings.filter((f) => f.status === 'pending').length;
  const unconfirmed = chapters.filter(
    (c) => c.has_body && !summaries.some((s) => s.chapter_id === c.id && s.confirmed === 1)
  ).length;

  return {
    work,
    workOwner,
    workMembers,
    workGroups,
    viewerId,
    mainline,
    volumes,
    chapters,
    characters,
    rules,
    power,
    styles,
    foreshadowings,
    timeline,
    characterStates,
    summaries,
    departments,
    skills: memoryBundle?.skills ?? [],
    skillsPool,
    skillUsage,
    agentTasks,
    assignments,
    myAssignments,
    notifications,
    unreadNotifications,
    comments,
    styleProfiles,
    activities,
    memoryCandidates,
    conflicts,
    writingStats: writeStats,
    continuation,
    assets,
    feedback,
    reports,
    models,
    imageModels,
    taskPrices,
    usage,
    chat,
    chatSummary,
    drafts,
    issues,
    rhythm,
    pitfalls,
    golden,
    longform,
    longformLayers,
    storyline,
    progress,
    journey,
    vault,
    writeIntents,
    entities,
    map,
    memoryPreview: {
      chapter: nextChapter,
      stats,
      characters: memoryBundle?.characters.map((c) => c.name) ?? [],
      rules: memoryBundle?.rules.length ?? 0,
      foreshadowings: memoryBundle?.foreshadowings ?? [],
      summaries: memoryBundle?.summaries.length ?? 0,
    },
    stats: {
      totalWords,
      finalChapters,
      totalChapters: chapters.length,
      pendingForeshadow,
      unconfirmedSummaries: unconfirmed,
    },
  };
}
