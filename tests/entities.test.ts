import test from 'node:test';
import assert from 'node:assert/strict';
import { getDb } from '../lib/db';
import { applyCharacterChanges, applyEntityChanges, formatEntityContext, listEntities } from '../lib/entities';
import type { User } from '../lib/types';

const db = getDb();
const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

function seed() {
  const userId = (
    db
      .prepare(
        `INSERT INTO users (email, password_hash, name, role, plan, points) VALUES (?, 'x', ?, 'user', 'free', 0) RETURNING id`
      )
      .get(`entity-${uniq()}@test.local`, 'entity') as { id: number }
  ).id;
  const workId = (
    db
      .prepare(`INSERT INTO works (user_id, title, chapter_words, total_words) VALUES (?, ?, 3000, 300000) RETURNING id`)
      .get(userId, `实体测试-${uniq()}`) as { id: number }
  ).id;
  const volumeId = (
    db.prepare(`INSERT INTO volumes (work_id, idx, title) VALUES (?, 1, '第一卷') RETURNING id`).get(workId) as { id: number }
  ).id;
  const chapters: number[] = [];
  for (let idx = 1; idx <= 3; idx++) {
    chapters.push(
      Number(
        db
          .prepare(`INSERT INTO chapters (work_id, volume_id, idx, title) VALUES (?, ?, ?, ?)`)
          .run(workId, volumeId, idx, `第 ${idx} 章`).lastInsertRowid
      )
    );
  }
  return { userId, workId, chapters };
}

test('地点/物品回写：首次建档，第二次更新状态与最近章节，不重复', () => {
  const { workId } = seed();

  const first = applyEntityChanges(workId, 1, [
    { type: 'place', name: '青石镇', state: '被山匪围困，城门已闭' },
    { type: 'item', name: '残缺地图', state: '到了主角手里' },
  ]);
  assert.deepEqual(first, { created: 2, updated: 0 });

  const rows = listEntities(workId);
  assert.equal(rows.length, 2);
  const town = rows.find((r) => r.name === '青石镇')!;
  assert.equal(town.type, 'place');
  assert.equal(town.first_chapter, 1);
  assert.equal(town.last_chapter, 1);
  assert.match(town.current_state, /围困/);

  const second = applyEntityChanges(workId, 2, [{ type: 'place', name: '青石镇', state: '城门已破，山匪入城' }]);
  assert.deepEqual(second, { created: 0, updated: 1 });

  const after = listEntities(workId).find((r) => r.name === '青石镇')!;
  assert.equal(after.first_chapter, 1, '首次出现章节不应被覆盖');
  assert.equal(after.last_chapter, 2);
  assert.match(after.current_state, /城门已破/);
  assert.equal(listEntities(workId).length, 2, '同名同类型只保留一条档案');
});

test('同名不同类分开存；空名称被忽略', () => {
  const { workId } = seed();
  applyEntityChanges(workId, 1, [
    { type: 'place', name: '断魂崖', state: '栈道塌了' },
    { type: 'org', name: '断魂崖', state: '崖上的匪帮换了当家' },
    { type: 'item', name: '   ', state: '无效' },
  ]);
  const rows = listEntities(workId);
  assert.equal(rows.length, 2);
  assert.equal(rows.filter((r) => r.name === '断魂崖').length, 2);
});

test('人物回写：新人物自动建档，已有人物更新状态与最近章节', () => {
  const { workId, chapters } = seed();
  db.prepare(
    `INSERT INTO characters (work_id, name, tier, current_state, first_chapter) VALUES (?, '沈砚', 'lead', '旧状态', 1)`
  ).run(workId);

  const first = applyCharacterChanges(workId, chapters[0], 1, [
    { name: '沈砚', state: '左臂受伤，在青石镇客栈' },
    { name: '阿禾', state: '第一次出场，替主角引路' },
  ]);
  assert.deepEqual(first, { created: 1, updated: 1 });

  const shen = db.prepare(`SELECT * FROM characters WHERE work_id = ? AND name = '沈砚'`).get(workId) as any;
  assert.match(shen.current_state, /左臂受伤/);
  assert.equal(shen.last_chapter, 1);
  assert.equal(shen.first_chapter, 1);

  const ahe = db.prepare(`SELECT * FROM characters WHERE work_id = ? AND name = '阿禾'`).get(workId) as any;
  assert.equal(ahe.tier, 'extra');
  assert.equal(ahe.first_chapter, 1);
  assert.equal(ahe.last_chapter, 1);

  const states = db
    .prepare(`SELECT * FROM character_states WHERE work_id = ? ORDER BY id`)
    .all(workId) as any[];
  assert.equal(states.length, 2);

  // 同章重复确认：更新轨迹而不是灌重复
  applyCharacterChanges(workId, chapters[0], 1, [{ name: '沈砚', state: '左臂包扎后离开客栈' }]);
  const again = db.prepare(`SELECT * FROM character_states WHERE character_id = ?`).all(shen.id) as any[];
  assert.equal(again.length, 1);
  assert.match(again[0].state, /离开客栈/);
});

test('注入上下文：按最近章节排序并带类型标签，空库返回空串', () => {
  const { workId } = seed();
  assert.equal(formatEntityContext(workId), '');

  applyEntityChanges(workId, 1, [{ type: 'place', name: '旧城', state: '已废弃' }]);
  applyEntityChanges(workId, 3, [{ type: 'org', name: '玄衣卫', state: '开始追捕主角' }]);

  const ctx = formatEntityContext(workId);
  assert.match(ctx, /\[地点\] 旧城/);
  assert.match(ctx, /\[组织\] 玄衣卫/);
  assert.ok(ctx.indexOf('玄衣卫') < ctx.indexOf('旧城'), '最近出现的实体应排在前面');
});
