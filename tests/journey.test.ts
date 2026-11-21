import test from 'node:test';
import assert from 'node:assert/strict';
import { getDb } from '../lib/db';
import {
  approveStage,
  assertBatchAllowed,
  confirmGoldenGate,
  goldenGateStatus,
  journeyState,
  redoStage,
  resetGoldenGate,
  skipGoldenGate,
} from '../lib/journey';

const db = getDb();
const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

/** 造一部最小作品：volumes 卷 × chaptersPerVolume 章 */
function seed(opts: { volumes?: number; chapters?: number } = {}) {
  const volumes = opts.volumes ?? 1;
  const chaptersPerVolume = opts.chapters ?? 5;
  const userId = (
    db
      .prepare(`INSERT INTO users (email, password_hash, name, role, plan, points) VALUES (?, 'x', ?, 'user', 'free', 0) RETURNING id`)
      .get(`journey-${uniq()}@test.local`, 'journey') as { id: number }
  ).id;
  const workId = (
    db
      .prepare(`INSERT INTO works (user_id, title, genre, synopsis) VALUES (?, ?, ?, ?) RETURNING id`)
      .get(userId, `旅程测试-${uniq()}`, '玄幻', '一个测试用的故事简介，用来通过 S0。') as { id: number }
  ).id;

  let idx = 1;
  for (let v = 1; v <= volumes; v++) {
    const volumeId = (
      db
        .prepare(`INSERT INTO volumes (work_id, idx, title, core_conflict) VALUES (?, ?, ?, ?) RETURNING id`)
        .get(workId, v, `第 ${v} 卷`, '卷冲突') as { id: number }
    ).id;
    for (let c = 0; c < chaptersPerVolume; c++, idx++) {
      db.prepare(`INSERT INTO chapters (work_id, volume_id, idx, title) VALUES (?, ?, ?, ?)`).run(workId, volumeId, idx, `第 ${idx} 章`);
    }
  }
  return { userId, workId };
}

