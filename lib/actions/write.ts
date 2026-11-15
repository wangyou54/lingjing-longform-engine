'use server';

import { revalidatePath } from 'next/cache';
import { after } from 'next/server';
import { getDb } from '../db';
import { assertWorkOwner, canFinalizeWork, getCurrentUser, workRoleFor } from '../auth';
import { fiveStandardCheck } from '../checks';
import { logActivity, logSaveActivity } from '../activity';
import { queueMemoryCandidates } from '../memory-extract';
import {
  generateChapterOutlineAI,
  generateVolumeOutlineAI,
  polishChapterContent,
  runConsistency,
  summarizeChapter,
} from '../ai/chapter';
import type { Chapter, User, Work } from '../types';
import { countWords, parseJSON } from '../utils';
import { autoBuildPendingMemory, syncCanonFacts } from '../longform';
import { advanceStorylineNodes } from '../storyline';
import { applyCharacterChanges, applyEntityChanges } from '../entities';

async function user() {
  const u = await getCurrentUser();
  if (!u) throw new Error('请先登录');
  return u;
}

function chapterFor(chapterId: number, user: User) {
  const db = getDb();
  const chapter = db.prepare(`SELECT * FROM chapters WHERE id = ?`).get(chapterId) as Chapter | undefined;
  if (!chapter) throw new Error('章节不存在');
  const work = db.prepare(`SELECT * FROM works WHERE id = ?`).get(chapter.work_id) as Work | undefined;
  if (!work) throw new Error('作品不存在');
  const role = workRoleFor(chapter.work_id, user);
  if (!role) throw new Error('无权访问该作品');
  if (role !== 'owner' && role !== 'editor') throw new Error(role === 'reviewer' ? '审阅成员不能修改内容' : '只读成员不能修改内容');
  return { db, chapter, work };
}

function invalidate(workId: number) {
  revalidatePath(`/app/works/${workId}`);
  revalidatePath(`/app/works/${workId}/chapters/*`);
}

export async function saveChapterContentAction(chapterId: number, content: string, asFinal = false) {
  try {
    const u = await user();
    const workRow = getDb().prepare(`SELECT work_id FROM chapters WHERE id = ?`).get(chapterId) as { work_id: number } | undefined;
    if (!workRow) return { ok: false, error: '章节不存在' };
    if (asFinal && !canFinalizeWork(workRow.work_id, u)) return { ok: false, error: '只有作品所有者可以定稿' };
    const { db, chapter, work } = chapterFor(chapterId, u);
    const words = countWords(content);
    let extracted = 0;
    if (asFinal) {
      if (!content.trim()) return { ok: false, error: '正文为空，无法定稿' };
      db.prepare(
        `UPDATE chapters SET final = ?, word_count = ?, status = 'final', updated_at = datetime('now','localtime') WHERE id = ?`
      ).run(content, words, chapterId);
      db.prepare(`INSERT INTO chapter_versions (chapter_id, label, content) VALUES (?, '定稿', ?)`).run(chapterId, content);
      logActivity(work.id, u.id, 'chapter_final', `第 ${chapter.idx} 章《${chapter.title}》定稿 · ${words} 字`, {
        chapterId,
        words,
      });
      extracted = queueMemoryCandidates(work.id, chapter, content);
    } else {
      db.prepare(
        `UPDATE chapters SET draft = ?, word_count = ?, status = CASE WHEN status = 'final' THEN status ELSE 'draft' END, updated_at = datetime('now','localtime') WHERE id = ?`
      ).run(content, words, chapterId);
      logSaveActivity(work.id, u.id, chapterId, `第 ${chapter.idx} 章《${chapter.title}》保存草稿 · ${words} 字`);
    }
    db.prepare(`UPDATE works SET updated_at = datetime('now','localtime') WHERE id = ?`).run(chapter.work_id);
    invalidate(work.id);
    return { ok: true, words, extracted };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '保存失败' };
  }
}

