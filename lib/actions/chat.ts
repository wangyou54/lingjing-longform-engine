'use server';

import { revalidatePath } from 'next/cache';
import { getDb } from '../db';
import { recordWriteIntent } from '../write-intent';
import { assertWorkOwner, getCurrentUser } from '../auth';
import { generate, generateStream } from '../ai/gateway';
import { generatePrepDraft } from '../ai/prep';
import { runAssist, type AssistMode } from '../ai/cowrite';
import { chatPrompt, chatSummaryPrompt, memoryContextForChat } from '../prompts';
import { extractJSON, parseJSON } from '../utils';
import type { Chapter, Character, ChatMessage, ChatSummary, User } from '../types';
import {
  type ChatIntent,
  type ChatLocus,
  overChatInputLimit,
  paragraphIndexAt,
  SETUP_TARGET_KIND,
  SETUP_TARGET_LABEL,
  setupItemPayload,
  type SetupTarget,
} from '../chat';
import { logActivity } from '../activity';
import { saveChapterContentAction } from './write';
import { saveCharacter, savePowerSystem, saveRule } from './prep';
import { saveVolume } from './work';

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

/** 段落编号口径与批注、编辑器一致：以空行为界 */
function quoteAt(text: string, pos: number) {
  const para = text.split(/\n{2,}/)[paragraphIndexAt(text, pos)] || '';
  return para.trim().slice(0, 40);
}

/** 校验 AI 返回的定位：章节必须真实存在，摘录必须能在正文里逐字匹配 */
function resolveLocus(
  db: ReturnType<typeof getDb>,
  workId: number,
  raw: any
): ChatLocus | null {
  const idx = Number(raw?.chapter_idx);
  if (!Number.isFinite(idx)) return null;
  const chapter = db
    .prepare(`SELECT id, idx, draft, final, status FROM chapters WHERE work_id = ? AND idx = ?`)
    .get(workId, idx) as { id: number; idx: number; draft: string | null; final: string | null; status: string } | undefined;
  if (!chapter) return null;
  const body = chapter.final || chapter.draft || '';
  const quote = String(raw?.quote || '').trim();
  if (!body) return { chapter_id: chapter.id, chapter_idx: chapter.idx, paragraph_index: 0, quote: '' };
  if (!quote) return { chapter_id: chapter.id, chapter_idx: chapter.idx, paragraph_index: 0, quote: '' };
  const pos = body.indexOf(quote);
  if (pos < 0) return null;
  return {
    chapter_id: chapter.id,
    chapter_idx: chapter.idx,
    paragraph_index: paragraphIndexAt(body, pos),
    quote,
  };
}

/**
 * 流式版对话：闲聊/提要求走指令解析，改稿/续写走辅助写作通道。
 * 同一条通道只做一次预扣，失败/中断由网关统一退款。
 */
