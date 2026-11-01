import { getDb } from './db';
import type { CharacterState, WorldRule } from './types';

export interface MemoryConflict {
  id: string;
  type: '规则冲突' | '人物状态' | '时间线冲突';
  severity: 'red' | 'yellow';
  title: string;
  detail: string;
  evidenceA: string;
  evidenceB: string;
  suggestion: string;
}

function bigrams(text: string) {
  const clean = text.replace(/[\s，。！？、；：“”‘’（）()]/g, '');
  const out = new Set<string>();
  for (let i = 0; i < clean.length - 1; i++) out.add(clean.slice(i, i + 2));
  return out;
}

function similar(a: string, b: string) {
  const ga = bigrams(a);
  const gb = bigrams(b);
  if (!ga.size || !gb.size) return 0;
  let hit = 0;
  for (const g of ga) if (gb.has(g)) hit++;
  return hit / Math.min(ga.size, gb.size);
}

const NUMBERS = /(\d+(?:\.\d+)?|[一二三四五六七八九十百千万两]+)(?=\s*(?:年|月|日|次|岁|章|层|境|两|人|里|文|积分|天|个|道|条))/g;
const NEGATIVE = /不|禁止|无|未|不能|不得|不可|切勿|避免/;

function numberSet(text: string) {
  return new Set(Array.from(text.matchAll(NUMBERS)).map((m) => m[1]));
}

export function detectMemoryConflicts(workId: number): MemoryConflict[] {
  const db = getDb();
  const rules = db.prepare(`SELECT * FROM world_rules WHERE work_id = ? ORDER BY id`).all(workId) as WorldRule[];
  const states = db
    .prepare(
      `SELECT s.*, c.name AS character_name, ch.idx AS chapter_idx
       FROM character_states s
       JOIN characters c ON c.id = s.character_id
       LEFT JOIN chapters ch ON ch.id = s.chapter_id
       WHERE s.work_id = ? ORDER BY s.character_id, s.id`
    )
    .all(workId) as (CharacterState & { character_name: string; chapter_idx: number | null })[];
  const timeline = db.prepare(`SELECT * FROM timeline WHERE work_id = ? ORDER BY chapter_idx, id`).all(workId) as {
    id: number;
    chapter_idx: number;
    event: string;
  }[];

  const conflicts: MemoryConflict[] = [];

  for (let i = 0; i < rules.length; i++) {
    for (let j = i + 1; j < rules.length; j++) {
      const a = rules[i];
      const b = rules[j];
      if (a.rule_type !== b.rule_type) continue;
      const similarity = similar(a.content, b.content);
      if (similarity < 0.35 || similarity > 0.92) continue;
      const aNumbers = numberSet(a.content);
      const bNumbers = numberSet(b.content);
      const numberMismatch =
        aNumbers.size > 0 &&
        bNumbers.size > 0 &&
        Array.from(aNumbers).join('|') !== Array.from(bNumbers).join('|');
      const polarityMismatch = NEGATIVE.test(a.content) !== NEGATIVE.test(b.content);
      if (!numberMismatch && !polarityMismatch) continue;
      conflicts.push({
        id: `rule-${a.id}-${b.id}`,
        type: '规则冲突',
        severity: numberMismatch ? 'red' : 'yellow',
        title: `「${a.category}」两条规则可能互斥`,
        detail: numberMismatch
          ? '两条高度相似的规则给出的数值不同，生成时可能前后矛盾。'
          : '两条高度相似的规则，一条是禁止性表述，另一条是肯定性表述。',
        evidenceA: a.content,
        evidenceB: b.content,
        suggestion: '保留更符合当前剧情的一条，把另一条改为“留白”，或在规则里写清适用范围。',
      });
      if (conflicts.length >= 4) break;
    }
  }

  const byCharacter = new Map<string, (CharacterState & { character_name: string; chapter_idx: number | null })[]>();
  for (const state of states) {
    const list = byCharacter.get(state.character_name) || [];
    list.push(state);
    byCharacter.set(state.character_name, list);
  }
  const deathPattern = /死|亡|断气|离世|殒命|失踪|不知所踪/;
  const activePattern = /在|来到|出现|说话|看见|动手|站在|守着|赶到|醒来/;
  const deaths = new Map<string, CharacterState & { character_name: string; chapter_idx: number | null }>();

  for (const [name, list] of byCharacter) {
    const sorted = list.slice().sort((a, b) => a.id - b.id);
    for (let i = 0; i < sorted.length; i++) {
      const earlier = sorted[i];
      if (!deathPattern.test(earlier.state)) continue;
      if (!deaths.has(name)) deaths.set(name, earlier);
      for (let j = i + 1; j < sorted.length; j++) {
        const later = sorted[j];
        if (deathPattern.test(later.state)) continue;
        if (!activePattern.test(later.state)) continue;
        if (later.chapter_idx && earlier.chapter_idx && later.chapter_idx <= earlier.chapter_idx) continue;
        conflicts.push({
          id: `state-${earlier.id}-${later.id}`,
          type: '人物状态',
          severity: 'red',
          title: `${name} 的状态与后续记录矛盾`,
          detail: '较早的状态写明死亡或失踪，但更晚的状态又出现在现场并参与行动。',
          evidenceA: earlier.state,
          evidenceB: later.state,
          suggestion: '确认是复生、假死还是误记；若为假死，请在新状态里写明“以……身份归来”，避免 AI 当作普通在场。',
        });
        break;
      }
      if (conflicts.length >= 8) break;
    }
  }

  for (const [name, death] of deaths) {
    if (!death.chapter_idx) continue;
    const laterEvent = timeline.find((t) => t.chapter_idx > (death.chapter_idx || 0) && t.event.includes(name));
    if (!laterEvent) continue;
    conflicts.push({
      id: `timeline-${death.id}-${laterEvent.id}`,
      type: '时间线冲突',
      severity: 'red',
      title: `${name} 已死亡/失踪，但后续时间线仍有其行动`,
      detail: `人物状态记录在第 ${death.chapter_idx} 章已死亡或失踪，但第 ${laterEvent.chapter_idx} 章的时间线事件仍写到了该角色。`,
      evidenceA: death.state,
      evidenceB: `第 ${laterEvent.chapter_idx} 章 · ${laterEvent.event}`,
      suggestion: '若为回忆、幻象或他人假扮，请在时间线事件里标注；否则调整其中一条记录。',
    });
    if (conflicts.length >= 8) break;
  }

  return conflicts.slice(0, 8);
}
