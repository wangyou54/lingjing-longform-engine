import test from 'node:test';
import assert from 'node:assert/strict';
import { getDb } from '../lib/db';
import { STALL_LEVEL_LABEL, microTasks, rescueDonts, rescuePlans, stallState } from '../lib/rescue';
import { simulateChapter, simulateText } from '../lib/reader-sim';
import {
  buildManifest,
  buildPublishPack,
  deletePack,
  listPacks,
  packChecks,
  packDiff,
  restorePack,
} from '../lib/publish-pack';

const db = getDb();
const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

function daysAgo(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return d.toLocaleString('sv-SE').replace('T', ' ').slice(0, 19);
}

function seed(opts: { chapters?: number; synopsis?: string } = {}) {
  const userId = (
    db
      .prepare(`INSERT INTO users (email, password_hash, name, role, plan, points) VALUES (?, 'x', '交付', 'user', 'free', 0) RETURNING id`)
      .get(`deliv-${uniq()}@test.local`) as { id: number }
  ).id;
  const workId = (
    db
      .prepare(`INSERT INTO works (user_id, title, genre, synopsis, chapter_words) VALUES (?, ?, '玄幻', ?, 3000) RETURNING id`)
      .get(userId, `交付测试-${uniq()}`, opts.synopsis ?? '') as { id: number }
  ).id;
  const volumeId = (
    db.prepare(`INSERT INTO volumes (work_id, idx, title) VALUES (?, 1, '第一卷') RETURNING id`).get(workId) as { id: number }
  ).id;
  const ids: number[] = [];
  for (let i = 1; i <= (opts.chapters ?? 5); i++) {
    ids.push(
      (
        db
          .prepare(`INSERT INTO chapters (work_id, volume_id, idx, title) VALUES (?, ?, ?, ?) RETURNING id`)
          .get(workId, volumeId, i, `第 ${i} 章`) as { id: number }
      ).id
    );
  }
  return { userId, workId, volumeId, ids };
}

function fill(chapterId: number, body: string, status = 'final', days = 0) {
  db.prepare(
    `UPDATE chapters SET final = ?, draft = ?, status = ?, word_count = ?, updated_at = ? WHERE id = ?`
  ).run(status === 'final' ? body : '', status === 'final' ? '' : body, status, body.length, daysAgo(days), chapterId);
}

// ── 断更急救 ────────────────────────────────────────────────────────────

test('断更急救：按最后更新时间判定等级，并指出断点在哪', () => {
  const { workId, ids } = seed({ chapters: 5 });
  fill(ids[0], '第一章正文。'.repeat(60), 'final', 12);
  fill(ids[1], '第二章正文。'.repeat(60), 'final', 10);

  const s = stallState(workId);
  assert.equal(s.daysSince, 10);
  assert.equal(s.level, 2, '10 天未更新属于警告档');
  assert.equal(s.lastFinalIdx, 2);
  assert.equal(s.finalCount, 2);
  assert.equal(s.nextTarget?.idx, 3);
  assert.match(s.stallPoint, /第 3 章/);

  // 有半截草稿时，断点应指向那章
  fill(ids[2], '第三章写到一半。'.repeat(10), 'draft', 2);
  const s2 = stallState(workId);
  assert.equal(s2.openDrafts.length, 1);
  assert.equal(s2.openDrafts[0].idx, 3);
  assert.match(s2.stallPoint, /有 .* 字草稿但没定稿/);
});

test('断更急救：三档方案都不批量生成，只有重规划会改动后续章纲', () => {
  const { workId, ids } = seed({ chapters: 4 });
  fill(ids[0], '正文。'.repeat(100), 'final', 20);

  const plans = rescuePlans(workId);
  assert.equal(plans.length, 3);
  assert.deepEqual(plans.map((p) => p.key), ['minimal', 'outline_lite', 'replan']);
  assert.equal(plans[0].expandsScope, false);
  assert.equal(plans[1].expandsScope, false);
  assert.equal(plans[2].expandsScope, true);
  // 断更 20 天时应推荐最小续写
  assert.equal(plans.find((p) => p.recommended)?.key, 'minimal');
});

