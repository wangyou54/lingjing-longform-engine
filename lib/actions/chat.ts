'use server';

import { revalidatePath } from 'next/cache';
import { getDb } from '../db';
import { assertWorkOwner, getCurrentUser } from '../auth';
import { generate } from '../ai/gateway';
import { chatPrompt, memoryContextForChat } from '../prompts';
import { generateChapterContent } from '../ai/chapter';
import { extractJSON, parseJSON } from '../utils';
import type { Chapter, Character } from '../types';

async function user() {
  const u = await getCurrentUser();
  if (!u) throw new Error('请先登录');
  return u;
}

const CN: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };

function chapterIdxFrom(text: string): number | null {
  const m = text.match(/第\s*([一二三四五六七八九十\d]+)\s*章/);
  if (!m) return null;
  const raw = m[1];
  if (/^\d+$/.test(raw)) return Number(raw);
  if (raw.length === 1) return CN[raw] ?? null;
  if (raw.startsWith('十')) return 10 + (CN[raw[1]] ?? 0);
  if (raw.includes('十')) {
    const [a, b] = raw.split('十');
    return (CN[a] ?? 1) * 10 + (CN[b] ?? 0);
  }
  return null;
}

export async function sendChatAction(workId: number, message: string) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    const db = getDb();
    if (!message.trim()) return { ok: false, error: '请输入指令' };
    db.prepare(`INSERT INTO chat_messages (work_id, user_id, role, content, actions) VALUES (?, ?, 'user', ?, '[]')`).run(
      workId,
      u.id,
      message.trim()
    );
    const context = memoryContextForChat(workId);
    const result = await generate({
      taskKey: 'chat_command',
      prompt: chatPrompt(message.trim(), context),
      user: u,
      module: '对话即创作',
      workId,
      expectedOutputTokens: 500,
      useCache: false,
    });
    const parsed = extractJSON<{ reply: string; actions: any[] }>(result.content, {
      reply: result.content,
      actions: [],
    });
    const assistantId = Number(
      db
        .prepare(`INSERT INTO chat_messages (work_id, user_id, role, content, actions) VALUES (?, ?, 'assistant', ?, ?)`)
        .run(workId, u.id, parsed.reply || '我收到了。', JSON.stringify(parsed.actions || [])).lastInsertRowid
    );
    revalidatePath(`/app/works/${workId}`);
    return {
      ok: true,
      messageId: assistantId,
      reply: parsed.reply,
      actions: parsed.actions || [],
      meta: { cost: result.cost, model: result.modelLabel, via: result.via },
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '指令解析失败' };
  }
}

export async function acceptChatAction(workId: number, messageId: number, actionIndex: number) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    const db = getDb();
    const msg = db.prepare(`SELECT * FROM chat_messages WHERE id = ? AND work_id = ?`).get(messageId, workId) as any;
    if (!msg) return { ok: false, error: '消息不存在' };
    const actions = parseJSON<any[]>(msg.actions, []);
    const action = actions[actionIndex];
    if (!action) return { ok: false, error: '动作不存在' };
    if (action.status === 'applied') return { ok: false, error: '这条改动已经落盘' };

    let detail = '';
    if (action.type === 'rule_add') {
      const payload = action.payload || {};
      db.prepare(`INSERT INTO world_rules (work_id, category, content, rule_type, referenced) VALUES (?, ?, ?, 'blank', 0)`).run(
        workId,
        payload.category || '留白',
        payload.content || action.summary || '新增规则',
      );
      detail = '已写入世界观规则（留白区）';
    } else if (action.type === 'character_update') {
      const target = action.target || action.payload?.name;
      const ch = db.prepare(`SELECT * FROM characters WHERE work_id = ? AND name = ?`).get(workId, target) as Character | undefined;
      if (!ch) return { ok: false, error: `未找到角色「${target}」` };
      const profile = parseJSON<Record<string, string>>(ch.profile, {});
      const patch = action.payload?.profilePatch || {};
      const merged = { ...profile, ...patch };
      if (!patch.rules && action.payload?.rule) {
        merged.rules = `${profile.rules || ''}；${action.payload.rule}`.replace(/^；/, '');
      }
      db.prepare(`UPDATE characters SET profile = ?, updated_at = datetime('now','localtime') WHERE id = ?`).run(
        JSON.stringify(merged),
        ch.id
      );
      detail = `已更新角色「${target}」的档案`;
    } else if (action.type === 'chapter_update') {
      const idx = chapterIdxFrom(action.target || '') ?? chapterIdxFrom(action.summary || '');
      const ch = idx
        ? (db.prepare(`SELECT * FROM chapters WHERE work_id = ? AND idx = ?`).get(workId, idx) as Chapter)
        : (db.prepare(`SELECT * FROM chapters WHERE work_id = ? ORDER BY idx DESC LIMIT 1`).get(workId) as Chapter);
      if (!ch) return { ok: false, error: '未找到目标章节' };
      const instruction = action.payload?.instruction || action.after || action.summary;
      const before = ch.task_card;
      const after = `${ch.task_card ? ch.task_card + '；' : ''}${instruction}`;
      db.prepare(`UPDATE chapters SET task_card = ?, updated_at = datetime('now','localtime') WHERE id = ?`).run(after, ch.id);
      action.before = before;
      action.after = after;
      detail = `已更新第 ${ch.idx} 章任务卡`;
    } else if (action.type === 'chapter_generate') {
      const idx = chapterIdxFrom(action.target || '') ?? chapterIdxFrom(action.summary || '');
      const ch = idx
        ? (db.prepare(`SELECT * FROM chapters WHERE work_id = ? AND idx = ?`).get(workId, idx) as Chapter)
        : (db.prepare(`SELECT * FROM chapters WHERE work_id = ? ORDER BY idx ASC LIMIT 1`).get(workId) as Chapter);
      if (!ch) return { ok: false, error: '未找到目标章节' };
      const result = await generateChapterContent(u, ch.id, null);
      detail = `已为第 ${ch.idx} 章生成初稿（${result.modelLabel}），保存在草稿，未覆盖定稿`;
    } else {
      return { ok: false, error: '暂不支持该动作' };
    }

    actions[actionIndex] = { ...action, status: 'applied' };
    db.prepare(`UPDATE chat_messages SET actions = ? WHERE id = ?`).run(JSON.stringify(actions), messageId);
    db.prepare(
      `INSERT INTO chat_messages (work_id, user_id, role, content, actions) VALUES (?, ?, 'assistant', ?, '[]')`
    ).run(workId, u.id, `${detail}。改动已落盘，可在对应面板复核。`);
    revalidatePath(`/app/works/${workId}`);
    return { ok: true, detail, actions };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '执行失败' };
  }
}

export async function rejectChatAction(workId: number, messageId: number, actionIndex: number) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    const db = getDb();
    const msg = db.prepare(`SELECT * FROM chat_messages WHERE id = ? AND work_id = ?`).get(messageId, workId) as any;
    if (!msg) return { ok: false, error: '消息不存在' };
    const actions = parseJSON<any[]>(msg.actions, []);
    if (!actions[actionIndex]) return { ok: false, error: '动作不存在' };
    actions[actionIndex] = { ...actions[actionIndex], status: 'rejected' };
    db.prepare(`UPDATE chat_messages SET actions = ? WHERE id = ?`).run(JSON.stringify(actions), messageId);
    revalidatePath(`/app/works/${workId}`);
    return { ok: true, actions };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '操作失败' };
  }
}
