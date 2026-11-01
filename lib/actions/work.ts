'use server';

import { revalidatePath } from 'next/cache';
import { getDb } from '../db';
import { assertWorkManager, assertWorkOwner, getCurrentUser } from '../auth';
import { logActivity } from '../activity';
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
  data: { id?: number; title: string; start_state?: string; core_conflict?: string; end_state?: string }
) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    const db = getDb();
    let volumeId = data.id || 0;
    if (data.id) {
      db.prepare(`UPDATE volumes SET title = ?, start_state = ?, core_conflict = ?, end_state = ? WHERE id = ? AND work_id = ?`).run(
        data.title,
        data.start_state || '',
        data.core_conflict || '',
        data.end_state || '',
        data.id,
        workId
      );
    } else {
      const max = db.prepare(`SELECT MAX(idx) as m FROM volumes WHERE work_id = ?`).get(workId) as { m: number | null };
      volumeId = Number(
        db
          .prepare(`INSERT INTO volumes (work_id, idx, title, start_state, core_conflict, end_state) VALUES (?, ?, ?, ?, ?, ?)`)
          .run(workId, (max.m ?? 0) + 1, data.title || '新卷', data.start_state || '', data.core_conflict || '', data.end_state || '')
          .lastInsertRowid
      );
    }
    touch(workId);
    return { ok: true, id: volumeId };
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
  }
) {
  try {
    const u = await user();
    const db = getDb();
    const ch = db.prepare(`SELECT * FROM chapters WHERE id = ?`).get(chapterId) as { work_id: number } | undefined;
    if (!ch) return { ok: false, error: '章节不存在' };
    assertWorkOwner(ch.work_id, u);
    const fields = ['title', 'task_card', 'task_type', 'rhythm', 'hook_type', 'hook_due_idx', 'hook_status', 'outline'];
    for (const k of fields) {
      const v = (data as any)[k];
      if (v !== undefined) db.prepare(`UPDATE chapters SET ${k} = ? WHERE id = ?`).run(v, chapterId);
    }
    db.prepare(`UPDATE chapters SET updated_at = datetime('now','localtime') WHERE id = ?`).run(chapterId);
    touch(ch.work_id);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '保存失败' };
  }
}

export async function deleteChapter(chapterId: number) {
  try {
    const u = await user();
    const db = getDb();
    const ch = db.prepare(`SELECT * FROM chapters WHERE id = ?`).get(chapterId) as { work_id: number } | undefined;
    if (!ch) return { ok: false, error: '章节不存在' };
    assertWorkManager(ch.work_id, u);
    db.prepare(`DELETE FROM chapters WHERE id = ?`).run(chapterId);
    touch(ch.work_id);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '删除失败' };
  }
}
