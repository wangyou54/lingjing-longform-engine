'use server';

import { revalidatePath } from 'next/cache';
import { getCurrentUser, assertWorkOwner, workRoleFor } from '../auth';
import {
  approveStage,
  confirmGoldenGate,
  redoStage,
  resetGoldenGate,
  skipGoldenGate,
  journeyState,
} from '../journey';
import type { JourneyStage } from '../types';

async function requireUser() {
  const u = await getCurrentUser();
  if (!u) throw new Error('请先登录');
  return u;
}

function invalidate(workId: number) {
  revalidatePath(`/app/works/${workId}`);
}

function fail(e: unknown, fallback: string) {
  return { ok: false as const, error: e instanceof Error ? e.message : fallback };
}

function parseStage(stage: string): JourneyStage | null {
  return /^S[0-8]$/.test(stage) ? (stage as JourneyStage) : null;
}

/** 旅程总览：阶段列表 + 确认历史 + 黄金三章闸门（纯规则计算，免费） */
export async function journeyStateAction(workId: number) {
  try {
    const u = await requireUser();
    const role = workRoleFor(workId, u);
    if (!role) return { ok: false as const, error: '无权访问该作品' };
    return { ok: true as const, state: journeyState(workId) };
  } catch (e) {
    return fail(e, '读取创作旅程失败');
  }
}

/** 确认当前阶段，进入下一步 */
export async function approveStageAction(workId: number, stage: string, note = '') {
  try {
    const u = await requireUser();
    assertWorkOwner(workId, u);
    const s = parseStage(stage);
    if (!s) return { ok: false as const, error: '未知阶段' };
    const r = approveStage(workId, s, note);
    if (r.ok) invalidate(workId);
    return r;
  } catch (e) {
    return fail(e, '确认阶段失败');
  }
}

/** 回退到指定阶段重做 */
export async function redoStageAction(workId: number, stage: string, note = '') {
  try {
    const u = await requireUser();
    assertWorkOwner(workId, u);
    const s = parseStage(stage);
    if (!s) return { ok: false as const, error: '未知阶段' };
    const r = redoStage(workId, s, note);
    if (r.ok) invalidate(workId);
    return r;
  } catch (e) {
    return fail(e, '回退阶段失败');
  }
}

/** 黄金三章复盘确认（要求三项检查全部通过） */
export async function confirmGoldenGateAction(workId: number) {
  try {
    const u = await requireUser();
    assertWorkOwner(workId, u);
    const r = confirmGoldenGate(workId, u.id);
    if (r.ok) invalidate(workId);
    return r;
  } catch (e) {
    return fail(e, '确认黄金三章失败');
  }
}

/** 显式关闭黄金三章检查（需填原因，留痕） */
export async function skipGoldenGateAction(workId: number, reason: string) {
  try {
    const u = await requireUser();
    assertWorkOwner(workId, u);
    const r = skipGoldenGate(workId, u.id, reason);
    if (r.ok) invalidate(workId);
    return r;
  } catch (e) {
    return fail(e, '关闭闸门失败');
  }
}

/** 重置闸门（重写前三章后重新验收） */
export async function resetGoldenGateAction(workId: number) {
  try {
    const u = await requireUser();
    assertWorkOwner(workId, u);
    resetGoldenGate(workId);
    invalidate(workId);
    return { ok: true as const };
  } catch (e) {
    return fail(e, '重置闸门失败');
  }
}
