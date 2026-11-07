'use server';

import { revalidatePath } from 'next/cache';
import { getDb } from '../db';
import { assertWorkManager, assertWorkOwner, assertWorkReviewer, getCurrentUser, workRoleFor } from '../auth';
import { logActivity } from '../activity';
import { notifyUser } from '../notifications';
import { generate } from '../ai/gateway';
import { runAssist } from '../ai/cowrite';
import { collabAssignPrompt } from '../prompts';
import { extractJSON } from '../utils';
import type { ChapterAssignment, Chapter, User } from '../types';

async function user() {
  const u = await getCurrentUser();
  if (!u) throw new Error('请先登录');
  return u;
}

function invalidate(workId: number) {
  revalidatePath(`/app/works/${workId}`);
  revalidatePath('/app');
}

const ROLES = ['editor', 'reviewer', 'viewer'];

/** 把「1,2,3 / 1-3 / 空」统一成数组，越界与非法项直接丢弃 */
function scopeList(raw: string | undefined, max: number) {
  const text = (raw || '').trim();
  if (!text || text === '全部' || text === '*') return [];
  const ids: number[] = [];
  for (const part of text.split(/[,，、\s]+/).filter(Boolean)) {
    const range = part.match(/^(\d+)-(\d+)$/);
    if (range) {
      const a = Number(range[1]);
      const b = Number(range[2]);
      for (let i = Math.min(a, b); i <= Math.max(a, b) && i <= max; i++) if (i > 0) ids.push(i);
      continue;
    }
    const n = Number(part.replace(/[^\d]/g, ''));
    if (Number.isFinite(n) && n > 0 && n <= max) ids.push(n);
  }
  return Array.from(new Set(ids));
}

