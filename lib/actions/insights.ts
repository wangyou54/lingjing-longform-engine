'use server';

import { revalidatePath } from 'next/cache';
import { getCurrentUser } from '../auth';
import { generate } from '../ai/gateway';
import { extractJSON } from '../utils';
import {
  clearMarketList,
  computeMarketStats,
  createReport,
  deleteReport,
  getReport,
  importMarketBooks,
  importParsedBooks,
  listMarketBooks,
  marketPrompt,
  saveReportPayload,
  type ReportPayload,
} from '../insights';

async function user() {
  const u = await getCurrentUser();
  if (!u) throw new Error('请先登录');
  return u;
}

function fail(e: unknown, fallback: string) {
  return { ok: false as const, error: e instanceof Error ? e.message : fallback };
}

export async function importMarketAction(listName: string, raw: string) {
  try {
    const u = await user();
    const res = importMarketBooks(u.id, listName, raw);
    revalidatePath('/app/insights');
    return { ok: true as const, ...res };
  } catch (e) {
    return fail(e, '导入榜单失败');
  }
}

/** 自动抓榜已迁到「热榜风向」引擎（lib/rankscan + /api/insights/rankscan）；这里保留粘贴导入与解读链路。 */

/** 把抓取预览导入榜单库 */
export async function importCrawledAction(
  listName: string,
  books: {
    rank?: number;
    title: string;
    author?: string;
    category?: string;
    words?: number;
    votes?: number;
    tags?: string;
    intro?: string;
    url?: string;
    cover?: string;
    status?: string;
  }[]
) {
  try {
    const u = await user();
    const res = importParsedBooks(u.id, listName, books, 'crawl');
    revalidatePath('/app/insights');
    return { ok: true as const, ...res };
  } catch (e) {
    return fail(e, '导入抓取结果失败');
  }
}

export async function clearMarketAction(listName: string) {
  try {
    const u = await user();
    clearMarketList(u.id, listName);
    revalidatePath('/app/insights');
    return { ok: true as const };
  } catch (e) {
    return fail(e, '清空榜单失败');
  }
}

export async function createReportAction(title: string, bookIds: number[]) {
  try {
    const u = await user();
    const ids = new Set(bookIds.filter((n) => Number.isFinite(n)));
    const books = listMarketBooks(u.id).filter((b) => ids.has(b.id));
    if (!books.length) return { ok: false as const, error: '请至少选择一本书' };
    const res = createReport(u.id, title, books);
    revalidatePath('/app/insights');
    return { ok: true as const, id: res.id, stats: res.stats };
  } catch (e) {
    return fail(e, '创建解读失败');
  }
}

export async function generateReportAction(reportId: number, modelId?: number | null) {
  try {
    const u = await user();
    const report = getReport(u.id, reportId);
    if (!report) return { ok: false as const, error: '解读记录不存在' };

    let ids: number[] = [];
    try {
      ids = JSON.parse(report.book_ids) as number[];
    } catch {
      ids = [];
    }
    const books = listMarketBooks(u.id).filter((b) => ids.includes(b.id));
    if (!books.length) return { ok: false as const, error: '这份解读没有可用的书单' };

    const stats = computeMarketStats(books);
    try {
      const result = await generate({
        taskKey: 'market_report',
        prompt: marketPrompt(books, stats),
        user: u,
        module: 'AI 解读',
        modelId: modelId ?? null,
        expectedOutputTokens: 1800,
        maxTokens: 4000,
        useCache: false,
      });
      const parsed = extractJSON<ReportPayload>(result.content, {
        core_conclusion: [],
        trend: '',
        settings: [],
        booklist: '',
        topics: [],
      });
      if (!parsed.core_conclusion.length && !parsed.trend) {
        return { ok: false as const, error: '模型返回内容无法解析，请重试或换一个模型', stats };
      }
      saveReportPayload(u.id, reportId, parsed, {
        model: result.modelLabel,
        cost: result.cost,
        status: 'ready',
      });
      revalidatePath('/app/insights');
      return {
        ok: true as const,
        payload: parsed,
        stats,
        meta: { model: result.modelLabel, cost: result.cost },
      };
    } catch (e) {
      // 无可用模型 / 缺 Key 时，本地统计已落库，页面仍可看规则报告
      revalidatePath('/app/insights');
      return {
        ok: false as const,
        error: e instanceof Error ? e.message : '深度解读生成失败',
        stats,
        hint: '规则统计已保存；在运营后台配置文本模型后可生成深度解读。',
      };
    }
  } catch (e) {
    return fail(e, '生成解读失败');
  }
}

export async function deleteReportAction(id: number) {
  try {
    const u = await user();
    deleteReport(u.id, id);
    revalidatePath('/app/insights');
    return { ok: true as const };
  } catch (e) {
    return fail(e, '删除解读失败');
  }
}