/** 审阅：所有者通过 = 直接定稿；审阅成员通过 = 标记任务已通过，等所有者定稿；打回 = 回到待写 */
export async function reviewChapterAction(chapterId: number, decision: 'pass' | 'rework') {
  try {
    const u = await user();
    const db = getDb();
    const chapter = db.prepare(`SELECT * FROM chapters WHERE id = ?`).get(chapterId) as Chapter | undefined;
    if (!chapter) return { ok: false, error: '章节不存在' };
    const role = workRoleFor(chapter.work_id, u);
    if (!role) return { ok: false, error: '无权访问该作品' };
    if (role === 'viewer') return { ok: false, error: '只读成员不能审阅' };
    const content = (chapter.draft || chapter.final || '').trim();
    if (!content) return { ok: false, error: '本章还没有正文' };

    // 审阅成员：只推进任务状态，不定稿
    if (role === 'reviewer') {
      const assignment = db
        .prepare(`SELECT id FROM chapter_assignments WHERE work_id = ? AND chapter_id = ? ORDER BY id DESC LIMIT 1`)
        .get(chapter.work_id, chapterId) as { id: number } | undefined;
      if (!assignment) return { ok: false, error: '本章还没有指派任务，无法审阅' };
      if (decision === 'pass') {
        db.prepare(
          `UPDATE chapter_assignments SET status = 'approved', reviewed_at = datetime('now','localtime'), review_note = '', updated_at = datetime('now','localtime') WHERE id = ?`
        ).run(assignment.id);
        logActivity(chapter.work_id, u.id, 'chapter_review_pass', `第 ${chapter.idx} 章《${chapter.title}》审阅通过，待所有者定稿`, {
          chapterId,
          assignmentId: assignment.id,
        });
      } else {
        db.prepare(
          `UPDATE chapter_assignments SET status = 'doing', reviewed_at = datetime('now','localtime'), updated_at = datetime('now','localtime') WHERE id = ?`
        ).run(assignment.id);
        logActivity(chapter.work_id, u.id, 'chapter_review_rework', `第 ${chapter.idx} 章《${chapter.title}》审阅打回`, {
          chapterId,
          assignmentId: assignment.id,
        });
      }
      invalidate(chapter.work_id);
      return { ok: true };
    }

    // 所有者 / 管理员：保持原行为，通过即定稿
    if (role !== 'owner') return { ok: false, error: '只有作品所有者可以定稿' };
    if (decision === 'pass') {
      if (chapter.status === 'final') return { ok: false, error: '本章已经定稿' };
      db.prepare(
        `UPDATE chapters SET final = ?, draft = '', word_count = ?, status = 'final', updated_at = datetime('now','localtime') WHERE id = ?`
      ).run(content, countWords(content), chapterId);
      db.prepare(`INSERT INTO chapter_versions (chapter_id, label, content) VALUES (?, '定稿', ?)`).run(chapterId, content);
      logActivity(chapter.work_id, u.id, 'chapter_final', `第 ${chapter.idx} 章《${chapter.title}》审阅通过 · ${countWords(content)} 字`, {
        chapterId,
        via: 'review',
      });
      queueMemoryCandidates(chapter.work_id, chapter, content);
      // 审阅通过即触发 L0 摘要：后台执行，不阻塞定稿；失败不改变定稿状态，可手动重试
      after(async () => {
        try {
          await summarizeChapter(u, chapterId, null);
          revalidatePath(`/app/works/${chapter.work_id}`);
        } catch (e) {
          console.error('[memory] 审阅通过后自动生成摘要失败', e);
        }
      });
    } else {
      db.prepare(`INSERT INTO chapter_versions (chapter_id, label, content) VALUES (?, '打回重写前草稿', ?)`).run(chapterId, content);
      db.prepare(
        `UPDATE chapters SET draft = '', final = '', word_count = 0, status = 'outline', updated_at = datetime('now','localtime') WHERE id = ?`
      ).run(chapterId);
      logActivity(chapter.work_id, u.id, 'chapter_reopen', `第 ${chapter.idx} 章《${chapter.title}》审阅打回`, { chapterId, via: 'review' });
    }
    db.prepare(`UPDATE works SET updated_at = datetime('now','localtime') WHERE id = ?`).run(chapter.work_id);
    invalidate(chapter.work_id);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '审阅操作失败' };
  }
}

/**
 * 章节阶段流转：送审 / 审阅通过 / 退回返修。
 *
 * 与 reviewChapterAction 的区别：这里只改章节阶段，不定稿、不清空正文。
 * 退回返修会保留当前正文与快照，作者按批注改完可再次送审。
 */
