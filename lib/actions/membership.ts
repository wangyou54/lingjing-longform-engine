'use server';

import { revalidatePath } from 'next/cache';
import { getCurrentUser } from '../auth';
import {
  checkEntitlement,
  entitlementSnapshot,
  listEntitlementLedger,
  membershipSnapshot,
  PLAN_LABEL,
  type EntitlementKey,
} from '../entitlements';
import { getModelById } from '../billing';
import { allModelPriceCards, imagePriceMatrix, listQuotes, quoteImage, quoteText } from '../pricing-center';
import type { Plan } from '../types';

function fail(e: unknown, fallback: string) {
  return { ok: false as const, error: e instanceof Error ? e.message : fallback };
}

/** 我的权益：会员状态 + 权益矩阵 + 额度构成 + 最近账本 */
export async function myEntitlementsAction() {
  try {
    const u = await getCurrentUser();
    if (!u) return { ok: false as const, error: '请先登录' };
    return {
      ok: true as const,
      snapshot: entitlementSnapshot(u),
      ledger: listEntitlementLedger(u.id, 15),
      planLabel: PLAN_LABEL[u.plan as Plan] || u.plan,
    };
  } catch (e) {
    return fail(e, '读取权益失败');
  }
}

/** 模型价格卡：每个模型一张独立价目表（方案 6.38.1） */
export async function modelPriceCardsAction() {
  try {
    const u = await getCurrentUser();
    if (!u) return { ok: false as const, error: '请先登录' };
    const cards = allModelPriceCards();
    return {
      ok: true as const,
      cards,
      membership: membershipSnapshot(u),
      plan: u.plan,
    };
  } catch (e) {
    return fail(e, '读取价格失败');
  }
}

/** 估算文本任务费用：不扣费，只出报价快照 */
export async function quoteTextAction(input: { modelId: number; inputTokens: number; outputTokens: number; taskKey?: string; workId?: number }) {
  try {
    const u = await getCurrentUser();
    if (!u) return { ok: false as const, error: '请先登录' };
    const q = quoteText(u, input);
    if ('error' in q) return { ok: false as const, error: q.error };
    return { ok: true as const, quote: q };
  } catch (e) {
    return fail(e, '报价失败');
  }
}

/** 估算图片任务费用：按张 × 档位 × 批量折扣（方案 6.39.3） */
export async function quoteImageAction(input: { modelId: number; tier: string; count: number; taskKey?: string; workId?: number }) {
  try {
    const u = await getCurrentUser();
    if (!u) return { ok: false as const, error: '请先登录' };
    const q = quoteImage(u, input);
    if ('error' in q) return { ok: false as const, error: q.error };
    return { ok: true as const, quote: q };
  } catch (e) {
    return fail(e, '报价失败');
  }
}

/** 某图片模型的「档位 × 张数」价格矩阵，用于生成前确认面板 */
export async function imagePriceMatrixAction(modelId: number) {
  try {
    const u = await getCurrentUser();
    if (!u) return { ok: false as const, error: '请先登录' };
    const model = getModelById(modelId);
    if (!model || model.kind !== 'image') return { ok: false as const, error: '图片模型不存在' };
    return { ok: true as const, matrix: imagePriceMatrix(model, u.plan) };
  } catch (e) {
    return fail(e, '读取价格矩阵失败');
  }
}

export async function myQuotesAction(limit = 15) {
  try {
    const u = await getCurrentUser();
    if (!u) return { ok: false as const, error: '请先登录' };
    return { ok: true as const, quotes: listQuotes(u.id, limit) };
  } catch (e) {
    return fail(e, '读取报价记录失败');
  }
}

/** 权益不足时的统一提示（前端可先问一次，避免提交后才报错） */
export async function checkEntitlementAction(key: EntitlementKey, need = 1) {
  try {
    const u = await getCurrentUser();
    if (!u) return { ok: false as const, error: '请先登录' };
    return { ok: true as const, check: checkEntitlement(u, key, need) };
  } catch (e) {
    return fail(e, '检查权益失败');
  }
}

/** 订阅后刷新会员中心缓存 */
export async function refreshMembershipAction() {
  revalidatePath('/app/billing');
  revalidatePath('/app');
  return { ok: true as const };
}