function fillMainline(workId: number) {
  db.prepare(
    `INSERT INTO mainlines (work_id, motivation, obstacle, goal, act1, act2, act3) VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(workId, '夺回家族传承', '强敌环伺', '成为宗主', '开局落魄', '中期崛起', '终局决战');
}

function fillChapter(workId: number, idx: number, patch: { outline?: string; task_card?: string; draft?: string; final?: string; hook_type?: string }) {
  const body = patch.final ?? patch.draft ?? '';
  const status = patch.final ? 'final' : patch.draft ? 'generated' : null;
  db.prepare(
    `UPDATE chapters SET outline = COALESCE(?, outline), task_card = COALESCE(?, task_card),
            draft = COALESCE(?, draft), final = COALESCE(?, final), hook_type = COALESCE(?, hook_type),
            status = COALESCE(?, status)
     WHERE work_id = ? AND idx = ?`
  ).run(patch.outline ?? null, patch.task_card ?? null, patch.draft ?? null, patch.final ?? null, patch.hook_type ?? null, status, workId, idx);
}

test('旅程：S0 依赖简介，未满足时确认被拒', () => {
  const { workId } = seed();
  db.prepare(`UPDATE works SET synopsis = '' WHERE id = ?`).run(workId);
  const r = approveStage(workId, 'S0', '');
  assert.equal(r.ok, false);
  assert.match(r.error!, /简介为空|还未完成/);
});

test('旅程：逐阶段确认推进，S8 确认后循环回 S5，跳级确认被拒', () => {
  const { workId } = seed({ volumes: 1, chapters: 6 });
  fillMainline(workId);

  assert.equal(approveStage(workId, 'S5', '').ok, false); // 当前在 S0，不能直接确认 S5

  assert.equal(approveStage(workId, 'S0', '意图就绪').ok, true); // → S1
  assert.equal(approveStage(workId, 'S1', '').ok, true); // → S2
  assert.equal(approveStage(workId, 'S2', '').ok, true); // → S3
  assert.equal(approveStage(workId, 'S3', '').ok, true); // → S4

  // S4 需要当前章有章纲
  const s4 = journeyState(workId);
  assert.equal(s4.journey.stage, 'S4');
  const targetIdx = s4.target!.idx;
  assert.equal(approveStage(workId, 'S4', '').ok, false); // 没有章纲
  fillChapter(workId, targetIdx, { outline: '主角进入坊市，遭遇冲突。' });
  assert.equal(approveStage(workId, 'S4', '').ok, true); // → S5

  fillChapter(workId, targetIdx, { task_card: '写清冲突升级与代价。' });
  assert.equal(approveStage(workId, 'S5', '').ok, true); // → S6
  fillChapter(workId, targetIdx, { draft: '这是正文，足够长的内容，用来通过字数派生检查。'.repeat(3) });
  assert.equal(approveStage(workId, 'S6', '').ok, true); // → S7

  // S7 需要确认摘要
  const chapterId = db.prepare(`SELECT id FROM chapters WHERE work_id = ? AND idx = ?`).get(workId, targetIdx) as { id: number };
  assert.equal(approveStage(workId, 'S7', '').ok, false);
  db.prepare(`INSERT INTO summaries (work_id, chapter_id, core_event, confirmed) VALUES (?, ?, ?, 1)`).run(workId, chapterId.id, '主角进入坊市');
  assert.equal(approveStage(workId, 'S7', '').ok, true); // → S8
  assert.equal(approveStage(workId, 'S8', '本章闭环').ok, true); // → 回 S5

  const after = journeyState(workId);
  assert.equal(after.journey.stage, 'S5');
  assert.equal(after.target!.idx, targetIdx + 1, 'S8 确认后目标章推进到下一章');
});

test('旅程：只能回退不能跳级前进', () => {
  const { workId } = seed();
  assert.equal(redoStage(workId, 'S4', '想跳级').ok, false);
  assert.equal(redoStage(workId, 'S0', '回到起点').ok, true);
  const s = journeyState(workId);
  assert.equal(s.journey.stage, 'S0');
  const redo = s.approvals.find((a) => a.decision === 'redo');
  assert.ok(redo, '回退要留痕');
});

test('黄金三章：未定稿时批量被拦截，确认后放行', () => {
  const { workId } = seed({ volumes: 1, chapters: 8 });

  const blocked = assertBatchAllowed(workId);
  assert.equal(blocked.ok, false);
  assert.match(blocked.error!, /黄金三章闸门/);

  // 填满前三章（正文 + 钩子 + 任务卡），各 500 字以上
  for (let i = 1; i <= 3; i++) {
    fillChapter(workId, i, {
      draft: '正文内容。'.repeat(120),
      hook_type: '悬念',
      task_card: '冲突升级，代价加深。',
    });
  }
  assert.equal(goldenGateStatus(workId).allPass, true);

  assert.equal(confirmGoldenGate(workId, 0).ok, true);
  assert.equal(assertBatchAllowed(workId).ok, true, '确认后批量放行');
  assert.equal(goldenGateStatus(workId).gate.status, 'passed');
});

test('黄金三章：显式关闭需原因并留痕，重置后回到待确认', () => {
  const { workId } = seed({ volumes: 1, chapters: 8 });
  assert.equal(skipGoldenGate(workId, 0, '').ok, false, '无原因不能关闭');
  assert.equal(skipGoldenGate(workId, 0, '短篇项目不需要').ok, true);
  assert.equal(assertBatchAllowed(workId).ok, true);
  assert.equal(goldenGateStatus(workId).gate.status, 'skipped');

  resetGoldenGate(workId);
  assert.equal(goldenGateStatus(workId).gate.status, 'pending');
  assert.equal(assertBatchAllowed(workId).ok, false);
});

test('黄金三章：历史作品前三章已全部定稿时自动补录放行', () => {
  const { workId } = seed({ volumes: 1, chapters: 8 });
  for (let i = 1; i <= 3; i++) {
    fillChapter(workId, i, { final: '定稿内容。'.repeat(120), hook_type: '悬念', task_card: '任务' });
  }
  const r = assertBatchAllowed(workId);
  assert.equal(r.ok, true, '前三章全部 final 时自动放行');
  const status = goldenGateStatus(workId);
  assert.equal(status.gate.status, 'passed');
  const report = JSON.parse(status.gate.report);
  assert.equal(report.auto, true, '自动放行要落补录标记');
});
