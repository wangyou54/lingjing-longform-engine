import { getDb } from './db';
import type { StoryEntity } from './types';

/**
 * 章节定稿后的实体回写（方案 6.9 L3 事实记忆 / 6.17.5）。
 *
 * 人物、地点、物品、组织分开存：
 * - 人物继续用 characters + character_states（保留状态轨迹）；
 * - 地点/物品/组织用 story_entities，按 (work_id,type,name) 唯一，记录当前状态与首次/最近章节。
 *
 * 只有「确认摘要」才会调用这里的回写——AI 生成完但未确认的内容不进入正式记忆。
 */

export type EntityType = 'place' | 'item' | 'org';

export const ENTITY_TYPE_LABEL: Record<EntityType, string> = {
  place: '地点',
  item: '物品',
  org: '组织',
};

export interface EntityChange {
  type?: string;
  name: string;
  state?: string;
  note?: string;
}

const TYPES: EntityType[] = ['place', 'item', 'org'];

function normType(raw: unknown): EntityType {
  const s = String(raw ?? '') as EntityType;
  return TYPES.includes(s) ? s : 'place';
}

function normName(raw: unknown) {
  return String(raw ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
}

export function listEntities(workId: number, limit = 80): StoryEntity[] {
  return getDb()
    .prepare(
      `SELECT * FROM story_entities WHERE work_id = ?
        ORDER BY CASE type WHEN 'place' THEN 0 WHEN 'org' THEN 1 ELSE 2 END,
                 COALESCE(last_chapter, 0) DESC, id DESC
        LIMIT ?`
    )
    .all(workId, Math.max(1, Math.min(200, limit))) as StoryEntity[];
}

/** 合并地点/物品/组织变化：没有就建档，有就更新状态与最近章节 */
export function applyEntityChanges(
  workId: number,
  chapterIdx: number,
  changes: EntityChange[]
): { created: number; updated: number } {
  const db = getDb();
  let created = 0;
  let updated = 0;

  const tx = db.transaction(() => {
    for (const raw of changes) {
      const name = normName(raw.name);
      if (!name) continue;
      const type = normType(raw.type);
      const state = String(raw.state ?? '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 240);
      const note = String(raw.note ?? '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 240);

      const existing = db
        .prepare(`SELECT id FROM story_entities WHERE work_id = ? AND type = ? AND name = ?`)
        .get(workId, type, name) as { id: number } | undefined;

      if (existing) {
        db.prepare(
          `UPDATE story_entities
              SET current_state = ?,
                  last_chapter = ?,
                  notes = CASE WHEN ? <> '' THEN ? ELSE notes END,
                  updated_at = datetime('now','localtime')
            WHERE id = ?`
        ).run(state, chapterIdx, note, note, existing.id);
        updated += 1;
      } else {
        db.prepare(
          `INSERT INTO story_entities
             (work_id, type, name, description, current_state, first_chapter, last_chapter, status, notes)
           VALUES (?, ?, ?, '', ?, ?, ?, 'active', ?)`
        ).run(workId, type, name, state, chapterIdx, chapterIdx, note);
        created += 1;
      }
    }
  });
  tx.immediate();

  return { created, updated };
}

/**
 * 人物回写增强：
 * - 已有人物：更新 current_state 与最近出场章节，并追加一条 chapter_states 轨迹；
 * - 摘要里出现但档案里没有的人物：自动建档为「龙套」，标注来源章节，避免「写了十章主角的朋友一直不存在」。
 */
export function applyCharacterChanges(
  workId: number,
  chapterId: number,
  chapterIdx: number,
  changes: { name: string; state: string }[]
): { created: number; updated: number } {
  const db = getDb();
  let created = 0;
  let updated = 0;

  const tx = db.transaction(() => {
    for (const change of changes) {
      const name = normName(change.name);
      if (!name) continue;
      const state = String(change.state ?? '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 400);

      const existing = db.prepare(`SELECT id FROM characters WHERE work_id = ? AND name = ?`).get(workId, name) as
        | { id: number }
        | undefined;

      let characterId: number;
      if (existing) {
        characterId = existing.id;
        db.prepare(
          `UPDATE characters
              SET current_state = ?, last_chapter = ?, updated_at = datetime('now','localtime')
            WHERE id = ?`
        ).run(state, chapterIdx, characterId);
        updated += 1;
      } else {
        characterId = Number(
          db
            .prepare(
              `INSERT INTO characters (work_id, name, tier, profile, current_state, first_chapter, last_chapter)
               VALUES (?, ?, 'extra', '{}', ?, ?, ?)`
            )
            .run(workId, name, state, chapterIdx, chapterIdx).lastInsertRowid
        );
        created += 1;
      }

      // 同一章只保留一条状态，重复确认摘要时更新而不是灌重复轨迹
      const stateExisting = db
        .prepare(`SELECT id FROM character_states WHERE character_id = ? AND chapter_id = ?`)
        .get(characterId, chapterId) as { id: number } | undefined;
      if (stateExisting) {
        db.prepare(`UPDATE character_states SET state = ? WHERE id = ?`).run(state, stateExisting.id);
      } else if (state) {
        db.prepare(
          `INSERT INTO character_states (work_id, character_id, chapter_id, state) VALUES (?, ?, ?, ?)`
        ).run(workId, characterId, chapterId, state);
      }
    }
  });
  tx.immediate();

  return { created, updated };
}

/** 注入生成提示词：只带最近出现的实体，避免把整本设定塞进上下文 */
export function formatEntityContext(workId: number, limit = 10): string {
  // 注入按「最近出现」排序，而不是按类型分组：上一章刚写到的地点最该被承接
  const rows = listEntities(workId, 60)
    .filter((e) => e.current_state || e.last_chapter)
    .sort((a, b) => (b.last_chapter ?? 0) - (a.last_chapter ?? 0))
    .slice(0, Math.max(1, limit));
  if (!rows.length) return '';
  return rows
    .map(
      (e) =>
        `· [${ENTITY_TYPE_LABEL[e.type] || '实体'}] ${e.name}：${e.current_state || '状态未记录'}${
          e.last_chapter ? `（最近第 ${e.last_chapter} 章）` : ''
        }`
    )
    .join('\n')
    .slice(0, 600);
}
