import { getDb } from './db';
import type { Chapter, Character, WorldRule } from './types';
import { parseJSON } from './utils';

export type CandidateKind = 'character' | 'rule' | 'foreshadowing';

export interface ExtractedCandidate {
  kind: CandidateKind;
  name: string;
  content: string;
  payload: Record<string, unknown>;
}

const NAME_STOP = new Set([
  '他们', '她们', '我们', '你们', '自己', '两人', '三人', '众人', '有人', '那人', '此人', '对方',
  '老人', '少年', '少女', '男人', '女人', '孩子', '小孩', '陌生人', '掌柜', '伙计', '守卫', '士兵',
  '声音', '身后', '眼前', '门外', '屋里', '心中', '暗处', '远处', '此时', '片刻', '半晌', '然后',
  '知道', '看见', '听见', '觉得', '发现', '想起', '盯着', '抬头', '低头', '转身', '沉默', '开口',
  '皱眉', '点头', '摇头', '低声', '大声', '忽然', '突然', '只是', '还是', '没有', '不是', '什么',
]);
const NAME_TAIL_STOP = /[说问道答笑看想听走来去点摇抬转沉皱开站坐拿放回望叫喊应叹]/;

function cleanSentence(text: string) {
  return text.replace(/^[\s“”‘’「」『』]+|[\s“”‘’「」『』]+$/g, '').trim();
}

function splitSentences(content: string) {
  return content
    .split(/[。！？\n；;]/)
    .map((s) => cleanSentence(s))
    .filter((s) => s.length >= 8);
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

function detectCharacters(content: string, existing: Character[]): ExtractedCandidate[] {
  const names = new Set(existing.map((c) => c.name));
  const counts = new Map<string, number>();
  const patterns = [
    /([\u4e00-\u9fa5]{2,3})(?=说道|说：“|道：“|问道|问：“|笑道|低声说|低声问|开口|点头|摇头|皱眉|沉默|转身|抬头|低头)/g,
    /([\u4e00-\u9fa5]{2,3})[：:]\s*[“「]/g,
  ];
  for (const pattern of patterns) {
    for (const match of content.matchAll(pattern)) {
      const name = match[1];
      if (!name || NAME_STOP.has(name)) continue;
      if (NAME_TAIL_STOP.test(name[name.length - 1])) continue;
      if (names.has(name)) continue;
      if (existing.some((c) => c.name.includes(name) || name.includes(c.name))) continue;
      counts.set(name, (counts.get(name) || 0) + 1);
    }
  }
  const candidates: ExtractedCandidate[] = [];
  const sorted = Array.from(counts.entries())
    .filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3);
  for (const [name] of sorted) {
    const sentence = splitSentences(content).find((s) => s.includes(name)) || '';
    candidates.push({
      kind: 'character',
      name,
      content: sentence || `第 ${name} 在本章被多次提及，可补一张人物卡。`,
      payload: {
        name,
        tier: 'support',
        archetype: '待补充',
        profile: { basic: sentence || '', relations: '' },
        current_state: '',
      },
    });
  }
  return candidates;
}

function guessCategory(sentence: string) {
  if (/术|灵力|修为|境界|功法|诅咒|反噬|代价|折寿|血脉/.test(sentence)) return '力量体系';
  if (/城|街|坊|市|山|河|宫|府|关|渡|地图/.test(sentence)) return '地理格局';
  if (/官府|朝廷|门派|家族|律|规矩|礼|等级|身份|王|帝/.test(sentence)) return '社会结构';
  if (/钱|银|币|买|卖|物价|赋税|米|粮/.test(sentence)) return '经济与日常';
  return '其他';
}

function cleanTitle(sentence: string) {
  return sentence
    .replace(/^[“「『]+/, '')
    .replace(/^[^，。！？：]{0,12}(?:说|道|问|笑|喊|低声|抬头)(?:[，,：:]\s*[“「『]?)?/, '')
    .replace(/[“”「」『』]/g, '')
    .split(/[，。！？：；、]/)[0]
    .trim()
    .slice(0, 16);
}

