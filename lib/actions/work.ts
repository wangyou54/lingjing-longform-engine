'use server';

import { revalidatePath } from 'next/cache';
import { getDb } from '../db';
import { assertWorkManager, assertWorkOwner, getCurrentUser } from '../auth';
import { logActivity } from '../activity';
import { pruneChapterTrash } from '../chapter-trash';
import {
  buildOutlineReviewIssues,
  computeChapterImpact,
  computeVolumeImpact,
  loadOutlineImpactContext,
  CHAPTER_TEXT_FIELDS,
  VOLUME_TEXT_FIELDS,
} from '../outline-impact';
import type { ChapterSnapshot, OutlineImpact, VolumeSnapshot } from '../outline-impact';
import type { Work } from '../types';

async function user() {
  const u = await getCurrentUser();
  if (!u) throw new Error('请先登录');
  return u;
}

function touch(workId: number) {
  getDb().prepare(`UPDATE works SET updated_at = datetime('now','localtime') WHERE id = ?`).run(workId);
  revalidatePath(`/app/works/${workId}`);
  revalidatePath('/app');
}

/** 卷纲快照：只取参与影响判断的文本字段 */
function toVolumeSnapshot(row: Record<string, unknown>): VolumeSnapshot {
  const str = (key: string) => String(row[key] ?? '');
  return {
    id: Number(row.id) || 0,
    idx: Number(row.idx) || 0,
    title: str('title'),
    start_state: str('start_state'),
    core_conflict: str('core_conflict'),
    end_state: str('end_state'),
    main_events: str('main_events'),
    key_characters: str('key_characters'),
    hook: str('hook'),
  };
}

/** 把表单补丁合到改动前的快照上，得到「保存后」的样子 */
function mergeVolumeSnapshot(before: VolumeSnapshot, patch: Record<string, unknown>): VolumeSnapshot {
  const pick = (key: string) => (patch[key] !== undefined ? String(patch[key] ?? '') : String(before[key as keyof VolumeSnapshot] ?? ''));
  const merged = { ...before };
  for (const key of VOLUME_TEXT_FIELDS) merged[key] = pick(key);
  return merged;
}

function toChapterSnapshot(row: Record<string, unknown>): ChapterSnapshot {
  const str = (key: string) => String(row[key] ?? '');
  return {
    id: Number(row.id) || 0,
    volume_id: Number(row.volume_id) || 0,
    idx: Number(row.idx) || 0,
    title: str('title'),
    task_card: str('task_card'),
    outline: str('outline'),
    word_count: Number(row.word_count) || 0,
    status: str('status'),
    has_body: Number(row.has_body) || 0,
  };
}

function mergeChapterSnapshot(before: ChapterSnapshot, patch: Record<string, unknown>): ChapterSnapshot {
  const merged = { ...before };
  for (const key of CHAPTER_TEXT_FIELDS) {
    if (patch[key] !== undefined) merged[key] = String(patch[key] ?? '');
  }
  return merged;
}

/**
 * 把「存并标记需复查」写成质量台账的一条记录。
 * 用独立 run（scope=outline_change），不参与质量检查的取代逻辑，避免把人工检查结果顶掉。
 */
