import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getDb } from '../lib/db';
import { generate } from '../lib/ai/gateway';
import { refundUser } from '../lib/billing';
import { CONTEXT_BUDGET, assembleChapterBlocksDetailed, buildChapterPrompt, buildMemoryBundle } from '../lib/memory';
import {
  assertStyleDistillPriced,
  applyStyleProfileToWork,
  canViewStyleProfile,
  computeStyleStats,
  createStyleProfile,
  emptyProfile,
  getStyleProfileForUser,
  listPublicStyleProfiles,
  parseStyleProfile,
  reviewStyleProfile,
  submitStyleProfileForReview,
  toggleStyleFavorite,
  unpublishStyleProfile,
  updateStyleProfile,
  validateAgainstStats,
} from '../lib/styles';
import type { User } from '../lib/types';

const SAMPLE = `“你来了。”他说。

风停了。天黑了。`;

function makeUser(role = 'user', points = 1000): User {
  const db = getDb();
  const email = `style-${role}-${Math.random().toString(36).slice(2)}@test.local`;
  const res = db
    .prepare(`INSERT INTO users (email, password_hash, name, role, points) VALUES (?, 'x', ?, ?, ?) RETURNING id`)
    .run(email, `${role}-${Math.random().toString(36).slice(2, 7)}`, role, points) as unknown as { lastInsertRowid: number };
  const id = Number(res.lastInsertRowid);
  return db.prepare(`SELECT * FROM users WHERE id = ?`).get(id) as User;
}

function makeWork(user: User, title = '临时文风作品'): { workId: number; chapterId: number } {
  const db = getDb();
  const work = db
    .prepare(`INSERT INTO works (user_id, title) VALUES (?, ?) RETURNING id`)
    .run(user.id, title) as unknown as { lastInsertRowid: number };
  const workId = Number(work.lastInsertRowid);
  const vol = db
    .prepare(`INSERT INTO volumes (work_id, idx, title) VALUES (?, 1, '第一卷') RETURNING id`)
    .run(workId) as unknown as { lastInsertRowid: number };
  const chapter = db
    .prepare(
      `INSERT INTO chapters (work_id, volume_id, idx, title, draft, word_count) VALUES (?, ?, 1, '第一章', ?, ?) RETURNING id`
    )
    .run(workId, Number(vol.lastInsertRowid), SAMPLE, SAMPLE.length) as unknown as { lastInsertRowid: number };
  return { workId, chapterId: Number(chapter.lastInsertRowid) };
}

function makeProfile(owner: User, name = '测试文风', instruction = '用短句推进，第三人称限知，对话简短克制。') {
  const stats = computeStyleStats(SAMPLE);
  const profile = {
    ...emptyProfile(),
    summary: '短句、克制、留白。',
    genres: ['悬疑'],
    tones: ['冷峻'],
    subjects: ['成长'],
    sentence: '以短句为主',
    avgSentenceLen: 99,
    shortLongRatio: '短句 5%',
    rhythm: '短促',
    person: '第一人称',
    dialogueRatio: 0.9,
    rhetoric: ['白描'],
    vocabulary: '口语化',
    punctuation: '多句号',
    tone: '冷峻',
    instruction,
    examples: [{ quote: '“你来了。”', note: '短句开场' }],
    conflicts: [],
    paragraphPattern: '',
  };
  const checked = validateAgainstStats(profile, stats);
  return createStyleProfile(owner.id, {
    name,
    intro: '测试简介',
    sourceType: 'text',
    sourceMeta: {},
    stats,
    profile: checked.profile,
    instruction: checked.profile.instruction,
    examples: checked.profile.examples,
    samples: [{ title: '测试样本', content: SAMPLE }],
  });
}

