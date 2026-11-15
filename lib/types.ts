export type Plan = 'free' | 'vip' | 'svip';

export interface User {
  id: number;
  email: string;
  password_hash: string;
  name: string;
  role: 'user' | 'admin';
  plan: Plan;
  plan_expires_at: string | null;
  points: number;
  quota_points: number;
  checkin_at: string | null;
  onboarding_done: number;
  /** 用户上次选择的模型，供各生成入口默认选中 */
  default_model_id?: number | null;
  /** 自动记忆花费护栏：开关、单次上限（点）、每日上限（点）；0 表示该层不限制 */
  auto_memory_enabled?: number;
  auto_memory_single_limit?: number;
  auto_memory_daily_limit?: number;
  created_at: string;
}

export interface Work {
  id: number;
  user_id: number;
  title: string;
  genre: string;
  synopsis: string;
  reader_profile: string;
  platform: string;
  total_words: number;
  chapter_words: number;
  pov: string;
  tone: string;
  cover_style: string;
  cover_url?: string | null;
  locked_model: string | null;
  status: string;
  created_at: string;
  updated_at: string;
}

export interface CharacterCard {
  basic?: string;
  /** 外貌（五官、体态、标志性特征） */
  appearance?: string;
  /** 当前境界，与力量体系联动 */
  realm?: string;
  outer?: string;
  inner?: string;
  situation?: string;
  motive?: string;
  fear?: string;
  abilities?: string;
  voice?: string;
  relations?: string;
  arc?: string;
  rules?: string;
  appearances?: string;
}

export interface Character {
  id: number;
  work_id: number;
  name: string;
  tier: 'lead' | 'support' | 'extra';
  archetype: string;
  profile: string;
  locked_fields: string;
  current_state: string;
  first_chapter: number | null;
  created_at: string;
  updated_at: string;
}

export interface WorldRule {
  id: number;
  work_id: number;
  category: string;
  /** 规则名称（短标题） */
  name: string;
  content: string;
  /** fixed=硬约束，soft=软约束，blank=留白 */
  rule_type: 'fixed' | 'soft' | 'blank';
  referenced: number;
  created_at: string;
}

export interface PowerSystem {
  id: number;
  work_id: number;
  name: string;
  tiers: string;
  created_at: string;
}

export interface StyleSample {
  id: number;
  work_id: number;
  title: string;
  source: string;
  content: string;
  created_at: string;
}

export interface Mainline {
  id: number;
  work_id: number;
  motivation: string;
  obstacle: string;
  goal: string;
  cost: string;
  growth: string;
  act1: string;
  act2: string;
  act3: string;
  updated_at: string;
}

export interface Volume {
  id: number;
  work_id: number;
  idx: number;
  title: string;
  start_state: string;
  core_conflict: string;
  end_state: string;
  /** 主要事件 */
  main_events: string;
  /** 出场人物 */
  key_characters: string;
  /** 卷末钩子 */
  hook: string;
  /** 本卷目标字数 */
  target_words: number;
  created_at: string;
}

export interface Chapter {
  id: number;
  work_id: number;
  volume_id: number;
  idx: number;
  title: string;
  task_card: string;
  task_type: '推进' | '揭示' | '情绪';
  rhythm: '日常铺垫' | '推进' | '小高潮' | '过渡';
  hook_type: '悬念' | '反转' | '冲突' | '新信息' | '两难' | '';
  hook_status: 'planted' | 'resolved';
  hook_due_idx: number | null;
  outline: string;
  /** 本章字数预算 */
  word_budget: number;
  /** 涉及人物 */
  cast: string;
  /** 本章伏笔 */
  foreshadow: string;
  draft: string;
  final: string;
  word_count: number;
  status: 'empty' | 'draft' | 'generated' | 'review' | 'final';
  created_at: string;
  updated_at: string;
}

/**
 * 章节元数据：工作台列表专用，**不含 draft / final 正文**。
 * 正文动辄整书百万字，随列表下发会让每次切 Tab 传输数 MB，
 * 需要正文的地方一律走 getChapterContentAction 按需取。
 */
export interface ChapterMeta {
  id: number;
  work_id: number;
  volume_id: number;
  idx: number;
  title: string;
  task_card: string;
  task_type: Chapter['task_type'];
  rhythm: Chapter['rhythm'];
  hook_type: Chapter['hook_type'];
  hook_status: Chapter['hook_status'];
  hook_due_idx: number | null;
  outline: string;
  word_budget: number;
  cast: string;
  foreshadow: string;
  word_count: number;
  status: Chapter['status'];
  created_at: string;
  updated_at: string;
  /** 是否已有正文（0/1），替代旧代码里对 draft / final 的判空 */
  has_body: number;
  /** 实际正文字符数，优先取定稿，避免依赖可能落后的 word_count */
  body_chars: number;
}

export interface ChapterSummary {
  id: number;
  work_id: number;
  chapter_id: number;
  core_event: string;
  character_changes: string;
  reveals: string;
  foreshadowing_in: string;
  foreshadowing_out: string;
  confirmed: number;
  created_at: string;
}

