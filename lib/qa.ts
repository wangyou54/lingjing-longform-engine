import { getDb } from './db';
import { getPromptTemplate, renderTemplate } from './memory';

/**
 * AI 文本质检（拆书 / 审稿 / 纠错 / 去痕）的服务端支撑模块。
 *
 * 约定：
 * - 计费项与提示词都落库，不在代码里写死模型或价格；
 * - 建表只用 CREATE TABLE IF NOT EXISTS 在本模块内完成，不改 lib/db.ts 的既有语句；
 * - 纯文本工具放在 lib/qa-text.ts，供客户端组件直接引用。
 */

export interface QaReportRow {
  id: number;
  work_id: number;
  kind: 'review' | 'proofread' | 'deai';
  scope: 'chapter' | 'volume' | 'book';
  scope_id: number | null;
  scope_label: string;
  status: string;
  items: string;
  summary: string;
  meta: string;
  created_at: string;
}

export interface DissectionRow {
  id: number;
  work_id: number;
  title: string;
  source_name: string;
  total_chapters: number;
  summary: string;
  meta: string;
  created_at: string;
}

export interface DissectionChapterRow {
  id: number;
  dissection_id: number;
  idx: number;
  title: string;
  word_count: number;
  functions: string;
  rhythm: string;
  hooks: string;
  characters: string;
  highlights: string;
  summary: string;
  raw: string;
}

const TASK_ROWS: [string, string, number, string][] = [
  ['book_dissect', 'AI 拆书 · 分批结构解析', 40, 'token'],
  ['review_chapter', 'AI 审稿 · 单章评审', 45, 'token'],
  ['proofread', 'AI 纠错 · 分批校对', 20, 'token'],
  ['deai', 'AI 去痕 · 分批改写', 35, 'token'],
];

const TEMPLATES: Record<string, { name: string; content: string }> = {
  qa_proofread: {
    name: 'AI 纠错 · 分批校对',
    content: `你是中文长篇小说校对引擎。只做校对，不改情节、不改风格、不整段重写。

逐条列出问题，只输出严格 JSON，不要代码块与解释：
{"items":[{"para":段落序号,"kind":"typo|punctuation|de_di|person|timeline|setting|repeat|other","level":"certain|suggest","before":"原文逐字片段（不超过 40 字）","after":"改后文本","reason":"一句话说明问题"}]}

检查项：错别字、标点误用（中英文标点混用、连续标点、引号不成对）、的/地/得误用、人称前后不一致、时间线矛盾、与既定设定冲突、重复用词。

硬约束：
- before 必须是「对应段落」中逐字存在的片段，能直接做字符串替换；找不到就不要报。
- 拿不准的归为 suggest；只有明确错误才标 certain。
- 一处问题只报一次；没有问题时 items 返回空数组。

【人物与设定】
{{setup}}

【正文分段（段号是整体正文里的绝对段号，必须原样回填）】
{{paragraphs}}`,
  },
  qa_deai: {
    name: 'AI 去痕 · 分批改写',
    content: `你是「去 AI 味」改写引擎。目标是让文字重新像人写的，同时保留作者语气。

只输出严格 JSON，不要代码块与解释：
{"items":[{"para":段落序号,"flags":["套话","排比堆砌","过度总结","解释性旁白","机械过渡词"],"before":"原文逐字片段（不超过 60 字）","after":"改写后的片段","reason":"为什么这样改"}]}

判定范围：
- 套话与空泛抒情（例如「仿佛整个世界都安静了」这类可替换的万能句）。
- 排比堆砌、三段式同构句。
- 过度总结：把刚发生的事再用旁白概述一遍。
- 解释性旁白：直接说明情绪或道理的句子，应改为动作、物件或选择。
- 机械过渡词：然而、因此、与此同时、值得一提的是等高频衔接词。

硬约束：
- 保留原意、人物口吻、专有名词与情节信息，不新增设定、不加戏。
- before 必须在对应段落中逐字存在，after 必须能直接替换 before（不要跨段）。
- 只改确有 AI 味的片段，写得正常的段落不要报；没有问题时 items 返回空数组。

【人物与设定】
{{setup}}

【正文分段】
{{paragraphs}}`,
  },
  qa_review_chapter: {
    name: 'AI 审稿 · 单章评审',
    content: `你是长篇小说的责任编辑，为下面这一章出具评审报告。

只输出严格 JSON，不要代码块与解释：
{"score":0到100的整数,"verdict":"一句话总评","strengths":["本章成立的优点，最多 3 条"],"items":[{"para":段落序号,"severity":"red|yellow|green","type":"文字|节奏|人物|逻辑|钩子|设定","excerpt":"原文逐字片段（不超过 40 字）","issue":"问题描述","suggestion":"可执行的修改建议"}]}

严重程度口径（与质量防线一致，不要另立一套）：
- red：会影响后续章节，必须当日处理（忘设定、世界观矛盾、主线跑偏）。
- yellow：只影响本章，本章内处理（因果生硬、人物状态前后矛盾）。
- green：只影响观感，卷末统一处理（开头平淡、内容水、伏笔漏收）。

硬约束：
- 每条都要有原文依据，excerpt 必须逐字存在；泛泛而谈的问题不要报。
- suggestion 必须能直接照做（改哪句、补什么、删什么），不要写「建议加强人物刻画」这类空话。
- 最多报 16 条，按严重程度排序。

【本章信息】
{{chapter}}

【人物与设定】
{{setup}}

【正文分段】
{{paragraphs}}`,
  },
  qa_dissect: {
    name: 'AI 拆书 · 分批结构解析',
    content: `你是爆款拆书分析师。对下面这段参考作品做结构拆解，只做模式与结构分析，不复制原文句段。

只输出严格 JSON，不要代码块与解释：
{"chapters":[{"idx":章节序号,"title":"该章标题","word_count":字数,"functions":["本章承担的叙事功能，例如 立人设/抛出冲突/升级危机/兑现爽点/回收伏笔"],"rhythm":"节奏判定，例如 铺垫/推进/小高潮/大高潮/过渡","hooks":["本章留下的钩子"],"characters":["本章出场并推动剧情的人物"],"highlights":["爽点与钩子的位置分布，例如 开篇 3 段内抛出悬念"],"summary":"不超过 60 字的结构摘要"}],"book":{"premise":"开局如何立住核心冲突","structure":"整体结构骨架","pace":"节奏曲线","highlight_distribution":"爽点分布规律","hook_distribution":"钩子分布规律","character_relations":"人物关系网与功能位","transferable":"哪些写法可迁移，哪些依赖原作 IP 不可照搬"}}

硬约束：
- 只做结构与功能判断，禁止整段复述原文，禁止摘抄超过 10 字的连续原句。
- 每一章都要出现，章节序号用给定的序号，不得改动。
- 信息不足时留空字符串或空数组，不要编造。

【参考作品】{{work}}
【本次解析范围】{{range}}
【正文】
{{content}}`,
  },
};