test('统计指标直接从原文计算，模型冲突时以统计为准', () => {
  const stats = computeStyleStats(SAMPLE);
  assert.equal(stats.paragraphs, 2);
  assert.ok(stats.sentences >= 4);
  assert.ok(stats.dialogueRatio > 0 && stats.dialogueRatio < 1);
  assert.equal(stats.person.dominant, '第三人称');
  assert.equal(stats.avgParagraphLen > 0, true);

  const claimed = {
    ...emptyProfile(),
    summary: '模型描述',
    avgSentenceLen: 99,
    dialogueRatio: 0.95,
    shortLongRatio: '短句 5% / 长句 90%',
    person: '第一人称',
    instruction: '这是一段很短的指令。',
    examples: [{ quote: '“你来了。”', note: '' }],
  };
  const checked = validateAgainstStats(claimed, stats);
  assert.equal(checked.profile.avgSentenceLen, stats.avgSentenceLen);
  assert.equal(checked.profile.dialogueRatio, stats.dialogueRatio);
  assert.match(checked.profile.shortLongRatio, /短句/);
  assert.match(checked.profile.paragraphPattern, /平均每段/);
  assert.match(checked.profile.person, /第三人称/);
  assert.ok(checked.notes.length >= 3);
  assert.ok(checked.profile.conflicts.some((n) => n.includes('统计')));
});

test('画像 JSON 解析：去围栏、缺字段归一化、坏 JSON 报错', () => {
  const instruction = '要'.repeat(350);
  const raw = `\`\`\`json\n${JSON.stringify({
    summary: '冷峻短句',
    genres: ['悬疑'],
    tones: ['压抑'],
    subjects: ['复仇'],
    sentence: '短句为主',
    avg_sentence_len: 12,
    short_long_ratio: '短句 70%',
    rhythm: '急促',
    person: '第三人称',
    dialogue_ratio: 35,
    rhetoric: ['白描', '反复'],
    vocabulary: '克制',
    punctuation: '句号密集',
    tone: '冷峻',
    instruction,
    examples: [{ quote: '他站在门口。', note: '短句' }],
  })}\n\`\`\``;
  const parsed = parseStyleProfile(raw);
  assert.equal(parsed.genres[0], '悬疑');
  assert.equal(parsed.dialogueRatio, 0.35);
  assert.equal(parsed.instruction.length, 350);
  assert.equal(parsed.examples.length, 1);

  assert.throws(() => parseStyleProfile('not a json'), /JSON/);
  assert.throws(
    () => parseStyleProfile(JSON.stringify({ summary: 'x', examples: [{ quote: 'x' }] })),
    /写作指令/
  );
  assert.throws(() => parseStyleProfile(JSON.stringify({ instruction: 'x', examples: [] })), /例证/);
});

test('文风画像使用独立 600 字预算，不挤占 style:900', () => {
  const user = makeUser();
  const { workId, chapterId } = makeWork(user);
  const db = getDb();
  db.prepare(`INSERT INTO style_samples (work_id, title, content) VALUES (?, '样本', ?)`).run(workId, '风'.repeat(1200));
  const instruction = '文'.repeat(580);
  const profile = makeProfile(user, '预算测试', instruction);
  applyStyleProfileToWork(workId, profile.id, user);

  assert.equal((CONTEXT_BUDGET as Record<string, number>).style_profile, 600);
  assert.equal((CONTEXT_BUDGET as Record<string, number>).style, 900);

  const bundle = buildMemoryBundle(workId, chapterId);
  assert.ok(bundle.styleProfile?.instruction);
  const detailed = assembleChapterBlocksDetailed(bundle);
  assert.ok(detailed.blocks.style_profile.length <= 600);
  assert.ok(detailed.blocks.style.length <= 900);
  assert.ok(detailed.blocks.style.length > 600, '风格样本仍使用自己的 900 额度');
  const sec = detailed.budget.sections.find((s) => s.key === 'style_profile');
  assert.equal(sec?.budget, 600);

  const prompt = buildChapterPrompt(bundle).prompt;
  assert.match(prompt, /【文风画像】/);
  assert.ok(prompt.includes(instruction.slice(0, 200)));
});