export async function saveWorkGroupAction(
  workId: number,
  data: {
    id?: number;
    name: string;
    duty?: string;
    scopeVolumes?: string;
    scopeChapters?: string;
    leadUserId?: number | null;
  }
) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    if (!data.name.trim()) return { ok: false, error: '请填写分组名称' };
    const db = getDb();
    const volumes = scopeList(data.scopeVolumes, 999);
    const chapters = scopeList(data.scopeChapters, 9999);
    if (data.id) {
      const exists = db.prepare(`SELECT id FROM work_groups WHERE id = ? AND work_id = ?`).get(data.id, workId);
      if (!exists) return { ok: false, error: '分组不存在' };
      db.prepare(
        `UPDATE work_groups SET name = ?, duty = ?, scope_volumes = ?, scope_chapters = ?, lead_user_id = ? WHERE id = ? AND work_id = ?`
      ).run(
        data.name.trim(),
        data.duty || '',
        JSON.stringify(volumes),
        JSON.stringify(chapters),
        data.leadUserId ?? null,
        data.id,
        workId
      );
    } else {
      const max = db.prepare(`SELECT MAX(sort) AS m FROM work_groups WHERE work_id = ?`).get(workId) as { m: number | null };
      db.prepare(
        `INSERT INTO work_groups (work_id, name, duty, scope_volumes, scope_chapters, lead_user_id, sort)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(
        workId,
        data.name.trim(),
        data.duty || '',
        JSON.stringify(volumes),
        JSON.stringify(chapters),
        data.leadUserId ?? null,
        (max.m ?? -1) + 1
      );
    }
    logActivity(workId, u.id, 'member_role', `更新团队分组「${data.name.trim()}」`);
    invalidate(workId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '保存失败' };
  }
}

export async function deleteWorkGroupAction(workId: number, id: number) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    const db = getDb();
    const group = db.prepare(`SELECT name FROM work_groups WHERE id = ? AND work_id = ?`).get(id, workId) as
      | { name: string }
      | undefined;
    if (!group) return { ok: false, error: '分组不存在' };
    db.prepare(`UPDATE work_members SET group_id = NULL WHERE work_id = ? AND group_id = ?`).run(workId, id);
    db.prepare(`DELETE FROM work_groups WHERE id = ? AND work_id = ?`).run(id, workId);
    logActivity(workId, u.id, 'member_role', `删除团队分组「${group.name}」`);
    invalidate(workId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '删除失败' };
  }
}

/** 成员角色、分组、可编辑范围、文风画像：仅作品所有者可改 */
export async function updateWorkMemberAction(
  workId: number,
  userId: number,
  patch: {
    role?: string;
    groupId?: number | null;
    scopeVolumes?: string;
    scopeChapters?: string;
    styleProfileId?: number | null;
  }
) {
  try {
    const u = await user();
    assertWorkManager(workId, u);
    const db = getDb();
    const member = db
      .prepare(`SELECT * FROM work_members WHERE work_id = ? AND user_id = ?`)
      .get(workId, userId) as
      | { role: string; group_id: number | null; scope_volumes: string; scope_chapters: string; style_profile_id: number | null }
      | undefined;
    if (!member) return { ok: false, error: '成员不存在' };

    const role = patch.role ?? member.role;
    if (!ROLES.includes(role)) return { ok: false, error: '未知成员角色' };

    let groupId = patch.groupId !== undefined ? patch.groupId : member.group_id;
    if (groupId) {
      const group = db.prepare(`SELECT id FROM work_groups WHERE id = ? AND work_id = ?`).get(groupId, workId);
      if (!group) groupId = null;
    }

    let styleId = patch.styleProfileId !== undefined ? patch.styleProfileId : member.style_profile_id;
    if (styleId) {
      const profile = db
        .prepare(`SELECT id FROM style_profiles WHERE id = ? AND status IN ('draft','published')`)
        .get(styleId);
      if (!profile) styleId = null;
    }

    const scopeVolumes =
      patch.scopeVolumes !== undefined ? JSON.stringify(scopeList(patch.scopeVolumes, 999)) : member.scope_volumes;
    const scopeChapters =
      patch.scopeChapters !== undefined ? JSON.stringify(scopeList(patch.scopeChapters, 9999)) : member.scope_chapters;

    db.prepare(
      `UPDATE work_members SET role = ?, group_id = ?, scope_volumes = ?, scope_chapters = ?, style_profile_id = ?
       WHERE work_id = ? AND user_id = ?`
    ).run(role, groupId ?? null, scopeVolumes, scopeChapters, styleId ?? null, workId, userId);

    const target = db.prepare(`SELECT email FROM users WHERE id = ?`).get(userId) as { email: string } | undefined;
    logActivity(
      workId,
      u.id,
      'member_role',
      `更新 ${target?.email || userId} 的协作范围（${role === 'reviewer' ? '可审阅' : role === 'viewer' ? '只读' : '可编辑'}）`,
      { memberId: userId, role }
    );
    invalidate(workId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '保存失败' };
  }
}

/** 提交审阅：指派对象本人或可编辑成员操作 */
export async function submitAssignmentAction(workId: number, id: number) {
  try {
    const u = await user();
    const role = workRoleFor(workId, u);
    if (!role) throw new Error('无权访问该作品');
    const db = getDb();
    const assignment = db.prepare(`SELECT * FROM chapter_assignments WHERE id = ? AND work_id = ?`).get(id, workId) as
      | ChapterAssignment
      | undefined;
    if (!assignment) return { ok: false, error: '任务不存在' };
    const isAssignee = assignment.assignee_id === u.id;
    if (!isAssignee && role !== 'owner' && role !== 'editor') {
      return { ok: false, error: '只有任务执行者或可编辑成员可以提交审阅' };
    }
    if (assignment.status === 'approved') return { ok: false, error: '任务已通过审阅' };
    db.prepare(
      `UPDATE chapter_assignments SET status = 'review', submitted_at = datetime('now','localtime'),
       updated_at = datetime('now','localtime') WHERE id = ? AND work_id = ?`
    ).run(id, workId);
    logActivity(workId, u.id, 'task_status', `提交审阅「${assignment.title}」`, { assignmentId: id });
    const reviewerId =
      assignment.reviewer_id ||
      (db.prepare(`SELECT user_id FROM works WHERE id = ?`).get(workId) as { user_id: number } | undefined)?.user_id;
    if (reviewerId && reviewerId !== u.id) {
      notifyUser({
        userId: reviewerId,
        workId,
        kind: 'review',
        title: `待审阅：${assignment.title}`,
        body: '任务已提交审阅，请查看正文后给出结论。',
        link: `/app/works/${workId}?tab=team`,
      });
    }
    invalidate(workId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '提交失败' };
  }
}

/** 审阅结论：通过=approved（不改正文、不定稿）；打回=doing 并记录意见 */
export async function reviewAssignmentAction(
  workId: number,
  id: number,
  verdict: 'pass' | 'rework',
  note?: string
) {
  try {
    const u = await user();
    assertWorkReviewer(workId, u);
    const db = getDb();
    const role = workRoleFor(workId, u);
    const assignment = db.prepare(`SELECT * FROM chapter_assignments WHERE id = ? AND work_id = ?`).get(id, workId) as
      | ChapterAssignment
      | undefined;
    if (!assignment) return { ok: false, error: '任务不存在' };
    if (role !== 'owner' && assignment.reviewer_id && assignment.reviewer_id !== u.id) {
      return { ok: false, error: '这条任务指派给了其他审阅人' };
    }
    if (assignment.status === 'todo') return { ok: false, error: '任务还没开始，先让执行者推进' };
    const text = (note || '').trim().slice(0, 400);
    if (verdict === 'rework' && !text) return { ok: false, error: '打回请写清要改什么' };
    db.prepare(
      `UPDATE chapter_assignments SET status = ?, reviewed_at = datetime('now','localtime'),
       review_note = ?, updated_at = datetime('now','localtime') WHERE id = ? AND work_id = ?`
    ).run(verdict === 'pass' ? 'approved' : 'doing', text, id, workId);
    logActivity(
      workId,
      u.id,
      verdict === 'pass' ? 'chapter_review_pass' : 'chapter_review_rework',
      `${verdict === 'pass' ? '通过' : '打回'}「${assignment.title}」${text ? `：${text}` : ''}`,
      { assignmentId: id }
    );
    if (assignment.assignee_id !== u.id) {
      notifyUser({
        userId: assignment.assignee_id,
        workId,
        kind: 'review_result',
        title: `${verdict === 'pass' ? '审阅通过' : '审阅打回'}：${assignment.title}`,
        body: text || (verdict === 'pass' ? '可以继续下一项任务。' : '请按审阅意见修改后重新提交。'),
        link: `/app/works/${workId}?tab=team`,
      });
    }
    invalidate(workId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '审阅失败' };
  }
}

/** 批注「改没改」：与解决分开记录，解决表示闭环，已处理表示正文已动 */
export async function markCommentAddressedAction(workId: number, commentId: number, addressed: boolean) {
  try {
    const u = await user();
    const role = workRoleFor(workId, u);
    if (!role) throw new Error('无权访问该作品');
    if (role === 'viewer') throw new Error('只读成员不能处理批注');
    const db = getDb();
    const comment = db.prepare(`SELECT chapter_id, user_id FROM comments WHERE id = ? AND work_id = ?`).get(commentId, workId) as
      | { chapter_id: number; user_id: number }
      | undefined;
    if (!comment) return { ok: false, error: '批注不存在' };
    if (addressed) {
      db.prepare(
        `UPDATE comments SET addressed_at = datetime('now','localtime'), addressed_by = ? WHERE id = ? AND work_id = ?`
      ).run(u.id, commentId, workId);
    } else {
      db.prepare(`UPDATE comments SET addressed_at = NULL, addressed_by = NULL WHERE id = ? AND work_id = ?`).run(
        commentId,
        workId
      );
    }
    if (addressed) logActivity(workId, u.id, 'comment_addressed', '标记批注已处理', { commentId });
    invalidate(workId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '操作失败' };
  }
}

type RawSuggestion = {
  chapter_idx?: number | string;
  assignee_email?: string;
  reviewer_email?: string;
  reason?: string;
  due_date?: string;
};

/**
 * AI 建议分派：只生成建议并计费一次，不自动落库。
 * 必须由作者勾选后调用 applyAssignmentSuggestionsAction，避免静默改任务。
 */
export async function suggestAssignmentsAction(workId: number, modelId?: number | null) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    const db = getDb();

    const chapters = db
      .prepare(
        `SELECT c.idx, c.title, c.status, c.task_card,
                a.title AS assignee_task, a.assignee_id
         FROM chapters c
         LEFT JOIN chapter_assignments a ON a.chapter_id = c.id AND a.status NOT IN ('done','approved')
         WHERE c.work_id = ? AND c.status != 'final'
         ORDER BY c.idx LIMIT 24`
      )
      .all(workId) as { idx: number; title: string; status: string; task_card: string; assignee_task: string | null; assignee_id: number | null }[];
    if (!chapters.length) return { ok: false as const, error: '没有待分派的章节，先去大纲建章' };

    const work = db.prepare(`SELECT user_id, title FROM works WHERE id = ?`).get(workId) as { user_id: number; title: string };
    const owner = db.prepare(`SELECT id, name, email FROM users WHERE id = ?`).get(work.user_id) as {
      id: number;
      name: string;
      email: string;
    };
    const members = db
      .prepare(
        `SELECT u.id, u.name, u.email, m.role, m.scope_volumes, m.scope_chapters
         FROM work_members m JOIN users u ON u.id = m.user_id
         WHERE m.work_id = ?`
      )
      .all(workId) as { id: number; name: string; email: string; role: string; scope_volumes: string; scope_chapters: string }[];
    const existing = db
      .prepare(
        `SELECT a.title, a.status, c.idx
         FROM chapter_assignments a LEFT JOIN chapters c ON c.id = a.chapter_id
         WHERE a.work_id = ? ORDER BY a.id DESC LIMIT 20`
      )
      .all(workId) as { title: string; status: string; idx: number | null }[];

    const memberLines = [
      `所有者 ${owner.name || owner.email}｜${owner.email}｜可编辑｜范围：全部`,
      ...members.map(
        (m) =>
          `${m.name || m.email}｜${m.email}｜${m.role}｜卷 ${m.scope_volumes || '全部'}｜章 ${m.scope_chapters || '全部'}`
      ),
    ];

    const gen = await generate({
      taskKey: 'collab.assign',
      prompt: collabAssignPrompt({
        chapters: chapters
          .map(
            (c) =>
              `第 ${c.idx} 章《${c.title}》｜${c.status === 'final' ? '已定稿' : c.status === 'draft' ? '有草稿' : '未开写'}｜${
                c.assignee_task ? `已指派：${c.assignee_task}` : '未指派'
              }｜任务卡：${(c.task_card || '未填写').slice(0, 80)}`
          )
          .join('\n'),
        members: memberLines.join('\n'),
        existing: existing.map((a) => `${a.idx ? `第 ${a.idx} 章 ` : ''}${a.title}（${a.status}）`).join('\n') || '暂无',
      }),
      user: u as User,
      module: '协作引擎',
      workId,
      expectedOutputTokens: 700,
      maxTokens: 1200,
      useCache: false,
      modelId: modelId ?? null,
    });

    const raw = extractJSON<RawSuggestion[]>(gen.content, []);
    const emailTo = new Map<string, { id: number; name: string; role: string }>();
    emailTo.set(owner.email.toLowerCase(), { id: owner.id, name: owner.name || owner.email, role: 'editor' });
    for (const m of members) {
      if (m.role === 'viewer') continue;
      emailTo.set(m.email.toLowerCase(), { id: m.id, name: m.name || m.email, role: m.role });
    }
    const chapterBy = new Map(chapters.map((c) => [Number(c.idx), c]));

    const suggestions = (Array.isArray(raw) ? raw : [])
      .slice(0, 12)
      .map((item) => {
        const idx = Number(item.chapter_idx);
        const chapter = chapterBy.get(idx);
        const assignee = emailTo.get(String(item.assignee_email || '').trim().toLowerCase());
        const reviewer = emailTo.get(String(item.reviewer_email || '').trim().toLowerCase());
        if (!chapter || !assignee) return null;
        return {
          chapter_idx: idx,
          chapter_id: null as number | null,
          chapter_title: chapter.title,
          assignee_id: assignee.id,
          assignee_name: assignee.name,
          assignee_email: String(item.assignee_email || ''),
          reviewer_id: reviewer && reviewer.id !== assignee.id ? reviewer.id : null,
          reviewer_name: reviewer && reviewer.id !== assignee.id ? reviewer.name : '',
          reason: String(item.reason || '').slice(0, 160),
          due_date: /^\d{4}-\d{2}-\d{2}$/.test(String(item.due_date || '')) ? String(item.due_date) : '',
        };
      })
      .filter(Boolean) as {
      chapter_idx: number;
      chapter_id: number | null;
      chapter_title: string;
      assignee_id: number;
      assignee_name: string;
      assignee_email: string;
      reviewer_id: number | null;
      reviewer_name: string;
      reason: string;
      due_date: string;
    }[];

    // 补 chapter_id，避免前端再做一次映射
    const idRows = db.prepare(`SELECT id, idx FROM chapters WHERE work_id = ? AND idx = ?`);
    for (const s of suggestions) {
      const row = idRows.get(workId, s.chapter_idx) as { id: number } | undefined;
      s.chapter_id = row?.id ?? null;
    }
    const usable = suggestions.filter((s) => s.chapter_id);
    if (!usable.length) return { ok: false as const, error: 'AI 没有给出可用的分派建议，请重试或手动指派' };
    return { ok: true as const, suggestions: usable, cost: gen.cost, model: gen.modelLabel };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : '建议生成失败' };
  }
}

/** 采纳勾选的分派建议：一次性写入，逐条校验章节与成员 */
export async function applyAssignmentSuggestionsAction(
  workId: number,
  items: { chapter_id: number; assignee_id: number; reviewer_id: number | null; reason?: string; due_date?: string }[]
) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    if (!items.length) return { ok: false, error: '没有勾选任何建议' };
    const db = getDb();
    const work = db.prepare(`SELECT user_id FROM works WHERE id = ?`).get(workId) as { user_id: number } | undefined;
    if (!work) return { ok: false, error: '作品不存在' };
    let created = 0;
    for (const item of items.slice(0, 12)) {
      const chapter = db.prepare(`SELECT id, idx, title, status FROM chapters WHERE id = ? AND work_id = ?`).get(item.chapter_id, workId) as
        | { id: number; idx: number; title: string; status: string }
        | undefined;
      if (!chapter) continue;
      const assigneeOk =
        item.assignee_id === work.user_id ||
        !!db
          .prepare(`SELECT 1 FROM work_members WHERE work_id = ? AND user_id = ? AND role IN ('editor','reviewer')`)
          .get(workId, item.assignee_id);
      if (!assigneeOk) continue;
      if (item.reviewer_id) {
        const reviewerOk =
          item.reviewer_id === work.user_id ||
          !!db
            .prepare(`SELECT 1 FROM work_members WHERE work_id = ? AND user_id = ? AND role IN ('reviewer','editor')`)
            .get(workId, item.reviewer_id);
        if (!reviewerOk) continue;
      }
      if (chapter.status === 'final') continue;
      db.prepare(
        `INSERT INTO chapter_assignments (work_id, chapter_id, assignee_id, reviewer_id, title, note, due_date, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        workId,
        chapter.id,
        item.assignee_id,
        item.reviewer_id ?? null,
        `第 ${chapter.idx} 章《${chapter.title}》写作与审阅`,
        (item.reason || '').slice(0, 200),
        item.due_date || null,
        u.id
      );
      created++;
    }
    if (!created) return { ok: false, error: '勾选的建议都不再可用，请刷新后重试' };
    logActivity(workId, u.id, 'task_assign', `按 AI 建议分派 ${created} 个章节任务`);
    invalidate(workId);
    return { ok: true, created };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '采纳失败' };
  }
}

