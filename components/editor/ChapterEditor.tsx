'use client';

import { Select } from '@/components/ui/Select';
import { PillNav } from '@/components/ui/PillNav';
import { ChipGroup } from '@/components/ui/ChipGroup';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useDeferredValue, useEffect, useMemo, useRef, useState, useTransition } from 'react';
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  Save,
  Loader2,
  Sparkles,
  ShieldCheck,
  ClipboardCheck,
  Database,
  Layers,
  History,
  CheckCircle2,
  XCircle,
  PenLine,
  Lock,
  ChevronDown,
  ChevronRight,
  Copy,
  RotateCcw,
  AlertTriangle,
  FileText,
  Gauge,
  GitBranch,
  Scissors,
  Maximize2,
  Minimize2,
  Eraser,
  Type,
  Wand2,
  BookOpen,
  Wrench,
  Clapperboard,
  SpellCheck,
  Search,
  Replace,
  Square,
  MessageSquare,
  Reply,
  CheckCheck,
  Trash2,
  Smartphone,
  Send,
  X,
} from 'lucide-react';
import type { Chapter, CommentWithUser } from '@/lib/types';
import type { RunStatus, RunTrace } from '@/lib/run-trace';
import {
  saveChapterContentAction,
  restoreVersionAction,
  reopenChapterAction,
  reviewChapterAction,
  generateSummaryAction,
  confirmSummaryAction,
  runQuickCheckAction,
  chapterOutlineAction,
  getVersionContentAction,
  setChapterStageAction,
} from '@/lib/actions/write';
import { stageLabel, stageTone } from '@/lib/chapter-stage';
import { deleteChapter, saveChapterMeta } from '@/lib/actions/work';
import { addCommentAction, replyCommentAction, setCommentResolvedAction, deleteCommentAction } from '@/lib/actions/comments';
import { assistWriteAction } from '@/lib/actions/cowrite';
import type { AssistMode } from '@/lib/ai/cowrite';
import { POLISH_DIRECTIONS, CONTINUE_DIRECTIONS, CONTINUE_WORD_OPTIONS } from '@/lib/ai/writing-directions';
import { ConfirmButton, Modal } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import { Badge, Card, EmptyState, PageHeader, SectionHeading } from '@/components/ui/primitives';
import { PLAN_INFO } from '@/lib/pricing';
import { emitSpatialPulse } from '@/lib/spatial-events';
import { cn, countWords, fmt, wordDiff, timeAgo } from '@/lib/utils';

interface EditorProps {
  work: { id: number; title: string; tone: string; pov: string; chapter_words: number; locked_model: string | null; platform: string };
  chapter: Chapter;
  volume: { id: number; title: string; idx: number } | null;
  prev: { id: number; idx: number; title: string } | null;
  next: { id: number; idx: number; title: string } | null;
  blocks: Record<string, string>;
  prompt: string;
  templateVersion: number;
  stats: {
    files: number;
    tokens: number;
    characters: number;
    rules: number;
    foreshadowings: number;
    summaries: number;
    omitted: string[];
    budget?: {
      sections: { key: string; label: string; chars: number; budget: number; trimmed: boolean }[];
      totalChars: number;
      totalTokens: number;
      overBudget: boolean;
    };
  };
  summary: null | {
    id: number;
    core_event: string;
    confirmed: number;
    character_changes: { name: string; state: string }[];
    entity_changes?: { type?: string; name: string; state?: string; note?: string }[];
    reveals: string[];
    foreshadowing_in: any[];
    foreshadowing_out: any[];
  };
  versions: { id: number; label: string; created_at: string; preview: string }[];
  comments: CommentWithUser[];
  models: any[];
  /** 可用技能包与作品已挂载的（生成时可临时增减） */
  skillsPool?: { key: string; name: string; description: string }[];
  mountedSkills?: string[];
  tasks: { write: any; summarize: any; polish: any };
  defaultModelId: number | null;
  estimate: number;
  user: { name: string; role: string; plan: string; points: number; quota: number };
  characters: { name: string; profile: string; tier: string; current_state: string }[];
  readOnly?: boolean;
  canDelete?: boolean;
  /** 可编辑（送审）；默认由 readOnly 推导 */
  canEdit?: boolean;
  /** 可审阅（通过/退回） */
  canReview?: boolean;
  /** 可定稿（仅所有者） */
  canFinalize?: boolean;
  /** 最近几次生成的执行轨迹（服务端读取，只读展示） */
  runs?: RunTrace[];
}

type PanelTab = 'context' | 'prompt' | 'summary' | 'check' | 'trace' | 'versions' | 'comments';

/** 目标进度环：字数越接近目标，环越满；达标转玉色并点亮圆心 */
function TargetRing({ words, max }: { words: number; max: number }) {
  const pct = Math.min(1, words / Math.max(1, max));
  const R = 8.5;
  const C = 2 * Math.PI * R;
  const done = pct >= 1;
  return (
    <span className="relative inline-flex h-[22px] w-[22px] items-center justify-center" title={`目标 ${max} 字`}>
      <svg viewBox="0 0 22 22" className="h-[22px] w-[22px] -rotate-90">
        <circle cx="11" cy="11" r={R} fill="none" stroke="rgba(23,23,28,0.1)" strokeWidth="2.4" />
        <circle
          className="target-ring-value"
          cx="11"
          cy="11"
          r={R}
          fill="none"
          stroke={done ? '#418a71' : 'rgba(23,23,28,0.72)'}
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeDasharray={C}
          strokeDashoffset={C * (1 - pct)}
        />
      </svg>
      {done && <span className="absolute h-1 w-1 rounded-full bg-jade-600 shadow-[0_0_6px_rgba(65,138,113,0.8)]" aria-hidden />}
    </span>
  );
}

/** 标题里自带「第N章」时，错误条里不要再拼一遍 */
function chapterNameForEditor(title: string) {
  return title.replace(/^第\s*\d+\s*章[\s·:：.-]*/, '').trim() || title;
}

/** AI 改写结果按空行拆段，用于逐段勾选采纳 */
function resultParagraphs(text: string) {
  return text.split(/\n+/).map((s) => s.trim()).filter(Boolean);
}

interface SummaryState {
  core_event: string;
  time_span: string;
  changes: { name: string; state: string }[];
  /** 地点 / 物品 / 组织变化，确认后写入实体档案 */
  entities: { type: string; name: string; state: string }[];
  reveals: string[];
  fin: string;
  fout: string;
}

function initSummary(summary: EditorProps['summary']): SummaryState {
  if (!summary) {
    return { core_event: '', time_span: '', changes: [], entities: [], reveals: [], fin: '', fout: '' };
  }
  const fin = (summary.foreshadowing_in || [])
    .map((x: any) => (typeof x === 'string' ? x : `${x.title}${x.due_chapter ? ` | ${x.due_chapter}` : ''}`))
    .join('\n');
  const fout = (summary.foreshadowing_out || []).map((x: any) => (typeof x === 'string' ? x : x.title)).join('\n');
  return {
    core_event: summary.core_event,
    time_span: '',
    changes: summary.character_changes || [],
    entities: (summary.entity_changes || []).map((e) => ({
      type: e.type || 'place',
      name: e.name,
      state: e.state || '',
    })),
    reveals: summary.reveals || [],
    fin,
    fout,
  };
}