let schemaReady = false;

/** 惰性建表 + 计价项 + 提示词，只执行一次 */
export function ensureQaSchema() {
  if (schemaReady) return;
  const db = getDb();
  const done = db.prepare(`SELECT v FROM meta WHERE k = 'qa_schema_v1'`).get() as { v: string } | undefined;
  if (!done) {
    db.exec(`
CREATE TABLE IF NOT EXISTS qa_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  scope TEXT NOT NULL DEFAULT 'chapter',
  scope_id INTEGER,
  scope_label TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'ready',
  items TEXT NOT NULL DEFAULT '[]',
  summary TEXT NOT NULL DEFAULT '',
  meta TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_qa_reports_work ON qa_reports(work_id, kind, id DESC);

CREATE TABLE IF NOT EXISTS book_dissections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  source_name TEXT NOT NULL DEFAULT '',
  total_chapters INTEGER NOT NULL DEFAULT 0,
  summary TEXT NOT NULL DEFAULT '',
  meta TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_book_dissections_work ON book_dissections(work_id, id DESC);

CREATE TABLE IF NOT EXISTS book_dissection_chapters (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  dissection_id INTEGER NOT NULL REFERENCES book_dissections(id) ON DELETE CASCADE,
  idx INTEGER NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  word_count INTEGER NOT NULL DEFAULT 0,
  functions TEXT NOT NULL DEFAULT '[]',
  rhythm TEXT NOT NULL DEFAULT '',
  hooks TEXT NOT NULL DEFAULT '[]',
  characters TEXT NOT NULL DEFAULT '[]',
  highlights TEXT NOT NULL DEFAULT '[]',
  summary TEXT NOT NULL DEFAULT '',
  raw TEXT NOT NULL DEFAULT '{}',
  UNIQUE(dissection_id, idx)
);
CREATE INDEX IF NOT EXISTS idx_book_dissection_chapters ON book_dissection_chapters(dissection_id, idx);
`);
    for (const [key, name, points, mode] of TASK_ROWS) {
      db.prepare(
        `INSERT OR IGNORE INTO task_prices (task_key, name, points, pricing_mode, enabled) VALUES (?, ?, ?, ?, 1)`
      ).run(key, name, points, mode);
    }
    for (const [key, tpl] of Object.entries(TEMPLATES)) {
      const row = db.prepare(`SELECT 1 FROM prompt_templates WHERE key = ? LIMIT 1`).get(key);
      if (!row) {
        db.prepare(`INSERT INTO prompt_templates (key, name, version, content, active) VALUES (?, ?, 1, ?, 1)`).run(
          key,
          tpl.name,
          tpl.content
        );
      }
    }
    db.prepare(`INSERT OR REPLACE INTO meta (k, v) VALUES ('qa_schema_v1', datetime('now','localtime'))`).run();
  }
  schemaReady = true;
}

/** 提示词统一从 prompt_templates 读取 */
export function qaPrompt(
  key: 'qa_proofread' | 'qa_deai' | 'qa_review_chapter' | 'qa_dissect',
  vars: Record<string, string>
): string {
  const tpl = getPromptTemplate(key);
  return renderTemplate(tpl.content, vars);
}

/**
 * 作品设定摘要：人物铁律 + 已定死规则，供校对/审稿/去痕判断「设定冲突」。
 * 只取前若干条，避免每批重复塞满上下文。
 */
export function setupDigest(characters: { name: string; profile: string }[], rules: { content: string }[]): string {
  const people = characters
    .slice(0, 8)
    .map((c) => {
      try {
        const p = JSON.parse(c.profile || '{}') as Record<string, string>;
        const bits = [p.outer, p.voice, p.rules].filter(Boolean).map((s) => String(s).slice(0, 50));
        return `- ${c.name}${bits.length ? `：${bits.join('｜')}` : ''}`;
      } catch {
        return `- ${c.name}`;
      }
    })
    .join('\n');
  const ruleLines = rules
    .slice(0, 10)
    .map((r) => `- ${r.content.slice(0, 70)}`)
    .join('\n');
  return `【人物】\n${people || '（暂无）'}\n【世界观规则】\n${ruleLines || '（暂无）'}`;
}
