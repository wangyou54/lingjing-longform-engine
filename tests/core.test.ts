import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { getDb } from '../lib/db';
import { assertWorkManager, canCommentWork, canEditWork, canFinalizeWork, canReviewWork, workRoleFor } from '../lib/auth';
import { debitUser, refundUser } from '../lib/billing';
import { formatLayeredRecap } from '../lib/longform';
import { detectSetupTarget, setupItemPayload } from '../lib/chat';
import { loginAction } from '../lib/actions/auth';

const db = getDb();

function makeUser(name: string, points = 0, quota = 0) {
  return db
    .prepare(
      `INSERT INTO users (email, password_hash, name, role, plan, points, quota_points)
       VALUES (?, 'x', ?, 'user', 'free', ?, ?) RETURNING id, role, points, quota_points`
    )
    .get(`${name}-${Date.now()}-${Math.random()}@test.local`, name, points, quota) as any;
}

test('鉴权：所有者 / 可编辑协作者 / 审阅成员 / 只读成员 / 无权限', () => {
  const owner = makeUser('owner');
  const editor = makeUser('editor');
  const reviewer = makeUser('reviewer');
  const viewer = makeUser('viewer');
  const outsider = makeUser('outsider');
  const workId = (
    db.prepare(`INSERT INTO works (user_id, title) VALUES (?, '测试作品') RETURNING id`).get(owner.id) as any
  ).id as number;
  db.prepare(`INSERT INTO work_members (work_id, user_id, role) VALUES (?, ?, 'editor')`).run(workId, editor.id);
  db.prepare(`INSERT INTO work_members (work_id, user_id, role) VALUES (?, ?, 'reviewer')`).run(workId, reviewer.id);
  db.prepare(`INSERT INTO work_members (work_id, user_id, role) VALUES (?, ?, 'viewer')`).run(workId, viewer.id);

  assert.equal(workRoleFor(workId, owner), 'owner');
  assert.equal(workRoleFor(workId, editor), 'editor');
  assert.equal(workRoleFor(workId, reviewer), 'reviewer');
  assert.equal(workRoleFor(workId, viewer), 'viewer');
  assert.equal(workRoleFor(workId, outsider), null);

  assert.equal(canEditWork(workId, owner), true);
  assert.equal(canEditWork(workId, editor), true);
  assert.equal(canEditWork(workId, reviewer), false);
  assert.equal(canReviewWork(workId, reviewer), true);
  assert.equal(canReviewWork(workId, editor), false);
  assert.equal(canCommentWork(workId, reviewer), true);
  assert.equal(canCommentWork(workId, viewer), false);
  assert.equal(canFinalizeWork(workId, owner), true);
  assert.equal(canFinalizeWork(workId, editor), false);
  assert.equal(canFinalizeWork(workId, reviewer), false);

  assert.doesNotThrow(() => assertWorkManager(workId, owner));
  assert.throws(() => assertWorkManager(workId, editor), /只有作品所有者/);
});

test('迁移：对话 / 协作新增表与列可用，旧记录字段不丢', () => {
  for (const table of ['chat_summaries', 'ai_drafts', 'work_groups', 'setup_previews']) {
    assert.ok(db.prepare(`SELECT 1 FROM sqlite_master WHERE type='table' AND name=?`).get(table), `${table} 未创建`);
  }
  const chatCols = (db.prepare(`PRAGMA table_info(chat_messages)`).all() as any[]).map((c) => c.name);
  for (const col of ['intent', 'model_id', 'chapter_id', 'proposal', 'proposal_status', 'meta']) {
    assert.ok(chatCols.includes(col), `chat_messages 缺列 ${col}`);
  }
  const memberCols = (db.prepare(`PRAGMA table_info(work_members)`).all() as any[]).map((c) => c.name);
  for (const col of ['scope_volumes', 'scope_chapters', 'group_id', 'style_profile_id']) {
    assert.ok(memberCols.includes(col), `work_members 缺列 ${col}`);
  }
  const commentCols = (db.prepare(`PRAGMA table_info(comments)`).all() as any[]).map((c) => c.name);
  for (const col of ['addressed_at', 'addressed_by', 'addressed_version_id']) {
    assert.ok(commentCols.includes(col), `comments 缺列 ${col}`);
  }
  const price = db.prepare(`SELECT 1 FROM task_prices WHERE task_key = 'chat.summary'`).get();
  assert.ok(price, 'chat.summary 未定价');
});

test('登录入口直接拒绝默认管理员口令 admin1234', async () => {
  const result = await loginAction('admin@lingjing.ai', 'admin1234');
  assert.equal(result?.ok, false);
  assert.match(String(result?.error), /默认管理员口令/);
});

