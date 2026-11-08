'use server';

import { revalidatePath } from 'next/cache';
import { getDb } from '../db';
import { getCurrentUser, workRoleFor } from '../auth';
import { logActivity } from '../activity';
import {
  ARC_SPAN,
  autoBuildPendingMemory,
  buildSegment,
  dismissMemoryGatePending,
  listArcSummaries,
  listCanonFacts,
  listMemoryGatePending,
  longformHealth,
  markMemoryGateExecuted,
  memoryBudget,
  pendingSegments,
  refreshBookCanon,
  syncCanonFacts,
} from '../longform';
import type { MemoryLevel } from '../longform';
import { summarizeChapter } from '../ai/chapter';

async function requireEdit(workId: number) {
  const u = await getCurrentUser();
  if (!u) throw new Error('请先登录');
  const role = workRoleFor(workId, u);
  if (!role) throw new Error('无权访问该作品');
  if (role !== 'owner' && role !== 'editor') throw new Error(role === 'reviewer' ? '审阅成员不能操作长线记忆' : '只读成员不能操作长线记忆');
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

/** 自动流水线：摘要确认后由后台调用，也可手动触发；单次限 2 段 arc + 1 卷 + 1 次总纲 */
export async function autoBuildMemoryAction(workId: number, modelId?: number | null) {
  try {
    const u = await requireEdit(workId);
    const r = await autoBuildPendingMemory(u, workId, modelId);
    if (r.built) {
      logActivity(
        workId,
        u.id,
        'long_memory',
        `自动压缩 ${r.built} 段记忆${r.bookRefreshed ? '，全书总纲已刷新' : ''}${r.failures.length ? `，${r.failures.length} 段失败待重试` : ''}`,
        { count: r.built, cost: r.cost }
      );
      revalidatePath(`/app/works/${workId}`);
    }
    return { ok: true, ...r };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '自动压缩失败' };
  }
}

/**
 * 自动记忆触顶后的手动确认：用户明确同意后才继续扣费执行。
 * 与自动流水线不同，这里不再受单次/每日上限约束，但每一段仍按真实 token 计费。
 */
export async function confirmMemoryGateAction(workId: number, modelId?: number | null) {
  try {
    const u = await requireEdit(workId);
    const rows = listMemoryGatePending(workId);
    if (!rows.length) return { ok: true, built: 0, remaining: 0, cost: 0, failures: [] as string[] };

    const built: { level: MemoryLevel; title: string }[] = [];
    const doneIds: number[] = [];
    const failures: string[] = [];
    let cost = 0;
    let volumeBuilt = false;

    for (const row of rows) {
      // 全书总纲放到最后统一刷新，避免用还没生成的卷级记忆
      if (row.level === 'book') continue;
      try {
        const r = await buildSegment(
          u,
          workId,
          {
            level: row.level,
            startIdx: row.start_idx,
            endIdx: row.end_idx,
            volumeId: row.volume_id,
            title: row.title,
            sourceCount: 0,
          },
          modelId
        );
        built.push({ level: row.level, title: r.title || row.title });
        doneIds.push(row.id);
        cost += r.cost || 0;
        if (row.level === 'volume') volumeBuilt = true;
      } catch (e) {
        failures.push(`${row.title}：${e instanceof Error ? e.message : '构建失败'}`);
      }
    }

    const bookRows = rows.filter((r) => r.level === 'book');
    if (bookRows.length) {
      try {
        const r = await refreshBookCanon(u, workId, modelId);
        doneIds.push(...bookRows.map((b) => b.id));
        cost += r.cost || 0;
        built.push({ level: 'book', title: r.parsed.title || '全书总纲' });
      } catch (e) {
        failures.push(`全书总纲：${e instanceof Error ? e.message : '刷新失败'}`);
      }
    }

    markMemoryGateExecuted(doneIds);
    if (built.length) {
      logActivity(
        workId,
        u.id,
        'long_memory',
        `手动确认执行 ${built.length} 段自动记忆（${built.map((b) => b.title).join('、')}）`,
        { count: built.length, cost: Math.round(cost * 10) / 10, gate: true }
      );
      revalidatePath(`/app/works/${workId}`);
    }
    return {
      ok: true,
      built: built.length,
      cost: Math.round(cost * 10) / 10,
      volumeBuilt,
      remaining: listMemoryGatePending(workId).length,
      failures,
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '确认执行失败' };
  }
}

/** 忽略单条待确认项：不扣费、不执行，只把状态改成 dismissed */
export async function dismissMemoryGateAction(workId: number, id: number) {
  try {
    await requireEdit(workId);
    const ok = dismissMemoryGatePending(workId, id);
    if (!ok) return { ok: false, error: '这条待确认项已处理或不存在' };
    revalidatePath(`/app/works/${workId}`);
    return { ok: true, remaining: listMemoryGatePending(workId).length };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '忽略失败' };
  }
}

/**
 * 漏摘要补偿：找出已定稿但没有摘要记录的章节，逐章生成。
 * 单章失败不中断后续章节；返回成功的章号与失败原因，便于前端明确提示。
 */
export async function summarizeMissingAction(workId: number, limit = 5, modelId?: number | null) {
  try {
    const u = await requireEdit(workId);
    const db = getDb();
    const take = Math.max(1, Math.min(10, limit));
    const rows = db
      .prepare(
        `SELECT c.id, c.idx, c.title FROM chapters c
         LEFT JOIN summaries s ON s.chapter_id = c.id
         WHERE c.work_id = ? AND c.status = 'final' AND s.id IS NULL
         ORDER BY c.idx LIMIT ?`
      )
      .all(workId, take) as { id: number; idx: number; title: string }[];
    const countMissing = () =>
      (
        db
          .prepare(
            `SELECT COUNT(*) AS n FROM chapters c LEFT JOIN summaries s ON s.chapter_id = c.id
             WHERE c.work_id = ? AND c.status = 'final' AND s.id IS NULL`
          )
          .get(workId) as { n: number }
      ).n;
    if (!rows.length) {
      return { ok: true, summarized: 0, failed: 0, success: [] as number[], failures: [] as { idx: number; title: string; error: string }[], cost: 0, remaining: 0 };
    }
    const success: number[] = [];
    const failures: { idx: number; title: string; error: string }[] = [];
    let cost = 0;
    for (const row of rows) {
      try {
        const r = await summarizeChapter(u, row.id, modelId);
        success.push(row.idx);
        cost += r.cost || 0;
      } catch (e) {
        failures.push({ idx: row.idx, title: row.title, error: e instanceof Error ? e.message : '摘要生成失败' });
      }
    }
    if (success.length) {
      logActivity(workId, u.id, 'long_memory', `补齐 ${success.length} 章缺失摘要（第 ${success.join('、')} 章）`, {
        count: success.length,
      });
      revalidatePath(`/app/works/${workId}`);
    }
    return {
      ok: true,
      summarized: success.length,
      failed: failures.length,
      success,
      failures,
      cost: Math.round(cost * 10) / 10,
      remaining: countMissing(),
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '补齐摘要失败' };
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
    const u = await requireEdit(workId);
    const rows = listArcSummaries(workId);
    return {
      ok: true,
      arcs: rows.filter((r) => r.level === 'arc'),
      volumes: rows.filter((r) => r.level === 'volume'),
      book: rows.find((r) => r.level === 'book') ?? null,
      facts: listCanonFacts(workId, 60),
      pending: pendingSegments(workId),
      arcSpan: ARC_SPAN,
      gate: { pending: listMemoryGatePending(workId), budget: memoryBudget(u.id) },
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '读取失败' };
  }
}