function saveOutlineReview(workId: number, impact: OutlineImpact, label: string): number {
  const issues = buildOutlineReviewIssues(impact, label);
  if (!issues.length) return 0;
  const db = getDb();
  const runId = Number(
    db
      .prepare(
        `INSERT INTO quality_runs (work_id, chapter_id, scope, status, summary)
         VALUES (?, NULL, 'outline_change', 'done', ?)`
      )
      .run(
        workId,
        JSON.stringify({
          note: label,
          count: issues.length,
          auto: true,
          impact: impact.text,
          savedAt: new Date().toISOString(),
        })
      ).lastInsertRowid
  );
  const ins = db.prepare(
    `INSERT INTO quality_issues (run_id, work_id, chapter_id, category, severity, title, detail, evidence, position, suggestion)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  db.transaction(() => {
    for (const issue of issues) {
      ins.run(
        runId,
        workId,
        issue.chapterId ?? null,
        issue.category,
        issue.severity,
        issue.title,
        issue.detail,
        issue.evidence,
        issue.position,
        issue.suggestion
      );
    }
  })();
  return issues.length;
}

/** 保存前的只读影响预览：比较当前库里的卷纲与表单，不写任何数据 */
export async function previewVolumeImpactAction(
  workId: number,
  volumeId: number,
  patch: {
    title?: string;
    start_state?: string;
    core_conflict?: string;
    end_state?: string;
    main_events?: string;
    key_characters?: string;
    hook?: string;
  }
) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    const row = getDb().prepare(`SELECT * FROM volumes WHERE id = ? AND work_id = ?`).get(volumeId, workId) as
      | Record<string, unknown>
      | undefined;
    if (!row) return { ok: false as const, error: '卷不存在' };
    const before = toVolumeSnapshot(row);
    const impact = computeVolumeImpact(before, mergeVolumeSnapshot(before, patch), loadOutlineImpactContext(workId));
    return { ok: true as const, impact };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : '计算影响失败' };
  }
}

/** 保存前的只读影响预览：章节任务卡 / 细纲改动 */
export async function previewChapterImpactAction(
  chapterId: number,
  patch: { title?: string; task_card?: string; outline?: string }
) {
  try {
    const u = await user();
    const db = getDb();
    const row = db.prepare(`SELECT * FROM chapters WHERE id = ?`).get(chapterId) as Record<string, unknown> | undefined;
    if (!row) return { ok: false as const, error: '章节不存在' };
    const workId = Number(row.work_id) || 0;
    assertWorkOwner(workId, u);
    const before = toChapterSnapshot(row);
    const impact = computeChapterImpact(before, mergeChapterSnapshot(before, patch), loadOutlineImpactContext(workId));
    return { ok: true as const, impact };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : '计算影响失败' };
  }
}

const CN_NUM = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];

export async function createWork(input: {
  title: string;
  genre: string;
  synopsis: string;
  reader_profile?: string;
  platform?: string;
  total_words?: number;
  chapter_words?: number;
  pov?: string;
  tone?: string;
  cover_style?: string;
  locked_model?: string | null;
}) {
  try {
    const u = await user();
    if (!input.title.trim()) return { ok: false, error: '请填写书名' };
    const db = getDb();
    const id = Number(
      db
        .prepare(
          `INSERT INTO works (user_id, title, genre, synopsis, reader_profile, platform, total_words, chapter_words, pov, tone, cover_style, locked_model)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          u.id,
          input.title.trim(),
          input.genre || '玄幻',
          input.synopsis || '',
          input.reader_profile || '',
          input.platform || '起点中文网',
          Math.min(3000000, Math.max(10000, Math.round(Number(input.total_words) || 600000))),
          Math.min(12000, Math.max(800, Math.round(Number(input.chapter_words) || 3000))),
          input.pov || '第三人称限知',
          input.tone || '冷峻克制',
          input.cover_style || 'mist',
          input.locked_model || null
        ).lastInsertRowid
    );
    db.prepare(`INSERT INTO mainlines (work_id) VALUES (?)`).run(id);
    const volId = Number(
      db
        .prepare(`INSERT INTO volumes (work_id, idx, title) VALUES (?, 1, '卷一')`)
        .run(id).lastInsertRowid
    );
    for (let i = 1; i <= 4; i++) {
      db.prepare(
        `INSERT INTO chapters (work_id, volume_id, idx, title, task_card, hook_type, hook_due_idx)
         VALUES (?, ?, ?, ?, '', '悬念', ?)`
      ).run(id, volId, i, `第${CN_NUM[i] ?? i}章 未命名`, i + 2);
    }
    db.prepare(`INSERT INTO departments (work_id, name, duty, agent_count, input_spec, output_spec, sort, icon) VALUES (?, '秘书部', '统筹任务与进度', 1, '作者指令', '任务卡', 0, 'sparkles')`).run(id);
    db.prepare(`INSERT INTO departments (work_id, name, duty, agent_count, input_spec, output_spec, sort, icon) VALUES (?, '编辑部', '拆解大纲 · 创作正文', 3, '任务卡 + 记忆片段', '章节初稿', 1, 'pen')`).run(id);
    db.prepare(`INSERT INTO departments (work_id, name, duty, agent_count, input_spec, output_spec, sort, icon) VALUES (?, '审校部', '检验人物与情节', 2, '初稿 + 人物卡', '审校意见', 2, 'search')`).run(id);
    db.prepare(`INSERT INTO departments (work_id, name, duty, agent_count, input_spec, output_spec, sort, icon) VALUES (?, '质控部', '检查逻辑 · 修复冲突', 2, '审校意见 + 伏笔', '待修订清单', 3, 'wrench')`).run(id);
    revalidatePath('/app');
    logActivity(id, u.id, 'work_create', `新建作品《${input.title.trim()}》`, { workId: id });
    return { ok: true, id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '创建失败' };
  }
}

