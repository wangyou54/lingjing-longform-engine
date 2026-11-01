'use server';

import { revalidatePath } from 'next/cache';
import { getDb } from '../db';
import { assertWorkOwner, getCurrentUser } from '../auth';

async function user() {
  const u = await getCurrentUser();
  if (!u) throw new Error('请先登录');
  return u;
}

const SOURCES = ['起点评论', '番茄评论', '晋江评论', '贴吧 / 微博', '手动整理'];

function parseLine(raw: string): { chapter_idx: number | null; sentiment: string; content: string } | null {
  let line = raw.trim();
  if (line.length < 3) return null;

  const chapterMatch = line.match(/(?:第\s*(\d+)\s*章|#\s*(\d+)|^\s*(\d+)\s*章)/);
  const chapterIdx = chapterMatch ? Number(chapterMatch[1] || chapterMatch[2] || chapterMatch[3]) : null;

  let sentiment = 'neutral';
  if (/\[批\]|差评|吐槽|毒点|弃书|弃坑|太水|拖沓|崩了|不好看/.test(line)) sentiment = 'complain';
  else if (/\[赞\]|好评|喜欢|上头|追更|好看|精彩|加更|泪目/.test(line)) sentiment = 'praise';

  line = line
    .replace(/^\s*(?:#\s*\d+|第\s*\d+\s*章|\d+\s*章)\s*[：:·\-]?\s*/, '')
    .replace(/\[?(赞|批|好评|差评)\]?/g, '')
    .trim();
  if (!line) return null;

  return { chapter_idx: chapterIdx, sentiment, content: line.slice(0, 200) };
}

/** 导入读者反馈：一行一条，支持“第N章 / #N”定位章节与 [赞]/[批] 情绪标记 */
export async function importFeedback(workId: number, text: string, source: string) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    if (!SOURCES.includes(source)) return { ok: false, error: '未知反馈来源' };
    const items = text
      .split(/\r?\n/)
      .map(parseLine)
      .filter((x): x is { chapter_idx: number | null; sentiment: string; content: string } => !!x)
      .slice(0, 60);
    if (!items.length) return { ok: false, error: '没有可导入的内容，请一行写一条反馈' };

    const db = getDb();
    const insert = db.prepare(`INSERT INTO feedback (work_id, chapter_idx, sentiment, content, source) VALUES (?, ?, ?, ?, ?)`);
    const tx = db.transaction(() => {
      for (const item of items) insert.run(workId, item.chapter_idx, item.sentiment, item.content, source);
    });
    tx();
    revalidatePath(`/app/works/${workId}`);
    return { ok: true, count: items.length };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '导入失败' };
  }
}

export async function deleteFeedback(id: number) {
  try {
    const u = await user();
    const db = getDb();
    const row = db.prepare(`SELECT work_id FROM feedback WHERE id = ?`).get(id) as { work_id: number } | undefined;
    if (!row) return { ok: false, error: '反馈不存在' };
    assertWorkOwner(row.work_id, u);
    db.prepare(`DELETE FROM feedback WHERE id = ?`).run(id);
    revalidatePath(`/app/works/${row.work_id}`);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '删除失败' };
  }
}
