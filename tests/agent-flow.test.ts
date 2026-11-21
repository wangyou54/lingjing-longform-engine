import test from 'node:test';
import assert from 'node:assert/strict';
import { buildContextBlock, buildDeptPrompt, deptRole, ruleFallbackStep, DEPT_TASK_KEY } from '../lib/agent-flow';
import type { Department } from '../lib/types';
import type { FlowContext } from '../lib/agent-flow';

const dep = (name: string, over: Partial<Department> = {}): Department => ({
  id: 1,
  work_id: 1,
  name,
  duty: '按职责执行',
  agent_count: 2,
  input_spec: '任务卡',
  output_spec: '产出',
  next_dept_id: null,
  sort: 0,
  icon: 'sparkles',
  ...over,
});

const ctx: FlowContext = {
  workTitle: '夜巡人',
  genre: '悬疑',
  synopsis: '更鼓失声的城，灯芯背面藏着巡夜司的旧契。',
  tone: '冷峻',
  chapter: { id: 11, idx: 11, title: '无更之夜', outline: '主角潜入巡夜司档案房，发现旧契缺页。', task_card: '推进主线', status: 'draft' },
  lastSummary: '第 10 章主角拿到了半张巡夜令。',
  characters: [{ name: '沈砚', current_state: '左臂负伤，藏身义庄' }],
  nodes: [{ title: '旧契之谜', summary: '追查缺页', kind: 'setup', status: 'progress', start_chapter: 1, end_chapter: 9 }],
  openForeshadows: 3,
  redIssues: 2,
  worldConflicts: 1,
  rhythmIssue: '连续两章无冲突升级',
};

test('部门角色识别覆盖六个默认部门与兜底', () => {
  assert.equal(deptRole(dep('秘书部')), 'secretary');
  assert.equal(deptRole(dep('编辑部')), 'writer');
  assert.equal(deptRole(dep('设定部')), 'world');
  assert.equal(deptRole(dep('角色部')), 'character');
  assert.equal(deptRole(dep('审校部')), 'reviewer');
  assert.equal(deptRole(dep('质控部')), 'qc');
  assert.equal(deptRole(dep('产品部')), 'general');
});

test('上下文块包含章纲、摘要、人物、节点与质量概况，且超长截断', () => {
  const block = buildContextBlock(ctx);
  assert.ok(block.includes('【作品】夜巡人（悬疑）'));
  assert.ok(block.includes('【本章】第 11 章'));
  assert.ok(block.includes('旧契缺页'));
  assert.ok(block.includes('第 10 章主角拿到了半张巡夜令'));
  assert.ok(block.includes('沈砚'));
  assert.ok(block.includes('旧契之谜'));
  assert.ok(block.includes('未回收伏笔 3 条'));
  const long: FlowContext = { ...ctx, synopsis: '长'.repeat(500) };
  assert.ok(buildContextBlock(long).length < 1200);
});

test('编辑部提示词要求正文开篇；质控部要求伏笔清单', () => {
  const writerPrompt = buildDeptPrompt(dep('编辑部'), ctx);
  assert.ok(writerPrompt.includes('开篇段落'));
  assert.ok(writerPrompt.includes('【章纲】'));
  const qcPrompt = buildDeptPrompt(dep('质控部'), ctx);
  assert.ok(qcPrompt.includes('伏笔'));
});

test('规则引擎兜底：标注来源并带上真实统计', () => {
  const step = ruleFallbackStep(dep('审校部'), ctx, '2026-11-15T00:00:00.000Z', '未接入模型');
  assert.equal(step.via, 'rules');
  assert.ok(step.log.startsWith('[规则引擎 · 未接入模型]'));
  assert.ok(step.output.includes('红色问题 2 个'));
  const qc = ruleFallbackStep(dep('质控部'), ctx, 'x', '积分不足');
  assert.ok(qc.output.includes('未回收伏笔 3 条'));
});

test('计费项 key 与价格表种子一致', async () => {
  const { getDb } = await import('../lib/db');
  const row = getDb().prepare(`SELECT name, enabled FROM task_prices WHERE task_key = ?`).get(DEPT_TASK_KEY) as
    | { name: string; enabled: number }
    | undefined;
  assert.ok(row, 'agent_dept 计费项必须由迁移种子创建');
  assert.equal(row.enabled, 1);
});
