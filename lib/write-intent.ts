import { getDb } from './db';

/**
 * 写入意图（WriteIntent，方案 6.43.4 / 6.43.8）。
 * AI 内容落盘前记录「写哪里、原值是什么」，撤销时只恢复该次写入的目标。
 * 与章节版本（chapter_versions）互补：版本适合长周期回滚，WriteIntent 适合「刚采纳错了马上撤」。
 */
export type WriteIntentKind = 'rule_add' | 'character_update' | 'chapter_task' | 'chapter_body' | 'outline_node';

export interface WriteIntent {
  id: number;
  work_id: number;
  user_id: number;
  source: string;
  kind: WriteIntentKind;
  target_type: string;
  target_id: number | null;
  target_label: string;
  before_snapshot: string;
  after_snapshot: string;
  meta: string;
  status: 'applied' | 'rolled_back';
  created_at: string;
  rolled_back_at: string | null;
  rolled_back_by: number | null;
}

export function recordWriteIntent(input: {
  workId: number;
  userId: number;
  source?: string;
  kind: WriteIntentKind;
  targetType: string;
  targetId?: number | null;
  targetLabel?: string;
  before: string;
  after: string;
  meta?: Record<string, unknown>;
}): number {
  const info = getDb()
    .prepare(
      `INSERT INTO write_intents (work_id, user_id, source, kind, target_type, target_id, target_label,
              before_snapshot, after_snapshot, meta)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      input.workId,
      input.userId,
      input.source || 'chat',
      input.kind,
      input.targetType,
      input.targetId ?? null,
      (input.targetLabel || '').slice(0, 120),
      input.before,
      input.after,
      JSON.stringify(input.meta || {})
    );
  return Number(info.lastInsertRowid);
}

export function listWriteIntents(workId: number, limit = 12): WriteIntent[] {
  return getDb()
    .prepare(`SELECT * FROM write_intents WHERE work_id = ? ORDER BY id DESC LIMIT ?`)
    .all(workId, limit) as WriteIntent[];
}

/**
 * 撤销一次写入：只恢复该次写入涉及的字段。
 * - rule_add：删除当次新增的规则行；
 * - character_update：恢复人物档案 / 当前状态；
 * - chapter_task：恢复任务卡；
 * - chapter_body：恢复正文草稿（定稿章不允许撤销，需走版本回滚）。
 */
export function rollbackWriteIntent(workId: number, id: number, userId: number): { ok: boolean; error?: string } {
  const db = getDb();
  const row = db.prepare(`SELECT * FROM write_intents WHERE id = ? AND work_id = ?`).get(id, workId) as
    | WriteIntent
    | undefined;
  if (!row) return { ok: false, error: '写入记录不存在' };
  if (row.status === 'rolled_back') return { ok: false, error: '这次写入已经撤销过' };
  const before = (() => {
    try {
      return JSON.parse(row.before_snapshot || '{}') as Record<string, any>;
    } catch {
      return {} as Record<string, any>;
    }
  })();

  if (row.kind === 'rule_add') {
    if (row.target_id) db.prepare(`DELETE FROM world_rules WHERE id = ? AND work_id = ?`).run(row.target_id, workId);
  } else if (row.kind === 'character_update') {
    if (!row.target_id) return { ok: false, error: '记录缺少目标人物' };
    const ch = db.prepare(`SELECT id FROM characters WHERE id = ? AND work_id = ?`).get(row.target_id, workId);
    if (!ch) return { ok: false, error: '目标人物已不存在' };
    // profile 可能是对象或已序列化字符串，两种都要还原成 TEXT
    const profile = typeof before.profile === 'string' ? before.profile : JSON.stringify(before.profile ?? {});
    db.prepare(
      `UPDATE characters SET profile = ?, current_state = ?, updated_at = datetime('now','localtime') WHERE id = ?`
    ).run(profile, String(before.current_state ?? ''), row.target_id);
  } else if (row.kind === 'chapter_task') {
    if (!row.target_id) return { ok: false, error: '记录缺少目标章节' };
    const ch = db.prepare(`SELECT id FROM chapters WHERE id = ? AND work_id = ?`).get(row.target_id, workId);
    if (!ch) return { ok: false, error: '目标章节已不存在' };
    db.prepare(`UPDATE chapters SET task_card = ?, updated_at = datetime('now','localtime') WHERE id = ?`).run(
      String(before.task_card ?? ''),
      row.target_id
    );
  } else if (row.kind === 'chapter_body') {
    if (!row.target_id) return { ok: false, error: '记录缺少目标章节' };
    const ch = db.prepare(`SELECT id, status, draft FROM chapters WHERE id = ? AND work_id = ?`).get(row.target_id, workId) as
      | { id: number; status: string; draft: string }
      | undefined;
    if (!ch) return { ok: false, error: '目标章节已不存在' };
    if (ch.status === 'final') return { ok: false, error: '本章已定稿，请在版本历史里回滚' };
    db.prepare(
      `INSERT INTO chapter_versions (chapter_id, label, content) VALUES (?, ?, ?)`
    ).run(ch.id, '撤销对话写入前', ch.draft || '');
    db.prepare(`UPDATE chapters SET draft = ?, updated_at = datetime('now','localtime') WHERE id = ?`).run(
      String(before.draft ?? ''),
      ch.id
    );
  } else {
    return { ok: false, error: '该类型暂不支持撤销' };
  }

  db.prepare(
    `UPDATE write_intents SET status = 'rolled_back', rolled_back_at = datetime('now','localtime'), rolled_back_by = ? WHERE id = ?`
  ).run(userId, id);
  return { ok: true };
}