export async function setChapterStageAction(chapterId: number, stage: 'review' | 'draft' | 'rework') {
  try {
    const u = await user();
    const db = getDb();
    const chapter = db.prepare(`SELECT * FROM chapters WHERE id = ?`).get(chapterId) as Chapter | undefined;
    if (!chapter) return { ok: false, error: '章节不存在' };
    const role = workRoleFor(chapter.work_id, u);
    if (!role) return { ok: false, error: '无权访问该作品' };
    const content = (chapter.final || chapter.draft || '').trim();

    if (stage === 'review') {
      if (role !== 'owner' && role !== 'editor') return { ok: false, error: '只有可编辑成员可以送审' };
      if (chapter.status === 'final') return { ok: false, error: '已定稿章节无需送审，请先重新修订' };
      if (!content) return { ok: false, error: '正文为空，无法送审' };
      db.prepare(`UPDATE chapters SET status = 'review', updated_at = datetime('now','localtime') WHERE id = ?`).run(chapterId);
      logActivity(chapter.work_id, u.id, 'chapter_review_submit', `第 ${chapter.idx} 章《${chapter.title}》提交审阅`, {
        chapterId,
      });
      invalidate(chapter.work_id);
      return { ok: true, stage: 'review' as const };
    }

    if (role !== 'owner' && role !== 'reviewer') return { ok: false, error: '只有所有者或审阅成员可以处理审稿' };
    if (chapter.status !== 'review') return { ok: false, error: '本章不在审稿中' };

    if (stage === 'draft') {
      db.prepare(`UPDATE chapters SET status = 'draft', updated_at = datetime('now','localtime') WHERE id = ?`).run(chapterId);
      db.prepare(
        `UPDATE chapter_assignments SET status = 'approved', reviewed_at = datetime('now','localtime'), updated_at = datetime('now','localtime')
          WHERE work_id = ? AND chapter_id = ?`
      ).run(chapter.work_id, chapterId);
      logActivity(chapter.work_id, u.id, 'chapter_review_pass', `第 ${chapter.idx} 章《${chapter.title}》审阅通过，待定稿`, {
        chapterId,
      });
      invalidate(chapter.work_id);
      return { ok: true, stage: 'draft' as const };
    }

    // 退回返修：保留正文与快照，只把阶段改为 rework，避免像旧逻辑那样清空草稿
    db.prepare(`INSERT INTO chapter_versions (chapter_id, label, content) VALUES (?, '退回返修前', ?)`).run(chapterId, content);
    db.prepare(`UPDATE chapters SET status = 'rework', updated_at = datetime('now','localtime') WHERE id = ?`).run(chapterId);
    db.prepare(
      `UPDATE chapter_assignments SET status = 'doing', reviewed_at = datetime('now','localtime'), updated_at = datetime('now','localtime')
        WHERE work_id = ? AND chapter_id = ?`
    ).run(chapter.work_id, chapterId);
    logActivity(chapter.work_id, u.id, 'chapter_review_rework', `第 ${chapter.idx} 章《${chapter.title}》退回返修`, { chapterId });
    invalidate(chapter.work_id);
    return { ok: true, stage: 'rework' as const };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '状态流转失败' };
  }
}

/** 已定稿章节重新修订：存档定稿快照，回到草稿状态继续编辑 */
export async function reopenChapterAction(chapterId: number) {
  try {
    const u = await user();
    const { db, chapter, work } = chapterFor(chapterId, u);
    if (chapter.status !== 'final') return { ok: false, error: '本章还未定稿，无需重新修订' };
    if (chapter.final) {
      db.prepare(`INSERT INTO chapter_versions (chapter_id, label, content) VALUES (?, '定稿快照 · 重新修订前', ?)`).run(
        chapterId,
        chapter.final
      );
    }
    // 定稿文本转为草稿继续修订，避免编辑器重载后回到更旧的草稿
    db.prepare(
      `UPDATE chapters SET draft = ?, word_count = ?, final = '', status = 'draft', updated_at = datetime('now','localtime') WHERE id = ?`
    ).run(chapter.final || chapter.draft || '', countWords(chapter.final || chapter.draft || ''), chapterId);
    logActivity(work.id, u.id, 'chapter_reopen', `第 ${chapter.idx} 章《${chapter.title}》重新修订`, { chapterId });
    invalidate(work.id);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '重新修订失败' };
  }
}