test('计费：扣费、余额不足拦截、退款与流水', () => {
  const user = makeUser('billing', 100, 0);
  const result = debitUser(user as any, 30, '测试扣费');
  assert.equal(result.pointsUsed, 30);
  assert.equal(result.newPoints, 70);
  assert.equal(
    (db.prepare(`SELECT points FROM users WHERE id = ?`).get(user.id) as any).points,
    70
  );
  const tx = db.prepare(`SELECT kind, amount FROM transactions WHERE user_id = ?`).all(user.id) as any[];
  assert.equal(tx.length, 1);
  assert.equal(tx[0].kind, 'consume');
  assert.equal(tx[0].amount, -30);

  const poor = makeUser('poor', 5, 0);
  assert.throws(() => debitUser(poor as any, 10, '余额不足'), /积分不足/);
  assert.equal((db.prepare(`SELECT points FROM users WHERE id = ?`).get(poor.id) as any).points, 5);

  refundUser(user.id, 0, 30, '测试退款');
  assert.equal((db.prepare(`SELECT points FROM users WHERE id = ?`).get(user.id) as any).points, 100);
});

test('长篇记忆：分层前情能同时覆盖段落、已坐实事实与中段章节', () => {
  const user = makeUser('longform');
  const workId = (
    db.prepare(`INSERT INTO works (user_id, title) VALUES (?, '长篇记忆测试') RETURNING id`).get(user.id) as any
  ).id as number;
  const volumeId = (
    db.prepare(`INSERT INTO volumes (work_id, idx, title) VALUES (?, 1, '第一卷') RETURNING id`).get(workId) as any
  ).id as number;
  const chapterIds: number[] = [];
  for (let i = 1; i <= 14; i++) {
    const chapterId = (
      db
        .prepare(`INSERT INTO chapters (work_id, volume_id, idx, title, status) VALUES (?, ?, ?, ?, 'final') RETURNING id`)
        .get(workId, volumeId, i, `第 ${i} 章`) as any
    ).id as number;
    chapterIds.push(chapterId);
    db.prepare(
      `INSERT INTO summaries (work_id, chapter_id, core_event, confirmed) VALUES (?, ?, ?, 1)`
    ).run(workId, chapterId, `事件 ${i}`);
  }
  db.prepare(
    `INSERT INTO arc_summaries (work_id, level, start_idx, end_idx, title, content, confirmed) VALUES (?, 'arc', 1, 10, '开篇段', '主角踏入宗门', 1)`
  ).run(workId);
  db.prepare(`INSERT INTO canon_facts (work_id, kind, fact, source_chapter) VALUES (?, 'reveal', '主角身负龙魂', 3)`).run(
    workId
  );

  const recap = formatLayeredRecap(workId, 15);
  assert.ok(recap.text.includes('主角踏入宗门'));
  assert.ok(recap.text.includes('主角身负龙魂'));
  assert.ok(recap.parts.some((p) => p.key === 'chapter'));
  assert.equal(recap.counts.canon, 1);
  assert.ok(recap.fromIdx > 0);
});

test('对话意图：能识别到四类设定目标，闲聊不误判', () => {
  assert.equal(detectSetupTarget('帮我搭个大纲，先写第一卷'), 'outline');
  assert.equal(detectSetupTarget('补全世界观，把硬规则定死'), 'world');
  assert.equal(detectSetupTarget('生成三张人物卡，主角要狠一点'), 'characters');
  assert.equal(detectSetupTarget('把力量体系和境界补全'), 'power');
  assert.equal(detectSetupTarget('今天先聊聊这一章的节奏'), null);
  assert.equal(detectSetupTarget(''), null);
});

test('对话采纳：四类草案映射成保存动作的正确字段', () => {
  const rule = setupItemPayload('world', {
    name: '禁术',
    category: '力量体系',
    content: '施展禁术必须付出十年寿命',
    strength: 'fixed',
  });
  assert.equal(rule.ok, true);
  if (rule.ok) {
    assert.equal(rule.value.rule_type, 'fixed');
    assert.equal(rule.value.content, '施展禁术必须付出十年寿命');
  }

  const missing = setupItemPayload('world', { name: '', content: '' });
  assert.equal(missing.ok, false, '缺字段必须报错，不能静默写空规则');

  const character = setupItemPayload('characters', {
    name: '沈砚',
    tier: 'lead',
    archetype: '外冷内热',
    profile: { outer: '寡言', inner: '怕失去' },
    first_chapter: 1,
  });
  assert.equal(character.ok, true);
  if (character.ok) {
    assert.equal(character.value.tier, 'lead');
    assert.deepEqual(character.value.profile, { outer: '寡言', inner: '怕失去' });
  }

  const power = setupItemPayload('power', { name: '观火', tiers: [{ name: '第一境' }, { name: '第二境' }] });
  assert.equal(power.ok, true);
  if (power.ok) assert.equal((power.value.tiers as unknown[]).length, 2);

  const volume = setupItemPayload('outline', {
    title: '第一卷 夜不收',
    core_conflict: '主角与旧友决裂',
    target_words: 300000,
  });
  assert.equal(volume.ok, true);
  if (volume.ok) {
    assert.equal(volume.value.title, '第一卷 夜不收');
    assert.equal(volume.value.core_conflict, '主角与旧友决裂');
    assert.equal(volume.value.target_words, 300000);
  }
});

after(() => {
  const dbPath = process.env.LJ_DB_PATH!;
  try {
    db.close();
  } catch {
    /* 已关闭 */
  }
  for (const suffix of ['', '-wal', '-shm']) {
    try {
      fs.rmSync(dbPath + suffix, { force: true });
    } catch {
      /* 忽略清理失败 */
    }
  }
});
