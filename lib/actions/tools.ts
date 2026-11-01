'use server';

import { revalidatePath } from 'next/cache';
import { getDb } from '../db';
import { assertWorkOwner, getCurrentUser } from '../auth';
import { generate } from '../ai/gateway';
import { generateRecap, previewChapterContent } from '../ai/chapter';
import { toolPrompt } from '../prompts';
import type { Work } from '../types';
import { extractJSON } from '../utils';

async function user() {
  const u = await getCurrentUser();
  if (!u) throw new Error('请先登录');
  return u;
}

function invalidate(workId: number) {
  revalidatePath(`/app/works/${workId}`);
}

const TOOL_MAP: Record<string, { task: string; kind: string; label: string }> = {
  brainstorm: { task: 'brainstorm', kind: 'idea', label: '备选素材' },
  benchmark_idea: { task: 'brainstorm', kind: 'idea', label: '对标脑洞' },
  names: { task: 'names', kind: 'name', label: '名字方案' },
  titles: { task: 'titles', kind: 'title', label: '书名候选' },
  benchmark_title: { task: 'titles', kind: 'title', label: '对标书名' },
  synopsis: { task: 'synopsis', kind: 'synopsis', label: '作品简介' },
  benchmark_synopsis: { task: 'synopsis', kind: 'synopsis', label: '对标简介' },
  opening: { task: 'golden_opening', kind: 'opening', label: '黄金开篇' },
};

export async function runToolAction(workId: number, toolKey: string, inputs: Record<string, string>) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    const db = getDb();
    const work = db.prepare(`SELECT * FROM works WHERE id = ?`).get(workId) as Work;
    const config = TOOL_MAP[toolKey];
    if (!config) return { ok: false, error: '未知工具' };
    const topic = inputs.topic || inputs.keyword || work.title;
    let prompt: string;
    if (toolKey === 'brainstorm') {
      prompt = toolPrompt('brainstorm', work, { topic });
    } else if (toolKey === 'benchmark_idea') {
      prompt = `拆解下面这个爆款脑洞的钩子与爽点结构，再基于同样结构生成一个全新的原创脑洞。只做结构参考，不搬运原文词句。\n参考梗概：${inputs.topic}\n输出：结构拆解、原创脑洞梗概、与本书主线的融合方式。`;
    } else if (toolKey === 'titles' || toolKey === 'benchmark_title') {
      prompt =
        toolKey === 'titles'
          ? toolPrompt('titles', work, { keyword: topic })
          : `拆解下面一组爆款书名的句式、节奏与关键词模式，再为我的书写 5 个具备同类吸引力的原创书名。只学结构，不复制词句。\n参考：${inputs.topic}\n${toolPrompt('titles', work, { keyword: topic })}`;
    } else if (toolKey === 'names') {
      prompt = toolPrompt('names', work, { keyword: topic, kind: inputs.kind || '人名' });
    } else if (toolKey === 'synopsis' || toolKey === 'benchmark_synopsis') {
      prompt =
        toolKey === 'synopsis'
          ? toolPrompt('synopsis', work, { keyword: inputs.topic || '' })
          : `拆解下面几段热门简介的信息编排顺序与情绪节奏，再为我的书重塑一段原创简介。不要复用参考句。\n参考：${inputs.topic}\n${toolPrompt('synopsis', work, { keyword: inputs.topic || '' })}`;
    } else {
      prompt = toolPrompt('opening', work, { keyword: topic });
    }
    const result = await generate({
      taskKey: config.task,
      prompt,
      user: u,
      module: '创作工具箱',
      workId,
      expectedOutputTokens: config.task === 'golden_opening' ? 1600 : 900,
      useCache: false,
    });
    const title = `${config.label} · ${new Date().toLocaleString('zh-CN', { hour12: false }).slice(0, 16)}`;
    const assetId = Number(
      db
        .prepare(`INSERT INTO assets (work_id, kind, title, content, meta) VALUES (?, ?, ?, ?, ?)`)
        .run(workId, config.kind, title, result.content, JSON.stringify({ tool: toolKey, model: result.modelLabel, via: result.via }))
        .lastInsertRowid
    );
    invalidate(workId);
    return {
      ok: true,
      content: result.content,
      assetId,
      meta: { cost: result.cost, model: result.modelLabel, via: result.via },
      parsedTitles: toolKey === 'titles' || toolKey === 'benchmark_title' ? extractJSON<any[]>(result.content, []) : null,
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '生成失败' };
  }
}

/** 前情提要：读已确认摘要生成回顾，作者视角 / 读者视角两种口吻 */
export async function generateRecapAction(
  workId: number,
  scope: 'recent' | 'all' = 'recent',
  voice: 'author' | 'reader' = 'author'
) {
  try {
    const u = await user();
    const res = await generateRecap(u, workId, { scope, voice });
    return { ok: true as const, ...res };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : '生成前情提要失败' };
  }
}

/** 同一章用两个模型各出一版，只返回结果不写库，由用户挑一版再落盘 */
export async function compareChapterAction(chapterId: number, modelA: number, modelB: number) {
  try {
    const u = await user();
    if (!modelA || !modelB) throw new Error('请选择两个模型');
    if (modelA === modelB) throw new Error('请选择两个不同的模型');
    const [a, b] = await Promise.allSettled([
      previewChapterContent(u, chapterId, modelA),
      previewChapterContent(u, chapterId, modelB),
    ]);
    return {
      ok: true as const,
      a: a.status === 'fulfilled' ? a.value : { error: a.reason instanceof Error ? a.reason.message : '生成失败' },
      b: b.status === 'fulfilled' ? b.value : { error: b.reason instanceof Error ? b.reason.message : '生成失败' },
    };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : '对比生成失败' };
  }
}

export async function saveAsset(workId: number, kind: string, title: string, content: string, meta: Record<string, unknown> = {}) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    const id = Number(
      getDb()
        .prepare(`INSERT INTO assets (work_id, kind, title, content, meta) VALUES (?, ?, ?, ?, ?)`)
        .run(workId, kind, title, content, JSON.stringify(meta)).lastInsertRowid
    );
    invalidate(workId);
    return { ok: true, id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '保存失败' };
  }
}

export async function deleteAsset(workId: number, id: number) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    getDb().prepare(`DELETE FROM assets WHERE id = ? AND work_id = ?`).run(id, workId);
    invalidate(workId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '删除失败' };
  }
}

export async function generateCoverCandidates(workId: number) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    const db = getDb();
    const work = db.prepare(`SELECT * FROM works WHERE id = ?`).get(workId) as Work;
    const styles = ['mist', 'night', 'cinnabar', 'jade', 'ink'];
    const selected = [styles[(work.id + 1) % styles.length], styles[(work.id + 2) % styles.length], styles[(work.id + 3) % styles.length]];
    for (const [i, style] of selected.entries()) {
      db.prepare(`INSERT INTO assets (work_id, kind, title, content, meta) VALUES (?, 'cover', ?, ?, ?)`).run(
        workId,
        `封面候选 ${String.fromCharCode(65 + i)} · ${style}`,
        work.title,
        JSON.stringify({ style, subtitle: work.genre, title: work.title })
      );
    }
    invalidate(workId);
    return { ok: true, styles: selected };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '生成失败' };
  }
}