/**
 * 按成员绑定的文风续写：只生成一段候选，不写正文。
 * 文风画像里保存的是可读的写作指令，直接并入续写要求。
 */
export async function continueWithStyleAction(
  workId: number,
  chapterId: number,
  memberId: number,
  requirement?: string,
  modelId?: number | null
) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    const db = getDb();
    const chapter = db.prepare(`SELECT * FROM chapters WHERE id = ? AND work_id = ?`).get(chapterId, workId) as
      | Chapter
      | undefined;
    if (!chapter) return { ok: false as const, error: '章节不存在' };
    if (chapter.status === 'final') return { ok: false as const, error: '本章已定稿，先重新修订再续写' };
    const body = (chapter.final || chapter.draft || '').trim();
    if (!body) return { ok: false as const, error: '本章还没有正文，先写一点再续写' };

    const member = db
      .prepare(`SELECT group_id, style_profile_id FROM work_members WHERE work_id = ? AND user_id = ?`)
      .get(workId, memberId) as { style_profile_id: number | null } | undefined;
    if (!member?.style_profile_id) return { ok: false as const, error: '该成员还没有绑定文风画像' };
    const profile = db
      .prepare(`SELECT name, intro, instruction FROM style_profiles WHERE id = ? AND status IN ('draft','published')`)
      .get(member.style_profile_id) as { name: string; intro: string; instruction: string } | undefined;
    if (!profile) return { ok: false as const, error: '绑定的文风画像已不可用，请重新绑定' };

    const styleText = [profile.name, profile.intro, profile.instruction].filter(Boolean).join('；').slice(0, 900);
    const instruction = `严格模仿以下文风画像续写：${styleText}${requirement?.trim() ? `\n作者补充要求：${requirement.trim()}` : ''}`;
    const res = await runAssist(u, workId, chapter.id, 'from', body, null, instruction, [], {
      modelId: modelId ?? null,
    });
    const text = (res.content || '').trim();
    if (!text) return { ok: false as const, error: '模型没有返回可用文本，请重试' };
    return { ok: true as const, content: text, cost: res.meta?.cost ?? 0, model: res.meta?.model ?? '' };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : '续写失败' };
  }
}

/** 把续写候选存进草稿箱，不碰正文 */
export async function saveProposalDraftAction(workId: number, chapterId: number | null, content: string) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    const text = content.trim();
    if (!text) return { ok: false, error: '没有可保存的文本' };
    const id = Number(
      getDb()
        .prepare(`INSERT INTO ai_drafts (work_id, chapter_id, content, kind) VALUES (?, ?, ?, 'collab')`)
        .run(workId, chapterId, text).lastInsertRowid
    );
    invalidate(workId);
    return { ok: true, draftId: id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '保存失败' };
  }
}
