'use server';

import { revalidatePath } from 'next/cache';
import { getDb } from '../db';
import { assertWorkOwner, getCurrentUser } from '../auth';
import { logActivity } from '../activity';
import { structuralIssues, rhythmHealth } from '../checks';

import type { Department } from '../types';

async function user() {
  const u = await getCurrentUser();
  if (!u) throw new Error('请先登录');
  return u;
}

function relink(db: any, workId: number) {
  const deps = db.prepare(`SELECT id FROM departments WHERE work_id = ? ORDER BY sort, id`).all(workId) as { id: number }[];
  for (let i = 0; i < deps.length; i++) {
    db.prepare(`UPDATE departments SET next_dept_id = ? WHERE id = ?`).run(deps[i + 1]?.id ?? null, deps[i].id);
  }
}

function invalidate(workId: number) {
  revalidatePath(`/app/works/${workId}`);
}

export async function saveDepartment(
  workId: number,
  data: { id?: number; name: string; duty: string; agent_count: number; input_spec?: string; output_spec?: string; icon?: string }
) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    if (!data.name.trim() || !data.duty.trim()) return { ok: false, error: '请填写部门名与一句话职责' };
    const db = getDb();
    if (data.id) {
      db.prepare(
        `UPDATE departments SET name = ?, duty = ?, agent_count = ?, input_spec = ?, output_spec = ?, icon = ? WHERE id = ? AND work_id = ?`
      ).run(
        data.name.trim(),
        data.duty.trim(),
        Math.max(1, Math.min(9, data.agent_count || 1)),
        data.input_spec || '',
        data.output_spec || '',
        data.icon || 'sparkles',
        data.id,
        workId
      );
    } else {
      const max = db.prepare(`SELECT MAX(sort) as m FROM departments WHERE work_id = ?`).get(workId) as { m: number | null };
      db.prepare(
        `INSERT INTO departments (work_id, name, duty, agent_count, input_spec, output_spec, sort, icon) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        workId,
        data.name.trim(),
        data.duty.trim(),
        Math.max(1, Math.min(9, data.agent_count || 1)),
        data.input_spec || '',
        data.output_spec || '',
        (max.m ?? -1) + 1,
        data.icon || 'sparkles'
      );
    }
    relink(db, workId);
    invalidate(workId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '保存失败' };
  }
}

function assertWorkManager(workId: number, u: { id: number; role: string }) {
  const work = getDb().prepare(`SELECT user_id FROM works WHERE id = ?`).get(workId) as { user_id: number } | undefined;
  if (!work) throw new Error('作品不存在');
  if (work.user_id !== u.id && u.role !== 'admin') throw new Error('只有作品所有者可以管理协作成员');
}

/** 邀请协作成员：按邮箱添加已有用户，成员可进入作品并参与编辑 */
export async function addWorkMember(workId: number, email: string, role: 'editor' | 'viewer' = 'editor') {
  try {
    const u = await user();
    assertWorkManager(workId, u);
    if (!['editor', 'viewer'].includes(role)) return { ok: false, error: '未知成员角色' };
    const trimmed = email.trim().toLowerCase();
    if (!trimmed) return { ok: false, error: '请填写成员邮箱' };
    const db = getDb();
    const target = db.prepare(`SELECT id, name, email FROM users WHERE lower(email) = ?`).get(trimmed) as
      | { id: number; name: string; email: string }
      | undefined;
    if (!target) return { ok: false, error: '没有找到该邮箱对应的账号' };
    if (target.id === u.id) return { ok: false, error: '不需要邀请自己' };
    const exists = db.prepare(`SELECT id FROM work_members WHERE work_id = ? AND user_id = ?`).get(workId, target.id);
    if (exists) return { ok: false, error: '该成员已在协作列表中' };
    db.prepare(`INSERT INTO work_members (work_id, user_id, role) VALUES (?, ?, ?)`).run(workId, target.id, role);
    db.prepare(`INSERT INTO audits (user_id, action, detail) VALUES (?, '添加协作成员', ?)`).run(
      u.id,
      `作品 #${workId} · ${target.email} · ${role === 'viewer' ? '只读' : '可编辑'}`
    );
    logActivity(workId, u.id, 'member_add', `邀请 ${target.name || target.email} 加入协作（${role === 'viewer' ? '只读' : '可编辑'}）`, {
      memberId: target.id,
      role,
    });
    invalidate(workId);
    return { ok: true, name: target.name };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '邀请失败' };
  }
}

/** 切换成员角色：可编辑 / 只读 */
export async function updateWorkMemberRole(workId: number, userId: number, role: string) {
  try {
    const u = await user();
    assertWorkManager(workId, u);
    if (!['editor', 'viewer'].includes(role)) return { ok: false, error: '未知成员角色' };
    const db = getDb();
    const target = db.prepare(`SELECT email FROM users WHERE id = ?`).get(userId) as { email: string } | undefined;
    if (!target) return { ok: false, error: '成员不存在' };
    db.prepare(`UPDATE work_members SET role = ? WHERE work_id = ? AND user_id = ?`).run(role, workId, userId);
    db.prepare(`INSERT INTO audits (user_id, action, detail) VALUES (?, '调整协作成员角色', ?)`).run(
      u.id,
      `作品 #${workId} · ${target.email} → ${role === 'viewer' ? '只读' : '可编辑'}`
    );
    logActivity(workId, u.id, 'member_role', `${target.email} 的权限改为${role === 'viewer' ? '只读' : '可编辑'}`, {
      memberId: userId,
      role,
    });
    invalidate(workId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '调整失败' };
  }
}

