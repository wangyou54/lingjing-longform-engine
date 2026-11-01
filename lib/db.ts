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
    ('write_chapter_seg', '分段生成长章 · 每段', 40, 'task', 1);`);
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
  const demoHash = hashPassword('demo1234');
  const adminHash = hashPassword('admin1234');
  const demoId = Number(
    insUser.run('demo@lingjing.ai', demoHash, '林间', 'user', 'vip', expires, 6800, 12000, null).lastInsertRowid
  );
  const adminId = Number(insUser.run('admin@lingjing.ai', adminHash, '运营者', 'admin', 'svip', expires, 99999, 0, null).lastInsertRowid);

  db.prepare(
    `INSERT INTO meta (k, v) VALUES ('seed_version', '1'), ('demo_ready', '1')`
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

  // ── 演示作品 ─────────────────────────────────────────────
  const workId = Number(
    db
      .prepare(
        `INSERT INTO works (user_id, title, genre, synopsis, reader_profile, platform, total_words, chapter_words, pov, tone, cover_style, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'writing')`
      )
      .run(
        demoId,
        '雾隐长安',
        '古风悬疑·术法',
        '大历十三年，长安城接连出现“雾中失踪”案。大理寺少卿沈砚在追查兄长死因时，发现所有线索都指向国师裴玄以人命为引、修补星阵的秘密。他必须在自己寿数耗尽之前，用禁术照见真相，却也因此把唯一信任他的女仵作苏晚拖入局中。',
        '20—35 岁，偏好强悬疑、冷色调古风、克制文风的读者；讨厌金手指乱开与降智反派。',
        '起点中文网',
        600000,
        3000,
        '第三人称限知',
        '冷峻克制，悬疑压抑，对白留白，少形容词',
        'mist'
      ).lastInsertRowid
  );

  db.prepare(
    `INSERT INTO mainlines (work_id, motivation, obstacle, goal, cost, growth, act1, act2, act3)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    workId,
    '查清兄长沈舟的死因，阻止有人继续以人命修补星阵',
     '国师裴玄掌控朝野与太史局，大理寺内部有内鬼；每次施术都要以寿数为代价',
     '在上元夜星阵大成之前破阵，救回被掳的百姓',
     '耗尽术法与寿命，失去仕途，与唯一信任他的人险些决裂',
     '从只想为兄长复仇的人，变成愿意替无辜者守夜的“守夜人”',
    '沈砚借雾中失踪案进入大理寺，从死者家中找到兄长留下的铜镜；苏晚验尸指出死者并非溺亡，所有线索第一次指向“非人力”。',
    '裴玄设局让沈砚在律法与术法之间越界；沈砚为救苏晚动用禁术，被削去十年寿数，也确认兄长死于星阵反噬。',
    '上元夜星阵大成，沈砚以最后一术照见裴玄的执念与自己的选择，以律与术同时了结此案，却再也看不见星。'
  );

  const vol1 = Number(
    db
      .prepare(
        `INSERT INTO volumes (work_id, idx, title, start_state, core_conflict, end_state)
         VALUES (?, 1, '卷一 · 雾起朱雀', '沈砚初任大理寺少卿，长安雾夜失踪案频发，他只想尽快翻过兄长旧案。',
         '失踪案背后有人以活人试阵，查案越深，沈砚越接近兄长死亡的真相。',
         '沈砚确认兄长之死与星阵有关，苏晚正式入局，二人结成脆弱的同盟。')`
      )
      .run(workId).lastInsertRowid
  );
  const vol2 = Number(
    db
      .prepare(
        `INSERT INTO volumes (work_id, idx, title, start_state, core_conflict, end_state)
         VALUES (?, 2, '卷二 · 星陨太液', '沈砚已付出寿数代价，国师府开始公开打压大理寺。',
         '裴玄以全城百姓为质推进星阵，沈砚必须在救人与守律之间做选择。',
         '星阵第一次被撬动，沈砚失去十年寿数与半数术法，苏晚发现姐姐失踪的名册。')`
      )
      .run(workId).lastInsertRowid
  );
  const vol3 = Number(
    db
      .prepare(
        `INSERT INTO volumes (work_id, idx, title, start_state, core_conflict, end_state)
         VALUES (?, 3, '卷三 · 长夜照人', '星阵将成，朝野分裂，沈砚只剩最后一次施术的余力。',
         '裴玄并非纯粹恶人，他以星阵复活的亡妻与全城安危构成两难。',
         '沈砚以律法公开裴玄的罪证，以最后一术护住长安；他失明于星，却真正看清了自己。')`
      )
      .run(workId).lastInsertRowid
  );

  const ch: { id: number; idx: number; title: string }[] = [];
  const chaptersData: [number, number, number, string, string, string, string, string, string, string, string][] = [
    [1, vol1, 1, '雾里有客', '沈砚接手第一起雾夜失踪案，在死者家中发现兄长的旧铜镜。', '揭示', '日常铺垫', '悬念', 'completed', 'final', ''],
    [2, vol1, 2, '仵作不说谎', '苏晚验尸指出死者并非溺亡，二人第一次交锋，沈砚决定私下查术案。', '推进', '推进', '新信息', 'completed', 'final', ''],
    [3, vol1, 3, '国师府的灯', '沈砚夜访国师府，裴玄以旧事试探；沈砚确认兄长死前见过裴玄。', '揭示', '小高潮', '冲突', 'completed', 'final', ''],
    [4, vol1, 4, '一枚星砂', '顾长风带来西市星砂线索，沈砚第一次动用照心术，看到兄长留下的警告。', '推进', '推进', '悬念', 'completed', 'generated', ''],
    [5, vol1, 5, '雾中第二具尸体', '第二具尸体出现在朱雀门，死者身上带着国师府的封蜡。', '推进', '小高潮', '反转', 'pending', 'empty', ''],
    [6, vol1, 6, '铜镜背面', '沈砚循铜镜背面的星纹找到旧宅，发现兄长留下的半张星图。', '揭示', '推进', '新信息', 'pending', 'empty', ''],
    [7, vol1, 7, '阿蛮的童谣', '阿蛮被国师府的人带走，苏晚第一次主动要求入局。', '情绪', '过渡', '两难', 'pending', 'empty', ''],
    [8, vol1, 8, '朱雀门开', '沈砚在朱雀门截下试阵车队，与裴玄第一次正面交锋。', '推进', '小高潮', '冲突', 'pending', 'empty', ''],
    [9, vol2, 9, '太液池的雾', '太液池连续三夜起雾，沈砚与苏晚潜入池底，看到星阵的一角。', '揭示', '推进', '悬念', 'pending', 'empty', ''],
    [10, vol2, 10, '十年代价', '为救落水的苏晚，沈砚动用通幽术，寿数再削十年。', '情绪', '小高潮', '两难', 'pending', 'empty', ''],
  ];

  const insertChapter = db.prepare(
    `INSERT INTO chapters (work_id, volume_id, idx, title, task_card, task_type, rhythm, hook_type, hook_status, hook_due_idx, outline, draft, final, word_count, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  const ch1 = `大历十三年的第一场雾，来得比往年早。

三更鼓刚过，朱雀大街两侧的灯次第灭下去。更夫老周提着灯笼走过崇仁坊，看见雾里站着一个穿白衣的人。他喊了一声，那人没有回头。等他走近，雾里只剩一只湿透的鞋。

这是本月第三起失踪。

天亮时，沈砚站在那间空屋里。屋里没有打斗的痕迹，桌上的粥还温着，灶膛里的灰是冷的。失踪的人叫柳七，是西市的一个说书人，独居，没有仇家。

沈砚在屋里走了一圈，在门后停下。

门闩是从里面插上的。

“窗户呢？”他问。

跟来的衙役摇头：“也关着，大人。屋里就他一个人。”

沈砚没有再问。他蹲下身，用指节敲了敲地砖。第三块的声音是空的。他掀开砖，下面压着一面铜镜，镜背刻着一圈极细的星纹，纹路断在东南角——那是兄长沈舟的习惯画法。

沈砚的手指停在镜面上。

雾从门缝里漫进来，铜镜里映出他的脸。过了一会儿，镜中的人身后，多出了一个模糊的白影。

阿蛮蹲在门槛外，晃着两条腿，哼一支不成调的童谣：

“星砂亮，铜镜凉，阿娘把儿藏进墙……”

沈砚回头看他。小乞儿咧嘴一笑，露出缺了半颗的门牙：“大人，你身后有人。”

雾更浓了。`;

  const ch2 = `义庄在城西，院里晾着七具盖着白布的尸身。

苏晚掀开第二具的白布时，沈砚刚好走进来。她头也不抬：“大理寺的人，什么时候开始管死人了？”

“死的不是死人。”沈砚说，“是失踪的人。”

苏晚把尸体翻过来。柳七的指甲是青的，口鼻没有泡沫，四肢没有挣扎留下的淤痕。

“不是溺亡。”她说，“肺里干净，胃里也没有水。有人先让他看见什么东西，再把他放进雾里。他是被吓死的，或者说，是被带走的。”

沈砚看着尸体的眼睛：“带走？”

“瞳孔散得厉害，像临死前盯着极亮的光。”苏晚把手套摘下来，扔进铜盆里，“你们大理寺不接术案，对吧？那这具尸体你们收不了。”

沈砚没有动。

苏晚终于抬头看他。她的手很稳，眼神更稳：“你腰上挂着大理寺的牌子，心里装着别的事。你想查，又怕按规矩查不下去。”

“你替谁验尸都这么说话？”

“不替官府掩盖结论，是我的规矩。”她顿了顿，补了一句，“死人不会说谎，活着的人才会。”

沈砚从袖中取出铜镜，放在她面前。苏晚看了一眼镜背的星纹，脸色第一次变了。她没有问这面镜子从哪里来，只问：

“你姓沈？”

“沈砚。”

她沉默了很久，把白布重新盖回柳七脸上：“户部上个月的失踪名册，我见过。里面有一个名字，被人用墨涂掉了。”

“谁？”

“我姐姐。”`;

  const ch3 = `国师府在宫城东侧，夜里从不熄灯。

沈砚被引进去时，廊下站着两排执灯的白衣侍者。灯罩是琉璃的，光落在青砖上，像一层薄薄的水。

裴玄坐在茶案后面，正在往盏里注水。四十七岁的人，鬓角不见白，动作慢得像在写字。

“沈少卿。”他抬手让座，“你兄长以前也爱在夜里来。他总说，夜里的长安比白天真。”

沈砚没有坐下。他看着裴玄手腕上那一圈旧伤，和他袖口沾着的一层灰。

“国师认识我兄长。”

“我教过他观星。”裴玄把茶推过来，“也劝过他，有些星不该看。”

“他死在哪一年？”

“大历十年，冬。”裴玄抬眼，“你查了三年，查到今日，才来问我。是苏仵作让你来的，还是那面镜子？”

沈砚的手在袖中握紧。铜镜贴着掌心，凉得像一块冰。

裴玄没有等他回答：“上元夜，太液池会起一场雾。你兄长最后看见的东西，都会在那场雾里。若你敢看，我带你去。”

“条件呢？”

“别再碰西市那口井。”裴玄笑了一下，“我只想安安稳稳修完星阵，让长安人过一个不失踪的年。”

沈砚也笑了。他端起那盏茶，却没有喝，把茶放回案上：“国师，我从不喝陌生人的酒。”

“这不是酒。”

“也不是我能喝的茶。”

他转身走出国师府。顾长风在门外等他，手按在刀柄上：“怎么样？”

沈砚回头看了一眼那片灯。裴玄仍然坐在原处，抬手拂去袖口的一点灰。

“回去查。”沈砚说，“查国师府后园那口被封的井，查不到就查太史局的地动簿，一页一页查。”

顾长风压低声音：“这算要命的活。”

沈砚把铜镜交给他：“你怕不怕？”

顾长风愣了一下，笑了：“中郎将不怕，沈少卿怕。”

雾从宫墙那头漫过来，把两人的影子并在一起。`;

  const ch4 = `西市西头的星砂铺，已经关了三个月。

顾长风把一包用油纸裹着的星砂放在桌上，纸角还沾着泥：“从井口捞出来的。整整一斗，全是星砂。守井的人跑了，只留下一副锁，锁上刻着国师府的火漆。”

沈砚没有碰那包星砂。他伸手按在铜镜上，指节一寸寸收紧。

“要现在用？”顾长风明白他要做什么，“照心术折寿，一次三个月。”

“三个月换兄长最后一句真话，值。”

屋里静下来。沈砚闭上眼，铜镜的星纹一根根亮起，微光顺着他的手腕爬上去。他闻到了水汽、铁锈和极远的钟声。

画面里是太液池。水面下有一圈巨大的星图，兄长沈舟站在阵心，衣袍湿透。他回过头，像是知道有人在看。

“别信灯下的那个人。”沈舟说。

星图骤然合拢，所有光都熄灭。沈砚一口血吐在案上，镜面碎了。他撑着桌沿，喘了很久，才发现自己的鬓角多了几根白发。

顾长风扶住他：“你听见什么了？”

“他让我别信灯下的那个人。”

“谁？”

沈砚抬起头，窗外的雾里，恰好有人提着一盏琉璃灯走过。

那人穿白衣，走得很慢，像在等谁。

沈砚盯了那盏灯很久，忽然发现灯罩内侧，刻着兄长沈舟的名字。`;

  const statusToCount: Record<string, number> = { final: 1, generated: 1, empty: 0 };

  const contents: Record<number, string> = { 1: ch1, 2: ch2, 3: ch3, 4: ch4 };

  for (const row of chaptersData) {
    const [idx, vid, , title, task, type, rhythm, hook, , status, outline] = row as any;
    const content = contents[idx] || '';
    const isFinal = idx <= 3;
    const count = content.length;
    const id = Number(
      insertChapter.run(
        workId,
        vid,
        idx,
        title,
        task,
        type,
        rhythm,
        hook,
        'planted',
        idx + 2,
        outline,
        isFinal ? '' : content,
        isFinal ? content : '',
        count,
        status
      ).lastInsertRowid
    );
    ch.push({ id, idx, title });
    if (content) {
      db.prepare(`INSERT INTO chapter_versions (chapter_id, label, content) VALUES (?, ?, ?)`).run(
        id,
        isFinal ? '定稿' : 'AI 初稿（演示）',
        content
      );
    }
  }

  const mainCharacters = [
    {
      name: '沈砚',
      tier: 'lead',
      archetype: '冷面查案者 / 复仇者',
      profile: {
        basic: '二十七岁，大理寺少卿，青灰官袍，右手指节有旧伤，佩一枚不回针的旧罗盘。',
        outer: '温润、守礼、克制',
        inner: '偏执、记仇、对兄长之死有无法放下的执念',
        situation: '被触及旧案时沉默，随后用更冷的语气说话；怒极时反而先笑',
        motive: '查清兄长沈舟的死因，揪出以人命修补星阵的人',
        fear: '害怕自己用术法之后，再也分不清人和棋子',
        abilities: '精通律法与痕迹检验；会“照心术”，可借铜镜看见死者最后一段记忆，每次施术折寿三月',
        voice: '句子短，少用感叹号，习惯以问句结尾：“你怎么看？”；极少称呼对方官职，只用名字',
        relations: '与苏晚亦敌亦友；视裴玄为尊敬的师长与杀兄仇人；顾长风是唯一还愿意跟他喝酒的旧友',
        arc: '从只为兄长复仇的人，变成替无辜者守夜的守夜人',
        rules: '绝不滥杀；不喝陌生人的酒；不在人前显露术法；不为私怨动用照心术（故事中段破戒）',
        appearances: '第 1 章起',
      },
      locked_fields: ['outer', 'inner', 'motive', 'fear', 'rules'],
      state: '刚用完照心术，鬓角生出白发，人在西市星砂铺，寿数已被削减六个月。',
      first_chapter: 1,
    },
    {
      name: '苏晚',
      tier: 'support',
      archetype: '嘴硬心软的仵作',
      profile: {
        basic: '二十五岁，大理寺挂名仵作，常穿洗旧的靛蓝短袄，袖口总有一点洗不掉的药味。',
        outer: '冷、嘴硬、不耐烦',
        inner: '怕孤独，怕承认自己害怕，对姐姐失踪有深重的自责',
        situation: '面对尸体时冷静得近乎无情；被人道谢会立刻转身收拾工具',
        motive: '查出姐姐苏绵失踪的真相，把名册上被涂掉的名字重新写回去',
        fear: '害怕自己某天验到姐姐的尸体',
        abilities: '验尸、毒理、伤口还原；能从尸斑推断死亡时辰，误差不超过半个时辰',
        voice: '语速快，爱用反问；口头禅“死人不会说谎”；紧张时会反复擦手',
        relations: '与沈砚从互相试探到彼此托底；暗中替顾长风看过一次伤',
        arc: '从只信尸体的人，学会把活人也放进判断里',
        rules: '不替官府掩盖尸检结论；不吃死者家的饭；不把姐姐的事交给任何男人替她做',
        appearances: '第 2 章起',
      },
      locked_fields: ['outer', 'inner', 'motive', 'fear', 'rules'],
      state: '在义庄验完柳七，把姐姐的名字重新抄进自己的册子，决定私下帮沈砚查案。',
      first_chapter: 2,
    },
    {
      name: '裴玄',
      tier: 'lead',
      archetype: '悲悯外表的执棋者',
      profile: {
        basic: '四十七岁，国师，掌太史局；常穿白衣，袖口常年沾一点星砂灰。',
        outer: '温和、悲悯、慢条斯理',
        inner: '极端理性，执念深重；真心相信自己在救长安',
        situation: '被人质疑时先替对方倒茶；动手前会轻声说“别怕”',
        motive: '修完星阵，以全城人的“念”换回亡妻宋氏，同时镇住长安雾灾',
        fear: '害怕星阵失败后，亡妻与这座城一起归零',
        abilities: '问天境术者，可借星盘推演三日内的片段；通晓朝野人心',
        voice: '语速慢，爱用比喻和反问；从不提高音量；称所有人“孩子”',
        relations: '沈舟的授业恩师；视沈砚为最有资质也最危险的学生；与太子太傅暗中交易',
        arc: '从“救城者”滑向“以城为质者”，最终在最后一刻交出星阵',
        rules: '不亲手杀人；每句话都像劝人向善；从不在人前施术',
        appearances: '第 3 章起',
      },
      locked_fields: ['outer', 'inner', 'motive', 'fear', 'rules'],
      state: '在国师府等上元夜，星阵还差最后一味“引”；已知沈砚动了照心术。',
      first_chapter: 3,
    },
    {
      name: '顾长风',
      tier: 'support',
      archetype: '直爽的武人 / 旧友',
      profile: {
        basic: '三十岁，金吾卫中郎将，肩宽，左眉有一道刀疤。',
        outer: '爽利、护短、话多',
        inner: '重情义，怕失去仅剩的朋友；对朝堂有一种粗粝的厌恶',
        situation: '遇到不平事会先骂一句再拔刀；被戳中软肋时反而沉默',
        motive: '守住朱雀门的宵禁，也守住沈砚这条命',
        fear: '怕自己站错队，连累手下三百弟兄',
        abilities: '刀法、缉拿、熟悉长安城内外水道与暗门',
        voice: '大嗓门，爱用军中的粗话；对沈砚永远叫“少卿”，对苏晚叫“苏姑娘”',
        relations: '沈砚的旧友；与苏晚有过一次欠人情的交集；手下有一支可信的夜巡队',
        arc: '从只认命令的武人，变成愿意为真相违令一次的人',
        rules: '不在夜里杀无兵器的人；答应了的事一定做到；不把弟兄的名字写进功劳簿',
        appearances: '第 3 章起',
      },
      locked_fields: ['outer', 'inner', 'motive', 'fear', 'rules'],
      state: '拿到一斗星砂与国师府火漆锁，人在西市善后，准备夜探后园。',
      first_chapter: 3,
    },
    {
      name: '阿蛮',
      tier: 'extra',
      archetype: '知情的小乞儿',
      profile: {
        basic: '约十岁，无名小乞儿，自称阿蛮，右耳缺了一小块。',
        outer: '笑嘻嘻，天不怕地不怕',
        inner: '记得很多大人不记得的事；用童谣藏话',
        situation: '紧张时会反复哼同一支童谣',
        motive: '找到把他从雾里领出来的“白衣服姐姐”',
        fear: '怕被送回雾里',
        abilities: '熟悉坊巷暗沟；记得每一支听过的童谣',
        voice: '句子短，爱反问；把“国师”叫“灯下人”',
        relations: '被苏晚偷偷塞过饼；把沈砚叫做“铜镜大人”',
        arc: '从目击者变成打开旧宅的钥匙',
        rules: '不拿国师府的东西；不把童谣完整唱给同一个大人听',
        appearances: '第 1 章起',
      },
      locked_fields: ['motive', 'fear', 'rules'],
      state: '在崇仁坊附近流浪，被国师府的人盯上，还不知道自己唱的词从哪来。',
      first_chapter: 1,
    },
  ];

  for (const c of mainCharacters) {
    const cid = Number(
      db
        .prepare(
          `INSERT INTO characters (work_id, name, tier, archetype, profile, locked_fields, current_state, first_chapter)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(workId, c.name, c.tier, c.archetype, JSON.stringify(c.profile), JSON.stringify(c.locked_fields), c.state, c.first_chapter)
        .lastInsertRowid
    );
    db.prepare(
      `INSERT INTO character_states (work_id, character_id, chapter_id, state) VALUES (?, ?, ?, ?)`
    ).run(workId, cid, ch[2].id, c.state);
  }

  const rules = [
    ['时代背景', '大历十三年，长安实行三更宵禁，违者金吾卫可当场缉拿。', 'fixed', 1],
    ['地理格局', '长安城以朱雀大街为界，东市多商户，西市多术士与胡商；太液池在宫城北侧，冬日常起浓雾。', 'fixed', 1],
    ['社会结构', '大理寺掌刑狱复核，不受理术案；凡涉术法须由太史局与国师府会同审理。', 'fixed', 1],
    ['力量体系', '术法分照心、通幽、问天、无我四境，每境三层；施术必须以寿数或记忆为代价，代价大小随术式递增。', 'fixed', 1],
    ['经济与日常', '长安通行开元通宝，一斗米二十文；普通人家夜点油灯，术士用星砂灯，星砂一两值银五两。', 'fixed', 0],
    ['核心矛盾', '国师府以“安星镇雾”为名征用民力，民间怨声载道；朝中主战与主和两派借机争斗。', 'fixed', 1],
    ['留白', '太液池底的星阵最初由谁所建，史书无载。', 'blank', 0],
    ['留白', '沈舟进入大理寺之前的真实身份，卷宗被焚。', 'blank', 0],
  ] as const;
  for (const r of rules) {
    db.prepare(`INSERT INTO world_rules (work_id, category, content, rule_type, referenced) VALUES (?, ?, ?, ?, ?)`).run(
      workId,
      r[0],
      r[1],
      r[2],
      r[3]
    );
  }

  db.prepare(`INSERT INTO power_system (work_id, name, tiers) VALUES (?, ?, ?)`).run(
    workId,
    '观星术 · 四境十二层',
    JSON.stringify([
      { name: '照心', condition: '需触碰死者遗物，术者须见过死者生前一面', abilities: '读取死者最后一段记忆、辨谎', cost: '折寿三月' },
      { name: '通幽', condition: '需在雾夜、近水处施术，星砂一两为引', abilities: '看见雾中影、短时遮蔽生人气息', cost: '折寿一年，事后三日内不能施术' },
      { name: '问天', condition: '需完整星盘与活人“引”，术者须入定一夜', abilities: '推演三日内的一种可能未来', cost: '折寿三年，失去一段亲历记忆' },
      { name: '无我', condition: '术者自愿献出全部记忆，一生仅一次', abilities: '短暂改写星阵，庇护一城', cost: '术者失忆或失明，术法尽废' },
    ])
  );

  db.prepare(`INSERT INTO style_samples (work_id, title, source, content) VALUES (?, ?, ?, ?)`).run(
    workId,
    '作者手稿 · 第一章开头',
    '作者手写',
    '大历十三年的第一场雾，来得比往年早。\n\n三更鼓刚过，朱雀大街两侧的灯次第灭下去。更夫老周提着灯笼走过崇仁坊，看见雾里站着一个穿白衣的人。他喊了一声，那人没有回头。等他走近，雾里只剩一只湿透的鞋。\n\n句式要短。情绪不直写，落在动作和物件上。对白留白，人物不解释自己。'
  );

  // 章节摘要
  const summariesData = [
    [ch[0].id, '柳七在密室中失踪，沈砚在空屋地砖下找到兄长沈舟的旧铜镜；阿蛮在门外哼童谣，镜中出现多余白影。', [{ name: '沈砚', state: '在崇仁坊现场，拿到兄长铜镜，开始怀疑此案与旧案相连。' }, { name: '阿蛮', state: '在门外出现，提醒沈砚“身后有人”。' }], ['柳七门闩从内插上，绝非普通失踪', '铜镜星纹断在东南角，是沈舟的习惯画法'], ['铜镜中多出的白影'], []],
    [ch[1].id, '苏晚验尸证明柳七并非溺亡，而是被“带走”前看见强光致死；她提到失踪名册上被涂掉的姐姐苏绵。', [{ name: '苏晚', state: '在义庄验完尸，决定私下帮沈砚，重新抄回姐姐的名字。' }, { name: '沈砚', state: '确认此案涉及术法，但大理寺不受理术案。' }], ['大理寺不受理术案', '苏晚姐姐苏绵在失踪名册上被涂名'], [], []],
    [ch[2].id, '沈砚夜访国师府，裴玄承认教过沈舟观星，并邀他上元夜去太液池；沈砚拒茶，下令查后园封井。', [{ name: '沈砚', state: '确认兄长死前见过裴玄，命顾长风查后园封井与地动簿。' }, { name: '裴玄', state: '已知沈砚拿到铜镜，提醒他别再碰西市那口井。' }, { name: '顾长风', state: '在国师府外接应，接受查井任务。' }], ['裴玄袖口沾有星砂灰', '国师府后园有被封的井', '裴玄邀沈砚上元夜看“兄长最后看见的东西”'], ['后园封井'], []],
  ] as const;

  for (const [cid, core, changes, reveals, fin, fout] of summariesData) {
    db.prepare(
      `INSERT INTO summaries (work_id, chapter_id, core_event, character_changes, reveals, foreshadowing_in, foreshadowing_out, confirmed)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1)`
    ).run(workId, cid, core, JSON.stringify(changes), JSON.stringify(reveals), JSON.stringify(fin), JSON.stringify(fout));
  }

  const timelineData: [number, string, string][] = [
    [1, '柳七在崇仁坊密室失踪；沈砚发现铜镜。', '大历十三年·霜降前一日·清晨'],
    [2, '苏晚验尸，确认柳七非溺亡；苏绵失踪名册被提及。', '同日·午后'],
    [3, '沈砚夜访国师府，裴玄邀其赴上元夜太液池。', '同日·夜·二更'],
    [4, '沈砚动用照心术，看见沈舟在太液池星阵中留下警告。', '三日后·夜'],
  ];
  for (const [idx, event, time] of timelineData) {
    db.prepare(`INSERT INTO timeline (work_id, chapter_id, chapter_idx, event, time_span) VALUES (?, ?, ?, ?, ?)`).run(
      workId,
      ch[idx - 1].id,
      idx,
      event,
      time
    );
  }

  const foreshadowings = [
    ['铜镜背面的星纹', '铜镜背面星纹断在东南角，与沈舟习惯画法一致，背面另有一圈极小的字。', 1, 6, '沈砚在旧宅找到半张星图，星纹与铜镜拼合。', 'pending'],
    ['苏绵的失踪名册', '苏晚姐姐苏绵的名字在失踪名册上被墨涂掉。', 2, 9, '苏晚在太液池底发现名册原件，苏绵被列为“引”。', 'pending'],
    ['阿蛮的童谣', '阿蛮唱的“星砂亮，铜镜凉，阿娘把儿藏进墙”藏着旧宅方位。', 3, 7, '阿蛮被国师府带走，苏晚从童谣破解暗沟入口。', 'pending'],
    ['裴玄袖口的灰', '裴玄袖口常沾星砂灰，说明他近期亲手碰过星砂。', 3, 5, '第二具尸体上的封蜡与袖口灰同源，沈砚据此锁定国师府。', 'pending'],
  ] as const;
  for (const f of foreshadowings) {
    db.prepare(
      `INSERT INTO foreshadowings (work_id, title, content, planted_chapter, due_chapter, resolve_plan, status) VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(workId, f[0], f[1], f[2], f[3], f[4], f[5]);
  }

  const depts: [string, string, number, string, string, string][] = [
    ['秘书部', '统筹任务与进度，拆解作者目标', 1, '作者指令 / 大纲进度', '任务卡与交付清单', 'sparkles'],
    ['编辑部', '拆解大纲 · 创作正文', 3, '任务卡 + 记忆片段', '章节初稿', 'pen'],
    ['设定顾问', '检验世界观一致性', 2, '初稿 + 规则库', '规则冲突报告', 'shield'],
    ['审校部', '检验人物与情节', 2, '初稿 + 人物卡 + 时间线', '审校意见', 'search'],
    ['质控部', '检查逻辑 · 修复冲突', 2, '审校意见 + 伏笔清单', '待修订清单', 'wrench'],
    ['角色顾问', '维护动机 · 校准对白', 2, '角色档案 + 对白段落', '对白校准建议', 'users'],
  ];
  for (let i = 0; i < depts.length; i++) {
    const d = depts[i];
    db.prepare(
      `INSERT INTO departments (work_id, name, duty, agent_count, input_spec, output_spec, sort, icon) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(workId, d[0], d[1], d[2], d[3], d[4], i, d[5]);
  }
  // link next department
  const deptRows = db.prepare(`SELECT id FROM departments WHERE work_id = ? ORDER BY sort`).all(workId) as { id: number }[];
  for (let i = 0; i < deptRows.length; i++) {
    db.prepare(`UPDATE departments SET next_dept_id = ? WHERE id = ?`).run(
      deptRows[i + 1]?.id ?? null,
      deptRows[i].id
    );
  }

  db.prepare(
    `INSERT INTO agent_tasks (work_id, chapter_id, title, status, steps) VALUES (?, ?, ?, 'idle', '[]')`
  ).run(workId, ch[3].id, '完成第十二章：从初稿到一致性审校');

  // 发布资产
  const assets: [string, string, string, string][] = [
    ['title', '书名候选 A', '雾隐长安', '{"score":91,"note":"题材贴合，冷感强，适合悬疑古风"}'],
    ['title', '书名候选 B', '灯下无星', '{"score":86,"note":"与“别信灯下那个人”呼应，记忆点强"}'],
    ['title', '书名候选 C', '长夜照人', '{"score":83,"note":"气质好，但悬疑指向略弱"}'],
    ['synopsis', '平台简介', '大历十三年，长安城接连出现“雾中失踪”案。\n大理寺少卿沈砚在死者家中找到一面旧铜镜，镜背的星纹属于死去的兄长。\n他顺着铜镜查到国师府，也查到一场以人命为引、修补星阵的秘密。\n每用一次禁术，他就要拿寿数去换。\n上元夜将至，雾里的长安，留给他看清真相的时间只剩最后一术。', '{"platform":"起点中文网"}'],
  ];
  for (const a of assets) {
    db.prepare(`INSERT INTO assets (work_id, kind, title, content, meta) VALUES (?, ?, ?, ?, ?)`).run(workId, a[0], a[1], a[2], a[3]);
  }

  db.prepare(
    `INSERT INTO chat_messages (work_id, user_id, role, content, actions) VALUES (?, ?, 'assistant', ?, '[]')`
  ).run(workId, demoId, '工作区已就绪。你可以直接对我说：给沈砚加一个“怕水”的设定；或者写第五章的初稿。每次修改都会先给你看差异，接受后才落盘。');

  // 演示用量
  const usage = [
    ['write_chapter', 'DeepSeek V3.2', 'creative', 3120, 2860, 150, 'success'],
    ['summarize_chapter', 'Qwen3 8B', 'structured', 3680, 214, 30, 'success'],
    ['polish', 'Gemini 2.5 Pro · 文风', 'style', 2950, 2680, 60, 'success'],
    ['consistency_check', 'Qwen3 8B', 'structured', 12400, 860, 120, 'success'],
    ['write_chapter', 'DeepSeek V3.2', 'creative', 3380, 3010, 150, 'success'],
    ['quick_check', 'Qwen3 4B', 'qa', 2900, 320, 20, 'success'],
  ] as const;
  for (const u of usage) {
    db.prepare(
      `INSERT INTO usage_logs (user_id, work_id, chapter_id, module, task_key, model_label, tier, input_tokens, output_tokens, points, status, note)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(demoId, workId, ch[3].id, '写作台', u[0], u[1], u[2], u[3], u[4], u[5], u[6], '演示数据');
  }

  const tx = [
    ['grant', 20000, '新用户注册赠送', 1],
    ['consume', -760, '本月生成消耗', 2],
    ['subscribe', 12000, 'VIP 月度额度发放', 3],
  ] as const;
  let balance = 6800;
  for (const t of tx) {
    db.prepare(`INSERT INTO transactions (user_id, kind, amount, balance, note) VALUES (?, ?, ?, ?, ?)`).run(
      demoId,
      t[0],
      t[1],
      balance,
      t[2]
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
