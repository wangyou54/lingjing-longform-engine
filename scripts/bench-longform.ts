/**
 * 百万字长篇 bench：用临时库 + 合成数据，实测真实代码路径。
 *
 * 覆盖：
 *  1. 大纲/长线页 loadWorkspace（章节列表元数据，不含正文）
 *  2. 单章详情读取（含 3000 字正文）
 *  3. buildMemoryBundle + buildChapterPrompt + formatLayeredRecap 上下文装配
 *  4. 整本 TXT / DOCX / EPUB / 分章 ZIP 导出
 *
 * 运行：npm run bench:longform
 * 可用环境变量：BENCH_CHAPTERS（默认 333）、BENCH_WORDS（默认 3000）
 * 结束后删除临时库，不触碰 data/lingjing.db。
 */
import fs from 'fs';
import path from 'path';

const targetDir = path.join(process.cwd(), '.tmp-bench-1m');
fs.rmSync(targetDir, { recursive: true, force: true });
fs.mkdirSync(targetDir, { recursive: true });
process.env.LJ_DB_PATH = path.join(targetDir, 'bench.db');
process.env.LJ_ADMIN_PASSWORD = 'bench-only-password';

const TOTAL = Math.max(30, Number(process.env.BENCH_CHAPTERS) || 333);
const PER_CHAPTER = Math.max(500, Number(process.env.BENCH_WORDS) || 3000);
const VOLUME_SIZE = 20;

const now = () => performance.now();
const fmtMs = (ms: number) => `${ms.toFixed(1)} ms`;
const mb = (n: number) => `${(n / 1024 / 1024).toFixed(2)} MB`;
const kb = (n: number) => `${(n / 1000).toFixed(1)} KB`;
const kchars = (n: number) => `${(n / 1000).toFixed(1)} 千字`;

