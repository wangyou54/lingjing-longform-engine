import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import { hashPassword, randomToken, verifyPassword } from './crypto';
import { encryptSecret, getEncryptionKey, isEncryptedSecret } from './secrets';
import { BUILTIN_SKILLS } from './skills-data';
import { dataDir } from './data-paths';

const DB_PATH = process.env.LJ_DB_PATH?.trim() || path.join(dataDir(), 'lingjing.db');
const DB_DIR = path.dirname(DB_PATH);

const globalForDb = globalThis as unknown as { __ljDb?: Database.Database };

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user',
  plan TEXT NOT NULL DEFAULT 'free',
  plan_expires_at TEXT,
  points REAL NOT NULL DEFAULT 0,
  quota_points REAL NOT NULL DEFAULT 0,
  checkin_at TEXT,
  onboarding_done INTEGER NOT NULL DEFAULT 0,
  default_model_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS works (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  genre TEXT NOT NULL DEFAULT '玄幻',
  synopsis TEXT NOT NULL DEFAULT '',
  reader_profile TEXT NOT NULL DEFAULT '',
  platform TEXT NOT NULL DEFAULT '起点中文网',
  total_words INTEGER NOT NULL DEFAULT 300000,
  chapter_words INTEGER NOT NULL DEFAULT 3000,
  pov TEXT NOT NULL DEFAULT '第三人称限知',
  tone TEXT NOT NULL DEFAULT '冷峻克制',
  cover_style TEXT NOT NULL DEFAULT 'mist',
  cover_url TEXT,
  locked_model TEXT,
  status TEXT NOT NULL DEFAULT 'writing',
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS characters (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  tier TEXT NOT NULL DEFAULT 'support',
  archetype TEXT NOT NULL DEFAULT '',
  profile TEXT NOT NULL DEFAULT '{}',
  locked_fields TEXT NOT NULL DEFAULT '[]',
  current_state TEXT NOT NULL DEFAULT '',
  first_chapter INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS world_rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  category TEXT NOT NULL DEFAULT '其他',
  name TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL,
  rule_type TEXT NOT NULL DEFAULT 'fixed',
  referenced INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS power_system (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  name TEXT NOT NULL DEFAULT '',
  tiers TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS style_samples (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT '作者手写',
  content TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS mainlines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL UNIQUE REFERENCES works(id) ON DELETE CASCADE,
  motivation TEXT NOT NULL DEFAULT '',
  obstacle TEXT NOT NULL DEFAULT '',
  goal TEXT NOT NULL DEFAULT '',
  cost TEXT NOT NULL DEFAULT '',
  growth TEXT NOT NULL DEFAULT '',
  act1 TEXT NOT NULL DEFAULT '',
  act2 TEXT NOT NULL DEFAULT '',
  act3 TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS volumes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  idx INTEGER NOT NULL DEFAULT 1,
  title TEXT NOT NULL,
  start_state TEXT NOT NULL DEFAULT '',
  core_conflict TEXT NOT NULL DEFAULT '',
  end_state TEXT NOT NULL DEFAULT '',
  main_events TEXT NOT NULL DEFAULT '',
  key_characters TEXT NOT NULL DEFAULT '',
  hook TEXT NOT NULL DEFAULT '',
  target_words INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS chapters (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  volume_id INTEGER NOT NULL REFERENCES volumes(id) ON DELETE CASCADE,
  idx INTEGER NOT NULL DEFAULT 1,
  title TEXT NOT NULL,
  task_card TEXT NOT NULL DEFAULT '',
  task_type TEXT NOT NULL DEFAULT '推进',
  rhythm TEXT NOT NULL DEFAULT '推进',
  hook_type TEXT NOT NULL DEFAULT '悬念',
  hook_status TEXT NOT NULL DEFAULT 'planted',
  hook_due_idx INTEGER,
  outline TEXT NOT NULL DEFAULT '',
  word_budget INTEGER NOT NULL DEFAULT 0,
  cast TEXT NOT NULL DEFAULT '',
  foreshadow TEXT NOT NULL DEFAULT '',
  draft TEXT NOT NULL DEFAULT '',
  final TEXT NOT NULL DEFAULT '',
  word_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'empty',
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS chapter_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chapter_id INTEGER NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS summaries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  chapter_id INTEGER NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
  core_event TEXT NOT NULL DEFAULT '',
  character_changes TEXT NOT NULL DEFAULT '[]',
  reveals TEXT NOT NULL DEFAULT '[]',
  foreshadowing_in TEXT NOT NULL DEFAULT '[]',
  foreshadowing_out TEXT NOT NULL DEFAULT '[]',
  confirmed INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS timeline (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  chapter_id INTEGER,
  chapter_idx INTEGER NOT NULL DEFAULT 0,
  event TEXT NOT NULL,
  time_span TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS foreshadowings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  planted_chapter INTEGER NOT NULL DEFAULT 1,
  due_chapter INTEGER NOT NULL DEFAULT 1,
  resolve_plan TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- 故事线台账：主线/支线以「泳道 + 章节区间节点」表达，不画人物关系网。
-- 节点状态与故事线状态分开存，便于判断「支线是否中断 / 是否已回收」。
CREATE TABLE IF NOT EXISTS storylines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  type TEXT NOT NULL DEFAULT 'main',
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active',
  color TEXT NOT NULL DEFAULT '',
  sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_storylines_work ON storylines(work_id, type, sort);

CREATE TABLE IF NOT EXISTS storyline_nodes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  storyline_id INTEGER NOT NULL REFERENCES storylines(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT 'progress',
  start_chapter INTEGER NOT NULL DEFAULT 1,
  end_chapter INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'planned',
  foreshadowing_id INTEGER,
  notes TEXT NOT NULL DEFAULT '',
  sort INTEGER NOT NULL DEFAULT 0,
  source_key TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_storyline_nodes_work ON storyline_nodes(work_id, storyline_id, sort);
-- 从大纲生成骨架时的幂等键：同一卷重复点击只更新，不灌重复节点
CREATE UNIQUE INDEX IF NOT EXISTS idx_storyline_nodes_source
  ON storyline_nodes(work_id, source_key) WHERE source_key <> '';

-- 生成执行轨迹：一次任务一条 run，步骤逐条落库。
-- 只记录可审计的动作与摘要，不保存模型隐式思维链。
CREATE TABLE IF NOT EXISTS ai_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  chapter_id INTEGER,
  task_key TEXT NOT NULL DEFAULT '',
  module TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'running',
  model TEXT NOT NULL DEFAULT '',
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  points REAL NOT NULL DEFAULT 0,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  error_code TEXT NOT NULL DEFAULT '',
  error_message TEXT NOT NULL DEFAULT '',
  started_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  finished_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_ai_runs_chapter ON ai_runs(chapter_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_ai_runs_work ON ai_runs(work_id, id DESC);

CREATE TABLE IF NOT EXISTS ai_run_steps (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id INTEGER NOT NULL REFERENCES ai_runs(id) ON DELETE CASCADE,
  sequence INTEGER NOT NULL DEFAULT 0,
  name TEXT NOT NULL,
  owner TEXT NOT NULL DEFAULT 'system',
  status TEXT NOT NULL DEFAULT 'done',
  input_summary TEXT NOT NULL DEFAULT '',
  output_summary TEXT NOT NULL DEFAULT '',
  operation TEXT NOT NULL DEFAULT '',
  latency_ms INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_ai_run_steps_run ON ai_run_steps(run_id, sequence);

-- 计量包：带有效期的大额额度包。购买后并入 quota_points，
-- 沿用「额度先于积分消耗」的既有顺序；user_credit_packs 负责记录面额与到期。
CREATE TABLE IF NOT EXISTS credit_packs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  points INTEGER NOT NULL DEFAULT 0,
  bonus INTEGER NOT NULL DEFAULT 0,
  price REAL NOT NULL DEFAULT 0,
  validity_days INTEGER NOT NULL DEFAULT 90,
  description TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS user_credit_packs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  pack_key TEXT NOT NULL,
  name TEXT NOT NULL,
  points INTEGER NOT NULL,
  price REAL NOT NULL DEFAULT 0,
  expires_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_user_credit_packs_user ON user_credit_packs(user_id, id DESC);

-- 优惠券：运营发放的限量兑换码，用户在计费页兑换。
-- kind=points 直接发放充值积分（永久有效，走 transactions 流水）；
-- kind=plan 按天数延长会员（与订阅同一套到期叠加规则）。
CREATE TABLE IF NOT EXISTS coupons (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL DEFAULT 'points',
  points INTEGER NOT NULL DEFAULT 0,
  plan_tier TEXT,
  plan_days INTEGER NOT NULL DEFAULT 0,
  max_claims INTEGER NOT NULL DEFAULT 1,
  claimed INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  expires_at TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS coupon_claims (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  coupon_id INTEGER NOT NULL REFERENCES coupons(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  points INTEGER NOT NULL DEFAULT 0,
  plan_tier TEXT,
  plan_days INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  UNIQUE(coupon_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_coupon_claims_user ON coupon_claims(user_id, id DESC);

-- 地点/物品/组织档案：与人物档案同级，由章节摘要确认后自动回写。
-- 不建人物关系网，只记录「实体当前状态 + 首次/最近出现章节」。
CREATE TABLE IF NOT EXISTS story_entities (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  type TEXT NOT NULL DEFAULT 'place',
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  current_state TEXT NOT NULL DEFAULT '',
  first_chapter INTEGER,
  last_chapter INTEGER,
  status TEXT NOT NULL DEFAULT 'active',
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_story_entities_unique ON story_entities(work_id, type, name);
CREATE INDEX IF NOT EXISTS idx_story_entities_work ON story_entities(work_id, type, last_chapter DESC);

CREATE TABLE IF NOT EXISTS character_states (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  character_id INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  chapter_id INTEGER,
  state TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- 分层记忆：百万字作品靠「逐章摘要线性回放」必然失忆（实测第 334 章只覆盖到第 245 章），
-- 改为 arc（每 10 章）→ volume（每卷）→ book（全书）逐级压缩，任一层都恒定占用固定字数。
CREATE TABLE IF NOT EXISTS arc_summaries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  level TEXT NOT NULL,
  start_idx INTEGER NOT NULL DEFAULT 0,
  end_idx INTEGER NOT NULL DEFAULT 0,
  volume_id INTEGER,
  title TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL DEFAULT '',
  key_events TEXT NOT NULL DEFAULT '[]',
  character_changes TEXT NOT NULL DEFAULT '[]',
  reveals TEXT NOT NULL DEFAULT '[]',
  open_threads TEXT NOT NULL DEFAULT '[]',
  source_count INTEGER NOT NULL DEFAULT 0,
  confirmed INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_arc_unique ON arc_summaries(work_id, level, start_idx, end_idx);
CREATE INDEX IF NOT EXISTS idx_arc_work ON arc_summaries(work_id, level, start_idx);

-- 已定死事实台账：揭示过一次的事实不再逐章重读，直接给结论，防止后面章节改写前文
CREATE TABLE IF NOT EXISTS canon_facts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'reveal',
  fact TEXT NOT NULL,
  source_chapter INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_canon_work ON canon_facts(work_id, source_chapter);
CREATE UNIQUE INDEX IF NOT EXISTS idx_canon_unique ON canon_facts(work_id, kind, fact);

CREATE TABLE IF NOT EXISTS consistency_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  volume_id INTEGER,
  issues TEXT NOT NULL DEFAULT '[]',
  summary TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS continuations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  stage INTEGER NOT NULL DEFAULT 1,
  raw_text TEXT NOT NULL DEFAULT '',
  structure_summary TEXT NOT NULL DEFAULT '',
  extraction TEXT NOT NULL DEFAULT '{}',
  goals TEXT NOT NULL DEFAULT '',
  redlines TEXT NOT NULL DEFAULT '',
  scores TEXT NOT NULL DEFAULT '{}',
  break_type TEXT NOT NULL DEFAULT '',
  scale TEXT NOT NULL DEFAULT '',
  plan TEXT NOT NULL DEFAULT '',
  applied INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS departments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  duty TEXT NOT NULL,
  agent_count INTEGER NOT NULL DEFAULT 1,
  input_spec TEXT NOT NULL DEFAULT '',
  output_spec TEXT NOT NULL DEFAULT '',
  next_dept_id INTEGER,
  sort INTEGER NOT NULL DEFAULT 0,
  icon TEXT NOT NULL DEFAULT 'sparkles'
);

CREATE TABLE IF NOT EXISTS work_skills (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  skill_key TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  UNIQUE(work_id, skill_key)
);

-- 技能广场：一个技能包 = 一份 SKILL.md（注入正文）+ 若干参考资料
CREATE TABLE IF NOT EXISTS skills (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  version TEXT NOT NULL DEFAULT '1.0.0',
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT '写作方法',
  tags TEXT NOT NULL DEFAULT '[]',
  author_name TEXT NOT NULL DEFAULT '官方',
  source TEXT NOT NULL DEFAULT 'builtin',
  owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  content TEXT NOT NULL DEFAULT '',
  files TEXT NOT NULL DEFAULT '[]',
  file_count INTEGER NOT NULL DEFAULT 0,
  total_bytes INTEGER NOT NULL DEFAULT 0,
  usage_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'published',
  review_note TEXT NOT NULL DEFAULT '',
  reviewed_by INTEGER,
  reviewed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_skills_status ON skills(status, usage_count DESC);

-- 文风画像：从样本蒸馏出的结构化文风，可私有、可先审后发进入文风广场
CREATE TABLE IF NOT EXISTS style_profiles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  intro TEXT NOT NULL DEFAULT '',
  source_type TEXT NOT NULL DEFAULT 'text',
  source_meta TEXT NOT NULL DEFAULT '{}',
  stats TEXT NOT NULL DEFAULT '{}',
  profile TEXT NOT NULL DEFAULT '{}',
  instruction TEXT NOT NULL DEFAULT '',
  examples TEXT NOT NULL DEFAULT '[]',
  visibility TEXT NOT NULL DEFAULT 'private',
  status TEXT NOT NULL DEFAULT 'draft',
  review_note TEXT NOT NULL DEFAULT '',
  reviewed_by INTEGER,
  reviewed_at TEXT,
  usage_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_style_profiles_owner ON style_profiles(owner_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_style_profiles_public ON style_profiles(visibility, status, usage_count DESC);

CREATE TABLE IF NOT EXISTS style_profile_samples (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  profile_id INTEGER NOT NULL REFERENCES style_profiles(id) ON DELETE CASCADE,
  idx INTEGER NOT NULL DEFAULT 0,
  title TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL,
  chars INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_style_samples_profile ON style_profile_samples(profile_id, idx);

-- 作品挂载的文风画像：同一作品只保留一条 active，注入只有 600 字独立预算
CREATE TABLE IF NOT EXISTS work_style_profiles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  profile_id INTEGER NOT NULL REFERENCES style_profiles(id) ON DELETE CASCADE,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  UNIQUE(work_id, profile_id)
);
CREATE INDEX IF NOT EXISTS idx_work_style_active ON work_style_profiles(work_id, active);

CREATE TABLE IF NOT EXISTS style_favorites (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  profile_id INTEGER NOT NULL REFERENCES style_profiles(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  UNIQUE(user_id, profile_id)
);
CREATE INDEX IF NOT EXISTS idx_style_favorites_user ON style_favorites(user_id, id DESC);

CREATE TABLE IF NOT EXISTS agent_tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  chapter_id INTEGER,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'idle',
  current_dept_id INTEGER,
  steps TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS model_providers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider TEXT NOT NULL,
  display_name TEXT NOT NULL DEFAULT '',
  api_base TEXT NOT NULL DEFAULT '',
  api_key TEXT,
  protocol TEXT NOT NULL DEFAULT 'openai',
  group_name TEXT NOT NULL DEFAULT '',
  vendor TEXT NOT NULL DEFAULT '',
  label TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  UNIQUE(provider, api_base)
);

CREATE TABLE IF NOT EXISTS models (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tier TEXT NOT NULL,
  provider TEXT NOT NULL,
  model_id TEXT NOT NULL,
  label TEXT NOT NULL,
  input_rate REAL NOT NULL DEFAULT 1,
  output_rate REAL NOT NULL DEFAULT 2,
  per1000 REAL NOT NULL DEFAULT 4,
  enabled INTEGER NOT NULL DEFAULT 1,
  is_default INTEGER NOT NULL DEFAULT 0,
  whitelist_only INTEGER NOT NULL DEFAULT 0,
  api_base TEXT,
  api_key TEXT,
  notes TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT 'text',
  price_in REAL NOT NULL DEFAULT 0,
  price_out REAL NOT NULL DEFAULT 0,
  price_unit TEXT NOT NULL DEFAULT 'per_1m_tokens',
  currency TEXT NOT NULL DEFAULT 'CNY',
  group_name TEXT NOT NULL DEFAULT '',
  vendor TEXT NOT NULL DEFAULT '',
  official_ref TEXT NOT NULL DEFAULT '',
  recharge_price TEXT NOT NULL DEFAULT '',
  subscription_price TEXT NOT NULL DEFAULT '',
  multiplier_in REAL NOT NULL DEFAULT 1,
  multiplier_out REAL NOT NULL DEFAULT 1,
  tags TEXT NOT NULL DEFAULT '',
  image_tiers TEXT NOT NULL DEFAULT '[]',
  image_tokens INTEGER NOT NULL DEFAULT 0,
  pricing_note TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'manual',
  status TEXT NOT NULL DEFAULT 'active',
  discovered_at TEXT,
  retired_at TEXT,
  capabilities TEXT NOT NULL DEFAULT '[]',
  supports_temperature INTEGER NOT NULL DEFAULT 1,
  token_field TEXT NOT NULL DEFAULT 'max_tokens',
  probe_status TEXT NOT NULL DEFAULT 'unknown',
  probe_at TEXT,
  probe_latency_ms INTEGER NOT NULL DEFAULT 0,
  probe_error_code TEXT NOT NULL DEFAULT '',
  probe_error TEXT NOT NULL DEFAULT '',
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  last_failure_at TEXT,
  last_failure_code TEXT NOT NULL DEFAULT '',
  last_failure_message TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS task_prices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_key TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  points REAL NOT NULL DEFAULT 10,
  pricing_mode TEXT NOT NULL DEFAULT 'task',
  enabled INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS prompt_templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL,
  name TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  content TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS usage_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  work_id INTEGER,
  chapter_id INTEGER,
  module TEXT NOT NULL,
  task_key TEXT NOT NULL,
  model_label TEXT NOT NULL,
  model_id TEXT,
  price_in REAL NOT NULL DEFAULT 0,
  price_out REAL NOT NULL DEFAULT 0,
  price_unit TEXT NOT NULL DEFAULT 'per_1m_tokens',
  tier TEXT NOT NULL,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  image_count INTEGER NOT NULL DEFAULT 0,
  points REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'success',
  cache_hit INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  amount REAL NOT NULL,
  balance REAL NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS assets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  meta TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  chapter_idx INTEGER,
  sentiment TEXT NOT NULL DEFAULT 'neutral',
  content TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'manual',
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS work_groups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  duty TEXT NOT NULL DEFAULT '',
  scope_volumes TEXT NOT NULL DEFAULT '[]',
  scope_chapters TEXT NOT NULL DEFAULT '[]',
  lead_user_id INTEGER,
  sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS work_members (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'editor',
  scope_volumes TEXT NOT NULL DEFAULT '[]',
  scope_chapters TEXT NOT NULL DEFAULT '[]',
  group_id INTEGER,
  style_profile_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  UNIQUE(work_id, user_id)
);

CREATE TABLE IF NOT EXISTS skill_usage (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  chapter_id INTEGER,
  skill_key TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS announcements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  level TEXT NOT NULL DEFAULT 'info',
  active INTEGER NOT NULL DEFAULT 1,
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  actions TEXT NOT NULL DEFAULT '[]',
  intent TEXT NOT NULL DEFAULT 'chat',
  model_id INTEGER,
  chapter_id INTEGER,
  proposal TEXT NOT NULL DEFAULT '',
  proposal_status TEXT NOT NULL DEFAULT '',
  meta TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS chat_summaries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  through_message_id INTEGER NOT NULL DEFAULT 0,
  covered_count INTEGER NOT NULL DEFAULT 0,
  summary TEXT NOT NULL DEFAULT '',
  model_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS ai_drafts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  chapter_id INTEGER REFERENCES chapters(id) ON DELETE CASCADE,
  message_id INTEGER,
  content TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'proposal',
  status TEXT NOT NULL DEFAULT 'draft',
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS setup_previews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  user_id INTEGER,
  kind TEXT NOT NULL,
  payload TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'pending',
  model_id INTEGER,
  cost REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS audits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  action TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS ai_cache (
  hash TEXT PRIMARY KEY,
  task_key TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  chapter_id INTEGER NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  parent_id INTEGER,
  paragraph_index INTEGER NOT NULL DEFAULT 0,
  quote TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL,
  resolved INTEGER NOT NULL DEFAULT 0,
  addressed_at TEXT,
  addressed_by INTEGER,
  addressed_version_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS work_activities (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  user_id INTEGER,
  action TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  meta TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS chapter_assignments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  chapter_id INTEGER REFERENCES chapters(id) ON DELETE SET NULL,
  assignee_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'todo',
  due_date TEXT,
  reviewer_id INTEGER,
  submitted_at TEXT,
  reviewed_at TEXT,
  review_note TEXT NOT NULL DEFAULT '',
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS memory_candidates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  chapter_id INTEGER REFERENCES chapters(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  payload TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS memory_gate_pending (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  level TEXT NOT NULL,
  start_idx INTEGER NOT NULL DEFAULT 0,
  end_idx INTEGER NOT NULL DEFAULT 0,
  volume_id INTEGER,
  title TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  executed_at TEXT
);

-- 站内提醒：协作任务指派、提交审阅、审阅结论
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  work_id INTEGER REFERENCES works(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'info',
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  link TEXT NOT NULL DEFAULT '',
  read_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- 章节删除前的完整快照：正文、版本、摘要、指派、记忆候选都留在这里，避免级联硬删后不可恢复
CREATE TABLE IF NOT EXISTS chapter_trash (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL,
  chapter_id INTEGER NOT NULL,
  chapter_idx INTEGER NOT NULL DEFAULT 0,
  title TEXT NOT NULL DEFAULT '',
  payload TEXT NOT NULL DEFAULT '{}',
  deleted_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  restored_at TEXT
);

CREATE TABLE IF NOT EXISTS batch_jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  model_id INTEGER,
  auto_finalize INTEGER NOT NULL DEFAULT 0,
  overwrite INTEGER NOT NULL DEFAULT 0,
  total INTEGER NOT NULL DEFAULT 0,
  cursor INTEGER NOT NULL DEFAULT 0,
  done INTEGER NOT NULL DEFAULT 0,
  failed INTEGER NOT NULL DEFAULT 0,
  check_fail INTEGER NOT NULL DEFAULT 0,
  cost REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'running',
  stop_requested INTEGER NOT NULL DEFAULT 0,
  current_idx INTEGER,
  current_title TEXT NOT NULL DEFAULT '',
  chapter_ids TEXT NOT NULL DEFAULT '[]',
  last_error TEXT NOT NULL DEFAULT '',
  started_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  finished_at TEXT
);

-- 全书规划任务：服务端持久化，关页/重启后仍可续跑；未采纳前不写 volumes/chapters
CREATE TABLE IF NOT EXISTS plan_jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  model_id INTEGER,
  mode TEXT NOT NULL DEFAULT 'economy',
  source TEXT NOT NULL DEFAULT 'chat',
  requirement TEXT NOT NULL DEFAULT '',
  scope TEXT NOT NULL DEFAULT 'all',
  auto_apply INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'running',
  stage TEXT NOT NULL DEFAULT 'skeleton',
  stop_requested INTEGER NOT NULL DEFAULT 0,
  total_chapters INTEGER NOT NULL DEFAULT 0,
  volumes INTEGER NOT NULL DEFAULT 0,
  total_units INTEGER NOT NULL DEFAULT 0,
  done_units INTEGER NOT NULL DEFAULT 0,
  failed_units INTEGER NOT NULL DEFAULT 0,
  skipped_units INTEGER NOT NULL DEFAULT 0,
  cost REAL NOT NULL DEFAULT 0,
  skeleton TEXT NOT NULL DEFAULT '',
  result TEXT NOT NULL DEFAULT '',
  warnings TEXT NOT NULL DEFAULT '[]',
  corrections TEXT NOT NULL DEFAULT '[]',
  partial TEXT NOT NULL DEFAULT '',
  last_error TEXT NOT NULL DEFAULT '',
  chat_message_id INTEGER,
  started_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  finished_at TEXT
);

-- 规划单元：一卷一条，逐条展示排队/生成中/完成/失败/跳过，支持单条重试
CREATE TABLE IF NOT EXISTS plan_units (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id INTEGER NOT NULL REFERENCES plan_jobs(id) ON DELETE CASCADE,
  work_id INTEGER NOT NULL,
  volume_idx INTEGER NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  chapter_start INTEGER NOT NULL DEFAULT 1,
  chapter_end INTEGER NOT NULL DEFAULT 0,
  chapter_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'queued',
  attempts INTEGER NOT NULL DEFAULT 0,
  cost REAL NOT NULL DEFAULT 0,
  elapsed_ms INTEGER NOT NULL DEFAULT 0,
  partial TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL DEFAULT '',
  error TEXT NOT NULL DEFAULT '',
  warnings TEXT NOT NULL DEFAULT '[]',
  started_at TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  finished_at TEXT
);

-- 批量单元：一章一条，与服务端执行器同源，逐条展示排队/生成中/完成/失败/跳过并支持单条重试
CREATE TABLE IF NOT EXISTS batch_units (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id INTEGER NOT NULL REFERENCES batch_jobs(id) ON DELETE CASCADE,
  work_id INTEGER NOT NULL,
  chapter_id INTEGER NOT NULL,
  chapter_idx INTEGER NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'queued',
  attempts INTEGER NOT NULL DEFAULT 0,
  cost REAL NOT NULL DEFAULT 0,
  elapsed_ms INTEGER NOT NULL DEFAULT 0,
  error TEXT NOT NULL DEFAULT '',
  started_at TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  finished_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_batch_units_job ON batch_units(job_id, chapter_idx);
CREATE INDEX IF NOT EXISTS idx_plan_units_job ON plan_units(job_id, volume_idx);
CREATE INDEX IF NOT EXISTS idx_plan_jobs_work ON plan_jobs(work_id, status, id);
CREATE INDEX IF NOT EXISTS idx_comments_work ON comments(work_id, chapter_id, id);
CREATE INDEX IF NOT EXISTS idx_comments_parent ON comments(parent_id);
CREATE INDEX IF NOT EXISTS idx_activities_work ON work_activities(work_id, id);
CREATE INDEX IF NOT EXISTS idx_assignments_work ON chapter_assignments(work_id, status, id);
CREATE INDEX IF NOT EXISTS idx_assignments_user ON chapter_assignments(assignee_id, status);
CREATE INDEX IF NOT EXISTS idx_candidates_work ON memory_candidates(work_id, status, id);
CREATE INDEX IF NOT EXISTS idx_chapters_work ON chapters(work_id, idx);
CREATE INDEX IF NOT EXISTS idx_characters_work ON characters(work_id);
CREATE INDEX IF NOT EXISTS idx_rules_work ON world_rules(work_id);
CREATE INDEX IF NOT EXISTS idx_timeline_work ON timeline(work_id, chapter_idx);
CREATE INDEX IF NOT EXISTS idx_usage_user ON usage_logs(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_tx_user ON transactions(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_usage_module ON usage_logs(user_id, module);
CREATE INDEX IF NOT EXISTS idx_chapters_status ON chapters(work_id, status);
CREATE INDEX IF NOT EXISTS idx_works_status ON works(user_id, status);
CREATE INDEX IF NOT EXISTS idx_work_members_user ON work_members(user_id, work_id);
CREATE INDEX IF NOT EXISTS idx_work_members_work ON work_members(work_id, user_id);
CREATE INDEX IF NOT EXISTS idx_work_groups_work ON work_groups(work_id, sort);
CREATE INDEX IF NOT EXISTS idx_chat_summaries_user ON chat_summaries(work_id, user_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_ai_drafts_work ON ai_drafts(work_id, status, id DESC);
CREATE INDEX IF NOT EXISTS idx_setup_previews_work ON setup_previews(work_id, status, id DESC);
CREATE INDEX IF NOT EXISTS idx_feedback_work ON feedback(work_id, id);
CREATE INDEX IF NOT EXISTS idx_skill_usage_work ON skill_usage(work_id, skill_key);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
CREATE INDEX IF NOT EXISTS idx_announcements_active ON announcements(active, id);
CREATE INDEX IF NOT EXISTS idx_audits_created ON audits(created_at);
-- 自动记忆触顶后的待确认项：同一段只保留一条未处理记录
CREATE UNIQUE INDEX IF NOT EXISTS idx_memory_gate_open
  ON memory_gate_pending(work_id, level, start_idx, end_idx)
  WHERE status = 'pending';
-- 同一作品同时只允许一个批量任务，避免重复扣费
CREATE UNIQUE INDEX IF NOT EXISTS idx_batch_jobs_running
  ON batch_jobs(work_id)
  WHERE status = 'running';
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, read_at, created_at);

-- 慢速创作旅程（方案 6.46/6.47）：S0 意图 → S1 定位 → S2 总纲 → S3 分卷 → S4 章纲
-- → S5 章节准备 → S6 正文 → S7 回写 → S8 下一章。默认只解锁当前阶段，
-- 未确认上游不得生成下游；每步确认留痕，可回退重做。
CREATE TABLE IF NOT EXISTS creation_journeys (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL UNIQUE REFERENCES works(id) ON DELETE CASCADE,
  stage TEXT NOT NULL DEFAULT 'S0',
  stage_status TEXT NOT NULL DEFAULT 'active',
  snapshot TEXT NOT NULL DEFAULT '{}',
  focus_chapter_idx INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- 阶段确认 / 回退留痕：谁在什么时候确认了哪一步、当时的快照是什么
CREATE TABLE IF NOT EXISTS journey_approvals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  stage TEXT NOT NULL,
  decision TEXT NOT NULL DEFAULT 'approve',
  note TEXT NOT NULL DEFAULT '',
  snapshot TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_journey_approvals ON journey_approvals(work_id, stage, id DESC);

-- 黄金三章闸门（方案 6.18.3/6.31.2）：前三章逐章检查 + 三章复盘确认，
-- 未通过（或未显式跳过）时不允许开启连续批量创作。
CREATE TABLE IF NOT EXISTS golden_gate (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL UNIQUE REFERENCES works(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending',
  report TEXT NOT NULL DEFAULT '{}',
  confirmed_at TEXT,
  confirmed_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- 质量中心（方案 6.49/6.51）：一次检查一条 run，问题逐条落库。
-- 纯规则检查免费；AI 深度诊断单独计费。问题分级：blocker/high/medium/low/info。
CREATE TABLE IF NOT EXISTS quality_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  chapter_id INTEGER,
  scope TEXT NOT NULL DEFAULT 'chapter',
  status TEXT NOT NULL DEFAULT 'done',
  summary TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_quality_runs_work ON quality_runs(work_id, id DESC);

CREATE TABLE IF NOT EXISTS quality_issues (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id INTEGER NOT NULL REFERENCES quality_runs(id) ON DELETE CASCADE,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  chapter_id INTEGER,
  category TEXT NOT NULL DEFAULT '',
  severity TEXT NOT NULL DEFAULT 'medium',
  title TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  evidence TEXT NOT NULL DEFAULT '',
  position TEXT NOT NULL DEFAULT '',
  suggestion TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open',
  resolved_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_quality_issues_work ON quality_issues(work_id, status, severity, id DESC);

-- 封面历史版本（方案 6.20）：换封面时把旧图留在 data/covers 并登记，支持回滚。
CREATE TABLE IF NOT EXISTS cover_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_cover_versions_work ON cover_versions(work_id, id DESC);

-- 故事线快照（方案 6.5 建议至少保留 20 版）：整本故事线 + 节点的 JSON 快照。
CREATE TABLE IF NOT EXISTS storyline_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  label TEXT NOT NULL DEFAULT '',
  payload TEXT NOT NULL DEFAULT '{}',
  storyline_count INTEGER NOT NULL DEFAULT 0,
  node_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_storyline_versions_work ON storyline_versions(work_id, id DESC);

-- 写入意图（方案 6.43.4/6.43.8）：每次 AI 内容落盘都留一条可撤销记录。
-- before_snapshot 保存写入前的原值；撤销只恢复该次写入涉及的目标，不动其他字段。
CREATE TABLE IF NOT EXISTS write_intents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source TEXT NOT NULL DEFAULT 'chat',
  kind TEXT NOT NULL DEFAULT '',
  target_type TEXT NOT NULL DEFAULT '',
  target_id INTEGER,
  target_label TEXT NOT NULL DEFAULT '',
  before_snapshot TEXT NOT NULL DEFAULT '',
  after_snapshot TEXT NOT NULL DEFAULT '',
  meta TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'applied',
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  rolled_back_at TEXT,
  rolled_back_by INTEGER
);
CREATE INDEX IF NOT EXISTS idx_write_intents_work ON write_intents(work_id, id DESC);

-- ── 地图与势力（方案 6.44 / 6.50）─────────────────────────────────────────
-- 一张地图一个项目；parent_id 串起「世界 → 大陆 → 城市 → 战场」的层级。
CREATE TABLE IF NOT EXISTS map_projects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  parent_id INTEGER,
  level TEXT NOT NULL DEFAULT 'world',
  title TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft',
  base_image TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  locked INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_map_projects_work ON map_projects(work_id, id);

CREATE TABLE IF NOT EXISTS map_locations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  map_id INTEGER NOT NULL REFERENCES map_projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT 'city',
  x REAL NOT NULL DEFAULT 500,
  y REAL NOT NULL DEFAULT 500,
  region_id INTEGER,
  chapter_id INTEGER,
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'normal',
  hidden INTEGER NOT NULL DEFAULT 0,
  locked INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_map_locations_work ON map_locations(work_id, map_id);

CREATE TABLE IF NOT EXISTS map_regions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  map_id INTEGER NOT NULL REFERENCES map_projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL DEFAULT '',
  terrain TEXT NOT NULL DEFAULT '',
  climate TEXT NOT NULL DEFAULT '',
  resources TEXT NOT NULL DEFAULT '',
  safety INTEGER NOT NULL DEFAULT 3,
  boundary TEXT NOT NULL DEFAULT '[]',
  hidden INTEGER NOT NULL DEFAULT 0,
  locked INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_map_regions_work ON map_regions(work_id, map_id);

CREATE TABLE IF NOT EXISTS map_routes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  map_id INTEGER NOT NULL REFERENCES map_projects(id) ON DELETE CASCADE,
  from_id INTEGER NOT NULL,
  to_id INTEGER NOT NULL,
  distance_km INTEGER NOT NULL DEFAULT 0,
  days REAL NOT NULL DEFAULT 0,
  transport TEXT NOT NULL DEFAULT '步行',
  danger INTEGER NOT NULL DEFAULT 1,
  open INTEGER NOT NULL DEFAULT 1,
  hidden INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_map_routes_work ON map_routes(work_id, map_id);

-- 势力：只面向国家/宗门/家族/组织等集体力量，不建人物关系网
CREATE TABLE IF NOT EXISTS factions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  name TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT 'sect',
  color TEXT NOT NULL DEFAULT '#8a6417',
  public_goal TEXT NOT NULL DEFAULT '',
  secret_goal TEXT NOT NULL DEFAULT '',
  resources TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'expanding',
  strength INTEGER NOT NULL DEFAULT 50,
  influence TEXT NOT NULL DEFAULT '{}',
  first_chapter_idx INTEGER,
  hidden INTEGER NOT NULL DEFAULT 0,
  locked INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_factions_work ON factions(work_id, id);

-- 控制权：按「从第几章到第几章」记录，回放某章时取区间命中的那条
CREATE TABLE IF NOT EXISTS faction_controls (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  faction_id INTEGER NOT NULL REFERENCES factions(id) ON DELETE CASCADE,
  target_type TEXT NOT NULL DEFAULT 'region',
  target_id INTEGER NOT NULL,
  control TEXT NOT NULL DEFAULT 'direct',
  strength INTEGER NOT NULL DEFAULT 50,
  from_chapter_idx INTEGER NOT NULL DEFAULT 1,
  to_chapter_idx INTEGER,
  evidence TEXT NOT NULL DEFAULT '',
  event_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_faction_controls_work ON faction_controls(work_id, from_chapter_idx);

CREATE TABLE IF NOT EXISTS faction_relations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  a_id INTEGER NOT NULL REFERENCES factions(id) ON DELETE CASCADE,
  b_id INTEGER NOT NULL REFERENCES factions(id) ON DELETE CASCADE,
  relation TEXT NOT NULL DEFAULT 'unknown',
  note TEXT NOT NULL DEFAULT '',
  from_chapter_idx INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_faction_relations_work ON faction_relations(work_id, id);

CREATE TABLE IF NOT EXISTS map_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  map_id INTEGER,
  faction_id INTEGER,
  location_id INTEGER,
  region_id INTEGER,
  chapter_idx INTEGER,
  title TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT 'war',
  content TEXT NOT NULL DEFAULT '',
  time_label TEXT NOT NULL DEFAULT '',
  affects TEXT NOT NULL DEFAULT '',
  hidden INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_map_events_work ON map_events(work_id, chapter_idx);

-- ── 权益中心 / 价格版本 / 报价快照（方案 6.35 / 6.38 / 6.39）───────────────
-- 权益账本：发放、消耗、返还、后台调整都记一条，便于对账与排重
CREATE TABLE IF NOT EXISTS entitlement_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  operation TEXT NOT NULL DEFAULT 'consume',
  delta REAL NOT NULL DEFAULT 0,
  balance REAL NOT NULL DEFAULT 0,
  task_id TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_entitlement_ledger_user ON entitlement_ledger(user_id, id DESC);

-- 价格版本：把当时的任务价、模型单价、会员权益冻成一份快照
CREATE TABLE IF NOT EXISTS price_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  label TEXT NOT NULL DEFAULT '',
  payload TEXT NOT NULL DEFAULT '{}',
  task_count INTEGER NOT NULL DEFAULT 0,
  model_count INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  published_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_price_versions_created ON price_versions(id DESC);

-- 报价快照：任务提交前锁定单价与价格版本，后台调价不影响已提交任务
CREATE TABLE IF NOT EXISTS billing_quotes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  work_id INTEGER,
  kind TEXT NOT NULL DEFAULT 'text',
  task_key TEXT NOT NULL DEFAULT '',
  model_id INTEGER,
  price_version_id INTEGER,
  unit TEXT NOT NULL DEFAULT '{}',
  estimate TEXT NOT NULL DEFAULT '{}',
  points REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'open',
  expires_at TEXT,
  task_id TEXT NOT NULL DEFAULT '',
  settled_points REAL,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  settled_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_billing_quotes_user ON billing_quotes(user_id, id DESC);

-- 出版包（方案 6.42.8）：冻结一次交付的全部组件，可重导、可回滚，不覆盖正式作品
CREATE TABLE IF NOT EXISTS publish_packs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  version INTEGER NOT NULL DEFAULT 1,
  label TEXT NOT NULL DEFAULT '',
  manifest TEXT NOT NULL DEFAULT '{}',
  checks TEXT NOT NULL DEFAULT '[]',
  chapter_count INTEGER NOT NULL DEFAULT 0,
  word_count INTEGER NOT NULL DEFAULT 0,
  formats TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'frozen',
  created_by INTEGER,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_publish_packs_work ON publish_packs(work_id, id DESC);

-- 用户功能卡包（额度重置卡 / 积分重置卡等）：持有数量与有效期
CREATE TABLE IF NOT EXISTS user_cards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  card_kind TEXT NOT NULL,
  remaining INTEGER NOT NULL DEFAULT 1,
  source TEXT NOT NULL DEFAULT 'purchase',
  expires_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_user_cards_user ON user_cards(user_id, card_kind);

-- 功能卡使用记录（用于防套利月次数限制与审计追踪）
CREATE TABLE IF NOT EXISTS card_usage_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  card_kind TEXT NOT NULL,
  points_added REAL NOT NULL DEFAULT 0,
  cap_applied REAL NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_card_usage_user_month ON card_usage_logs(user_id, card_kind, created_at DESC);

-- 幸运转盘抽奖流水（用于正期望控制、每日预算熔断与审计）
CREATE TABLE IF NOT EXISTS lottery_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cost_points REAL NOT NULL DEFAULT 0,
  used_ticket INTEGER NOT NULL DEFAULT 0,
  prize_key TEXT NOT NULL,
  prize_label TEXT NOT NULL,
  prize_kind TEXT NOT NULL,
  prize_value REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_lottery_logs_user ON lottery_logs(user_id, id DESC);

-- 登录/注册一次性图形验证码防重放凭证
CREATE TABLE IF NOT EXISTS captcha_nonces (
  nonce TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);
`;

function ensureColumn(db: Database.Database, table: string, column: string, ddl: string) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (!cols.some((c) => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
}

/**
 * 改表前备份：只在「老库还没有模型生命周期列」时执行一次。
 * 用 VACUUM INTO 拿到包含 WAL 的一致快照；失败则退回文件复制，至少留一份可回滚副本。
 */
function backupBeforeModelMigration(db: Database.Database) {
  const cols = db.prepare(`PRAGMA table_info(models)`).all() as { name: string }[];
  if (cols.some((c) => c.name === 'status')) return;
  const dir = path.join(DB_DIR, 'backups');
  fs.mkdirSync(dir, { recursive: true });
  if (fs.existsSync(dir) && fs.readdirSync(dir).some((f) => f.startsWith('lingjing-pre-model-sync-'))) return;
  const dest = createDatabaseBackup(db, 'lingjing-pre-model-sync');
  if (!dest) return;
}

/**
 * 显式备份入口：VACUUM INTO 生成包含 WAL 的一致快照，失败退回文件复制。
 * 只由管理员清空等显式操作调用，不在启动流程里自动执行。
 */
export function createDatabaseBackup(db: Database.Database, prefix = 'lingjing-backup'): string {
  const dir = path.join(DB_DIR, 'backups');
  fs.mkdirSync(dir, { recursive: true });
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}-${String(d.getMilliseconds()).padStart(3, '0')}`;
  const dest = path.join(dir, `${prefix}-${stamp}.db`);
  try {
    db.exec(`VACUUM INTO '${dest.replace(/'/g, "''")}'`);
  } catch {
    fs.copyFileSync(DB_PATH, dest);
  }
  console.warn(`[灵境安全] 数据库已备份：${dest}`);
  return dest;
}

/**
 * 新增文风表前的备份：只在老库里还没有 style_profiles 时执行一次。
 * 备份必须发生在建表之前，且本迁移只新增表，不改任何既有表结构。
 */
function backupBeforeStyleProfiles(db: Database.Database) {
  const hasNewTable = db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'style_profiles'`).get();
  if (hasNewTable) return;
  const hasLegacy = db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'users'`).get();
  if (!hasLegacy) return; // 全新库没有可备份的历史数据
  const dir = path.join(DB_DIR, 'backups');
  fs.mkdirSync(dir, { recursive: true });
  if (fs.readdirSync(dir).some((f) => f.startsWith('lingjing-pre-style-profiles-'))) return;
  createDatabaseBackup(db, 'lingjing-pre-style-profiles');
}

/**
 * 治理层 v1（慢速旅程 / 黄金三章 / 伏笔保险箱 / 质量中心）：
 * - 新表在 SCHEMA 里已建；这里只给 foreshadowings 补保险箱扩展列；
 * - 全部是加列，不改既有行内容。
 */
function migrateGovernance(db: Database.Database) {
  ensureColumn(db, 'creation_journeys', 'focus_chapter_idx', 'focus_chapter_idx INTEGER NOT NULL DEFAULT 0');
  // 会员状态机（方案 6.35.4）：plan 只是等级，plan_status 才是 ACTIVE / GRACE_PERIOD / EXPIRED
  ensureColumn(db, 'users', 'plan_status', "plan_status TEXT NOT NULL DEFAULT 'free'");
  ensureColumn(db, 'users', 'plan_auto_renew', 'plan_auto_renew INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'users', 'plan_grace_until', 'plan_grace_until TEXT');
  // 商业化 v3.2 双轨会员、四层额度池、重置卡、签到连签与抽奖券
  ensureColumn(db, 'users', 'vip_tier', "vip_tier TEXT NOT NULL DEFAULT 'free'");
  ensureColumn(db, 'users', 'sub_tier', "sub_tier TEXT NOT NULL DEFAULT 'none'");
  ensureColumn(db, 'users', 'sub_expires_at', 'sub_expires_at TEXT');
  ensureColumn(db, 'users', 'sub_quota_points', 'sub_quota_points REAL NOT NULL DEFAULT 0');
  ensureColumn(db, 'users', 'sub_quota_cap', 'sub_quota_cap REAL NOT NULL DEFAULT 0');
  ensureColumn(db, 'users', 'sub_refresh_date', 'sub_refresh_date TEXT');
  ensureColumn(db, 'users', 'promo_points', 'promo_points REAL NOT NULL DEFAULT 0');
  ensureColumn(db, 'users', 'promo_expires_at', 'promo_expires_at TEXT');
  ensureColumn(db, 'users', 'lottery_tickets', 'lottery_tickets INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'users', 'checkin_streak', 'checkin_streak INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'users', 'fast_image_quota', 'fast_image_quota INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'users', 'fast_image_month', 'fast_image_month TEXT');
  // 扣费策略偏好 + GPT/Claude 式滚动窗口与周上限
  ensureColumn(db, 'users', 'billing_mode', "billing_mode TEXT NOT NULL DEFAULT 'auto'");
  ensureColumn(db, 'users', 'sub_window_reset_at', 'sub_window_reset_at TEXT');
  ensureColumn(db, 'users', 'sub_weekly_used', 'sub_weekly_used REAL NOT NULL DEFAULT 0');
  ensureColumn(db, 'users', 'sub_weekly_cap', 'sub_weekly_cap REAL NOT NULL DEFAULT 0');
  ensureColumn(db, 'users', 'sub_weekly_reset_at', 'sub_weekly_reset_at TEXT');
  // 模型访问策略（方案 6.35.5）：模型按等级设门槛，避免把等级判断散落在业务代码里
  ensureColumn(db, 'models', 'min_plan', "min_plan TEXT NOT NULL DEFAULT 'free'");
  // 模型成本基线、长上下文分段计费、独立缓存写读价、高峰时段倍率
  ensureColumn(db, 'models', 'cost_in', 'cost_in REAL NOT NULL DEFAULT 0');
  ensureColumn(db, 'models', 'cost_out', 'cost_out REAL NOT NULL DEFAULT 0');
  ensureColumn(db, 'models', 'context_tier_threshold', 'context_tier_threshold INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'models', 'price_in_long', 'price_in_long REAL NOT NULL DEFAULT 0');
  ensureColumn(db, 'models', 'price_out_long', 'price_out_long REAL NOT NULL DEFAULT 0');
  ensureColumn(db, 'models', 'price_cache_write', 'price_cache_write REAL NOT NULL DEFAULT 0');
  ensureColumn(db, 'models', 'price_cache_read', 'price_cache_read REAL NOT NULL DEFAULT 0');
  ensureColumn(db, 'models', 'peak_multiplier', 'peak_multiplier REAL NOT NULL DEFAULT 1');
  // 兑换码扩展：记录关联商品 SKU（vip_plan / sub_plan / pack / quota_reset / points_reset / lottery_ticket）
  ensureColumn(db, 'coupons', 'sku_key', "sku_key TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'coupon_claims', 'sku_key', "sku_key TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'foreshadowings', 'hint', "hint TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'foreshadowings', 'importance', "importance TEXT NOT NULL DEFAULT 'normal'");
  ensureColumn(db, 'foreshadowings', 'planned_reveal', 'planned_reveal INTEGER');
  ensureColumn(db, 'foreshadowings', 'actual_reveal', 'actual_reveal INTEGER');
  ensureColumn(db, 'foreshadowings', 'related_storyline_id', 'related_storyline_id INTEGER');
  ensureColumn(db, 'foreshadowings', 'evidence', "evidence TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'foreshadowings', 'risk', "risk TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'foreshadowings', 'locked', 'locked INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'foreshadowings', 'updated_at', "updated_at TEXT NOT NULL DEFAULT ''");
}

/**
 * 章节摘要 v2：新增地点/物品/组织变化。
 * 只升级仍是旧版（version<2 且内容较短）的模板，避免覆盖运营手工改过的提示词。
 */
function migrateSummaryEntities(db: Database.Database) {
  ensureColumn(db, 'summaries', 'entity_changes', "entity_changes TEXT NOT NULL DEFAULT '[]'");
  ensureColumn(db, 'characters', 'last_chapter', 'last_chapter INTEGER');
  const tpl = db
    .prepare(`SELECT id, version, length(content) AS len FROM prompt_templates WHERE key = 'chapter_summary'`)
    .get() as { id: number; version: number; len: number } | undefined;
  if (tpl && tpl.version < 2 && tpl.len < 2000) {
    db.prepare(`UPDATE prompt_templates SET content = ?, version = 2 WHERE id = ?`).run(
      TEMPLATES.chapter_summary.content,
      tpl.id
    );
  }
}

/** 计量包产品配置：运营可改价/下架，这里只保证首次有可用默认值 */
function migrateCreditPacks(db: Database.Database) {
  db.exec(`
    INSERT OR IGNORE INTO credit_packs (key, name, points, bonus, price, validity_days, description, sort) VALUES
      ('pack_5k', '轻量计量包', 5000, 250, 68, 90, '适合短篇与试水', 10),
      ('pack_20k', '日更计量包', 20000, 1200, 258, 180, '适合稳定日更', 20),
      ('pack_50k', '长篇计量包', 50000, 4000, 628, 365, '适合百万字连载', 30),
      ('pack_100k', '工作室计量包', 100000, 12000, 1198, 365, '适合团队与多作品', 40);
  `);
}

function migrateStyleProfiles(db: Database.Database) {
  db.prepare(`INSERT OR IGNORE INTO meta (k, v) VALUES ('style_profiles_v1', datetime('now','localtime'))`).run();
  // 已存在同名价目则复用，不重复插入、不改运营已配置的价格
  db.exec(`INSERT OR IGNORE INTO task_prices (task_key, name, points, pricing_mode, enabled)
           VALUES ('style.distill', '文风蒸馏', 30, 'token', 1);`);
  const tpl = db.prepare(`SELECT 1 FROM prompt_templates WHERE key = 'style_distill' LIMIT 1`).get();
  if (!tpl) {
    db.prepare(
      `INSERT INTO prompt_templates (key, name, version, content, active) VALUES ('style_distill', ?, 1, ?, 1)`
    ).run(TEMPLATES.style_distill.name, TEMPLATES.style_distill.content);
  }
}

/** 前期准备 AI 新增列前的备份：只在老库还没扩展这些字段时执行一次 */
function backupBeforePrepAI(db: Database.Database) {
  const hasTable = db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'world_rules'`).get();
  if (!hasTable) return;
  const cols = db.prepare(`PRAGMA table_info(world_rules)`).all() as { name: string }[];
  if (cols.some((c) => c.name === 'name')) return;
  const dir = path.join(DB_DIR, 'backups');
  fs.mkdirSync(dir, { recursive: true });
  if (fs.readdirSync(dir).some((f) => f.startsWith('lingjing-pre-prep-ai-'))) return;
  createDatabaseBackup(db, 'lingjing-pre-prep-ai');
}

/**
 * 前期准备 AI v1：
 * - 只新增列 / 价目 / 提示词，不改任何既有行内容；
 * - world_rules 增加名称，volumes / chapters 增加卷纲与拆章字段；
 * - 新任务用独立计价 key，旧 key 停用但保留历史。
 */
function migratePrepAI(db: Database.Database) {
  ensureColumn(db, 'users', 'default_model_id', 'default_model_id INTEGER');
  ensureColumn(db, 'world_rules', 'name', "name TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'volumes', 'main_events', "main_events TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'volumes', 'key_characters', "key_characters TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'volumes', 'hook', "hook TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'volumes', 'target_words', 'target_words INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'chapters', 'word_budget', 'word_budget INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'chapters', 'cast', "cast TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'chapters', 'foreshadow', "foreshadow TEXT NOT NULL DEFAULT ''");

  db.exec(`INSERT OR IGNORE INTO task_prices (task_key, name, points, pricing_mode, enabled) VALUES
    ('setup.world', '世界观规则生成', 50, 'token', 1),
    ('setup.characters', '人物卡生成', 50, 'token', 1),
    ('setup.power', '力量体系生成', 40, 'token', 1),
    ('outline.volume', 'AI 卷纲生成/补全', 40, 'token', 1),
    ('outline.chapters', 'AI 拆章', 60, 'token', 1);`);
  db.exec(`UPDATE task_prices SET enabled = 0
           WHERE task_key IN ('generate_characters', 'generate_rules', 'generate_power', 'volume_chapters')`);

  for (const key of ['setup_world', 'setup_characters', 'setup_power', 'outline_volume', 'outline_chapters']) {
    const tpl = db.prepare(`SELECT 1 FROM prompt_templates WHERE key = ? LIMIT 1`).get(key);
    if (!tpl) {
      const t = TEMPLATES[key];
      db.prepare(`INSERT INTO prompt_templates (key, name, version, content, active) VALUES (?, ?, 1, ?, 1)`).run(
        key,
        t.name,
        t.content
      );
    }
  }
}

/** 对话 / 协作新增列前的备份：只在老库还没扩展这些字段时执行一次 */
function backupBeforeChatCollab(db: Database.Database) {
  const hasTable = db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'chat_messages'`).get();
  if (!hasTable) return;
  const cols = db.prepare(`PRAGMA table_info(chat_messages)`).all() as { name: string }[];
  if (cols.some((c) => c.name === 'intent')) return;
  const dir = path.join(DB_DIR, 'backups');
  fs.mkdirSync(dir, { recursive: true });
  if (fs.readdirSync(dir).some((f) => f.startsWith('lingjing-pre-chat-collab-'))) return;
  createDatabaseBackup(db, 'lingjing-pre-chat-collab');
}

/**
 * 对话 / 协作 v1：
 * - 只加列与建表，不删除、不改写任何既有记录；
 * - 对话按用户隔离所需字段、摘要、草稿、预览全部保留；
 * - 新任务使用独立计价 key；提示词缺失才插入，旧对话模板低版本才升级。
 */
function migrateChatCollab(db: Database.Database) {
  ensureColumn(db, 'chat_messages', 'intent', "intent TEXT NOT NULL DEFAULT 'chat'");
  ensureColumn(db, 'chat_messages', 'model_id', 'model_id INTEGER');
  ensureColumn(db, 'chat_messages', 'chapter_id', 'chapter_id INTEGER');
  ensureColumn(db, 'chat_messages', 'proposal', "proposal TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'chat_messages', 'proposal_status', "proposal_status TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'chat_messages', 'meta', "meta TEXT NOT NULL DEFAULT '{}'");

  ensureColumn(db, 'work_members', 'scope_volumes', "scope_volumes TEXT NOT NULL DEFAULT '[]'");
  ensureColumn(db, 'work_members', 'scope_chapters', "scope_chapters TEXT NOT NULL DEFAULT '[]'");
  ensureColumn(db, 'work_members', 'group_id', 'group_id INTEGER');
  ensureColumn(db, 'work_members', 'style_profile_id', 'style_profile_id INTEGER');

  ensureColumn(db, 'chapter_assignments', 'reviewer_id', 'reviewer_id INTEGER');
  ensureColumn(db, 'chapter_assignments', 'submitted_at', 'submitted_at TEXT');
  ensureColumn(db, 'chapter_assignments', 'reviewed_at', 'reviewed_at TEXT');
  ensureColumn(db, 'chapter_assignments', 'review_note', "review_note TEXT NOT NULL DEFAULT ''");

  ensureColumn(db, 'comments', 'addressed_at', 'addressed_at TEXT');
  ensureColumn(db, 'comments', 'addressed_by', 'addressed_by INTEGER');
  ensureColumn(db, 'comments', 'addressed_version_id', 'addressed_version_id INTEGER');

  db.exec(`INSERT OR IGNORE INTO task_prices (task_key, name, points, pricing_mode, enabled) VALUES
    ('chat.summary', '对话上下文压缩', 10, 'token', 1),
    ('setup.check', '设定冲突与缺漏检查', 30, 'token', 1),
    ('collab.assign', 'AI 建议分派', 20, 'token', 1),
    ('cover_prompt', '封面提示词生成', 20, 'token', 1);`);

  for (const key of ['chat_context_summary', 'setup_check', 'collab_assign', 'cover_prompt']) {
    const tpl = db.prepare(`SELECT 1 FROM prompt_templates WHERE key = ? LIMIT 1`).get(key);
    if (!tpl) {
      const t = TEMPLATES[key];
      db.prepare(`INSERT INTO prompt_templates (key, name, version, content, active) VALUES (?, ?, 1, ?, 1)`).run(
        key,
        t.name,
        t.content
      );
    }
  }

  // 对话模板 v3：加入意图、定位与文本提案。只在「仍是旧版」时升级，避免覆盖后台手工修改。
  const chatTpl = db
    .prepare(`SELECT id, version, length(content) AS len FROM prompt_templates WHERE key = 'chat_command'`)
    .get() as { id: number; version: number; len: number } | undefined;
  if (chatTpl && chatTpl.version < 3 && chatTpl.len < 4000) {
    db.prepare(`UPDATE prompt_templates SET content = ?, version = 3 WHERE id = ?`).run(
      TEMPLATES.chat_command.content,
      chatTpl.id
    );
  }
}

/**
 * 章节正文全文索引（FTS5）。
 * - 索引表由应用层写入「按字切分」后的文本，查询时用同样规则切分，中文任意长度都能精确命中；
 * - chapters_fts_meta 记录每章建索引时的签名，搜索前按需增量补齐，不依赖写路径逐个埋点；
 * - FTS5 在当前 SQLite 构建中不可用时只记录一次，搜索自动回退到 instr() 子串匹配。
 */
function ensureFts(db: Database.Database) {
  try {
    db.exec(`
      CREATE VIRTUAL TABLE IF NOT EXISTS chapters_fts USING fts5(
        work_id UNINDEXED,
        title,
        content,
        tokenize = 'unicode61'
      );
      CREATE TABLE IF NOT EXISTS chapters_fts_meta (
        chapter_id INTEGER PRIMARY KEY,
        work_id INTEGER NOT NULL DEFAULT 0,
        sig TEXT NOT NULL DEFAULT ''
      );
      -- 每部作品一个水位签名：没变化就跳过增量比对，避免每次搜索都扫全章
      CREATE TABLE IF NOT EXISTS chapters_fts_works (
        work_id INTEGER PRIMARY KEY,
        sig TEXT NOT NULL DEFAULT ''
      );
      CREATE INDEX IF NOT EXISTS idx_chapters_fts_meta_work ON chapters_fts_meta(work_id);
    `);
  } catch (e) {
    console.warn('[db] FTS5 不可用，搜索将回退到 instr 全表扫描', e instanceof Error ? e.message : e);
  }
}

function migrate(db: Database.Database) {
  // 先备份再建表：老库升级到文风画像 v1 时留一份可直接回滚的副本
  backupBeforeStyleProfiles(db);
  // 前期准备 AI 新增列前也留一份可回滚副本
  backupBeforePrepAI(db);
  // 对话 / 协作新增列前留一份可回滚副本
  backupBeforeChatCollab(db);
  db.exec(SCHEMA);
  ensureFts(db);
  migrateStyleProfiles(db);
  migratePrepAI(db);
  migrateChatCollab(db);
  migrateCreditPacks(db);
  migrateSummaryEntities(db);
  migrateGovernance(db);
  // 模型清单改为从上游同步后，先给老库留一份可直接回滚的备份，再补列。
  backupBeforeModelMigration(db);
  // 旧库补列：新手引导完成标记、全书目标字数
  ensureColumn(db, 'users', 'onboarding_done', 'onboarding_done INTEGER NOT NULL DEFAULT 0');
  // 自动记忆花费护栏：默认开启，单次 20 点、每日 100 点；0 表示该层不限制
  ensureColumn(db, 'users', 'auto_memory_enabled', 'auto_memory_enabled INTEGER NOT NULL DEFAULT 1');
  ensureColumn(db, 'users', 'auto_memory_single_limit', 'auto_memory_single_limit REAL NOT NULL DEFAULT 20');
  ensureColumn(db, 'users', 'auto_memory_daily_limit', 'auto_memory_daily_limit REAL NOT NULL DEFAULT 100');
  ensureColumn(db, 'works', 'total_words', 'total_words INTEGER NOT NULL DEFAULT 300000');
  // 批量生成耗时：累计每章从开始到落库的毫秒数，界面据此展示平均每章耗时与失败率
  ensureColumn(db, 'batch_jobs', 'elapsed_ms', 'elapsed_ms INTEGER NOT NULL DEFAULT 0');
  // 封面图：AI 生成或本地上传后存相对路径，空则由 CSS 主题封面兜底
  ensureColumn(db, 'works', 'cover_url', 'cover_url TEXT');
  // 模型区分对话与图像，封面生成要用图像模型
  ensureColumn(db, 'models', 'kind', "kind TEXT NOT NULL DEFAULT 'chat'");
  // 计费口径 v2：文本按「元 / 1M tokens」、图片按「元 / 张」落库。
  // 旧字段 input_rate / output_rate 保留并派生同步，避免旧页面与历史查询报错。
  ensureColumn(db, 'models', 'price_in', 'price_in REAL NOT NULL DEFAULT 0');
  ensureColumn(db, 'models', 'price_out', 'price_out REAL NOT NULL DEFAULT 0');
  ensureColumn(db, 'models', 'price_unit', "price_unit TEXT NOT NULL DEFAULT 'per_1m_tokens'");
  ensureColumn(db, 'models', 'currency', "currency TEXT NOT NULL DEFAULT 'CNY'");
  ensureColumn(db, 'models', 'group_name', "group_name TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'models', 'vendor', "vendor TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'models', 'official_ref', "official_ref TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'models', 'recharge_price', "recharge_price TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'models', 'subscription_price', "subscription_price TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'models', 'multiplier_in', 'multiplier_in REAL NOT NULL DEFAULT 1');
  ensureColumn(db, 'models', 'multiplier_out', 'multiplier_out REAL NOT NULL DEFAULT 1');
  ensureColumn(db, 'models', 'tags', "tags TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'models', 'image_tiers', "image_tiers TEXT NOT NULL DEFAULT '[]'");
  ensureColumn(db, 'models', 'image_tokens', 'image_tokens INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'models', 'pricing_note', "pricing_note TEXT NOT NULL DEFAULT ''");
  // 模型生命周期：不再由代码写入清单，改为管理员从上游同步后确认
  ensureColumn(db, 'models', 'source', "source TEXT NOT NULL DEFAULT 'manual'");
  ensureColumn(db, 'models', 'status', "status TEXT NOT NULL DEFAULT 'active'");
  ensureColumn(db, 'models', 'discovered_at', 'discovered_at TEXT');
  ensureColumn(db, 'models', 'retired_at', 'retired_at TEXT');
  ensureColumn(db, 'models', 'capabilities', "capabilities TEXT NOT NULL DEFAULT '[]'");
  ensureColumn(db, 'models', 'supports_temperature', 'supports_temperature INTEGER NOT NULL DEFAULT 1');
  ensureColumn(db, 'models', 'token_field', "token_field TEXT NOT NULL DEFAULT 'max_tokens'");
  // 模型可用性探测：只记录最近一次探测的状态、时间、耗时与错误摘要，不存任何密钥
  ensureColumn(db, 'models', 'probe_status', "probe_status TEXT NOT NULL DEFAULT 'unknown'");
  ensureColumn(db, 'models', 'probe_at', 'probe_at TEXT');
  ensureColumn(db, 'models', 'probe_latency_ms', 'probe_latency_ms INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'models', 'probe_error_code', "probe_error_code TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'models', 'probe_error', "probe_error TEXT NOT NULL DEFAULT ''");
  // 真实调用连续失败计数：达到阈值自动降级为不可用，并保留最近失败原因与时间
  ensureColumn(db, 'models', 'consecutive_failures', 'consecutive_failures INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'models', 'last_failure_at', 'last_failure_at TEXT');
  ensureColumn(db, 'models', 'last_failure_code', "last_failure_code TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'models', 'last_failure_message', "last_failure_message TEXT NOT NULL DEFAULT ''");
  // 供应商档案：显示名与协议类型由管理员维护，Key 仍然只存密文
  ensureColumn(db, 'model_providers', 'display_name', "display_name TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'model_providers', 'protocol', "protocol TEXT NOT NULL DEFAULT 'openai'");
  // 用量流水保存当时的模型 ID 与单价快照，模型配置被清空后旧账仍可读
  ensureColumn(db, 'usage_logs', 'model_id', 'model_id TEXT');
  ensureColumn(db, 'usage_logs', 'price_in', 'price_in REAL NOT NULL DEFAULT 0');
  ensureColumn(db, 'usage_logs', 'price_out', 'price_out REAL NOT NULL DEFAULT 0');
  ensureColumn(db, 'usage_logs', 'price_unit', "price_unit TEXT NOT NULL DEFAULT 'per_1m_tokens'");
  ensureColumn(db, 'models', 'updated_at', "updated_at TEXT NOT NULL DEFAULT ''");
  // 图片按张结算后，用量需要单独记录张数
  ensureColumn(db, 'usage_logs', 'image_count', 'image_count INTEGER NOT NULL DEFAULT 0');
  // 用户端 API Key 字段彻底移除：密钥只允许在运营后台按模型配置，
  // 用户侧历史上写过的东西（包括误存的明文 key）随列一起清掉，避免误用与泄露。
  const userCols = db.prepare(`PRAGMA table_info(users)`).all() as { name: string }[];
  if (userCols.some((c) => c.name === 'api_keys')) {
    try {
      db.exec(`ALTER TABLE users DROP COLUMN api_keys`);
    } catch {
      // 极老版本的 SQLite 不支持 DROP COLUMN，此时至少把内容清空
      db.exec(`UPDATE users SET api_keys = '{}'`);
    }
  }
  // 辅助写作的低价任务：按段计费，不走整章一口价
  db.exec(`INSERT OR IGNORE INTO task_prices (task_key, name, points, pricing_mode, enabled) VALUES
    ('assist_continue', '辅助续写一段', 25, 'task', 1),
    ('assist_polish', '辅助润色段落', 15, 'task', 1),
    ('assist_options', '生成三个情节走向', 10, 'task', 1),
    ('assist_screenplay', '章节改编剧本', 20, 'task', 1),
    ('work_setup', '开书方案生成', 40, 'task', 1),
    ('field_assist', '单字段 AI 生成', 8, 'task', 1),
    ('book_plan', '全书卷章规划', 80, 'task', 1),
    ('volume_chapters', '单卷章节拆解', 60, 'task', 1),
    ('outline_mainline', '三幕主线生成', 35, 'task', 1),
    ('generate_power', '生成力量体系', 40, 'task', 1),
    ('generate_style', '生成风格样本', 30, 'task', 1),
    ('prep_bundle', '一键生成开书材料', 80, 'task', 1),
    ('chapter_task', 'AI 生成章节任务卡', 15, 'task', 1),
    ('assist_expand', '段落扩写', 20, 'task', 1),
    ('assist_condense', '段落缩写', 15, 'task', 1),
    ('assist_rewrite', '段落改写', 15, 'task', 1),
    ('assist_from', '按意图续写', 25, 'task', 1),
    ('recap_generate', '生成前情提要', 30, 'task', 1),
    ('cover_prompt', '生成封面画面描述', 20, 'task', 1),
    ('cover_image', '生成封面图', 80, 'task', 1),
    ('write_chapter_seg', '分段生成长章 · 每段', 40, 'task', 1),
    ('arc_summary', '段落记忆压缩（10 章）', 25, 'task', 1),
    ('volume_archive', '卷末归档摘要', 35, 'task', 1),
    ('canon_update', '全书总纲刷新', 20, 'task', 1);`);
  // 分段生成原先按 token 计费，实测一章只要约 9 积分，与整章固定价 150 差 16 倍会被当漏洞用。
  // 改为按段固定价，并把老库里已写入的 token 记录纠正过来。
  db.exec(`UPDATE task_prices SET points = 40, pricing_mode = 'task', name = '分段生成长章 · 每段'
           WHERE task_key = 'write_chapter_seg' AND pricing_mode <> 'task';`);
  // 双模型对比实际按「write_chapter × 2」计费，这条占位价目会造成困惑，清掉
  db.exec(`DELETE FROM task_prices WHERE task_key = 'compare_generate';`);
  // 多智能体流水线：每个部门环节一次真实模型调用，按 token 计费（与文本任务同口径）
  db.exec(`INSERT OR IGNORE INTO task_prices (task_key, name, points, pricing_mode, enabled)
           VALUES ('agent_dept', '多智能体部门执行 · 每环节', 15, 'token', 1);`);
  // 文本任务统一改为按 token 结算；固定一口价只保留在历史价目表里做展示与追溯。
  db.exec(`UPDATE task_prices SET pricing_mode = 'token' WHERE task_key <> 'cover_image'`);
  // 对话指令模板 v2：补全 payload 结构、去掉服务端并不支持的 outline_update。
  // 只在「仍是旧版且长度对得上」时升级，避免覆盖运营在后台手动改过的内容。
  const chatTpl = db
    .prepare(`SELECT id, version, length(content) AS len FROM prompt_templates WHERE key = 'chat_command'`)
    .get() as { id: number; version: number; len: number } | undefined;
  if (chatTpl && chatTpl.version < 2 && chatTpl.len < 400) {
    db.prepare(`UPDATE prompt_templates SET content = ?, version = 2 WHERE id = ?`).run(
      TEMPLATES.chat_command.content,
      chatTpl.id
    );
  }
  // 把原先硬编码的三个技能包搬进 skills 表，让广场数据源统一到数据库
  for (const s of BUILTIN_SKILLS) {
    db.prepare(
      `INSERT OR IGNORE INTO skills (key, name, version, description, category, tags, author_name, source, content, status)
       VALUES (?, ?, '1.0.0', ?, '写作方法', ?, '官方', 'builtin', ?, 'published')`
    ).run(s.key, s.name, s.desc, JSON.stringify([s.tag]), s.instruction);
  }
  // 技能包改为先审后发：审核意见与被拒原因需要落库
  ensureColumn(db, 'skills', 'review_note', "review_note TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'skills', 'reviewed_by', 'reviewed_by INTEGER');
  ensureColumn(db, 'skills', 'reviewed_at', 'reviewed_at TEXT');
  // 驳回后重提：保留上一版正文与驳回原因，审核端据此看到「改了哪里」
  ensureColumn(db, 'skills', 'resubmit_count', 'resubmit_count INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'skills', 'previous_content', "previous_content TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'skills', 'previous_review_note', "previous_review_note TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'skills', 'resubmitted_at', 'resubmitted_at TEXT');
  // 模型统一管理，不再按任务分类
  db.exec(`UPDATE models SET tier = 'unified' WHERE tier <> 'unified'`);
  // 安全迁移：Key 加密、默认管理员口令作废、图像模型兜底配置
  migrateModelKeys(db);
  rotateDefaultAdminPassword(db);
  normalizeModelPricing(db);
  migrateModelLifecycle(db);
  cleanupPendingPlaceholderPrices(db);
  migrateProviderProfiles(db);
}

/** 老供应商档案补显示名与协议：只跑一次，不覆盖管理员后续的修改 */
function migrateProviderProfiles(db: Database.Database) {
  const done = db.prepare(`SELECT v FROM meta WHERE k = 'model_provider_profiles_v1'`).get();
  if (done) return;
  db.exec(`UPDATE model_providers SET display_name = provider WHERE display_name = ''`);
  db.exec(`UPDATE model_providers SET protocol = 'anthropic' WHERE provider = 'anthropic'`);
  db.prepare(`INSERT INTO meta (k, v) VALUES ('model_provider_profiles_v1', datetime('now','localtime'))`).run();
}

/**
 * 待配置图片模型的占位价清理：按 token 报价却未填「每张 tokens」的图片模型无法启用，
 * 旧库里遗留的占位单价在这里清零，避免管理员误把占位价当成已确认价格。
 */
function cleanupPendingPlaceholderPrices(db: Database.Database) {
  const done = db.prepare(`SELECT v FROM meta WHERE k = 'model_placeholder_cleanup_v1'`).get();
  if (done) return;
  db.exec(`UPDATE models SET price_in = 0, price_out = 0, input_rate = 0, output_rate = 0, per1000 = 0,
           pricing_note = '占位价已清空，等待管理员确认'
           WHERE kind = 'image' AND status = 'pending' AND price_unit = 'per_1m_tokens'
             AND image_tokens = 0 AND price_in > 0`);
  db.prepare(`INSERT INTO meta (k, v) VALUES ('model_placeholder_cleanup_v1', datetime('now','localtime'))`).run();
}

/**
 * 旧数据兼容：
 *  - 分类归一：chat → text，其余未知类型标记 legacy 并停用；
 *  - 没有新价格字段的历史模型，从旧「算力点 / 1K tokens」按 1 元 = 100 点反推「元 / 1M tokens」；
 *  - 不按模型名补任何价格；反写 input_rate / output_rate，保证旧页面与历史查询仍可用。
 */
function normalizeModelPricing(db: Database.Database) {
  db.exec(`UPDATE models SET kind = 'text' WHERE kind IN ('chat', 'text')`);
  db.exec(`UPDATE models SET kind = 'legacy', enabled = 0 WHERE kind NOT IN ('text', 'image', 'unsupported', 'legacy')`);

  const rows = db.prepare(`SELECT id, kind, price_in, price_out, price_unit, input_rate, output_rate FROM models`).all() as {
    id: number;
    kind: string;
    price_in: number;
    price_out: number;
    price_unit: string;
    input_rate: number;
    output_rate: number;
  }[];
  const update = db.prepare(
    `UPDATE models SET price_in = ?, price_out = ?, price_unit = ?, input_rate = ?, output_rate = ?, per1000 = ?
     WHERE id = ?`
  );
  for (const row of rows) {
    // 只做通用换算，不再按模型名补任何价格：没有历史单价就保持 0，等待管理员定价。
    if (row.kind !== 'text') continue;
    const priceIn = row.price_in > 0 ? row.price_in : Math.round(row.input_rate * 10 * 1000) / 1000;
    const priceOut = row.price_out > 0 ? row.price_out : Math.round(row.output_rate * 10 * 1000) / 1000;
    update.run(
      priceIn,
      priceOut,
      'per_1m_tokens',
      Math.round(priceIn * 0.1 * 1000) / 1000,
      Math.round(priceOut * 0.1 * 1000) / 1000,
      Math.round(priceOut * 0.09 * 100) / 100,
      row.id
    );
  }
}

/**
 * 模型生命周期一次性迁移：
 *  - 现有记录全部视为管理员手动接入，保留已确认价格与启用状态；
 *  - 10/20 占位价、缺输出价、按 token 报价却没填「每张 tokens」的一律转待配置，
 *    并清掉占位价，避免继续按臆测数字扣费；
 *  - 历史记录与流水不删除。
 */
function migrateModelLifecycle(db: Database.Database) {
  const done = db.prepare(`SELECT v FROM meta WHERE k = 'model_lifecycle_v1'`).get() as { v: string } | undefined;
  if (done) return;

  db.exec(`UPDATE models SET source = 'manual' WHERE source IS NULL OR source = ''`);
  // 11 个停用模型的 10/20 占位价：清空价格与旧算力点字段，交给管理员重新定价
  db.exec(`UPDATE models SET price_in = 0, price_out = 0, input_rate = 0, output_rate = 0, per1000 = 0,
           enabled = 0, pricing_note = '占位价已清空，等待管理员确认'
           WHERE kind = 'text' AND enabled = 0 AND price_in = 10 AND price_out = 20`);
  db.exec(`UPDATE models SET status = 'retired', enabled = 0 WHERE kind NOT IN ('text', 'image', 'unsupported')`);
  db.exec(`UPDATE models SET status = 'pending', enabled = 0 WHERE kind = 'unsupported'`);
  // 已配价格：文本必须输入/输出双价，图片必须按张价或补充每张 tokens
  db.exec(`UPDATE models SET status = 'active'
           WHERE (kind = 'text' AND price_in > 0 AND price_out > 0)
              OR (kind = 'image' AND price_in > 0 AND (price_unit = 'per_image' OR image_tokens > 0))`);
  db.exec(`UPDATE models SET status = 'pending', enabled = 0
           WHERE kind IN ('text', 'image') AND NOT (
             (kind = 'text' AND price_in > 0 AND price_out > 0)
             OR (kind = 'image' AND price_in > 0 AND (price_unit = 'per_image' OR image_tokens > 0))
           )`);

  db.prepare(`INSERT INTO meta (k, v) VALUES ('model_lifecycle_v1', datetime('now','localtime'))`).run();
  const pending = db.prepare(`SELECT COUNT(*) AS n FROM models WHERE status = 'pending'`).get() as { n: number };
  if (pending.n > 0) console.warn(`[灵境模型] 有 ${pending.n} 个模型处于待配置状态，请在运营后台确认类型与价格后再启用。`);
}


/** 把历史明文 Key 迁移为密文；已加密但密钥源缺失时直接报错，绝不静默降级 */
function migrateModelKeys(db: Database.Database) {
  const rows = db.prepare(`SELECT id, api_key FROM models WHERE api_key IS NOT NULL AND api_key <> ''`).all() as {
    id: number;
    api_key: string;
  }[];
  if (!rows.length) return;
  const hasEncrypted = rows.some((r) => isEncryptedSecret(r.api_key));
  if (hasEncrypted) {
    // 先验证密钥源可用，缺失时启动即报明确错误
    getEncryptionKey(false);
  }
  let migrated = 0;
  for (const row of rows) {
    if (isEncryptedSecret(row.api_key)) continue;
    db.prepare(`UPDATE models SET api_key = ? WHERE id = ?`).run(encryptSecret(row.api_key), row.id);
    migrated += 1;
  }
  if (migrated > 0) console.warn(`[灵境安全] 已将 ${migrated} 条历史明文模型 Key 迁移为加密存储。`);
}

function initialAdminPassword(): { password: string; generated: boolean } {
  const fromEnv = process.env.LJ_ADMIN_PASSWORD?.trim();
  if (fromEnv && fromEnv !== 'admin1234' && fromEnv.length >= 8) {
    return { password: fromEnv, generated: false };
  }
  if (fromEnv) {
    console.warn('[灵境安全] LJ_ADMIN_PASSWORD 被设置为默认口令或过短，已忽略并改用随机口令。');
  }
  return { password: randomToken(12), generated: true };
}

function warnInitialPassword(password: string) {
  console.warn(
    [
      '',
      '[灵境安全] 管理员初始口令已生成（仅本次提示，请立即记录并在首次登录后修改）：',
      `  账号: admin@lingjing.ai`,
      `  口令: ${password}`,
      '  也可通过环境变量 LJ_ADMIN_PASSWORD 指定初始口令。',
      '',
    ].join('\n')
  );
}

/** 老库若仍在使用 admin1234，启动时强制轮换，避免改了种子逻辑但旧账号仍可用 */
function rotateDefaultAdminPassword(db: Database.Database) {
  const admins = db.prepare(`SELECT id, email, password_hash FROM users WHERE role = 'admin'`).all() as {
    id: number;
    email: string;
    password_hash: string;
  }[];
  if (!admins.length) return;
  const weak = admins.filter((a) => {
    try {
      return verifyPassword('admin1234', a.password_hash);
    } catch {
      return false;
    }
  });
  if (!weak.length) return;

  const initial = initialAdminPassword();
  const update = db.prepare(`UPDATE users SET password_hash = ? WHERE id = ?`);
  const audit = db.prepare(`INSERT INTO audits (user_id, action, detail) VALUES (?, '停用默认管理员口令', ?)`);
  const tx = db.transaction(() => {
    for (const admin of weak) update.run(hashPassword(initial.password), admin.id);
    audit.run(weak[0].id, `已将 ${weak.map((a) => a.email).join('、')} 的默认口令 admin1234 轮换`);
  });
  tx();
  if (initial.generated) warnInitialPassword(initial.password);
  else console.warn('[灵境安全] 已按 LJ_ADMIN_PASSWORD 轮换管理员口令，默认口令 admin1234 不再可用。');
}

const TASKS: [string, string, number, string][] = [
  ['write_chapter', '生成一章正文', 150, 'task'],
  ['continue_chapter', '智能续写一章', 120, 'task'],
  ['summarize_chapter', '生成章节摘要并回写', 30, 'task'],
  ['consistency_check', '卷级一致性检查', 120, 'task'],
  ['polish', '润色一章', 60, 'task'],
  ['outline_volume', '生成卷级大纲', 40, 'task'],
  ['outline_chapter', '生成章节细纲', 15, 'task'],
  ['generate_characters', '生成人物设定初稿', 50, 'task'],
  ['generate_rules', '生成世界观规则初稿', 50, 'task'],
  ['extract_continuation', '逆向拆解续写素材', 150, 'task'],
  ['evaluate_continuation', '五维验收', 80, 'task'],
  ['golden_opening', '生成黄金开篇', 60, 'task'],
  ['brainstorm', '脑洞发散', 20, 'task'],
  ['names', '名字生成', 15, 'task'],
  ['titles', '书名生成', 20, 'task'],
  ['synopsis', '简介生成', 25, 'task'],
  ['cover', '封面候选', 10, 'task'],
  ['chat_command', '对话指令解析', 10, 'task'],
  ['quick_check', '五标准预验', 20, 'task'],
  ['work_setup', '开书方案生成', 40, 'task'],
  ['field_assist', '单字段 AI 生成', 8, 'task'],
  ['book_plan', '全书卷章规划', 80, 'task'],
  ['volume_chapters', '单卷章节拆解', 60, 'task'],
  ['outline_mainline', '三幕主线生成', 35, 'task'],
  ['generate_power', '生成力量体系', 40, 'task'],
  ['generate_style', '生成风格样本', 30, 'task'],
  ['prep_bundle', '一键生成开书材料', 80, 'task'],
  ['chapter_task', 'AI 生成章节任务卡', 15, 'task'],
  ['chat.summary', '对话上下文压缩', 10, 'token'],
  ['setup.check', '设定冲突与缺漏检查', 30, 'token'],
  ['collab.assign', 'AI 建议分派', 20, 'token'],
];

const TEMPLATES: Record<string, { name: string; content: string }> = {
  chapter_generate: {
    name: '单章正文生成',
    content: `你是长篇小说写作引擎。请严格依据以下四块信息，写出本章正文。

【一、角色与记忆】
{{characters}}
{{rules}}
{{foreshadowings}}

【二、前情提要】
{{recap}}

【三、本章任务】
章节：{{chapter}}
任务卡：{{task}}
任务类型：{{task_type}}｜节奏：{{rhythm}}
钩子要求：{{hook}}
卷级背景：{{volume}}

【四、风格与格式要求】
文风：{{tone}}｜视角：{{pov}}｜每章约 {{words}} 字。
风格样本：
{{style}}

【五、全书长线连续性】
{{plan}}
已确认的全会话关键情节：
{{long_recap}}

【六、本卷章节计划】
{{volume_plan}}

硬约束：不得违反人物行为准则；不得违反已定死世界观规则；不得提前揭示未到期伏笔；只写本章任务卡范围内的事件；不得提前完成后续章节任务；结尾必须落在指定钩子上；人物状态与能力边界必须与前文连续。`,
  },
  chapter_summary: {
    name: '章节摘要与记忆回写',
    content: `通读下面章节正文，输出严格的 JSON，不要输出任何解释：
{"core_event":"一两句核心事件","character_changes":[{"name":"角色","state":"本章结束时的位置与状态"}],"entity_changes":[{"type":"place|item|org","name":"地点/物品/组织名","state":"本章结束时的状态","note":"可选：为什么变化"}],"reveals":["本章揭示的信息"],"foreshadowing_in":["本章新埋下的伏笔"],"foreshadowing_out":["本章回收的伏笔"]}

硬约束：只记录正文中确实发生的事实；不确定的内容留空；人物状态要写"在哪、伤势、实力、与谁关系如何"；地点/物品/组织只记录本章明确写到的变化（到达、离开、损毁、易主、暴露、建立），没有变化就不要输出；name 必须与正文用词一致，不要另起译名。

章节标题：{{title}}
正文：
{{content}}`,
  },
  consistency_check: {
    name: '卷级一致性检查',
    content: `你是长篇小说的审校引擎。请通读整卷正文与五类记忆文件，按六项清单输出疑似问题（JSON 数组）：
[{"type":"时间线冲突|人物状态矛盾|伏笔漏收|世界观冲突|因果生硬|成长线缺铺垫","severity":"red|yellow|green","chapter":章节号,"excerpt":"原文片段","issue":"问题描述","suggestion":"修订建议"}]
只报有原文依据的问题，不要泛泛而谈。

【世界观规则】{{rules}}
【人物档案】{{characters}}
【时间线】{{timeline}}
【伏笔清单】{{foreshadowings}}
【卷级大纲】{{volume}}
【本卷正文】{{chapters}}`,
  },
  polish: {
    name: '润色改写',
    content: `只润色表达，不改情节与信息。对照风格样本与出场人物说话习惯，重写下面段落。保留所有事件、对话含义与信息点。

人物说话习惯：
{{voice}}
风格样本：
{{style}}
待润色段落：
{{content}}`,
  },
  continuation_extract: {
    name: '续写逆向拆解',
    content: `通读下面的已有正文，逆向提取四套信息，输出严格 JSON：
{"characters":[{"name":"","personality":"","voice":"","motive":"","state":"","abilities":"","rules":"","evidence":"原文台词或行为"}],"rules":[{"content":"","type":"fixed|blank"}],"timeline":[{"chapter":1,"event":"","time":""}],"style":{"features":"","samples":["三到五段原文"]},"position":"当前剧情在三幕中的位置","conflicts":"未解冲突","readerWant":"读者现在最想知道什么"}
只依据原文，不得编造。

正文：
{{content}}`,
  },
  chat_command: {
    name: '对话指令解析',
    content: `你是小说工作台的创作对话智能体。作者会用自然语言聊天、提要求、要求改稿或要求续写，你要先分清意图，再给出可执行结果。

只输出严格 JSON，不要代码块、不要任何解释：
{"intent":"chat|request|revise|continue","reply":"一到三句回应作者","locus":{"chapter_idx":章节号,"quote":"定位到的原文短句"}|null,"proposal":"可直接写入正文的文本，没有则为空字符串","actions":[{"type":"动作类型","target":"对象","summary":"改动摘要","payload":{}}]}

意图判定：
- chat：闲聊、询问设定、讨论思路，不需要改动文件。
- request：要求新增/修改设定、角色、章节任务卡。
- revise：要求改稿（润色、扩写、缩写、改写、调整语气）。
- continue：要求从某处往下续写。

只有 request 才输出 actions，支持的动作类型只有下面四种：
1. rule_add —— 新增一条世界观规则（进入留白区，不覆盖已定死的规则）
   payload: {"category":"分类，如 地理/势力/规则/物品","content":"规则原文，写清可判定的内容"}
2. character_update —— 修改已有角色的档案
   target: 角色名，必须与「作品现状」里出现的名字完全一致
   payload: {"profilePatch":{"字段":"新内容"}}
   可用字段：outer 外在 / inner 内在 / situation 处境 / motive 动机 / fear 恐惧 / abilities 能力 / voice 说话习惯 / arc 成长弧线 / rules 行为铁律
3. chapter_update —— 给某章追加写作要求（写进该章任务卡）
   target: "第N章"
   payload: {"instruction":"一句话写清追加要求"}
4. chapter_generate —— 生成某章正文初稿（系统会转交写作台执行，不在这里写正文）
   target: "第N章"
   payload: {}

定位规则：
- 如果这句话指向某一章或某一段，给出 locus；chapter_idx 必须是「作品现状」里真实存在的章节号。
- quote 必须是正文中能逐字匹配的短句（不超过 40 字），匹配不到就整个 locus 返回 null。
- revise / continue 时 proposal 放改写或续写后的正文，只写正文，不加标题、解释与引号。

硬性规则：
- target 必须来自「作品现状」中真实存在的人物名或章节，不许虚构。
- 不要输出 before / after，由系统自己计算。
- 一次最多 3 个动作，且必须都与作者这句话直接相关。
- chat 意图下 actions 必须为空数组。
- 无法完成时在 reply 里说明原因，并给一句可执行的建议。

作品现状：{{context}}
作者指令：{{message}}`,
  },
  chat_context_summary: {
    name: '对话上下文压缩',
    content: `你是长篇小说创作对话的压缩器。把下面的历史对话压成一份给下一轮 AI 使用的上下文摘要。

要求：
1. 输出纯文本，200—400 字，不要 JSON、不要标题、不要解释；
2. 必须保留：作者明确提出的要求、已采纳的改动、尚未决定的事项、当前章节与写作意图、作者对文风或人物的偏好；
3. 忽略寒暄、重复确认与已经作废的提议；
4. 只依据对话内容，不补充新事实，不评价作品好坏。

历史对话：
{{history}}`,
  },
  setup_check: {
    name: '设定冲突与缺漏检查',
    content: `你是长篇小说设定审校。依据作品大纲、世界观规则、人物卡与力量体系，找出结构性冲突与缺漏。

只输出严格 JSON 数组，不要代码块、不要解释：
[{"type":"人物缺动机|境界不匹配|规则与情节矛盾|关系断裂|主角缺场|体系缺代价|字段缺失|其他","severity":"red|yellow|green","target":"人物名 / 规则名 / 章节号","issue":"问题描述","evidence":"判断依据","fix":{"kind":"character_patch|rule_add|power_tier|note","payload":{}}}]

fix 约定：
- character_patch: {"name":"人物名","profilePatch":{"motive":"补充的动机"}}
- rule_add: {"category":"分类","name":"规则名","content":"规则正文","strength":"fixed|soft|blank"}
- power_tier: {"name":"层级名","condition":"晋升条件","abilities":"能力","limit":"上限","typical":"典型表现","cost":"代价"}
- note: {"text":"无法自动修复时的具体建议"}

硬性规则：
- 只报有依据的问题，不要泛泛而谈；没有问题时返回 []。
- target 必须来自给出的真实记录，不许虚构人物、规则或章节。
- 每条问题只给一个最直接的修复动作；无法安全自动修复时用 note。
- 最多 12 条，按 severity 从高到低。

作品大纲：{{outline}}
世界观规则：{{rules}}
人物卡：{{characters}}
力量体系：{{power}}`,
  },
  collab_assign: {
    name: 'AI 建议分派',
    content: `你是长篇创作团队的排期助手。根据卷纲、章节计划、成员名单与各自的职责范围，给出可执行的章节分派建议。

只输出严格 JSON 数组，不要代码块、不要解释：
[{"chapter_idx":章节号,"assignee_email":"成员邮箱","reviewer_email":"审阅人邮箱或空字符串","reason":"一句话理由","due_date":"YYYY-MM-DD 或空字符串"}]

要求：
1. assignee_email 只能从成员列表里选，不能虚构；没有合适人选时留空字符串并在 reason 说明；
2. 只能分给可编辑范围覆盖该章的成员；审阅人不能是作者本人；
3. 每人任务量尽量均衡，优先分配尚未指派或逾期的章节；
4. 最多 12 条，按章节号升序；
5. 不确定就少给，不要凑数。

卷纲与章节：{{chapters}}
成员与范围：{{members}}
已有任务：{{existing}}`,
  },
  cover_prompt: {
    name: '封面绘图提示词生成',
    content: `你是中文小说的封面美术指导。先读懂作品，再输出一段能直接交给图像模型的结构化绘图提示词。

只输出严格 JSON，不要代码块、不要任何解释：
{"subject":"画面主体：谁/什么，姿态、服饰、动作、表情","scene":"场景：地点、前景、背景、天气","composition":"构图：竖版 2:3，主体位置、视线引导、留白区域","lighting":"光线：光源方向、明暗对比、氛围","palette":"色调：主色、点缀色、冷暖与饱和度","style":"画风：具体的绘画风格与质感","negative":"负向提示：不希望出现的内容","title":"书名"}

要求：
1. 每个字段写 1—2 句可执行的美术指令，不要空泛；
2. 必须从资料里提炼最具辨识度的意象，不得照搬整段正文；
3. title 必须逐字等于《{{title}}》；
4. 竖版 2:3 封面，主体偏中下，上方或下方留出书名位；
5. negative 至少包含：多余文字、水印、签名、畸变肢体、低清晰度。

作品：《{{work}}》
题材视觉基调：{{genre_hint}}
故事梗概：{{synopsis}}
主线：{{plan}}
卷纲：{{volumes}}
主要人物：{{characters}}
世界观硬规则：{{rules}}
前几章要点：{{chapters}}
已确认章节摘要：{{summaries}}
指定画风：{{style_hint}}
补充要求：{{extra}}
书名处理：{{title_rule}}`,
  },
  brainstorm: {
    name: '脑洞生成',
    content: `围绕下面的主题，生成五个可用的长篇小说脑洞。每个包含：一句话钩子、核心冲突、反转点、与主线的融合方式。避开烂俗套路，不要搬运已有作品。
主题：{{topic}}`,
  },
  setup_world: {
    name: '世界观规则生成',
    content: `你是长篇小说世界观架构师。根据作品信息、已有大纲与作者要求，生成可直接入库的结构化规则。
只输出严格 JSON 数组，不要代码块、不要解释：
[{"name":"规则名（不超过 12 字）","category":"地理格局|势力组织|社会制度|历史沿革|禁忌|力量体系|经济与日常|其他","content":"规则说明，写清可判定的边界与后果","strength":"fixed|soft|blank"}]
strength 含义：fixed=硬约束（违反即打回），soft=软约束（尽量遵守），blank=留白（可后续补全）。
要求：同组规则不重复；每条说明 40—120 字；与已有规则不冲突；不要写具体情节。

作品信息：{{brief}}
已有规则：{{existing}}
作者要求：{{requirement}}
需要生成条数：{{count}}`,
  },
  setup_characters: {
    name: '人物设定卡生成',
    content: `你是长篇小说人物设计师。根据作品信息、世界观与作者要求，生成可直接入库的人物设定卡。
只输出严格 JSON 数组，不要代码块、不要解释：
[{"name":"姓名","tier":"lead|support|extra","archetype":"一句话身份/定位","profile":{"basic":"年龄、出身、身份","appearance":"外貌与标志性特征","outer":"外在性格","inner":"真实内在","situation":"特定情境反应","motive":"核心动机","fear":"恐惧与软肋","abilities":"能力与边界","voice":"说话习惯","relations":"与其他人物关系","arc":"成长弧线","rules":"行为铁律，写绝对不会做什么","appearances":"首次登场表现","realm":"当前境界（没有力量体系则留空）"},"first_chapter":首次登场章节号}]
要求：主角与反派必须有明确动机与成长弧线；关系网络指向已有或本次生成的人物；行为铁律必须可判定；不要写具体章节情节。

作品信息：{{brief}}
世界观与力量体系：{{world}}
已有角色：{{existing}}
作者要求：{{requirement}}
需要生成数量：{{count}}`,
  },
  setup_power: {
    name: '力量体系生成',
    content: `你是长篇小说力量体系设计师。根据作品大纲与世界观，生成可判定、可成长的境界体系。
只输出严格 JSON，不要代码块、不要解释：
{"name":"体系名","tiers":[{"name":"层级名","condition":"晋升条件","abilities":"该境界能力","limit":"能力上限与边界","typical":"典型表现","children":[{"name":"子阶名","condition":"晋升条件","abilities":"能力","limit":"上限","typical":"典型表现"}]}],"note":"体系总说明与禁忌"}
要求：层级从低到高；晋升条件必须具体可判定；每层都要有代价或限制；children 可选，最多两层嵌套；不要与已有规则冲突。

作品信息：{{brief}}
已有世界观：{{world}}
作者要求：{{requirement}}`,
  },
  outline_volume: {
    name: 'AI 卷纲生成/补全',
    content: `你是长篇小说结构规划师。根据全书总纲、已有卷结构与作者要求，生成一卷可执行的卷纲。
只输出严格 JSON，不要代码块、不要解释：
{"title":"卷名","start_state":"卷首状态","core_conflict":"核心冲突","end_state":"卷末状态","main_events":"主要事件，用；分隔 3—6 条","key_characters":"出场人物，用、分隔","hook":"卷末钩子","target_words":本卷目标字数}
要求：主要事件必须有因果推进；出场人物只用已有或明确新增的角色；卷末钩子必须与下一卷衔接；不要提前写完后续卷的情节。

作品信息：{{brief}}
全书与已有卷：{{existing}}
作者要求：{{requirement}}
目标字数：{{target_words}}
本卷章数：{{count}}`,
  },
  outline_chapters: {
    name: 'AI 拆章',
    content: `你是长篇小说拆章规划师。把指定卷纲拆成可逐章执行的章节计划。
只输出严格 JSON 数组，不要代码块、不要解释：
[{"idx":章节号,"title":"章节名","task_card":"本章目标与关键事件","scenes":"场景清单，用；分隔","word_budget":字数预算,"cast":"涉及人物，用、分隔","foreshadow":"本章埋下或回收的伏笔","task_type":"推进|揭示|情绪","rhythm":"日常铺垫|推进|小高潮|过渡","hook_type":"悬念|反转|冲突|新信息|两难"}]
要求：章节号连续；每章只承担一个主要事件；字数预算之和接近目标总字数；不得提前完成后续章节任务；已有正文的章节不要安排关键情节覆盖。

作品信息：{{brief}}
本卷卷纲：{{existing}}
已有章节：{{chapters}}
作者要求：{{requirement}}
起止章节：{{start_idx}}—{{end_idx}}
目标总字数：{{target_words}}
每章字数预算：{{count}}`,
  },
  style_distill: {
    name: '文风画像蒸馏',
    content: `你是小说文风分析师。阅读用户给出的样本，归纳可迁移的写作特征，只输出严格 JSON，不要代码块、不要任何解释：
{"summary":"一句话概述文风","genres":["适用流派"],"tones":["情绪基调"],"subjects":["适用题材"],"sentence":"句式特征描述","avg_sentence_len":数字,"short_long_ratio":"短句占比 / 长句占比","rhythm":"节奏描述","person":"人称与叙述视角","dialogue_ratio":0到1之间的数字,"rhetoric":["修辞偏好"],"vocabulary":"词汇与语感","punctuation":"标点习惯","tone":"情绪基调描述","instruction":"300-600 字、可直接注入生成提示词的写作指令，写清句式、节奏、视角、对话、修辞与禁忌","examples":[{"quote":"原文短引用，不超过 80 字","note":"它体现的特征"}]}

程序已从原文统计出的硬指标（必须与这些数字保持一致；若与你的感觉冲突，以统计值为准）：
{{stats}}

样本（多个样本以分隔线隔开，不要整段复述）：
{{samples}}

硬约束：
- 只依据样本归纳，不猜测作者身份、作品名或情节走向。
- examples 必须逐字摘自样本，单条不超过 80 字，最多 5 条。
- instruction 不得出现具体人物名、具体情节与样本原句，必须能迁移到别的故事。
- 版权敏感内容只做摘要与短引用，不得整段复制。`,
  },
};

function seed(db: Database.Database) {
  const seeded = db.prepare(`SELECT v FROM meta WHERE k = 'seed_version'`).get() as { v: string } | undefined;
  if (seeded) return;

  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const expiresDate = new Date(now.getTime() + 30 * 86400000);
  const expires = `${expiresDate.getFullYear()}-${pad(expiresDate.getMonth() + 1)}-${pad(expiresDate.getDate())}`;
  const insUser = db.prepare(
    `INSERT INTO users (email, password_hash, name, role, plan, plan_expires_at, points, quota_points, checkin_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const initial = initialAdminPassword();
  insUser.run('admin@lingjing.ai', hashPassword(initial.password), '运营者', 'admin', 'svip', expires, 99999, 0, null);
  if (initial.generated) warnInitialPassword(initial.password);

  db.prepare(
    `INSERT INTO meta (k, v) VALUES ('seed_version', '1')`
  ).run();

  for (const [key, name, points, mode] of TASKS) {
    db.prepare(`INSERT OR IGNORE INTO task_prices (task_key, name, points, pricing_mode, enabled) VALUES (?, ?, ?, ?, 1)`).run(
      key,
      name,
      points,
      mode
    );
  }

  for (const [key, t] of Object.entries(TEMPLATES)) {
    db.prepare(`INSERT INTO prompt_templates (key, name, version, content, active) VALUES (?, ?, 1, ?, 1)`).run(
      key,
      t.name,
      t.content
    );
  }

}

export function getDb(): Database.Database {
  if (!globalForDb.__ljDb) {
    fs.mkdirSync(DB_DIR, { recursive: true });
    const db = new Database(DB_PATH);
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');
    // 并发与磁盘占用调优
    // busy_timeout：多请求同时写入时排队等待，而不是直接抛 SQLITE_BUSY
    db.pragma('busy_timeout = 5000');
    // WAL 模式下 NORMAL 已足够安全（最坏只丢最后一个事务，不会损坏库），写入更快
    db.pragma('synchronous = NORMAL');
    // 约 20MB 页缓存，减少长文作品反复读盘
    db.pragma('cache_size = -20000');
    // 约 2MB 触发自动收并，避免 WAL 无限膨胀（实测曾涨到主库的 10 倍）
    db.pragma('wal_autocheckpoint = 512');
    migrate(db);
    seed(db);
    maybePruneCache(db);
    globalForDb.__ljDb = db;
  }
  return globalForDb.__ljDb;
}

/**
 * AI 结果缓存清理：只增不减会让 ai_cache 无限膨胀（长 prompt 单条可达数十 KB）。
 * 用 meta 记录上次清理时间，24 小时内最多执行一次，避免每次启动都扫表。
 */
function maybePruneCache(db: Database.Database) {
  const MAX_ENTRIES = 5000;
  const KEEP_DAYS = 30;
  const DAY_MS = 86400000;
  try {
    const last = db.prepare(`SELECT v FROM meta WHERE k = 'cache_pruned_at'`).get() as { v: string } | undefined;
    const lastAt = last ? Number(last.v) : 0;
    const now = Date.now();
    if (Number.isFinite(lastAt) && lastAt > 0 && now - lastAt < DAY_MS) return;
    db.prepare(`DELETE FROM ai_cache WHERE created_at < datetime('now','localtime', ?)`).run(`-${KEEP_DAYS} days`);
    db.prepare(`DELETE FROM ai_cache WHERE hash NOT IN (SELECT hash FROM ai_cache ORDER BY created_at DESC LIMIT ?)`).run(
      MAX_ENTRIES
    );
    db.prepare(`INSERT OR REPLACE INTO meta (k, v) VALUES ('cache_pruned_at', ?)`).run(String(now));
  } catch {
    // 清理属维护动作，失败不影响主流程
  }
}