export async function updateWork(workId: number, patch: Partial<Work>) {
  try {
    const u = await user();
    assertWorkManager(workId, u);
    const allowed: (keyof Work)[] = [
      'title',
      'genre',
      'synopsis',
      'reader_profile',
      'platform',
      'total_words',
      'chapter_words',
      'pov',
      'tone',
      'cover_style',
      'locked_model',
      'status',
    ];
    const db = getDb();
    for (const key of allowed) {
      if (patch[key] !== undefined) {
        let value = patch[key] as any;
        if (key === 'total_words') value = Math.min(3000000, Math.max(10000, Math.round(Number(value) || 300000)));
        if (key === 'chapter_words') value = Math.min(12000, Math.max(800, Math.round(Number(value) || 3000)));
        db.prepare(`UPDATE works SET ${key} = ? WHERE id = ?`).run(value, workId);
      }
    }
    logActivity(workId, u.id, 'work_update', '更新作品设置', { keys: Object.keys(patch) });
    touch(workId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '保存失败' };
  }
}

/** 移入回收站：保留全部章节与记忆库，可随时恢复 */
export async function deleteWork(workId: number) {
  try {
    const u = await user();
    assertWorkManager(workId, u);
    getDb()
      .prepare(`UPDATE works SET status = 'archived', updated_at = datetime('now','localtime') WHERE id = ?`)
      .run(workId);
    revalidatePath('/app');
    revalidatePath('/app/archive');
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '移入回收站失败' };
  }
}

/** 从回收站恢复为连载中 */
export async function restoreWork(workId: number) {
  try {
    const u = await user();
    assertWorkManager(workId, u);
    getDb()
      .prepare(`UPDATE works SET status = 'writing', updated_at = datetime('now','localtime') WHERE id = ?`)
      .run(workId);
    revalidatePath('/app');
    revalidatePath('/app/archive');
    revalidatePath(`/app/works/${workId}`);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '恢复失败' };
  }
}

/** 彻底删除：不可恢复，连同章节、记忆库与调用记录 */
export async function purgeWork(workId: number) {
  try {
    const u = await user();
    assertWorkManager(workId, u);
    getDb().prepare(`DELETE FROM works WHERE id = ?`).run(workId);
    revalidatePath('/app');
    revalidatePath('/app/archive');
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '彻底删除失败' };
  }
}

