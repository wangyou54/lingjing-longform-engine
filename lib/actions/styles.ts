'use server';

import { revalidatePath } from 'next/cache';
import { getCurrentUser, workRoleFor } from '../auth';
import { getDb } from '../db';
import { generate } from '../ai/gateway';
import { refundUser } from '../billing';
import { getPromptTemplate, previewStyleProfilePrompt, renderTemplate } from '../memory';
import {
  assertStyleDistillPriced,
  computeStyleStats,
  createStyleProfile,
  deleteStyleProfile,
  applyStyleProfileToWork,
  clearWorkStyleProfile,
  formatStatsForPrompt,
  parseStyleProfile,
  reviewStyleProfile,
  submitStyleProfileForReview,
  toggleStyleFavorite,
  unpublishStyleProfile,
  updateStyleProfile,
  validateAgainstStats,
  type StyleExample,
  type StyleProfileData,
  type StyleProfilePatch,
  type StyleStats,
} from '../styles';

const MIN_CHARS = 200;
const MAX_CHARS = 20000;

export interface DistillInput {
  mode: 'text' | 'upload' | 'chapter';
  text?: string;
  workId?: number;
  chapterIds?: number[];
  sourceName?: string;
}

export interface DistillDraft {
  sourceType: 'text' | 'upload' | 'chapter';
  sourceMeta: Record<string, unknown>;
  stats: StyleStats;
  profile: StyleProfileData;
  instruction: string;
  examples: StyleExample[];
  samples: { title: string; content: string }[];
}

function collectSamples(input: DistillInput): { samples: { title: string; content: string }[]; sourceMeta: Record<string, unknown> } {
  if (input.mode === 'chapter') {
    const workId = Number(input.workId);
    const ids = (input.chapterIds || []).map(Number).filter(Boolean).slice(0, 12);
    if (!workId || !ids.length) throw new Error('请选择至少一个作品章节作为文风样本');
    const rows = getDb()
      .prepare(
        `SELECT id, idx, title, final, draft FROM chapters
         WHERE work_id = ? AND id IN (${ids.map(() => '?').join(',')}) ORDER BY idx`
      )
      .all(workId, ...ids) as { id: number; idx: number; title: string; final: string; draft: string }[];
    const samples = rows
      .map((r) => ({
        title: `第 ${r.idx} 章 ${r.title}`,
        content: (r.final || r.draft || '').trim(),
      }))
      .filter((s) => s.content.length > 0);
    if (!samples.length) throw new Error('所选章节还没有正文，换几章试试');
    return { samples, sourceMeta: { workId, chapterIds: rows.map((r) => r.id), chapterTitles: samples.map((s) => s.title) } };
  }
  const text = (input.text || '').trim();
  if (!text) throw new Error('请先粘贴或上传文风样本');
  return {
    samples: [{ title: input.sourceName || (input.mode === 'upload' ? '上传文件' : '粘贴文本'), content: text }],
    sourceMeta: input.mode === 'upload' ? { fileName: input.sourceName || '' } : {},
  };
}

/** 蒸馏：模型只做归纳，统计指标由原文直接计算；解析失败全额退款 */
export async function distillStyleAction(input: DistillInput) {
  try {
    const user = await getCurrentUser();
    if (!user) return { ok: false as const, error: '请先登录' };

    if (input.mode === 'chapter') {
      const workId = Number(input.workId);
      const role = workRoleFor(workId, user);
      if (!role) return { ok: false as const, error: '无权访问该作品' };
    }

    const { samples, sourceMeta } = collectSamples(input);
    const sampleText = samples.map((s) => s.content).join('\n\n');
    const chars = sampleText.replace(/\s/g, '').length;
    if (chars < MIN_CHARS) return { ok: false as const, error: `样本至少 ${MIN_CHARS} 字，当前仅 ${chars} 字` };
    if (chars > MAX_CHARS) return { ok: false as const, error: `样本最多 ${MAX_CHARS} 字，当前 ${chars} 字，请精简后再试` };

    // 价格未配置必须明确报错，不能按 0 计费
    assertStyleDistillPriced();

    const stats = computeStyleStats(sampleText);
    const tpl = getPromptTemplate('style_distill');
    const prompt = renderTemplate(tpl.content, {
      stats: formatStatsForPrompt(stats),
      samples: samples
        .map((s, i) => `=== 样本 ${i + 1}：${s.title} ===\n${s.content.slice(0, 8000)}`)
        .join('\n\n')
        .slice(0, MAX_CHARS + 2000),
    });

    let result;
    try {
      result = await generate({
        taskKey: 'style.distill',
        module: '文风蒸馏',
        prompt,
        user,
        maxTokens: 3000,
        temperature: 0.5,
        expectedOutputTokens: 2200,
        note: `文风蒸馏 · ${samples.length} 个样本 / ${chars} 字`,
      });
    } catch (e) {
      const err = e as { code?: string; message?: string };
      // 网关内部已退款；这里只把可读错误带回界面
      if (err.code === 'NO_MODEL') return { ok: false as const, error: '尚未配置可用模型，文风蒸馏暂不可用（未扣费）' };
      return { ok: false as const, error: err.message || '文风蒸馏失败，本次未计费' };
    }

    let parsed: StyleProfileData;
    try {
      parsed = parseStyleProfile(result.content);
    } catch (e) {
      // 模型已返回但结构不合规：按网关实际扣费金额全额退回
      if (result.quotaUsed > 0 || result.pointsUsed > 0) {
        refundUser(user.id, result.quotaUsed, result.pointsUsed, '文风蒸馏结果解析失败 · 全额退还');
      }
      return { ok: false as const, error: `${e instanceof Error ? e.message : '画像解析失败'}，已全额退款` };
    }

    const checked = validateAgainstStats(parsed, stats);
    const workTitle =
      sourceMeta.workId != null
        ? ((getDb().prepare(`SELECT title FROM works WHERE id = ?`).get(Number(sourceMeta.workId)) as { title: string } | undefined)
            ?.title || '')
        : '';
    const draft: DistillDraft = {
      sourceType: input.mode,
      sourceMeta,
      stats,
      profile: checked.profile,
      instruction: checked.profile.instruction,
      examples: checked.profile.examples,
      samples,
    };
    return {
      ok: true as const,
      draft,
      suggestedName: workTitle ? `${workTitle} · 文风画像` : `${samples[0].title} · 文风画像`,
      pointsUsed: result.pointsUsed,
      quotaUsed: result.quotaUsed,
    };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : '文风蒸馏失败' };
  }
}

