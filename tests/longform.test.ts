import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { getDb } from '../lib/db';
import { CONTEXT_BUDGET, truncateByBudget } from '../lib/memory';
import { estimateBatchPoints, planBatch } from '../lib/batch';
import { formatLayeredRecap } from '../lib/longform';
import type { Work } from '../lib/types';

const db = getDb();
const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2)}`;

function makeUser(name: string) {
  return db
    .prepare(
      `INSERT INTO users (email, password_hash, name, role, plan, points) VALUES (?, 'x', ?, 'user', 'free', 0) RETURNING id`
    )
    .get(`${name}-${uniq()}@test.local`, name) as { id: number };
}

function makeWork(userId: number, chapterWords = 3000) {
  return db
    .prepare(`INSERT INTO works (user_id, title, chapter_words, total_words) VALUES (?, ?, ?, ?) RETURNING *`)
    .get(userId, `长篇测试-${uniq()}`, chapterWords, 1000000) as Work;
}

function makeVolume(workId: number) {
  return db
    .prepare(`INSERT INTO volumes (work_id, idx, title) VALUES (?, 1, '第一卷') RETURNING id`)
    .get(workId) as { id: number };
}

after(() => {
  // 临时库由 tests/setup.ts 指向系统临时目录，进程结束即释放
});

test('上下文预算：超限截断保留开头并打标记，未超限原样返回', () => {
  const long = truncateByBudget('甲'.repeat(CONTEXT_BUDGET.characters + 200), CONTEXT_BUDGET.characters);
  assert.equal(long.trimmed, true);
  assert.ok(long.text.length <= CONTEXT_BUDGET.characters, '截断后不得超过预算');
  assert.match(long.text, /已按预算截断/);

  const short = truncateByBudget('短文本', 100);
  assert.deepEqual(short, { text: '短文本', trimmed: false });
});

test('批量选章：默认跳过已有正文，overwrite 时全部重写', () => {
  const user = makeUser('batch');
  const work = makeWork(user.id);
  const vol = makeVolume(work.id);
  const insert = db.prepare(
    `INSERT INTO chapters (work_id, volume_id, idx, title, draft, final, status) VALUES (?, ?, ?, ?, ?, '', 'generated')`
  );
  for (let idx = 1; idx <= 8; idx++) {
    insert.run(work.id, vol.id, idx, `第 ${idx} 章`, idx === 3 || idx === 5 ? '已有草稿' : '');
  }

  const plan = planBatch(work.id, { fromIdx: 2, count: 3 });
  assert.deepEqual(
    plan.chapters.map((c) => c.idx),
    [2, 4, 6]
  );
  assert.equal(plan.skipped, 2);

  const overwrite = planBatch(work.id, { fromIdx: 2, count: 3, overwrite: true });
  assert.deepEqual(
    overwrite.chapters.map((c) => c.idx),
    [2, 3, 4]
  );
});

test('批量成本预估：按写章任务价 × 章数', () => {
  const user = makeUser('estimate');
  const work = makeWork(user.id);
  const points = estimateBatchPoints(work, undefined, 'free', 3);
  assert.ok(points > 0, '应给出非零预估');
});

test('分层回放：百万字后期的近期章节仍在覆盖区间内', () => {
  const user = makeUser('recap');
  const work = makeWork(user.id, 3000);
  const vol = makeVolume(work.id);
  const total = 333;

  db.exec('BEGIN');
  const insertChapter = db.prepare(
    `INSERT INTO chapters (work_id, volume_id, idx, title, final, word_count, status) VALUES (?, ?, ?, ?, ?, ?, 'final')`
  );
  const insertSummary = db.prepare(
    `INSERT INTO summaries (work_id, chapter_id, core_event, character_changes, reveals, foreshadowing_in, foreshadowing_out, confirmed)
     VALUES (?, ?, ?, '[]', '[]', '[]', '[]', 1)`
  );
  for (let idx = 1; idx <= total; idx++) {
    const chId = Number(insertChapter.run(work.id, vol.id, idx, `第 ${idx} 章`, '正文', 3000).lastInsertRowid);
    insertSummary.run(work.id, chId, `第 ${idx} 章：主角继续推进主线，付出记忆，追兵逼近。`);
  }
  for (let start = 1; start + 9 <= total; start += 10) {
    db.prepare(
      `INSERT INTO arc_summaries (work_id, level, start_idx, end_idx, title, content, key_events, source_count, confirmed)
       VALUES (?, 'arc', ?, ?, ?, ?, '[]', 10, 1)`
    ).run(work.id, start, start + 9, `第 ${start}—${start + 9} 章`, `第 ${start}—${start + 9} 章：谈判、失忆、反击。`);
  }
  db.prepare(
    `INSERT INTO arc_summaries (work_id, level, start_idx, end_idx, title, content, key_events, source_count, confirmed)
     VALUES (?, 'volume', 1, ?, '第一卷', '从离开故乡到确认敌人是旧日的自己。', '[]', ?, 1)`
  ).run(work.id, total, total);
  db.prepare(
    `INSERT INTO arc_summaries (work_id, level, start_idx, end_idx, title, content, key_events, source_count, confirmed)
     VALUES (?, 'book', 1, ?, '全书总纲', '截至第 333 章，封印仍未完全打开。', '[]', ?, 1)`
  ).run(work.id, total, total);
  db.exec('COMMIT');

  const recap = formatLayeredRecap(work.id, total + 1);
  assert.ok(recap.text.length > 0);
  assert.ok(recap.toIdx >= total - 10, `覆盖终点应接近当前进度，实际 ${recap.toIdx}`);
  assert.ok(recap.fromIdx <= 300, `覆盖起点不应丢最近 30 章，实际 ${recap.fromIdx}`);
  assert.ok(recap.parts.some((p) => p.key === 'arc'), '应包含段落层');
});