export async function runChatCommand(
  u: User,
  workId: number,
  message: string,
  opts?: {
    stream?: boolean;
    signal?: AbortSignal;
    onDelta?: (text: string) => void;
    intent?: ChatIntent;
    assistMode?: AssistMode;
    chapterId?: number | null;
    selection?: { start: number; end: number } | null;
    modelId?: number | null;
  }
) {
  const db = getDb();
  const text = message.trim();
  if (!text) throw new Error('请输入指令');
  const tooLong = overChatInputLimit(text);
  if (tooLong) throw new Error(tooLong);
  const intent: ChatIntent = opts?.intent && ['chat', 'request', 'revise', 'continue'].includes(opts.intent) ? opts.intent : 'chat';

  const chapter = opts?.chapterId
    ? (db.prepare(`SELECT * FROM chapters WHERE id = ? AND work_id = ?`).get(opts.chapterId, workId) as Chapter | undefined)
    : (db
        .prepare(`SELECT * FROM chapters WHERE work_id = ? AND status != 'final' ORDER BY idx LIMIT 1`)
        .get(workId) as Chapter | undefined) ||
      (db.prepare(`SELECT * FROM chapters WHERE work_id = ? ORDER BY idx DESC LIMIT 1`).get(workId) as Chapter | undefined);

  // 先把作者的话落库，再生成：生成失败也能看到自己说了什么
  const userMsgId = Number(
    db
      .prepare(
        `INSERT INTO chat_messages (work_id, user_id, role, content, actions, intent, model_id, chapter_id) VALUES (?, ?, 'user', ?, '[]', ?, ?, ?)`
      )
      .run(workId, u.id, text, intent, opts?.modelId ?? null, chapter?.id ?? null).lastInsertRowid
  );

  const meta: Record<string, any> = { input_message_id: userMsgId };
  let reply = '';
  let proposal = '';
  let actions: any[] = [];
  let locus: ChatLocus | null = null;
  let result: { cost: number; modelLabel: string; via: string } = { cost: 0, modelLabel: '', via: '' };

  if (intent === 'revise' || intent === 'continue') {
    if (!chapter) throw new Error('这部作品还没有章节，先去大纲规划建章');
    const body = chapter.final || chapter.draft || '';
    if (!body.trim()) throw new Error('本章还没有正文，先写一点或去写作台生成');
    if (chapter.status === 'final') throw new Error('本章已定稿，请先重新修订再让 AI 改稿');
    const mode: AssistMode =
      intent === 'continue'
        ? opts?.assistMode && ['continue', 'from'].includes(opts.assistMode)
          ? opts.assistMode
          : 'continue'
        : opts?.assistMode && ['polish', 'expand', 'condense', 'rewrite'].includes(opts.assistMode)
          ? opts.assistMode
          : 'rewrite';
    const selection = opts?.selection ?? null;
    const res = await runAssist(
      u,
      workId,
      chapter.id,
      mode,
      body,
      selection,
      text,
      [],
      { stream: opts?.stream, signal: opts?.signal, onDelta: opts?.onDelta, modelId: opts?.modelId ?? null }
    );
    proposal = (res.content || '').trim();
    if (!proposal) throw new Error('模型没有返回可用文本，请换个模型或缩短要求再试');
    const pos = selection?.start ?? body.length;
    locus = {
      chapter_id: chapter.id,
      chapter_idx: chapter.idx,
      paragraph_index: paragraphIndexAt(body, pos),
      quote: selection ? body.slice(selection.start, selection.end).slice(0, 40) : quoteAt(body, pos),
    };
    reply = intent === 'revise' ? '已按你的要求改好这一处，确认后再写入正文。' : '已续写一段，确认后再写入正文。';
    result = {
      cost: res.meta?.cost ?? 0,
      modelLabel: res.meta?.model ?? '',
      via: res.meta?.via ?? '',
    };
    meta.mode = mode;
  } else {
    const summary = db
      .prepare(`SELECT * FROM chat_summaries WHERE work_id = ? AND user_id = ? ORDER BY id DESC LIMIT 1`)
      .get(workId, u.id) as ChatSummary | undefined;
    const recent = db
      .prepare(
        `SELECT role, content FROM chat_messages WHERE work_id = ? AND user_id = ? AND id < ? ORDER BY id DESC LIMIT 6`
      )
      .all(workId, u.id, userMsgId)
      .reverse() as { role: string; content: string }[];
    const context = memoryContextForChat(workId, recent, {
      summary: summary?.summary,
      chapterId: chapter?.id ?? null,
    });
    const base = {
      taskKey: 'chat_command',
      prompt: chatPrompt(text, context),
      user: u as any,
      module: '对话即创作' as const,
      workId,
      chapterId: chapter?.id ?? null,
      expectedOutputTokens: 600,
      maxTokens: 1600,
      useCache: false,
      modelId: opts?.modelId ?? null,
    };
    const gen =
      opts?.stream && opts.onDelta
        ? await generateStream({ ...base, signal: opts?.signal }, opts.onDelta)
        : await generate(base);
    const parsed = extractJSON<{ reply: string; actions: any[]; intent?: ChatIntent; proposal?: string; locus?: any }>(
      gen.content,
      { reply: gen.content, actions: [] }
    );
    actions = (Array.isArray(parsed.actions) ? parsed.actions : []).slice(0, 3);
    proposal = String(parsed.proposal || '').trim();
    reply = parsed.reply || '我收到了。';
    locus = resolveLocus(db, workId, parsed.locus);
    result = { cost: gen.cost, modelLabel: gen.modelLabel, via: gen.via };
    meta.parsed_intent = parsed.intent || intent;
  }

  meta.locus = locus;
  meta.cost = result.cost;
  meta.model = result.modelLabel;
  meta.via = result.via;

  const assistantId = Number(
    db
      .prepare(
        `INSERT INTO chat_messages (work_id, user_id, role, content, actions, intent, model_id, chapter_id, proposal, proposal_status, meta)
         VALUES (?, ?, 'assistant', ?, ?, ?, ?, ?, ?, '', ?)`
      )
      .run(
        workId,
        u.id,
        reply,
        JSON.stringify(actions),
        intent,
        opts?.modelId ?? null,
        locus?.chapter_id ?? chapter?.id ?? null,
        proposal,
        JSON.stringify(meta)
      ).lastInsertRowid
  );
  revalidatePath(`/app/works/${workId}`);
  return {
    messageId: assistantId,
    reply,
    actions,
    proposal,
    locus,
    intent,
    meta: { cost: result.cost, model: result.modelLabel, via: result.via },
  };
}

