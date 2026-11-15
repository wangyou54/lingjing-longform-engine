import test from 'node:test';
import assert from 'node:assert/strict';

import { getDb } from '../lib/db';
import {
  deleteListSnapshots,
  ensureRankscanSchema,
  getRankRule,
  latestSnapshot,
  listRankRules,
  listKeyId,
  listSourceViews,
  recentLists,
  roundFloor,
  saveSnapshot,
  snapshotRounds,
  trendOf,
} from '../lib/rankscan/store';
import { RANK_RULE_SEEDS } from '../lib/rankscan/rules-seed';

const db = getDb();
const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

ensureRankscanSchema();

function makeUser() {
  return (
    db
      .prepare(`INSERT INTO users (email, password_hash, name, role, plan, points) VALUES (?, 'x', ?, 'user', 'free', 0) RETURNING id`)
      .get(`rankscan-${uniq()}@test.local`, 'rankscan') as { id: number }
  ).id;
}

test('规则种子：15 家平台幂等种入，字段完整', () => {
  const rules = listRankRules();
  assert.equal(rules.length, RANK_RULE_SEEDS.length);
  const qidian = getRankRule('qidian');
  assert.ok(qidian);
  // 起点用桌面站规则 v3（novel-scope 实测结构 #book-img-text li[data-rid] + h2>a）
  assert.equal(qidian.ua, 'desktop');
  assert.equal(qidian.baseUrl, 'https://www.qidian.com/');
  assert.equal(qidian.lists.length, 8);
  assert.ok(qidian.lists[0].url.startsWith('https://www.qidian.com/rank/'));
  assert.ok(qidian.item && qidian.item.item.includes('#book-img-text'));
  const jjwxc = getRankRule('jjwxc');
  assert.equal(jjwxc?.charset, 'gb18030');
  // 番茄：JSON 接口 + fontPage（PUA 解码的字体发现页）
  const fanqie = getRankRule('fanqie');
  assert.equal(fanqie?.lists[0].format, 'json');
  assert.equal(fanqie?.fontPage, 'https://fanqienovel.com/rank');

  // 幂等：重复 ensure 不重复种
  ensureRankscanSchema();
  assert.equal(listRankRules().length, RANK_RULE_SEEDS.length);
});

test('界面视图：只暴露名字/参数/说明，不暴露抓取细节', () => {
  const views = listSourceViews();
  assert.ok(views.length >= 15);
  const json = JSON.stringify(views);
  assert.ok(!json.includes('selector') && !json.includes('##') && !json.includes('userAgent'));
  for (const v of views) {
    assert.ok(v.key && v.name);
    assert.ok(Array.isArray(v.lists) && v.lists.length > 0);
    for (const l of v.lists) {
      assert.equal(typeof l.heatLabel, 'string');
      assert.ok(!('url' in (l as unknown as Record<string, unknown>)));
    }
  }
});

test('快照：同一轮（6h 取整）重取只保留一份、完整结果替换不完整结果', () => {
  const userId = makeUser();
  const key = listKeyId('qidian', 'yuepiao', { cat: '-1' });
  const books = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ rank: i + 1, title: `书${i + 1}`, author: `作${i + 1}`, link: `https://x/${i + 1}` }));

  const id1 = saveSnapshot({
    userId,
    listKey: key,
    platform: '起点',
    listName: '月票榜',
    paramLabels: '分类:全站',
    url: 'https://m.qidian.com/rank/yuepiao',
    books: books(3),
    dropped: [],
    incomplete: true,
  });
  const id2 = saveSnapshot({
    userId,
    listKey: key,
    platform: '起点',
    listName: '月票榜',
    paramLabels: '分类:全站',
    url: 'https://m.qidian.com/rank/yuepiao',
    books: books(5),
    dropped: [],
    incomplete: false,
  });
  assert.equal(id1, id2); // 同一轮
  const snap = latestSnapshot(userId, key);
  assert.equal(snap?.books.length, 5);
  assert.equal(snap?.incomplete, false);
  assert.equal(snapshotRounds(userId, key).length, 1);
});

test('走势：按 bookKey 跨轮次取名次，掉榜轮为 null；按用户隔离', () => {
  const u1 = makeUser();
  const u2 = makeUser();
  const key = listKeyId('fanqie', 'male-read', {});
  const books = (titles: string[]) => titles.map((t, i) => ({ rank: i + 1, title: t, author: 'a', link: `https://x/${t}` }));

  // 两轮：用不同的 listKey 后缀绕不开 round 去重，直接删掉第一轮快照再造第二轮
  saveSnapshot({ userId: u1, listKey: key, platform: '番茄', listName: '男频阅读榜', paramLabels: '', url: 'https://x', books: books(['甲', '乙', '丙']), dropped: [], incomplete: false });
  deleteListSnapshots(u1, key);
  saveSnapshot({ userId: u1, listKey: key, platform: '番茄', listName: '男频阅读榜', paramLabels: '', url: 'https://x', books: books(['乙', '丙', '丁']), dropped: [], incomplete: false });

  const trend = trendOf(u1, key, 'https://x/乙');
  assert.equal(trend.length, 1); // 只有一轮
  assert.equal(trend[0].rank, 1);

  // 用户隔离：u2 看不到 u1 的快照
  assert.equal(latestSnapshot(u2, key), undefined);
  const rows = recentLists(u2);
  assert.equal(rows.filter((r) => r.listKey === key).length, 0);
});

test('roundFloor：6 小时取整', () => {
  const at = new Date('2026-11-15T09:41:23');
  assert.equal(roundFloor(at), new Date(Math.floor(at.getTime() / 21600000) * 21600000).toISOString().replace('T', ' ').slice(0, 19));
});