export interface TimelineEntry {
  id: number;
  work_id: number;
  chapter_id: number | null;
  chapter_idx: number;
  event: string;
  time_span: string;
  created_at: string;
}

export interface Foreshadowing {
  id: number;
  work_id: number;
  title: string;
  content: string;
  planted_chapter: number;
  due_chapter: number;
  resolve_plan: string;
  status: 'pending' | 'resolved' | 'void';
  created_at: string;
}

/** 故事线：主线只有一条，支线可多条；不表达人物关系，只表达事件推进 */
export interface Storyline {
  id: number;
  work_id: number;
  type: 'main' | 'sub';
  title: string;
  summary: string;
  status: 'active' | 'paused' | 'done' | 'dropped';
  color: string;
  sort: number;
  created_at: string;
  updated_at: string;
}

export interface StorylineNode {
  id: number;
  work_id: number;
  storyline_id: number;
  title: string;
  summary: string;
  kind: 'setup' | 'progress' | 'twist' | 'payoff';
  start_chapter: number;
  end_chapter: number;
  status: 'planned' | 'progress' | 'done' | 'paused' | 'dropped';
  foreshadowing_id: number | null;
  notes: string;
  sort: number;
  source_key: string;
  created_at: string;
  updated_at: string;
}

export interface StorylineWithNodes extends Storyline {
  nodes: StorylineNode[];
}

/** 地点 / 物品 / 组织档案：由章节摘要确认后自动回写当前状态 */
export interface StoryEntity {
  id: number;
  work_id: number;
  type: 'place' | 'item' | 'org';
  name: string;
  description: string;
  current_state: string;
  first_chapter: number | null;
  last_chapter: number | null;
  status: 'active' | 'lost' | 'destroyed' | 'closed';
  notes: string;
  created_at: string;
  updated_at: string;
}

export interface CharacterState {
  id: number;
  work_id: number;
  character_id: number;
  chapter_id: number | null;
  state: string;
  created_at: string;
  /** 关联章节号（chapter_id 为空或章节已删时为 null） */
  chapter_idx?: number | null;
  chapter_title?: string | null;
}

export interface Department {
  id: number;
  work_id: number;
  name: string;
  duty: string;
  agent_count: number;
  input_spec: string;
  output_spec: string;
  next_dept_id: number | null;
  sort: number;
  icon: string;
}

export interface AgentTask {
  id: number;
  work_id: number;
  chapter_id: number | null;
  title: string;
  status: 'idle' | 'running' | 'waiting' | 'done' | 'failed';
  current_dept_id: number | null;
  steps: string;
  created_at: string;
  updated_at: string;
}

export interface ConsistencyReport {
  id: number;
  work_id: number;
  volume_id: number | null;
  issues: string;
  summary: string;
  created_at: string;
}

export interface Continuation {
  id: number;
  work_id: number;
  stage: number;
  raw_text: string;
  structure_summary: string;
  extraction: string;
  goals: string;
  redlines: string;
  scores: string;
  break_type: string;
  scale: string;
  plan: string;
  applied: number;
  created_at: string;
  updated_at: string;
}

export type ModelKind = 'text' | 'image' | 'unsupported' | 'legacy';
export type ModelStatus = 'pending' | 'active' | 'retired';
export type ModelSource = 'manual' | 'sync';
export type PriceUnit = 'per_1m_tokens' | 'per_image';

export interface ModelConfig {
  id: number;
  /** 保留旧字段以兼容历史数据，模型已不再按任务分类 */
  tier: string;
  provider: string;
  model_id: string;
  label: string;
  /** 旧字段：算力点 / 1K tokens，由 price_in / price_out 派生，仅用于旧页面兼容 */
  input_rate: number;
  /** 旧字段：算力点 / 1K tokens，由 price_in / price_out 派生 */
  output_rate: number;
  per1000: number;
  enabled: number;
  is_default: number;
  whitelist_only: number;
  api_base: string | null;
  api_key: string | null;
  notes: string;
  /** 'text' | 'image' | 'unsupported' | 'legacy'（后两类不参与展示与计费） */
  kind: ModelKind;
  /** 文本：元 / 1M tokens；图片：元 / 张 */
  price_in: number;
  /** 文本：元 / 1M tokens；图片按张计价时通常为 0 */
  price_out: number;
  price_unit: PriceUnit;
  currency: string;
  group_name: string;
  vendor: string;
  official_ref: string;
  recharge_price: string;
  subscription_price: string;
  multiplier_in: number;
  multiplier_out: number;
  tags: string;
  image_tiers: string;
  image_tokens: number;
  pricing_note: string;
  /** manual：管理员手动接入；sync：从上游模型接口同步 */
  source: ModelSource;
  /** pending：待配置；active：已配置；retired：上游已下线 */
  status: ModelStatus;
  /** 最近一次从上游发现的时间（手动模型为空） */
  discovered_at: string | null;
  /** 标记为已下线的时间 */
  retired_at: string | null;
  /** 上游/推断的能力标记，JSON 数组，例如 ["text","vision"] */
  capabilities: string;
  /** 1=允许传 temperature，0=推理型模型裁剪该参数 */
  supports_temperature: number;
  /** max_tokens 或 max_completion_tokens */
  token_field: 'max_tokens' | 'max_completion_tokens';
  /** 最近一次可用性探测结果：unknown 未探测 / ok 已验证 / failed 失败 */
  probe_status?: ProbeStatus;
  /** 最近一次探测时间（本地时间） */
  probe_at?: string | null;
  /** 最近一次探测耗时（毫秒） */
  probe_latency_ms?: number;
  /** 失败时的机器可读错误码，如 AUTH_ERROR / PROVIDER_UNAVAILABLE */
  probe_error_code?: string;
  /** 失败时的中文错误摘要 */
  probe_error?: string;
  /** 真实调用连续失败次数，成功后清零 */
  consecutive_failures?: number;
  /** 最近一次真实调用失败时间（本地时间） */
  last_failure_at?: string | null;
  last_failure_code?: string;
  last_failure_message?: string;
  updated_at?: string;
}