/** 长对话压缩：把最近 8 条以外的旧消息压成一份摘要，后续只带摘要 + 最近几条 */
export async function compressChatAction(workId: number, modelId?: number | null) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    const db = getDb();
    const prev = db
      .prepare(`SELECT * FROM chat_summaries WHERE work_id = ? AND user_id = ? ORDER BY id DESC LIMIT 1`)
      .get(workId, u.id) as ChatSummary | undefined;
    const through = prev?.through_message_id ?? 0;
    const rows = db
      .prepare(`SELECT * FROM chat_messages WHERE work_id = ? AND user_id = ? AND id > ? ORDER BY id ASC`)
      .all(workId, u.id, through) as ChatMessage[];
    if (rows.length <= 8) return { ok: false as const, error: '对话还不长，先不用压缩' };
    const older = rows.slice(0, rows.length - 8);
    const history = older
      .map((m) => `${m.role === 'user' ? '作者' : 'AI'}：${m.content.slice(0, 220)}`)
      .join('\n')
      .slice(-4500);
    const gen = await generate({
      taskKey: 'chat.summary',
      prompt: chatSummaryPrompt(history),
      user: u,
      module: '对话即创作',
      workId,
      expectedOutputTokens: 300,
      maxTokens: 700,
      useCache: false,
      modelId: modelId ?? null,
    });
    const summary = gen.content.trim();
    if (!summary) return { ok: false as const, error: '模型没有返回摘要，请稍后重试' };
    db.prepare(`DELETE FROM chat_summaries WHERE work_id = ? AND user_id = ?`).run(workId, u.id);
    db.prepare(
      `INSERT INTO chat_summaries (work_id, user_id, through_message_id, covered_count, summary, model_id) VALUES (?, ?, ?, ?, ?, ?)`
    ).run(workId, u.id, older[older.length - 1].id, (prev?.covered_count ?? 0) + older.length, summary, modelId ?? null);
    revalidatePath(`/app/works/${workId}`);
    return { ok: true as const, summary, covered: older.length, cost: gen.cost };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : '压缩失败' };
  }
}