test('断更急救：小步任务是 300/800/1500 三档，且都指向当前章', () => {
  const { workId, ids } = seed({ chapters: 3 });
  fill(ids[0], '正文。'.repeat(100), 'final', 5);
  const micro = microTasks(workId);
  assert.deepEqual(micro.map((m) => m.words), [300, 800, 1500]);
  assert.ok(micro.every((m) => /第 2 章/.test(m.prompt)), '小步任务要指明写在哪一章');
});

test('断更急救：明确列出不该做的事', () => {
  const { workId, ids } = seed({ chapters: 5 });
  fill(ids[0], '正文。'.repeat(100), 'final', 8);
  fill(ids[1], '草稿一。'.repeat(20), 'draft', 3);
  fill(ids[2], '草稿二。'.repeat(20), 'draft', 2);
  const s = stallState(workId);
  const donts = rescueDonts(s);
  assert.ok(donts.some((d) => /批量生成/.test(d)));
  assert.ok(donts.some((d) => /半截草稿/.test(d)), '多份草稿要提醒先定稿一章');
  assert.equal(STALL_LEVEL_LABEL[3], '两周未更新');
});

// ── 读者模拟器 ──────────────────────────────────────────────────────────

test('读者模拟器：没正文时明确报错，不伪造评分', () => {
  const { workId, ids } = seed();
  const r = simulateChapter(workId, ids[0]);
  assert.ok('error' in r);
  assert.match((r as { error: string }).error, /还没有正文/);

  const empty = simulateText('');
  assert.equal(empty.words, 0);
  assert.ok(empty.feedback.every((f) => f.score === 0));
});

test('读者模拟器：开篇无动作无对白 + 无钩子会被多个视角同时点出', () => {
  const slow = '他坐了很久。'.repeat(30) + '\n' + '窗外的雨一直下。'.repeat(30) + '\n' + '天渐渐暗了下来。'.repeat(20);
  const r = simulateText(slow, { hookType: '', chapterWords: 3000 });
  const fast = r.feedback.find((f) => f.persona === 'fast')!;
  assert.ok(fast.points.some((p) => p.kind === 'risk' && /开篇/.test(p.text)));
  assert.ok(r.consensus.includes('缺章末钩子'), '快速阅读型与连载读者都应提到缺钩子');
});

test('读者模拟器：动作/对白开篇 + 有钩子时快速阅读型得分更高', () => {
  const fastText = '「走！」他一脚踹开门，拔刀冲了出去。'.repeat(20) + '\n' + '刀锋擦过门框，火星四溅。'.repeat(15);
  const slowText = '他坐着。'.repeat(80);
  const a = simulateText(fastText, { hookType: '悬念', chapterWords: 1200 });
  const b = simulateText(slowText, { hookType: '', chapterWords: 1200 });
  const fa = a.feedback.find((f) => f.persona === 'fast')!.score;
  const fb = b.feedback.find((f) => f.persona === 'fast')!.score;
  assert.ok(fa > fb, '有动作有钩子的开篇应得分更高');
});

test('读者模拟器：连续多段没有情绪词会被判为情绪断点', () => {
  const dry =
    '他走进屋子。\n他看了看桌子。\n他把书放在桌上。\n他坐了下来。\n他翻开第一页。\n' + '「嗯。」他说。';
  const r = simulateText(dry, { hookType: '悬念' });
  const emo = r.feedback.find((f) => f.persona === 'emotion')!;
  assert.ok(emo.points.some((p) => /情绪断点|连续 3 段/.test(p.text)));
});

test('读者模拟器：设定解释过量会被设定党指出，并带原文证据', () => {
  const lore =
    '原来这座城在三百年前就被封了。因为当时的宗主定下规矩，由于封印需要灵力维持，所以每代弟子都要献祭。\n' +
    '他拔出刀。\n';
  const r = simulateText(lore, { hookType: '悬念' });
  const l = r.feedback.find((f) => f.persona === 'lore')!;
  const risk = l.points.find((p) => p.kind === 'risk');
  assert.ok(risk);
  assert.ok(risk!.evidence.length > 0, '要给出原文证据，而不是只给结论');
});

