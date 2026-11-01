'use server';

import { revalidatePath } from 'next/cache';
import { getCurrentUser, workRoleFor } from '../auth';
import { getDb } from '../db';
import { generateCoverImage, generateCoverPrompt, removeCoverFile } from '../ai/cover';

async function guard(workId: number) {
  const u = await getCurrentUser();
  if (!u) throw new Error('请先登录');
  const role = workRoleFor(workId, u);
  if (!role) throw new Error('无权访问该作品');
  if (role === 'viewer') throw new Error('只读成员不能修改封面');
  return u;
}

function invalidate(workId: number) {
  revalidatePath(`/app/works/${workId}`);
  revalidatePath('/app');
}

/** 第一步：只出画面描述，让作者先过目、可编辑，再决定是否花钱出图 */
export async function genCoverPromptAction(workId: number, extra = '') {
  try {
    const u = await guard(workId);
    const res = await generateCoverPrompt(u, workId, extra.trim().slice(0, 200));
    return { ok: true as const, ...res };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : '生成描述失败' };
  }
}

/** 第二步：用（可能已被作者改过的）描述出图 */
export async function genCoverImageAction(workId: number, promptText: string, modelId?: number | null) {
  try {
    const u = await guard(workId);
    const text = promptText.trim();
    if (text.length < 10) return { ok: false as const, error: '画面描述太短，请补充后再生成' };
    const res = await generateCoverImage(u, workId, text.slice(0, 1200), { modelId: modelId ?? null });
    invalidate(workId);
    return { ok: true as const, ...res };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : '生成封面失败' };
  }
}

/** 移除自定义封面，回到 CSS 主题封面 */
export async function clearCoverAction(workId: number) {
  try {
    await guard(workId);
    const db = getDb();
    const work = db.prepare(`SELECT cover_url FROM works WHERE id = ?`).get(workId) as { cover_url: string | null } | undefined;
    removeCoverFile(work?.cover_url);
    db.prepare(`UPDATE works SET cover_url = NULL WHERE id = ?`).run(workId);
    invalidate(workId);
    return { ok: true as const };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : '移除失败' };
  }
}
