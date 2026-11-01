import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import { hashPassword } from './crypto';
import { BUILTIN_SKILLS } from './skills-data';

const DB_DIR = path.join(process.cwd(), 'data');
const DB_PATH = path.join(DB_DIR, 'lingjing.db');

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
  notes TEXT NOT NULL DEFAULT ''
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
  tier TEXT NOT NULL,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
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

CREATE TABLE IF NOT EXISTS work_members (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'editor',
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
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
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
CREATE INDEX IF NOT EXISTS idx_feedback_work ON feedback(work_id, id);
CREATE INDEX IF NOT EXISTS idx_skill_usage_work ON skill_usage(work_id, skill_key);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
CREATE INDEX IF NOT EXISTS idx_announcements_active ON announcements(active, id);
CREATE INDEX IF NOT EXISTS idx_audits_created ON audits(created_at);
`;

function ensureColumn(db: Database.Database, table: string, column: string, ddl: string) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (!cols.some((c) => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
}

function migrate(db: Database.Database) {
  db.exec(SCHEMA);
  // 旧库补列：新手引导完成标记、全书目标字数
  ensureColumn(db, 'users', 'onboarding_done', 'onboarding_done INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'works', 'total_words', 'total_words INTEGER NOT NULL DEFAULT 300000');
  // 封面图：AI 生成或本地上传后存相对路径，空则由 CSS 主题封面兜底
  ensureColumn(db, 'works', 'cover_url', 'cover_url TEXT');
  // 模型区分对话与图像，封面生成要用图像模型
  ensureColumn(db, 'models', 'kind', "kind TEXT NOT NULL DEFAULT 'chat'");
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
  // 模型统一管理，不再按任务分类
  db.exec(`UPDATE models SET tier = 'unified' WHERE tier <> 'unified'`);
}

function pickDefaultModels() {
  return [
    ['unified', 'deepseek', 'deepseek-chat', 'DeepSeek V3.2', 0.9, 1.8, 6.2, 1, 1, 0],
    ['unified', 'openai', 'gpt-4.1', 'GPT-4.1', 2.4, 4.8, 14.0, 1, 0, 0],
    ['unified', 'anthropic', 'claude-sonnet-4-5', 'Claude Sonnet 4.5', 3.0, 6.0, 18.0, 1, 0, 1],
    ['unified', 'qwen', 'qwen3-8b', 'Qwen3 8B', 0.3, 0.6, 2.2, 1, 1, 0],
    ['unified', 'gemini', 'gemini-2.5-flash', 'Gemini 2.5 Flash', 0.6, 1.2, 4.0, 1, 0, 0],
    ['unified', 'qwen', 'qwen3-32b', 'Qwen3 32B', 0.8, 1.6, 5.4, 1, 0, 0],
    ['unified', 'gemini', 'gemini-2.5-pro', 'Gemini 2.5 Pro', 1.6, 3.2, 9.6, 1, 1, 0],
    ['unified', 'deepseek', 'deepseek-chat-lite', 'DeepSeek V3.2 Lite', 0.2, 0.4, 1.4, 1, 0, 0],
    ['unified', 'qwen', 'qwen3-4b', 'Qwen3 4B', 0.15, 0.3, 1.0, 1, 1, 0],
  ] as const;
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
{"core_event":"一两句核心事件","character_changes":[{"name":"角色","state":"本章结束时的位置与状态"}],"reveals":["本章揭示的信息"],"foreshadowing_in":["本章新埋下的伏笔"],"foreshadowing_out":["本章回收的伏笔"]}

硬约束：只记录正文中确实发生的事实；不确定的内容留空；人物状态要写"在哪、伤势、实力、与谁关系如何"。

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
    content: `你是小说工作台的操作智能体。作者会用自然语言下达对小说文件的修改指令，你把它翻译成可执行的文件操作。

只输出严格 JSON，不要代码块、不要任何解释：
{"reply":"一句话回应作者","actions":[{"type":"动作类型","target":"对象","summary":"改动摘要","payload":{}}]}

支持的动作类型只有下面四种，其他愿望一律 actions 返回空数组：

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

硬性规则：
- target 必须来自「作品现状」中真实存在的人物名或章节，不许虚构。
- 不要输出 before / after，由系统自己计算。
- 一次最多 3 个动作，且必须都与作者这句话直接相关。
- 无法翻译成上述动作时，actions 返回 []，reply 里给一句可执行的改写建议（说明要改谁、改什么）。

作品现状：{{context}}
作者指令：{{message}}`,
  },
  brainstorm: {
    name: '脑洞生成',
    content: `围绕下面的主题，生成五个可用的长篇小说脑洞。每个包含：一句话钩子、核心冲突、反转点、与主线的融合方式。避开烂俗套路，不要搬运已有作品。
主题：{{topic}}`,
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
  const adminHash = hashPassword('admin1234');
  insUser.run('admin@lingjing.ai', adminHash, '运营者', 'admin', 'svip', expires, 99999, 0, null);

  db.prepare(
    `INSERT INTO meta (k, v) VALUES ('seed_version', '1')`
  ).run();

  for (const m of pickDefaultModels()) {
    db.prepare(
      `INSERT INTO models (tier, provider, model_id, label, input_rate, output_rate, per1000, enabled, is_default, whitelist_only, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(...m, '按输入/输出 token 分别计费，展示速率折算为每千字积分。');
  }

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
