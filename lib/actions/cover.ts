'use server';

import { revalidatePath } from 'next/cache';
import { getCurrentUser, workRoleFor } from '../auth';
import { getDb } from '../db';
import {
  coverSvgForBuffer,
  generateCoverImage,
  generateCoverPrompt,
  saveCoverFile,
  saveCoverSvg,
  sniffImageMime,
} from '../ai/cover';
import {
  archiveCoverVersion,
  deleteCoverVersion,
  listCoverVersions,
  restoreCoverVersion,
} from '../cover-versions';
import type { CoverTitleMode, CoverTitlePosition } from '../cover-art';

const MAX_COVER_BYTES = 10 * 1024 * 1024;

async function guard(workId: number) {
  const u = await getCurrentUser();
  if (!u) throw new Error('请先登录');
  const role = workRoleFor(workId, u);
  if (!role) throw new Error('无权访问该作品');
  if (role !== 'owner' && role !== 'editor') throw new Error(role === 'reviewer' ? '审阅成员不能修改封面' : '只读成员不能修改封面');
  return u;
}

function invalidate(workId: number) {
  revalidatePath(`/app/works/${workId}`);
  revalidatePath('/app');
}

/** 第一步：只出画面描述，让作者先过目、可编辑，再决定是否花钱出图 */
export async function genCoverPromptAction(
  workId: number,
  opts: {
    extra?: string;
    style?: string;
    modelId?: number | null;
    titleMode?: CoverTitleMode;
    titlePosition?: CoverTitlePosition;
  } = {}
) {
  try {
    const u = await guard(workId);
    const res = await generateCoverPrompt(u, workId, {
      extra: (opts.extra || '').trim().slice(0, 200),
      style: opts.style,
      modelId: opts.modelId ?? null,
      titleMode: opts.titleMode,
      titlePosition: opts.titlePosition,
    });
    return { ok: true as const, ...res };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : '生成描述失败' };
  }
}

/**
 * 把预览用的候选图落盘为正式封面。
 * 候选图只存在于浏览器，选中后才写文件，未选中的不会留在 data/covers。
 */
export async function setCoverFromDataUrlAction(workId: number, dataUrl: string) {
  try {
    await guard(workId);
    if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
      return { ok: false as const, error: '图片数据格式不正确' };
    }
    const match = /^data:(image\/(?:png|jpeg|webp));base64,(.+)$/s.exec(dataUrl);
    if (!match) return { ok: false as const, error: '只支持 PNG / JPEG / WebP 图片' };
    const buffer = Buffer.from(match[2], 'base64');
    if (buffer.length < 800) return { ok: false as const, error: '图片内容为空，请重新生成' };
    if (buffer.length > MAX_COVER_BYTES) {
      return { ok: false as const, error: `图片超过 ${MAX_COVER_BYTES / 1024 / 1024}MB 上限` };
    }
    const mime = sniffImageMime(buffer);
    if (!mime) return { ok: false as const, error: '文件内容不是有效的 PNG / JPEG / WebP 图片' };

    const db = getDb();
    const work = db.prepare(`SELECT cover_url FROM works WHERE id = ?`).get(workId) as
      | { cover_url: string | null }
      | undefined;
    if (!work) return { ok: false as const, error: '作品不存在' };

    const url = saveCoverFile(workId, buffer, mime);
    archiveCoverVersion(workId, work.cover_url, '替换前封面');
    db.prepare(`UPDATE works SET cover_url = ?, updated_at = datetime('now','localtime') WHERE id = ?`).run(url, workId);
    invalidate(workId);
    return { ok: true as const, url };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : '设置封面失败' };
  }
}

/**
 * 「生成后叠加书名」：服务端把候选图与中文书名合成为 SVG 再落盘。
 * 不依赖任何图像库，书名排版可控，避免图像模型写坏中文字形。
 */