// ── 出版包 ──────────────────────────────────────────────────────────────

test('出版包：空章节是阻断项，占位章名与草稿是提醒', () => {
  const { workId, ids } = seed({ chapters: 3 });
  fill(ids[0], '正文。'.repeat(200), 'final');
  // 第 2、3 章留空
  const checks = packChecks(workId);
  assert.ok(checks.some((c) => c.code === 'empty_chapter' && c.level === 'error'));
  assert.ok(checks.some((c) => c.code === 'no_synopsis'));

  fill(ids[1], '正文。'.repeat(200), 'draft');
  const checks2 = packChecks(workId);
  assert.ok(checks2.some((c) => c.code === 'placeholder_title'), '「第 N 章」应被判为占位章名');
  assert.ok(checks2.some((c) => c.code === 'not_final'));
});

test('出版包：有阻断项时拒绝冻结，force 可强推', () => {
  const { workId, userId, ids } = seed({ chapters: 2, synopsis: '简介' });
  fill(ids[0], '正文。'.repeat(300), 'final');
  const blocked = buildPublishPack(workId, userId);
  assert.equal(blocked.ok, false);
  assert.match(blocked.error!, /阻断项/);
  assert.ok(blocked.checks!.some((c) => c.level === 'error'));

  const forced = buildPublishPack(workId, userId, { force: true });
  assert.equal(forced.ok, true);
  assert.equal(forced.version, 1);
});

test('出版包：清单包含卷章结构、字数与宣传素材', () => {
  const { workId, userId, ids } = seed({ chapters: 3, synopsis: '少年入城，卷入一场旧案。' });
  for (const id of ids) fill(id, '他站在城门口，雨落在肩上。风从巷子深处吹来。'.repeat(40), 'final');

  const r = buildPublishPack(workId, userId);
  assert.equal(r.ok, true);
  const m = buildManifest(workId)!;
  assert.equal(m.chapterCount, 3);
  assert.equal(m.volumes.length, 1);
  assert.ok(m.totalWords > 2000);
  assert.ok(m.marketing.titles.length >= 1);
  assert.ok(m.formats.some((f) => f.key === 'epub'));
  assert.ok(Array.isArray(m.marketing.quotes));
});

test('出版包：新版本把旧版本标记为已替换，可回滚，旧版本可删', () => {
  const { workId, userId, ids } = seed({ chapters: 2, synopsis: '简介' });
  for (const id of ids) fill(id, '正文。'.repeat(200), 'final');

  const v1 = buildPublishPack(workId, userId);
  assert.equal(v1.ok, true);
  const v2 = buildPublishPack(workId, userId);
  assert.equal(v2.version, 2);

  let packs = listPacks(workId);
  assert.equal(packs.length, 2);
  assert.equal(packs.find((p) => p.id === v2.id)?.status, 'frozen');
  assert.equal(packs.find((p) => p.id === v1.id)?.status, 'superseded');

  assert.equal(restorePack(workId, v1.id!).ok, true);
  packs = listPacks(workId);
  assert.equal(packs.find((p) => p.id === v1.id)?.status, 'frozen');
  assert.equal(packs.find((p) => p.id === v2.id)?.status, 'superseded');

  assert.equal(deletePack(workId, v1.id!).ok, false, '当前交付版本不能删');
  assert.equal(deletePack(workId, v2.id!).ok, true, '被替换的旧版本可以删');
});

test('出版包：重导差异能指出哪一章变了', () => {
  const { workId, userId, ids } = seed({ chapters: 2, synopsis: '简介' });
  fill(ids[0], '正文。'.repeat(200), 'final');
  fill(ids[1], '正文。'.repeat(200), 'final');
  const v1 = buildPublishPack(workId, userId);
  assert.equal(v1.ok, true);

  fill(ids[0], '改过之后的正文。'.repeat(300), 'final');
  const diff = packDiff(workId, v1.id!);
  assert.ok(!('error' in diff));
  const d = diff as Exclude<typeof diff, { error: string }>;
  assert.ok(d.changed.some((c) => /第 1 章字数/.test(c)), '字数变化要体现在差异里');
});