test('私有画像越权读取、收藏、应用均被拒绝', () => {
  const owner = makeUser();
  const other = makeUser();
  const profile = makeProfile(owner, '私有画像');

  assert.equal(canViewStyleProfile({ owner_id: owner.id, visibility: 'private', status: 'draft' }, other), false);
  assert.throws(() => getStyleProfileForUser(profile.id, other), /无权访问/);
  assert.throws(() => toggleStyleFavorite(profile.id, other), /无权访问/);

  const { workId } = makeWork(other, '别人的作品');
  assert.throws(() => applyStyleProfileToWork(workId, profile.id, other), /无权访问/);

  // 只读成员也不能改文风
  const viewer = makeUser();
  getDb().prepare(`INSERT INTO work_members (work_id, user_id, role) VALUES (?, ?, 'viewer')`).run(workId, viewer.id);
  assert.throws(() => applyStyleProfileToWork(workId, profile.id, viewer), /只读/);
});

test('审核状态流转：pending → published / rejected / hidden，并写审计', () => {
  const owner = makeUser();
  const admin = makeUser('admin');
  const other = makeUser();
  const profile = makeProfile(owner, '待审文风');

  assert.equal(profile.status, 'draft');
  const submitted = submitStyleProfileForReview(profile.id, owner);
  assert.equal(submitted.status, 'pending');
  assert.equal(submitted.visibility, 'public');
  assert.ok(!listPublicStyleProfiles(other.id).some((p) => p.id === profile.id));
  assert.throws(() => getStyleProfileForUser(profile.id, other), /无权访问/);

  const published = reviewStyleProfile(profile.id, admin, 'approve');
  assert.equal(published.status, 'published');
  assert.ok(listPublicStyleProfiles(other.id).some((p) => p.id === profile.id));
  assert.ok(getStyleProfileForUser(profile.id, other));
  assert.ok(
    (getDb().prepare(`SELECT COUNT(*) AS n FROM audits WHERE action = '文风审核通过'`).get() as { n: number }).n >= 1
  );

  // 已上架后修改内容必须重新送审，公开可见性随之失效
  const edited = updateStyleProfile(profile.id, owner, { instruction: '改'.repeat(320) });
  assert.equal(edited.status, 'pending');
  assert.ok(!listPublicStyleProfiles(other.id).some((p) => p.id === profile.id));
  assert.throws(() => getStyleProfileForUser(profile.id, other), /无权访问/);
  reviewStyleProfile(profile.id, admin, 'approve');

  const hidden = reviewStyleProfile(profile.id, admin, 'hide', '版权风险');
  assert.equal(hidden.status, 'hidden');
  assert.ok(!listPublicStyleProfiles(other.id).some((p) => p.id === profile.id));
  assert.throws(() => getStyleProfileForUser(profile.id, other), /无权访问/);

  const rejectedProfile = makeProfile(owner, '驳回文风');
  submitStyleProfileForReview(rejectedProfile.id, owner);
  assert.throws(() => reviewStyleProfile(rejectedProfile.id, admin, 'reject', ''), /原因/);
  const rejected = reviewStyleProfile(rejectedProfile.id, admin, 'reject', '写作指令夹带越权内容');
  assert.equal(rejected.status, 'rejected');
  assert.equal(rejected.reviewNote, '写作指令夹带越权内容');

  // 作者可以撤回自己的公开画像
  const withdrawn = unpublishStyleProfile(rejectedProfile.id, owner);
  assert.equal(withdrawn.status, 'draft');
  assert.equal(withdrawn.visibility, 'private');
});