export async function removeWorkMember(workId: number, userId: number) {
  try {
    const u = await user();
    assertWorkManager(workId, u);
    const db = getDb();
    const target = db.prepare(`SELECT email FROM users WHERE id = ?`).get(userId) as { email: string } | undefined;
    db.prepare(`DELETE FROM work_members WHERE work_id = ? AND user_id = ?`).run(workId, userId);
    db.prepare(`INSERT INTO audits (user_id, action, detail) VALUES (?, '移除协作成员', ?)`).run(
      u.id,
      `作品 #${workId} · ${target?.email ?? userId}`
    );
    logActivity(workId, u.id, 'member_remove', `移除协作成员 ${target?.email ?? userId}`, { memberId: userId });
    invalidate(workId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '移除失败' };
  }
}

/** 挂载 / 取消挂载技能包：挂载后写入本章生成提示词的专项约束 */
export async function toggleWorkSkill(workId: number, skillKey: string) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    const db = getDb();
    // 技能来自 skills 表（内置 + 上传），不再用硬编码白名单校验
    const skill = db.prepare(`SELECT id FROM skills WHERE key = ? AND status = 'published'`).get(skillKey) as
      | { id: number }
      | undefined;
    if (!skill) return { ok: false, error: '未知技能包' };
    const exists = db.prepare(`SELECT id FROM work_skills WHERE work_id = ? AND skill_key = ?`).get(workId, skillKey) as
      | { id: number }
      | undefined;
    if (exists) db.prepare(`DELETE FROM work_skills WHERE id = ?`).run(exists.id);
    else db.prepare(`INSERT OR IGNORE INTO work_skills (work_id, skill_key) VALUES (?, ?)`).run(workId, skillKey);
    invalidate(workId);
    return { ok: true, mounted: !exists };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '操作失败' };
  }
}

export async function deleteDepartment(workId: number, id: number) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    const db = getDb();
    db.prepare(`DELETE FROM departments WHERE id = ? AND work_id = ?`).run(id, workId);
    relink(db, workId);
    invalidate(workId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '删除失败' };
  }
}

export async function createAgentTask(workId: number, chapterId: number | null, title: string) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    if (!title.trim()) return { ok: false, error: '请填写任务标题' };
    const id = Number(
      getDb()
        .prepare(`INSERT INTO agent_tasks (work_id, chapter_id, title, status) VALUES (?, ?, ?, 'idle')`)
        .run(workId, chapterId, title.trim()).lastInsertRowid
    );
    invalidate(workId);
    return { ok: true, id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '创建失败' };
  }
}

export async function runAgentFlow(workId: number, taskId: number) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    const db = getDb();
    const task = db.prepare(`SELECT * FROM agent_tasks WHERE id = ? AND work_id = ?`).get(taskId, workId) as any;
    if (!task) return { ok: false, error: '任务不存在' };
    const deps = db.prepare(`SELECT * FROM departments WHERE work_id = ? ORDER BY sort, id`).all(workId) as Department[];
    if (!deps.length) return { ok: false, error: '请先配置部门' };
    const issues = structuralIssues(workId);
    const rhythm = rhythmHealth(workId);
    const steps: any[] = [];
    let t = Date.now();
    for (const dep of deps) {
      let log = '';
      let output = '';
      if (dep.name.includes('秘书')) {
        log = '读取作者目标，拆分本章任务并核对大纲进度。';
        output = task.title;
      } else if (dep.name.includes('编辑')) {
        log = `组装上下文：${dep.input_spec || '任务卡 + 记忆片段'}，按六步循环产出初稿。`;
        output = '章节初稿（待审）';
      } else if (dep.name.includes('设定')) {
        log = `对照世界观规则库与力量体系校验，发现 ${issues.filter((i) => i.type === '世界观冲突').length} 个疑似冲突。`;
        output = '规则冲突报告';
      } else if (dep.name.includes('角色')) {
        log = '对照人物卡的行为准则与说话习惯，校准对白长度与称呼。';
        output = '对白校准建议';
      } else if (dep.name.includes('审校')) {
        log = `核对人物状态与时间线，发现 ${issues.filter((i) => i.severity === 'red').length} 个红色问题。`;
        output = '审校意见';
      } else if (dep.name.includes('质控') || dep.name.includes('质检')) {
        log = `检查逻辑与伏笔回收；节奏提醒：${rhythm.issues[0] ?? '未发现明显节奏问题'}。`;
        output = '待修订清单';
      } else {
        log = `按职责「${dep.duty}」执行，读取最新上下文。`;
        output = dep.output_spec || '环节产出';
      }
      t += 1200 + dep.agent_count * 400;
      steps.push({
        deptId: dep.id,
        name: dep.name,
        duty: dep.duty,
        agents: dep.agent_count,
        status: 'done',
        at: new Date(t).toISOString(),
        log,
        output,
      });
    }
    steps.push({
      deptId: null,
      name: '作者确认',
      duty: '最终裁决',
      agents: 1,
      status: 'waiting',
      at: new Date(t + 800).toISOString(),
      log: '自动流转已到作者节点。你可以接受、打回重跑，或把某一步改为人工处理。',
      output: '等待作者确认',
    });
    db.prepare(
      `UPDATE agent_tasks SET status = 'waiting', current_dept_id = ?, steps = ?, updated_at = datetime('now','localtime') WHERE id = ?`
    ).run(deps[deps.length - 1].id, JSON.stringify(steps), taskId);
    invalidate(workId);
    return { ok: true, steps };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '流转失败' };
  }
}

export async function finishAgentTask(workId: number, taskId: number) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    getDb().prepare(`UPDATE agent_tasks SET status = 'done', updated_at = datetime('now','localtime') WHERE id = ? AND work_id = ?`).run(taskId, workId);
    invalidate(workId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '操作失败' };
  }
}
