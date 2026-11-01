'use server';

import { revalidatePath } from 'next/cache';
import { getDb } from '../db';
import { getCurrentUser, workRoleFor } from '../auth';
import { getSkill, getSkillAnyStatus, listMySubmissions, listPendingSkills, listSkills, type SkillRecord } from '../skills';

/** 广场详情：SKILL.md 与参考资料体量较大，列表页不带，点开时按需取 */
export async function loadSkillAction(key: string) {
  try {
    const u = await getCurrentUser();
    if (!u) return { ok: false as const, error: '请先登录' };
    const skill = getSkillAnyStatus(key);
    if (!skill) return { ok: false as const, error: '技能包不存在' };
    // 未发布的只有管理员和上传者本人能看，其余一律当作不存在
    if (skill.status !== 'published' && u.role !== 'admin' && skill.owner_id !== u.id) {
      return { ok: false as const, error: '技能包不存在或还在审核中' };
    }
    return { ok: true as const, skill };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : '读取失败' };
  }
}

/** 我的上传记录（含待审与被拒），作者据此知道卡在哪一步 */
export async function listMySubmissionsAction() {
  try {
    const u = await getCurrentUser();
    if (!u) return { ok: false as const, error: '请先登录' };
    return { ok: true as const, skills: listMySubmissions(u.id) };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : '读取失败' };
  }
}

/** 待审队列：仅管理员 */
export async function listPendingSkillsAction() {
  try {
    const u = await getCurrentUser();
    if (!u) return { ok: false as const, error: '请先登录' };
    if (u.role !== 'admin') return { ok: false as const, error: '仅管理员可访问' };
    return { ok: true as const, skills: listPendingSkills() };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : '读取失败' };
  }
}

/** 审核：通过即发布，拒绝要写清原因，作者能在「我的提交」里看到 */
export async function reviewSkillAction(key: string, decision: 'approve' | 'reject', note = '') {
  try {
    const u = await getCurrentUser();
    if (!u) return { ok: false as const, error: '请先登录' };
    if (u.role !== 'admin') return { ok: false as const, error: '仅管理员可审核' };
    const db = getDb();
    const row = db.prepare(`SELECT id, status FROM skills WHERE key = ?`).get(key) as
      | { id: number; status: string }
      | undefined;
    if (!row) return { ok: false as const, error: '技能包不存在' };
    if (decision === 'reject' && !note.trim()) return { ok: false as const, error: '拒绝时请填写原因' };
    const status = decision === 'approve' ? 'published' : 'rejected';
    db.prepare(
      `UPDATE skills SET status = ?, review_note = ?, reviewed_by = ?, reviewed_at = datetime('now','localtime'),
                         updated_at = datetime('now','localtime') WHERE id = ?`
    ).run(status, note.trim().slice(0, 300), u.id, row.id);
    revalidatePath('/admin/skills');
    revalidatePath('/app/skills');
    return { ok: true as const, status };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : '审核失败' };
  }
}

export async function listSkillsAction() {
  try {
    const u = await getCurrentUser();
    if (!u) return { ok: false as const, error: '请先登录' };
    return { ok: true as const, skills: listSkills() };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : '读取失败' };
  }
}

/** 删除技能包：仅上传者本人或管理员可删；内置技能不可删 */
export async function deleteSkillAction(key: string) {
  try {
    const u = await getCurrentUser();
    if (!u) return { ok: false as const, error: '请先登录' };
    const db = getDb();
    const row = db.prepare(`SELECT id, source, owner_id FROM skills WHERE key = ?`).get(key) as
      | { id: number; source: string; owner_id: number | null }
      | undefined;
    if (!row) return { ok: false as const, error: '技能包不存在' };
    if (row.source === 'builtin') return { ok: false as const, error: '内置技能不能删除' };
    if (u.role !== 'admin' && row.owner_id !== u.id) return { ok: false as const, error: '只能删除自己上传的技能' };
    db.prepare(`DELETE FROM skills WHERE id = ?`).run(row.id);
    // 挂载关系一并清掉，避免作品里残留指向已删除技能的记录
    db.prepare(`DELETE FROM work_skills WHERE skill_key = ?`).run(key);
    revalidatePath('/app/skills');
    return { ok: true as const };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : '删除失败' };
  }
}

/** 广场里直接挂载到某部作品（与团队页的开关等价，但会校验作品权限） */
export async function mountSkillAction(workId: number, key: string, mount: boolean) {
  try {
    const u = await getCurrentUser();
    if (!u) return { ok: false as const, error: '请先登录' };
    const role = workRoleFor(workId, u);
    if (!role) return { ok: false as const, error: '无权访问该作品' };
    if (role === 'viewer') return { ok: false as const, error: '只读成员不能修改技能挂载' };
    const db = getDb();
    const skill = db.prepare(`SELECT id FROM skills WHERE key = ? AND status = 'published'`).get(key) as
      | { id: number }
      | undefined;
    if (!skill) return { ok: false as const, error: '技能包不存在或已下架' };
    if (mount) db.prepare(`INSERT OR IGNORE INTO work_skills (work_id, skill_key) VALUES (?, ?)`).run(workId, key);
    else db.prepare(`DELETE FROM work_skills WHERE work_id = ? AND skill_key = ?`).run(workId, key);
    revalidatePath(`/app/works/${workId}`);
    revalidatePath('/app/skills');
    return { ok: true as const, mounted: mount };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : '操作失败' };
  }
}

export async function getWorkMountedSkills(workId: number): Promise<string[]> {
  const db = getDb();
  return (db.prepare(`SELECT skill_key FROM work_skills WHERE work_id = ?`).all(workId) as { skill_key: string }[]).map(
    (r) => r.skill_key
  );
}