test('应用画像只保留一条 active，使用人数只加一次', () => {
  const user = makeUser();
  const { workId } = makeWork(user);
  const p1 = makeProfile(user, '甲');
  const p2 = makeProfile(user, '乙');

  applyStyleProfileToWork(workId, p1.id, user);
  const first = getDb()
    .prepare(`SELECT profile_id, active FROM work_style_profiles WHERE work_id = ?`)
    .all(workId) as { profile_id: number; active: number }[];
  assert.equal(first.filter((r) => r.active === 1).length, 1);
  assert.equal(first.find((r) => r.active === 1)?.profile_id, p1.id);

  applyStyleProfileToWork(workId, p1.id, user); // 重复应用不重复计数
  assert.equal(
    (getDb().prepare(`SELECT usage_count FROM style_profiles WHERE id = ?`).get(p1.id) as { usage_count: number }).usage_count,
    1
  );

  applyStyleProfileToWork(workId, p2.id, user);
  assert.equal(
    (getDb()
      .prepare(`SELECT COUNT(*) AS n FROM work_style_profiles WHERE work_id = ? AND active = 1`)
      .get(workId) as { n: number }).n,
    1
  );
  assert.equal(
    (getDb().prepare(`SELECT usage_count FROM style_profiles WHERE id = ?`).get(p2.id) as { usage_count: number }).usage_count,
    1
  );
});

test('下架/驳回后立即停止注入，重新上架不自动恢复；私有画像不受影响', () => {
  const owner = makeUser();
  const admin = makeUser('admin');
  const { workId, chapterId } = makeWork(owner);
  const db = getDb();

  const pub = makeProfile(owner, '公开画像');
  submitStyleProfileForReview(pub.id, owner);
  reviewStyleProfile(pub.id, admin, 'approve');
  applyStyleProfileToWork(workId, pub.id, owner);
  assert.equal(buildMemoryBundle(workId, chapterId).styleProfile?.id, pub.id);

  // 下架：解绑作品上的应用，生成链路立即读不到
  reviewStyleProfile(pub.id, admin, 'hide', '版权风险');
  assert.equal(
    (db.prepare(`SELECT COUNT(*) AS n FROM work_style_profiles WHERE profile_id = ?`).get(pub.id) as { n: number }).n,
    0
  );
  const afterHide = buildMemoryBundle(workId, chapterId);
  assert.equal(afterHide.styleProfile, null);
  assert.ok(!buildChapterPrompt(afterHide).prompt.includes('【文风画像】'));

  // 重新上架不会自动恢复应用，作者需要重新确认
  reviewStyleProfile(pub.id, admin, 'approve');
  assert.equal(buildMemoryBundle(workId, chapterId).styleProfile, null);

  // 读取链路再校验状态：已上架后被编辑进入待审时，即使记录仍 active 也不注入
  applyStyleProfileToWork(workId, pub.id, owner);
  updateStyleProfile(pub.id, owner, { instruction: '改'.repeat(320) });
  assert.equal(buildMemoryBundle(workId, chapterId).styleProfile, null);

  // 作者本人应用的私有画像继续生效
  const priv = makeProfile(owner, '私有画像');
  applyStyleProfileToWork(workId, priv.id, owner);
  assert.equal(buildMemoryBundle(workId, chapterId).styleProfile?.id, priv.id);
});

test('计费项缺失或价格为 0 时明确报错，且任务价不重复插入', () => {
  const db = getDb();
  const row = db.prepare(`SELECT * FROM task_prices WHERE task_key = 'style.distill'`).get() as
    | { task_key: string; points: number; pricing_mode: string; enabled: number }
    | undefined;
  assert.ok(row, 'style.distill 价目应由迁移写入');
  assert.equal(
    (db.prepare(`SELECT COUNT(*) AS n FROM task_prices WHERE task_key = 'style.distill'`).get() as { n: number }).n,
    1
  );
  assert.equal(row!.pricing_mode, 'token');
  assertStyleDistillPriced();

  db.prepare(`DELETE FROM task_prices WHERE task_key = 'style.distill'`).run();
  assert.throws(() => assertStyleDistillPriced(), /未配置/);

  db.prepare(`INSERT INTO task_prices (task_key, name, points, pricing_mode, enabled) VALUES ('style.distill', '文风蒸馏', 0, 'task', 1)`).run();
  assert.throws(() => assertStyleDistillPriced(), /价格未配置/);

  // 还原为迁移默认值，避免影响后续用例
  db.prepare(`DELETE FROM task_prices WHERE task_key = 'style.distill'`).run();
  db.prepare(`INSERT INTO task_prices (task_key, name, points, pricing_mode, enabled) VALUES ('style.distill', '文风蒸馏', 30, 'token', 1)`).run();
});

