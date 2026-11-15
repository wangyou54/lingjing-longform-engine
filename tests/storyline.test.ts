import test from 'node:test';
import assert from 'node:assert/strict';
import { getDb } from '../lib/db';
import {
  advanceStorylineNodes,
  buildStorylineSkeleton,
  createNode,
  createStoryline,
  deleteStoryline,
  listStorylines,
  moveNode,
  storylineContextForChapter,
  storylineDiagnostics,
  storylineStats,
  updateNode,
} from '../lib/storyline';

const db = getDb();
const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

/**
 * 造一部最小作品：volumes 卷 × chaptersPerVolume 章。
 * finalVolumes 之前的卷整卷定稿，writtenVolumes 之前的卷有正文但未定稿。
 */
function seed(opts: { volumes: number; chaptersPerVolume: number; finalVolumes?: number; writtenVolumes?: number }) {
  const userId = (
    db
      .prepare(
        `INSERT INTO users (email, password_hash, name, role, plan, points)
         VALUES (?, 'x', ?, 'user', 'free', 0) RETURNING id`
      )
      .get(`story-${uniq()}@test.local`, 'story') as { id: number }
  ).id;

  const workId = (
    db
      .prepare(`INSERT INTO works (user_id, title, chapter_words, total_words) VALUES (?, ?, ?, ?) RETURNING id`)
      .get(userId, `故事线测试-${uniq()}`, 3000, 300000) as { id: number }
  ).id;

  let idx = 1;
  for (let v = 1; v <= opts.volumes; v++) {
    const volumeId = (
      db
        .prepare(`INSERT INTO volumes (work_id, idx, title, core_conflict) VALUES (?, ?, ?, ?) RETURNING id`)
        .get(workId, v, `第 ${v} 卷`, `第 ${v} 卷冲突`) as { id: number }
    ).id;
    for (let c = 0; c < opts.chaptersPerVolume; c++, idx++) {
      const final = v <= (opts.finalVolumes ?? 0);
      const written = final || v <= (opts.writtenVolumes ?? 0);
      db.prepare(
        `INSERT INTO chapters (work_id, volume_id, idx, title, draft, final, status)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(
        workId,
        volumeId,
        idx,
        `第 ${idx} 章`,
        written ? '正文内容' : '',
        final ? '定稿内容' : '',
        final ? 'final' : written ? 'generated' : 'empty'
      );
    }
  }

  return { userId, workId };
}

test('分卷作品：骨架按卷生成开端/回收，重复执行幂等', () => {
  const { workId } = seed({ volumes: 2, chaptersPerVolume: 5, finalVolumes: 1 });

  const first = buildStorylineSkeleton(workId);
  assert.equal(first.ok, true);
  assert.equal(first.created, 2);

  const rows = listStorylines(workId);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].type, 'main');
  assert.equal(rows[0].nodes.length, 2);
  assert.deepEqual(
    rows[0].nodes.map((n) => [n.start_chapter, n.end_chapter, n.kind]),
    [
      [1, 5, 'setup'],
      [6, 10, 'payoff'],
    ]
  );
  assert.equal(rows[0].nodes[0].status, 'done', '整卷定稿应标为已完成');

  const second = buildStorylineSkeleton(workId);
  assert.equal(second.created, 0);
  assert.equal(second.updated, 2);
  assert.equal(listStorylines(workId)[0].nodes.length, 2, '重复生成不得灌重复节点');
});

test('单卷作品：按章节均分三段，缺少卷时不报错', () => {
  const { workId } = seed({ volumes: 1, chaptersPerVolume: 6 });
  const res = buildStorylineSkeleton(workId);
  assert.equal(res.ok, true);
  assert.equal(res.created, 3);

  const nodes = listStorylines(workId)[0].nodes;
  assert.deepEqual(
    nodes.map((n) => [n.start_chapter, n.end_chapter, n.kind]),
    [
      [1, 2, 'setup'],
      [3, 4, 'progress'],
      [5, 6, 'payoff'],
    ]
  );
});

test('没有章节时不生成骨架，返回可读原因', () => {
  const { workId } = seed({ volumes: 0, chaptersPerVolume: 0 });
  const res = buildStorylineSkeleton(workId);
  assert.equal(res.ok, false);
  assert.match(res.error || '', /还没有章节/);
  assert.equal(listStorylines(workId).length, 0);
});

test('诊断：支线未回收、节点越界、区间倒置都能报出来', () => {
  const { workId } = seed({ volumes: 1, chaptersPerVolume: 4, writtenVolumes: 1 });
  buildStorylineSkeleton(workId);
  const main = listStorylines(workId)[0];

  const overrun = createNode(workId, main.id, {
    title: '写到很远',
    kind: 'progress',
    start_chapter: 8,
    end_chapter: 12,
    status: 'planned',
  });

  const sub = createStoryline(workId, { type: 'sub', title: '尚未回收的支线' });
  createNode(workId, sub.id, { title: '埋线', kind: 'setup', start_chapter: 1, end_chapter: 2, status: 'done' });

  const inverted = createNode(workId, sub.id, { title: '倒置区间', start_chapter: 3, end_chapter: 3 });
  db.prepare(`UPDATE storyline_nodes SET end_chapter = 1 WHERE id = ?`).run(inverted.id);

  const diag = storylineDiagnostics(workId);
  const ids = diag.issues.map((i) => i.id);
  assert.ok(ids.includes(`node-overrun-${overrun.id}`), '越界节点应报 warn');
  assert.ok(ids.includes(`sub-unreturned-${sub.id}`), '没有回收节点的支线应报 warn');
  assert.ok(ids.includes(`node-range-${inverted.id}`), '结束章小于起始章应报 error');
  assert.ok(diag.score < 100);
});

test('诊断：主线空档与支线停滞按已写章节计算', () => {
  const { workId } = seed({ volumes: 2, chaptersPerVolume: 10, writtenVolumes: 2 });
  const main = createStoryline(workId, { type: 'main', title: '主线' });
  createNode(workId, main.id, { title: '开篇', kind: 'setup', start_chapter: 1, end_chapter: 2, status: 'done' });
  createNode(workId, main.id, { title: '后段', kind: 'progress', start_chapter: 10, end_chapter: 12, status: 'progress' });

  const sub = createStoryline(workId, { type: 'sub', title: '停滞支线' });
  createNode(workId, sub.id, { title: '起点', kind: 'setup', start_chapter: 1, end_chapter: 2, status: 'done' });

  const diag = storylineDiagnostics(workId);
  const ids = diag.issues.map((i) => i.id);
  assert.ok(ids.some((id) => id.startsWith('main-gap-')), '主线 3—9 章空档应报出来');
  assert.ok(ids.includes(`sub-stall-${sub.id}`), '支线停在 2 章、正文写到 20 章，应报停滞');
});

test('节点 CRUD：区间自动纠正、平移不越过第 1 章、删除故事线级联删节点', () => {
  const { workId } = seed({ volumes: 1, chaptersPerVolume: 3 });
  const story = createStoryline(workId, { type: 'sub', title: '可编辑支线' });
  const node = createNode(workId, story.id, { title: '节点', start_chapter: 2, end_chapter: 1 });

  let rows = listStorylines(workId);
  let saved = rows.find((s) => s.id === story.id)!.nodes[0];
  assert.equal(saved.start_chapter, 2);
  assert.equal(saved.end_chapter, 2, '结束章小于起始章时自动抬到同章');

  updateNode(workId, node.id, { end_chapter: 0 });
  saved = listStorylines(workId).find((s) => s.id === story.id)!.nodes[0];
  assert.equal(saved.end_chapter, 2, '非法结束章不得产生倒置区间');

  moveNode(workId, node.id, -1);
  saved = listStorylines(workId).find((s) => s.id === story.id)!.nodes[0];
  assert.deepEqual([saved.start_chapter, saved.end_chapter], [1, 1]);

  moveNode(workId, node.id, -1);
  saved = listStorylines(workId).find((s) => s.id === story.id)!.nodes[0];
  assert.deepEqual([saved.start_chapter, saved.end_chapter], [1, 1], '不得越过第 1 章');

  deleteStoryline(workId, story.id);
  assert.equal(listStorylines(workId).some((s) => s.id === story.id), false);
  const left = db.prepare(`SELECT COUNT(*) AS n FROM storyline_nodes WHERE storyline_id = ?`).get(story.id) as { n: number };
  assert.equal(left.n, 0, '删除故事线应同时清掉节点');
});

test('生成上下文：只注入当前章命中的节点，范围外不注入', () => {
  const { workId } = seed({ volumes: 1, chaptersPerVolume: 4 });
  buildStorylineSkeleton(workId);

  const inside = storylineContextForChapter(workId, 1);
  assert.match(inside, /当前故事线节点/);
  assert.match(inside, /主线/);
  assert.match(inside, /开篇立局/);

  const outside = storylineContextForChapter(workId, 9);
  assert.equal(outside, '', '第 9 章不在任何节点区间时不应注入');
});

test('确认摘要后推进节点：planned → progress，已完成节点不被回退', () => {
  const { workId } = seed({ volumes: 1, chaptersPerVolume: 4 });
  buildStorylineSkeleton(workId);
  const before = listStorylines(workId)[0].nodes;
  assert.equal(before.every((n) => n.status === 'planned'), true);

  const changed = advanceStorylineNodes(workId, 1);
  assert.equal(changed, 1);

  const after = listStorylines(workId)[0].nodes;
  assert.equal(after.find((n) => n.start_chapter === 1)?.status, 'progress');
  assert.equal(after.find((n) => n.start_chapter === 3)?.status, 'planned');

  const main = listStorylines(workId)[0];
  const doneNode = main.nodes[0];
  db.prepare(`UPDATE storyline_nodes SET status = 'done' WHERE id = ?`).run(doneNode.id);
  advanceStorylineNodes(workId, 1);
  const kept = listStorylines(workId)[0].nodes.find((n) => n.id === doneNode.id);
  assert.equal(kept?.status, 'done');
});

test('统计：主线/支线、完成率与未回收支线', () => {
  const { workId } = seed({ volumes: 1, chaptersPerVolume: 3, finalVolumes: 1 });
  buildStorylineSkeleton(workId);
  const main = listStorylines(workId)[0];
  assert.equal(main.nodes.every((n) => n.status === 'done'), true);

  const sub = createStoryline(workId, { type: 'sub', title: '支线' });
  createNode(workId, sub.id, { title: '埋线', kind: 'setup', start_chapter: 1, end_chapter: 1, status: 'done' });

  const stats = storylineStats(listStorylines(workId));
  assert.equal(stats.main, 1);
  assert.equal(stats.sub, 1);
  assert.equal(stats.unreturned, 1);
  assert.equal(stats.nodes, main.nodes.length + 1);
  assert.equal(stats.progress, Math.round((stats.done / stats.nodes) * 100));
});
