import { getDb } from './db';
import type { Foreshadowing } from './types';

/**
 * 伏笔保险箱（方案 6.42.2 / 6.17.2）：
 * 伏笔是独立可追踪的剧情风险资产，不依赖正文关键词，也不在未确认时自动回收。
 * 状态与现有 foreshadowings 兼容：pending/resolved/void 保留，新增候选/推进/暂缓。
 */
export type VaultStatus = 'candidate' | 'pending' | 'progress' | 'resolved' | 'paused' | 'void';

export const VAULT_STATUS_LABEL: Record<VaultStatus, string> = {
  candidate: '候选',
  pending: '已埋设',
  progress: '推进中',
  resolved: '已回收',
  paused: '暂缓',
  void: '已废弃',
};

export const VAULT_IMPORTANCE_LABEL: Record<string, string> = {
  normal: '普通',
  major: '重要',
  core: '核心',
};

export interface VaultRisk {
  key: string;
  label: string;
  severity: 'high' | 'medium' | 'low';
  detail: string;
}

export interface VaultItem extends Omit<Foreshadowing, 'status' | 'importance'> {
  status: VaultStatus;
  importance: 'normal' | 'major' | 'core';
  risks: VaultRisk[];
  /** 距回收章还有几章（负数=逾期） */
  distance: number | null;
}

export interface VaultState {
  items: VaultItem[];
  stats: {
    total: number;
    candidate: number;
    pending: number;
    progress: number;
    resolved: number;
    paused: number;
    void: number;
    risk: number;
    core: number;
  };
  latestIdx: number;
}

function latestChapterIdx(workId: number): number {
  const row = getDb().prepare(`SELECT MAX(idx) AS m FROM chapters WHERE work_id = ?`).get(workId) as { m: number | null };
  return row.m ?? 0;
}

/** 单条伏笔的风险：规则计算，不调用模型 */
export function vaultRisks(row: Foreshadowing, latestIdx: number): VaultRisk[] {
  const risks: VaultRisk[] = [];
  const status = (row.status || 'pending') as VaultStatus;
  const due = row.due_chapter || 0;
  const planted = row.planted_chapter || 1;
  const importance = (row.importance || 'normal') as 'normal' | 'major' | 'core';
  const actual = row.actual_reveal ?? null;
  const planned = row.planned_reveal ?? null;

  if (status !== 'resolved' && status !== 'void' && due > 0 && latestIdx >= due) {
    const lag = latestIdx - due + 1;
    risks.push({
      key: lag >= 5 ? 'overdue_long' : 'overdue',
      label: lag >= 5 ? '长期未推进' : '临近/逾期未收',
      severity: lag >= 5 || importance === 'core' ? 'high' : 'medium',
      detail: `计划第 ${due} 章回收，已到第 ${latestIdx} 章（逾期 ${lag} 章）`,
    });
  }
  if (status !== 'resolved' && status !== 'void' && !planned && !due) {
    risks.push({ key: 'no_plan', label: '未设回收计划', severity: 'low', detail: '既没有计划回收章，也没有到期章' });
  }
  if (status === 'resolved') {
    if (!(row.evidence || '').trim()) {
      risks.push({ key: 'reveal_no_evidence', label: '回收缺证据', severity: 'medium', detail: '已标记回收但没有记录来源章节或证据段落' });
    }
    if (actual && actual < planted) {
      risks.push({ key: 'reveal_early', label: '回收过早', severity: 'high', detail: `实际回收章 ${actual} 早于首次埋设章 ${planted}` });
    }
    if (actual && planned && actual > planned + 5) {
      risks.push({ key: 'reveal_late', label: '回收大幅延后', severity: 'low', detail: `计划第 ${planned} 章，实际第 ${actual} 章` });
    }
  }
  if (status === 'candidate') {
    risks.push({ key: 'candidate', label: '候选未确认', severity: 'low', detail: 'AI 识别的候选伏笔，需作者确认后才成为台账事实' });
  }
  if ((row.risk || '').trim()) {
    risks.push({ key: 'manual', label: '人工标注风险', severity: 'medium', detail: row.risk!.trim() });
  }
  return risks;
}

function decorate(row: Foreshadowing, latestIdx: number): VaultItem {
  const due = row.planned_reveal ?? row.due_chapter ?? null;
  return {
    ...row,
    status: (row.status || 'pending') as VaultStatus,
    importance: (row.importance || 'normal') as 'normal' | 'major' | 'core',
    hint: row.hint || '',
    evidence: row.evidence || '',
    risk: row.risk || '',
    locked: row.locked ?? 0,
    risks: vaultRisks(row, latestIdx),
    distance: due ? due - latestIdx : null,
  };
}