async function main() {
const { getDb } = await import('../lib/db');
const db = getDb();

const seedStart = now();
const insertUser = db.prepare(`INSERT INTO users (email, password_hash, name, role, plan, points) VALUES (?, 'bench', ?, 'user', 'pro', 10000)`);
const userId = Number(insertUser.run('bench-longform@local.test', '压测临时用户').lastInsertRowid);
const insertWork = db.prepare(
  `INSERT INTO works (user_id, title, genre, synopsis, platform, total_words, chapter_words, tone, pov)
   VALUES (?, '百万字压测作品', '玄幻', '用于验证百万字长篇引擎的合成作品，不含真实作品内容。', '起点中文网', ?, ?, '冷峻克制', '第三人称限知')`
);
const workId = Number(insertWork.run(userId, TOTAL * PER_CHAPTER, PER_CHAPTER).lastInsertRowid);

db.prepare(
  `INSERT INTO mainlines (work_id, motivation, obstacle, goal, cost, growth, act1, act2, act3) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
).run(
  workId,
  '找回被抹去的姓名',
  '天穹议会的追猎',
  '在最后一卷登临旧神遗址',
  '每前进一步失去一段记忆',
  '从复仇者变成守门人',
  '离开故乡，确认敌人存在',
  '联合旧敌，付出代价',
  '直面旧神，选择留下还是毁掉'
);

const seedChar = db.prepare(`INSERT INTO characters (work_id, name, tier, archetype, profile, current_state) VALUES (?, ?, ?, ?, ?, ?)`);
const charIds: number[] = [];
const names = ['沈砚', '阿箬', '陆沉舟', '白鹿', '顾长夜', '玄鸟', '姜禾', '无面人'];
names.forEach((name, i) => {
  const tier = i < 2 ? 'lead' : i < 5 ? 'support' : 'extra';
  const profile = JSON.stringify({
    outer: `${name}的外在形象：瘦削、寡言、随身带着一件旧物。`,
    inner: `${name}真正在意的是被记住，而不是赢。`,
    motive: '找回被抹去的姓名',
    fear: '再次失去重要的人',
    abilities: '以记忆为代价换取一次逆转',
    voice: '句子短，很少用感叹号',
    rules: '不欠人情，也不让别人欠自己',
  });
  charIds.push(Number(seedChar.run(workId, name, tier, '旧时代的幸存者', profile, '在第一卷末失去一半记忆').lastInsertRowid));
});

db.prepare(`INSERT INTO style_samples (work_id, title, source, content) VALUES (?, '风格样本', '作者手写', ?)`).run(
  workId,
  '夜色压在山脊上，风从断崖间穿过。'.repeat(80).slice(0, 900)
);

const ruleStmt = db.prepare(`INSERT INTO world_rules (work_id, category, content, rule_type) VALUES (?, ?, ?, 'fixed')`);
for (let i = 1; i <= 20; i++) ruleStmt.run(workId, i % 3 === 0 ? '力量体系' : '社会规则', `第 ${i} 条已定死规则：力量的使用必须付出等价记忆，任何例外都会被天穹议会记录。`);

const volumeStmt = db.prepare(`INSERT INTO volumes (work_id, idx, title, start_state, core_conflict, end_state) VALUES (?, ?, ?, ?, ?, ?)`);
const chapterStmt = db.prepare(
  `INSERT INTO chapters (work_id, volume_id, idx, title, task_card, task_type, rhythm, hook_type, hook_due_idx, outline, draft, final, word_count, status)
   VALUES (?, ?, ?, ?, ?, '推进', '推进', '悬念', ?, ?, '', ?, ?, 'final')`
);
const summaryStmt = db.prepare(
  `INSERT INTO summaries (work_id, chapter_id, core_event, character_changes, reveals, foreshadowing_in, foreshadowing_out, confirmed)
   VALUES (?, ?, ?, ?, '[]', '[]', '[]', 1)`
);
const stateStmt = db.prepare(`INSERT INTO character_states (work_id, character_id, chapter_id, state) VALUES (?, ?, ?, ?)`);

const baseParagraph = '夜色压在山脊上，风从断崖间穿过。他把旧铜牌按进掌心，听见远处钟声一层层落下来。'.repeat(120);
const chapters: { id: number; idx: number; volumeId: number }[] = [];

let volumeId = 0;
db.exec('BEGIN');
for (let start = 1; start <= TOTAL; start += VOLUME_SIZE) {
  const end = Math.min(TOTAL, start + VOLUME_SIZE - 1);
  volumeId = Number(
    volumeStmt.run(
      workId,
      Math.ceil(start / VOLUME_SIZE),
      `第 ${Math.ceil(start / VOLUME_SIZE)} 卷 · 断崖与旧钟`,
      '主角刚离开故乡',
      '追猎者逼近，旧盟友要求交换记忆',
      '主角确认了敌人也是旧日的自己'
    ).lastInsertRowid
  );
  for (let idx = start; idx <= end; idx++) {
    const body = `${baseParagraph.slice(0, Math.max(1, PER_CHAPTER - 24))}（第 ${idx} 章终稿。）`;
    const chId = Number(
      chapterStmt.run(
        workId,
        volumeId,
        idx,
        `第 ${idx} 章 · 旧钟`,
        `第 ${idx} 章任务卡：沈砚与阿箬在第 ${idx} 章推进主线，回收第 ${Math.max(1, idx - 7)} 章的伏笔，结尾留下新的悬念。`,
        idx + 3,
        `第 ${idx} 章细纲：主角抵达断崖，与旧盟友谈判，付出记忆，换来一次反击。`,
        body,
        PER_CHAPTER
      ).lastInsertRowid
    );
    chapters.push({ id: chId, idx, volumeId });
    summaryStmt.run(
      workId,
      chId,
      `第 ${idx} 章：主角在断崖与旧盟友谈判，放弃一段记忆换取出击机会，追猎者逼近，结尾钟声再次响起。`,
      JSON.stringify([
        { name: '沈砚', state: `第 ${idx} 章后失去一段记忆，仍坚持追查` },
        { name: '阿箬', state: `第 ${idx} 章后开始怀疑沈砚的选择` },
      ])
    );
    if (idx > TOTAL - 12) {
      stateStmt.run(workId, charIds[0], chId, `第 ${idx} 章：记忆缺口扩大`);
      stateStmt.run(workId, charIds[1], chId, `第 ${idx} 章：与沈砚出现裂痕`);
    }
  }
}
for (let i = 0; i < 1500; i++) {
  db.prepare(`INSERT INTO canon_facts (work_id, kind, fact, source_chapter) VALUES (?, 'reveal', ?, ?)`).run(
    workId,
    `事实台账第 ${i + 1} 条：旧神遗址的封印与记忆代价已经在前文坐实，后续不得推翻。`,
    Math.min(TOTAL, 1 + Math.floor((i * TOTAL) / 1500))
  );
}
for (let start = 1; start <= TOTAL; start += 10) {
  const end = Math.min(TOTAL, start + 9);
  if (end - start + 1 < 10 && end !== TOTAL) continue;
  db.prepare(
    `INSERT INTO arc_summaries (work_id, level, start_idx, end_idx, title, content, key_events, source_count, confirmed)
     VALUES (?, 'arc', ?, ?, ?, ?, '[]', ?, 1)`
  ).run(
    workId,
    start,
    end,
    `第 ${start}—${end} 章`,
    `这一段里，主角一行从断崖走到旧钟楼：谈判、失忆、反击，代价越来越清楚。${'旧钟声在夜里回响。'.repeat(20)}`.slice(0, 420),
    end - start + 1
  );
}
for (const v of db.prepare(`SELECT id, idx FROM volumes WHERE work_id = ? ORDER BY idx`).all(workId) as { id: number; idx: number }[]) {
  const range = db.prepare(`SELECT MIN(idx) AS s, MAX(idx) AS e FROM chapters WHERE work_id = ? AND volume_id = ?`).get(workId, v.id) as {
    s: number;
    e: number;
  };
  db.prepare(
    `INSERT INTO arc_summaries (work_id, level, start_idx, end_idx, volume_id, title, content, key_events, source_count, confirmed)
     VALUES (?, 'volume', ?, ?, ?, ?, ?, '[]', ?, 1)`
  ).run(
    workId,
    range.s,
    range.e,
    v.id,
    `第 ${v.idx} 卷《断崖与旧钟》`,
    `本卷从离开故乡开始，到确认敌人是旧日的自己结束：主角付出记忆、失去盟友，却第一次看清追猎者真正想要的东西。${'旧钟声在卷末停下。'.repeat(20)}`.slice(0, 520),
    range.e - range.s + 1
  );
}
db.prepare(
  `INSERT INTO arc_summaries (work_id, level, start_idx, end_idx, title, content, key_events, source_count, confirmed)
   VALUES (?, 'book', 1, ?, '全书总纲', ?, '[]', ?, 1)`
).run(
  workId,
  TOTAL,
  `全书截至第 ${TOTAL} 章：主角从复仇者变成守门人，旧神遗址的封印仍未完全打开，最后的代价尚未支付。${'主线已经收束到最后一卷。'.repeat(20)}`.slice(0, 620),
  TOTAL
);
const fsStmt = db.prepare(
  `INSERT INTO foreshadowings (work_id, title, content, planted_chapter, due_chapter, resolve_plan, status) VALUES (?, ?, ?, ?, ?, ?, 'pending')`
);
for (let i = 0; i < 30; i++) {
  fsStmt.run(
    workId,
    `伏笔 ${i + 1}：旧铜牌上的裂纹`,
    '旧铜牌的裂纹与天穹议会的印记一致，需要在后文回收。',
    Math.max(1, TOTAL - 200 + i * 3),
    Math.min(TOTAL, TOTAL - 20 + i),
    '在最后一卷用旧铜牌打开遗址'
  );
}
db.exec('COMMIT');
const seedMs = now() - seedStart;

// ── 动态导入被测代码（必须在设置 LJ_DB_PATH 之后） ──
const { loadWorkspace } = await import('../lib/workspace');
const { buildMemoryBundle, buildChapterPrompt, memoryStats } = await import('../lib/memory');
const { formatLayeredRecap } = await import('../lib/longform');
const { buildDocx } = await import('../lib/export/docx');
const { buildEpub } = await import('../lib/export/epub');
const { buildChapterZip } = await import('../lib/export/chapter-zip');

const results: { label: string; time: string; size: string; note: string }[] = [];
const push = (label: string, ms: number, size = '—', note = '') => {
  results.push({ label, time: fmtMs(ms), size, note });
};

const outlineStart = now();
const outlineData = loadWorkspace(workId, 'outline');
const outlineMs = now() - outlineStart;
const chapterListJson = JSON.stringify(outlineData.chapters ?? []);
push('大纲页 loadWorkspace（章节列表元数据）', outlineMs, kb(chapterListJson.length), `${(outlineData.chapters ?? []).length} 章，不含正文`);

const longformStart = now();
const longformData = loadWorkspace(workId, 'longform');
const longformMs = now() - longformStart;
push('长线页 loadWorkspace（分层记忆+预算）', longformMs, kb(JSON.stringify(longformData).length), '含记忆预览与上下文预算');

const lastChapter = chapters[chapters.length - 1];
const detailStart = now();
const detail = db.prepare(`SELECT * FROM chapters WHERE id = ?`).get(lastChapter.id) as any;
const detailMs = now() - detailStart;
push('单章详情读取（含正文）', detailMs, kb(Buffer.byteLength(JSON.stringify(detail))), `第 ${lastChapter.idx} 章`);

const bundleStart = now();
const bundle = buildMemoryBundle(workId, lastChapter.id);
const bundleMs = now() - bundleStart;
const promptStart = now();
const prompt = buildChapterPrompt(bundle);
const promptMs = now() - promptStart;
const stats = memoryStats(bundle);
push('记忆装配 buildMemoryBundle', bundleMs, kchars(prompt.prompt.length), `${bundle.summaries.length} 条近章摘要`);
push('整章 prompt 组装（含预算截断）', promptMs, kchars(prompt.prompt.length), `约 ${stats.tokens} tokens，${stats.budget.sections.filter((s) => s.trimmed).length} 块截断`);

const recapStart = now();
const recap = formatLayeredRecap(workId, TOTAL + 1);
const recapMs = now() - recapStart;
push('分层回放 formatLayeredRecap', recapMs, kchars(recap.text.length), `覆盖第 ${recap.fromIdx}—${recap.toIdx} 章`);

const work = db.prepare(`SELECT * FROM works WHERE id = ?`).get(workId) as any;
const volumes = db.prepare(`SELECT * FROM volumes WHERE work_id = ? ORDER BY idx`).all(workId) as any[];
const allChapters = db.prepare(`SELECT * FROM chapters WHERE work_id = ? ORDER BY idx`).all(workId) as any[];

const txtStart = now();
const txt = allChapters.map((c) => `第 ${c.idx} 章 ${c.title}\n\n${c.final}`).join('\n\n');
push('整本 TXT 拼接', now() - txtStart, mb(Buffer.byteLength(txt)), `${allChapters.length} 章`);

const docxStart = now();
const docx = buildDocx(work, volumes, allChapters);
push('整本 DOCX 构建', now() - docxStart, mb(docx.length), '');

const epubStart = now();
const epub = buildEpub(work, '压测作者', allChapters);
push('整本 EPUB 构建', now() - epubStart, mb(epub.length), '');

const zipStart = now();
const chapterZip = buildChapterZip(work, allChapters);
push('分章 ZIP 构建', now() - zipStart, mb(chapterZip.length), `${allChapters.length} 个文件`);

const totalChars = allChapters.reduce((s, c) => s + (c.final?.length ?? 0), 0);

console.log('\n=== 百万字长篇 bench ===');
console.log(`规模：${TOTAL} 章 × ${PER_CHAPTER} 字 ≈ ${(totalChars / 10000).toFixed(1)} 万字（${(totalChars / 10000 / 100).toFixed(2)} 百万字）`);
console.log(`合成数据注入：${fmtMs(seedMs)}`);
console.log('');
console.log(`${'项目'.padEnd(40)}${'耗时'.padStart(12)}${'体积'.padStart(14)}  说明`);
console.log('-'.repeat(100));
for (const r of results) {
  console.log(`${r.label.padEnd(40)}${r.time.padStart(12)}${r.size.padStart(14)}  ${r.note}`);
}
console.log('-'.repeat(100));
const totalBenchMs = results.reduce((s, r) => s + parseFloat(r.time), 0);
console.log(`关键路径合计：${fmtMs(totalBenchMs)}（不含合成数据注入与导出编码细节）`);
console.log('说明：全部使用临时库与合成数据，未调用任何线上模型。');

db.close();
fs.rmSync(targetDir, { recursive: true, force: true });
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
