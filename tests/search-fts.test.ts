import test from 'node:test';
import assert from 'node:assert/strict';
import { getDb } from '../lib/db';
import { searchWork, segmentCJK } from '../lib/search';

const db = getDb();
const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2)}`;

function seedWork(chapters: { idx: number; title: string; body: string }[]) {
  const user = db
    .prepare(`INSERT INTO users (email, password_hash, name, role, plan, points) VALUES (?, 'x', 'fts', 'user', 'free', 0) RETURNING id`)
    .get(`fts-${uniq()}@test.local`) as { id: number };
  const work = db
    .prepare(`INSERT INTO works (user_id, title, chapter_words, total_words) VALUES (?, ?, 3000, 300000) RETURNING id`)
    .get(user.id, `检索测试-${uniq()}`) as { id: number };
  const volume = db
    .prepare(`INSERT INTO volumes (work_id, idx, title) VALUES (?, 1, '第一卷') RETURNING id`)
    .get(work.id) as { id: number };
  const insert = db.prepare(
    `INSERT INTO chapters (work_id, volume_id, idx, title, draft, final, status) VALUES (?, ?, ?, ?, ?, '', 'draft')`
  );
  for (const c of chapters) insert.run(work.id, volume.id, c.idx, c.title, c.body);
  return work.id;
}

test('按字切分：汉字逐字成 token，英文单词保持完整', () => {
  assert.equal(segmentCJK('龙神dragon降临'), '龙 神 dragon 降 临');
  assert.equal(segmentCJK('  令牌 '), '令 牌');
});

test('FTS 检索：1 字 / 2 字 / 3 字词都能命中，且与 instr 结果一致', () => {
  const workId = seedWork([
    { idx: 1, title: '雪夜', body: '他握紧令牌，龙神在远处低语。' },
    { idx: 2, title: '黎明', body: '龙神的影子掠过城墙，无人敢抬头。' },
    { idx: 3, title: '独行', body: '山道上只有风声，没有别人。' },
  ]);

  for (const q of ['龙', '令牌', '龙神', '龙神的影子']) {
    const res = searchWork(workId, q, 20);
    const chapterHits = res.hits.filter((h) => h.kind === 'chapter');
    const expected = db
      .prepare(
        `SELECT COUNT(*) AS n FROM chapters WHERE work_id = ? AND (instr(COALESCE(final,''), ?) > 0 OR instr(COALESCE(draft,''), ?) > 0 OR instr(title, ?) > 0)`
      )
      .get(workId, q, q, q) as { n: number };
    assert.equal(chapterHits.length, expected.n, `查询「${q}」命中数应一致`);
    assert.ok(chapterHits.length > 0, `查询「${q}」应有命中`);
  }
});

test('FTS 检索：标题命中与正文命中区分，摘录不夹带切分空格', () => {
  const workId = seedWork([
    { idx: 1, title: '血月当空', body: '夜色很沉。' },
    { idx: 2, title: '归途', body: '血月之下他回到旧宅。' },
  ]);

  const res = searchWork(workId, '血月', 20);
  const byIdx = new Map(res.hits.filter((h) => h.kind === 'chapter').map((h) => [h.idx, h.snippet]));
  assert.equal(byIdx.get(1), '标题命中');
  assert.match(byIdx.get(2) || '', /血月之下他回到旧宅/);
  for (const snip of byIdx.values()) assert.ok(!/血 月/.test(snip || ''), '摘录里不应出现按字切分的空格');
});

test('FTS 检索：索引增量同步——改正文后无需重建也能搜到新内容', () => {
  const workId = seedWork([{ idx: 1, title: '起笔', body: '开头空无一物。' }]);
  assert.equal(searchWork(workId, '旧铜镜', 20).hits.filter((h) => h.kind === 'chapter').length, 0);

  // 真实写路径都会同时更新 word_count 与 updated_at，这里照做
  db.prepare(`UPDATE chapters SET draft = ?, word_count = ?, updated_at = datetime('now','localtime') WHERE work_id = ?`).run(
    '镜台上放着一面旧铜镜。',
    11,
    workId
  );
  const res = searchWork(workId, '旧铜镜', 20);
  assert.equal(res.hits.filter((h) => h.kind === 'chapter').length, 1);
});

test('FTS 检索：章节删除后索引同步清理，不会搜到幽灵命中', () => {
  const workId = seedWork([
    { idx: 1, title: '一', body: '檐下有青苔。' },
    { idx: 2, title: '二', body: '青苔爬满石阶。' },
  ]);
  assert.equal(searchWork(workId, '青苔', 20).hits.filter((h) => h.kind === 'chapter').length, 2);
  db.prepare(`DELETE FROM chapters WHERE work_id = ? AND idx = 2`).run(workId);
  const res = searchWork(workId, '青苔', 20);
  assert.equal(res.hits.filter((h) => h.kind === 'chapter').length, 1);
});