/** 把一条文本提案写进正文：插入定位段后 / 追加末尾 / 替换选区 */
export async function applyChatProposalAction(
  workId: number,
  messageId: number,
  opts: { chapterId: number; mode: 'append' | 'insertAt' | 'replaceRange'; start?: number; end?: number }
) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    const db = getDb();
    const msg = db
      .prepare(`SELECT * FROM chat_messages WHERE id = ? AND work_id = ? AND user_id = ?`)
      .get(messageId, workId, u.id) as ChatMessage | undefined;
    if (!msg || !msg.proposal.trim()) return { ok: false, error: '这条消息没有可写入的文本' };
    const chapter = db.prepare(`SELECT * FROM chapters WHERE id = ? AND work_id = ?`).get(opts.chapterId, workId) as Chapter | undefined;
    if (!chapter) return { ok: false, error: '章节不存在' };
    if (chapter.status === 'final') return { ok: false, error: '本章已定稿，请先重新修订再插入' };
    const body = chapter.draft || '';
    const proposal = msg.proposal.trim();
    let next = '';
    if (opts.mode === 'replaceRange') {
      const start = Math.max(0, Math.min(Number(opts.start) || 0, body.length));
      const end = Math.max(start, Math.min(Number(opts.end) || 0, body.length));
      if (end <= start) return { ok: false, error: '先在右侧正文里选中要替换的段落' };
      next = body.slice(0, start) + proposal + body.slice(end);
    } else if (opts.mode === 'insertAt') {
      const at = Math.max(0, Math.min(Number(opts.start) || 0, body.length));
      const before = body.slice(0, at);
      const after = body.slice(at);
      const sepBefore = before && !before.endsWith('\n') ? '\n\n' : '';
      const sepAfter = after && !after.startsWith('\n') ? '\n\n' : '';
      next = before + sepBefore + proposal + sepAfter + after;
    } else {
      next = body.trimEnd() + (body.trim() ? '\n\n' : '') + proposal;
    }
    const saved = await saveChapterContentAction(chapter.id, next, false);
    if (!saved.ok) return { ok: false, error: saved.error || '写入失败' };
    recordWriteIntent({
      workId,
      userId: u.id,
      source: 'chat',
      kind: 'chapter_body',
      targetType: 'chapter',
      targetId: chapter.id,
      targetLabel: `第 ${chapter.idx} 章正文`,
      before: JSON.stringify({ draft: body }),
      after: JSON.stringify({ draft: next }),
      meta: { mode: opts.mode, messageId },
    });
    db.prepare(`UPDATE chat_messages SET proposal_status = 'applied' WHERE id = ?`).run(messageId);
    logActivity(
      workId,
      u.id,
      'chat_apply',
      `对话提案写入第 ${chapter.idx} 章《${chapter.title}》· ${opts.mode === 'replaceRange' ? '替换选区' : opts.mode === 'insertAt' ? '插入定位处' : '追加末尾'}`,
      { chapterId: chapter.id, messageId, words: saved.words }
    );
    revalidatePath(`/app/works/${workId}`);
    return { ok: true, words: saved.words, content: next };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '写入失败' };
  }
}

/** 另存为草稿：不碰正文，进草稿箱 */
export async function saveChatDraftAction(workId: number, messageId: number) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    const db = getDb();
    const msg = db
      .prepare(`SELECT * FROM chat_messages WHERE id = ? AND work_id = ? AND user_id = ?`)
      .get(messageId, workId, u.id) as ChatMessage | undefined;
    if (!msg || !msg.proposal.trim()) return { ok: false, error: '这条消息没有可保存的文本' };
    const id = Number(
      db
        .prepare(`INSERT INTO ai_drafts (work_id, chapter_id, message_id, content, kind) VALUES (?, ?, ?, ?, 'proposal')`)
        .run(workId, msg.chapter_id, messageId, msg.proposal.trim()).lastInsertRowid
    );
    db.prepare(`UPDATE chat_messages SET proposal_status = 'drafted' WHERE id = ?`).run(messageId);
    revalidatePath(`/app/works/${workId}`);
    return { ok: true, draftId: id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '保存草稿失败' };
  }
}