export interface SaveStylePayload {
  name: string;
  intro?: string;
  draft: DistillDraft;
}

/** 保存：统计值在服务端按样本重新计算，防止前端篡改数字 */
export async function saveStyleProfileAction(payload: SaveStylePayload) {
  try {
    const user = await getCurrentUser();
    if (!user) return { ok: false as const, error: '请先登录' };
    const draft = payload.draft;
    if (!draft?.samples?.length) return { ok: false as const, error: '缺少样本，无法保存' };
    const sampleText = draft.samples.map((s) => s.content).join('\n\n');
    const stats = computeStyleStats(sampleText);
    // 界面上的写作指令与例证是可直接编辑的；以草稿里当前值为准，避免保存时被模型初稿覆盖
    const editedProfile: StyleProfileData = {
      ...draft.profile,
      instruction: (draft.instruction || draft.profile.instruction || '').trim(),
      examples: Array.isArray(draft.examples) ? draft.examples : draft.profile.examples,
    };
    const { profile } = validateAgainstStats(editedProfile, stats);
    const view = createStyleProfile(user.id, {
      name: payload.name,
      intro: payload.intro ?? profile.summary,
      sourceType: draft.sourceType,
      sourceMeta: draft.sourceMeta,
      stats,
      profile,
      instruction: profile.instruction,
      examples: profile.examples,
      samples: draft.samples,
    });
    revalidatePath('/app/styles');
    return { ok: true as const, id: view.id };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : '保存失败' };
  }
}

export async function updateStyleProfileAction(id: number, patch: StyleProfilePatch) {
  try {
    const user = await getCurrentUser();
    if (!user) return { ok: false as const, error: '请先登录' };
    const view = updateStyleProfile(Number(id), user, patch);
    revalidatePath('/app/styles');
    return { ok: true as const, profile: view };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : '保存失败' };
  }
}

/** 编辑时预览：用与生成完全相同的拼装规则算出「画像会怎么进提示词」，不产生任何计费 */
export async function previewStyleProfilePromptAction(instruction: string) {
  try {
    const user = await getCurrentUser();
    if (!user) return { ok: false as const, error: '请先登录' };
    return { ok: true as const, preview: previewStyleProfilePrompt(String(instruction ?? '')) };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : '预览失败' };
  }
}

export async function deleteStyleProfileAction(id: number) {
  try {
    const user = await getCurrentUser();
    if (!user) return { ok: false as const, error: '请先登录' };
    deleteStyleProfile(Number(id), user);
    revalidatePath('/app/styles');
    revalidatePath('/admin/styles');
    return { ok: true as const };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : '删除失败' };
  }
}

export async function applyStyleProfileAction(workId: number, profileId: number) {
  try {
    const user = await getCurrentUser();
    if (!user) return { ok: false as const, error: '请先登录' };
    applyStyleProfileToWork(Number(workId), Number(profileId), user);
    revalidatePath('/app/styles');
    return { ok: true as const };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : '应用失败' };
  }
}

export async function clearWorkStyleProfileAction(workId: number) {
  try {
    const user = await getCurrentUser();
    if (!user) return { ok: false as const, error: '请先登录' };
    clearWorkStyleProfile(Number(workId), user);
    revalidatePath('/app/styles');
    return { ok: true as const };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : '取消应用失败' };
  }
}

export async function toggleFavoriteStyleAction(profileId: number) {
  try {
    const user = await getCurrentUser();
    if (!user) return { ok: false as const, error: '请先登录' };
    const favorited = toggleStyleFavorite(Number(profileId), user);
    revalidatePath('/app/styles');
    return { ok: true as const, favorited };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : '收藏失败' };
  }
}

export async function publishStyleProfileAction(id: number) {
  try {
    const user = await getCurrentUser();
    if (!user) return { ok: false as const, error: '请先登录' };
    const view = submitStyleProfileForReview(Number(id), user);
    revalidatePath('/app/styles');
    revalidatePath('/admin/styles');
    return { ok: true as const, status: view.status };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : '提交审核失败' };
  }
}

export async function unpublishStyleProfileAction(id: number) {
  try {
    const user = await getCurrentUser();
    if (!user) return { ok: false as const, error: '请先登录' };
    const view = unpublishStyleProfile(Number(id), user);
    revalidatePath('/app/styles');
    revalidatePath('/admin/styles');
    return { ok: true as const, status: view.status };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : '撤回失败' };
  }
}

export async function reviewStyleProfileAction(id: number, decision: 'approve' | 'reject' | 'hide', note = '') {
  try {
    const user = await getCurrentUser();
    if (!user) return { ok: false as const, error: '请先登录' };
    if (user.role !== 'admin') return { ok: false as const, error: '仅管理员可审核' };
    const view = reviewStyleProfile(Number(id), user, decision, note);
    revalidatePath('/admin/styles');
    revalidatePath('/app/styles');
    return { ok: true as const, status: view.status };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : '审核失败' };
  }
}