export async function restoreVersionAction(versionId: number) {
  try {
    const u = await user();
    const db = getDb();
    const version = db.prepare(`SELECT * FROM chapter_versions WHERE id = ?`).get(versionId) as
      | { chapter_id: number; content: string; label: string }
      | undefined;
    if (!version) return { ok: false, error: '版本不存在' };
    const { chapter, work } = chapterFor(version.chapter_id, u);
    if (chapter.status === 'final' && chapter.final) {
      // 已定稿章节恢复版本即视为开始修订：先存档定稿，再让恢复内容成为当前正文
      db.prepare(`INSERT INTO chapter_versions (chapter_id, label, content) VALUES (?, '定稿快照 · 恢复版本前', ?)`).run(
        chapter.id,
        chapter.final
      );
    }
    const wasFinal = chapter.status === 'final';
    db.prepare(
      `UPDATE chapters SET draft = ?, word_count = ?, final = ?, status = 'draft', updated_at = datetime('now','localtime') WHERE id = ?`
    ).run(version.content, countWords(version.content), wasFinal ? '' : chapter.final, chapter.id);
    db.prepare(`INSERT INTO chapter_versions (chapter_id, label, content) VALUES (?, ?, ?)`).run(
      chapter.id,
      `恢复自「${version.label}」`,
      version.content
    );
    invalidate(work.id);
    return { ok: true, content: version.content };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '恢复失败' };
  }
}

/** 读取某个版本的完整正文，用于版本对比与局部恢复 */
export async function getVersionContentAction(versionId: number) {
  try {
    const u = await user();
    const db = getDb();
    const version = db.prepare(`SELECT * FROM chapter_versions WHERE id = ?`).get(versionId) as
      | { chapter_id: number; content: string; label: string; created_at: string }
      | undefined;
    if (!version) return { ok: false, error: '版本不存在' };
    chapterFor(version.chapter_id, u);
    return { ok: true, content: version.content, label: version.label, created_at: version.created_at };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '读取版本失败' };
  }
}

/**
 * 读取单章正文。
 * 工作台的章节列表只带元数据（见 ChapterMeta），辅助写作等需要正文的地方按需调用。
 */
export async function getChapterContentAction(chapterId: number) {
  try {
    const u = await user();
    const db = getDb();
    const chapter = db.prepare(`SELECT * FROM chapters WHERE id = ?`).get(chapterId) as Chapter | undefined;
    if (!chapter) return { ok: false, error: '章节不存在' };
    if (!workRoleFor(chapter.work_id, u)) return { ok: false, error: '无权访问该作品' };
    return { ok: true, content: chapter.final || chapter.draft || '' };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '读取章节失败' };
  }
}

export async function generateSummaryAction(chapterId: number, modelId?: number | null) {
  try {
    const u = await user();
    const result = await summarizeChapter(u, chapterId, modelId);
    const workId = getDb().prepare(`SELECT work_id FROM chapters WHERE id = ?`).get(chapterId) as { work_id: number };
    revalidatePath(`/app/works/${workId.work_id}`);
    return {
      ok: true,
      summaryId: result.summaryId,
      parsed: result.parsed,
      meta: { cost: result.cost, model: result.modelLabel, via: result.via, cacheHit: result.cacheHit },
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '摘要生成失败' };
  }
}