export async function discardChatProposalAction(workId: number, messageId: number) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    getDb()
      .prepare(`UPDATE chat_messages SET proposal_status = 'discarded' WHERE id = ? AND work_id = ? AND user_id = ?`)
      .run(messageId, workId, u.id);
    revalidatePath(`/app/works/${workId}`);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '操作失败' };
  }
}

export async function discardDraftAction(workId: number, draftId: number) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    getDb().prepare(`UPDATE ai_drafts SET status = 'discarded' WHERE id = ? AND work_id = ?`).run(draftId, workId);
    revalidatePath(`/app/works/${workId}`);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '操作失败' };
  }
}

export async function acceptChatAction(workId: number, messageId: number, actionIndex: number) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    const db = getDb();
    const msg = db
      .prepare(`SELECT * FROM chat_messages WHERE id = ? AND work_id = ? AND user_id = ?`)
      .get(messageId, workId, u.id) as any;
    if (!msg) return { ok: false, error: '消息不存在' };
    const actions = parseJSON<any[]>(msg.actions, []);
    const action = actions[actionIndex];
    if (!action) return { ok: false, error: '动作不存在' };
    if (action.status === 'applied') return { ok: false, error: '这条改动已经落盘' };

    let detail = '';
    if (action.type === 'rule_add') {
      const payload = action.payload || {};
      const info = db
        .prepare(`INSERT INTO world_rules (work_id, category, content, rule_type, referenced) VALUES (?, ?, ?, 'blank', 0)`)
        .run(workId, payload.category || '留白', payload.content || action.summary || '新增规则');
      recordWriteIntent({
        workId,
        userId: u.id,
        source: 'chat',
        kind: 'rule_add',
        targetType: 'world_rule',
        targetId: Number(info.lastInsertRowid),
        targetLabel: payload.category || '留白',
        before: '{}',
        after: JSON.stringify({ content: payload.content || action.summary || '' }),
      });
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
      recordWriteIntent({
        workId,
        userId: u.id,
        source: 'chat',
        kind: 'character_update',
        targetType: 'character',
        targetId: ch.id,
        targetLabel: target,
        before: JSON.stringify({ profile: ch.profile, current_state: ch.current_state }),
        after: JSON.stringify({ profile: JSON.stringify(merged) }),
      });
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
      recordWriteIntent({
        workId,
        userId: u.id,
        source: 'chat',
        kind: 'chapter_task',
        targetType: 'chapter',
        targetId: ch.id,
        targetLabel: `第 ${ch.idx} 章任务卡`,
        before: JSON.stringify({ task_card: before }),
        after: JSON.stringify({ task_card: after }),
      });
      action.before = before;
      action.after = after;
      detail = `已更新第 ${ch.idx} 章任务卡`;
    } else if (action.type === 'chapter_generate') {
      const idx = chapterIdxFrom(action.target || '') ?? chapterIdxFrom(action.summary || '');
      const ch = idx
        ? (db.prepare(`SELECT * FROM chapters WHERE work_id = ? AND idx = ?`).get(workId, idx) as Chapter)
        : (db.prepare(`SELECT * FROM chapters WHERE work_id = ? ORDER BY idx ASC LIMIT 1`).get(workId) as Chapter);
      if (!ch) return { ok: false, error: '未找到目标章节' };
      actions[actionIndex] = { ...action, status: 'applied', delegated: true, chapterId: ch.id, chapterIdx: ch.idx };
      db.prepare(`UPDATE chat_messages SET actions = ? WHERE id = ?`).run(JSON.stringify(actions), messageId);
      db.prepare(
        `INSERT INTO chat_messages (work_id, user_id, role, content, actions, intent) VALUES (?, ?, 'assistant', ?, '[]', 'request')`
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
      `INSERT INTO chat_messages (work_id, user_id, role, content, actions, intent) VALUES (?, ?, 'assistant', ?, '[]', 'request')`
    ).run(workId, u.id, `${detail}。改动已落盘，可在对应面板复核。`);
    revalidatePath(`/app/works/${workId}`);
    return { ok: true, detail, actions };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '执行失败' };
  }
}

