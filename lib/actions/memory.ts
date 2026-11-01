'use server';

import { revalidatePath } from 'next/cache';
import { getDb } from '../db';
import { assertWorkOwner, getCurrentUser } from '../auth';
import { logActivity } from '../activity';
import { queueMemoryCandidates } from '../memory-extract';
import { parseJSON } from '../utils';
import type { Chapter, MemoryCandidate } from '../types';

async function user() {
  const u = await getCurrentUser();
  if (!u) throw new Error('请先登录');
  return u;
}

function invalidate(workId: number) {
  revalidatePath(`/app/works/${workId}`);
}

export async function addTimelineEntry(workId: number, data: { chapter_idx: number; event: string; time_span?: string; chapter_id?: number }) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    if (!data.event.trim()) return { ok: false, error: '请填写事件' };
    getDb()
      .prepare(`INSERT INTO timeline (work_id, chapter_id, chapter_idx, event, time_span) VALUES (?, ?, ?, ?, ?)`)
      .run(workId, data.chapter_id ?? null, data.chapter_idx || 1, data.event.trim(), data.time_span || '');
    invalidate(workId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '保存失败' };
  }
}

export async function deleteTimelineEntry(workId: number, id: number) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    getDb().prepare(`DELETE FROM timeline WHERE id = ? AND work_id = ?`).run(id, workId);
    invalidate(workId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '删除失败' };
  }
}

export async function saveForeshadowing(
  workId: number,
  data: {
    id?: number;
    title: string;
    content?: string;
    planted_chapter?: number;
    due_chapter?: number;
    resolve_plan?: string;
    status?: string;
  }
) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    if (!data.title.trim()) return { ok: false, error: '请填写伏笔名称' };
    const db = getDb();
    if (data.id) {
      db.prepare(
        `UPDATE foreshadowings SET title = ?, content = ?, planted_chapter = ?, due_chapter = ?, resolve_plan = ?, status = ? WHERE id = ? AND work_id = ?`
      ).run(
        data.title.trim(),
        data.content || '',
        data.planted_chapter || 1,
        data.due_chapter || 1,
        data.resolve_plan || '',
        data.status || 'pending',
        data.id,
        workId
      );
    } else {
      db.prepare(
        `INSERT INTO foreshadowings (work_id, title, content, planted_chapter, due_chapter, resolve_plan, status)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(
        workId,
        data.title.trim(),
        data.content || '',
        data.planted_chapter || 1,
        data.due_chapter || 1,
        data.resolve_plan || '',
        data.status || 'pending'
      );
    }
    invalidate(workId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '保存失败' };
  }
}

export async function setForeshadowingStatus(workId: number, id: number, status: string) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    getDb().prepare(`UPDATE foreshadowings SET status = ? WHERE id = ? AND work_id = ?`).run(status, id, workId);
    invalidate(workId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '更新失败' };
  }
}

export async function deleteForeshadowing(workId: number, id: number) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    getDb().prepare(`DELETE FROM foreshadowings WHERE id = ? AND work_id = ?`).run(id, workId);
    invalidate(workId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '删除失败' };
  }
}

/** 重新扫描作品的定稿章节，补跑记忆抽取 */
export async function runMemoryExtractionAction(workId: number) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    const db = getDb();
    const chapters = db
      .prepare(`SELECT * FROM chapters WHERE work_id = ? AND (final <> '' OR draft <> '') ORDER BY idx`)
      .all(workId) as Chapter[];
    let total = 0;
    for (const chapter of chapters) {
      const content = chapter.final || chapter.draft;
      total += queueMemoryCandidates(workId, chapter, content);
    }
    invalidate(workId);
    return { ok: true, total };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '抽取失败' };
  }
}

/** 采纳一条自动抽取候选，写入对应记忆表 */
export async function acceptMemoryCandidate(workId: number, id: number) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    const db = getDb();
    const candidate = db
      .prepare(`SELECT * FROM memory_candidates WHERE id = ? AND work_id = ? AND status = 'pending'`)
      .get(id, workId) as MemoryCandidate | undefined;
    if (!candidate) return { ok: false, error: '候选不存在或已处理' };
    const payload = parseJSON<Record<string, any>>(candidate.payload, {});
    const chapter = candidate.chapter_id
      ? (db.prepare(`SELECT idx FROM chapters WHERE id = ?`).get(candidate.chapter_id) as { idx: number } | undefined)
      : undefined;
    if (candidate.kind === 'character') {
      const exists = db.prepare(`SELECT id FROM characters WHERE work_id = ? AND name = ?`).get(workId, candidate.name);
      if (exists) {
        db.prepare(`UPDATE memory_candidates SET status = 'ignored' WHERE id = ?`).run(id);
        return { ok: false, error: '人物卡里已经有同名角色，已跳过' };
      }
      db.prepare(
        `INSERT INTO characters (work_id, name, tier, archetype, profile, locked_fields, current_state, first_chapter)
         VALUES (?, ?, ?, ?, ?, '[]', ?, ?)`
      ).run(
        workId,
        candidate.name,
        payload.tier || 'support',
        payload.archetype || '',
        JSON.stringify(payload.profile || {}),
        payload.current_state || '',
        chapter?.idx ?? 1
      );
    } else if (candidate.kind === 'rule') {
      db.prepare(
        `INSERT INTO world_rules (work_id, category, content, rule_type, referenced) VALUES (?, ?, ?, ?, 0)`
      ).run(workId, payload.category || '其他', candidate.content, payload.rule_type || 'fixed');
    } else {
      const exists = db.prepare(`SELECT id FROM foreshadowings WHERE work_id = ? AND title = ?`).get(workId, candidate.name);
      if (!exists) {
        db.prepare(
          `INSERT INTO foreshadowings (work_id, title, content, planted_chapter, due_chapter, resolve_plan, status)
           VALUES (?, ?, ?, ?, ?, ?, 'pending')`
        ).run(
          workId,
          candidate.name,
          candidate.content,
          payload.planted_chapter || chapter?.idx || 1,
          payload.due_chapter || (chapter?.idx ?? 1) + 4,
          payload.resolve_plan || ''
        );
      }
    }
    db.prepare(`UPDATE memory_candidates SET status = 'accepted' WHERE id = ?`).run(id);
    logActivity(workId, u.id, 'memory_accept', `采纳${candidate.kind === 'character' ? '人物' : candidate.kind === 'rule' ? '规则' : '伏笔'}「${candidate.name}」`, {
      candidateId: id,
    });
    invalidate(workId);
    return { ok: true, kind: candidate.kind };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '采纳失败' };
  }
}

export async function ignoreMemoryCandidate(workId: number, id: number) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    getDb().prepare(`UPDATE memory_candidates SET status = 'ignored' WHERE id = ? AND work_id = ?`).run(id, workId);
    invalidate(workId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '忽略失败' };
  }
}