export type ProbeStatus = 'unknown' | 'ok' | 'failed';

export interface TaskPrice {
  id: number;
  task_key: string;
  name: string;
  points: number;
  pricing_mode: 'task' | 'token';
  enabled: number;
}

export interface PromptTemplate {
  id: number;
  key: string;
  name: string;
  version: number;
  content: string;
  active: number;
  updated_at: string;
}

export interface UsageLog {
  id: number;
  user_id: number;
  work_id: number | null;
  chapter_id: number | null;
  module: string;
  task_key: string;
  model_label: string;
  tier: string;
  input_tokens: number;
  output_tokens: number;
  /** 图片生成张数；文本调用为 0 */
  image_count: number;
  points: number;
  status: string;
  cache_hit: number;
  note: string;
  created_at: string;
}

export interface Asset {
  id: number;
  work_id: number;
  kind: string;
  title: string;
  content: string;
  meta: string;
  created_at: string;
}

export interface Announcement {
  id: number;
  title: string;
  body: string;
  level: string;
  active: number;
  created_by: number | null;
  created_at: string;
}

export interface Feedback {
  id: number;
  work_id: number;
  chapter_idx: number | null;
  sentiment: string;
  content: string;
  source: string;
  created_at: string;
}

export interface Comment {
  id: number;
  work_id: number;
  chapter_id: number;
  user_id: number;
  parent_id: number | null;
  paragraph_index: number;
  quote: string;
  content: string;
  resolved: number;
  addressed_at: string | null;
  addressed_by: number | null;
  addressed_version_id: number | null;
  created_at: string;
}

export interface CommentWithUser extends Comment {
  user_name: string;
  user_email: string;
}

export interface WorkActivity {
  id: number;
  work_id: number;
  user_id: number | null;
  action: string;
  detail: string;
  meta: string;
  created_at: string;
  user_name?: string;
}

export interface ChapterAssignment {
  id: number;
  work_id: number;
  chapter_id: number | null;
  assignee_id: number;
  title: string;
  note: string;
  status: 'todo' | 'doing' | 'review' | 'approved' | 'done';
  due_date: string | null;
  reviewer_id?: number | null;
  submitted_at?: string | null;
  reviewed_at?: string | null;
  review_note?: string;
  created_by: number | null;
  created_at: string;
  updated_at: string;
  assignee_name?: string;
  assignee_email?: string;
  chapter_idx?: number | null;
  chapter_title?: string | null;
}

export interface MemoryCandidate {
  id: number;
  work_id: number;
  chapter_id: number | null;
  kind: 'character' | 'rule' | 'foreshadowing';
  name: string;
  content: string;
  payload: string;
  status: 'pending' | 'accepted' | 'ignored';
  created_at: string;
  chapter_idx?: number | null;
}

export type ChatIntent = 'chat' | 'request' | 'revise' | 'continue' | 'setup' | 'plan';

export interface ChatMessage {
  id: number;
  work_id: number;
  user_id: number;
  role: 'user' | 'assistant';
  content: string;
  actions: string;
  intent: ChatIntent;
  model_id: number | null;
  chapter_id: number | null;
  proposal: string;
  proposal_status: '' | 'applied' | 'drafted' | 'discarded';
  meta: string;
  created_at: string;
}

export interface ChatSummary {
  id: number;
  work_id: number;
  user_id: number;
  through_message_id: number;
  covered_count: number;
  summary: string;
  model_id: number | null;
  created_at: string;
}

export interface AiDraft {
  id: number;
  work_id: number;
  chapter_id: number | null;
  message_id: number | null;
  content: string;
  kind: string;
  status: 'draft' | 'applied' | 'discarded';
  created_at: string;
}

export interface WorkGroup {
  id: number;
  work_id: number;
  name: string;
  duty: string;
  scope_volumes: string;
  scope_chapters: string;
  lead_user_id: number | null;
  sort: number;
  created_at: string;
}

export interface SetupPreview {
  id: number;
  work_id: number;
  user_id: number | null;
  kind: string;
  payload: string;
  status: 'pending' | 'partial' | 'adopted' | 'discarded';
  model_id: number | null;
  cost: number;
  created_at: string;
  updated_at: string;
}