function detectRules(content: string, existing: WorldRule[]): ExtractedCandidate[] {
  const candidates: ExtractedCandidate[] = [];
  const keywords =
    /必须|不得|禁止|不能|只能|凡是|凡涉|规矩|禁忌|诅咒|契约|血脉|术法|灵力|修为|境界|代价|折寿|反噬|否则|一旦/;
  for (const sentence of splitSentences(content)) {
    if (sentence.length < 14 || sentence.length > 160) continue;
    if (/[“「『]/.test(sentence)) continue;
    if (!keywords.test(sentence)) continue;
    if (existing.some((rule) => similar(sentence, rule.content) > 0.5)) continue;
    if (candidates.some((c) => similar(sentence, c.content) > 0.5)) continue;
    const title = cleanTitle(sentence) || sentence.slice(0, 16);
    candidates.push({
      kind: 'rule',
      name: title,
      content: sentence,
      payload: { category: guessCategory(sentence), rule_type: 'fixed' },
    });
    if (candidates.length >= 3) break;
  }
  return candidates;
}

function detectForeshadowings(content: string, chapter: Chapter, existing: { title: string }[]): ExtractedCandidate[] {
  const candidates: ExtractedCandidate[] = [];
  const keywords =
    /似乎|仿佛|隐隐|古怪|蹊跷|秘密|为什么|究竟|到底|奇怪|异常|不对劲|多出|白影|凭空|没有回头|只剩|对不上|不太对|涂掉|涂去|刻着|未曾|尚未|还没来得及|迟早|总有一天|背后|真相|不见了/;
  const ruleKeywords = /必须|不得|禁止|不能|只能|凡是|凡涉|规矩|禁忌|契约|代价|反噬/;
  for (const sentence of splitSentences(content)) {
    if (sentence.length < 16 || sentence.length > 180) continue;
    if (!keywords.test(sentence) || ruleKeywords.test(sentence)) continue;
    const title = cleanTitle(sentence);
    if (!title || existing.some((f) => similar(title, f.title) > 0.6)) continue;
    if (candidates.some((c) => similar(title, c.name) > 0.6)) continue;
    candidates.push({
      kind: 'foreshadowing',
      name: title,
      content: sentence,
      payload: {
        planted_chapter: chapter.idx,
        due_chapter: chapter.idx + 4,
        resolve_plan: '',
      },
    });
    if (candidates.length >= 3) break;
  }
  return candidates;
}

export function extractMemoryCandidates(workId: number, chapter: Chapter, content: string): ExtractedCandidate[] {
  const db = getDb();
  const characters = db.prepare(`SELECT * FROM characters WHERE work_id = ?`).all(workId) as Character[];
  const rules = db.prepare(`SELECT * FROM world_rules WHERE work_id = ?`).all(workId) as WorldRule[];
  const foreshadowings = db.prepare(`SELECT title FROM foreshadowings WHERE work_id = ?`).all(workId) as { title: string }[];
  const clean = content.trim();
  if (!clean) return [];
  return [
    ...detectCharacters(clean, characters),
    ...detectRules(clean, rules),
    ...detectForeshadowings(clean, chapter, foreshadowings),
  ];
}

/** 定稿后自动抽取到待确认队列；同一章重复定稿时先清掉未处理的旧候选 */
export function queueMemoryCandidates(workId: number, chapter: Chapter, content: string) {
  const db = getDb();
  const candidates = extractMemoryCandidates(workId, chapter, content);
  db.prepare(`DELETE FROM memory_candidates WHERE work_id = ? AND chapter_id = ? AND status = 'pending'`).run(workId, chapter.id);
  const existing = db
    .prepare(`SELECT kind, name FROM memory_candidates WHERE work_id = ?`)
    .all(workId) as { kind: string; name: string }[];
  const known = new Set(existing.map((c) => `${c.kind}:${c.name}`));
  let inserted = 0;
  for (const candidate of candidates) {
    const key = `${candidate.kind}:${candidate.name}`;
    if (known.has(key)) continue;
    db.prepare(
      `INSERT INTO memory_candidates (work_id, chapter_id, kind, name, content, payload, status)
       VALUES (?, ?, ?, ?, ?, ?, 'pending')`
    ).run(workId, chapter.id, candidate.kind, candidate.name, candidate.content, JSON.stringify(candidate.payload));
    known.add(key);
    inserted++;
  }
  return inserted;
}

export function candidateProfile(raw: string): Record<string, unknown> {
  return parseJSON<Record<string, unknown>>(raw, {});
}
