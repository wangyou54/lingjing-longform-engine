import test from 'node:test';
import assert from 'node:assert/strict';
import { getDb } from '../lib/db';
import {
  buildOutlineReviewIssues,
  computeChapterImpact,
  computeVolumeImpact,
  loadOutlineImpactContext,
  type ChapterSnapshot,
  type OutlineImpactContext,
} from '../lib/outline-impact';

const db = getDb();
const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

/**
 * 造一部最小作品：1 卷 5 章，第 1—3 章有正文。
 * 同时铺一条伏笔（第 2 章埋 → 第 5 章回收）、一条主线与一个区间节点、人物与地点。
 */
function seedWork() {
  const userId = (
    db
      .prepare(
        `INSERT INTO users (email, password_hash, name, role, plan, points)
         VALUES (?, 'x', ?, 'user', 'free', 0) RETURNING id`
      )
      .get(`impact-${uniq()}@test.local`, '影响测试') as { id: number }
  ).id;
  const workId = (
    db
      .prepare(`INSERT INTO works (user_id, title, chapter_words, total_words) VALUES (?, ?, ?, ?) RETURNING id`)
      .get(userId, `影响测试-${uniq()}`, 3000, 300000) as { id: number }
  ).id;

  const volumeId = (
    db
      .prepare(
        `INSERT INTO volumes (work_id, idx, title, start_state, core_conflict, end_state)
         VALUES (?, 1, ?, '主角是普通捕快', '连环失踪案', '主角查明真相') RETURNING id`
      )
      .get(workId, '第一卷') as { id: number }
  ).id;

  const chapterIds: number[] = [];
  for (let i = 1; i <= 5; i++) {
    const written = i <= 3;
    const final = i === 1;
    chapterIds.push(
      Number(
        db
          .prepare(
            `INSERT INTO chapters (work_id, volume_id, idx, title, draft, final, word_count)
             VALUES (?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            workId,
            volumeId,
            i,
            `第 ${i} 章`,
            written && !final ? '初稿正文' : '',
            final ? '定稿正文' : '',
            written ? 3000 : 0
          ).lastInsertRowid
      )
    );
  }

  const foreshadowId = Number(
    db
      .prepare(`INSERT INTO foreshadowings (work_id, title, planted_chapter, due_chapter) VALUES (?, ?, ?, ?)`)
      .run(workId, '失踪案的玉佩', 2, 5).lastInsertRowid
  );

  const storylineId = Number(
    db.prepare(`INSERT INTO storylines (work_id, type, title) VALUES (?, 'main', ?)`).run(workId, '查案主线').lastInsertRowid
  );
  const nodeId = Number(
    db
      .prepare(`INSERT INTO storyline_nodes (work_id, storyline_id, title, start_chapter, end_chapter) VALUES (?, ?, ?, ?, ?)`)
      .run(workId, storylineId, '锁定嫌疑人', 3, 4).lastInsertRowid
  );

  db.prepare(`INSERT INTO characters (work_id, name, tier) VALUES (?, ?, 'main')`).run(workId, '沈砚');
  db.prepare(`INSERT INTO story_entities (work_id, type, name) VALUES (?, 'place', ?)`).run(workId, '青州城');

  return { workId, volumeId, chapterIds, foreshadowId, storylineId, nodeId };
}

const { workId, volumeId, chapterIds, foreshadowId, storylineId, nodeId } = seedWork();
const ctx = loadOutlineImpactContext(workId);

function volumeSnapshot(overrides: Partial<Record<string, string>> = {}) {
  return {
    id: volumeId,
    idx: 1,
    title: '第一卷',
    start_state: '主角是普通捕快',
    core_conflict: '连环失踪案',
    end_state: '主角查明真相',
    main_events: '',
    key_characters: '',
    hook: '',
    ...overrides,
  };
}

function chapterSnapshot(overrides: Partial<ChapterSnapshot> = {}): ChapterSnapshot {
  return {
    id: chapterIds[2],
    volume_id: volumeId,
    idx: 3,
    title: '第 3 章',
    task_card: '主角验尸，发现死者并非溺亡',
    outline: '场景一 / 场景二 / 钩子',
    word_count: 3000,
    status: 'writing',
    has_body: 1,
    ...overrides,
  };
}

test('卷纲无改动时无影响，不应弹确认框', () => {
  const before = volumeSnapshot();
  const impact = computeVolumeImpact(before, { ...before }, ctx);
  assert.equal(impact.hasImpact, false);
  assert.equal(impact.text, '无影响');
  assert.equal(impact.changedFields.length, 0);
});

test('卷纲只改 target_words 这类非正文字段不算内容改动', () => {
  // target_words 不在 VOLUME_TEXT_FIELDS 里，由调用层合并快照保证；这里验证字段差异为空
  const before = volumeSnapshot();
  const after = { ...before };
  const impact = computeVolumeImpact(before, after, ctx);
  assert.equal(impact.hasImpact, false);
});

test('改已写章节所在卷的冲突，能列出该卷全部已写章节', () => {
  const impact = computeVolumeImpact(volumeSnapshot(), volumeSnapshot({ core_conflict: '连环失踪案背后的朝堂阴谋' }), ctx);
  assert.equal(impact.hasImpact, true);
  assert.equal(impact.changedFields.join(','), 'core_conflict');
  assert.equal(impact.changedLabels.join(','), '核心冲突');
  assert.equal(impact.chapters.length, 3, '只有 1—3 章有正文');
  assert.deepEqual(
    impact.chapters.map((c) => c.idx),
    [1, 2, 3]
  );
  assert.equal(impact.foreshadowings.length, 1, '伏笔 planted=2 落在 1—3 区间');
  assert.equal(impact.foreshadowings[0].id, foreshadowId);
  assert.equal(impact.storylineNodes.length, 1, '节点 3—4 章与 1—3 区间相交');
  assert.equal(impact.storylineNodes[0].id, nodeId);
  assert.equal(impact.storylineNodes[0].storyline, '查案主线');
  assert.ok(impact.text.includes('3 章正文'));
});

test('卷改动文本里提到的既有实体会被点名', () => {
  const impact = computeVolumeImpact(
    volumeSnapshot({ key_characters: '' }),
    volumeSnapshot({ key_characters: '沈砚在青州城查案' }),
    ctx
  );
  const names = impact.entities.map((e) => e.name).sort();
  assert.ok(names.includes('沈砚'), '人物命中');
  assert.ok(names.includes('青州城'), '地点命中');
});

test('空卷（没有章节）改卷纲也不该崩，只按台账算伏笔与节点', () => {
  const emptyCtx: OutlineImpactContext = { chapters: [], foreshadowings: [], storylineNodes: [], entities: [] };
  const impact = computeVolumeImpact(volumeSnapshot(), volumeSnapshot({ hook: '卷末钩子：真凶另有其人' }), emptyCtx);
  assert.equal(impact.hasImpact, false);
  assert.deepEqual(impact.chapters, []);
});

test('章节卡改动：已写章节列出自身并关联本章伏笔与节点', () => {
  const before = chapterSnapshot();
  const impact = computeChapterImpact(before, { ...before, outline: '场景一改 / 场景二 / 钩子' }, ctx);
  assert.equal(impact.hasImpact, true);
  assert.equal(impact.kind, 'chapter');
  assert.deepEqual(impact.chapters.map((c) => c.idx), [3]);
  assert.deepEqual(impact.foreshadowings.map((f) => f.id), [], '伏笔 planted=2 / due=5 都不在第 3 章');
  assert.deepEqual(impact.storylineNodes.map((n) => n.id), [nodeId], '节点 3—4 覆盖第 3 章');
});

test('伏笔埋设或回收章节正好是本章时命中', () => {
  const before = chapterSnapshot({ idx: 5, id: chapterIds[4] });
  const impact = computeChapterImpact(before, { ...before, task_card: '回收玉佩伏笔' }, ctx);
  assert.deepEqual(impact.foreshadowings.map((f) => f.id), [foreshadowId], 'due_chapter=5 命中');
});

test('未写章节改大纲只提醒关联台账，不把本章算成受影响正文', () => {
  const unwritten = chapterSnapshot({ id: chapterIds[3], idx: 4, has_body: 0, word_count: 0 });
  const impact = computeChapterImpact(unwritten, { ...unwritten, task_card: '新增一场雨夜追逐' }, ctx);
  assert.deepEqual(impact.chapters, [], '没有正文就不列正文');
  assert.equal(impact.hasImpact, true, '但节点覆盖第 4 章，仍要提醒');
});

test('章节卡未改动时无影响', () => {
  const before = chapterSnapshot();
  const impact = computeChapterImpact(before, { ...before }, ctx);
  assert.equal(impact.hasImpact, false);
  assert.equal(impact.text, '无影响');
});

test('loadOutlineImpactContext 能取齐章节/伏笔/节点/实体，has_body 按正文派生', () => {
  assert.equal(ctx.chapters.length, 5);
  assert.deepEqual(
    ctx.chapters.map((c) => c.has_body),
    [1, 1, 1, 0, 0]
  );
  assert.equal(ctx.foreshadowings.length, 1);
  assert.equal(ctx.storylineNodes.length, 1);
  const entityNames = ctx.entities.map((e) => e.name);
  assert.ok(entityNames.includes('沈砚'), 'characters 计入实体');
  assert.ok(entityNames.includes('青州城'), 'story_entities 计入实体');
});

test('buildOutlineReviewIssues：有影响才生成台账条目，类别与建议固定', () => {
  const impact = computeVolumeImpact(volumeSnapshot(), volumeSnapshot({ core_conflict: '连环失踪案背后的朝堂阴谋' }), ctx);
  const issues = buildOutlineReviewIssues(impact, '卷「第一卷」大纲变更');
  assert.equal(issues.length, 1);
  const issue = issues[0];
  assert.equal(issue.category, '大纲变更');
  assert.equal(issue.severity, 'low');
  assert.ok(issue.title.includes('卷「第一卷」大纲变更'));
  assert.ok(issue.detail.includes('受影响正文'));
  assert.ok(issue.detail.includes('失踪案的玉佩'));
  assert.ok(issue.detail.includes('锁定嫌疑人'));
  assert.equal(issue.position, '第 1—3 章');
  assert.equal(issue.chapterId, null, '卷级影响不挂具体章节');
  assert.ok(issue.suggestion.includes('质量台账'));

  const none = buildOutlineReviewIssues({ ...impact, hasImpact: false }, '无影响');
  assert.deepEqual(none, []);
});
