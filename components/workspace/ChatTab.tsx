'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  CornerDownRight,
  FileEdit,
  Loader2,
  Maximize2,
  Minimize2,
  PenLine,
  RefreshCw,
  Save,
  Send,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type { WorkspaceData } from '@/lib/workspace';
import type { ChatMessage } from '@/lib/types';
import {
  acceptChatAction,
  applyChatProposalAction,
  applySetupDraftAction,
  clearChatAction,
  compressChatAction,
  discardChatProposalAction,
  discardDraftAction,
  generateSetupChatAction,
  rejectChatAction,
  saveChatDraftAction,
  updateSetupProposalAction,
} from '@/lib/actions/chat';
import { getChapterContentAction, saveChapterContentAction } from '@/lib/actions/write';
import type { AssistMode } from '@/lib/ai/cowrite';
import {
  INTENT_DESC,
  INTENT_LABEL,
  SETUP_TARGET_KIND,
  SETUP_TARGET_LABEL,
  SETUP_TARGETS,
  detectSetupTarget,
  insertionOffsetForLocus,
  type ChatIntent,
  type ChatLocus,
  type SetupTarget,
} from '@/lib/chat';
import { Badge, Card } from '@/components/ui/primitives';
import { ConfirmButton } from '@/components/ui/Modal';
import { Select } from '@/components/ui/Select';
import { ChipGroup } from '@/components/ui/ChipGroup';
import { PreviewPanel, PreviewPick } from '@/components/ui/PreviewPanel';
import { useToast } from '@/components/ui/Toast';
import { cn, countWords, fmt, parseJSON, timeAgo, wordDiff } from '@/lib/utils';

const ACTION_LABEL: Record<string, string> = {
  rule_add: '新增规则',
  character_update: '更新角色档案',
  chapter_update: '修改章节任务卡',
  chapter_generate: '生成章节初稿',
};
const SUPPORTED_ACTIONS = Object.keys(ACTION_LABEL);

const REVISE_MODES: { value: AssistMode; label: string }[] = [
  { value: 'rewrite', label: '改写' },
  { value: 'polish', label: '润色' },
  { value: 'expand', label: '扩写' },
  { value: 'condense', label: '缩写' },
];
const CONTINUE_MODES: { value: AssistMode; label: string }[] = [
  { value: 'continue', label: '顺接' },
  { value: 'from', label: '按意图' },
];

/** 从尚未完成的 JSON 流里实时抠出 reply 字段 */
function extractReply(partial: string): string {
  const m = partial.match(/"reply"\s*:\s*"/);
  if (!m) return '';
  const raw = partial.slice(m.index! + m[0].length);
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === '"') break;
    if (ch === '\\' && i + 1 < raw.length) {
      const n = raw[i + 1];
      if (n === 'n') {
        out += '\n';
        i++;
      } else if (n === 't') {
        out += '\t';
        i++;
      } else if (n === '"') {
        out += '"';
        i++;
      } else if (n === '\\') {
        out += '\\';
        i++;
      } else if (n === 'u' && i + 5 < raw.length) {
        out += String.fromCharCode(parseInt(raw.slice(i + 2, i + 6), 16));
        i += 5;
      } else out += ch;
    } else out += ch;
  }
  return out;
}

/** 章节标题里常自带「第N章」，下拉里再拼一次就重复了 */
function chapterName(title: string) {
  return title.replace(/^第\s*\d+\s*章[\s·:：.-]*/, '').trim() || title;
}

