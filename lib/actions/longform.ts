'use server';

import { revalidatePath } from 'next/cache';
import { getDb } from '../db';
import { getCurrentUser, workRoleFor } from '../auth';
import { logActivity } from '../activity';
import {
  ARC_SPAN,
  buildSegment,
  listArcSummaries,
  listCanonFacts,
  longformHealth,
  pendingSegments,
  refreshBookCanon,
  syncCanonFacts,
} from '../longform';
import type { MemoryLevel } from '../longform';

async function requireEdit(workId: number) {
  const u = await getCurrentUser();
  if (!u) throw new Error('请先登录');
  const role = workRoleFor(workId, u);
  if (!role) throw new Error('无权访问该作品');
  if (role === 'viewer') throw new Error('只读成员不能操作长线记忆');
  return u;
}

/** 长线体检：纯规则计算，不消耗积分，前端可直接刷 */
export async function longformHealthAction(workId: number) {
  try {
    await requireEdit(workId);
    return { ok: true, report: longformHealth(workId) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '体检失败' };
  }
}

/**
 * 构建分层记忆：把材料已齐但还没压缩的段落/卷级记忆补齐。
 * limit 限制单次构建段数，避免长篇首次构建一次性烧掉大量积分。
 */
export async function buildLongMemoryAction(workId: number, limit = 6, modelId?: number | null) {
  try {
    const u = await requireEdit(workId);
    const pending = pendingSegments(workId);
    if (!pending.length) return { ok: true, built: 0, remaining: 0, message: '没有待压缩的段落，分层记忆已是最新' };
    // 卷级记忆排在段落记忆之后会更准（卷摘要优先吃 arc 摘要），因此先补 arc
    const ordered = [...pending.filter((p) => p.level === 'arc'), ...pending.filter((p) => p.level === 'volume')];
    const todo = ordered.slice(0, Math.max(1, Math.min(20, limit)));
    const built: { level: MemoryLevel; title: string }[] = [];
    let cost = 0;
    for (const seg of todo) {
      const r = await buildSegment(u, workId, seg, modelId);
      built.push({ level: seg.level, title: r.title || seg.title });
      cost += r.cost || 0;
    }
    logActivity(workId, u.id, 'long_memory', `构建分层记忆 ${built.length} 段（${todo.map((t) => t.title).join('、')}）`, {
      count: built.length,
    });
    revalidatePath(`/app/works/${workId}`);
    return {
      ok: true,
      built: built.length,
      remaining: Math.max(0, pending.length - built.length),
      cost: Math.round(cost * 10) / 10,
      items: built,
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '构建失败' };
  }
}

/** 刷新全书总纲：吃所有卷/段记忆，重写一份「全书现在到哪了」 */
export async function refreshCanonAction(workId: number, modelId?: number | null) {
  try {
    const u = await requireEdit(workId);
    const r = await refreshBookCanon(u, workId, modelId);
    logActivity(workId, u.id, 'long_memory', '刷新全书总纲', {});
    revalidatePath(`/app/works/${workId}`);
    return { ok: true, title: r.parsed.title, content: r.parsed.content, cost: r.cost, model: r.model };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '刷新失败' };
  }
}

/** 事实台账同步：0 成本，把已确认摘要里的揭示搬进台账 */
export async function syncCanonFactsAction(workId: number) {
  try {
    await requireEdit(workId);
    const n = syncCanonFacts(workId);
    revalidatePath(`/app/works/${workId}`);
    return { ok: true, added: n };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '同步失败' };
  }
}

/** 单段重算：段落内容写歪了或后续章节改写时，手动重建这一段 */
export async function rebuildSegmentAction(workId: number, level: MemoryLevel, startIdx: number, endIdx: number, modelId?: number | null) {
  try {
    const u = await requireEdit(workId);
    const row = getDb()
      .prepare(`SELECT * FROM arc_summaries WHERE work_id = ? AND level = ? AND start_idx = ? AND end_idx = ?`)
      .get(workId, level, startIdx, endIdx) as any;
    if (!row) return { ok: false, error: '该段记忆不存在' };
    const r = await buildSegment(u, workId, row, modelId);
    revalidatePath(`/app/works/${workId}`);
    return { ok: true, title: r.title, content: r.parsed.content, cost: r.cost };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '重算失败' };
  }
}

/** 长线记忆全量快照，供「长线」Tab 渲染 */
export async function longformSnapshotAction(workId: number) {
  try {
    await requireEdit(workId);
    const rows = listArcSummaries(workId);
    return {
      ok: true,
      arcs: rows.filter((r) => r.level === 'arc'),
      volumes: rows.filter((r) => r.level === 'volume'),
      book: rows.find((r) => r.level === 'book') ?? null,
      facts: listCanonFacts(workId, 60),
      pending: pendingSegments(workId),
      arcSpan: ARC_SPAN,
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '读取失败' };
  }
}