export async function confirmSummaryAction(
  workId: number,
  chapterId: number,
  data: {
    core_event: string;
    character_changes: { name: string; state: string }[];
    /** 地点 / 物品 / 组织变化：定稿确认后写入 story_entities */
    entity_changes?: { type?: string; name: string; state?: string; note?: string }[];
    reveals: string[];
    foreshadowing_in: { title: string; content?: string; due_chapter?: number }[];
    foreshadowing_out: string[];
    time_span?: string;
  },
  /** 后台任务（无请求上下文）可显式传入操作者，避免依赖会话与 after() */
  actingUser?: User
) {
  try {
    const u = actingUser ?? (await user());
    assertWorkOwner(workId, u);
    const detached = !!actingUser;
    const db = getDb();
    const chapter = db.prepare(`SELECT * FROM chapters WHERE id = ? AND work_id = ?`).get(chapterId, workId) as Chapter;
    if (!chapter) return { ok: false, error: '章节不存在' };

    const existing = db.prepare(`SELECT id FROM summaries WHERE chapter_id = ?`).get(chapterId) as { id: number } | undefined;
    const values = [
      data.core_event,
      JSON.stringify(data.character_changes),
      JSON.stringify(data.entity_changes || []),
      JSON.stringify(data.reveals),
      JSON.stringify(data.foreshadowing_in),
      JSON.stringify(data.foreshadowing_out),
    ];
    if (existing) {
      db.prepare(
        `UPDATE summaries SET core_event = ?, character_changes = ?, entity_changes = ?, reveals = ?, foreshadowing_in = ?, foreshadowing_out = ?, confirmed = 1 WHERE id = ?`
      ).run(...values, existing.id);
    } else {
      db.prepare(
        `INSERT INTO summaries (work_id, chapter_id, core_event, character_changes, entity_changes, reveals, foreshadowing_in, foreshadowing_out, confirmed)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`
      ).run(workId, chapterId, ...values);
    }

    const timeSpan = data.time_span || `第 ${chapter.idx} 章内`;
    const timelineExisting = db.prepare(`SELECT id FROM timeline WHERE chapter_id = ?`).get(chapterId) as { id: number } | undefined;
    if (timelineExisting) {
      db.prepare(`UPDATE timeline SET chapter_idx = ?, event = ?, time_span = ? WHERE id = ?`).run(
        chapter.idx,
        data.core_event,
        timeSpan,
        timelineExisting.id
      );
    } else {
      db.prepare(`INSERT INTO timeline (work_id, chapter_id, chapter_idx, event, time_span) VALUES (?, ?, ?, ?, ?)`).run(
        workId,
        chapterId,
        chapter.idx,
        data.core_event,
        timeSpan
      );
    }

    // 人物：已存在的更新状态与最近出场章节；摘要里新出现的人物自动建档为龙套，不再静默丢弃
    const characterResult = applyCharacterChanges(workId, chapterId, chapter.idx, data.character_changes);
    // 地点 / 物品 / 组织：同一章重复确认只更新，不会灌重复档案
    const entityResult = applyEntityChanges(workId, chapter.idx, data.entity_changes || []);

    for (const title of data.foreshadowing_out) {
      if (!title.trim()) continue;
      db.prepare(`UPDATE foreshadowings SET status = 'resolved' WHERE work_id = ? AND title = ?`).run(workId, title.trim());
      db.prepare(`UPDATE chapters SET hook_status = 'resolved' WHERE id = ?`).run(chapterId);
    }

    for (const item of data.foreshadowing_in) {
      if (!item.title?.trim()) continue;
      const exists = db
        .prepare(`SELECT id FROM foreshadowings WHERE work_id = ? AND title = ?`)
        .get(workId, item.title.trim());
      if (!exists) {
        db.prepare(
          `INSERT INTO foreshadowings (work_id, title, content, planted_chapter, due_chapter, resolve_plan, status)
           VALUES (?, ?, ?, ?, ?, '', 'pending')`
        ).run(
          workId,
          item.title.trim(),
          item.content || `第 ${chapter.idx} 章埋下的新伏笔`,
          chapter.idx,
          item.due_chapter || chapter.idx + 4
        );
      }
    }

    // 揭示内容沉淀进事实台账：后续章节直接读台账，不再重读几百章摘要，也防 AI 改写已发生的事实
    const canonAdded = syncCanonFacts(workId);
    // 故事线推进：只把命中的「未开始」节点改为推进中，回收仍由用户确认
    const advancedNodes = advanceStorylineNodes(workId, chapter.idx);
    db.prepare(`UPDATE works SET updated_at = datetime('now','localtime') WHERE id = ?`).run(workId);
    logActivity(
      workId,
      u.id,
      'summary_confirm',
      `第 ${chapter.idx} 章摘要已确认并回写记忆库${
        characterResult.created ? `，新建 ${characterResult.created} 个人物档案` : ''
      }${entityResult.created + entityResult.updated ? `，更新 ${entityResult.created + entityResult.updated} 个地点/物品` : ''}${
        canonAdded ? `，新增 ${canonAdded} 条已坐实事实` : ''
      }${advancedNodes ? `，推进 ${advancedNodes} 个故事线节点` : ''}`,
      { chapterId }
    );
    if (!detached) {
      invalidate(workId);
      // 摘要确认后自动向前压缩：段落 → 卷 → 全书总纲，单次限流，失败保留待重试
      after(async () => {
        try {
          const r = await autoBuildPendingMemory(u, workId, null);
          if (r.built) {
            logActivity(
              workId,
              u.id,
              'long_memory',
              `确认摘要后自动压缩 ${r.built} 段记忆${r.bookRefreshed ? '，全书总纲已刷新' : ''}${r.failures.length ? `，${r.failures.length} 段失败待重试` : ''}`,
              { auto: true, cost: r.cost, remaining: r.remaining }
            );
            revalidatePath(`/app/works/${workId}`);
          }
        } catch (e) {
          console.error('[memory] 摘要确认后自动压缩失败', e);
        }
      });
    }
    return { ok: true, canonAdded };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '回写失败' };
  }
}