export async function saveOutlineMainline(workId: number, data: Record<string, string>) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    const db = getDb();
    const exists = db.prepare(`SELECT id FROM mainlines WHERE work_id = ?`).get(workId);
    if (exists) {
      for (const [k, v] of Object.entries(data)) {
        if (['motivation', 'obstacle', 'goal', 'cost', 'growth', 'act1', 'act2', 'act3'].includes(k)) {
          db.prepare(`UPDATE mainlines SET ${k} = ? WHERE work_id = ?`).run(v, workId);
        }
      }
      db.prepare(`UPDATE mainlines SET updated_at = datetime('now','localtime') WHERE work_id = ?`).run(workId);
    } else {
      db.prepare(
        `INSERT INTO mainlines (work_id, motivation, obstacle, goal, cost, growth, act1, act2, act3) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        workId,
        data.motivation || '',
        data.obstacle || '',
        data.goal || '',
        data.cost || '',
        data.growth || '',
        data.act1 || '',
        data.act2 || '',
        data.act3 || ''
      );
    }
    touch(workId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '保存失败' };
  }
}

export async function saveVolume(
  workId: number,
  data: {
    id?: number;
    title: string;
    start_state?: string;
    core_conflict?: string;
    end_state?: string;
    main_events?: string;
    key_characters?: string;
    hook?: string;
    target_words?: number;
  },
  /** markReview：保存同时把本次改动的影响记入质量台账（需复查） */
  options?: { markReview?: boolean }
) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    const db = getDb();
    const targetWords = Math.max(0, Math.round(Number(data.target_words) || 0));
    let volumeId = data.id || 0;
    let reviewed = 0;
    if (data.id) {
      const row = db.prepare(`SELECT * FROM volumes WHERE id = ? AND work_id = ?`).get(data.id, workId) as
        | Record<string, unknown>
        | undefined;
      if (!row) return { ok: false, error: '卷不存在' };
      // 影响判断必须用「改动前」的数据，所以先算再写
      let impact: OutlineImpact | null = null;
      if (options?.markReview) {
        const before = toVolumeSnapshot(row);
        impact = computeVolumeImpact(before, mergeVolumeSnapshot(before, data), loadOutlineImpactContext(workId));
      }
      db.prepare(
        `UPDATE volumes SET title = ?, start_state = ?, core_conflict = ?, end_state = ?, main_events = ?, key_characters = ?, hook = ?, target_words = ? WHERE id = ? AND work_id = ?`
      ).run(
        data.title,
        data.start_state || '',
        data.core_conflict || '',
        data.end_state || '',
        data.main_events || '',
        data.key_characters || '',
        data.hook || '',
        targetWords,
        data.id,
        workId
      );
      if (impact?.hasImpact) {
        reviewed = saveOutlineReview(workId, impact, `卷「${data.title || impact.target}」大纲变更`);
      }
    } else {
      const max = db.prepare(`SELECT MAX(idx) as m FROM volumes WHERE work_id = ?`).get(workId) as { m: number | null };
      volumeId = Number(
        db
          .prepare(
            `INSERT INTO volumes (work_id, idx, title, start_state, core_conflict, end_state, main_events, key_characters, hook, target_words)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            workId,
            (max.m ?? 0) + 1,
            data.title || '新卷',
            data.start_state || '',
            data.core_conflict || '',
            data.end_state || '',
            data.main_events || '',
            data.key_characters || '',
            data.hook || '',
            targetWords
          ).lastInsertRowid
      );
    }
    touch(workId);
    return { ok: true, id: volumeId, reviewed };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '保存失败' };
  }
}

export async function appendChapters(workId: number, volumeId: number, count: number) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    const db = getDb();
    const max = db.prepare(`SELECT MAX(idx) as m FROM chapters WHERE work_id = ?`).get(workId) as { m: number | null };
    let idx = (max.m ?? 0) + 1;
    const created: number[] = [];
    for (let i = 0; i < Math.min(30, Math.max(1, count)); i++) {
      const id = Number(
        db
          .prepare(
            `INSERT INTO chapters (work_id, volume_id, idx, title, task_card, hook_type, hook_due_idx)
             VALUES (?, ?, ?, ?, '', '悬念', ?)`
          )
          .run(workId, volumeId, idx, `第 ${idx} 章 未命名`, idx + 2).lastInsertRowid
      );
      created.push(id);
      idx++;
    }
    touch(workId);
    return { ok: true, created };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '添加失败' };
  }
}