export function listVault(workId: number): VaultItem[] {
  const rows = getDb()
    .prepare(`SELECT * FROM foreshadowings WHERE work_id = ? ORDER BY COALESCE(planned_reveal, due_chapter), id`)
    .all(workId) as Foreshadowing[];
  const latestIdx = latestChapterIdx(workId);
  return rows.map((r) => decorate(r, latestIdx));
}

export function vaultState(workId: number): VaultState {
  const items = listVault(workId);
  const stats = {
    total: items.length,
    candidate: items.filter((i) => i.status === 'candidate').length,
    pending: items.filter((i) => i.status === 'pending').length,
    progress: items.filter((i) => i.status === 'progress').length,
    resolved: items.filter((i) => i.status === 'resolved').length,
    paused: items.filter((i) => i.status === 'paused').length,
    void: items.filter((i) => i.status === 'void').length,
    risk: items.filter((i) => i.risks.length > 0).length,
    core: items.filter((i) => i.importance === 'core').length,
  };
  return { items, stats, latestIdx: latestChapterIdx(workId) };
}

/** 写作前提醒：本章可回收 / 应推进 / 逾期 / 核心伏笔 */
export function vaultReminders(workId: number, chapterIdx: number) {
  const items = listVault(workId);
  const open = items.filter((i) => i.status !== 'resolved' && i.status !== 'void');
  return {
    chapterIdx,
    due: open.filter((i) => (i.planned_reveal ?? i.due_chapter ?? 0) === chapterIdx),
    near: open.filter((i) => {
      const d = i.planned_reveal ?? i.due_chapter ?? 0;
      return d > chapterIdx && d - chapterIdx <= 3;
    }),
    overdue: open.filter((i) => (i.planned_reveal ?? i.due_chapter ?? 0) < chapterIdx),
    core: open.filter((i) => i.importance === 'core'),
    candidates: items.filter((i) => i.status === 'candidate'),
  };
}

/**
 * 回收预演（规则版）：轻 / 中 / 完全回收三档候选。
 * 只输出写作建议与缺口，不改正文、不改伏笔状态。
 */
export function revealPreview(workId: number, id: number) {
  const row = getDb().prepare(`SELECT * FROM foreshadowings WHERE id = ? AND work_id = ?`).get(id, workId) as
    | Foreshadowing
    | undefined;
  if (!row) return { ok: false as const, error: '伏笔不存在' };
  const latestIdx = latestChapterIdx(workId);
  const plan = row.planned_reveal ?? row.due_chapter ?? latestIdx + 1;
  return {
    ok: true as const,
    title: row.title,
    hint: row.hint || row.title,
    plantedChapter: row.planted_chapter,
    plannedReveal: plan,
    latestIdx,
    options: [
      { key: 'light', label: '轻回收', detail: `在本章用一句话呼应「${row.title}」，不揭示答案，只让读者想起它`, risk: '低：不会提前泄露' },
      { key: 'medium', label: '中回收', detail: `给出一条新线索或代价，把「${row.title}」推进一层，正文标注来源章节`, risk: '中：需确认线索与已锁定设定不冲突' },
      { key: 'full', label: '完全回收', detail: `在第 ${plan} 章前后揭示答案，并要求在章节摘要里记录回收证据`, risk: '高：必须有铺垫，且需作者确认后才能标记已回收' },
    ],
    gaps: vaultRisks(row, latestIdx).map((r) => r.detail),
  };
}

export interface VaultInput {
  id?: number;
  title: string;
  content?: string;
  hint?: string;
  planted_chapter?: number;
  due_chapter?: number;
  planned_reveal?: number | null;
  actual_reveal?: number | null;
  importance?: 'normal' | 'major' | 'core';
  related_storyline_id?: number | null;
  resolve_plan?: string;
  evidence?: string;
  risk?: string;
  status?: VaultStatus;
}

