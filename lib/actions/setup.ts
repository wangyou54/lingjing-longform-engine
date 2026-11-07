'use server';

import { revalidatePath } from 'next/cache';
import { getCurrentUser } from '../auth';
import { getDb } from '../db';
import {
  applyBookPlanAI,
  assistFieldAI,
  chapterTaskAI,
  draftWorkAI,
  mainlineAI,
  nextVolumeAI,
  planVolumeChaptersAI,
  powerAI,
  prepBundleAI,
  previewBookPlanAI,
  styleAI,
  type WorkDraftInput,
} from '../ai/setup';
import type { BookPlanDraft } from '../plan';

async function user() {
  const u = await getCurrentUser();
  if (!u) throw new Error('请先登录');
  return u;
}

function invalidate(workId: number) {
  revalidatePath(`/app/works/${workId}`);
  revalidatePath('/app');
}

export async function aiDraftWorkAction(input: WorkDraftInput) {
  try {
    const u = await user();
    const res = await draftWorkAI(u, input);
    return { ok: true, draft: res.draft, meta: res.meta };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '生成失败' };
  }
}

export async function aiFieldAction(field: string, input: WorkDraftInput) {
  try {
    const u = await user();
    const res = await assistFieldAI(u, input, field);
    return { ok: true, ...res };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '生成失败' };
  }
}

export async function previewBookPlanAction(workId: number, requirement: string, modelId: number | null = null) {
  try {
    const u = await user();
    const res = await previewBookPlanAI(u, workId, requirement, modelId);
    return { ok: true, ...res };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '规划失败' };
  }
}

export async function applyBookPlanAction(workId: number, plan: BookPlanDraft, fillFirstVolume = true) {
  try {
    const u = await user();
    const res = await applyBookPlanAI(u, workId, plan, { fillFirstVolume });
    invalidate(workId);
    return { ok: true, ...res };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '应用规划失败' };
  }
}

export async function planVolumeChaptersAction(
  workId: number,
  volumeId: number,
  requirement = '',
  modelId: number | null = null
) {
  try {
    const u = await user();
    const res = await planVolumeChaptersAI(u, workId, volumeId, requirement, false, modelId);
    invalidate(workId);
    return { ok: true, ...res };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '拆章失败' };
  }
}

export async function aiMainlineAction(workId: number, requirement: string, modelId: number | null = null) {
  try {
    const u = await user();
    const res = await mainlineAI(u, workId, requirement, modelId);
    invalidate(workId);
    return { ok: true, ...res };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '生成失败' };
  }
}

export async function aiPowerAction(workId: number, requirement: string, modelId: number | null = null) {
  try {
    const u = await user();
    const res = await powerAI(u, workId, requirement, modelId);
    invalidate(workId);
    return { ok: true, ...res };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '生成失败' };
  }
}

export async function aiStyleAction(workId: number, requirement: string) {
  try {
    const u = await user();
    const res = await styleAI(u, workId, requirement);
    invalidate(workId);
    return { ok: true, ...res };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '生成失败' };
  }
}

export async function aiPrepBundleAction(workId: number, requirement = '') {
  try {
    const u = await user();
    const res = await prepBundleAI(u, workId, requirement);
    invalidate(workId);
    return { ok: true, ...res };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '生成失败' };
  }
}

export async function aiChapterTaskAction(chapterId: number, requirement = '', modelId: number | null = null) {
  try {
    const u = await user();
    const res = await chapterTaskAI(u, chapterId, requirement, modelId);
    const row = getDb().prepare(`SELECT work_id FROM chapters WHERE id = ?`).get(chapterId) as { work_id: number };
    revalidatePath(`/app/works/${row.work_id}`);
    return { ok: true, ...res };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '生成失败' };
  }
}

export async function aiNextVolumeAction(workId: number, requirement = '', modelId: number | null = null) {
  try {
    const u = await user();
    const res = await nextVolumeAI(u, workId, requirement, modelId);
    return { ok: true, ...res };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '生成失败' };
  }
}

/** 新建作品时一键生成：先做全书规划，再写入卷章结构 */
export async function autoPlanWorkAction(workId: number, requirement: string) {
  try {
    const u = await user();
    const preview = await previewBookPlanAI(u, workId, requirement);
    const applied = await applyBookPlanAI(u, workId, preview.plan, { fillFirstVolume: true });
    invalidate(workId);
    return {
      ok: true,
      plan: preview.plan,
      applied,
      meta: preview.meta,
      note: applied.note,
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '自动规划失败' };
  }
}