export async function saveChapterMeta(
  chapterId: number,
  data: {
    title?: string;
    task_card?: string;
    task_type?: string;
    rhythm?: string;
    hook_type?: string;
    hook_due_idx?: number;
    hook_status?: string;
    outline?: string;
  },
  /** markReview：保存同时把本次改动的影响记入质量台账（需复查） */
  options?: { markReview?: boolean }
) {
  try {
    const u = await user();
    const db = getDb();
    const row = db.prepare(`SELECT * FROM chapters WHERE id = ?`).get(chapterId) as Record<string, unknown> | undefined;
    if (!row) return { ok: false, error: '章节不存在' };
    const workId = Number(row.work_id) || 0;
    assertWorkOwner(workId, u);
    let reviewed = 0;
    let impact: OutlineImpact | null = null;
    if (options?.markReview) {
      // has_body 需要派生，单查一次，避免依赖列表数据
      const body = db
        .prepare(
          `SELECT CASE WHEN TRIM(COALESCE(final, '')) <> '' OR TRIM(COALESCE(draft, '')) <> '' THEN 1 ELSE 0 END AS has_body
           FROM chapters WHERE id = ?`
        )
        .get(chapterId) as { has_body: number } | undefined;
      const before = toChapterSnapshot({ ...row, has_body: body?.has_body ?? 0 });
      impact = computeChapterImpact(before, mergeChapterSnapshot(before, data), loadOutlineImpactContext(workId));
    }
    const fields = ['title', 'task_card', 'task_type', 'rhythm', 'hook_type', 'hook_due_idx', 'hook_status', 'outline'];
    for (const k of fields) {
      const v = (data as Record<string, unknown>)[k];
      if (v !== undefined) db.prepare(`UPDATE chapters SET ${k} = ? WHERE id = ?`).run(v, chapterId);
    }
    db.prepare(`UPDATE chapters SET updated_at = datetime('now','localtime') WHERE id = ?`).run(chapterId);
    if (impact?.hasImpact) {
      const idx = Number(row.idx) || 0;
      const title = String(data.title ?? row.title ?? '');
      reviewed = saveOutlineReview(workId, impact, `第 ${idx} 章《${title}》大纲变更`);
    }
    touch(workId);
    return { ok: true, reviewed };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '保存失败' };
  }
}

/**
 * 删除章节：先完整快照正文、版本、摘要、指派与记忆候选，再删除章节。
 * chapter_versions / summaries 等仍会随 FK 级联清理，但数据已保存在 chapter_trash，可恢复。
 */
export async function deleteChapter(chapterId: number) {
  try {
    const u = await user();
    const db = getDb();
    const ch = db.prepare(`SELECT * FROM chapters WHERE id = ?`).get(chapterId) as
      | { id: number; work_id: number; idx: number; title: string }
      | undefined;
    if (!ch) return { ok: false, error: '章节不存在' };
    assertWorkManager(ch.work_id, u);

    const trashId = db.transaction(() => {
      const chapter = db.prepare(`SELECT * FROM chapters WHERE id = ?`).get(chapterId);
      const versions = db.prepare(`SELECT * FROM chapter_versions WHERE chapter_id = ? ORDER BY id`).all(chapterId);
      const summaries = db.prepare(`SELECT * FROM summaries WHERE chapter_id = ?`).all(chapterId);
      const assignments = db.prepare(`SELECT * FROM chapter_assignments WHERE chapter_id = ?`).all(chapterId);
      const candidates = db.prepare(`SELECT * FROM memory_candidates WHERE chapter_id = ?`).all(chapterId);
      const payload = JSON.stringify({ chapter, versions, summaries, assignments, candidates });
      const info = db
        .prepare(
          `INSERT INTO chapter_trash (work_id, chapter_id, chapter_idx, title, payload, deleted_by)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(ch.work_id, chapterId, ch.idx, ch.title, payload, u.id);
      db.prepare(`DELETE FROM chapters WHERE id = ?`).run(chapterId);
      return Number(info.lastInsertRowid);
    })();

    // 快照会随删除累积：每次删除后按「每作品 20 条 / 30 天」清理一次
    pruneChapterTrash(ch.work_id);

    logActivity(ch.work_id, u.id, 'chapter_delete', `删除第 ${ch.idx} 章《${ch.title}》，正文/版本/摘要已快照到回收站 #${trashId}`, {
      chapterId,
      trashId,
      idx: ch.idx,
    });
    touch(ch.work_id);
    return { ok: true, trashId };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '删除失败' };
  }
}