/** 清空本人的对话记录：其他协作者的线程不受影响，已写入正文的内容不受影响 */
export async function clearChatAction(workId: number) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    const db = getDb();
    db.prepare(`DELETE FROM chat_messages WHERE work_id = ? AND user_id = ?`).run(workId, u.id);
    db.prepare(`DELETE FROM chat_summaries WHERE work_id = ? AND user_id = ?`).run(workId, u.id);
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
    const msg = db
      .prepare(`SELECT * FROM chat_messages WHERE id = ? AND work_id = ? AND user_id = ?`)
      .get(messageId, workId, u.id) as any;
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

/** 四类设定各自的默认条数：卷纲与力量体系天然只有一份；卷纲的 count 口径是「本卷规划多少章」 */
const SETUP_COUNT: Record<SetupTarget, number> = { outline: 20, world: 6, characters: 4, power: 1 };

/**
 * 对话里「帮我搭个大纲 / 补全世界观」：直接走与「设定构建」相同的生成函数与提示词模板，
 * 产出结构化草案并记入对话，但不写入任何作品数据。确认（applySetupDraftAction）后才落库。
 */
export async function generateSetupChatAction(
  workId: number,
  target: SetupTarget,
  message: string,
  modelId: number | null = null
) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    const text = message.trim();
    if (!text) return { ok: false as const, error: '先写清要搭哪类设定' };
    const tooLong = overChatInputLimit(text);
    if (tooLong) return { ok: false as const, error: tooLong };
    const kind = SETUP_TARGET_KIND[target];
    if (!kind) return { ok: false as const, error: '未知的设定类型' };

    const res = await generatePrepDraft(
      u,
      workId,
      kind,
      { requirement: text, count: SETUP_COUNT[target] },
      modelId,
      () => undefined
    );
    const draft = res.draft as any;
    const items: unknown[] =
      target === 'outline'
        ? draft && typeof draft === 'object' && (draft as any).title
          ? [draft]
          : []
        : target === 'power'
          ? draft
            ? [draft]
            : []
          : target === 'world'
            ? Array.isArray(draft)
              ? draft
              : draft?.world || []
            : Array.isArray(draft)
              ? draft
              : draft?.characters || [];
    if (!items.length) return { ok: false as const, error: '模型没有产出可用内容，补充要求后再试一次' };

    const label = SETUP_TARGET_LABEL[target];
    const summary = target === 'outline' || target === 'power' ? `${label}草案` : `${items.length} 条${label}草案`;
    const db = getDb();
    const userMsgId = Number(
      db
        .prepare(
          `INSERT INTO chat_messages (work_id, user_id, role, content, actions, intent, model_id, meta)
           VALUES (?, ?, 'user', ?, '[]', 'setup', ?, ?)`
        )
        .run(workId, u.id, text, modelId ?? null, JSON.stringify({ target })).lastInsertRowid
    );

    const proposal = JSON.stringify({
      target,
      items,
      cost: res.meta?.cost ?? 0,
      model: res.meta?.model ?? '',
    });
    const assistantId = Number(
      db
        .prepare(
          `INSERT INTO chat_messages (work_id, user_id, role, content, actions, intent, model_id, proposal, proposal_status, meta)
           VALUES (?, ?, 'assistant', ?, '[]', 'setup', ?, ?, 'pending', ?)`
        )
        .run(
          workId,
          u.id,
          `已生成${summary}。勾选需要的条目、按需修改后再采纳；不采纳不会写入作品。`,
          modelId ?? null,
          proposal,
          JSON.stringify({ target, cost: res.meta?.cost ?? 0, model: res.meta?.model ?? '', input_message_id: userMsgId })
        ).lastInsertRowid
    );

    logActivity(workId, u.id, 'chat_apply', `对话生成${summary} · 待确认`, { target, messageId: assistantId });
    revalidatePath(`/app/works/${workId}`);
    return {
      ok: true as const,
      messageId: assistantId,
      items,
      target,
      cost: res.meta?.cost ?? 0,
      model: res.meta?.model ?? '',
    };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : '生成设定草案失败' };
  }
}

