/**
 * 工作台加载基准测试：量化「章节正文是否随列表下发」的代价。
 *
 * 用法：node scripts/bench-workspace.mjs [章节数] [每章字数]
 * 前置：必须用 Node 24 运行（better-sqlite3 按 ABI 137 编译），
 *       即 `PATH="/d/nodejs:$PATH" node scripts/bench-workspace.mjs`
 *
 * 做法：复制线上库到临时目录，灌入模拟章节，分别测量
 *   1) 旧写法 SELECT *（含 draft/final 全文）
 *   2) 新写法 仅元数据 + has_body / body_chars
 *   3) 单章正文按需读取
 * 测完自动删除临时库，不触碰 data/lingjing.db。
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const srcPath = path.join(root, 'data', 'lingjing.db');
const tmpDir = path.join(root, '.tmp-bench');

const CHAPTERS = Number(process.argv[2] || 300);
const WORDS = Number(process.argv[3] || 3000);

if (!fs.existsSync(srcPath)) {
  console.error(`找不到数据库：${srcPath}`);
  process.exit(1);
}

const mb = (bytes) => `${(bytes / 1024 / 1024).toFixed(2)} MB`;
const kb = (bytes) => `${(bytes / 1024).toFixed(1)} KB`;

// 用常用汉字池生成低重复度文本，让 gzip 压缩比接近真实小说
const POOL =
  '的一是了我不人在他有这个上们来到时大地为子中你说生国年着就那和要她出也得里后自以会家可下而过天去能对小多然于心学么之都好看起发当没成只如事把还用第样道想作种开美总从无情己面最女但现前些所同日手又行意动方期它头经长儿回位分爱老因很给名法间斯知世什两次使身者被高已亲其进此话常与活正感';
let seed = 42;
const rnd = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const genText = (n) => {
  let s = '';
  for (let i = 0; i < n; i++) {
    s += POOL[Math.floor(rnd() * POOL.length)];
    if (i % 18 === 17) s += '，';
    if (i % 90 === 89) s += '。\n';
  }
  return s;
};

fs.rmSync(tmpDir, { recursive: true, force: true });
fs.mkdirSync(tmpDir, { recursive: true });
const tmpPath = path.join(tmpDir, 'bench.db');

const src = new Database(srcPath, { readonly: true });
await src.backup(tmpPath);
src.close();

const db = new Database(tmpPath);
db.pragma('journal_mode = WAL');

const owner = db.prepare('SELECT id FROM users ORDER BY id LIMIT 1').get();
if (!owner) {
  console.error('数据库里还没有任何用户，无法建立压测作品。请先初始化或注册一个账号。');
  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
  process.exit(1);
}
const workId = db
  .prepare(`INSERT INTO works (user_id, title, genre, total_words, chapter_words) VALUES (?, ?, '玄幻', ?, ?)`)
  .run(owner.id, '__bench__', CHAPTERS * WORDS, WORDS).lastInsertRowid;
const volId = db
  .prepare(`INSERT INTO volumes (work_id, idx, title) VALUES (?, 1, '第一卷')`)
  .run(workId).lastInsertRowid;

const ins = db.prepare(
  `INSERT INTO chapters (work_id, volume_id, idx, title, task_card, outline, draft, final, word_count, status)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft')`
);
db.transaction(() => {
  for (let i = 1; i <= CHAPTERS; i++) {
    const text = genText(WORDS);
    ins.run(workId, volId, i, `第${i}章 压测`, '压测任务卡', '压测细纲', text, text, WORDS);
  }
})();

const size = (v) => Buffer.byteLength(JSON.stringify(v), 'utf8');

const t1 = performance.now();
const legacy = db.prepare(`SELECT * FROM chapters WHERE work_id = ? ORDER BY idx`).all(workId);
const t2 = performance.now();

const t3 = performance.now();
const lean = db
  .prepare(
    `SELECT id, work_id, volume_id, idx, title, task_card, task_type, rhythm,
            hook_type, hook_status, hook_due_idx, outline, word_count, status,
            created_at, updated_at,
            CASE WHEN TRIM(COALESCE(final, '')) <> '' OR TRIM(COALESCE(draft, '')) <> ''
                 THEN 1 ELSE 0 END AS has_body,
            LENGTH(TRIM(COALESCE(NULLIF(final, ''), draft, ''))) AS body_chars
     FROM chapters WHERE work_id = ? ORDER BY idx`
  )
  .all(workId);
const t4 = performance.now();

const t5 = performance.now();
db.prepare(`SELECT draft, final FROM chapters WHERE id = ?`).get(legacy[0].id);
const t6 = performance.now();

const legacyJson = JSON.stringify(legacy);
const leanJson = JSON.stringify(lean);

console.log('');
console.log(`压测规模：${CHAPTERS} 章 × ${WORDS} 字 ≈ ${((CHAPTERS * WORDS) / 10000).toFixed(0)} 万字`);
console.log('─'.repeat(56));
console.log('发现力：旧写法（SELECT * 含 draft/final 全文）');
console.log(`  查询      ${(t2 - t1).toFixed(1)} ms`);
console.log(`  原始体积  ${mb(Buffer.byteLength(legacyJson))}`);
console.log(`  gzip 体积 ${mb(zlib.gzipSync(legacyJson).length)}  ← 每次切 Tab 的下载量`);
console.log('');
console.log('当前实现：仅元数据（正文按需）');
console.log(`  查询      ${(t4 - t3).toFixed(1)} ms`);
console.log(`  原始体积  ${kb(Buffer.byteLength(leanJson))}`);
console.log(`  gzip 体积 ${kb(zlib.gzipSync(leanJson).length)}  ← 每次切 Tab 的下载量`);
console.log('');
console.log(`单章正文按需读取 ${(t6 - t5).toFixed(2)} ms（${kb(size(legacy[0].draft))}）`);
console.log('─'.repeat(56));
const ratio = Buffer.byteLength(legacyJson) / Buffer.byteLength(leanJson);
const saved = zlib.gzipSync(legacyJson).length - zlib.gzipSync(leanJson).length;
console.log(`收益：体积缩小 ${ratio.toFixed(0)} 倍，每次切 Tab 少下载 ${mb(saved)}`);
console.log('');

db.close();
fs.rmSync(tmpDir, { recursive: true, force: true });