/** 新建 / 编辑台账条目：候选由 AI 抽取时 status=candidate，人工确认前不成为事实 */
export function saveVaultItem(workId: number, input: VaultInput): { ok: boolean; error?: string; id?: number } {
  if (!input.title?.trim()) return { ok: false, error: '请填写伏笔名称' };
  const db = getDb();
  if (input.id) {
    const existing = db.prepare(`SELECT locked FROM foreshadowings WHERE id = ? AND work_id = ?`).get(input.id, workId) as
      | { locked: number }
      | undefined;
    if (!existing) return { ok: false, error: '伏笔不存在' };
    if (existing.locked) return { ok: false, error: '该伏笔已锁定，先解锁才能修改' };
    db.prepare(
      `UPDATE foreshadowings SET title = ?, content = ?, hint = ?, planted_chapter = ?, due_chapter = ?,
              planned_reveal = ?, actual_reveal = ?, importance = ?, related_storyline_id = ?,
              resolve_plan = ?, evidence = ?, risk = ?, status = ?, updated_at = datetime('now','localtime')
       WHERE id = ? AND work_id = ?`
    ).run(
      input.title.trim(),
      input.content || '',
      input.hint || '',
      input.planted_chapter || 1,
      input.due_chapter || 0,
      input.planned_reveal ?? null,
      input.actual_reveal ?? null,
      input.importance || 'normal',
      input.related_storyline_id ?? null,
      input.resolve_plan || '',
      input.evidence || '',
      input.risk || '',
      input.status || 'pending',
      input.id,
      workId
    );
    return { ok: true, id: input.id };
  }
  const info = db
    .prepare(
      `INSERT INTO foreshadowings (work_id, title, content, hint, planted_chapter, due_chapter,
              planned_reveal, actual_reveal, importance, related_storyline_id, resolve_plan, evidence, risk, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      workId,
      input.title.trim(),
      input.content || '',
      input.hint || '',
      input.planted_chapter || 1,
      input.due_chapter || 0,
      input.planned_reveal ?? null,
      input.actual_reveal ?? null,
      input.importance || 'normal',
      input.related_storyline_id ?? null,
      input.resolve_plan || '',
      input.evidence || '',
      input.risk || '',
      input.status || 'candidate'
    );
  return { ok: true, id: Number(info.lastInsertRowid) };
}

/** 状态流转：锁定条目不能被 AI/其他成员改状态；回收时自动记实际回收章与证据 */
export function setVaultStatus(
  workId: number,
  id: number,
  status: VaultStatus,
  opts: { reason?: string; chapterIdx?: number; evidence?: string } = {}
): { ok: boolean; error?: string } {
  const db = getDb();
  const row = db.prepare(`SELECT * FROM foreshadowings WHERE id = ? AND work_id = ?`).get(id, workId) as
    | Foreshadowing
    | undefined;
  if (!row) return { ok: false, error: '伏笔不存在' };
  if (row.locked) return { ok: false, error: '该伏笔已被作者锁定，先解锁才能改状态' };
  if (!VAULT_STATUS_LABEL[status]) return { ok: false, error: '未知伏笔状态' };
  const notes = (row.evidence || '').trim();
  const stamp = `[${new Date().toISOString().slice(0, 10)}] ${VAULT_STATUS_LABEL[status]}${opts.reason ? `：${opts.reason.slice(0, 120)}` : ''}`;
  const evidence = [notes, stamp].filter(Boolean).join('\n');
  const actualReveal = status === 'resolved' ? (opts.chapterIdx ?? row.actual_reveal ?? latestChapterIdx(workId)) : row.actual_reveal;
  db.prepare(
    `UPDATE foreshadowings SET status = ?, actual_reveal = ?, evidence = ?, risk = ?, updated_at = datetime('now','localtime')
     WHERE id = ? AND work_id = ?`
  ).run(status, actualReveal, opts.evidence?.trim() || evidence, opts.reason?.slice(0, 200) || row.risk || '', id, workId);
  return { ok: true };
}

export function toggleVaultLock(workId: number, id: number, locked: boolean): { ok: boolean; error?: string } {
  const r = getDb()
    .prepare(`UPDATE foreshadowings SET locked = ?, updated_at = datetime('now','localtime') WHERE id = ? AND work_id = ?`)
    .run(locked ? 1 : 0, id, workId);
  if (!r.changes) return { ok: false, error: '伏笔不存在' };
  return { ok: true };
}

/** 时间轴：首次埋设 → 计划回收 → 实际回收，供界面按章播放 */
export function vaultTimeline(workId: number) {
  return listVault(workId).map((i) => ({
    id: i.id,
    title: i.title,
    importance: i.importance,
    status: i.status,
    points: [
      { idx: i.planted_chapter, label: '埋设', detail: i.hint || i.title },
      ...(i.planned_reveal || i.due_chapter
        ? [{ idx: i.planned_reveal ?? i.due_chapter, label: '计划回收', detail: i.resolve_plan || '未写回收方案' }]
        : []),
      ...(i.actual_reveal ? [{ idx: i.actual_reveal, label: '实际回收', detail: i.evidence || '未记录证据' }] : []),
    ].sort((a, b) => a.idx - b.idx),
  }));
}