export async function runQuickCheckAction(chapterId: number) {
  try {
    const u = await user();
    const db = getDb();
    const chapter = db.prepare(`SELECT * FROM chapters WHERE id = ?`).get(chapterId) as Chapter | undefined;
    if (!chapter) throw new Error('章节不存在');
    const work = db.prepare(`SELECT * FROM works WHERE id = ?`).get(chapter.work_id) as Work | undefined;
    if (!work) throw new Error('作品不存在');
    // 预验只读，不限制只读成员
    if (!workRoleFor(chapter.work_id, u)) throw new Error('无权访问该作品');
    const content = chapter.final || chapter.draft;
    if (!content) return { ok: false, error: '本章还没有正文' };
    const items = fiveStandardCheck(work, chapter, content);
    return { ok: true, items };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '检查失败' };
  }
}

export async function polishAction(chapterId: number, content: string, modelId?: number | null) {
  try {
    const u = await user();
    const result = await polishChapterContent(u, chapterId, content, modelId);
    const workId = getDb().prepare(`SELECT work_id FROM chapters WHERE id = ?`).get(chapterId) as { work_id: number };
    revalidatePath(`/app/works/${workId.work_id}`);
    return {
      ok: true,
      original: result.original,
      polished: result.content,
      meta: { cost: result.cost, model: result.modelLabel, via: result.via },
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '润色失败' };
  }
}

export async function consistencyAction(workId: number, volumeId: number | null, modelId?: number | null) {
  try {
    const u = await user();
    const result = await runConsistency(u, workId, volumeId, modelId);
    revalidatePath(`/app/works/${workId}`);
    return {
      ok: true,
      reportId: result.reportId,
      aiIssues: result.aiIssues,
      chapters: result.chapters,
      content: result.content,
      meta: { cost: result.cost, model: result.modelLabel, via: result.via },
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '审查失败' };
  }
}

export async function chapterOutlineAction(chapterId: number, modelId?: number | null, requirement = '') {
  try {
    const u = await user();
    const result = await generateChapterOutlineAI(u, chapterId, modelId, requirement);
    const workId = getDb().prepare(`SELECT work_id FROM chapters WHERE id = ?`).get(chapterId) as { work_id: number };
    revalidatePath(`/app/works/${workId.work_id}`);
    return { ok: true, outline: result.content, meta: { cost: result.cost, model: result.modelLabel, via: result.via } };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '生成失败' };
  }
}

export async function volumeOutlineAction(
  workId: number,
  data: { title: string; start_state?: string; core_conflict?: string; end_state?: string; chapter_count?: number; requirement?: string },
  modelId?: number | null
) {
  try {
    const u = await user();
    const result = await generateVolumeOutlineAI(u, workId, data, modelId);
    revalidatePath(`/app/works/${workId}`);
    return { ok: true, content: result.content, meta: { cost: result.cost, model: result.modelLabel, via: result.via } };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '生成失败' };
  }
}

export async function summarizeDraftPreview(text: string) {
  return parseJSON<any>(text, {});
}
