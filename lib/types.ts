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
  api_keys: string;
  checkin_at: string | null;
  onboarding_done: number;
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
  content: string;
  rule_type: 'fixed' | 'blank';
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

export interface CharacterState {
  id: number;
  work_id: number;
  character_id: number;
  chapter_id: number | null;
  state: string;
  created_at: string;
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

export interface ModelConfig {
  id: number;
  /** 保留旧字段以兼容历史数据，模型已不再按任务分类 */
  tier: string;
  provider: string;
  model_id: string;
  label: string;
  input_rate: number;
  output_rate: number;
  per1000: number;
  enabled: number;
  is_default: number;
  whitelist_only: number;
  api_base: string | null;
  api_key: string | null;
  notes: string;
}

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
  status: 'todo' | 'doing' | 'done';
  due_date: string | null;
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