test('mock 模型：网关计费成功，解析失败可全额退款', async () => {
  const db = getDb();
  db.prepare(`UPDATE models SET is_default = 0 WHERE is_default = 1`).run();
  db.prepare(
    `INSERT INTO models (tier, provider, model_id, label, price_in, price_out, price_unit, kind, status, enabled, is_default)
     VALUES ('unified', 'openai', 'mock-style', 'Mock Style Model', 1.26, 5.04, 'per_1m', 'text', 'active', 1, 1)`
  ).run();
  const user = makeUser('user', 1000);

  const good = JSON.stringify({
    summary: '冷峻短句',
    genres: ['悬疑'],
    tones: ['冷峻'],
    subjects: ['成长'],
    sentence: '短句',
    avg_sentence_len: 8,
    short_long_ratio: '短句 80%',
    rhythm: '急促',
    person: '第三人称',
    dialogue_ratio: 0.3,
    rhetoric: ['白描'],
    vocabulary: '克制',
    punctuation: '句号',
    tone: '冷峻',
    instruction: '保'.repeat(320),
    examples: [{ quote: '“你来了。”', note: '短句开场' }],
  });
  let reply = good;
  const fetchStub = async () =>
    new Response(
      JSON.stringify({
        choices: [{ message: { content: reply } }],
        usage: { prompt_tokens: 100, completion_tokens: 300 },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  const prevFetch = globalThis.fetch;
  const prevKey = process.env.OPENAI_API_KEY;
  globalThis.fetch = fetchStub as unknown as typeof fetch;
  process.env.OPENAI_API_KEY = 'mock-key';

  try {
    const result = await generate({
      taskKey: 'style.distill',
      module: '文风蒸馏测试',
      prompt: '蒸馏这段文本：' + SAMPLE,
      user,
      maxTokens: 500,
      expectedOutputTokens: 300,
      useCache: false,
    });
    assert.ok(result.pointsUsed > 0);
    const stats = computeStyleStats(SAMPLE);
    const profile = parseStyleProfile(result.content);
    const checked = validateAgainstStats(profile, stats);
    assert.ok(checked.notes.length >= 1);
    assert.equal(checked.profile.avgSentenceLen, stats.avgSentenceLen);

    // 模拟「模型已扣费但返回不可解析」：按实际扣费全额退款
    const before = (db.prepare(`SELECT points FROM users WHERE id = ?`).get(user.id) as { points: number }).points;
    reply = 'oops not json';
    const bad = await generate({
      taskKey: 'style.distill',
      module: '文风蒸馏测试',
      prompt: '失败的蒸馏请求',
      user,
      maxTokens: 500,
      expectedOutputTokens: 300,
      useCache: false,
    });
    assert.throws(() => parseStyleProfile(bad.content), /JSON/);
    refundUser(user.id, bad.quotaUsed, bad.pointsUsed, '文风蒸馏结果解析失败 · 全额退还');
    const after = (db.prepare(`SELECT points FROM users WHERE id = ?`).get(user.id) as { points: number }).points;
    assert.ok(Math.abs(after - before) < 0.01, `退款后余额应回到 ${before}，实际 ${after}`);
  } finally {
    globalThis.fetch = prevFetch;
    if (prevKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = prevKey;
    db.prepare(`DELETE FROM models WHERE model_id = 'mock-style'`).run();
  }
});