export async function setCoverWithTitleAction(
  workId: number,
  dataUrl: string,
  title: string,
  size: string,
  position: CoverTitlePosition = 'top'
) {
  try {
    await guard(workId);
    const match = /^data:(image\/(?:png|jpeg|webp));base64,(.+)$/s.exec(dataUrl || '');
    if (!match) return { ok: false as const, error: '只支持 PNG / JPEG / WebP 图片' };
    const buffer = Buffer.from(match[2], 'base64');
    if (buffer.length < 800) return { ok: false as const, error: '图片内容为空，请重新生成' };
    if (buffer.length > MAX_COVER_BYTES) return { ok: false as const, error: '图片超过 10MB 上限' };
    const mime = sniffImageMime(buffer);
    if (!mime) return { ok: false as const, error: '文件内容不是有效的 PNG / JPEG / WebP 图片' };

    const db = getDb();
    const work = db.prepare(`SELECT cover_url, title FROM works WHERE id = ?`).get(workId) as
      | { cover_url: string | null; title: string }
      | undefined;
    if (!work) return { ok: false as const, error: '作品不存在' };

    const svg = coverSvgForBuffer(buffer, mime, (title || work.title).trim().slice(0, 40), size, position);
    const url = saveCoverSvg(workId, svg);
    archiveCoverVersion(workId, work.cover_url, '替换前封面');
    db.prepare(`UPDATE works SET cover_url = ?, updated_at = datetime('now','localtime') WHERE id = ?`).run(url, workId);
    invalidate(workId);
    return { ok: true as const, url };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : '叠加书名失败' };
  }
}

/** 第二步：用（可能已被作者改过的）描述出图 */
export async function genCoverImageAction(
  workId: number,
  promptText: string,
  opts: { modelId?: number | null; size?: string; tier?: string } = {}
) {
  try {
    const u = await guard(workId);
    const text = promptText.trim();
    if (text.length < 10) return { ok: false as const, error: '画面描述太短，请补充后再生成' };
    const tier = String(opts.tier || '').trim();
    if (!tier) return { ok: false as const, error: '请先选择清晰度档位' };
    const res = await generateCoverImage(u, workId, text.slice(0, 1600), {
      modelId: opts.modelId ?? null,
      size: opts.size,
      tier,
    });
    invalidate(workId);
    return { ok: true as const, ...res };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : '生成封面失败' };
  }
}

/** 移除自定义封面，回到 CSS 主题封面（旧图转入历史，可回滚） */
export async function clearCoverAction(workId: number) {
  try {
    await guard(workId);
    const db = getDb();
    const work = db.prepare(`SELECT cover_url FROM works WHERE id = ?`).get(workId) as { cover_url: string | null } | undefined;
    archiveCoverVersion(workId, work?.cover_url, '移除前封面');
    db.prepare(`UPDATE works SET cover_url = NULL WHERE id = ?`).run(workId);
    invalidate(workId);
    return { ok: true as const };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : '移除失败' };
  }
}

/** 任何成员都能看历史版本，只有 owner / editor 能回滚或清理 */
export async function listCoverVersionsAction(workId: number) {
  try {
    const u = await getCurrentUser();
    if (!u) throw new Error('请先登录');
    if (!workRoleFor(workId, u)) throw new Error('无权访问该作品');
    return { ok: true as const, versions: listCoverVersions(workId) };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : '读取历史封面失败', versions: [] };
  }
}

export async function restoreCoverVersionAction(workId: number, versionId: number) {
  try {
    await guard(workId);
    const res = restoreCoverVersion(workId, versionId);
    invalidate(workId);
    return { ok: true as const, url: res.url };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : '恢复封面失败' };
  }
}

export async function deleteCoverVersionAction(workId: number, versionId: number) {
  try {
    await guard(workId);
    deleteCoverVersion(workId, versionId);
    invalidate(workId);
    return { ok: true as const };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : '删除历史封面失败' };
  }
}
