import test from 'node:test';
import assert from 'node:assert/strict';
import { getDb } from '../lib/db';
import { listWriteIntents, recordWriteIntent, rollbackWriteIntent } from '../lib/write-intent';

const db = getDb();
const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

function seed() {
  const userId = (
    db
      .prepare(`INSERT INTO users (email, password_hash, name, role, plan, points) VALUES (?, 'x', ?, 'user', 'free', 0) RETURNING id`)
      .get(`intent-${uniq()}@test.local`, 'intent') as { id: number }
  ).id;
  const workId = (
    db
      .prepare(`INSERT INTO works (user_id, title, genre, synopsis) VALUES (?, ?, '玄幻', '简介') RETURNING id`)
      .get(userId, `写入测试-${uniq()}`) as { id: number }
  ).id;
  const volumeId = (
    db.prepare(`INSERT INTO volumes (work_id, idx, title) VALUES (?, 1, '第一卷') RETURNING id`).get(workId) as { id: number }
  ).id;
  const chapterId = (
    db
      .prepare(`INSERT INTO chapters (work_id, volume_id, idx, title, draft, task_card) VALUES (?, ?, 1, '第一章', '原始正文', '原始任务卡') RETURNING id`)
      .get(workId, volumeId) as { id: number }
  ).id;
  const characterId = (
    db
      .prepare(`INSERT INTO characters (work_id, name, profile, current_state) VALUES (?, '主角', ?, ?) RETURNING id`)
      .get(workId, JSON.stringify({ age: 18 }), '完好') as { id: number }
  ).id;
  return { userId, workId, chapterId, characterId };
}

test('写入记录：按作品隔离，倒序列出最近 N 条', () => {
  const a = seed();
  const b = seed();
  recordWriteIntent({ workId: a.workId, userId: a.userId, kind: 'chapter_task', targetType: 'chapter', targetId: a.chapterId, before: '{}', after: '{}' });
  recordWriteIntent({ workId: b.workId, userId: b.userId, kind: 'chapter_task', targetType: 'chapter', targetId: b.chapterId, before: '{}', after: '{}' });

  const listA = listWriteIntents(a.workId);
  assert.equal(listA.length, 1);
  assert.equal(listA[0].status, 'applied');
  assert.equal(listWriteIntents(b.workId).length, 1, '不串作品');
});

test('撤销 rule_add：只删当次新增的规则', () => {
  const { userId, workId } = seed();
  const keep = db.prepare(`INSERT INTO world_rules (work_id, category, content) VALUES (?, '设定', '保留的规则') RETURNING id`).get(workId) as { id: number };
  const added = db.prepare(`INSERT INTO world_rules (work_id, category, content) VALUES (?, '设定', 'AI 加的规则') RETURNING id`).get(workId) as { id: number };

  const intentId = recordWriteIntent({
    workId,
    userId,
    kind: 'rule_add',
    targetType: 'rule',
    targetId: added.id,
    before: '{}',
    after: JSON.stringify({ content: 'AI 加的规则' }),
  });

  assert.equal(rollbackWriteIntent(workId, intentId, userId).ok, true);
  const rules = db.prepare(`SELECT id FROM world_rules WHERE work_id = ?`).all(workId) as { id: number }[];
  assert.equal(rules.length, 1);
  assert.equal(rules[0].id, keep.id, '未涉及的规则要保留');
  assert.equal(listWriteIntents(workId)[0].status, 'rolled_back');
});

test('撤销 character_update：恢复档案与当前状态', () => {
  const { userId, workId, characterId } = seed();
  const before = JSON.stringify({ profile: { age: 18 }, current_state: '完好' });
  db.prepare(`UPDATE characters SET profile = ?, current_state = '重伤' WHERE id = ?`).run(JSON.stringify({ age: 20 }), characterId);

  const intentId = recordWriteIntent({
    workId,
    userId,
    kind: 'character_update',
    targetType: 'character',
    targetId: characterId,
    before,
    after: JSON.stringify({ profile: { age: 20 } }),
  });

  assert.equal(rollbackWriteIntent(workId, intentId, userId).ok, true);
  const ch = db.prepare(`SELECT profile, current_state FROM characters WHERE id = ?`).get(characterId) as {
    profile: string;
    current_state: string;
  };
  assert.equal(ch.current_state, '完好');
  assert.deepEqual(JSON.parse(ch.profile), { age: 18 });
});

test('撤销 chapter_body：先存版本再恢复草稿；重复撤销被拒', () => {
  const { userId, workId, chapterId } = seed();
  db.prepare(`UPDATE chapters SET draft = 'AI 写的新正文' WHERE id = ?`).run(chapterId);

  const intentId = recordWriteIntent({
    workId,
    userId,
    kind: 'chapter_body',
    targetType: 'chapter',
    targetId: chapterId,
    before: JSON.stringify({ draft: '原始正文' }),
    after: JSON.stringify({ draft: 'AI 写的新正文' }),
  });

  assert.equal(rollbackWriteIntent(workId, intentId, userId).ok, true);
  const ch = db.prepare(`SELECT draft FROM chapters WHERE id = ?`).get(chapterId) as { draft: string };
  assert.equal(ch.draft, '原始正文');

  const versions = db.prepare(`SELECT content FROM chapter_versions WHERE chapter_id = ?`).all(chapterId) as { content: string }[];
  assert.equal(versions.length, 1, '撤销前要留一份版本');
  assert.equal(versions[0].content, 'AI 写的新正文');

  const again = rollbackWriteIntent(workId, intentId, userId);
  assert.equal(again.ok, false);
  assert.match(again.error!, /已经撤销/);
});

test('撤销 chapter_body：定稿章拒绝，提示走版本历史', () => {
  const { userId, workId, chapterId } = seed();
  db.prepare(`UPDATE chapters SET status = 'final', final = '定稿正文' WHERE id = ?`).run(chapterId);
  const intentId = recordWriteIntent({
    workId,
    userId,
    kind: 'chapter_body',
    targetType: 'chapter',
    targetId: chapterId,
    before: JSON.stringify({ draft: '' }),
    after: JSON.stringify({ draft: '定稿正文' }),
  });
  const r = rollbackWriteIntent(workId, intentId, userId);
  assert.equal(r.ok, false);
  assert.match(r.error!, /已定稿/);
  assert.equal(listWriteIntents(workId)[0].status, 'applied', '被拒时状态不能变');
});

test('撤销：跨作品访问被拒', () => {
  const a = seed();
  const b = seed();
  const intentId = recordWriteIntent({
    workId: a.workId,
    userId: a.userId,
    kind: 'chapter_task',
    targetType: 'chapter',
    targetId: a.chapterId,
    before: JSON.stringify({ task_card: '原始任务卡' }),
    after: JSON.stringify({ task_card: '新任务卡' }),
  });
  const r = rollbackWriteIntent(b.workId, intentId, b.userId);
  assert.equal(r.ok, false);
  assert.match(r.error!, /不存在/);
});