export default function ChatTab({ data }: { data: WorkspaceData }) {
  const { work, chapters, chat, chatSummary, drafts } = data;
  const textModels = data.models.filter((m) => m.kind === 'text' && m.enabled);
  const editable = chapters.filter((c) => c.status !== 'final');
  const [chapterId, setChapterId] = useState<number>(editable[0]?.id ?? chapters[0]?.id ?? 0);
  const chapter = chapters.find((c) => c.id === chapterId);
  const [content, setContent] = useState('');
  const [bodyLoading, setBodyLoading] = useState(true);
  const [dirty, setDirty] = useState(false);
  const [selection, setSelection] = useState({ start: 0, end: 0 });
  const [intent, setIntent] = useState<ChatIntent>('request');
  const [setupTarget, setSetupTarget] = useState<SetupTarget>('outline');
  const [assistMode, setAssistMode] = useState<AssistMode>('rewrite');
  const [modelId, setModelId] = useState<number>(data.preferredModelId ?? textModels[0]?.id ?? 0);
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [streamText, setStreamText] = useState('');
  const [optimistic, setOptimistic] = useState<ChatMessage[]>([]);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [appliedId, setAppliedId] = useState<number | null>(null);
  const [view, setView] = useState<'chat' | 'editor'>('chat');
  const [expanded, setExpanded] = useState(false);
  const [showDrafts, setShowDrafts] = useState(false);
  const [pending, start] = useTransition();
  const abortRef = useRef<AbortController | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const router = useRouter();
  const { toast } = useToast();

  const messages = optimistic.length ? [...chat, ...optimistic] : chat;
  const selectedText = content.slice(selection.start, selection.end).trim();
  const visualIntent = intent === 'revise' || intent === 'continue';
  const modeOptions = intent === 'revise' ? REVISE_MODES : CONTINUE_MODES;
  const sinceSummary = chat.filter((m) => m.id > (chatSummary?.through_message_id ?? 0)).length;
  const canEdit = data.workRole === 'owner' || data.workRole === 'editor';

  useEffect(() => {
    if (intent === 'revise' && !['rewrite', 'polish', 'expand', 'condense'].includes(assistMode)) setAssistMode('rewrite');
    if (intent === 'continue' && !['continue', 'from'].includes(assistMode)) setAssistMode('continue');
  }, [intent, assistMode]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [chat.length, pending, optimistic.length, streaming]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const loadBody = async (id: number) => {
    if (!id) return '';
    setBodyLoading(true);
    const res = await getChapterContentAction(id);
    setBodyLoading(false);
    if (!res.ok) {
      toast(res.error || '读取正文失败', 'error');
      return '';
    }
    setContent(res.content ?? '');
    return res.content ?? '';
  };

  useEffect(() => {
    if (chapterId) void loadBody(chapterId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chapterId]);

  const switchChapter = (id: number) =>
    start(async () => {
      if (dirty && chapterId) {
        const saved = await saveChapterContentAction(chapterId, content, false);
        if (!saved.ok) {
          toast(saved.error || '保存失败，已取消切换', 'error');
          return;
        }
      }
      setChapterId(id);
      setDirty(false);
      setSelection({ start: 0, end: 0 });
    });

  const saveBody = () =>
    start(async () => {
      if (!chapterId) return;
      const res = await saveChapterContentAction(chapterId, content, false);
      if (res.ok) {
        toast('草稿已保存', 'success');
        setDirty(false);
        router.refresh();
      } else toast(res.error || '保存失败', 'error');
    });

  /** 对话里搭设定：与「设定构建」共用生成逻辑，产出只进预览，确认后才由 applySetupDraftAction 落库 */
  const runSetup = (message: string, target: SetupTarget) => {
    setInput('');
    setStreaming(true);
    setOptimistic([
      {
        id: -Date.now(),
        work_id: work.id,
        user_id: data.viewerId ?? 0,
        role: 'user',
        content: message,
        actions: '[]',
        intent: 'setup',
        model_id: modelId || null,
        chapter_id: null,
        proposal: '',
        proposal_status: '',
        meta: JSON.stringify({ target }),
        created_at: new Date().toISOString(),
      },
    ]);
    start(async () => {
      const res = await generateSetupChatAction(work.id, target, message, modelId || null);
      setStreaming(false);
      setOptimistic([]);
      if (!res.ok) {
        toast(res.error || '生成设定草案失败', 'error');
        setInput(message);
        return;
      }
      toast(`已生成${SETUP_TARGET_LABEL[target]}草案 · ${res.cost} 积分，勾选并确认后才写入`, 'success');
      router.refresh();
    });
  };

  const send = (text?: string) => {
    const message = (text ?? input).trim();
    if (!message || streaming || pending || !canEdit) return;
    // 搭设定：显式选项，或从「帮我搭个大纲 / 补全世界观」这类话里自动识别目标
    const setupIntent = intent === 'setup' ? setupTarget : intent === 'chat' || intent === 'request' ? detectSetupTarget(message) : null;
    if (setupIntent) {
      if (intent !== 'setup') toast(`识别为「${SETUP_TARGET_LABEL[setupIntent]}」设定，先出草案`, 'success');
      runSetup(message, setupIntent);
      return;
    }
    if (visualIntent && !chapter) {
      toast('先选择章节，再让 AI 改稿或续写', 'error');
      return;
    }
    setOptimistic([
      {
        id: -Date.now(),
        work_id: work.id,
        user_id: data.viewerId ?? 0,
        role: 'user',
        content: message,
        actions: '[]',
        intent,
        model_id: modelId || null,
        chapter_id: chapterId || null,
        proposal: '',
        proposal_status: '',
        meta: '{}',
        created_at: new Date().toISOString(),
      },
    ]);
    setInput('');
    setStreaming(true);
    setStreamText('');
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    (async () => {
      try {
        const res = await fetch('/api/chat/stream', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: ac.signal,
          body: JSON.stringify({
            workId: work.id,
            message,
            intent,
            assistMode: visualIntent ? assistMode : undefined,
            chapterId: chapterId || null,
            selection: visualIntent ? selection : null,
            modelId: modelId || null,
          }),
        });
        if (!res.ok || !res.body) {
          const payload = await res.json().catch(() => ({ error: '指令解析失败' }));
          throw new Error(payload.error || `指令解析失败（${res.status}）`);
        }
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buf = '';
        let acc = '';
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          const lines = buf.split('\n\n');
          buf = lines.pop() || '';
          for (const line of lines) {
            if (!line.startsWith('data: ')) continue;
            const piece = JSON.parse(line.slice(6));
            if (piece.type === 'delta') {
              acc += piece.text;
              setStreamText(visualIntent ? acc : extractReply(acc));
            }
            if (piece.type === 'result') {
              toast(piece.meta?.cost ? `已完成 · ${piece.meta.cost} 积分` : '已完成', 'success');
              router.refresh();
            }
            if (piece.type === 'error') throw new Error(piece.error);
          }
        }
      } catch (e) {
        if ((e as Error).name !== 'AbortError') {
          toast((e as Error).message || '指令解析失败', 'error');
          setInput(message);
        }
      } finally {
        setStreaming(false);
        setStreamText('');
        setOptimistic([]);
      }
    })();
  };

  const accept = (messageId: number, index: number) =>
    start(async () => {
      setBusyKey(`${messageId}-${index}`);
      try {
        const res = await acceptChatAction(work.id, messageId, index);
        if (!res.ok) {
          toast(res.error || '执行失败', 'error');
          return;
        }
        if ('redirect' in res && res.redirect) {
          toast(res.detail || '已转交写作台', 'success');
          router.push(res.redirect);
          return;
        }
        toast(res.detail || '改动已落盘', 'success');
        router.refresh();
      } finally {
        setBusyKey(null);
      }
    });

  const reject = (messageId: number, index: number) =>
    start(async () => {
      setBusyKey(`${messageId}-${index}`);
      try {
        const res = await rejectChatAction(work.id, messageId, index);
        if (res.ok) {
          toast('已放弃这条改动', 'success');
          router.refresh();
        } else toast(res.error || '操作失败', 'error');
      } finally {
        setBusyKey(null);
      }
    });

  const applyProposal = (msg: ChatMessage, mode: 'append' | 'insertAt' | 'replaceRange') => {
    start(async () => {
      setBusyKey(`proposal-${msg.id}`);
      try {
        const meta = parseJSON<{ locus?: ChatLocus }>(msg.meta, {});
        const locus = meta.locus ?? null;
        const targetId = mode === 'replaceRange' || mode === 'append' ? chapterId : locus?.chapter_id ?? chapterId;
        const body = targetId === chapterId ? content : ((await loadBody(targetId)) || '');
        if (!targetId || !body) {
          toast('目标章节没有正文，先写一点再插入', 'error');
          return;
        }
        let start: number | undefined;
        let end: number | undefined;
        if (mode === 'insertAt') start = insertionOffsetForLocus(body, locus);
        if (mode === 'replaceRange') {
          if (targetId !== chapterId || selection.end <= selection.start) {
            toast('先在右侧正文里选中要替换的段落，再点替换', 'error');
            return;
          }
          start = selection.start;
          end = selection.end;
        }
        if (targetId !== chapterId) {
          setChapterId(targetId);
          setSelection({ start: 0, end: 0 });
        }
        const res = await applyChatProposalAction(work.id, msg.id, { chapterId: targetId, mode, start, end });
        if (!res.ok) {
          toast(res.error || '写入失败', 'error');
          return;
        }
        setContent(res.content ?? body);
        setDirty(false);
        setAppliedId(msg.id);
        window.setTimeout(() => setAppliedId((cur) => (cur === msg.id ? null : cur)), 1800);
        toast(`已写入第 ${chapters.find((c) => c.id === targetId)?.idx ?? '?'} 章`, 'success');
        router.refresh();
      } finally {
        setBusyKey(null);
      }
    });
  };

  const saveDraft = (msg: ChatMessage) =>
    start(async () => {
      setBusyKey(`draft-${msg.id}`);
      try {
        const res = await saveChatDraftAction(work.id, msg.id);
        if (res.ok) {
          toast('已存入草稿箱', 'success');
          setShowDrafts(true);
          router.refresh();
        } else toast(res.error || '保存失败', 'error');
      } finally {
        setBusyKey(null);
      }
    });

  const clearAll = () =>
    start(async () => {
      const res = await clearChatAction(work.id);
      if (res.ok) {
        toast('本人的对话已清空，正文与其他成员记录不受影响', 'success');
        router.refresh();
      } else toast(res.error || '清空失败', 'error');
    });

  const compress = () =>
    start(async () => {
      const res = await compressChatAction(work.id, modelId || null);
      if (res.ok) {
        toast(`压缩完成 · ${res.covered} 条旧消息 · ${res.cost} 积分`, 'success');
        router.refresh();
      } else toast(res.error || '压缩失败', 'error');
    });

  const updateSelection = (el: HTMLTextAreaElement) => {
    setSelection({ start: el.selectionStart ?? 0, end: el.selectionEnd ?? 0 });
  };

  const suggestions =
    intent === 'chat'
      ? ['梳理这一卷的主要矛盾', `第 ${chapter?.idx ?? 1} 章节奏有什么问题`, '列出还没回收的伏笔']
      : intent === 'request'
        ? [`给${data.characters[0]?.name || '主角'}加一个怕水的设定`, `给第 ${chapter?.idx ?? 1} 章加一条任务要求`, '把主角的口头禅改成“死人不会说谎”']
        : intent === 'revise'
          ? ['把选中这段改得更有压迫感', '删掉解释性旁白，只留动作', '压缩到原来的七成']
          : ['顺着这个钩子往下写 300 字', '用两难处境收尾', '接一段环境描写，再切入对话'];

  return (
    <div className={cn('grid gap-4', !expanded && 'lg:grid-cols-[minmax(0,1fr)_400px]')}>
      <Card
        className={cn(
          '!flex !flex-col !p-0 overflow-hidden',
          expanded ? 'fixed inset-2 z-40' : 'h-[calc(100dvh-300px)] min-h-[440px]'
        )}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink-900/[0.06] px-4 py-3 sm:px-5">
          <div className="min-w-0">
            <h2 className="text-[14px] font-semibold text-ink-900">对话即创作</h2>
            <p className="mt-0.5 text-[10px] text-ink-400">说清意图，AI 给方案；确认后再写进正文，不静默改稿。</p>
          </div>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
            {textModels.length > 0 ? (
              <div className="flex items-center gap-1.5">
                <span className="hidden text-[9px] text-ink-400 sm:inline">模型</span>
                <Select
                  value={String(modelId)}
                  onChange={(v) => setModelId(Number(v))}
                  options={textModels.map((m) => ({ value: String(m.id), label: m.label, hint: m.is_default ? '默认' : undefined }))}
                  className="!w-auto !py-1.5 !text-[10.5px]"
                  menuWidth={220}
                  ariaLabel="选择模型"
                />
              </div>
            ) : (
              <Badge tone="red">无可用文本模型</Badge>
            )}

            {/* 上下文预算：平时只留一条 8 格细条，接近上限才变成可点的黄色提示 */}
            <div
              className="flex items-center gap-1.5"
              title={`最近 ${Math.min(sinceSummary, 8)} 条原文会随对话带入；超过 8 条建议压缩`}
            >
              <div className="flex items-center gap-[2px]" aria-hidden>
                {Array.from({ length: 8 }).map((_, i) => (
                  <span
                    key={i}
                    className={cn(
                      'h-[3px] w-[4px] rounded-[1px]',
                      i < Math.min(sinceSummary, 8)
                        ? sinceSummary > 8
                          ? 'bg-[#c58a3d]'
                          : 'bg-ink-900/25'
                        : 'bg-ink-900/[0.06]'
                    )}
                  />
                ))}
              </div>
              {sinceSummary > 8 ? (
                <button
                  type="button"
                  onClick={compress}
                  disabled={pending || streaming}
                  className="inline-flex items-center gap-1 rounded-full bg-[#fbf3e4] px-2 py-0.5 text-[9px] font-medium text-[#8a6417] transition hover:bg-[#f7ead2] disabled:opacity-60"
                >
                  <AlertTriangle size={9} /> 接近上限 · 压缩
                </button>
              ) : (
                <span className="text-[9px] text-ink-300">
                  {sinceSummary}/8
                </span>
              )}
            </div>

            <div className="ml-auto flex items-center gap-1">
              {chat.length > 0 && canEdit && (
                <ConfirmButton
                  onConfirm={clearAll}
                  confirmText="确认清空？"
                  title="清空本人的对话？"
                  desc="只删除你自己的对话与摘要；正文、草稿箱与其他协作者的记录不受影响。"
                  className="rounded-full px-2 py-1 text-[9px] text-ink-400 transition hover:bg-ink-900/[0.04] hover:text-seal-500"
                >
                  清空
                </ConfirmButton>
              )}
              <button
                onClick={() => setExpanded((v) => !v)}
                className="btn-ghost !px-2 !py-1 !text-[9.5px]"
                title={expanded ? '退出全屏' : '全屏写作'}
              >
                {expanded ? <Minimize2 size={11} /> : <Maximize2 size={11} />}
                <span className="max-sm:hidden">{expanded ? '退出' : '全屏'}</span>
              </button>
            </div>
          </div>
        </div>

        <div className="border-b border-ink-900/[0.06] px-4 py-2 lg:hidden">
          <ChipGroup
            options={[
              { value: 'chat', label: `对话（${messages.length}）` },
              { value: 'editor', label: '正文与草稿' },
            ]}
            value={view}
            onChange={(v) => setView(v as 'chat' | 'editor')}
            ariaLabel="切换对话与正文"
          />
        </div>

        <div className={cn('min-h-0 flex-1 overflow-y-auto px-3 py-4 sm:px-5', view === 'editor' && 'hidden lg:block')}>
          {messages.length === 0 && !streaming && (
            <div className="flex h-full min-h-[240px] flex-col items-center justify-center text-center">
              <span className="flex h-11 w-11 items-center justify-center rounded-full bg-white text-ink-400 hairline">
                <Sparkles size={18} />
              </span>
              <p className="mt-3 text-[12px] font-medium text-ink-700">开始一段边聊边写</p>
              <p className="mt-1 max-w-[280px] text-[10px] leading-relaxed text-ink-400">
                闲聊只讨论；提要求先出改动方案；改稿与续写会给出可定位的文本提案，确认后才写入。
              </p>
            </div>
          )}

          <div className="space-y-4">
            {messages.map((m) => {
              const actions = parseJSON<any[]>(m.actions, []);
              const meta = parseJSON<{ locus?: ChatLocus; cost?: number; model?: string }>(m.meta, {});
              return (
                <div key={m.id} className={cn('flex gap-2.5', m.role === 'user' && 'flex-row-reverse', m.id < 0 && 'chat-rise')}>
                  <span
                    className={cn(
                      'mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[10px]',
                      m.role === 'user' ? 'bg-ink-900 text-white' : 'bg-white text-ink-600 hairline'
                    )}
                  >
                    {m.role === 'user' ? '你' : <Sparkles size={12} />}
                  </span>
                  <div
                    className={cn(
                      'min-w-0 max-w-[92%] space-y-2',
                      m.role === 'user' && 'max-w-[80%] text-right',
                      m.role === 'assistant' && m.intent === 'setup' && 'max-w-full flex-1'
                    )}
                  >
                    {m.role === 'assistant' && (
                      <div className={cn('flex items-center gap-1.5', 'justify-start')}>
                        <Badge tone="default" className="!px-1.5 !py-0 !text-[8.5px]">
                          {INTENT_LABEL[m.intent] || '闲聊'}
                        </Badge>
                        {meta.locus && (
                          <span className="truncate text-[9px] text-ink-400">
                            第 {meta.locus.chapter_idx} 章 · 第 {meta.locus.paragraph_index + 1} 段
                          </span>
                        )}
                      </div>
                    )}
                    {m.role === 'user' ? (
                      <div
                        className={cn(
                          'inline-block max-w-full break-words rounded-2xl bg-ink-900 px-3.5 py-2.5 text-left text-[11.5px] leading-[1.8] text-white',
                          m.id < 0 && 'opacity-60'
                        )}
                      >
                        <p className="whitespace-pre-wrap break-words">{m.content}</p>
                      </div>
                    ) : (
                      <p className={cn('whitespace-pre-wrap break-words text-left text-[11.8px] leading-[1.9] text-ink-700', m.id < 0 && 'opacity-60')}>
                        {m.content}
                      </p>
                    )}

                    {m.role === 'assistant' && m.intent === 'setup' && m.proposal.trim() && (
                      <SetupProposalCard
                        message={m}
                        workId={work.id}
                        modelId={modelId}
                        canEdit={canEdit}
                        onDone={() => router.refresh()}
                      />
                    )}

                    {m.role === 'assistant' && m.intent !== 'setup' && m.proposal.trim() && (
                      <ProposalCard
                        message={m}
                        locus={meta.locus ?? null}
                        busy={busyKey === `proposal-${m.id}` || busyKey === `draft-${m.id}`}
                        hasSelection={selectedText.length > 0}
                        justApplied={appliedId === m.id}
                        onApply={applyProposal}
                        onDraft={() => saveDraft(m)}
                        onDiscard={() =>
                          start(async () => {
                            const res = await discardChatProposalAction(work.id, m.id);
                            if (res.ok) {
                              toast('已丢弃这条提案', 'success');
                              router.refresh();
                            } else toast(res.error || '操作失败', 'error');
                          })
                        }
                      />
                    )}

                    {actions.length > 0 && (
                      <div className="space-y-2">
                        {actions.map((action, i) => (
                          <ActionCard
                            key={i}
                            action={action}
                            pending={busyKey === `${m.id}-${i}`}
                            canEdit={canEdit}
                            onAccept={() => accept(m.id, i)}
                            onReject={() => reject(m.id, i)}
                          />
                        ))}
                      </div>
                    )}

                    <p className={cn('text-[8.5px] text-ink-300', m.role === 'user' && 'text-right')}>
                      {timeAgo(m.created_at)}
                      {m.role === 'assistant' && meta.cost ? ` · ${meta.cost} 积分` : ''}
                      {m.role === 'assistant' && meta.model ? ` · ${meta.model}` : ''}
                    </p>
                  </div>
                </div>
              );
            })}

            {streaming && (
              <div className="flex gap-2.5">
                <span className="mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white text-ink-600 hairline">
                  <Sparkles size={12} />
                </span>
                <div className="max-w-[92%]">
                  <p className="whitespace-pre-wrap break-words text-left text-[11.8px] leading-[1.9] text-ink-700">
                    {streamText || (visualIntent ? '正在生成文本…' : '正在理解你的意图…')}
                    <span className="ml-0.5 inline-block h-3 w-[1px] animate-blink bg-ink-900/50 align-middle" />
                  </p>
                  <div className="mt-1.5 flex items-center gap-2 pl-1">
                    <span className="text-[8.5px] text-ink-300">{visualIntent ? '生成中 · 结果确认后才写入' : '解析中 · 动作完成后出现'}</span>
                    <button onClick={() => abortRef.current?.abort()} className="text-[8.5px] text-seal-600 hover:text-seal-700">
                      停止
                    </button>
                  </div>
                </div>
              </div>
            )}
            {pending && !streaming && (
              <div className="flex items-center gap-2 pl-9 text-[10.5px] text-ink-400">
                <Loader2 size={12} className="animate-spin" /> 正在处理…
              </div>
            )}
            <div ref={bottomRef} />
          </div>
        </div>

        <div
          className={cn(
            // 底部胶囊导航是 fixed 的（高 65 + 底距 12），输入区吸底时让开它，否则手机上一进页面输入框就被盖住一半
            'border-t border-ink-900/[0.06] bg-white/60 p-3.5 max-lg:sticky max-lg:bottom-[76px] max-lg:z-10 max-lg:backdrop-blur',
            view === 'editor' && 'hidden lg:block'
          )}
        >
          <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
            <ChipGroup
              options={[
                { value: 'chat', label: '闲聊' },
                { value: 'request', label: '提要求' },
                { value: 'revise', label: '改稿' },
                { value: 'continue', label: '续写' },
                { value: 'setup', label: '搭设定' },
              ]}
              value={intent}
              onChange={(v) => setIntent(v as ChatIntent)}
              ariaLabel="选择对话意图"
            />
            {intent === 'setup' && (
              <Select
                value={setupTarget}
                onChange={(v) => setSetupTarget(v as SetupTarget)}
                options={SETUP_TARGETS.map((t) => ({ value: t.value, label: t.label }))}
                className="!w-auto !py-1 !text-[9.5px]"
                menuWidth={150}
                ariaLabel="选择要搭的设定类型"
              />
            )}
            {visualIntent && (
              <Select
                value={assistMode}
                onChange={(v) => setAssistMode(v as AssistMode)}
                options={modeOptions}
                className="!w-auto !py-1 !text-[9.5px]"
                menuWidth={150}
                ariaLabel="选择改写方式"
              />
            )}
            {intent === 'revise' && (
              <span className={cn('text-[9px]', selectedText ? 'text-jade-700' : 'text-ink-400')}>
                {selectedText ? `已选 ${selectedText.length} 字` : '未选则改末尾一段'}
              </span>
            )}
          </div>
          <p className="mb-2 text-[9px] leading-relaxed text-ink-400">
            {INTENT_DESC[intent]}
            {intent === 'setup' ? ` · 目标：${SETUP_TARGET_LABEL[setupTarget]}` : ''}
          </p>
          {!canEdit ? (
            <p className="rounded-xl border border-ink-900/10 bg-white/70 px-3 py-2.5 text-[10.5px] text-ink-500">
              {data.workRole === 'reviewer' ? '审阅成员可以查看与批注，但不能用 AI 改稿。' : '只读成员不能使用对话即创作。'}
            </p>
          ) : (
            <>
              <div className="mb-2 flex gap-1.5 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible sm:pb-0">
                {suggestions.map((s) => (
                  <button
                    key={s}
                    onClick={() => send(s)}
                    disabled={pending || streaming}
                    className="shrink-0 whitespace-nowrap rounded-full bg-white/70 px-2.5 py-1 text-[9.5px] text-ink-500 hairline transition hover:bg-white hover:text-ink-800"
                  >
                    {s}
                  </button>
                ))}
              </div>
              <div className="flex items-end gap-2 rounded-xl border border-ink-900/10 bg-white/80 p-2 focus-within:border-ink-900/25">
                <textarea
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      send();
                    }
                  }}
                  disabled={streaming}
                  rows={2}
                  placeholder={
                    intent === 'chat'
                      ? '聊聊剧情与设定，不会改动文件。'
                      : intent === 'request'
                        ? '说清要改谁、改什么，AI 先给方案。'
                        : intent === 'revise'
                          ? '在右侧选中一段，再说明要怎么改。'
                          : intent === 'continue'
                            ? '说明往哪个方向续写，AI 接一段给你。'
                            : `说清要搭什么${SETUP_TARGET_LABEL[setupTarget]}，先出草案，勾选后才写入。`
                  }
                  className="min-h-[46px] flex-1 resize-none bg-transparent px-1.5 py-1 text-[12px] leading-relaxed text-ink-800 outline-none placeholder:text-ink-400"
                />
                {streaming ? (
                  <button onClick={() => abortRef.current?.abort()} className="btn-primary !h-9 !w-9 !rounded-full !p-0" aria-label="停止" title="停止（失败/中断自动退款）">
                    <Square size={12} />
                  </button>
                ) : (
                  <button onClick={() => send()} disabled={!input.trim()} className="btn-primary !h-9 !w-9 !rounded-full !p-0" aria-label="发送">
                    <Send size={14} />
                  </button>
                )}
              </div>
              <p className="mt-1.5 flex items-center justify-between px-1 text-[8.5px] text-ink-400">
                <span>Enter 发送 · Shift + Enter 换行</span>
                <span>按实际用量结算，失败或中断自动退款</span>
              </p>
            </>
          )}
        </div>
      </Card>

      <aside className={cn('min-w-0', view === 'chat' && 'hidden lg:flex')}>
        <Card className="!flex !w-full !flex-col !p-0 overflow-hidden max-lg:min-h-[420px] lg:h-[calc(100dvh-300px)] lg:min-h-[440px]">
          <div className="flex items-start justify-between gap-2 border-b border-ink-900/[0.06] px-4 py-3">
            <div className="min-w-0">
              <h3 className="flex items-center gap-1.5 text-[12px] font-semibold text-ink-900">
                正文与落点
                {chapter && <Badge tone={chapter.status === 'final' ? 'green' : 'default'} className="!px-1.5 !py-0 !text-[8.5px]">{chapter.status === 'final' ? '已定稿' : chapter.status === 'draft' ? '草稿' : '未写'}</Badge>}
              </h3>
              <p className="mt-0.5 text-[9.5px] text-ink-400">提案写入前，先在这里确认位置</p>
            </div>
            {dirty && <span className="shrink-0 rounded-full bg-[#fbf3e4] px-2 py-0.5 text-[9px] text-[#8a6417]">未保存</span>}
          </div>
          <div className="border-b border-ink-900/[0.06] px-4 py-2.5">
            <Select
              value={String(chapterId)}
              onChange={(v) => switchChapter(Number(v))}
              options={chapters.map((c) => ({
                value: String(c.id),
                label: `第 ${c.idx} 章 · ${chapterName(c.title)}`,
                hint: c.status === 'final' ? '已定稿' : c.status === 'draft' ? '草稿' : '未写',
              }))}
              className="!w-full !text-[11px]"
              menuWidth={300}
              ariaLabel="选择章节"
            />
          </div>
          <div className="flex min-h-0 flex-1 flex-col px-3 pt-2.5">
            {bodyLoading ? (
              <div className="flex flex-1 items-center justify-center gap-2 text-[10.5px] text-ink-400">
                <Loader2 size={12} className="animate-spin" /> 读取正文…
              </div>
            ) : (
              <>
                {!content && (
                  <div className="mb-2 rounded-lg border border-dashed border-ink-900/10 px-2.5 py-2 text-[9.5px] leading-relaxed text-ink-400">
                    这一章还没有正文。
                    <button
                      onClick={() => {
                        setIntent('continue');
                        setView('chat');
                      }}
                      className="ml-1 font-medium text-seal-600 hover:text-seal-700"
                    >
                      让 AI 续写 →
                    </button>
                  </div>
                )}
                <textarea
                  ref={editorRef}
                  value={content}
                  onChange={(e) => {
                    setContent(e.target.value);
                    setDirty(true);
                  }}
                  onSelect={(e) => updateSelection(e.currentTarget)}
                  onKeyUp={(e) => updateSelection(e.currentTarget)}
                  onMouseUp={(e) => updateSelection(e.currentTarget)}
                  placeholder="也可以直接在这里写第一段…"
                  className="w-full min-h-[220px] flex-1 resize-none rounded-none border-0 bg-transparent px-2 py-1 text-[12px] leading-[2] text-ink-800 outline-none placeholder:text-ink-300"
                />
              </>
            )}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-ink-900/[0.06] px-4 py-2.5 text-[9px] text-ink-400">
            <span>
              {fmt(countWords(content))} 字 · {content.split(/\n{2,}/).filter(Boolean).length} 段
              {selectedText ? ` · 选中 ${selectedText.length} 字` : ''}
            </span>
            <div className="flex items-center gap-1.5">
              {canEdit && (
                <button onClick={saveBody} disabled={pending || !dirty} className="btn-secondary !px-2.5 !py-1 !text-[9.5px]">
                  <Save size={10} /> 保存
                </button>
              )}
              {chapterId && (
                <Link href={`/app/works/${work.id}/chapters/${chapterId}`} className="btn-ghost !px-2.5 !py-1 !text-[9.5px]">
                  完整编辑器 <ArrowRight size={10} />
                </Link>
              )}
            </div>
          </div>

          <div className="border-t border-ink-900/[0.06]">
            <button onClick={() => setShowDrafts((v) => !v)} className="flex w-full items-center justify-between px-4 py-2.5 text-left">
              <span className="text-[10px] font-medium text-ink-700">
                草稿箱 <span className="font-normal text-ink-400">· {drafts.length} 条未写入正文</span>
              </span>
              <ChevronDown size={12} className={cn('text-ink-400 transition', showDrafts && 'rotate-180')} />
            </button>
            {showDrafts && (
              <div className="max-h-[220px] space-y-2 overflow-y-auto border-t border-ink-900/[0.06] px-3 py-2.5">
                {drafts.length === 0 && <p className="py-3 text-center text-[10px] text-ink-400">还没有另存的草稿。</p>}
                {drafts.map((d) => (
                  <div key={d.id} className="rounded-lg border border-ink-900/[0.07] bg-white/60 p-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[9.5px] text-ink-500">
                        {d.chapter_id ? `第 ${chapters.find((c) => c.id === d.chapter_id)?.idx ?? '?'} 章` : '未关联章节'} · {timeAgo(d.created_at)}
                      </span>
                      {canEdit && (
                        <ConfirmButton
                          onConfirm={() =>
                            start(async () => {
                              const res = await discardDraftAction(work.id, d.id);
                              if (res.ok) {
                                toast('草稿已删除', 'success');
                                router.refresh();
                              } else toast(res.error || '删除失败', 'error');
                            })
                          }
                          confirmText="删除？"
                          title="删除这份草稿？"
                          desc="草稿不会被写入正文，删除后无法恢复。"
                          className="text-[9px] text-ink-400 hover:text-seal-500"
                        >
                          <Trash2 size={10} />
                        </ConfirmButton>
                      )}
                    </div>
                    <p className="mt-1.5 line-clamp-4 whitespace-pre-wrap text-[10px] leading-relaxed text-ink-600">{d.content}</p>
                    <button
                      onClick={() => {
                        void navigator.clipboard.writeText(d.content);
                        toast('草稿已复制', 'success');
                      }}
                      className="mt-1.5 inline-flex items-center gap-1 text-[9px] text-ink-400 hover:text-ink-800"
                    >
                      <Copy size={9} /> 复制
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </Card>

        <p className="mt-2 hidden px-1 text-[9px] leading-relaxed text-ink-400 lg:block">
          上下文：最近 8 条原文 + 摘要。压缩单独计费，只在你点击「压缩」时执行。
        </p>
      </aside>
    </div>
  );
}

function ProposalCard({
  message,
  locus,
  busy,
  hasSelection,
  justApplied,
  onApply,
  onDraft,
  onDiscard,
}: {
  message: ChatMessage;
  locus: ChatLocus | null;
  busy: boolean;
  hasSelection: boolean;
  justApplied: boolean;
  onApply: (msg: ChatMessage, mode: 'append' | 'insertAt' | 'replaceRange') => void;
  onDraft: () => void;
  onDiscard: () => void;
}) {
  const status = message.proposal_status;
  const done = status === 'applied' || status === 'discarded';
  return (
    <div
      className={cn(
        'max-w-full rounded-xl border bg-white/90 p-3 text-left shadow-[0_1px_0_rgba(15,23,42,0.04)]',
        done ? 'border-ink-900/10' : 'border-seal-500/25',
        justApplied && 'flash-ok'
      )}
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="inline-flex items-center gap-1 rounded-full bg-seal-500/10 px-2 py-0.5 text-[9.5px] font-medium text-seal-600">
          <FileEdit size={10} /> 改稿提案
        </span>
        {locus ? (
          <span className="text-[10px] font-medium text-ink-500">
            第 {locus.chapter_idx} 章 · 第 {locus.paragraph_index + 1} 段
          </span>
        ) : (
          <span className="text-[9.5px] text-ink-400">未定位到段落</span>
        )}
        {justApplied && (
          <span className="ml-auto inline-flex items-center gap-1 text-[9px] font-medium text-jade-600">
            <CheckCircle2 size={10} /> 已写入
          </span>
        )}
        {!justApplied && status === 'applied' && <span className="ml-auto text-[8.5px] text-jade-600">已写入正文</span>}
        {!justApplied && status === 'drafted' && <span className="ml-auto text-[8.5px] text-jade-600">已存草稿</span>}
        {!justApplied && status === 'discarded' && <span className="ml-auto text-[8.5px] text-ink-400">已丢弃</span>}
      </div>

      {locus?.quote && (
        <div className="mt-2 rounded-lg border-l-2 border-seal-400/70 bg-seal-500/[0.04] px-2.5 py-1.5">
          <p className="text-[8.5px] font-medium tracking-wide text-ink-400">原文摘录</p>
          <p className="mt-0.5 line-clamp-2 break-words text-[10.5px] leading-relaxed text-ink-600">{locus.quote}</p>
        </div>
      )}

      <div className="mt-2 max-h-[260px] overflow-y-auto whitespace-pre-wrap break-words rounded-lg bg-ink-900/[0.025] px-2.5 py-2 text-[10.8px] leading-[1.85] text-ink-700">
        {message.proposal}
      </div>

      {!done && (
        <>
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            <button onClick={() => onApply(message, 'insertAt')} disabled={busy} className="btn-primary !px-2.5 !py-1 !text-[9.5px]">
              <CornerDownRight size={10} /> 插入定位段后
            </button>
            <button
              onClick={() => onApply(message, 'replaceRange')}
              disabled={busy || !hasSelection}
              className="btn-secondary !border-[#e3caa0] !bg-[#fdf8ec] !px-2.5 !py-1 !text-[9.5px] !text-[#8a6417] hover:!bg-[#faf1df] disabled:!border-ink-900/10 disabled:!bg-ink-900/[0.03] disabled:!text-ink-400"
              title={hasSelection ? '会用提案覆盖右侧选中的原文' : '先在右侧正文里选中一段'}
            >
              <PenLine size={10} /> 替换选区（覆盖）
            </button>
            <button onClick={onDraft} disabled={busy} className="btn-ghost !px-2.5 !py-1 !text-[9.5px]">
              <Save size={10} /> 存为草稿
            </button>
            <button
              onClick={() => {
                void navigator.clipboard.writeText(message.proposal);
              }}
              className="btn-ghost !px-2.5 !py-1 !text-[9.5px]"
            >
              <Copy size={10} /> 复制
            </button>
            <button onClick={onDiscard} disabled={busy} className="ml-auto text-[9px] text-ink-400 transition hover:text-seal-500">
              放弃
            </button>
          </div>
          <p className="mt-1.5 text-[8.5px] leading-relaxed text-ink-400">
            {hasSelection ? '替换会覆盖右侧选中的原文，可先复制再试。' : '未选中正文时，插入会放在当前正文末尾。'}
          </p>
        </>
      )}
    </div>
  );
}

function ActionCard({
  action,
  pending,
  canEdit,
  onAccept,
  onReject,
}: {
  action: any;
  pending: boolean;
  canEdit: boolean;
  onAccept: () => void;
  onReject: () => void;
}) {
  const applied = action.status === 'applied';
  const rejected = action.status === 'rejected';
  const unsupported = !SUPPORTED_ACTIONS.includes(action.type);
  const diff = action.before && action.after ? wordDiff(String(action.before), String(action.after)) : null;
  return (
    <div
      className={cn(
        'rounded-xl border p-3 text-left',
        applied
          ? 'border-jade-200 bg-jade-50/40'
          : rejected
            ? 'border-ink-900/10 bg-ink-900/[0.03] opacity-60'
            : unsupported
              ? 'border-[#e8d5a8] bg-[#fdf8ec]'
              : 'border-ink-900/10 bg-white/80'
      )}
    >
      <div className="flex flex-wrap items-center gap-2">
        <FileEdit size={12} className="text-ink-400" />
        <span className="text-[10px] font-medium text-ink-800">{ACTION_LABEL[action.type] || action.type}</span>
        {action.target && <Badge className="!px-1.5 !py-0 !text-[8px]">{action.target}</Badge>}
        {applied && <span className="ml-auto text-[8.5px] text-jade-600">{action.delegated ? '已转交写作台' : '已落盘'}</span>}
        {rejected && <span className="ml-auto text-[8.5px] text-ink-400">已放弃</span>}
        {unsupported && !applied && !rejected && <span className="ml-auto text-[8.5px] text-[#8a6417]">该动作暂不支持</span>}
      </div>
      <p className="mt-1.5 text-[10px] leading-relaxed text-ink-500">{action.summary}</p>
      {unsupported && !applied && !rejected && (
        <p className="mt-2 rounded-lg bg-white/70 px-2 py-1.5 text-[9px] leading-relaxed text-[#8a6417]">
          这条指令被解析成了系统还没实现的操作，没有可执行的内容。可以换个说法，或直接去对应面板手动改。
        </p>
      )}
      {diff && (
        <div className="mt-2 max-h-[140px] overflow-y-auto rounded-lg border border-ink-900/[0.06] p-1.5 text-[9.5px] leading-relaxed">
          {diff.slice(0, 8).map((row, i) => (
            <div key={i} className={cn('rounded px-1.5 py-0.5', row.type === 'add' && 'diff-add', row.type === 'del' && 'diff-del')}>
              {row.text || ' '}
            </div>
          ))}
        </div>
      )}
      {!applied && !rejected && canEdit && (
        <div className="mt-2.5 flex gap-1.5">
          {!unsupported && (
            <button onClick={onAccept} disabled={pending} className="btn-primary !px-2.5 !py-1 !text-[9.5px]">
              <Check size={10} /> 接受并落盘
            </button>
          )}
          <button onClick={onReject} disabled={pending} className="btn-ghost !px-2.5 !py-1 !text-[9.5px]">
            <X size={10} /> {unsupported ? '知道了' : '放弃'}
          </button>
        </div>
      )}
    </div>
  );
}

function SetupField({
  label,
  value,
  onChange,
  rows = 2,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  rows?: number;
}) {
  return (
    <div>
      <label className="mb-0.5 block text-[9px] text-ink-400">{label}</label>
      {rows === 1 ? (
        <input value={value} onChange={(e) => onChange(e.target.value)} className="field !py-1 !text-[10.5px]" />
      ) : (
        <textarea value={value} onChange={(e) => onChange(e.target.value)} rows={rows} className="field-area w-full !text-[10.5px]" />
      )}
    </div>
  );
}

/**
 * 对话里产出的设定草案：复用「设定构建」的预览面板与保存动作。
 * 可勾选、可行内改、可单条重生成；只有点「采纳」才写库。
 */
function SetupProposalCard({
  message,
  workId,
  modelId,
  canEdit,
  onDone,
}: {
  message: ChatMessage;
  workId: number;
  modelId: number;
  canEdit: boolean;
  onDone: () => void;
}) {
  const raw = parseJSON<{ target: SetupTarget; items: any[]; cost?: number; model?: string }>(message.proposal, {
    target: 'world',
    items: [],
  });
  const target: SetupTarget = raw.target || 'world';
  const [items, setItems] = useState<any[]>(Array.isArray(raw.items) ? raw.items : []);
  const [picked, setPicked] = useState<boolean[]>(() => (Array.isArray(raw.items) ? raw.items : []).map(() => true));
  const [regen, setRegen] = useState<number | null>(null);
  const [applying, setApplying] = useState(false);
  const [editing, setEditing] = useState<number | null>(null);
  const { toast } = useToast();
  const done = message.proposal_status === 'applied';
  const label = SETUP_TARGET_LABEL[target];
  const chosen = picked.filter(Boolean).length;

  const patch = (i: number, key: string, value: unknown) =>
    setItems((prev) => prev.map((it, j) => (j === i ? { ...it, [key]: value } : it)));
  const patchProfile = (i: number, key: string, value: string) =>
    setItems((prev) =>
      prev.map((it, j) => (j === i ? { ...it, profile: { ...(it.profile || {}), [key]: value } } : it))
    );

  const titleOf = (item: any) =>
    target === 'outline' ? item.title || '未命名卷' : target === 'power' ? item.name || '未命名体系' : item.name || '未命名条目';
  const hintOf = (item: any) =>
    target === 'outline'
      ? item.core_conflict || item.start_state || ''
      : target === 'power'
        ? `${(item.tiers || []).length} 个层级${item.note ? `｜${item.note}` : ''}`
        : target === 'world'
          ? `${item.category || '其他'}${
              item.strength === 'fixed' ? '｜硬约束' : item.strength === 'blank' ? '｜留白' : '｜软约束'
            }`
          : `${item.tier === 'lead' ? '主角/重要反派' : item.tier === 'support' ? '重要配角' : '龙套'}${
              item.archetype ? `｜${item.archetype}` : ''
            }`;

  /** 单条重生成：与「设定构建」共用 /api/generate/prep 与提示词模板，只换这一条 */
  const regenItem = async (i: number) => {
    if (regen !== null) return;
    setRegen(i);
    try {
      const item = items[i];
      const kind = SETUP_TARGET_KIND[target];
      const requirement =
        target === 'outline'
          ? `在原卷纲基础上重写，保持同样的卷定位：${JSON.stringify(item).slice(0, 400)}`
          : target === 'power'
            ? `在原力量体系基础上重写，层级数量与定位保持接近：${item.name}｜${(item.tiers || []).map((t: any) => t.name).join('、')}`
            : target === 'characters'
              ? `重写人物卡「${item.name}」，保持原有层级与定位：${JSON.stringify(item).slice(0, 400)}`
              : `重写这条${item.category || '其他'}规则，保持原有意图：${String(item.content || '').slice(0, 300)}`;
      const input =
        target === 'world'
          ? { count: 1, groups: [item.category || '其他'], requirement }
          : target === 'characters'
            ? { count: 1, requirement }
            : { requirement };
      const res = await fetch('/api/generate/prep', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, workId, modelId, input }),
      });
      if (!res.ok || !res.body) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `重生成失败（${res.status}）`);
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let nextItem: any = null;
      let failure = '';
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        buffer += decoder.decode(chunk.value, { stream: true });
        const blocks = buffer.split('\n\n');
        buffer = blocks.pop() || '';
        for (const block of blocks) {
          const line = block.split('\n').find((l) => l.startsWith('data:'));
          if (!line) continue;
          let evt: any;
          try {
            evt = JSON.parse(line.slice(5).trim());
          } catch {
            continue;
          }
          if (evt.type === 'draft') {
            const d = evt.data;
            nextItem =
              kind === 'volume'
                ? d?.volume ?? d
                : kind === 'power'
                  ? d
                  : kind === 'world'
                    ? Array.isArray(d) ? d[0] : d?.world?.[0]
                    : Array.isArray(d) ? d[0] : d?.characters?.[0];
          } else if (evt.type === 'error') {
            failure = evt.message || '重生成失败';
          }
        }
      }
      if (failure) throw new Error(failure);
      if (!nextItem) throw new Error('模型没有返回可用的新条目');
      const next = items.map((x, j) => (j === i ? nextItem : x));
      setItems(next);
      // 写回对话消息，刷新页面也能看到最新草案；失败不影响本地编辑
      await updateSetupProposalAction(workId, message.id, JSON.stringify({ ...raw, items: next }));
      toast(`第 ${i + 1} 条已重生成（计费一次），确认后才会写入`, 'success');
    } catch (e) {
      toast(e instanceof Error ? e.message : '重生成失败', 'error');
    } finally {
      setRegen(null);
    }
  };

  const doApply = async () => {
    if (applying || !canEdit) return;
    const selected = items.filter((_, i) => picked[i]);
    if (!selected.length) {
      toast('先勾选至少一条', 'error');
      return;
    }
    setApplying(true);
    const res = await applySetupDraftAction(workId, message.id, target, selected);
    setApplying(false);
    if (!res.ok) {
      toast(res.error || '写入失败', 'error');
      return;
    }
    if (res.errors?.length) toast(`${res.errors.length} 条未写入：${res.errors[0]}`, 'error');
    toast(res.detail, 'success');
    onDone();
  };

  return (
    <PreviewPanel
      title={`${label}草案 · 确认后写入`}
      subtitle="勾选要采纳的条目，可直接改文字；单条不满意可只重生成那一条。未点采纳不会写入作品。"
      meta={
        <div className="flex shrink-0 items-center gap-1.5">
          {done ? <Badge tone="green">已写入</Badge> : <Badge tone="default">待确认</Badge>}
          <span className="text-[8.5px] text-ink-400">
            {raw.cost ? `${raw.cost} 积分 · ` : ''}
            {raw.model || SETUP_TARGET_LABEL[target]}
          </span>
        </div>
      }
      actions={
        done ? (
          <div className="flex items-center justify-between gap-2">
            <span className="text-[9.5px] text-jade-700">已写入设定库，可在「前期准备」继续微调。</span>
            <Link href={`/app/works/${workId}?tab=prep`} className="text-[9.5px] text-ink-500 underline-offset-2 hover:underline">
              去前期准备 <ArrowRight size={10} className="inline" />
            </Link>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[9.5px] text-ink-400">
              已选 {chosen} / {items.length} 条
            </span>
            <button onClick={() => void doApply()} disabled={applying || !canEdit || !chosen} className="btn-primary !px-2.5 !py-1 !text-[10px]">
              {applying ? <Loader2 size={10} className="animate-spin" /> : <Check size={10} />} 采纳并写入
            </button>
          </div>
        )
      }
    >
      <div className="space-y-2">
        {items.map((item, i) => (
          <PreviewPick
            key={i}
            checked={!!picked[i]}
            onChange={(next) => setPicked((prev) => prev.map((v, j) => (j === i ? next : v)))}
            title={titleOf(item)}
            hint={hintOf(item)}
            actions={
              !done && canEdit ? (
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    onClick={() => setEditing(editing === i ? null : i)}
                    className="rounded-md px-1.5 py-1 text-[9px] text-ink-500 hover:bg-ink-900/5 hover:text-ink-800"
                  >
                    <PenLine size={10} className="inline" /> {editing === i ? '收起' : '编辑'}
                  </button>
                  <button
                    onClick={() => void regenItem(i)}
                    disabled={regen !== null}
                    className="rounded-md px-1.5 py-1 text-[9px] text-ink-500 hover:bg-ink-900/5 hover:text-ink-800 disabled:opacity-40"
                    title="只重生成这一条（计费一次）"
                  >
                    {regen === i ? <Loader2 size={10} className="animate-spin" /> : <RefreshCw size={10} />}
                  </button>
                </div>
              ) : undefined
            }
          >
            {target === 'world' && (
              <div className="space-y-1.5">
                {editing === i ? (
                  <div className="grid gap-1.5 sm:grid-cols-2">
                    <SetupField label="名称" value={item.name || ''} onChange={(v) => patch(i, 'name', v)} rows={1} />
                    <SetupField label="分类" value={item.category || ''} onChange={(v) => patch(i, 'category', v)} rows={1} />
                  </div>
                ) : (
                  <p className="text-[10.5px] leading-relaxed text-ink-600">{item.content}</p>
                )}
                {editing === i && (
                  <>
                    <SetupField label="规则内容（要能判定对错）" value={item.content || ''} onChange={(v) => patch(i, 'content', v)} rows={3} />
                    <div>
                      <label className="mb-0.5 block text-[9px] text-ink-400">约束强度</label>
                      <Select
                        value={item.strength || 'soft'}
                        onChange={(v) => patch(i, 'strength', v)}
                        options={[
                          { value: 'fixed', label: '硬约束 · 违反必打回' },
                          { value: 'soft', label: '软约束 · 尽量遵守' },
                          { value: 'blank', label: '留白 · 暂不确定' },
                        ]}
                        variant="field"
                        ariaLabel="选择约束强度"
                      />
                    </div>
                  </>
                )}
              </div>
            )}

            {target === 'characters' && (
              <div className="space-y-1.5">
                {editing === i ? (
                  <>
                    <div className="grid gap-1.5 sm:grid-cols-2">
                      <SetupField label="姓名" value={item.name || ''} onChange={(v) => patch(i, 'name', v)} rows={1} />
                      <div>
                        <label className="mb-0.5 block text-[9px] text-ink-400">层级</label>
                        <Select
                          value={item.tier || 'support'}
                          onChange={(v) => patch(i, 'tier', v)}
                          options={[
                            { value: 'lead', label: '主角 / 重要反派' },
                            { value: 'support', label: '重要配角' },
                            { value: 'extra', label: '龙套' },
                          ]}
                          variant="field"
                          ariaLabel="选择人物层级"
                        />
                      </div>
                    </div>
                    <SetupField label="定位" value={item.archetype || ''} onChange={(v) => patch(i, 'archetype', v)} rows={1} />
                    <div className="grid gap-1.5 sm:grid-cols-2">
                      <SetupField label="性格底色 · 外在" value={item.profile?.outer || ''} onChange={(v) => patchProfile(i, 'outer', v)} />
                      <SetupField label="真实内在" value={item.profile?.inner || ''} onChange={(v) => patchProfile(i, 'inner', v)} />
                      <SetupField label="核心动机" value={item.profile?.motive || ''} onChange={(v) => patchProfile(i, 'motive', v)} />
                      <SetupField label="恐惧与软肋" value={item.profile?.fear || ''} onChange={(v) => patchProfile(i, 'fear', v)} />
                    </div>
                  </>
                ) : (
                  <p className="text-[10.5px] leading-relaxed text-ink-600">
                    {[item.profile?.outer, item.profile?.inner, item.profile?.motive].filter(Boolean).slice(0, 3).join('｜') || '人物卡已生成，展开可查看细节'}
                  </p>
                )}
              </div>
            )}

            {target === 'power' && (
              <div className="space-y-2">
                {editing === i ? (
                  <>
                    <div className="grid gap-1.5 sm:grid-cols-2">
                      <SetupField label="体系名称" value={item.name || ''} onChange={(v) => patch(i, 'name', v)} rows={1} />
                      <SetupField label="总说明" value={item.note || ''} onChange={(v) => patch(i, 'note', v)} rows={1} />
                    </div>
                    <div className="space-y-2">
                      {(item.tiers || []).map((tier: any, ti: number) => (
                        <div key={ti} className="rounded-lg border border-ink-900/[0.07] bg-white/60 p-2">
                          <div className="mb-1.5 flex items-center justify-between">
                            <span className="text-[9.5px] font-medium text-ink-600">第 {ti + 1} 阶</span>
                            <button
                              onClick={() => patch(i, 'tiers', item.tiers.filter((_: any, j: number) => j !== ti))}
                              className="text-[9px] text-ink-400 hover:text-seal-500"
                            >
                              <Trash2 size={10} />
                            </button>
                          </div>
                          <div className="grid gap-1.5 sm:grid-cols-2">
                            <SetupField
                              label="名称"
                              value={tier.name || ''}
                              rows={1}
                              onChange={(v) => patch(i, 'tiers', item.tiers.map((x: any, j: number) => (j === ti ? { ...x, name: v } : x)))}
                            />
                            <SetupField
                              label="升级条件"
                              value={tier.condition || ''}
                              rows={1}
                              onChange={(v) => patch(i, 'tiers', item.tiers.map((x: any, j: number) => (j === ti ? { ...x, condition: v } : x)))}
                            />
                            <SetupField
                              label="能力上限"
                              value={tier.limit || ''}
                              onChange={(v) => patch(i, 'tiers', item.tiers.map((x: any, j: number) => (j === ti ? { ...x, limit: v } : x)))}
                            />
                            <SetupField
                              label="代价"
                              value={tier.cost || ''}
                              onChange={(v) => patch(i, 'tiers', item.tiers.map((x: any, j: number) => (j === ti ? { ...x, cost: v } : x)))}
                            />
                          </div>
                        </div>
                      ))}
                      <button
                        onClick={() =>
                          patch(i, 'tiers', [
                            ...(item.tiers || []),
                            { name: '新层级', condition: '', abilities: '', limit: '', cost: '' },
                          ])
                        }
                        className="text-[9.5px] text-ink-500 hover:text-ink-800"
                      >
                        + 增加一层
                      </button>
                    </div>
                  </>
                ) : (
                  <p className="text-[10.5px] leading-relaxed text-ink-600">
                    {(item.tiers || []).map((t: any) => t.name).filter(Boolean).join(' → ') || '尚未生成层级'}
                    {item.note ? `｜${item.note}` : ''}
                  </p>
                )}
              </div>
            )}

            {target === 'outline' && (
              <div className="space-y-1.5">
                {editing === i ? (
                  <>
                    <SetupField label="卷名" value={item.title || ''} onChange={(v) => patch(i, 'title', v)} rows={1} />
                    <div className="grid gap-1.5 sm:grid-cols-2">
                      <SetupField label="起始状态" value={item.start_state || ''} onChange={(v) => patch(i, 'start_state', v)} />
                      <SetupField label="核心冲突" value={item.core_conflict || ''} onChange={(v) => patch(i, 'core_conflict', v)} />
                      <SetupField label="结束状态" value={item.end_state || ''} onChange={(v) => patch(i, 'end_state', v)} />
                      <SetupField label="结尾钩子" value={item.hook || ''} onChange={(v) => patch(i, 'hook', v)} />
                    </div>
                    <SetupField label="主要事件" value={item.main_events || ''} onChange={(v) => patch(i, 'main_events', v)} rows={3} />
                    <SetupField label="关键人物" value={item.key_characters || ''} onChange={(v) => patch(i, 'key_characters', v)} rows={1} />
                  </>
                ) : (
                  <p className="text-[10.5px] leading-relaxed text-ink-600">
                    {[item.start_state, item.core_conflict, item.end_state].filter(Boolean).join(' → ') || '卷纲已生成，展开可查看细节'}
                  </p>
                )}
              </div>
            )}
          </PreviewPick>
        ))}
      </div>
    </PreviewPanel>
  );
}