/** 从删除快照恢复章节；正文、版本、摘要、指派、记忆候选一并回到库里 */
export async function restoreChapterFromTrash(trashId: number) {
  try {
    const u = await user();
    const db = getDb();
    const row = db.prepare(`SELECT * FROM chapter_trash WHERE id = ?`).get(trashId) as
      | { work_id: number; chapter_id: number; payload: string; restored_at: string | null }
      | undefined;
    if (!row) return { ok: false, error: '回收站记录不存在' };
    assertWorkManager(row.work_id, u);
    if (row.restored_at) return { ok: false, error: '这一章已经恢复过' };

    const payload = JSON.parse(row.payload) as {
      chapter?: Record<string, unknown>;
      versions?: Record<string, unknown>[];
      summaries?: Record<string, unknown>[];
      assignments?: Record<string, unknown>[];
      candidates?: Record<string, unknown>[];
    };
    if (!payload.chapter) return { ok: false, error: '快照内容缺失' };

    db.transaction(() => {
      const insert = (table: string, obj: Record<string, unknown>) => {
        const keys = Object.keys(obj);
        if (!keys.length) return;
        db.prepare(
          `INSERT OR IGNORE INTO ${table} (${keys.map((k) => `"${k}"`).join(',')}) VALUES (${keys.map(() => '?').join(',')})`
        ).run(...keys.map((k) => obj[k]));
      };
      insert('chapters', payload.chapter!);
      for (const v of payload.versions ?? []) insert('chapter_versions', v);
      for (const s of payload.summaries ?? []) insert('summaries', s);
      for (const a of payload.assignments ?? []) insert('chapter_assignments', a);
      for (const c of payload.candidates ?? []) insert('memory_candidates', c);
      db.prepare(`UPDATE chapter_trash SET restored_at = datetime('now','localtime') WHERE id = ?`).run(trashId);
    })();

    logActivity(row.work_id, u.id, 'chapter_delete', `从回收站 #${trashId} 恢复章节`, { trashId, chapterId: row.chapter_id });
    touch(row.work_id);
    revalidatePath('/app/archive');
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '恢复失败' };
  }
}

/** 彻底删除回收站条目：连同快照里的正文/版本/摘要一起销毁，不可恢复 */
export async function purgeChapterTrash(trashId: number) {
  try {
    const u = await user();
    const db = getDb();
    const row = db.prepare(`SELECT * FROM chapter_trash WHERE id = ?`).get(trashId) as
      | { work_id: number; chapter_idx: number; title: string }
      | undefined;
    if (!row) return { ok: false, error: '回收站记录不存在' };
    assertWorkManager(row.work_id, u);
    db.prepare(`DELETE FROM chapter_trash WHERE id = ?`).run(trashId);
    logActivity(row.work_id, u.id, 'chapter_delete', `彻底删除回收站快照 #${trashId}（第 ${row.chapter_idx} 章《${row.title}》）`, {
      trashId,
    });
    revalidatePath('/app/archive');
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '删除失败' };
  }
}
