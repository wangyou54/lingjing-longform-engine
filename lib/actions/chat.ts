'use server';

import { revalidatePath } from 'next/cache';
import { getDb } from '../db';
import { assertWorkOwner, getCurrentUser } from '../auth';
import { generate, generateStream } from '../ai/gateway';
import { chatPrompt, memoryContextForChat } from '../prompts';
import { extractJSON, parseJSON } from '../utils';
import type { Chapter, Character, User } from '../types';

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

/**
 * 流式版指令解析：供 /api/chat/stream 使用。
 * 与 sendChatAction 共享上下文构造与落库逻辑，只是生成阶段走流式。
 */
export async function runChatCommand(
  u: User,
  workId: number,
  message: string,
  opts?: { stream?: boolean; signal?: AbortSignal; onDelta?: (text: string) => void }
) {
  const db = getDb();
  const text = message.trim().slice(0, 500);
  if (!text) throw new Error('请输入指令');
  db.prepare(`INSERT INTO chat_messages (work_id, user_id, role, content, actions) VALUES (?, ?, 'user', ?, '[]')`).run(
    workId,
    u.id,
    text
  );
  const recent = db
    .prepare(`SELECT role, content FROM chat_messages WHERE work_id = ? ORDER BY id DESC LIMIT 7`)
    .all(workId)
    .reverse()
    .slice(0, 6) as { role: string; content: string }[];
  const context = memoryContextForChat(workId, recent);
  const base = {
    taskKey: 'chat_command',
    prompt: chatPrompt(text, context),
    user: u as any,
    module: '对话即创作' as const,
    workId,
    expectedOutputTokens: 500,
    useCache: false,
  };
  const result = opts?.stream && opts.onDelta
    ? await generateStream({ ...base, signal: opts.signal }, opts.onDelta)
    : await generate(base);

  const parsed = extractJSON<{ reply: string; actions: any[] }>(result.content, {
    reply: result.content,
    actions: [],
  });
  const actions = (Array.isArray(parsed.actions) ? parsed.actions : []).slice(0, 3);
  const assistantId = Number(
    db
      .prepare(`INSERT INTO chat_messages (work_id, user_id, role, content, actions) VALUES (?, ?, 'assistant', ?, ?)`)
      .run(workId, u.id, parsed.reply || '我收到了。', JSON.stringify(actions)).lastInsertRowid
  );
  revalidatePath(`/app/works/${workId}`);
  return {
    messageId: assistantId,
    reply: parsed.reply,
    actions,
    meta: { cost: result.cost, model: result.modelLabel, via: result.via },
  };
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
      // 整章生成要跑一到两分钟：放在对话里会让整个面板 pending 卡死，还可能被网关超时打断。
      // 改为标记完成并把用户送到编辑器——那里是流式通道，能看到逐字产出、能随时停止。
      actions[actionIndex] = { ...action, status: 'applied', delegated: true, chapterId: ch.id, chapterIdx: ch.idx };
      db.prepare(`UPDATE chat_messages SET actions = ? WHERE id = ?`).run(JSON.stringify(actions), messageId);
      db.prepare(
        `INSERT INTO chat_messages (work_id, user_id, role, content, actions) VALUES (?, ?, 'assistant', ?, '[]')`
      ).run(workId, u.id, `已把「生成第 ${ch.idx} 章初稿」转交写作台，正在跳转，那里可以看到逐字产出并随时停止。`);
      revalidatePath(`/app/works/${workId}`);
      return {
        ok: true,
        detail: `已转交写作台生成第 ${ch.idx} 章`,
        redirect: `/app/works/${workId}/chapters/${ch.id}?generate=1`,
        actions,
      };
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

/** 清空本作品的对话记录：聊天表只保留最近 80 条给界面用，历史越长越该清理 */
export async function clearChatAction(workId: number) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    getDb().prepare(`DELETE FROM chat_messages WHERE work_id = ?`).run(workId);
    revalidatePath(`/app/works/${workId}`);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '清空失败' };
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
