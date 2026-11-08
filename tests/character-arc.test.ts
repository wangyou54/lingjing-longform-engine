import test from 'node:test';
import assert from 'node:assert/strict';
import { getDb } from '../lib/db';
import { loadWorkspace } from '../lib/workspace';

const db = getDb();
const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2)}`;

test('人物弧线数据：character_states 关联章节号与标题，未关联章节的保留为 null', () => {
  const user = db
    .prepare(`INSERT INTO users (email, password_hash, name, role, plan, points) VALUES (?, 'x', 'arc', 'user', 'free', 0) RETURNING id`)
    .get(`arc-${uniq()}@test.local`) as { id: number };
  const work = db
    .prepare(`INSERT INTO works (user_id, title) VALUES (?, ?) RETURNING id`)
    .get(user.id, `弧线测试-${uniq()}`) as { id: number };
  const volume = db
    .prepare(`INSERT INTO volumes (work_id, idx, title) VALUES (?, 1, '第一卷') RETURNING id`)
    .get(work.id) as { id: number };
  const insertChapter = db.prepare(`INSERT INTO chapters (work_id, volume_id, idx, title, status) VALUES (?, ?, ?, ?, 'draft')`);
  const c1 = Number(insertChapter.run(work.id, volume.id, 1, '雪夜').lastInsertRowid);
  insertChapter.run(work.id, volume.id, 2, '旧信');
  const c3 = Number(insertChapter.run(work.id, volume.id, 3, '断桥').lastInsertRowid);
  insertChapter.run(work.id, volume.id, 4, '归途');

  const character = db
    .prepare(`INSERT INTO characters (work_id, name, tier, current_state) VALUES (?, '沈砚', 'lead', '左臂受伤') RETURNING id`)
    .get(work.id) as { id: number };
  db.prepare(`INSERT INTO character_states (work_id, character_id, chapter_id, state) VALUES (?, ?, ?, ?)`).run(
    work.id,
    character.id,
    c1,
    '初次登场，还是少年'
  );
  db.prepare(`INSERT INTO character_states (work_id, character_id, chapter_id, state) VALUES (?, ?, ?, ?)`).run(
    work.id,
    character.id,
    c3,
    '断桥之后性情转冷'
  );
  db.prepare(`INSERT INTO character_states (work_id, character_id, chapter_id, state) VALUES (?, ?, NULL, ?)`).run(
    work.id,
    character.id,
    '手动补充的状态'
  );
  db.prepare(`INSERT INTO timeline (work_id, chapter_idx, event) VALUES (?, 2, '收到旧信')`).run(work.id);

  const data = loadWorkspace(work.id, 'memory');
  const states = data.characterStates.filter((s) => s.character_id === character.id);
  assert.equal(states.length, 3);

  const byChapter = new Map(states.filter((s) => s.chapter_idx != null).map((s) => [s.chapter_idx, s]));
  assert.equal(byChapter.get(1)?.chapter_title, '雪夜');
  assert.equal(byChapter.get(3)?.chapter_title, '断桥');
  assert.equal(byChapter.get(3)?.state, '断桥之后性情转冷');
  // chapter_id 为 NULL 的记录不应被 join 成第 1 章
  const unlinked = states.find((s) => s.chapter_id == null);
  assert.equal(unlinked?.chapter_idx, null);

  // 弧线所需的章节轴完整存在，第 2、4 章没有状态记录（界面据此标注「未记录」）
  assert.deepEqual([...data.chapters].map((c) => c.idx).sort((a, b) => a - b), [1, 2, 3, 4]);
  assert.equal(data.timeline.find((t) => t.chapter_idx === 2)?.event, '收到旧信');
});