/** 单条重生成 / 行内编辑后，把最新草案写回对话消息，刷新页面也不丢 */
export async function updateSetupProposalAction(workId: number, messageId: number, proposal: string) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    const parsed = extractJSON<any>(proposal, null);
    if (!parsed || !SETUP_TARGET_KIND[parsed.target as SetupTarget] || !Array.isArray(parsed.items)) {
      return { ok: false as const, error: '草案格式不正确' };
    }
    if (proposal.length > 300_000) return { ok: false as const, error: '草案内容过大' };
    const db = getDb();
    const row = db
      .prepare(`SELECT proposal_status FROM chat_messages WHERE id = ? AND work_id = ? AND user_id = ?`)
      .get(messageId, workId, u.id) as { proposal_status: string } | undefined;
    if (!row) return { ok: false as const, error: '消息不存在' };
    if (row.proposal_status !== 'pending') return { ok: false as const, error: '这份草案已处理过' };
    db.prepare(`UPDATE chat_messages SET proposal = ? WHERE id = ?`).run(JSON.stringify(parsed), messageId);
    return { ok: true as const };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : '保存草案失败' };
  }
}

/**
 * 采纳勾选的草案条目：调用与「设定构建」完全相同的保存动作，逐条写库；
 * 部分失败时保留成功项并回报失败原因。
 */
export async function applySetupDraftAction(workId: number, messageId: number, target: SetupTarget, items: unknown[]) {
  try {
    const u = await user();
    assertWorkOwner(workId, u);
    if (!SETUP_TARGET_KIND[target]) return { ok: false as const, error: '未知的设定类型' };
    if (!Array.isArray(items) || !items.length) return { ok: false as const, error: '还没有勾选要写入的条目' };
    if (items.length > 30) return { ok: false as const, error: '一次最多写入 30 条' };

    let applied = 0;
    const errors: string[] = [];
    for (const raw of items) {
      const conv = setupItemPayload(target, raw);
      if (!conv.ok) {
        errors.push(conv.error);
        continue;
      }
      const value = conv.value as any;
      if (target === 'world') {
        const res = await saveRule(workId, value);
        if (res.ok) applied++;
        else errors.push(res.error || '规则写入失败');
      } else if (target === 'characters') {
        const res = await saveCharacter(workId, value);
        if (res.ok) applied++;
        else errors.push(res.error || '人物卡写入失败');
      } else if (target === 'power') {
        const res = await savePowerSystem(workId, value.name, value.tiers);
        if (res.ok) applied++;
        else errors.push(res.error || '力量体系写入失败');
      } else {
        const res = await saveVolume(workId, value);
        if (res.ok) applied++;
        else errors.push(res.error || '卷纲写入失败');
      }
    }

    if (applied > 0) {
      getDb()
        .prepare(
          `UPDATE chat_messages SET proposal_status = 'applied'
           WHERE id = ? AND work_id = ? AND user_id = ? AND proposal_status = 'pending'`
        )
        .run(messageId, workId, u.id);
      logActivity(workId, u.id, 'chat_apply', `对话采纳${SETUP_TARGET_LABEL[target]}草案 ${applied} 条`, {
        target,
        applied,
      });
      revalidatePath(`/app/works/${workId}`);
    }
    return {
      ok: true as const,
      applied,
      errors,
      detail: applied ? `已写入 ${applied} 条${SETUP_TARGET_LABEL[target]}` : '没有条目写入',
    };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : '写入失败' };
  }
}