export default function ChapterEditor(props: EditorProps) {
  const { work, chapter, volume, prev, next, blocks, prompt, templateVersion, stats, versions, comments, models, skillsPool = [], mountedSkills = [], tasks, user, readOnly, canDelete } = props;
  const canEdit = props.canEdit ?? !readOnly;
  const canReview = props.canReview ?? false;
  const canFinalize = props.canFinalize ?? !readOnly;
  // 已定稿章节展示定稿文本；草稿态展示当前草稿，避免重载后回到旧的定稿
  const initialContent = (chapter.status === 'final' ? chapter.final || chapter.draft : chapter.draft || chapter.final) || '';
  const [content, setContent] = useState(initialContent);
  const [dirty, setDirty] = useState(false);
  const [mode, setMode] = useState<'edit' | 'read'>('edit');
  const [panel, setPanel] = useState<PanelTab>('context');
  const [modelId, setModelId] = useState<number | null>(props.defaultModelId);
  const [streaming, setStreaming] = useState(false);
  const [streamText, setStreamText] = useState('');
  const [statusText, setStatusText] = useState('');
  const [genMeta, setGenMeta] = useState<any>(null);
  // 生成失败后保留错误与错误码，方便在正文上方给出「去充值 / 切换模型 / 重试」入口
  const [genError, setGenError] = useState<{ message: string; code?: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [inputFocused, setInputFocused] = useState(false);
  const [savedAt, setSavedAt] = useState('');
  const [saveError, setSaveError] = useState('');
  const [summaryState, setSummaryState] = useState<SummaryState>(initSummary(props.summary));
  const [summaryConfirmed, setSummaryConfirmed] = useState(!!props.summary?.confirmed);
  const [checks, setChecks] = useState<any[] | null>(null);
  const [polishOpen, setPolishOpen] = useState(false);
  const [polishResult, setPolishResult] = useState<{ original: string; polished: string; meta: any } | null>(null);
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [selection, setSelection] = useState({ start: 0, end: 0 });
  const [fontSize, setFontSize] = useState(16.5);
  const [lineHeight, setLineHeight] = useState(2.05);
  const [focusMode, setFocusMode] = useState(false);
  // 沉浸深度：打字时两侧舱壁向后退，停笔 2.2s 回位——3D 是写作体验的一部分
  const [writing, setWriting] = useState(false);
  const writingTimer = useRef<number | null>(null);
  const pokeWriting = () => {
    setWriting(true);
    if (writingTimer.current) window.clearTimeout(writingTimer.current);
    writingTimer.current = window.setTimeout(() => setWriting(false), 2200);
  };
  const [polishScope, setPolishScope] = useState<'chapter' | 'selection'>('chapter');
  const [polishRange, setPolishRange] = useState({ start: 0, end: 0 });
  const [polishMode, setPolishMode] = useState<'polish' | 'expand' | 'refine'>('polish');
  const [polishDirs, setPolishDirs] = useState<string[]>([]);
  const [polishCustom, setPolishCustom] = useState('');
  const [polishChecked, setPolishChecked] = useState<boolean[]>([]);
  // 应用 AI 改写后可撤销：保留应用前的正文快照
  const [aiUndo, setAiUndo] = useState<{ content: string; label: string } | null>(null);
  // AI 续写：从光标处继续写，流式输出，只插入不覆盖
  const [continueOpen, setContinueOpen] = useState(false);
  const [continueWords, setContinueWords] = useState<number>(400);
  const [continueDirs, setContinueDirs] = useState<string[]>(['advance']);
  const [continueCustom, setContinueCustom] = useState('');
  const [continueText, setContinueText] = useState('');
  const [continueBusy, setContinueBusy] = useState(false);
  const [continueCursor, setContinueCursor] = useState(0);
  const [continueMeta, setContinueMeta] = useState<any>(null);
  const [continueError, setContinueError] = useState('');
  const continueAbortRef = useRef<AbortController | null>(null);
  // 章纲：与大纲页「AI 细纲」共用 chapters.outline 同一份数据
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [outlineText, setOutlineText] = useState(chapter.outline || '');
  const [outlineReq, setOutlineReq] = useState('');
  const [outlineMeta, setOutlineMeta] = useState<any>(null);
  const [outlineSaving, setOutlineSaving] = useState(false);
  const outlineDraftRef = useRef(chapter.outline || '');
  const [aiPreview, setAiPreview] = useState<{ mode: AssistMode; label: string; content: string; meta?: any } | null>(null);
  const [findOpen, setFindOpen] = useState(false);
  const [findText, setFindText] = useState('');
  const [replaceText, setReplaceText] = useState('');
  const [diff, setDiff] = useState<{ id: number; label: string; content: string } | null>(null);
  const [finalOpen, setFinalOpen] = useState(false);
  const [exceedOpen, setExceedOpen] = useState(false);
  const [exceedConfirmed, setExceedConfirmed] = useState(false);
  const [commentText, setCommentText] = useState('');
  const [commentQuote, setCommentQuote] = useState('');
  const [commentAnchor, setCommentAnchor] = useState(0);
  const [replyDraft, setReplyDraft] = useState<Record<number, string>>({});
  const [commentBusy, startComment] = useTransition();
  const [lightOpen, setLightOpen] = useState(false);
  const [lightIndex, setLightIndex] = useState(0);
  const [lightText, setLightText] = useState('');
  const [lightBusy, startLight] = useTransition();
  const [pending, start] = useTransition();
  const [aiPending, startAi] = useTransition();
  const { toast } = useToast();
  const router = useRouter();
  const searchParams = useSearchParams();
  // 快捷提示 chips 横向滚动：仅在左右还有内容时显示渐隐提示，避免用户以为只有一屏工具
  const chipsRef = useRef<HTMLDivElement>(null);
  const [chipEdges, setChipEdges] = useState({ left: false, right: false });
  const syncChipEdges = () => {
    const el = chipsRef.current;
    if (!el) return;
    const left = el.scrollLeft > 4;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
    setChipEdges((prev) => (prev.left === left && prev.right === right ? prev : { left, right }));
  };

  useEffect(() => {
    syncChipEdges();
    const onResize = () => syncChipEdges();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
    // 只在挂载与窗口尺寸变化时重算，滚动由 onScroll 处理
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const dirtyRef = useRef(false);
  const contentRef = useRef(content);
  // 续写要拿到「点按钮前光标在哪」，点击按钮后 textarea 失焦但 selectionStart 仍保留
  const editorRef = useRef<HTMLTextAreaElement | null>(null);
  // 自动保存失败只提示一次，避免每 25 秒重复弹窗
  const saveErrorRef = useRef('');
  const streamingRef = useRef(false);
  const generatingRef = useRef(false);
  // 流式中断：用户点停止或离开页面时中止请求，服务端据此退回本次积分
  const abortRef = useRef<AbortController | null>(null);
  // 本次生成使用的技能包：默认沿用作品挂载的，页面上可临时增减（不改作品设置）
  const [selectedSkills, setSelectedSkills] = useState<string[]>(mountedSkills);

  // 阅读排版偏好保存在本机，换章/刷新后保持
  useEffect(() => {
    try {
      const raw = localStorage.getItem('lj_editor_prefs');
      if (raw) {
        const prefs = JSON.parse(raw);
        if (typeof prefs.fontSize === 'number') setFontSize(prefs.fontSize);
        if (typeof prefs.lineHeight === 'number') setLineHeight(prefs.lineHeight);
      }
    } catch {
      // 忽略损坏的本地偏好
    }
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem('lj_editor_prefs', JSON.stringify({ fontSize, lineHeight }));
    } catch {
      // 忽略存储失败
    }
  }, [fontSize, lineHeight]);

  useEffect(() => {
    dirtyRef.current = dirty;
  }, [dirty]);
  useEffect(() => {
    contentRef.current = content;
  }, [content]);
  useEffect(() => {
    streamingRef.current = streaming;
  }, [streaming]);

  const discount = user.role === 'admin' ? 1 : PLAN_INFO[user.plan as keyof typeof PLAN_INFO]?.discount ?? 1;
  const estimate = useMemo(() => {
    if (!tasks.write) return 0;
    return Math.round((tasks.write.points * discount) * 10) / 10;
  }, [tasks.write, discount]);
  const limit = PLAN_INFO[user.plan as keyof typeof PLAN_INFO]?.chapterLimit ?? 150;
  // 输入优先：字数、分段等派生信息延后一帧算，避免每个按键都做全文扫描
  const deferredContent = useDeferredValue(content);
  const words = countWords(deferredContent);
  const selectedWords = selection.end > selection.start ? countWords(deferredContent.slice(selection.start, selection.end)) : 0;
  // 流式期间：还没收到第一个字时继续显示旧正文，收到后再逐字替换。
  // 否则点下生成的一瞬间正文会整块变空，用户会以为内容丢了。
  const displayContent = streaming ? streamText || content : content;
  const isFinal = chapter.status === 'final';
  const aiBusy = aiPending || streaming;
  const contentBlocks = useMemo(() => deferredContent.split(/\n{2,}/), [deferredContent]);
  const { topComments, openCommentCount, repliesFor } = useMemo(() => {
    const tops = comments.filter((c) => !c.parent_id);
    return {
      topComments: tops,
      openCommentCount: tops.filter((c) => !c.resolved).length,
      repliesFor: (id: number) => comments.filter((c) => c.parent_id === id),
    };
  }, [comments]);
  // 与写作台的胶囊控件同一套尺寸：11px 字号、无阴影、hairline 描边、移动端 40px 触摸目标
  const aiPill =
    'ai-pill flex shrink-0 items-center gap-1 rounded-full bg-white/55 px-3 py-1.5 text-[11px] text-ink-600 hairline transition hover:bg-white hover:text-ink-900 disabled:cursor-not-allowed disabled:opacity-40 max-sm:min-h-[40px]';
  const aiPillPrimary =
    'ai-pill-primary flex shrink-0 items-center gap-1 rounded-full bg-ink-900 px-3.5 py-1.5 text-[11px] font-medium text-white transition hover:bg-ink-800 disabled:cursor-not-allowed disabled:opacity-40 max-sm:min-h-[40px]';
  const miniAction =
    'flex items-center gap-1 rounded-full bg-white/55 px-2.5 py-1 text-[11px] text-ink-500 hairline transition hover:bg-white hover:text-ink-900 disabled:cursor-not-allowed disabled:opacity-40 max-sm:min-h-[40px]';

  useEffect(() => {
    const timer = setInterval(() => {
      if (dirtyRef.current && !streamingRef.current && !generatingRef.current) {
        void persist(false, true);
      }
    }, 25000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void persist(true);
      }
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        void generate();
      }
      if ((e.metaKey || e.ctrlKey) && (e.key.toLowerCase() === 'f' || e.key.toLowerCase() === 'h')) {
        e.preventDefault();
        setFindOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  useEffect(() => {
    const before = (e: BeforeUnloadEvent) => {
      if (dirtyRef.current) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', before);
    return () => window.removeEventListener('beforeunload', before);
  }, []);

  async function persist(manual = false, silent = false) {
    if (readOnly) {
      if (manual && !silent) toast('只读成员不能保存修改', 'error');
      return;
    }
    if (streamingRef.current) return;
    setSaving(true);
    const res = await saveChapterContentAction(chapter.id, contentRef.current, false);
    setSaving(false);
    if (res.ok) {
      setDirty(false);
      saveErrorRef.current = '';
      setSaveError('');
      setSavedAt(new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }));
      if (manual && !silent) toast('草稿已保存', 'success');
    } else {
      const message = res.error || '保存失败';
      setSaveError(message);
      // 手动保存每次都提示；自动保存/离开页面兜底保存只提示一次，避免刷屏
      if (!silent || saveErrorRef.current !== message) {
        saveErrorRef.current = message;
        toast(silent ? `第 ${chapter.idx} 章自动保存失败：${message}` : `第 ${chapter.idx} 章保存失败：${message}`, 'error');
      }
    }
  }

  async function copyContent() {
    const text = contentRef.current;
    if (!text) {
      toast('还没有可复制的正文', 'error');
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      toast(`已复制 ${fmt(countWords(text))} 字正文`, 'success');
    } catch {
      toast('剪贴板不可用，请手动选中文本复制', 'error');
    }
  }

  function reopen() {
    start(async () => {
      const res = await reopenChapterAction(chapter.id);
      if (!res.ok) {
        toast(res.error || '重新修订失败', 'error');
        return;
      }
      setDirty(false);
      toast('定稿文本已存档，当前章节回到草稿状态，可继续修订', 'success');
      router.refresh();
    });
  }

  async function goChapter(id: number) {
    if (streamingRef.current) return;
    if (dirtyRef.current) await persist(false, true);
    router.push(`/app/works/${work.id}/chapters/${id}`);
  }

  async function generate(force = false, mode: 'single' | 'segments' = 'single') {
    if (readOnly) {
      toast('只读成员不能生成正文', 'error');
      return;
    }
    if (generatingRef.current) return;
    if (!force && estimate > limit && !exceedConfirmed) {
      setExceedOpen(true);
      return;
    }
    if (dirtyRef.current) await persist(false, true);
    generatingRef.current = true;
    setStreaming(true);
    emitSpatialPulse('ai');
    setStreamText('');
    setStatusText('正在按需检索记忆库…');
    setGenMeta(null);
    setGenError(null);
    setPanel('context');
    try {
      abortRef.current = new AbortController();
      const res = await fetch('/api/generate/chapter', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chapterId: chapter.id, modelId, mode, skills: selectedSkills }),
        signal: abortRef.current.signal,
      });
      if (!res.ok || !res.body) {
        const payload = await res.json().catch(() => ({ error: '生成服务不可用' }));
        throw new Error(payload.error || '生成服务不可用');
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let full = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split('\n\n');
        buffer = parts.pop() || '';
        for (const part of parts) {
          const line = part.trim();
          if (!line.startsWith('data:')) continue;
          let payload: any;
          try {
            payload = JSON.parse(line.slice(5).trim());
          } catch {
            continue;
          }
          if (payload.type === 'status') setStatusText(payload.text);
          if (payload.type === 'meta') {
            setGenMeta(payload);
            if (payload.interrupted) {
              toast(`分段生成中断（${payload.failReason || '后段失败'}），已保留生成完成的部分`, 'error');
            }
          }
          if (payload.type === 'chunk') {
            full += payload.text;
            setStreamText(full);
            setStatusText('正在生成整章正文…');
          }
          if (payload.type === 'error') {
            throw Object.assign(new Error(payload.message || '生成失败'), { code: payload.code });
          }
        }
      }
      setContent(full);
      setDirty(false);
      setSummaryConfirmed(false);
      setChecks(null);
      setPanel('summary');
      emitSpatialPulse('ok');
      toast(`初稿已生成，写入草稿与版本历史`, 'success');
      router.refresh();
    } catch (e) {
      if (e instanceof Error && e.name === 'AbortError') {
        toast('已停止生成，本次消耗的积分已全额退回', 'success');
      } else {
        const message = e instanceof Error ? e.message : '生成失败';
        const code = (e as { code?: string } | undefined)?.code;
        setGenError({ message, code });
        emitSpatialPulse('warn');
        toast(message, 'error');
      }
    } finally {
      setStreaming(false);
      setStreamText('');
      setStatusText('');
      generatingRef.current = false;
      abortRef.current = null;
    }
  }

  /** 中途停止：中止请求，服务端按中断处理并退回本次预扣积分 */
  function stopGenerate() {
    abortRef.current?.abort();
  }

  // 离开页面时：先兜底保存未落库的改动（站内跳转、切后台、关标签页都覆盖），再中止流式请求
  useEffect(() => {
    const flush = () => {
      if (dirtyRef.current && !streamingRef.current && !generatingRef.current) void persist(false, true);
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onVisibility);
      flush();
      abortRef.current?.abort();
      continueAbortRef.current?.abort();
    };
    // persist 每次渲染都是新引用，用 ref 判断即可；这里只需挂载一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 从「对话即创作」转交过来时带 generate=1：落地即开工，用户能看着逐字写出来
  const autoGenRef = useRef(false);
  useEffect(() => {
    if (searchParams.get('generate') !== '1' || autoGenRef.current) return;
    autoGenRef.current = true;
    // 先把参数抹掉，避免刷新页面又触发一次生成、再扣一次积分
    router.replace(`/app/works/${work.id}/chapters/${chapter.id}`);
    void generate();
    // generate 每次渲染都是新引用，靠 autoGenRef 保证只跑一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  function finalize() {
    start(async () => {
      const res = await saveChapterContentAction(chapter.id, contentRef.current, true);
      if (!res.ok) {
        toast(res.error || '定稿失败', 'error');
        return;
      }
      setDirty(false);
      setFinalOpen(false);
      toast('本章已定稿。请确认摘要，让记忆库承接下一章', 'success');
      setPanel('summary');
      if (!summaryConfirmed) {
        await generateSummary();
      }
      // 定稿后自动跑零成本五标准预验；未通过时打开检查面板，不阻断定稿
      void (async () => {
        try {
          const check = await runQuickCheckAction(chapter.id);
          if (!check.ok) return;
          const items = check.items || [];
          setChecks(items);
          const failed = items.filter((it: any) => !it.pass).length;
          if (failed) {
            setPanel('check');
            toast(`定稿完成，但 ${failed} 项规则预验未通过，已打开检查面板`, 'error');
          }
        } catch {
          // 预验失败不影响定稿
        }
      })();
      router.refresh();
    });
  }

  function generateSummary() {
    return startAi(async () => {
      const res = await generateSummaryAction(chapter.id, null);
      if (!res.ok) {
        toast(res.error || '摘要生成失败', 'error');
        return;
      }
      const parsed: any = res.parsed || {};
      setSummaryState({
        core_event: parsed.core_event || '',
        time_span: '',
        changes: parsed.character_changes || [],
        entities: (parsed.entity_changes || []).map((e: any) => ({
          type: e.type || 'place',
          name: e.name || '',
          state: e.state || '',
        })),
        reveals: parsed.reveals || [],
        fin: (parsed.foreshadowing_in || []).map((x: any) => (typeof x === 'string' ? x : x.title)).join('\n'),
        fout: (parsed.foreshadowing_out || []).map((x: any) => (typeof x === 'string' ? x : x.title)).join('\n'),
      });
      setSummaryConfirmed(false);
      toast(`摘要已生成${res.meta ? ` · ${res.meta.cost} 积分` : ''}，请逐项核对`, 'success');
    });
  }

  function confirmSummary() {
    if (!summaryState.core_event.trim()) {
      toast('核心事件不能为空', 'error');
      return;
    }
    start(async () => {
      const fin = summaryState.fin
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => {
          const [title, due] = line.split('|').map((s) => s.trim());
          return { title, due_chapter: due ? Number(due) : undefined };
        });
      const res = await confirmSummaryAction(work.id, chapter.id, {
        core_event: summaryState.core_event,
        character_changes: summaryState.changes.filter((c) => c.name.trim()),
        entity_changes: summaryState.entities
          .filter((e) => e.name.trim())
          .map((e) => ({ type: e.type, name: e.name.trim(), state: e.state.trim() })),
        reveals: summaryState.reveals.filter(Boolean),
        foreshadowing_in: fin,
        foreshadowing_out: summaryState.fout.split('\n').map((s) => s.trim()).filter(Boolean),
        time_span: summaryState.time_span,
      });
      if (!res.ok) {
        toast(res.error || '回写失败', 'error');
        return;
      }
      setSummaryConfirmed(true);
      toast('摘要已确认，人物、地点/物品、时间线与伏笔已回写', 'success');
      router.refresh();
    });
  }

  function runCheck() {
    start(async () => {
      const res = await runQuickCheckAction(chapter.id);
      if (!res.ok) {
        toast(res.error || '预验失败', 'error');
        return;
      }
      setChecks(res.items || []);
      setPanel('check');
    });
  }

  const polishModeLabel = polishMode === 'expand' ? '扩写' : polishMode === 'refine' ? '精修' : '润色';

  function runPolish() {
    const target =
      polishScope === 'selection'
        ? contentRef.current.slice(polishRange.start, polishRange.end).trim()
        : contentRef.current;
    if (!target) {
      toast(polishScope === 'selection' ? '选中的内容为空，请重新选中' : '没有可润色的正文', 'error');
      return;
    }
    // 精修 = 在润色基础上追加逐句打磨方向，避免再新增一个计费项
    const mode: AssistMode = polishMode === 'expand' ? 'expand' : 'polish';
    const directions = polishMode === 'refine' ? Array.from(new Set([...polishDirs, 'refine'])) : polishDirs;
    startAi(async () => {
      const res = await assistWriteAction(
        work.id,
        chapter.id,
        mode,
        contentRef.current,
        polishScope === 'selection' ? polishRange : null,
        polishCustom.trim() || undefined,
        undefined,
        { modelId, directions }
      );
      if (!res.ok) {
        toast(res.error || `${polishModeLabel}失败`, 'error');
        return;
      }
      const payload = res as { content?: string; meta?: any };
      const polished = payload.content || '';
      setPolishResult({ original: target, polished, meta: payload.meta });
      setPolishChecked(resultParagraphs(polished).map(() => true));
      toast(`${polishModeLabel}完成${payload.meta ? ` · ${payload.meta.cost} 积分` : ''}`, 'success');
    });
  }

  /** all=true 整段替换；false 只把勾选的段落拼回去 */
  function applyPolish(all: boolean) {
    if (!polishResult) return;
    const paras = resultParagraphs(polishResult.polished);
    const text = all ? polishResult.polished : paras.filter((_, i) => polishChecked[i]).join('\n\n');
    if (!text.trim()) {
      toast('至少勾选一个段落', 'error');
      return;
    }
    const before = contentRef.current;
    let next = text;
    let nextSelection = { start: 0, end: text.length };
    if (polishScope === 'selection') {
      const start = Math.min(polishRange.start, before.length);
      const end = Math.max(start, Math.min(polishRange.end, before.length));
      next = before.slice(0, start) + text + before.slice(end);
      nextSelection = { start, end: start + text.length };
    }
    setAiUndo({ content: before, label: `${polishModeLabel} · ${polishScope === 'selection' ? '选中段落' : '整章'}` });
    setContent(next);
    setSelection(nextSelection);
    setDirty(true);
    setPolishOpen(false);
    toast(all ? '已替换为 AI 结果，可撤销' : `已替换为勾选的 ${paras.filter((_, i) => polishChecked[i]).length} 段，可撤销`, 'success');
  }

  function undoAi() {
    if (!aiUndo) return;
    setContent(aiUndo.content);
    setDirty(true);
    setAiUndo(null);
    toast('已撤销 AI 改写', 'success');
  }

  /** 打开续写面板：记录当前光标位置，之后只在该位置插入 */
  function openContinue() {
    if (readOnly) {
      toast('只读成员不能续写', 'error');
      return;
    }
    if (isFinal) {
      toast('本章已定稿，需先「重新修订」再续写', 'error');
      return;
    }
    const pos = editorRef.current?.selectionStart ?? selection.start ?? contentRef.current.length;
    setContinueCursor(Math.max(0, Math.min(pos, contentRef.current.length)));
    setContinueText('');
    setContinueMeta(null);
    setContinueError('');
    setContinueOpen(true);
  }

  async function startContinue() {
    const cursor = continueCursor;
    const prefix = contentRef.current.slice(0, cursor);
    if (!prefix.trim()) {
      toast('光标前还没有正文，请先把光标放到要续写的位置', 'error');
      return;
    }
    if (continueBusy) return;
    setContinueBusy(true);
    setContinueText('');
    setContinueMeta(null);
    setContinueError('');
    const abort = new AbortController();
    continueAbortRef.current = abort;
    let full = '';
    try {
      const res = await fetch('/api/cowrite/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workId: work.id,
          chapterId: chapter.id,
          mode: 'from',
          content: contentRef.current,
          selection: null,
          instruction: continueCustom.trim() || undefined,
          modelId,
          directions: continueDirs,
          targetWords: continueWords,
          cursor,
        }),
        signal: abort.signal,
      });
      if (!res.ok || !res.body) throw new Error('续写服务不可用，请稍后重试');
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let streamError = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split('\n\n');
        buffer = parts.pop() || '';
        for (const part of parts) {
          const line = part.trim();
          if (!line.startsWith('data:')) continue;
          let payload: any;
          try {
            payload = JSON.parse(line.slice(5).trim());
          } catch {
            continue;
          }
          if (payload.type === 'delta' && typeof payload.text === 'string') {
            full += payload.text;
            setContinueText(full);
          }
          if (payload.type === 'result') {
            if (typeof payload.content === 'string' && payload.content.trim()) {
              full = payload.content.trim();
              setContinueText(full);
            }
            setContinueMeta(payload.meta || null);
          }
          if (payload.type === 'error') {
            streamError = payload.error || '续写失败';
          }
        }
      }
      if (streamError) throw new Error(streamError);
      if (!full.trim()) throw new Error('模型返回为空，请重试');
      toast('续写完成，可插入到光标处或正文末尾', 'success');
    } catch (e) {
      if (e instanceof Error && e.name === 'AbortError') {
        toast('已停止续写，本次消耗的积分已全额退回', 'success');
      } else {
        const message = e instanceof Error ? e.message : '续写失败';
        setContinueError(message);
        toast(message, 'error');
      }
    } finally {
      setContinueBusy(false);
      continueAbortRef.current = null;
    }
  }

  function stopContinue() {
    continueAbortRef.current?.abort();
  }

  /** 只插入，不覆盖已有正文；插入点默认光标处，也可放正文末尾 */
  function insertContinue(where: 'cursor' | 'end') {
    const text = continueText.trim();
    if (!text) return;
    const before = contentRef.current;
    const pos = where === 'cursor' ? Math.max(0, Math.min(continueCursor, before.length)) : before.length;
    const left = before.slice(0, pos);
    const right = before.slice(pos);
    const sepLeft = !left || /\n\s*$/.test(left) ? '' : '\n\n';
    const sepRight = !right || /^\s*\n/.test(right) ? '' : '\n\n';
    const next = left + sepLeft + text + sepRight + right;
    const caret = (left + sepLeft + text).length;
    setAiUndo({ content: before, label: where === 'cursor' ? '续写 · 光标处' : '续写 · 正文末尾' });
    setContent(next);
    setSelection({ start: caret, end: caret });
    setDirty(true);
    setContinueOpen(false);
    setContinueText('');
    toast('已插入续写内容，保存后生效，可撤销', 'success');
  }

  function tidyLayout() {
    if (readOnly || isFinal) return;
    const before = contentRef.current;
    const after = before
      .replace(/\r\n?/g, '\n')
      .replace(/\u200b|\ufeff/g, '')
      .split('\n')
      .map((line) => line.replace(/[ \t\u3000]+$/g, '').replace(/^[ \t\u3000]+/g, ''))
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    if (after === before.trim()) {
      toast('排版已经很干净，没有需要整理的空白', 'info');
      return;
    }
    setContent(after);
    setDirty(true);
    setSelection({ start: 0, end: 0 });
    toast('已整理首尾空格与连续空行，记得保存', 'success');
  }

  function runAi(mode: AssistMode, label: string) {
    if (readOnly) {
      toast('只读成员不能使用 AI 工具', 'error');
      return;
    }
    if (streaming) {
      toast('正在生成，请稍候', 'error');
      return;
    }
    startAi(async () => {
      const res = await assistWriteAction(work.id, chapter.id, mode, contentRef.current, null);
      if (!res.ok) {
        toast(res.error || 'AI 处理失败', 'error');
        return;
      }
      const payload = res as { content?: string; meta?: any };
      setAiPreview({ mode, label, content: payload.content || '', meta: payload.meta });
      if (payload.meta) {
        toast(`${label}完成 · ${payload.meta.cost} 积分`, 'success');
      }
    });
  }

  /** 打开章纲面板：先展示已保存的章纲，可直接改或重新生成 */
  function openOutline() {
    setOutlineText(outlineDraftRef.current);
    setOutlineMeta(null);
    setOutlineOpen(true);
  }

  /** 生成/更新章纲：写入 chapters.outline，与大纲页「AI 细纲」完全同一条链路 */
  function generateOutline() {
    if (readOnly) {
      toast('只读成员不能生成章纲', 'error');
      return;
    }
    if (!contentRef.current.trim() && !chapter.outline) {
      toast('先写正文或已有章纲，再让 AI 细化', 'error');
      return;
    }
    startAi(async () => {
      const res = await chapterOutlineAction(chapter.id, modelId, outlineReq.trim());
      if (!res.ok) {
        toast(res.error || '章纲生成失败', 'error');
        return;
      }
      const next = res.outline || '';
      outlineDraftRef.current = next;
      setOutlineText(next);
      setOutlineMeta(res.meta);
      toast('章纲已生成并写入本章记录，可继续编辑后保存', 'success');
    });
  }

  async function saveOutline() {
    if (readOnly) {
      toast('只读成员不能修改章纲', 'error');
      return;
    }
    const text = outlineText.trim();
    if (!text) {
      toast('章纲为空，先写一点或重新生成', 'error');
      return;
    }
    setOutlineSaving(true);
    try {
      const res = await saveChapterMeta(chapter.id, { outline: text });
      if (!res.ok) {
        toast(res.error || '保存章纲失败', 'error');
        return;
      }
      outlineDraftRef.current = text;
      setOutlineOpen(false);
      toast('章纲已保存到本章', 'success');
    } finally {
      setOutlineSaving(false);
    }
  }

  function applyAiInsert() {
    if (!aiPreview || isFinal || readOnly) return;
    setContent(`${contentRef.current.trimEnd()}\n\n${aiPreview.content.trim()}`);
    setDirty(true);
    setAiPreview(null);
    toast('已插入正文末尾，记得保存', 'success');
  }

  function applyAiReplace() {
    if (!aiPreview || isFinal || readOnly) return;
    setContent(aiPreview.content);
    setDirty(true);
    setAiPreview(null);
    toast('已替换正文，记得保存', 'success');
  }

  const matchCount = findText ? content.split(findText).length - 1 : 0;

  function replaceCurrent() {
    if (!findText) return;
    if (isFinal || readOnly) {
      toast('已定稿或只读，不能替换', 'error');
      return;
    }
    let index = content.indexOf(findText, selection.start);
    if (index < 0) index = content.indexOf(findText);
    if (index < 0) {
      toast('没有匹配内容', 'info');
      return;
    }
    const next = content.slice(0, index) + replaceText + content.slice(index + findText.length);
    setContent(next);
    setDirty(true);
    setSelection({ start: index + replaceText.length, end: index + replaceText.length });
    toast('已替换 1 处', 'success');
  }

  function replaceAll() {
    if (!findText) return;
    if (isFinal || readOnly) {
      toast('已定稿或只读，不能替换', 'error');
      return;
    }
    const count = content.split(findText).length - 1;
    if (!count) {
      toast('没有匹配内容', 'info');
      return;
    }
    setContent(content.split(findText).join(replaceText));
    setDirty(true);
    toast(`已替换 ${count} 处`, 'success');
  }

  function paragraphIndexAt(text: string, pos: number) {
    return Math.max(0, text.slice(0, Math.max(0, pos)).split(/\n{2,}/).length - 1);
  }

  function beginComment() {
    if (readOnly) {
      toast('只读成员不能添加批注', 'error');
      return;
    }
    const quote = content.slice(selection.start, selection.end).trim();
    setCommentQuote(quote);
    setCommentAnchor(paragraphIndexAt(content, selection.start));
    setCommentText('');
    setPanel('comments');
  }

  function submitComment() {
    if (readOnly) return;
    if (!commentText.trim()) {
      toast('请先写批注内容', 'error');
      return;
    }
    startComment(async () => {
      const res = await addCommentAction(chapter.id, commentAnchor, commentQuote, commentText);
      if (!res.ok) return toast(res.error || '批注失败', 'error');
      setCommentText('');
      toast(commentQuote ? '已批注选中段落' : '批注已添加', 'success');
      router.refresh();
    });
  }

  function replyTo(id: number) {
    const text = (replyDraft[id] || '').trim();
    if (!text) return;
    startComment(async () => {
      const res = await replyCommentAction(work.id, id, text);
      if (!res.ok) return toast(res.error || '回复失败', 'error');
      setReplyDraft((prev) => ({ ...prev, [id]: '' }));
      toast('已回复', 'success');
      router.refresh();
    });
  }

  function toggleCommentResolved(id: number, resolved: boolean) {
    startComment(async () => {
      const res = await setCommentResolvedAction(work.id, id, resolved);
      if (!res.ok) return toast(res.error || '更新失败', 'error');
      toast(resolved ? '批注已解决' : '批注已重新打开', 'success');
      router.refresh();
    });
  }

  function removeComment(id: number) {
    startComment(async () => {
      const res = await deleteCommentAction(work.id, id);
      if (!res.ok) return toast(res.error || '删除失败', 'error');
      toast('批注已删除', 'success');
      router.refresh();
    });
  }

  function openLightEditor(index = 0) {
    const blocks = contentRef.current.split(/\n{2,}/);
    const safe = Math.max(0, Math.min(blocks.length - 1, index));
    setLightIndex(safe);
    setLightText(blocks[safe] || '');
    setLightOpen(true);
  }

  function selectLightParagraph(index: number) {
    const safe = Math.max(0, Math.min(contentBlocks.length - 1, index));
    setLightIndex(safe);
    setLightText(contentBlocks[safe] || '');
  }

  function applyLightParagraph(save: boolean) {
    if (readOnly || isFinal) return;
    const blocks = contentRef.current.split(/\n{2,}/);
    if (!blocks.length) return;
    const nextBlocks = blocks.slice();
    nextBlocks[lightIndex] = lightText.trim();
    const next = nextBlocks.join('\n\n');
    setContent(next);
    setDirty(true);
    if (!save) {
      toast('已应用到正文，记得保存', 'success');
      setLightOpen(false);
      return;
    }
    startLight(async () => {
      const res = await saveChapterContentAction(chapter.id, next, false);
      if (!res.ok) return toast(res.error || '保存失败', 'error');
      setDirty(false);
      toast('段落已保存到草稿', 'success');
      setLightOpen(false);
      router.refresh();
    });
  }

  function mobileReviewPass() {
    if (readOnly) return;
    start(async () => {
      if (dirtyRef.current) await persist(false, true);
      const res = await reviewChapterAction(chapter.id, 'pass');
      if (!res.ok) return toast(res.error || '审阅失败', 'error');
      setDirty(false);
      toast('审阅通过，本章已定稿', 'success');
      router.refresh();
    });
  }

  /** 章节阶段流转：送审 / 通过（待定稿） / 退回返修，均先落盘再改状态 */
  function changeStage(nextStage: 'review' | 'draft' | 'rework') {
    if (readOnly) return;
    start(async () => {
      if (dirtyRef.current) await persist(false, true);
      const res = await setChapterStageAction(chapter.id, nextStage);
      if (!res.ok) return toast(res.error || '状态流转失败', 'error');
      setDirty(false);
      toast(
        nextStage === 'review' ? '已提交审阅' : nextStage === 'draft' ? '审阅通过，等待定稿' : '已退回返修，正文与快照都保留',
        'success'
      );
      router.refresh();
    });
  }

  function openDiff(versionId: number) {
    start(async () => {
      const res = await getVersionContentAction(versionId);
      if (!res.ok) {
        toast(res.error || '读取版本失败', 'error');
        return;
      }
      const payload = res as { content: string; label: string };
      setDiff({ id: versionId, label: payload.label, content: payload.content });
    });
  }

  function restoreParagraph(index: number, text: string) {
    if (isFinal || readOnly) return;
    const paragraphs = contentRef.current
      .split(/\n+/)
      .map((p) => p.trim())
      .filter(Boolean);
    while (paragraphs.length < index) paragraphs.push('');
    if (index < paragraphs.length) paragraphs[index] = text;
    else paragraphs.push(text);
    setContent(paragraphs.join('\n\n'));
    setDirty(true);
    toast('已恢复该段，保存后生效', 'success');
  }

  async function copyAiPreview() {
    const text = aiPreview?.content;
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      toast('已复制', 'success');
    } catch {
      toast('剪贴板不可用', 'error');
    }
  }

  async function copyOutline() {
    if (!outlineText.trim()) return;
    try {
      await navigator.clipboard.writeText(outlineText);
      toast('已复制', 'success');
    } catch {
      toast('剪贴板不可用', 'error');
    }
  }

  function removeChapter() {
    start(async () => {
      const res = await deleteChapter(chapter.id);
      if (!res.ok) {
        toast(res.error || '删除失败', 'error');
        return;
      }
      toast('章节已删除', 'success');
      router.push(`/app/works/${work.id}?tab=write`);
      router.refresh();
    });
  }

  function restore(id: number) {
    start(async () => {
      const res = await restoreVersionAction(id);
      if (!res.ok) {
        toast(res.error || '恢复失败', 'error');
        return;
      }
      setContent(res.content || '');
      setDirty(true);
      setVersionsOpen(false);
      toast('版本已恢复到编辑器，保存后生效', 'success');
      router.refresh();
    });
  }

  return (
    <div className="rounded-[1.75rem] bg-[#fbfbfa] p-4 pb-12 text-ink shadow-[0_36px_90px_-44px_rgba(0,0,0,0.9)] ring-1 ring-white/10 sm:p-5 lg:p-6 lg:pb-8">
      <div className="mb-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[11.5px] text-ink-400">
        <Link href={`/app/works/${work.id}?tab=write`} className="inline-flex w-fit items-center gap-1.5 transition hover:text-ink-800">
          <ArrowLeft size={12} /> 写作台
        </Link>
        <span className="text-ink-300">·</span>
        <Link href={`/app/works/${work.id}`} className="hover:text-ink-700">{work.title}</Link>
        <ChevronRight size={10} />
        <span className="min-w-0 truncate">{volume?.title}</span>
        <ChevronRight size={10} />
        <span className="shrink-0">第 {chapter.idx} 章</span>
      </div>

      <PageHeader
        eyebrow="Chapter editor"
        title={chapter.title}
        desc={`${chapter.rhythm} · ${chapter.task_type} · ${chapter.hook_type || '无'}钩 · 目标约 ${work.chapter_words} 字`}
        actions={
          <>
            <button
              onClick={() => persist(true)}
              disabled={saving || readOnly}
              className="btn-secondary whitespace-nowrap max-sm:!px-3"
              aria-label="保存"
            >
              {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
              <span className="max-sm:hidden">保存</span>
              {dirty && <span className="h-1.5 w-1.5 rounded-full bg-[#c9a14a]" aria-hidden />}
            </button>
            <button onClick={() => setVersionsOpen(true)} className="btn-ghost whitespace-nowrap max-sm:!px-3" aria-label="版本">
              <History size={14} /> <span className="max-sm:hidden">版本</span>
            </button>
            <button onClick={beginComment} className="btn-ghost hidden whitespace-nowrap sm:inline-flex" aria-label="批注">
              <MessageSquare size={14} /> 批注
              {openCommentCount > 0 && <span className="num text-[11px] text-seal-500">{openCommentCount}</span>}
            </button>
            {!readOnly && chapter.status === 'review' && canReview && (
              <>
                <button
                  onClick={() => changeStage('draft')}
                  disabled={pending}
                  className="btn-secondary whitespace-nowrap max-sm:!px-3"
                  title="审阅通过，回到草稿等待所有者定稿"
                >
                  <CheckCheck size={14} /> <span className="max-sm:hidden">通过</span>
                </button>
                <button
                  onClick={() => changeStage('rework')}
                  disabled={pending}
                  className="btn-ghost whitespace-nowrap max-sm:!px-3"
                  title="退回返修：保留正文，作者按批注修改后可再次送审"
                >
                  <span className="max-sm:hidden">退回</span>
                </button>
              </>
            )}
            {!readOnly && canEdit && chapter.status !== 'final' && chapter.status !== 'review' && content && (
              <button
                onClick={() => changeStage('review')}
                disabled={pending}
                className="btn-ghost whitespace-nowrap max-sm:!px-3"
                title="提交给审阅成员；审阅通过后再由所有者定稿"
              >
                <Send size={14} /> <span className="max-sm:hidden">送审</span>
              </button>
            )}
            <button
              onClick={() => setFinalOpen(true)}
              disabled={!content || isFinal || readOnly || !canFinalize}
              className="btn-primary whitespace-nowrap max-sm:!px-3"
              aria-label="定稿"
            >
              <Lock size={14} /> <span className="max-sm:hidden">{isFinal ? '已定稿' : '定稿'}</span>
            </button>
            {canDelete && (
              <ConfirmButton
                onConfirm={removeChapter}
                confirmText="确认删除本章？"
                className="btn-ghost whitespace-nowrap !text-seal-600 hover:!bg-seal-50 max-sm:!px-3"
              >
                <Trash2 size={14} /> <span className="max-sm:hidden">删除</span>
              </ConfirmButton>
            )}
          </>
        }
      >
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Badge tone={stageTone(chapter.status, summaryConfirmed)}>{stageLabel(chapter.status, summaryConfirmed)}</Badge>
          {chapter.status === 'review' && <span className="text-[10.5px] text-ink-400">审阅中：所有者仍可继续改稿</span>}
          {readOnly && <Badge tone="amber">只读</Badge>}
        </div>
      </PageHeader>

      <div className="mb-5 space-y-2">
        {/* 写作动作单独成组，固定在首屏，不与质检/工具混在一排 */}
        <div className="glass flex flex-wrap items-center gap-1 rounded-2xl p-1 sm:rounded-full">
          <span className="hidden shrink-0 items-center gap-1 pl-2 pr-1 text-[11px] font-medium uppercase tracking-[0.16em] text-ink-400 sm:flex">
            <PenLine size={11} /> 写作
          </span>
          <button
            onClick={() => (streaming ? stopGenerate() : generate())}
            disabled={readOnly}
            className={aiPillPrimary}
            title={streaming ? '停止生成（积分退回）' : '生成整章初稿'}
          >
            {streaming ? <Square size={11} /> : <Sparkles size={11} />} {streaming ? '停止' : 'AI写作'}
          </button>
          <button
            onClick={() => { setPolishScope('chapter'); setPolishResult(null); setPolishOpen(true); }}
            disabled={!content || aiBusy || isFinal || readOnly}
            className={aiPill}
            title="整章扩写与润色"
          >
            <Wand2 size={11} /> 扩写润色
          </button>
          <button onClick={openContinue} disabled={readOnly || isFinal || !content} className={aiPill} title="从光标处继续写，流式输出，可随时停止">
            <PenLine size={11} /> 续写正文
          </button>
          <button onClick={openOutline} disabled={readOnly} className={aiPill} title="查看/生成逐场景细纲，写入本章大纲（与大纲页同一份数据）">
            <Layers size={11} /> 章纲
          </button>
        </div>

        <div className="relative">
          <div className="mb-1.5 flex items-center gap-2 px-1">
            <span className="shrink-0 text-[11px] font-medium uppercase tracking-[0.16em] text-ink-400">质检与工具</span>
            <span className="h-px flex-1 bg-ink-900/[0.06]" />
            <span className="shrink-0 text-[11px] text-ink-400 lg:hidden">左右滑动</span>
          </div>
          <div
            ref={chipsRef}
            onScroll={syncChipEdges}
            className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar"
          >
            <Link href={`/app/works/${work.id}?tab=continuation`} className={aiPill} title="导入旧稿并逆向拆解">
              <BookOpen size={11} /> AI拆书
            </Link>
            <button onClick={runCheck} disabled={!content || pending || streaming} className={aiPill} title="五标准一致性初筛">
              <ShieldCheck size={11} /> AI审稿
            </button>
            <button onClick={() => runAi('proofread', 'AI纠错')} disabled={readOnly || aiBusy || !content} className={aiPill} title="校对错别字与标点">
              <SpellCheck size={11} /> AI纠错
            </button>
            <button onClick={() => runAi('deslop', 'AI去痕')} disabled={readOnly || aiBusy || !content} className={aiPill} title="去除空泛套话与 AI 腔">
              <Eraser size={11} /> AI去痕
            </button>
            <button onClick={() => runAi('screenplay', '剧本改编')} disabled={readOnly || aiBusy || !content} className={aiPill} title="把本章改编为剧本片段">
              <Clapperboard size={11} /> 剧本改编
            </button>
            <Link href={`/app/works/${work.id}?tab=toolbox`} className={aiPill} title="打开创作工具箱">
              <Wrench size={11} /> 更多AI工具
            </Link>
          </div>
          {/* 左右渐隐：只在对应方向还有未显示内容时出现，避免误以为工具只有一屏 */}
          <span
            aria-hidden
            className={cn(
              'pointer-events-none absolute inset-y-0 left-0 w-7 bg-gradient-to-r from-[#fbfbfa] to-transparent transition-opacity duration-200',
              chipEdges.left ? 'opacity-100' : 'opacity-0'
            )}
          />
          <span
            aria-hidden
            className={cn(
              'pointer-events-none absolute inset-y-0 right-0 w-7 bg-gradient-to-l from-[#fbfbfa] to-transparent transition-opacity duration-200',
              chipEdges.right ? 'opacity-100' : 'opacity-0'
            )}
          />
        </div>
      </div>

      <div className={cn('grid grid-cols-1 min-w-0 gap-4 editor-stage', (writing || focusMode) && 'is-deep', !focusMode && 'lg:grid-cols-[minmax(0,1fr)_320px]')}>
        <Card className="editor-paper !p-0 overflow-hidden min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink-900/[0.06] px-5 py-3">
            <PillNav
              ariaLabel="编辑与阅读模式"
              value={mode}
              onChange={(k) => setMode(k as any)}
              items={[
                { key: 'edit', label: '编辑' },
                { key: 'read', label: '阅读' },
              ]}
            />
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-ink-400">
              <span className="hidden sm:inline">{chapter.rhythm} · {chapter.task_type} · {chapter.hook_type || '无'}钩</span>
              <span className="num">{fmt(words)} / {work.chapter_words} 字</span>
              <span
                className={cn('inline-flex items-center gap-1 whitespace-nowrap', saveError ? 'text-seal-600' : dirty ? 'text-[#a07a20]' : saving ? 'text-ink-500' : 'text-jade-700')}
                aria-live="polite"
              >
                <span className={cn('h-1.5 w-1.5 rounded-full', saveError ? 'bg-seal-500' : dirty ? 'bg-[#c9a14a]' : saving ? 'bg-ink-400' : 'bg-jade-500')} />
                {saveError ? '保存失败' : saving ? '保存中…' : dirty ? '有未保存改动' : `${savedAt ? `${savedAt} 已保存` : '已保存'}`}
              </span>
            </div>
          </div>

          {mode === 'edit' && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink-900/[0.05] bg-white/40 px-5 py-2 text-[11px] text-ink-400">
              <div className="flex flex-wrap items-center gap-2">
                {selectedWords > 0 ? (
                  <>
                    <span className="num text-ink-600">已选中 {fmt(selectedWords)} 字</span>
                    <button
                      onClick={() => {
                        setPolishScope('selection');
                        setPolishRange(selection);
                        setPolishResult(null);
                        setPolishOpen(true);
                      }}
                      disabled={isFinal || readOnly || aiPending}
                      className={miniAction}
                    >
                      <Sparkles size={11} /> 润色选中
                    </button>
                    <button onClick={beginComment} disabled={readOnly} className={miniAction}>
                      <MessageSquare size={11} /> 批注选中
                    </button>
                  </>
                ) : (
                  <span className="hidden sm:inline">选中段落可局部润色</span>
                )}
                <button onClick={tidyLayout} disabled={isFinal || readOnly} className={miniAction}>
                  <Eraser size={11} /> 整理排版
                </button>
                <button onClick={() => setFindOpen(true)} className={miniAction}>
                  <Search size={11} /> 查找替换
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="hidden items-center gap-2 sm:flex">
                  <span>目标</span>
                  <TargetRing words={words} max={work.chapter_words} />
                  <span className="num">{Math.round((words / Math.max(1, work.chapter_words)) * 100)}%</span>
                </span>
                <span className="flex items-center gap-1">
                  <Type size={11} />
                  <Select
                    variant="ghost"
                    value={String(fontSize)}
                    onChange={(v) => setFontSize(Number(v))}
                    className="!w-auto !text-[11px] !text-ink-500"
                    menuWidth={90}
                    ariaLabel="正文字号"
                    options={[
                      { value: '15', label: '小' },
                      { value: '16.5', label: '标准' },
                      { value: '18', label: '大' },
                      { value: '20', label: '特大' },
                    ]}
                  />
                </span>
                <Select
                  variant="ghost"
                  value={String(lineHeight)}
                  onChange={(v) => setLineHeight(Number(v))}
                  className="!w-auto !text-[11px] !text-ink-500"
                  menuWidth={90}
                  ariaLabel="行距"
                  options={[
                    { value: '1.8', label: '紧凑' },
                    { value: '2.05', label: '适中' },
                    { value: '2.3', label: '宽松' },
                  ]}
                />
                <button onClick={() => setFocusMode((v) => !v)} className={miniAction}>
                  {focusMode ? <Minimize2 size={11} /> : <Maximize2 size={11} />} {focusMode ? '退出专注' : '专注'}
                </button>
              </div>
            </div>
          )}

          <div className="px-5 py-7 sm:px-9 sm:py-9">
            {readOnly && (
              <div className="mb-5 flex items-center gap-1.5 rounded-xl bg-[#fbf3e4]/80 px-3.5 py-2.5 text-[11.5px] leading-relaxed text-[#8a6417]">
                <ShieldCheck size={12} className="shrink-0" /> 只读成员：正文不可编辑，可复制、阅读或导出。
              </div>
            )}
            {isFinal && (
              <div className="mb-5 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-jade-50/70 px-3.5 py-2.5 text-[11.5px] leading-relaxed text-jade-700">
                <span className="flex min-w-0 items-center gap-1.5">
                  <Lock size={11} className="shrink-0" /> 本章已定稿，正文锁定。重新修订会先把定稿存档到版本历史。
                </span>
                <button
                  onClick={reopen}
                  disabled={pending}
                  className="flex shrink-0 items-center gap-1 rounded-full bg-white/80 px-2.5 py-1 text-[11px] text-ink-700 hairline transition hover:bg-white"
                >
                  {pending ? <Loader2 size={11} className="animate-spin" /> : <PenLine size={11} />} 重新修订
                </button>
              </div>
            )}
            {saveError && (
              <div className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-seal-200/70 bg-[#fdf1ef] px-3.5 py-2.5 text-[11.5px] leading-relaxed text-[#a3452f]" role="alert">
                <AlertTriangle size={12} className="shrink-0" />
                <span className="min-w-0 flex-1">第 {chapter.idx} 章《{chapterNameForEditor(chapter.title)}》保存失败：{saveError}</span>
                <button onClick={() => void persist(true)} className="shrink-0 rounded-full bg-white/80 px-2.5 py-1 text-[11px] text-ink-700 hairline hover:bg-white">重试保存</button>
              </div>
            )}
            {genError && (
              <div className="mb-5 rounded-xl border border-seal-200/60 bg-[#fdf1ef] px-3.5 py-2.5 text-[11.5px] leading-relaxed text-[#a3452f]">
                <div className="flex items-start gap-1.5">
                  <AlertTriangle size={12} className="mt-0.5 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <p className="text-[11px] uppercase tracking-wide text-[#a3452f]/60">生成失败 · 未写入正文</p>
                    <p className="mt-0.5">{genError.message}</p>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      {genError.code === 'INSUFFICIENT' && (
                        <Link href="/app/billing" className="rounded-full bg-white/80 px-2.5 py-1 text-[11px] text-ink-700 hairline hover:bg-white">
                          去充值
                        </Link>
                      )}
                      {(genError.code === 'PLAN_REQUIRED' || genError.code === 'NO_MODEL') && (
                        <Link
                          href={`/app/works/${work.id}`}
                          className="rounded-full bg-white/80 px-2.5 py-1 text-[11px] text-ink-700 hairline hover:bg-white"
                        >
                          切换模型
                        </Link>
                      )}
                      {(genError.code === 'NO_KEY' || genError.code === 'NO_BASE') && (
                        <span className="text-[11px] text-[#a3452f]/80">请让管理员在运营后台「模型管理」补上 API Key 与服务地址</span>
                      )}
                      <button
                        onClick={() => {
                          setGenError(null);
                          void generate();
                        }}
                        disabled={streaming}
                        className="rounded-full bg-white/80 px-2.5 py-1 text-[11px] text-ink-700 hairline transition hover:bg-white disabled:opacity-40"
                      >
                        重试
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}
            {aiUndo && (
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-jade-600/15 bg-jade-50/60 px-3.5 py-2.5 text-[11.5px] text-jade-700">
                <span className="flex min-w-0 items-center gap-1.5">
                  <Sparkles size={12} className="shrink-0" /> 已应用 AI 改写（{aiUndo.label}），保存前可撤销
                </span>
                <div className="flex shrink-0 items-center gap-2">
                  <button onClick={undoAi} className="flex items-center gap-1 rounded-full bg-white/80 px-2.5 py-1 text-[11px] text-ink-700 hairline hover:bg-white">
                    <RotateCcw size={11} /> 撤销
                  </button>
                  <button onClick={() => setAiUndo(null)} className="text-[11px] text-jade-700/70 hover:text-jade-700">
                    知道了
                  </button>
                </div>
              </div>
            )}
            {mode === 'edit' ? (
              <textarea
                ref={editorRef}
                value={displayContent}
                onChange={(e) => {
                  if (streaming || isFinal || readOnly) return;
                  setContent(e.target.value);
                  setDirty(true);
                  pokeWriting();
                  if (aiUndo) setAiUndo(null);
                }}
                onFocus={() => setInputFocused(true)}
                onBlur={() => setInputFocused(false)}
                onSelect={(e) => {
                  const start = e.currentTarget.selectionStart;
                  const end = e.currentTarget.selectionEnd;
                  // 普通打字只是收缩光标（0/0），不必每次按键都触发一次 re-render
                  setSelection((prev) => (prev.start === start && prev.end === end ? prev : { start, end }));
                }}
                readOnly={streaming || isFinal || readOnly}
                placeholder="从一个具体的场景开始。写不下去时，先用一句话写清“这一场结束时，谁的状态变了”。"
                className="mx-auto min-h-[60vh] w-full max-w-[42rem] resize-none bg-transparent font-sans text-ink-800 outline-none placeholder:text-ink-300"
                style={{ minHeight: 'calc(100vh - 330px)', fontSize: `${fontSize}px`, lineHeight }}
              />
            ) : displayContent ? (
              <div className="prose-doc mx-auto min-h-[50vh] max-w-[42rem]" style={{ fontSize: `${fontSize}px`, lineHeight }}>
                {displayContent.split(/\n+/).filter(Boolean).map((p, i) => (
                  <p key={i} className="doc-p">{p}</p>
                ))}
              </div>
            ) : (
              <EmptyState
                className="mx-auto min-h-[50vh] max-w-[42rem]"
                icon={<FileText size={18} />}
                title="这一章还没有正文"
                desc="切回编辑模式开始写，或用上方「AI写作」按当前记忆生成初稿。"
              />
            )}
            {streaming && (
              <div className="mt-4 flex items-center gap-2 text-[11.5px] text-ink-500">
                <Loader2 size={12} className="animate-spin" />
                {statusText || '正在生成…'}
                <span className="inline-block h-3.5 w-[1px] animate-blink bg-ink-900/40" />
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-ink-900/[0.06] bg-white/40 px-5 py-3 text-[11px] text-ink-400">
            <div className="flex flex-wrap items-center gap-3">
              <span className="flex items-center gap-1"><Database size={11} /> {stats.files} 个记忆文件 · {fmt(stats.tokens)} tokens</span>
              <span className="flex items-center gap-1"><FileText size={11} /> 模板 v{templateVersion}</span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button onClick={copyContent} className={miniAction}>
                <Copy size={11} /> 复制
              </button>
              {prev && (
                <button onClick={() => goChapter(prev.id)} className={miniAction} title={prev.title}>
                  <ArrowLeft size={11} /> 上一章
                </button>
              )}
              {next && (
                <button onClick={() => goChapter(next.id)} className={miniAction} title={next.title}>
                  下一章 <ArrowRight size={11} />
                </button>
              )}
            </div>
          </div>
        </Card>

        {!focusMode && (
        <aside className="editor-side space-y-4 lg:sticky lg:top-4 lg:self-start lg:max-h-[calc(100vh-32px)] lg:overflow-y-auto lg:pr-1">
          <Card>
            <SectionHeading title="生成初稿" desc="一次生成整章，按当前上下文组装提示词" />
            <div className="space-y-3">
              <div>
                <label className="label !text-[11px]">生成模型</label>
                <Select
                  className="!py-2 !text-[12.5px]"
                  value={modelId ? String(modelId) : ''}
                  onChange={(v) => setModelId(Number(v))}
                  disabled={streaming}
                  menuWidth={220}
                  ariaLabel="生成模型"
                  options={models.map((m) => ({
                    value: String(m.id),
                    label: m.label,
                    hint: m.whitelist_only ? 'VIP' : undefined,
                  }))}
                />
              </div>
              <div className="rounded-xl bg-ink-900/[0.03] px-3 py-2.5">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-[12.5px] text-ink-500">本次预估</span>
                  <span className="num text-[14px] font-medium text-ink-900">{estimate} 积分</span>
                </div>
                <p className="mt-1 text-[11.5px] leading-relaxed text-ink-400">
                  按次一口价 · 目标约 {work.chapter_words} 字
                </p>
                <p className="mt-0.5 text-[11.5px] leading-relaxed text-ink-400">
                  {user.plan.toUpperCase()} 折扣后 · 余额 {fmt(Math.round(user.points + user.quota))}
                  {estimate > limit && <span className="text-seal-500"> · 超过单章上限 {limit}</span>}
                </p>
              </div>
              {genMeta && (
                <div className="space-y-1">
                  <div className="rounded-lg bg-jade-50/70 px-3 py-2 text-[11.5px] leading-relaxed text-jade-700">
                    上次：{genMeta.model} · {genMeta.cost} 积分
                    {genMeta.files != null && ` · 带入 ${genMeta.files} 个文件`}
                  </div>
                  {/* 技能生效证据：本次真正写进提示词的技能与字数，未生效的给出原因 */}
                  {genMeta.skills?.entries?.length > 0 && (
                    <div className="rounded-lg border border-jade-600/15 bg-white/60 px-3 py-2 text-[11.5px] leading-relaxed">
                      {genMeta.skills.injected?.length > 0 ? (
                        <p className="text-jade-700">
                          本次实际注入技能 {genMeta.skills.injected.length} 个（共 {genMeta.skills.totalChars} 字）：
                          {genMeta.skills.injected
                            .map((s: any) => `${s.name} ${s.chars} 字${s.truncated ? '（已截断）' : ''}`)
                            .join('、')}
                        </p>
                      ) : (
                        <p className="text-[#8a6417]">本次没有技能被注入。</p>
                      )}
                      {genMeta.skills.entries
                        .filter((e: any) => e.injectedChars === 0)
                        .map((e: any) => (
                          <p key={e.key} className="text-[#8a6417]">
                            未生效：{e.name}——{e.reason}
                          </p>
                        ))}
                    </div>
                  )}
                </div>
              )}
              {streaming ? (
                <button onClick={stopGenerate} className="btn-secondary w-full">
                  <Square size={13} /> 停止生成（积分退回）
                </button>
              ) : (
                <button onClick={() => generate()} className="ai-charge btn-primary w-full">
                  <Sparkles size={14} /> {content ? '重新生成整章' : '生成整章初稿'}
                </button>
              )}
              <button
                onClick={() => generate(false, 'segments')}
                disabled={streaming || readOnly}
                className="btn-secondary w-full"
                title="按约 900 字一段接力生成，适合容易写长跑偏或后段走样的章节。每段 40 积分，通常 2—4 段。"
              >
                <Layers size={13} /> 分段生成（防截断）
              </button>
              {skillsPool.length > 0 && (
                <div className="rounded-xl bg-white/55 px-3 py-2.5 hairline">
                  <div className="flex items-center justify-between">
                    <span className="text-[11.5px] text-ink-500">本次使用的技能包</span>
                    <span className="num text-[11px] text-ink-400">
                      {selectedSkills.length}/{skillsPool.length}
                    </span>
                  </div>
                  <div className="mt-1.5">
                    <ChipGroup
                      multiple
                      ariaLabel="本次使用的技能包"
                      maxLabelWidth={140}
                      value={selectedSkills}
                      onChange={setSelectedSkills}
                      options={skillsPool.map((s) => ({ value: s.key, label: s.name }))}
                    />
                  </div>
                  <p className="mt-1 text-[11.5px] leading-relaxed text-ink-400">
                    默认带入作品已挂载的技能，这里可临时增减，不改动作品设置。
                  </p>
                </div>
              )}
              <p className="text-center text-[11.5px] leading-relaxed text-ink-400">⌘/Ctrl + Enter · 生成写入草稿；已定稿章节会先存档定稿版本</p>
            </div>
          </Card>

          <PillNav
            size="sm"
            indicator
            ariaLabel="编辑器侧栏面板"
            value={panel}
            onChange={(k) => setPanel(k as PanelTab)}
            items={[
              { key: 'context', label: '上下文', icon: <Database size={12} /> },
              { key: 'prompt', label: '提示词', icon: <Layers size={12} /> },
              { key: 'summary', label: '摘要', icon: <ClipboardCheck size={12} /> },
              { key: 'check', label: '预验', icon: <ShieldCheck size={12} /> },
              { key: 'trace', label: '执行', icon: <Activity size={12} /> },
              { key: 'versions', label: '版本', icon: <History size={12} /> },
              { key: 'comments', label: '批注', icon: <MessageSquare size={12} /> },
            ]}
          />

          <div className="min-h-[300px]">
            {panel === 'context' && <ContextPanel stats={stats} blocks={blocks} />}
            {panel === 'prompt' && <PromptPanel prompt={prompt} />}
            {panel === 'summary' && (
              <SummaryPanel
                state={summaryState}
                setState={setSummaryState}
                confirmed={summaryConfirmed}
                onGenerate={generateSummary}
                onConfirm={confirmSummary}
                pending={aiPending}
                generating={pending}
              />
            )}
            {panel === 'check' && <CheckPanel checks={checks} onRun={runCheck} pending={pending} />}
            {panel === 'trace' && <TracePanel runs={props.runs || []} />}
            {panel === 'versions' && <VersionsPanel versions={versions} onRestore={restore} pending={pending} />}
            {panel === 'comments' && (
              <Card>
                <div className="flex items-start justify-between">
                  <div>
                    <h3 className="text-[15px] font-semibold text-ink-900">行内批注</h3>
                    <p className="mt-0.5 text-[11.5px] leading-relaxed text-ink-400">按段落锚定，支持回复与解决；批注不会进入正文或导出文件。</p>
                  </div>
                  <Badge tone={openCommentCount ? 'amber' : 'green'}>{openCommentCount ? `${openCommentCount} 条待处理` : '全部已解决'}</Badge>
                </div>

                {!readOnly && (
                  <div className="mt-3 rounded-xl bg-white/60 p-3 hairline">
                    {commentQuote && (
                      <div className="mb-2 flex items-start gap-2 rounded-lg bg-ink-900/[0.03] px-2.5 py-2">
                        <span className="mt-0.5 h-1 w-1 shrink-0 rounded-full bg-seal-400" />
                        <p className="line-clamp-2 min-w-0 flex-1 text-[11.5px] leading-relaxed text-ink-500">{commentQuote}</p>
                        <button onClick={() => setCommentQuote('')} className="shrink-0 text-ink-300 hover:text-ink-600" aria-label="取消引用">
                          <X size={9} />
                        </button>
                      </div>
                    )}
                    <textarea
                      className="field-area min-h-[64px] !text-[11.5px]"
                      value={commentText}
                      onChange={(e) => setCommentText(e.target.value)}
                      placeholder={commentQuote ? '针对选中的这一段写批注…' : '先用光标选中段落，或直接写一条本章批注'}
                    />
                    <div className="mt-2 flex items-center justify-between">
                      <p className="text-[11px] text-ink-400">第 {commentAnchor + 1} 段 · {commentQuote ? '已锚定选中段落' : '未锚定段落'}</p>
                      <button onClick={submitComment} disabled={commentBusy || !commentText.trim()} className="btn-primary !px-2.5 !py-1.5 !text-[11px]">
                        {commentBusy ? <Loader2 size={10} className="animate-spin" /> : <Send size={10} />} 添加批注
                      </button>
                    </div>
                  </div>
                )}

                <div className="mt-3 max-h-[46vh] space-y-2 overflow-y-auto pr-1">
                  {topComments.map((comment) => {
                    const replies = repliesFor(comment.id);
                    return (
                      <div key={comment.id} className={cn('rounded-xl p-3 hairline', comment.resolved ? 'bg-white/35 opacity-70' : 'bg-white/65')}>
                        <div className="flex items-center gap-2">
                          <span className="flex h-5 w-5 items-center justify-center rounded-full bg-ink-900/[0.06] text-[11px] text-ink-600">
                            {comment.user_name?.slice(0, 1) || '?'}
                          </span>
                          <span className="text-[11px] font-medium text-ink-700">{comment.user_name || '成员'}</span>
                          <span className="text-[11px] text-ink-400">第 {comment.paragraph_index + 1} 段 · {timeAgo(comment.created_at)}</span>
                          {comment.resolved === 1 && <Badge tone="green" className="!px-1.5 !py-0 !text-[11px]">已解决</Badge>}
                          <div className="ml-auto flex items-center gap-1.5">
                            {!readOnly && (
                              <>
                                <button onClick={() => toggleCommentResolved(comment.id, comment.resolved === 0)} className="text-ink-300 transition hover:text-jade-600" title={comment.resolved ? '重新打开' : '标记解决'}>
                                  <CheckCheck size={11} />
                                </button>
                                <button onClick={() => removeComment(comment.id)} className="text-ink-300 transition hover:text-seal-500" title="删除批注">
                                  <Trash2 size={10} />
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                        {comment.quote && <p className="mt-2 border-l-2 border-seal-200 pl-2 text-[11.5px] leading-relaxed text-ink-400">{comment.quote}</p>}
                        <p className="mt-1.5 whitespace-pre-wrap text-[11.5px] leading-relaxed text-ink-700">{comment.content}</p>

                        {replies.length > 0 && (
                          <div className="mt-2 space-y-1.5 border-t border-ink-900/[0.06] pt-2">
                            {replies.map((reply) => (
                              <div key={reply.id} className="rounded-lg bg-ink-900/[0.02] px-2.5 py-2">
                                <p className="text-[11px] text-ink-400">
                                  {reply.user_name || '成员'} · {timeAgo(reply.created_at)}
                                </p>
                                <p className="mt-0.5 whitespace-pre-wrap text-[11.5px] leading-relaxed text-ink-600">{reply.content}</p>
                              </div>
                            ))}
                          </div>
                        )}

                        {!readOnly && (
                          <div className="mt-2 flex items-center gap-1.5">
                            <Reply size={9} className="shrink-0 text-ink-300" />
                            <input
                              className="field !py-1 !text-[11px]"
                              value={replyDraft[comment.id] || ''}
                              onChange={(e) => setReplyDraft((prev) => ({ ...prev, [comment.id]: e.target.value }))}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') replyTo(comment.id);
                              }}
                              placeholder="回复这条批注…"
                            />
                            <button onClick={() => replyTo(comment.id)} className="shrink-0 text-[11px] text-ink-500 hover:text-ink-900">发送</button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                  {!topComments.length && (
                    <p className="rounded-2xl border border-dashed border-ink-900/10 bg-white/40 px-5 py-9 text-center text-[11.5px] leading-relaxed text-ink-500">
                      还没有批注。选中一段正文后点“批注选中”，或直接在上方写一条本章批注。
                    </p>
                  )}
                </div>
              </Card>
            )}
          </div>
        </aside>
        )}
      </div>

      <Modal
        open={findOpen}
        onClose={() => setFindOpen(false)}
        title="查找与替换"
        desc={findText ? `整章匹配 ${matchCount} 处。快捷键 ⌘/Ctrl + F 或 H 可随时打开。` : '在整章正文中查找并替换，替换只写入草稿。'}
        width="max-w-xl"
        footer={
          <>
            <button className="btn-secondary" onClick={replaceCurrent} disabled={!matchCount || isFinal || readOnly}>
              <Replace size={12} /> 替换当前
            </button>
            <button className="btn-primary" onClick={replaceAll} disabled={!matchCount || isFinal || readOnly}>
              <Replace size={12} /> 全部替换
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <div>
            <label className="label">查找</label>
            <div className="relative">
              <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-300" />
              <input
                autoFocus
                className="field !pl-8 !text-[12px]"
                value={findText}
                onChange={(e) => setFindText(e.target.value)}
                placeholder="输入要查找的文字"
              />
            </div>
          </div>
          <div>
            <label className="label">替换为</label>
            <input className="field !text-[12px]" value={replaceText} onChange={(e) => setReplaceText(e.target.value)} placeholder="留空表示删除" />
          </div>
          <p className="text-[11.5px] leading-relaxed text-ink-400">定稿章节与只读成员只能查找，不能替换；替换后仍需保存。</p>
        </div>
      </Modal>

      <Modal
        open={!!diff}
        onClose={() => setDiff(null)}
        title={`版本对比 · ${diff?.label || ''}`}
        desc="左侧为当前正文，右侧为该版本。可按段只恢复需要的内容，或整版恢复为新草稿。"
        width="max-w-4xl"
        footer={
          <>
            <button className="btn-secondary" onClick={() => setDiff(null)}>关闭</button>
            <button
              className="btn-primary"
              disabled={!diff || isFinal || readOnly}
              onClick={() => {
                if (!diff) return;
                restore(diff.id);
                setDiff(null);
              }}
            >
              <RotateCcw size={12} /> 整版恢复
            </button>
          </>
        }
      >
        <div className="space-y-2">
          {(() => {
            const currentParas = content.split(/\n+/).map((p) => p.trim()).filter(Boolean);
            const versionParas = (diff?.content || '').split(/\n+/).map((p) => p.trim()).filter(Boolean);
            const total = Math.max(currentParas.length, versionParas.length);
            if (!total) return <p className="py-8 text-center text-[11px] text-ink-400">两个版本都没有正文。</p>;
            return Array.from({ length: total }).map((_, index) => {
              const cur = currentParas[index] || '';
              const ver = versionParas[index] || '';
              if (cur === ver) {
                return <p key={index} className="truncate text-[11px] text-ink-300">第 {index + 1} 段相同</p>;
              }
              return (
                <div key={index} className="grid gap-2 rounded-lg bg-white/55 p-2 hairline sm:grid-cols-2">
                  <div>
                    <p className="text-[11px] text-ink-400">当前 · 第 {index + 1} 段</p>
                    <p className="mt-0.5 text-[11.5px] leading-relaxed text-ink-600">{cur || '（当前无此段）'}</p>
                  </div>
                  <div>
                    <p className="text-[11px] text-ink-400">版本 · 第 {index + 1} 段</p>
                    <p className="mt-0.5 text-[11.5px] leading-relaxed text-ink-700">{ver || '（该版无此段）'}</p>
                    {ver && !isFinal && !readOnly && (
                      <button onClick={() => restoreParagraph(index, ver)} className="mt-1 text-[11px] text-jade-600 transition hover:text-jade-700">
                        用这段恢复 →
                      </button>
                    )}
                  </div>
                </div>
              );
            });
          })()}
        </div>
      </Modal>

      <Modal
        open={!!aiPreview}
        onClose={() => setAiPreview(null)}
        title={aiPreview?.label || 'AI 结果'}
        desc={
          aiPreview?.meta
            ? `本次 ${aiPreview.meta.cost} 积分 · ${aiPreview.meta.model}。结果需手动应用。`
            : '结果需手动应用。'
        }
        width="max-w-3xl"
        footer={
          <>
            <button className="btn-secondary" onClick={copyAiPreview}>
              <Copy size={12} /> 复制
            </button>
            {aiPreview?.mode === 'continue' && (
              <button className="btn-primary" onClick={applyAiInsert} disabled={isFinal || readOnly}>
                <Sparkles size={12} /> 插入正文末尾
              </button>
            )}
            {(aiPreview?.mode === 'proofread' || aiPreview?.mode === 'deslop') && (
              <button className="btn-primary" onClick={applyAiReplace} disabled={isFinal || readOnly}>
                <RotateCcw size={12} /> 替换正文
              </button>
            )}
            <button className="btn-ghost" onClick={() => setAiPreview(null)}>关闭</button>
          </>
        }
      >
        <pre className="max-h-[60vh] overflow-y-auto whitespace-pre-wrap rounded-xl bg-ink-900/[0.03] p-4 text-[11.5px] leading-[1.9] text-ink-700">
          {aiPreview?.content}
        </pre>
      </Modal>

      <Modal
        open={outlineOpen}
        onClose={() => setOutlineOpen(false)}
        title="章纲"
        desc="与大纲页「AI 细纲」共用同一份 chapters.outline：生成会直接更新本章记录，也可以在这里改完再保存。"
        width="max-w-3xl"
        footer={
          <>
            <button className="btn-secondary" onClick={generateOutline} disabled={aiPending || outlineSaving || readOnly}>
              {aiPending ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
              {outlineText ? '按当前要求重新生成' : '生成章纲'}
            </button>
            <button className="btn-secondary" onClick={copyOutline} disabled={!outlineText.trim()}>
              <Copy size={12} /> 复制
            </button>
            <button className="btn-primary" onClick={saveOutline} disabled={outlineSaving || readOnly || !outlineText.trim()}>
              {outlineSaving ? <Loader2 size={13} className="animate-spin" /> : <FileText size={13} />} 保存章纲
            </button>
            <button className="btn-ghost" onClick={() => setOutlineOpen(false)}>关闭</button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-1.5 rounded-xl bg-white/55 px-3 py-2.5 hairline">
            <span className="shrink-0 text-[11.5px] text-ink-400">本次要求</span>
            <input
              className="field !py-1.5 !text-[11px]"
              value={outlineReq}
              onChange={(e) => setOutlineReq(e.target.value)}
              disabled={aiPending}
              placeholder="可选，例如：只推进到主角做出决定；保留上一章结尾的钩子"
            />
          </div>
          {outlineText ? (
            <textarea
              value={outlineText}
              onChange={(e) => setOutlineText(e.target.value)}
              readOnly={readOnly}
              placeholder="章纲内容"
              className="field min-h-[38vh] resize-y !text-[11.5px] !leading-[1.9]"
            />
          ) : (
            <div className="rounded-2xl border border-dashed border-ink-900/10 bg-white/40 px-6 py-10 text-center text-[11.5px] leading-relaxed text-ink-500">
              本章还没有章纲。点下方「生成章纲」，会基于当前正文与本章任务卡生成逐场景细纲。
            </div>
          )}
          <div className="flex items-center justify-between gap-2 text-[11px] text-ink-400">
            <span>重新生成会覆盖本章已保存的章纲；正文不受影响。</span>
            {outlineMeta && (
              <span className="shrink-0">
                {outlineMeta.model} · {outlineMeta.cost} 积分
              </span>
            )}
          </div>
        </div>
      </Modal>

      <Modal
        open={finalOpen}
        onClose={() => setFinalOpen(false)}
        title="定稿本章"
        desc="定稿后会生成摘要并等待确认。摘要确认前，记忆库不会进入下一章。"
        footer={
          <>
            <button className="btn-secondary" onClick={() => setFinalOpen(false)}>再改改</button>
            <button className="btn-primary" onClick={finalize} disabled={pending}>
              {pending ? <Loader2 size={13} className="animate-spin" /> : <Lock size={13} />} 定稿并生成摘要
            </button>
          </>
        }
      >
        <div className="space-y-3 text-[11.5px] leading-relaxed text-ink-600">
          <p>当前 {fmt(words)} 字。定稿会保存一份不可修改的版本快照，草稿仍可继续生成。</p>
          <div className="rounded-xl bg-ink-900/[0.03] p-3 text-[11.5px] text-ink-500">
            定稿前自检：任务卡是否完成、人物是否违背行为准则、钩子是否落在结尾、与上一章是否接得上。可以先用右栏“预验”跑一次初筛。
          </div>
        </div>
      </Modal>

      <Modal
        open={exceedOpen}
        onClose={() => setExceedOpen(false)}
        title="超过单章消耗上限"
        desc={`本次预估 ${estimate} 积分，你的单章上限为 ${limit}。确认后才会调用模型。`}
        footer={
          <>
            <button className="btn-secondary" onClick={() => setExceedOpen(false)}>取消</button>
            <button
              className="btn-primary"
              onClick={() => {
                setExceedConfirmed(true);
                setExceedOpen(false);
                void generate(true);
              }}
            >
              确认生成
            </button>
          </>
        }
      >
        <p className="text-[11.5px] leading-relaxed text-ink-500">
          消耗上限用于防止单次误操作。升级 VIP / SVIP 可提高上限；也可以在设置里锁定性价比更高的模型。
        </p>
      </Modal>

      <Modal
        open={continueOpen}
        onClose={() => {
          if (continueBusy) return;
          setContinueOpen(false);
        }}
        title="AI 续写正文"
        desc={`从光标处（第 ${continueCursor} 字）继续写；结果只插入，不覆盖已有正文。`}
        width="max-w-3xl"
        footer={
          <>
            {continueBusy ? (
              <button className="btn-secondary" onClick={stopContinue}>
                <Square size={12} /> 停止续写
              </button>
            ) : (
              <button className="btn-secondary" onClick={startContinue}>
                {continueText ? <RotateCcw size={13} /> : <Sparkles size={13} />}
                {continueText ? '重新续写' : '开始续写'}
              </button>
            )}
            <button className="btn-secondary" disabled={continueBusy || !continueText.trim()} onClick={() => insertContinue('cursor')}>
              插入到光标处
            </button>
            <button className="btn-primary" disabled={continueBusy || !continueText.trim()} onClick={() => insertContinue('end')}>
              插入到正文末尾
            </button>
            <button className="btn-ghost" disabled={continueBusy} onClick={() => setContinueOpen(false)}>关闭</button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl bg-white/55 px-3 py-2.5 hairline">
            <div className="flex items-center gap-1.5">
              <span className="text-[11.5px] text-ink-400">字数</span>
              <Select
                ariaLabel="续写字数"
                value={String(continueWords)}
                onChange={(v) => setContinueWords(Number(v))}
                options={CONTINUE_WORD_OPTIONS.map((w) => ({ value: String(w), label: `${w} 字` }))}
                className="!w-auto !py-1.5 !text-[11px]"
                disabled={continueBusy}
              />
            </div>
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
              <span className="text-[11.5px] text-ink-400">走向</span>
              <ChipGroup
                multiple
                ariaLabel="续写走向"
                value={continueDirs}
                onChange={setContinueDirs}
                options={CONTINUE_DIRECTIONS.map((d) => ({ value: d.key, label: d.label }))}
              />
            </div>
            <div className="flex w-full items-center gap-1.5">
              <span className="shrink-0 text-[11.5px] text-ink-400">补充要求</span>
              <input
                className="field !py-1.5 !text-[11px]"
                value={continueCustom}
                onChange={(e) => setContinueCustom(e.target.value)}
                disabled={continueBusy}
                placeholder="可选，例如：让配角先开口；不要立刻解决冲突"
              />
            </div>
          </div>

          {continueError && (
            <div className="rounded-xl border border-red-200/60 bg-red-50/60 px-3 py-2 text-[11.5px] text-red-600">{continueError}</div>
          )}

          <div className="min-h-[180px] rounded-xl bg-jade-50/40 p-4 text-[11.5px] leading-[1.9] text-ink-700">
            {continueText ? (
              <div className="max-h-[46vh] overflow-y-auto whitespace-pre-wrap">{continueText}</div>
            ) : continueBusy ? (
              <div className="flex items-center gap-2 py-10 justify-center text-ink-400">
                <Loader2 size={14} className="animate-spin" /> 正在从光标处续写，可随时停止
              </div>
            ) : (
              <div className="py-10 text-center text-ink-400">设置字数与走向后开始。生成内容只在这里预览，不会直接写入正文。</div>
            )}
            {continueBusy && continueText && (
              <div className="mt-2 flex items-center gap-1.5 text-[11px] text-ink-400">
                <Loader2 size={10} className="animate-spin" /> 持续输出中，可点「停止续写」
              </div>
            )}
          </div>
          {continueMeta && !continueBusy && (
            <p className="text-right text-[11px] text-ink-400">
              {continueMeta.model} · 本次 {continueMeta.cost} 积分
            </p>
          )}
        </div>
      </Modal>

      <Modal
        open={polishOpen}
        onClose={() => setPolishOpen(false)}
        title={`AI ${polishModeLabel}${polishScope === 'selection' ? ' · 选中段落' : ' · 整章'}`}
        desc={
          polishScope === 'selection'
            ? `只处理你选中的 ${selectedWords} 字；预览后整段替换或只采纳部分段落。`
            : '只改表达，不改情节与信息。预览后整段替换或只采纳部分段落。'
        }
        width="max-w-4xl"
        footer={
          <>
            <button className="btn-secondary" onClick={runPolish} disabled={aiPending}>
              {aiPending ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />} {polishResult ? '按当前设置重新生成' : '开始生成'}
            </button>
            <button className="btn-secondary" disabled={!polishResult} onClick={() => applyPolish(false)}>
              仅应用勾选（{polishChecked.filter(Boolean).length}）
            </button>
            <button className="btn-primary" disabled={!polishResult} onClick={() => applyPolish(true)}>
              整段替换
            </button>
            <button className="btn-ghost" onClick={() => setPolishOpen(false)}>关闭</button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl bg-white/55 px-3 py-2.5 hairline">
            <div className="flex items-center gap-1.5">
              <span className="text-[11.5px] text-ink-400">动作</span>
              <ChipGroup
                ariaLabel="AI 处理动作"
                value={polishMode}
                onChange={(v) => setPolishMode(v as typeof polishMode)}
                options={[
                  { value: 'polish', label: '润色' },
                  { value: 'expand', label: '扩写' },
                  { value: 'refine', label: '精修' },
                ]}
              />
            </div>
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
              <span className="text-[11.5px] text-ink-400">方向</span>
              <ChipGroup
                multiple
                ariaLabel="改写方向"
                value={polishDirs}
                onChange={setPolishDirs}
                options={POLISH_DIRECTIONS.filter((d) => d.key !== 'refine').map((d) => ({ value: d.key, label: d.label }))}
              />
            </div>
            <div className="flex w-full items-center gap-1.5">
              <span className="shrink-0 text-[11.5px] text-ink-400">补充要求</span>
              <input
                className="field !py-1.5 !text-[11px]"
                value={polishCustom}
                onChange={(e) => setPolishCustom(e.target.value)}
                placeholder="可选，例如：保留对白节奏；不要加心理描写"
              />
            </div>
          </div>

          {!polishResult ? (
            <div className="rounded-2xl border border-dashed border-ink-900/10 bg-white/40 px-6 py-10 text-center text-[11.5px] leading-relaxed text-ink-500">
              选择动作与方向后点「开始生成」。产出会与原文对照，采纳前不会改动草稿。
            </div>
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <p className="mb-2 text-[11px] uppercase tracking-wide text-ink-400">{polishScope === 'selection' ? '选中原文' : '原文'}</p>
                <div className="max-h-[50vh] overflow-y-auto whitespace-pre-wrap rounded-xl bg-ink-900/[0.03] p-4 text-[11.5px] leading-[1.9] text-ink-600">{polishResult.original}</div>
              </div>
              <div>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <p className="text-[11px] uppercase tracking-wide text-ink-400">AI 结果 · {polishResult.meta?.model}</p>
                  <div className="flex items-center gap-1.5 text-[11px] text-ink-400">
                    <button
                      onClick={() => setPolishChecked(resultParagraphs(polishResult.polished).map(() => true))}
                      className="hover:text-ink-700"
                    >
                      全选
                    </button>
                    <span aria-hidden>/</span>
                    <button onClick={() => setPolishChecked(resultParagraphs(polishResult.polished).map(() => false))} className="hover:text-ink-700">
                      全不选
                    </button>
                  </div>
                </div>
                <div className="max-h-[50vh] space-y-1.5 overflow-y-auto rounded-xl bg-jade-50/50 p-3 text-[11.5px] leading-[1.9] text-ink-700">
                  {resultParagraphs(polishResult.polished).map((p, i) => (
                    <label
                      key={i}
                      className={cn(
                        'flex cursor-pointer items-start gap-2 rounded-lg px-2 py-1.5 transition',
                        polishChecked[i] ? 'bg-white/60' : 'opacity-45'
                      )}
                    >
                      <input
                        type="checkbox"
                        className="mt-1.5 shrink-0 accent-[#2f6f5e]"
                        checked={!!polishChecked[i]}
                        onChange={(e) =>
                          setPolishChecked((prev) => prev.map((v, idx) => (idx === i ? e.target.checked : v)))
                        }
                      />
                      <span className="min-w-0">{p}</span>
                    </label>
                  ))}
                </div>
                <p className="mt-1.5 text-[11.5px] leading-relaxed text-ink-400">
                  勾选的段落会按顺序拼回；未勾选的段落不会写入正文。替换后可撤销。
                </p>
              </div>
              <div className="md:col-span-2">
                <p className="mb-2 text-[11px] uppercase tracking-wide text-ink-400">段落级差异</p>
                <div className="max-h-[26vh] overflow-y-auto rounded-xl border border-ink-900/[0.07] p-2 text-[11.5px] leading-relaxed">
                  {wordDiff(polishResult.original, polishResult.polished).map((row, i) => (
                    <div key={i} className={cn('rounded px-2 py-1', row.type === 'add' && 'diff-add', row.type === 'del' && 'diff-del')}>
                      {row.text || ' '}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </Modal>

      <Modal
        open={versionsOpen}
        onClose={() => setVersionsOpen(false)}
        title="版本历史"
        desc="每次 AI 初稿与定稿都会留快照。恢复后仍是草稿，保存后才写入当前版本。"
        width="max-w-2xl"
      >
        <div className="space-y-2">
          {versions.map((v) => (
            <div key={v.id} className="flex items-start justify-between gap-3 rounded-xl bg-white/55 p-3 hairline">
              <div className="min-w-0">
                <p className="text-[11.5px] font-medium text-ink-800">{v.label}</p>
                <p className="mt-0.5 text-[11px] text-ink-400">{timeAgo(v.created_at)}</p>
                <p className="mt-1 line-clamp-2 text-[11.5px] leading-relaxed text-ink-400">{v.preview}…</p>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button onClick={() => openDiff(v.id)} className="btn-ghost !px-2.5 !py-1.5 !text-[11px]" title="与当前正文对比">
                  <Search size={10} /> 对比
                </button>
                <button onClick={() => restore(v.id)} disabled={pending || readOnly} className="btn-secondary shrink-0 !px-3 !py-1.5 !text-[11.5px]">
                  <RotateCcw size={11} /> 恢复
                </button>
              </div>
            </div>
          ))}
          {!versions.length && (
            <p className="rounded-2xl border border-dashed border-ink-900/10 bg-white/40 px-5 py-9 text-center text-[11.5px] leading-relaxed text-ink-500">
              还没有版本快照。生成初稿或定稿后会自动留档。
            </p>
          )}
        </div>
      </Modal>

      <Modal
        open={lightOpen}
        onClose={() => setLightOpen(false)}
        title="段落轻编辑"
        desc="适合手机端逐段修改：只替换当前段落，不动其他内容。保存后仍可回到完整编辑器。"
        width="max-w-3xl"
        footer={
          <>
            <button className="btn-secondary" onClick={() => setLightOpen(false)}>取消</button>
            <button className="btn-secondary" onClick={() => applyLightParagraph(false)} disabled={lightBusy}>仅应用到正文</button>
            <button className="btn-primary" onClick={() => applyLightParagraph(true)} disabled={lightBusy || readOnly || isFinal}>
              {lightBusy ? <Loader2 size={12} className="animate-spin" /> : <Save size={12} />} 应用并保存
            </button>
          </>
        }
      >
        <div className="grid gap-3 sm:grid-cols-[180px_1fr]">
          <div className="max-h-[46vh] space-y-1 overflow-y-auto pr-1">
            {contentBlocks.map((block, index) => (
              <button
                key={index}
                onClick={() => selectLightParagraph(index)}
                className={cn(
                  'w-full rounded-lg px-2.5 py-2 text-left transition hairline',
                  lightIndex === index ? 'bg-ink-900 text-white' : 'bg-white/55 text-ink-600 hover:bg-white'
                )}
              >
                <p className={cn('text-[11px]', lightIndex === index ? 'text-white/50' : 'text-ink-400')}>第 {index + 1} 段 · {countWords(block)} 字</p>
                <p className="mt-0.5 line-clamp-2 text-[11.5px] leading-relaxed">{block.trim() || '空段落'}</p>
              </button>
            ))}
          </div>
          <div>
            <textarea
              className="field-area min-h-[36vh] !text-[12px] leading-relaxed"
              value={lightText}
              onChange={(e) => setLightText(e.target.value)}
              placeholder="这一段要改成什么？"
            />
            <div className="mt-2 flex items-center justify-between text-[11px] text-ink-400">
              <span>正在编辑第 {lightIndex + 1} 段</span>
              <span className="num">{fmt(countWords(lightText))} 字</span>
            </div>
          </div>
        </div>
      </Modal>

      {!readOnly && !focusMode && !inputFocused && (
        <div className="fixed inset-x-3 bottom-[76px] z-40 flex items-center gap-1 rounded-full p-1.5 glass-strong lg:hidden" role="toolbar" aria-label="章节操作">
          <button onClick={() => persist(true)} disabled={saving} className="flex flex-1 flex-col items-center gap-0.5 rounded-full py-1.5 text-[11px] text-ink-600 transition disabled:opacity-40">
            {saving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
            {saving ? '保存中' : dirty ? '待保存' : '已保存'}
          </button>
          <button onClick={() => openLightEditor()} disabled={isFinal} className="flex flex-1 flex-col items-center gap-0.5 rounded-full py-1.5 text-[11px] text-ink-600 transition disabled:opacity-40">
            <Smartphone size={16} />
            轻编辑
          </button>
          <button onClick={beginComment} className="flex flex-1 flex-col items-center gap-0.5 rounded-full py-1.5 text-[11px] text-ink-600 transition">
            <MessageSquare size={16} />
            批注{openCommentCount ? ` ${openCommentCount}` : ''}
          </button>
          <button
            onClick={isFinal ? undefined : mobileReviewPass}
            disabled={!content || isFinal || pending}
            className="flex flex-1 flex-col items-center gap-0.5 rounded-full bg-ink-900 py-1.5 text-[11px] text-white transition disabled:bg-ink-900/[0.08] disabled:text-ink-400"
          >
            {pending ? <Loader2 size={16} className="animate-spin" /> : <CheckCheck size={16} />}
            {isFinal ? '已定稿' : '审阅通过'}
          </button>
        </div>
      )}
    </div>
  );
}

const RUN_STATUS: Record<RunStatus, { label: string; tone: 'green' | 'red' | 'amber' | 'default' | 'ink'; dot: string }> = {
  running: { label: '执行中', tone: 'amber', dot: 'bg-[#c9a14a]' },
  success: { label: '完成', tone: 'green', dot: 'bg-jade-500' },
  failed: { label: '失败', tone: 'red', dot: 'bg-seal-500' },
  cancelled: { label: '已停止', tone: 'default', dot: 'bg-ink-300' },
};

function TracePanel({ runs }: { runs: RunTrace[] }) {
  if (!runs.length) {
    return (
      <Card>
        <h3 className="text-[15px] font-semibold text-ink-900">执行轨迹</h3>
        <p className="mt-1 text-[11.5px] leading-relaxed text-ink-400">
          生成一次后，这里会记录装配了哪些上下文、用了哪个模型、写了多少字、花了多少积分。只展示可审计的动作，不展示模型隐式思维链。
        </p>
        <div className="mt-3">
          <EmptyState icon={<Activity size={16} />} title="还没有执行记录" desc="点上方「AI写作」生成一次，就能看到每一步。" />
        </div>
      </Card>
    );
  }

  return (
    <div className="space-y-2.5">
      {runs.map((run) => {
        const meta = RUN_STATUS[run.status] || RUN_STATUS.running;
        return (
          <Card key={run.id} className="!p-3.5">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', meta.dot)} />
                  <span className="truncate text-[12px] font-medium text-ink-800">{run.module || '生成任务'}</span>
                  <Badge tone={meta.tone}>{meta.label}</Badge>
                </div>
                <p className="mt-1 text-[10px] text-ink-400">
                  {run.model || '未记录模型'} · {fmt(run.output_tokens)} tokens · {fmt(run.points)} 积分 ·{' '}
                  {(run.latency_ms / 1000).toFixed(1)}s
                </p>
              </div>
              <span className="shrink-0 text-[9.5px] text-ink-300">{run.started_at.slice(5, 16)}</span>
            </div>

            <ol className="mt-2.5 space-y-1.5 border-t border-ink-900/[0.05] pt-2">
              {run.steps.map((step) => (
                <li key={step.id} className="flex items-start gap-2">
                  <span className="num mt-0.5 w-4 shrink-0 text-[9.5px] text-ink-300">{String(step.sequence).padStart(2, '0')}</span>
                  <span className="min-w-0 flex-1">
                    <span className="text-[11px] text-ink-700">{step.name}</span>
                    {step.output_summary && (
                      <span className="mt-0.5 block text-[10px] leading-relaxed text-ink-400">{step.output_summary}</span>
                    )}
                  </span>
                  {step.latency_ms > 0 && (
                    <span className="shrink-0 text-[9.5px] text-ink-300">{(step.latency_ms / 1000).toFixed(1)}s</span>
                  )}
                </li>
              ))}
            </ol>

            {run.error_message && (
              <p className="mt-2 rounded-lg bg-seal-50 px-2 py-1.5 text-[10px] leading-relaxed text-seal-600">{run.error_message}</p>
            )}
          </Card>
        );
      })}
    </div>
  );
}

function ContextPanel({ stats, blocks }: { stats: EditorProps['stats']; blocks: Record<string, string> }) {
  const [open, setOpen] = useState<string | null>('characters');
  // 预算条标签列只有一截宽：长名称给短别名，全称留在 tooltip 里
  const SHORT_LABEL: Record<string, string> = {
    recap: '近章摘要',
    long_recap: '长线回放',
    characters: '人物档案',
    rules: '世界观规则',
    foreshadowings: '伏笔窗口',
    plan: '全书进度',
    volume_plan: '本卷计划',
    style: '风格样本',
    style_profile: '文风画像',
    storyline: '故事线',
  };
  const sections = [
    { key: 'characters', label: '角色与记忆', icon: Database },
    { key: 'rules', label: '世界观规则', icon: ShieldCheck },
    { key: 'foreshadowings', label: '临近伏笔', icon: GitBranch },
    { key: 'recap', label: '前情提要', icon: History },
    { key: 'storyline', label: '故事线节点', icon: Activity },
    { key: 'chapter', label: '本章任务', icon: PenLine },
    { key: 'style', label: '风格与格式', icon: FileText },
  ];
  return (
    <Card>
      <div className="flex items-center justify-between">
        <h3 className="text-[15px] font-semibold text-ink-900">按需检索结果</h3>
        <span className="num text-[11px] text-ink-400">{fmt(stats.tokens)} tokens</span>
      </div>
      <div className="mt-2.5 grid grid-cols-2 gap-1.5 text-[11px]">
        {[
          ['人物', `${stats.characters} 张卡`],
          ['规则', `${stats.rules} 条`],
          ['伏笔', `${stats.foreshadowings} 条`],
          ['摘要', `${stats.summaries} 章`],
        ].map(([k, v]) => (
          <div key={k} className="flex justify-between rounded-lg bg-white/55 px-2 py-1.5 hairline">
            <span className="text-ink-400">{k}</span>
            <span className="text-ink-700">{v}</span>
          </div>
        ))}
      </div>
      {stats.omitted.length > 0 && (
        <p className="mt-2 text-[11.5px] leading-relaxed text-ink-400">已省略：{stats.omitted.join('；')}。</p>
      )}
      {stats.budget?.sections.length ? (
        <div className="mt-3 rounded-lg bg-white/55 px-2.5 py-2 hairline">
          <div className="flex items-center justify-between text-[11.5px] text-ink-500">
            <span>上下文预算</span>
            <span className={cn('num', stats.budget.overBudget ? 'text-seal-500' : 'text-ink-500')}>
              {stats.budget.totalChars} 字 · {fmt(stats.budget.totalTokens)} tokens
            </span>
          </div>
          <div className="mt-2 space-y-1.5 ctx-budget">
            {stats.budget.sections.map((s) => (
              <div key={s.key} className="flex items-center gap-2 text-[11px]">
                <span className="w-[72px] shrink-0 truncate text-ink-600" title={s.label}>
                  {SHORT_LABEL[s.key] || s.label}
                </span>
                <div className="h-1 flex-1 rounded-full bg-ink-900/[0.06]">
                  <div
                    className={cn('bar relative h-full rounded-full', s.trimmed ? 'bar-hot bg-seal-500' : 'bg-ink-900/50')}
                    style={{ width: `${Math.min(100, (s.chars / Math.max(1, s.budget)) * 100)}%` }}
                  >
                    <span className="tip" aria-hidden />
                  </div>
                </div>
                <span className={cn('num w-[64px] shrink-0 text-right', s.trimmed ? 'text-seal-500' : 'text-ink-500')}>
                  {s.chars}/{s.budget}
                </span>
                {s.trimmed && (
                  <span className="flex shrink-0 items-center gap-0.5 text-[11px] text-seal-500" title="超出固定预算，已保留开头并截断其余内容">
                    <Scissors size={10} /> 已截断
                  </span>
                )}
              </div>
            ))}
          </div>
          {stats.budget.overBudget && (
            <p className="mt-1.5 text-[11.5px] leading-relaxed text-seal-500">
              标红块已按固定预算截断：保留开头与本章直接相关内容，其余让位于近章回放。
            </p>
          )}
        </div>
      ) : null}
      <div className="mt-3 space-y-1.5">
        {sections.map((s) => (
          <div key={s.key} className="overflow-hidden rounded-lg border border-ink-900/[0.06]">
            <button onClick={() => setOpen(open === s.key ? null : s.key)} className="flex w-full items-center gap-2 bg-white/55 px-2.5 py-2 text-left">
              <s.icon size={13} className={cn('shrink-0', open === s.key ? 'text-ink-600' : 'text-ink-400')} />
              <span className="flex-1 text-[11.5px] font-medium text-ink-600">{s.label}</span>
              <ChevronDown size={12} className={cn('shrink-0 text-ink-300 transition', open === s.key && 'rotate-180')} />
            </button>
            {open === s.key && (
              <pre className="max-h-[240px] overflow-y-auto whitespace-pre-wrap bg-ink-900/[0.02] px-3 py-2.5 text-[11.5px] leading-[1.8] text-ink-500">
                {blocks[s.key] || '（无）'}
              </pre>
            )}
          </div>
        ))}
      </div>
    </Card>
  );
}

function PromptPanel({ prompt }: { prompt: string }) {
  const { toast } = useToast();
  return (
    <Card>
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-[15px] font-semibold text-ink-900">四块自动组装</h3>
        <button onClick={() => { navigator.clipboard?.writeText(prompt); toast('提示词已复制', 'success'); }} className="text-[11px] text-ink-400 hover:text-ink-700">
          <Copy size={9} className="mr-1 inline" />复制全文
        </button>
      </div>
      <p className="text-[11.5px] leading-relaxed text-ink-400">角色与记忆 → 前情提要 → 本章任务 → 风格与格式要求。生成前可预览，确认后一次生成整章。</p>
      <pre className="mt-2 max-h-[60vh] overflow-y-auto whitespace-pre-wrap rounded-xl bg-ink-900/[0.03] p-3 text-[11px] leading-[1.8] text-ink-500">{prompt}</pre>
    </Card>
  );
}

function SummaryPanel({
  state,
  setState,
  confirmed,
  onGenerate,
  onConfirm,
  generating,
  pending,
}: {
  state: SummaryState;
  setState: (s: SummaryState) => void;
  confirmed: boolean;
  onGenerate: () => void;
  onConfirm: () => void;
  generating: boolean;
  pending: boolean;
}) {
  return (
    <Card>
      <div className="flex items-start justify-between">
        <div>
          <h3 className="text-[15px] font-semibold text-ink-900">章节摘要与回写</h3>
          <p className="mt-0.5 text-[11.5px] leading-relaxed text-ink-400">定稿后自动生成，确认后分发到人物档案、时间线与伏笔清单。</p>
        </div>
        <Badge tone={confirmed ? 'green' : 'amber'} className="!px-2 !py-0.5 !text-[11px]">{confirmed ? '已回写' : '待确认'}</Badge>
      </div>
      <div className="mt-2 space-y-2.5">
        <button onClick={onGenerate} disabled={generating} className="btn-secondary w-full !py-1.5 !text-[11px]">
          {generating ? <Loader2 size={11} className="animate-spin" /> : <Sparkles size={11} />} 生成 / 重新生成摘要
        </button>
        <div>
          <label className="label !text-[11px]">核心事件</label>
          <textarea className="field-area min-h-[54px] !text-[11.5px]" value={state.core_event} onChange={(e) => setState({ ...state, core_event: e.target.value })} placeholder="一两句：谁做了什么，局势变成了什么" />
        </div>
        <div>
          <label className="label !text-[11px]">时间跨度</label>
          <input className="field !py-1.5 !text-[11.5px]" value={state.time_span} onChange={(e) => setState({ ...state, time_span: e.target.value })} placeholder="例如：同日·夜·二更" />
        </div>
        <div>
          <div className="mb-1 flex items-center justify-between">
            <label className="label !mb-0 !text-[11px]">人物状态变化</label>
            <button onClick={() => setState({ ...state, changes: [...state.changes, { name: '', state: '' }] })} className="text-[11px] text-ink-400 hover:text-ink-700">+ 添加</button>
          </div>
          <div className="space-y-1.5">
            {state.changes.map((c, i) => (
              <div key={i} className="flex gap-1">
                <input className="field !w-[70px] !px-2 !py-1 !text-[11px]" value={c.name} onChange={(e) => setState({ ...state, changes: state.changes.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} placeholder="角色" />
                <input className="field !flex-1 !px-2 !py-1 !text-[11px]" value={c.state} onChange={(e) => setState({ ...state, changes: state.changes.map((x, j) => (j === i ? { ...x, state: e.target.value } : x)) })} placeholder="本章结束时的位置与状态" />
              </div>
            ))}
            {!state.changes.length && <p className="text-[11px] text-ink-400">还没有状态变化。</p>}
          </div>
        </div>
        <div>
          <div className="mb-1 flex items-center justify-between">
            <label className="label !mb-0 !text-[11px]">地点 / 物品变化</label>
            <button
              onClick={() =>
                setState({ ...state, entities: [...state.entities, { type: 'place', name: '', state: '' }] })
              }
              className="text-[11px] text-ink-400 hover:text-ink-700"
            >
              + 添加
            </button>
          </div>
          <div className="space-y-1.5">
            {state.entities.map((entity, i) => (
              <div key={i} className="flex gap-1">
                <select
                  className="field !w-[62px] !px-1.5 !py-1 !text-[11px]"
                  value={entity.type}
                  onChange={(e) =>
                    setState({
                      ...state,
                      entities: state.entities.map((x, j) => (j === i ? { ...x, type: e.target.value } : x)),
                    })
                  }
                >
                  <option value="place">地点</option>
                  <option value="item">物品</option>
                  <option value="org">组织</option>
                </select>
                <input
                  className="field !w-[70px] !px-2 !py-1 !text-[11px]"
                  value={entity.name}
                  onChange={(e) =>
                    setState({
                      ...state,
                      entities: state.entities.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)),
                    })
                  }
                  placeholder="名称"
                />
                <input
                  className="field !flex-1 !px-2 !py-1 !text-[11px]"
                  value={entity.state}
                  onChange={(e) =>
                    setState({
                      ...state,
                      entities: state.entities.map((x, j) => (j === i ? { ...x, state: e.target.value } : x)),
                    })
                  }
                  placeholder="本章结束时的状态"
                />
                <button
                  onClick={() => setState({ ...state, entities: state.entities.filter((_, j) => j !== i) })}
                  className="shrink-0 px-1 text-ink-300 transition hover:text-seal-500"
                  aria-label="删除这条变化"
                >
                  <X size={10} />
                </button>
              </div>
            ))}
            {!state.entities.length && <p className="text-[11px] text-ink-400">本章没有地点或物品变化。</p>}
          </div>
        </div>
        <div>
          <label className="label !text-[11px]">信息揭示（一行一条）</label>
          <textarea className="field-area min-h-[50px] !text-[11px]" value={state.reveals.join('\n')} onChange={(e) => setState({ ...state, reveals: e.target.value.split('\n') })} />
        </div>
        <div>
          <label className="label !text-[11px]">新埋伏笔（一行一条，可写“标题 | 计划章号”）</label>
          <textarea className="field-area min-h-[44px] !text-[11px]" value={state.fin} onChange={(e) => setState({ ...state, fin: e.target.value })} />
        </div>
        <div>
          <label className="label !text-[11px]">回收伏笔（一行一条，需与清单标题一致）</label>
          <textarea className="field-area min-h-[44px] !text-[11px]" value={state.fout} onChange={(e) => setState({ ...state, fout: e.target.value })} />
        </div>
        <button onClick={onConfirm} disabled={pending} className="btn-primary w-full !py-2 !text-[11.5px]">
          {pending ? <Loader2 size={11} className="animate-spin" /> : <CheckCircle2 size={11} />} 确认并回写记忆库
        </button>
      </div>
    </Card>
  );
}

function CheckPanel({ checks, onRun, pending }: { checks: any[] | null; onRun: () => void; pending: boolean }) {
  return (
    <Card>
      <div className="flex items-start justify-between">
        <div>
          <h3 className="text-[15px] font-semibold text-ink-900">五标准预验</h3>
          <p className="mt-0.5 text-[11.5px] leading-relaxed text-ink-400">任务完成、人物符合、不矛盾、钩子到位、文风一致。只做规则初筛。</p>
        </div>
        <Gauge size={14} className="text-ink-300" />
      </div>
      <button onClick={onRun} disabled={pending} className="btn-secondary mt-2 w-full !py-1.5 !text-[11px]">
        {pending ? <Loader2 size={11} className="animate-spin" /> : <ShieldCheck size={11} />} 运行初筛
      </button>
      {checks && (
        <div className="mt-2.5 space-y-1.5">
          {checks.map((c) => (
            <div key={c.key} className="rounded-lg bg-white/55 p-2 hairline">
              <div className="flex items-center gap-1.5">
                {c.pass ? <CheckCircle2 size={11} className="text-jade-500" /> : <XCircle size={11} className="text-seal-500" />}
                <span className="text-[11px] font-medium text-ink-700">{c.title}</span>
              </div>
              <p className="mt-0.5 pl-[17px] text-[11.5px] leading-relaxed text-ink-400">{c.detail}</p>
            </div>
          ))}
        </div>
      )}
      {!checks && <p className="mt-2 text-[11.5px] leading-relaxed text-ink-400">生成初稿后运行一次。不达标项会定位到具体问题，而不是笼统“重写”。</p>}
    </Card>
  );
}

function VersionsPanel({ versions, onRestore, pending }: { versions: EditorProps['versions']; onRestore: (id: number) => void; pending: boolean }) {
  return (
    <Card>
      <h3 className="text-[15px] font-semibold text-ink-900">最近版本</h3>
      <div className="mt-2 space-y-1.5">
        {versions.slice(0, 6).map((v) => (
          <div key={v.id} className="rounded-lg bg-white/55 p-2 hairline">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-ink-700">{v.label}</span>
              <button onClick={() => onRestore(v.id)} disabled={pending} className="text-[11px] text-ink-400 hover:text-ink-700">恢复</button>
            </div>
            <p className="mt-0.5 text-[11px] text-ink-400">{timeAgo(v.created_at)} · {v.preview.slice(0, 40)}…</p>
          </div>
        ))}
        {!versions.length && (
          <p className="rounded-2xl border border-dashed border-ink-900/10 bg-white/40 px-4 py-8 text-center text-[11.5px] leading-relaxed text-ink-500">
            还没有版本快照。
          </p>
        )}
      </div>
    </Card>
  );
}
