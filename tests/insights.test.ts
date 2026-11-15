import test from 'node:test';
import assert from 'node:assert/strict';
import { getDb } from '../lib/db';
import {
  clearMarketList,
  computeMarketStats,
  createReport,
  ensureInsightsSchema,
  getReport,
  importMarketBooks,
  listMarketBooks,
  parseMarketText,
  saveReportPayload,
} from '../lib/insights';

const db = getDb();
const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

ensureInsightsSchema();

function makeUser() {
  return (
    db
      .prepare(
        `INSERT INTO users (email, password_hash, name, role, plan, points) VALUES (?, 'x', ?, 'user', 'free', 0) RETURNING id`
      )
      .get(`insight-${uniq()}@test.local`, 'insight') as { id: number }
  ).id;
}

const SAMPLE = `排名 | 书名 | 作者 | 分类 | 字数 | 票数 | 标签 | 简介
1 | 神宠供应商 | 轻泉流响 | 都市 | 174.9万 | 4.69万 | 御兽、日常 | 海洋纪元，人类与灵兽共存
2 | 玄鉴仙族 | 季越人 | 仙侠 | 461.7万 | 4.53万 | 群像、家族 | 一面青色铜镜见证家族修仙
3. 夜无疆 - 辰东`;

test('榜单解析：竖线、排名列、简化行与单位换算', () => {
  const books = parseMarketText(SAMPLE);
  assert.equal(books.length, 3);
  assert.equal(books[0].title, '神宠供应商');
  assert.equal(books[0].rank, 1);
  assert.equal(books[0].words, 1749000);
  assert.equal(books[0].votes, 46900);
  assert.equal(books[1].category, '仙侠');
  assert.equal(books[2].title, '夜无疆');
  assert.equal(books[2].author, '辰东');
});

test('本地统计：字数中位、分类、标签与前五占比', () => {
  const user = makeUser();
  importMarketBooks(user, '测试榜', SAMPLE);
  const books = listMarketBooks(user, '测试榜');
  const stats = computeMarketStats(books);

  assert.equal(stats.total, 3);
  assert.equal(stats.medianWords, 4617000);
  assert.equal(stats.categories[0].count, 1);
  assert.ok(stats.tags.some((t) => t.name === '御兽'));
  // 三本样本的排名都在前五，占比 100%
  assert.equal(Math.round(stats.newRatio * 100), 100);
});

test('导入与清空：同一榜单可重复导入，清空只影响该榜单', () => {
  const user = makeUser();
  importMarketBooks(user, '榜A', SAMPLE);
  importMarketBooks(user, '榜B', SAMPLE);
  assert.equal(listMarketBooks(user).length, 6);

  clearMarketList(user, '榜A');
  assert.equal(listMarketBooks(user, '榜A').length, 0);
  assert.equal(listMarketBooks(user, '榜B').length, 3);
});

test('解读记录：创建时落统计，生成后回填 payload', () => {
  const user = makeUser();
  importMarketBooks(user, '解读榜', SAMPLE);
  const books = listMarketBooks(user, '解读榜');

  const created = createReport(user, '解读榜 · 3 本', books);
  assert.ok(created.id);
  assert.equal(created.stats.total, 3);

  const before = getReport(user, created.id)!;
  assert.equal(before.status, 'draft');

  saveReportPayload(
    user,
    created.id,
    {
      core_conclusion: ['三本里有 2 本采用家族/群像结构'],
      trend: '读者仍偏好稳定升级与家族经营。',
      settings: ['用一件旧物作为家族记忆的锚点'],
      booklist: '一本都市御兽、一本仙侠家族、一本玄幻升级。',
      topics: [
        {
          title: '铜镜里的百年',
          genre: '仙侠',
          hook: '一面铜镜记得家族每一代人的死法。',
          summary: '主角在镜中看到自己的结局，决定改写它。',
          reader: '喜欢家族群像与慢热权谋的读者',
          risk: '与参考书结构接近，需要换掉核心金手指。',
        },
      ],
    },
    { model: '测试模型', cost: 12, status: 'ready' }
  );

  const after = getReport(user, created.id)!;
  assert.equal(after.status, 'ready');
  const payload = JSON.parse(after.payload);
  assert.equal(payload.topics.length, 1);
  assert.match(payload.topics[0].title, /铜镜/);
});
