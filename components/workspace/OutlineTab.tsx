'use client';

import { Select } from '@/components/ui/Select';
import { useEffect, useRef, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Save,
  Plus,
  ChevronDown,
  Pencil,
  Loader2,
  Sparkles,
  Trash2,
  AlertTriangle,
  Target,
  Flag,
  Wand2,
  ArrowRight,
  BookOpen,
  Layers,
  ListTree,
  Check,
  X,
} from 'lucide-react';
import type { WorkspaceData } from '@/lib/workspace';
import type { ChapterMeta, Volume } from '@/lib/types';
import type { BookPlanDraft } from '@/lib/plan';
import { planSummaryText, resolveBookPlan, wordLabel } from '@/lib/plan';
import {
  appendChapters,
  deleteChapter,
  previewChapterImpactAction,
  previewVolumeImpactAction,
  saveChapterMeta,
  saveOutlineMainline,
  saveVolume,
} from '@/lib/actions/work';
import type { OutlineImpact } from '@/lib/outline-impact';
import { ModelFailureNotice } from '@/components/workspace/ModelFailureNotice';
import { emitSpatialPulse } from '@/lib/spatial-events';
import { chapterOutlineAction } from '@/lib/actions/write';
import {
  aiChapterTaskAction,
  aiMainlineAction,
  applyBookPlanAction,
} from '@/lib/actions/setup';
import { applyChapterPlans, applyVolumePlan } from '@/lib/actions/prep';
import { startOutlinePlanAction } from '@/lib/actions/plan';
import PlanProgress from '@/components/workspace/PlanProgress';
import { AiModelPicker, resolveDefaultModel } from '@/components/workspace/AiModelPicker';
import type { ChapterDraftItem, PrepInput, PrepKind, VolumeDraft } from '@/lib/ai/prep';
import { Modal, ConfirmButton, ConfirmDialog } from '@/components/ui/Modal';
import { ChipGroup } from '@/components/ui/ChipGroup';
import { Badge, Card, EmptyState, SectionHeading } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/Toast';
import BatchGenerateCard from '@/components/workspace/BatchGenerateCard';
import ImportChaptersDialog from '@/components/workspace/ImportChaptersDialog';
import { cn } from '@/lib/utils';

const TASK_TYPES = ['推进', '揭示', '情绪'] as const;
const RHYTHMS = ['日常铺垫', '推进', '小高潮', '过渡'] as const;
const HOOKS = ['悬念', '反转', '冲突', '新信息', '两难'] as const;

const rhythmDot: Record<string, string> = {
  日常铺垫: 'bg-ink-200',
  推进: 'bg-jade-300',
  小高潮: 'bg-seal-400',
  过渡: 'bg-ink-300',
};

interface PrepStreamResult {
  draft: any;
  meta: any;
  text: string;
}

/**
 * 统一的前期准备流式生成：只返回草稿，不写库。
 * 中断时抛 AbortError 由调用方处理，已生成的文本由 onText 累积。
 */
async function streamPrep(
  workId: number,
  kind: PrepKind,
  input: PrepInput,
  modelId: number | null,
  signal: AbortSignal,
  onText?: (text: string) => void
): Promise<PrepStreamResult> {
  const res = await fetch('/api/generate/prep', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind, workId, modelId, input }),
    signal,
  });
  if (!res.ok || !res.body) {
    const data = await res.json().catch(() => ({}));
    throw Object.assign(new Error(data.error || `生成失败（${res.status}）`), {
      code: typeof data.code === 'string' ? data.code : undefined,
    });
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let text = '';
  let draft: any = null;
  let meta: any = null;
  let error: string | null = null;
  let errorCode: string | undefined;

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
      if (evt.type === 'chunk') {
        text += evt.text || '';
        onText?.(text);
      } else if (evt.type === 'draft') {
        draft = evt.data;
      } else if (evt.type === 'meta') {
        meta = evt;
      } else if (evt.type === 'error') {
        error = evt.message || '生成失败';
        errorCode = typeof evt.code === 'string' ? evt.code : undefined;
      } else if (evt.type === 'done') {
        break;
      }
    }
    if (error) break;
  }
  if (error) throw Object.assign(new Error(error), { code: errorCode });
  if (!draft) throw new Error('生成结果为空，请重试');
  return { draft, meta, text };
}

/** 位置序号已经单独占一列，标题里自带的「第N章」不要再显示一遍 */
function chapterName(title: string) {
  return title.replace(/^第\s*\d+\s*章[\s·:：.-]*/, '').trim() || title;
}

/** 判断某卷是否已有作者写过的内容，用于覆盖前二次确认 */
function volumeHasContent(v: Volume) {
  return !!(v.start_state || v.core_conflict || v.end_state || v.main_events || v.key_characters || v.hook);
}

/** 大纲改动影响清单：卷级与章节级确认弹窗共用 */
function OutlineImpactDetail({ impact }: { impact: OutlineImpact }) {
  return (
    <div className="space-y-2.5">
      <div className="flex items-start gap-2 rounded-xl bg-amber-50/70 px-3 py-2.5 text-[11px] text-amber-700">
        <AlertTriangle size={13} className="mt-0.5 shrink-0" />
        <div className="min-w-0">
          <p className="font-medium">{impact.text}</p>
          <p className="mt-0.5 text-[10px] text-amber-600/80">改动字段：{impact.changedLabels.join('、') || '—'}</p>
        </div>
      </div>
      {impact.chapters.length > 0 && (
        <div>
          <p className="label">受影响正文（{impact.chapters.length} 章）</p>
          <div className="flex flex-wrap gap-1.5">
            {impact.chapters.slice(0, 12).map((c) => (
              <span key={c.id} className="rounded bg-ink-900/[0.04] px-1.5 py-0.5 text-[9.5px] text-ink-600">
                第 {c.idx} 章{chapterName(c.title) ? `《${chapterName(c.title)}》` : ''}
                {c.word_count > 0 ? ` · ${c.word_count} 字` : ''}
              </span>
            ))}
            {impact.chapters.length > 12 && <span className="text-[9.5px] text-ink-400">等 {impact.chapters.length} 章</span>}
          </div>
        </div>
      )}
      {impact.foreshadowings.length > 0 && (
        <div>
          <p className="label">关联伏笔（{impact.foreshadowings.length} 条）</p>
          <div className="space-y-1">
            {impact.foreshadowings.slice(0, 8).map((f) => (
              <p key={f.id} className="text-[10px] text-ink-600">
                {f.title || '未命名伏笔'}（第 {f.planted_chapter} 章埋 → 第 {f.due_chapter} 章回收）
              </p>
            ))}
            {impact.foreshadowings.length > 8 && <p className="text-[9.5px] text-ink-400">等 {impact.foreshadowings.length} 条</p>}
          </div>
        </div>
      )}
      {impact.storylineNodes.length > 0 && (
        <div>
          <p className="label">关联故事线节点（{impact.storylineNodes.length} 个）</p>
          <div className="space-y-1">
            {impact.storylineNodes.slice(0, 8).map((n) => (
              <p key={n.id} className="text-[10px] text-ink-600">
                {n.storyline ? `${n.storyline} · ` : ''}
                {n.title || '未命名节点'}（第 {n.start_chapter}—{n.end_chapter} 章）
              </p>
            ))}
            {impact.storylineNodes.length > 8 && <p className="text-[9.5px] text-ink-400">等 {impact.storylineNodes.length} 个</p>}
          </div>
        </div>
      )}
      {impact.entities.length > 0 && (
        <div>
          <p className="label">改动中提到的既有设定</p>
          <div className="flex flex-wrap gap-1.5">
            {impact.entities.slice(0, 12).map((e, i) => (
              <span key={`${e.type}-${e.name}-${i}`} className="rounded bg-ink-900/[0.04] px-1.5 py-0.5 text-[9.5px] text-ink-600">
                {e.name}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** 影响确认弹窗的操作区：只存大纲 / 存并标记需复查 / 取消 */
function ImpactActions({
  onCancel,
  onSave,
  busy,
}: {
  onCancel: () => void;
  onSave: (markReview: boolean) => void;
  busy: boolean;
}) {
  return (
    <div className="flex shrink-0 gap-2">
      <button className="btn-secondary whitespace-nowrap" onClick={onCancel} disabled={busy}>
        取消
      </button>
      <button className="btn-secondary whitespace-nowrap" onClick={() => onSave(false)} disabled={busy}>
        只存大纲
      </button>
      <button className="btn-primary whitespace-nowrap" onClick={() => onSave(true)} disabled={busy}>
        {busy ? <Loader2 size={12} className="animate-spin" /> : null}存并标记需复查
      </button>
    </div>
  );
}

export default function OutlineTab({ data }: { data: WorkspaceData }) {
  const { work, mainline, volumes, chapters, rhythm } = data;
  const canManage = !!data.canManageMembers;
  const canEdit = data.workRole === 'owner' || data.workRole === 'editor';
  const plan = resolveBookPlan(work.total_words || 300000, work.chapter_words || 3000);
  const hasBody = chapters.some((c) => c.has_body);
  const writtenChapters = chapters.filter((c) => c.word_count > 0).length;
  const finalChapters = chapters.filter((c) => c.status === 'final').length;
  const [mainlineForm, setMainlineForm] = useState({
    motivation: mainline?.motivation || '',
    obstacle: mainline?.obstacle || '',
    goal: mainline?.goal || '',
    cost: mainline?.cost || '',
    growth: mainline?.growth || '',
    act1: mainline?.act1 || '',
    act2: mainline?.act2 || '',
    act3: mainline?.act3 || '',
  });
  const [pending, start] = useTransition();
  const [mainlineOpen, setMainlineOpen] = useState(false);
  const [mainlineReq, setMainlineReq] = useState('');
  const [mainlineBusy, setMainlineBusy] = useState(false);
  const [planOpen, setPlanOpen] = useState(false);
  const [planReq, setPlanReq] = useState('');
  const [planBusy, setPlanBusy] = useState(false);
  const [applyBusy, setApplyBusy] = useState(false);
  const [planDraft, setPlanDraft] = useState<BookPlanDraft | null>(null);
  const [planMeta, setPlanMeta] = useState<any>(null);
  const [planProgress, setPlanProgress] = useState('');
  const [planChars, setPlanChars] = useState(0);
  const [planMode, setPlanMode] = useState<'economy' | 'fast'>('economy');
  const planAbort = useRef<AbortController | null>(null);
  // 后台「逐卷补全全部章节卡」任务：进度来自服务端，弹窗关掉也不会丢
  const [outlineJobId, setOutlineJobId] = useState<number | null>(null);
  const [outlineJobBusy, setOutlineJobBusy] = useState(false);
  const [fillFirst, setFillFirst] = useState(true);
  const models = data.models || [];
  const [modelId, setModelId] = useState<number | null>(() =>
    resolveDefaultModel(models, data.preferredModelId, work.locked_model)
  );
  // AI 补全卷结构：逐卷生成草稿，统一预览后部分采纳
  const [batchOpen, setBatchOpen] = useState(false);
  const [batchReq, setBatchReq] = useState('');
  const [batchTargets, setBatchTargets] = useState<number[]>([]);
  const [batchDrafts, setBatchDrafts] = useState<{ volumeId: number; title: string; draft: VolumeDraft; checked: boolean }[]>([]);
  const [batchBusy, setBatchBusy] = useState(false);
  const [batchPartial, setBatchPartial] = useState('');
  const [batchMeta, setBatchMeta] = useState<any>(null);
  const [batchConfirm, setBatchConfirm] = useState(false);
  const [failure, setFailure] = useState<{
    message: string;
    code?: string;
    retry: (modelId?: number) => void;
  } | null>(null);
  const batchCtrl = useRef<AbortController | null>(null);
  const { toast } = useToast();
  const router = useRouter();

  // 打开弹窗时接入服务端最近一次后台规划任务：刷新 / 重启后进度仍在
  useEffect(() => {
    if (!planOpen) return;
    let alive = true;
    fetch(`/api/plan/status?workId=${work.id}&source=outline`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { ok?: boolean; snapshot?: { job?: { id?: number } } | null } | null) => {
        if (!alive) return;
        const id = d?.snapshot?.job?.id;
        if (id) setOutlineJobId(id);
      })
      .catch(() => {
        /* 离线时等用户手动启动 */
      });
    return () => {
      alive = false;
    };
  }, [planOpen, work.id]);

  const startOutlinePlan = async () => {
    if (outlineJobBusy) return;
    setOutlineJobBusy(true);
    try {
      const req =
        planReq.trim() ||
        `按目标 ${wordLabel(work.total_words)}、单章约 ${work.chapter_words} 字规划全书，每章给出可执行的任务卡`;
      const r = await startOutlinePlanAction(work.id, req, modelId, planMode, false);
      if (!r.ok) {
        toast(r.error || '启动失败', 'error');
        return;
      }
      setOutlineJobId(r.jobId);
      toast(r.reused ? '已有全书规划在后台运行，已接入它的进度' : '已在后台逐卷生成：可关闭弹窗，进度会保留', 'success');
    } finally {
      setOutlineJobBusy(false);
    }
  };

  const openBatch = () => {
    setBatchDrafts([]);
    setBatchPartial('');
    setBatchMeta(null);
    setBatchReq('');
    setBatchTargets(volumes.filter((v) => !v.main_events || !v.hook).map((v) => v.id));
    setBatchOpen(true);
  };

  const runBatch = async (overrideModelId?: number) => {
    if (!batchTargets.length) return toast('请选择要补全的卷', 'error');
    if (batchBusy) return;
    const useModelId = overrideModelId ?? modelId;
    setFailure(null);
    setBatchBusy(true);
    emitSpatialPulse('ai');
    setBatchDrafts([]);
    setBatchPartial('');
    const ctrl = new AbortController();
    batchCtrl.current = ctrl;
    const collected: typeof batchDrafts = [];
    try {
      for (const vid of batchTargets) {
        if (ctrl.signal.aborted) break;
        const vol = volumes.find((v) => v.id === vid);
        if (!vol) continue;
        const volChapters = chapters.filter((c) => c.volume_id === vid).length;
        const r = await streamPrep(
          work.id,
          'volume',
          {
            volumeId: vid,
            requirement: batchReq,
            targetWords: vol.target_words || Math.round((work.total_words || 300000) / Math.max(1, volumes.length)),
            count: Math.max(1, volChapters || 12),
            target: {
              title: vol.title,
              start_state: vol.start_state,
              core_conflict: vol.core_conflict,
              end_state: vol.end_state,
              main_events: vol.main_events,
            },
          },
          useModelId,
          ctrl.signal,
          setBatchPartial
        );
        collected.push({ volumeId: vid, title: vol.title, draft: r.draft, checked: true });
        setBatchDrafts([...collected]);
        if (r.meta) setBatchMeta(r.meta);
      }
      if (collected.length) {
        emitSpatialPulse('ok');
        toast('卷纲草稿已生成，逐卷勾选后采纳', 'success');
      }
    } catch (e) {
      if (ctrl.signal.aborted) {
        if (collected.length) toast('已中断，已生成的卷纲草稿已保留', 'success');
        else toast('已中断本次生成，未产生费用', 'success');
      } else {
        const msg = e instanceof Error ? e.message : '生成失败';
        setFailure({ message: msg, code: (e as { code?: string })?.code, retry: (id) => runBatch(id) });
        emitSpatialPulse('warn');
        toast(msg, 'error');
      }
    } finally {
      setBatchBusy(false);
      setBatchPartial('');
      batchCtrl.current = null;
    }
  };

  const applyBatch = async () => {
    const picked = batchDrafts.filter((d) => d.checked);
    if (!picked.length) return toast('请至少勾选一卷', 'error');
    const overwrite = picked.some((d) => {
      const vol = volumes.find((v) => v.id === d.volumeId);
      return vol ? volumeHasContent(vol) : false;
    });
    if (overwrite) {
      setBatchConfirm(true);
      return;
    }
    await doApplyBatch();
  };

  const doApplyBatch = async () => {
    const picked = batchDrafts.filter((d) => d.checked);
    if (!picked.length) return;
    for (const item of picked) {
      const res = await applyVolumePlan(work.id, item.volumeId, {
        title: item.draft.title,
        start_state: item.draft.start_state,
        core_conflict: item.draft.core_conflict,
        end_state: item.draft.end_state,
        main_events: item.draft.main_events,
        key_characters: item.draft.key_characters,
        hook: item.draft.hook,
        target_words: item.draft.target_words,
      });
      if (!res.ok) {
        toast(`${item.title}：${res.error || '采纳失败'}`, 'error');
        return;
      }
    }
    toast(`已采纳 ${picked.length} 卷卷纲`, 'success');
    setBatchOpen(false);
    router.refresh();
  };

  const saveMainline = () =>
    start(async () => {
      const res = await saveOutlineMainline(work.id, mainlineForm);
      if (res.ok) {
        toast('三幕主线已保存', 'success');
        router.refresh();
      } else toast(res.error || '保存失败', 'error');
    });

  const generateMainline = async () => {
    if (mainlineBusy) return;
    setMainlineBusy(true);
    try {
      const res: any = await aiMainlineAction(work.id, mainlineReq, modelId);
      if (!res.ok) {
        toast(res.error || '生成失败', 'error');
        return;
      }
      setMainlineForm({ ...mainlineForm, ...res.mainline });
      setMainlineOpen(false);
      toast(`主线已填入，确认后点保存${res.meta ? ` · ${res.meta.cost} 积分` : ''}`, 'success');
    } finally {
      setMainlineBusy(false);
    }
  };

  const previewPlan = async () => {
    if (planBusy) return;
    setPlanBusy(true);
    setPlanChars(0);
    setPlanProgress('正在读取作品设定与篇幅规划…');
    const ctrl = new AbortController();
    planAbort.current = ctrl;
    try {
      const res = await fetch('/api/generate/plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workId: work.id, requirement: planReq, modelId, mode: planMode }),
        signal: ctrl.signal,
      });
      if (!res.ok || !res.body) {
        toast((await res.json().catch(() => ({}))).error || '规划失败', 'error');
        return;
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      let draft: any = null;
      let meta: any = null;
      const warnings: string[] = [];
      let error = '';
      let done = false;
      while (!done) {
        const chunk = await reader.read();
        if (chunk.done) break;
        buf += decoder.decode(chunk.value, { stream: true });
        const parts = buf.split('\n\n');
        buf = parts.pop() || '';
        for (const part of parts) {
          const line = part.replace(/^data:\s*/, '').trim();
          if (!line) continue;
          let ev: any;
          try {
            ev = JSON.parse(line);
          } catch {
            continue;
          }
          if (ev.type === 'status') setPlanProgress(ev.text);
          else if (ev.type === 'chunk') setPlanChars((n) => n + String(ev.text || '').length);
          else if (ev.type === 'warning') warnings.push(String(ev.message || ''));
          else if (ev.type === 'meta') meta = ev;
          else if (ev.type === 'draft') draft = ev.data;
          else if (ev.type === 'error') error = String(ev.message || '规划失败');
          else if (ev.type === 'done') done = true;
        }
      }
      if (error) {
        toast(error, 'error');
        return;
      }
      if (!draft?.plan) {
        toast('生成已结束但没有拿到可用规划，请重试', 'error');
        return;
      }
      setPlanDraft(draft.plan);
      setPlanMeta(draft.meta ?? meta);
      if (warnings.length) toast(warnings[0], 'error');
      toast(`全书规划已生成，确认后应用${meta ? ` · ${meta.cost} 积分` : ''}`, 'success');
    } catch (e) {
      if (ctrl.signal.aborted) toast('已停止生成，进行中的调用已退款', 'success');
      else toast(e instanceof Error ? e.message : '规划失败', 'error');
    } finally {
      setPlanBusy(false);
      setPlanProgress('');
      planAbort.current = null;
    }
  };

  const applyPlan = async () => {
    if (!planDraft || applyBusy) return;
    setApplyBusy(true);
    try {
      const res: any = await applyBookPlanAction(work.id, planDraft, fillFirst);
      if (!res.ok) {
        toast(res.error || '应用失败', 'error');
        return;
      }
      toast(res.note + (res.filled ? ` 已拆解首卷 ${res.filled} 章。` : ''), 'success');
      setMainlineForm({ ...planDraft.mainline });
      setPlanOpen(false);
      router.refresh();
    } finally {
      setApplyBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <Card className="!bg-ink-900 !text-white">
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/10">
            <BookOpen size={17} />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-[13.5px] font-medium">百万字全书规划</p>
            <p className="mt-0.5 text-[10.5px] text-white/50">
              {planSummaryText(plan)}。当前已写 {writtenChapters} 章、定稿 {finalChapters} 章。
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-white/60">
              <span>总字数 {wordLabel(plan.totalWords)}</span>
              <span>预计 {plan.totalChapters} 章</span>
              <span>{plan.volumes} 卷 · 每卷约 {plan.chapterPerVolume} 章</span>
              <span>全书进度 {Math.min(100, Math.round((writtenChapters / Math.max(1, plan.totalChapters)) * 100))}%</span>
            </div>
          </div>
          <div className="flex basis-full flex-wrap gap-2 sm:basis-auto">
            <button
              onClick={() => {
                setPlanDraft(null);
                setPlanMeta(null);
                setPlanReq('');
                setPlanOpen(true);
              }}
              disabled={!canManage}
              className="whitespace-nowrap rounded-full bg-white px-3.5 py-1.5 text-[11px] font-medium text-ink-900 transition hover:bg-white/90 disabled:opacity-40"
            >
              <Sparkles size={11} className="inline" /> AI 规划全书
            </button>
            <button onClick={saveMainline} disabled={!canManage} className="whitespace-nowrap rounded-full bg-white/10 px-3.5 py-1.5 text-[11px] text-white/80 transition hover:bg-white/15 disabled:opacity-40">
              <Save size={11} className="inline" /> 保存主线
            </button>
          </div>
        </div>
        {hasBody && (
          <p className="mt-3 rounded-xl bg-white/[0.06] px-3 py-2 text-[9.5px] leading-relaxed text-white/45">
            作品已有正文。AI 全书规划只会回写三幕主线，不会重建卷章结构；如需补充章节，请用每卷的「AI 拆章」。
          </p>
        )}
      </Card>

      <div className="grid items-start gap-4 lg:grid-cols-[1fr_330px]">
        <Card>
          <SectionHeading
            title="一句话主线公式"
            desc="主角带着什么动机，在什么阻力下，最终达成或未达成什么，付出什么代价，获得什么成长。"
            action={
              <div className="flex items-center gap-2">
                <button onClick={() => setMainlineOpen(true)} disabled={!canEdit || mainlineBusy} className="btn-ghost !py-2 !text-[11.5px]">
                  <Sparkles size={12} /> AI 主线
                </button>
                <button onClick={saveMainline} disabled={pending || !canEdit} className="btn-secondary !py-2 !text-[12px]">
                  {pending ? <Loader2 size={12} className="animate-spin" /> : <Save size={12} />}保存
                </button>
              </div>
            }
          />
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-3">
              {[
                ['motivation', '动机', '他为什么非做不可'],
                ['obstacle', '阻力', '谁或什么在阻止他'],
                ['goal', '目标', '他要达成什么'],
                ['cost', '代价', '他会失去什么'],
                ['growth', '成长', '他最后变成谁'],
              ].map(([key, label, hint]) => (
                <div key={key}>
                  <label className="label">{label}</label>
                  <textarea
                    className="field-area min-h-[62px] !text-[11.5px]"
                    value={(mainlineForm as any)[key]}
                    onChange={(e) => setMainlineForm({ ...mainlineForm, [key]: e.target.value })}
                    placeholder={hint}
                  />
                </div>
              ))}
            </div>
            <div className="border-t border-ink-900/[0.06] pt-3">
              <p className="mb-2 text-[10px] font-medium uppercase tracking-[0.12em] text-ink-400">三幕结构 · 每幕一句核心事件</p>
              <div className="space-y-2">
                {[
                  ['act1', '第一幕 · 入局', '主角被迫进入新局，旧生活的平衡被打破'],
                  ['act2', '第二幕 · 代价', '冲突升级，主角第一次为选择付出不可逆的代价'],
                  ['act3', '第三幕 · 了结', '真相与代价同时抵达，主角做出最终选择'],
                ].map(([key, label, hint]) => (
                  <div key={key}>
                    <label className="label">{label}</label>
                    <textarea
                      className="field-area min-h-[52px] !text-[11.5px]"
                      value={(mainlineForm as any)[key]}
                      onChange={(e) => setMainlineForm({ ...mainlineForm, [key]: e.target.value })}
                      placeholder={hint}
                    />
                  </div>
                ))}
              </div>
            </div>
          </div>
        </Card>

        <div className="space-y-4">
          <Card>
            <div className="flex items-center gap-2">
              <div className={cn('flex h-8 w-8 items-center justify-center rounded-xl', rhythm.issues.length ? 'bg-seal-50 text-seal-500' : 'bg-jade-50 text-jade-600')}>
                {rhythm.issues.length ? <AlertTriangle size={15} /> : <Flag size={15} />}
              </div>
              <div>
                <p className="text-[12.5px] font-medium text-ink-900">节奏与钩子健康度</p>
                <p className="text-[9.5px] text-ink-400">{rhythm.issues.length ? `${rhythm.issues.length} 条提醒` : '经验法则通过'}</p>
              </div>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2 text-[10px]">
              {[
                ['最长连续日常', `${rhythm.dailyStreak} 章`, rhythm.dailyStreak >= 3],
                ['无小高潮间隔', `${rhythm.climaxGap} 章`, rhythm.climaxGap >= 5],
                ['缺钩子章节', `${rhythm.missingHooks.length} 章`, rhythm.missingHooks.length > 0],
                ['超期钩子', `${rhythm.overdueHooks.length} 章`, rhythm.overdueHooks.length > 0],
              ].map(([label, value, warn]) => (
                <div key={label as string} className={cn('rounded-xl px-2.5 py-2', warn ? 'bg-seal-50/70' : 'bg-white/55 hairline')}>
                  <p className="text-[8.5px] text-ink-400">{label}</p>
                  <p className={cn('num mt-0.5 text-[12px]', warn ? 'text-seal-600' : 'text-ink-800')}>{value}</p>
                </div>
              ))}
            </div>
            <div className="mt-3 space-y-1">
              {rhythm.issues.map((issue, i) => (
                <p key={i} className="text-[9.5px] leading-relaxed text-ink-500">· {issue}</p>
              ))}
              {!rhythm.issues.length && <p className="text-[9.5px] text-ink-500">· 连续三章不全日常，五章内有小高潮，每章有钩子。</p>}
            </div>
          </Card>

          <Card>
            <div className="flex items-center justify-between">
              <p className="text-[11px] font-medium text-ink-800">节奏分布</p>
              <span className="num text-[9px] text-ink-400">{chapters.length} 章</span>
            </div>
            <div className="mt-2.5 flex flex-wrap gap-[3px]">
              {chapters.map((c) => (
                <div key={c.id} className="group relative">
                  <div className={cn('h-3 w-2.5 rounded-[2px]', rhythmDot[c.rhythm] || 'bg-ink-200')} />
                  <span className="pointer-events-none absolute -top-8 left-1/2 hidden -translate-x-1/2 whitespace-nowrap rounded bg-ink-900 px-1.5 py-0.5 text-[8px] text-white group-hover:block">
                    第{c.idx}章 · {c.rhythm}
                  </span>
                </div>
              ))}
            </div>
            <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-[8.5px] text-ink-400">
              {[['日常铺垫', 'bg-ink-200'], ['推进', 'bg-jade-300'], ['小高潮', 'bg-seal-400'], ['过渡', 'bg-ink-300']].map(([label, color]) => (
                <span key={label} className="flex items-center gap-1"><span className={cn('h-1.5 w-1.5 rounded-full', color)} />{label}</span>
              ))}
            </div>
          </Card>
        </div>
      </div>

      <Card>
        <SectionHeading
          title="卷与章拆分"
          desc="每卷三句话：起点状态、核心冲突、终点状态。每章一行任务卡：核心事件 + 结束时的状态变化。"
          action={
            <div className="flex flex-wrap items-center justify-end gap-2">
              <AiModelPicker compact models={models} value={modelId} onChange={setModelId} />
              <ImportChaptersDialog
                workId={work.id}
                volumes={volumes.map((v) => ({ id: v.id, idx: v.idx, title: v.title }))}
                defaultVolumeId={volumes[0]?.id}
                canEdit={canEdit}
              />
              <button
                onClick={openBatch}
                disabled={!canEdit || !volumes.length}
                className="btn-secondary !py-2 !text-[12px]"
              >
                <Wand2 size={13} /> AI 补全卷结构
              </button>
              <AddVolumeButton
                workId={work.id}
                models={models}
                modelId={modelId}
                onModelChange={setModelId}
                chapterWords={work.chapter_words || 3000}
                canEdit={canEdit}
              />
            </div>
          }
        />
        {volumes.length > 6 && (
          <div className="sticky top-0 z-10 -mx-1 mb-3 bg-white/70 px-1 py-1.5 backdrop-blur lg:top-[72px]">
            <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto">
              <span className="shrink-0 text-[9.5px] text-ink-400">跳到</span>
              {volumes.map((v) => (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => document.getElementById(`volume-${v.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                  className="chip shrink-0 hover:border-ink-900/25 hover:bg-white"
                  title={v.title}
                >
                  第 {v.idx} 卷
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="space-y-4">
          {volumes.map((vol) => (
            <VolumeBlock
              key={vol.id}
              workId={work.id}
              chapterWords={work.chapter_words || 3000}
              volume={vol}
              chapters={chapters.filter((c) => c.volume_id === vol.id)}
              canManage={canManage}
              canEdit={canEdit}
              models={models}
              modelId={modelId}
              onModelChange={setModelId}
            />
          ))}
          {!volumes.length && (
            <EmptyState
              icon={<BookOpen size={17} />}
              title="还没有卷"
              desc="先建第一卷，再拆 10—20 章；也可以让 AI 按全书规划一次补全卷结构。"
              action={
                <AddVolumeButton
                  workId={work.id}
                  models={models}
                  modelId={modelId}
                  onModelChange={setModelId}
                  chapterWords={work.chapter_words || 3000}
                  canEdit={canEdit}
                />
              }
            />
          )}
        </div>
      </Card>

      <BatchGenerateCard
        workId={work.id}
        canEdit={canEdit}
        defaultFromIdx={chapters.find((c) => !c.has_body)?.idx ?? 1}
      />

      <Modal
        open={batchOpen}
        onClose={() => {
          if (batchBusy) batchCtrl.current?.abort();
          setBatchOpen(false);
        }}
        title="AI 补全卷结构"
        desc="按目标字数与章节数逐卷补全卷纲：每卷目标、核心冲突、主要事件、出场人物与卷末钩子。生成只做预览，勾选后才写入。"
        width="max-w-2xl"
        footer={
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <span className="text-[10px] text-ink-400">
              {batchMeta ? `由 ${batchMeta.model} 生成 · ${batchMeta.cost} 积分` : '未选择模型时使用默认模型'}
            </span>
            <div className="flex flex-wrap gap-2">
              {batchBusy ? (
                <button className="btn-secondary" onClick={() => batchCtrl.current?.abort()}>
                  <Loader2 size={12} className="animate-spin" /> 停止
                </button>
              ) : (
                <button className="btn-secondary" onClick={() => void runBatch()} disabled={!batchTargets.length}>
                  <Sparkles size={12} /> 生成卷纲草稿
                </button>
              )}
              {batchDrafts.length > 0 && (
                <button className="btn-primary" onClick={applyBatch} disabled={batchBusy}>
                  <Check size={12} /> 采纳勾选
                </button>
              )}
            </div>
          </div>
        }
      >
        <div className="space-y-4">
          <AiModelPicker models={models} value={modelId} onChange={setModelId} label="生成模型" />
          <div>
            <label className="label">补全哪些卷</label>
            <div className="grid gap-1.5 sm:grid-cols-2">
              {volumes.map((v) => {
                const checked = batchTargets.includes(v.id);
                return (
                  <label key={v.id} className="flex cursor-pointer items-center gap-2 rounded-xl bg-white/55 px-3 py-2 text-[11px] text-ink-700 hairline">
                    <input
                      type="checkbox"
                      className="accent-ink-900"
                      checked={checked}
                      onChange={(e) =>
                        setBatchTargets((prev) => (e.target.checked ? [...prev, v.id] : prev.filter((id) => id !== v.id)))
                      }
                    />
                    <span className="min-w-0 flex-1 truncate">第 {v.idx} 卷 · {v.title}</span>
                    {(!v.main_events || !v.hook) && <Badge tone="default">待补全</Badge>}
                  </label>
                );
              })}
            </div>
          </div>
          <div>
            <label className="label">给 AI 的要求（可选）</label>
            <textarea
              className="field-area min-h-[72px]"
              value={batchReq}
              onChange={(e) => setBatchReq(e.target.value)}
              placeholder="例如：每卷结尾都要留一个可回收的钩子；第二卷必须让盟友反水。"
            />
          </div>
          {failure && (
            <ModelFailureNotice
              message={failure.message}
              code={failure.code}
              models={models}
              currentModelId={modelId}
              onRetry={() => failure.retry()}
              onSwitchModel={(id) => {
                setModelId(id);
                failure.retry(id);
              }}
              onDismiss={() => setFailure(null)}
            />
          )}
          {batchPartial && (
            <div className="rounded-xl bg-ink-900/[0.03] p-3">
              <p className="mb-1 text-[9.5px] text-ink-400">已生成部分（中断后保留为草稿）</p>
              <pre className="max-h-32 overflow-y-auto whitespace-pre-wrap text-[10px] leading-relaxed text-ink-600">{batchPartial}</pre>
            </div>
          )}
          {batchDrafts.length > 0 && (
            <div className="space-y-2">
              <p className="text-[11px] font-medium text-ink-800">卷纲草稿（{batchDrafts.length}）</p>
              {batchDrafts.map((item) => (
                <div key={item.volumeId} className="rounded-xl bg-white/55 px-3 py-2.5 hairline">
                  <label className="flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      className="accent-ink-900"
                      checked={item.checked}
                      onChange={(e) =>
                        setBatchDrafts((prev) =>
                          prev.map((d) => (d.volumeId === item.volumeId ? { ...d, checked: e.target.checked } : d))
                        )
                      }
                    />
                    <span className="text-[11.5px] font-medium text-ink-800">{item.draft.title || item.title}</span>
                    {item.draft.target_words > 0 && <Badge tone="default">{wordLabel(item.draft.target_words)}字</Badge>}
                  </label>
                  <p className="mt-1 pl-6 text-[9.5px] leading-relaxed text-ink-400">起点：{item.draft.start_state || '—'}</p>
                  <p className="pl-6 text-[9.5px] leading-relaxed text-ink-400">冲突：{item.draft.core_conflict || '—'}</p>
                  <p className="pl-6 text-[9.5px] leading-relaxed text-ink-400">终点：{item.draft.end_state || '—'}</p>
                  <p className="pl-6 text-[9.5px] leading-relaxed text-ink-400">事件：{item.draft.main_events || '—'}</p>
                  <p className="pl-6 text-[9.5px] leading-relaxed text-ink-400">钩子：{item.draft.hook || '—'}</p>
                </div>
              ))}
            </div>
          )}
          {!batchDrafts.length && !batchPartial && (
            <p className="rounded-xl border border-dashed border-ink-900/10 py-6 text-center text-[11px] text-ink-400">
              选择要补全的卷后点“生成卷纲草稿”。生成不会直接覆盖已有卷纲。
            </p>
          )}
        </div>
      </Modal>

      <ConfirmDialog
        open={batchConfirm}
        onClose={() => setBatchConfirm(false)}
        onConfirm={() => void doApplyBatch()}
        title="覆盖已有卷纲？"
        desc="勾选的卷里已有作者写过的卷纲内容，采纳后这些字段会被草稿覆盖。"
        confirmText="确认覆盖"
      />

      <Modal
        open={mainlineOpen}
        onClose={() => setMainlineOpen(false)}
        title="AI 生成三幕主线"
        desc="可以提出你对主题、主角、反派或结局的要求。生成结果只会填入表单，确认后再保存。"
        width="max-w-xl"
        footer={
          <>
            <button className="btn-secondary" onClick={() => setMainlineOpen(false)}>取消</button>
            <button className="btn-primary" onClick={generateMainline} disabled={mainlineBusy}>
              {mainlineBusy ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}生成主线
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <AiModelPicker models={models} value={modelId} onChange={setModelId} label="生成模型" />
          <label className="label">给 AI 的要求（可选）</label>
          <textarea
            className="field-area min-h-[110px]"
            value={mainlineReq}
            onChange={(e) => setMainlineReq(e.target.value)}
            placeholder="例如：主角一开始只想查清兄长死因，但第二幕必须让他发现凶手与自己有关；结局不要爽文式大团圆，要付出不可逆代价。"
          />
          <p className="rounded-xl bg-ink-900/[0.03] px-3 py-2 text-[10px] leading-relaxed text-ink-500">
            生成会参考当前书名、题材、梗概、读者画像、已建卷与已有角色，不会凭空新增大设定。
          </p>
        </div>
      </Modal>

      <Modal
        open={planOpen}
        onClose={() => {
          if (planBusy) planAbort.current?.abort();
          setPlanOpen(false);
        }}
        title="AI 全书规划"
        desc="按目标总字数与单章字数推算卷章规模。AI 会给出三幕主线与分卷计划，确认后写入作品。"
        width="max-w-3xl"
        footer={
          <div className="flex w-full items-center justify-between gap-3">
            <span className="text-[10px] text-ink-400">{planMeta ? `由 ${planMeta.model} 生成 · ${planMeta.cost} 积分` : `当前规模：${planSummaryText(plan)}`}</span>
            <div className="flex gap-2">
              {planBusy && (
                <button className="btn-secondary" onClick={() => planAbort.current?.abort()}>
                  <X size={12} />停止
                </button>
              )}
              {planDraft && (
                <button className="btn-secondary" onClick={previewPlan} disabled={planBusy}>
                  {planBusy ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}重新生成
                </button>
              )}
              {planDraft ? (
                <button className="btn-primary" onClick={applyPlan} disabled={applyBusy}>
                  {applyBusy ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}应用到作品
                </button>
              ) : (
                <button className="btn-primary" onClick={previewPlan} disabled={planBusy}>
                  {planBusy ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}生成规划
                </button>
              )}
            </div>
          </div>
        }
      >
        <div className="space-y-4">
          {planBusy && (
            <div className="rounded-xl border border-hairline bg-ink-900/[0.03] px-3.5 py-3">
              <p className="flex items-center gap-1.5 text-[11px] font-medium text-ink-700">
                <Loader2 size={12} className="animate-spin" />{planProgress || '正在生成…'}
              </p>
              {planChars > 0 && (
                <p className="mt-1 text-[10px] text-ink-500">
                  已接收 {planChars} 字 ·{' '}
                  {planMode === 'economy'
                    ? '一次调用生成全书（省钱模式），停止后未结算部分全额退款'
                    : '骨架与首卷章节卡分批并行生成，停止后未结算部分全额退款'}
                </p>
              )}
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-hairline px-3.5 py-2.5">
            <div className="min-w-0">
              <p className="text-[11px] font-medium text-ink-700">生成档位</p>
              <p className="mt-0.5 text-[11px] text-ink-500">
                {planMode === 'economy'
                  ? '省钱（默认）：1 次调用，积分更低，但需等全部生成完'
                  : '极速：骨架 / 卷细节 / 首卷拆章分批并行，快约 38%，积分约多 29%'}
              </p>
            </div>
            <ChipGroup
              ariaLabel="生成档位"
              value={planMode}
              onChange={(v) => setPlanMode(v === 'fast' ? 'fast' : 'economy')}
              options={[
                { value: 'economy', label: '省钱' },
                { value: 'fast', label: '极速' },
              ]}
            />
          </div>
          <AiModelPicker models={models} value={modelId} onChange={setModelId} label="生成模型" />
          <div>
            <label className="label">给 AI 的要求（可选）</label>
            <textarea
              className="field-area min-h-[100px]"
              value={planReq}
              onChange={(e) => setPlanReq(e.target.value)}
              placeholder="例如：全书中段要让最重要的盟友反水；每卷结尾必须回收一条伏笔；第三幕反转要指向主角自己的身世。"
            />
          </div>
          <div className="rounded-xl border border-hairline px-3.5 py-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[11px] font-medium text-ink-700">逐卷补全全部章节卡（后台任务）</p>
                <p className="mt-0.5 text-[11px] leading-relaxed text-ink-500">
                  按当前篇幅逐卷拆章，300+ 章可分多拍生成；可关页或重启续跑，失败可单卷重试，完成后只补空章节。
                </p>
              </div>
              <button
                type="button"
                className="btn-secondary !py-1 !text-[11px]"
                disabled={outlineJobBusy || !canEdit}
                onClick={() => void startOutlinePlan()}
              >
                {outlineJobBusy ? <Loader2 size={12} className="animate-spin" /> : <Layers size={12} />} 启动逐卷补全
              </button>
            </div>
            {outlineJobId ? (
              <div className="mt-2">
                <PlanProgress
                  workId={work.id}
                  jobId={outlineJobId}
                  canEdit={canEdit}
                  strategy="fill"
                  compact
                  onChanged={() => router.refresh()}
                />
              </div>
            ) : null}
          </div>
          <div className="rounded-xl bg-ink-900/[0.03] px-3.5 py-3 text-[10.5px] leading-relaxed text-ink-500">
            <p className="flex items-center gap-1.5 font-medium text-ink-700"><Layers size={12} /> 篇幅规划</p>
            <p className="mt-1">{planSummaryText(plan)}</p>
            {hasBody ? (
              <p className="mt-1 text-seal-600">检测到已有正文：本次只会回写三幕主线，卷章结构不会被重建。</p>
            ) : (
              <label className="mt-2 flex cursor-pointer items-center gap-2 text-ink-600">
                <input type="checkbox" checked={fillFirst} onChange={(e) => setFillFirst(e.target.checked)} className="accent-ink-900" />
                同时用 AI 拆解第一卷章节任务卡
              </label>
            )}
          </div>
          {planDraft && (
            <div className="space-y-3">
              <div className="rounded-xl bg-white/60 p-3 hairline">
                <p className="text-[11px] font-medium text-ink-800">三幕主线</p>
                <div className="mt-2 grid gap-2 sm:grid-cols-3 text-[10px] leading-relaxed text-ink-600">
                  {[
                    ['第一幕', planDraft.mainline.act1],
                    ['第二幕', planDraft.mainline.act2],
                    ['第三幕', planDraft.mainline.act3],
                  ].map(([label, text]) => (
                    <div key={label} className="rounded-lg bg-white/60 p-2">
                      <p className="text-[9px] uppercase tracking-wide text-ink-400">{label}</p>
                      <p className="mt-1">{text || '—'}</p>
                    </div>
                  ))}
                </div>
                <p className="mt-2 text-[10px] text-ink-500">动机：{planDraft.mainline.motivation || '—'}｜代价：{planDraft.mainline.cost || '—'}</p>
              </div>
              <div className="space-y-2">
                <p className="flex items-center gap-1.5 text-[11px] font-medium text-ink-800"><ListTree size={12} /> 分卷计划（{planDraft.volumes.length} 卷）</p>
                {planDraft.volumes.map((v) => (
                  <div key={v.idx} className="rounded-xl bg-white/55 px-3 py-2.5 hairline">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[11.5px] font-medium text-ink-800">{v.title}</span>
                      <Badge tone="default">{v.chapter_count} 章</Badge>
                      {v.chapters?.length ? <Badge tone="green">已含首卷章节卡</Badge> : null}
                    </div>
                    <p className="mt-1 text-[9.5px] leading-relaxed text-ink-400">起点：{v.start_state || '—'}</p>
                    <p className="text-[9.5px] leading-relaxed text-ink-400">冲突：{v.core_conflict || '—'}</p>
                    <p className="text-[9.5px] leading-relaxed text-ink-400">终点：{v.end_state || '—'}</p>
                  </div>
                ))}
              </div>
              {planDraft.notes && (
                <p className="rounded-xl bg-jade-50/60 px-3 py-2 text-[10px] leading-relaxed text-jade-700">{planDraft.notes}</p>
              )}
            </div>
          )}
          {!planDraft && (
            <p className="rounded-xl border border-dashed border-ink-900/10 py-8 text-center text-[11px] text-ink-400">
              填写要求后点“生成规划”。生成只做预览，不会改动现有作品。
            </p>
          )}
        </div>
      </Modal>
    </div>
  );
}

function AddVolumeButton({
  workId,
  models,
  modelId,
  onModelChange,
  chapterWords,
  canEdit,
}: {
  workId: number;
  models: WorkspaceData['models'];
  modelId: number | null;
  onModelChange: (id: number) => void;
  chapterWords: number;
  canEdit: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({
    title: '',
    start_state: '',
    core_conflict: '',
    end_state: '',
    main_events: '',
    key_characters: '',
    hook: '',
    target_words: 0,
  });
  const [count, setCount] = useState(12);
  const [req, setReq] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [partial, setPartial] = useState('');
  const ctrlRef = useRef<AbortController | null>(null);
  const [pending, start] = useTransition();
  const { toast } = useToast();
  const router = useRouter();

  const generateAI = async () => {
    if (aiBusy) return;
    setAiBusy(true);
    setPartial('');
    const ctrl = new AbortController();
    ctrlRef.current = ctrl;
    let seen = '';
    try {
      const r = await streamPrep(
        workId,
        'volume',
        {
          requirement: req,
          targetWords: form.target_words || chapterWords * count,
          count,
          target: form.title ? form : undefined,
        },
        modelId,
        ctrl.signal,
        (text) => {
          seen = text;
          setPartial(text);
        }
      );
      const draft = r.draft as VolumeDraft;
      setForm({
        title: draft.title || '',
        start_state: draft.start_state || '',
        core_conflict: draft.core_conflict || '',
        end_state: draft.end_state || '',
        main_events: draft.main_events || '',
        key_characters: draft.key_characters || '',
        hook: draft.hook || '',
        target_words: draft.target_words || form.target_words,
      });
      if (draft.target_words && chapterWords > 0) {
        setCount(Math.max(1, Math.min(30, Math.round(draft.target_words / chapterWords))));
      }
      toast(`已生成卷纲草稿，确认后创建${r.meta ? ` · ${r.meta.cost} 积分` : ''}`, 'success');
    } catch (e) {
      if (ctrl.signal.aborted) {
        toast(seen ? '已中断，已生成部分保留为草稿' : '已中断本次生成，未产生费用', 'success');
      } else {
        toast(e instanceof Error ? e.message : '生成失败', 'error');
      }
    } finally {
      setAiBusy(false);
      ctrlRef.current = null;
    }
  };

  const create = () =>
    start(async () => {
      if (!form.title.trim()) return toast('请填写卷名', 'error');
      const res = await saveVolume(workId, { ...form, target_words: form.target_words || chapterWords * count });
      if (!res.ok) return toast(res.error || '创建失败', 'error');
      const created = await appendChapters(workId, res.id!, Math.max(1, Math.min(30, count)));
      if (created.ok) {
        toast(`新卷已创建，并生成 ${created.created?.length ?? count} 章`, 'success');
      } else {
        toast(created.error || '卷已创建，但章节创建失败', 'error');
      }
      setOpen(false);
      router.refresh();
    });

  return (
    <>
      <button onClick={() => setOpen(true)} disabled={!canEdit} className="btn-secondary !py-2 !text-[12px]"><Plus size={13} /> 新建卷</button>
      <Modal
        open={open}
        onClose={() => {
          if (aiBusy) ctrlRef.current?.abort();
          setOpen(false);
        }}
        title="新建一卷"
        desc="可以手写卷纲，也可以让 AI 根据全书进度生成下一卷与章节数。生成结果先填入表单，确认后再创建。"
        width="max-w-2xl"
        footer={
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            {aiBusy ? (
              <button onClick={() => ctrlRef.current?.abort()} className="btn-secondary !py-2 !text-[12px]">
                <Loader2 size={12} className="animate-spin" /> 停止生成
              </button>
            ) : (
              <button onClick={generateAI} disabled={!models.length} className="btn-secondary !py-2 !text-[12px]">
                <Sparkles size={12} /> AI 生成卷与章
              </button>
            )}
            <div className="flex gap-2">
              <button className="btn-secondary" onClick={() => setOpen(false)}>取消</button>
              <button className="btn-primary" disabled={pending} onClick={create}>创建卷与章节</button>
            </div>
          </div>
        }
      >
        <div className="space-y-3">
          <AiModelPicker models={models} value={modelId} onChange={onModelChange} label="生成模型" />
          <input className="field" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="卷名，例如：卷二 · 星陨太液" />
          {[
            ['start_state', '本卷起点状态', '主角刚结束上一卷的代价，带着什么问题进入新局'],
            ['core_conflict', '核心冲突', '本卷最核心的对抗是什么'],
            ['end_state', '本卷终点状态', '卷末主角变成什么样、失去什么'],
            ['main_events', '主要事件', '按顺序列出本卷必须发生的核心事件'],
            ['key_characters', '出场人物', '本卷的关键人物，用顿号分隔'],
            ['hook', '卷末钩子', '卷末留下什么悬念或未回收的伏笔'],
          ].map(([key, label, hint]) => (
            <div key={key}>
              <label className="label">{label}</label>
              <textarea className="field-area min-h-[56px]" value={(form as any)[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} placeholder={hint} />
            </div>
          ))}
          <div className="grid gap-3 sm:grid-cols-[1fr_160px]">
            <div>
              <label className="label">给 AI 的要求（可选）</label>
              <textarea
                className="field-area min-h-[56px]"
                value={req}
                onChange={(e) => setReq(e.target.value)}
                placeholder="例如：这一卷让盟友反水；章数控制在 15 章以内。"
              />
            </div>
            <div>
              <label className="label">本卷章数</label>
              <input type="number" min={1} max={30} className="field" value={count} onChange={(e) => setCount(Number(e.target.value))} />
              <label className="label mt-2">本卷目标字数</label>
              <input
                type="number"
                min={0}
                className="field"
                value={form.target_words || chapterWords * count}
                onChange={(e) => setForm({ ...form, target_words: Number(e.target.value) })}
              />
            </div>
          </div>
          {partial && (
            <div className="rounded-xl bg-ink-900/[0.03] p-3">
              <p className="mb-1 text-[9.5px] text-ink-400">已生成部分（中断后保留为草稿）</p>
              <pre className="max-h-28 overflow-y-auto whitespace-pre-wrap text-[10px] leading-relaxed text-ink-600">{partial}</pre>
            </div>
          )}
        </div>
      </Modal>
    </>
  );
}

function VolumeBlock({
  workId,
  chapterWords,
  volume,
  chapters,
  canManage,
  canEdit,
  models,
  modelId,
  onModelChange,
}: {
  workId: number;
  chapterWords: number;
  volume: Volume;
  chapters: ChapterMeta[];
  canManage: boolean;
  canEdit: boolean;
  models: WorkspaceData['models'];
  modelId: number | null;
  onModelChange: (id: number) => void;
}) {
  const [open, setOpen] = useState(true);
  const [editOpen, setEditOpen] = useState(false);
  // 保存前的影响预览：有影响时先弹窗，作者可选「只存大纲」或「存并标记需复查」
  const [impact, setImpact] = useState<OutlineImpact | null>(null);
  const [reviewBusy, setReviewBusy] = useState(false);
  const [form, setForm] = useState({
    title: volume.title,
    start_state: volume.start_state,
    core_conflict: volume.core_conflict,
    end_state: volume.end_state,
    main_events: volume.main_events || '',
    key_characters: volume.key_characters || '',
    hook: volume.hook || '',
    target_words: volume.target_words || 0,
  });
  const [pending, start] = useTransition();
  // AI 卷纲：结构化草稿 → 预览 → 采纳
  const [volOpen, setVolOpen] = useState(false);
  const [volReq, setVolReq] = useState('');
  const [volBusy, setVolBusy] = useState(false);
  const [volDraft, setVolDraft] = useState<VolumeDraft | null>(null);
  const [volMeta, setVolMeta] = useState<any>(null);
  const [volPartial, setVolPartial] = useState('');
  const [volConfirm, setVolConfirm] = useState(false);
  const volCtrl = useRef<AbortController | null>(null);
  // AI 拆章：区间 + 章数 + 字数预算 → 逐章勾选采纳
  const [splitOpen, setSplitOpen] = useState(false);
  const [splitReq, setSplitReq] = useState('');
  const [splitStart, setSplitStart] = useState(1);
  const [splitCount, setSplitCount] = useState(10);
  const [splitTotalWords, setSplitTotalWords] = useState(chapterWords * 10);
  const [splitBusy, setSplitBusy] = useState(false);
  const [splitDrafts, setSplitDrafts] = useState<(ChapterDraftItem & { checked: boolean })[]>([]);
  const [splitMeta, setSplitMeta] = useState<any>(null);
  const [splitPartial, setSplitPartial] = useState('');
  const [splitConfirm, setSplitConfirm] = useState(false);
  const splitCtrl = useRef<AbortController | null>(null);
  // 300+ 章的作品一次性渲染全部行会拖慢首屏；按批展开，DOM 只保留已展开的行
  const PAGE = 40;
  const [visible, setVisible] = useState(PAGE);
  const { toast } = useToast();
  const router = useRouter();
  const finalCount = chapters.filter((c) => c.status === 'final').length;
  const volumeWords = chapters.reduce((sum, c) => sum + (c.word_count || 0), 0);
  const targetWords = volume.target_words || 0;
  const splitPerChapter = Math.max(1, Math.round(splitTotalWords / Math.max(1, splitCount)));

  const doSave = async (markReview: boolean) => {
    setReviewBusy(true);
    try {
      const res = await saveVolume(workId, { id: volume.id, ...form }, { markReview });
      if (res.ok) {
        toast(
          markReview && res.reviewed
            ? `卷级大纲已保存，已把这 ${res.reviewed} 项影响记入质量台账`
            : '卷级大纲已保存',
          'success'
        );
        setImpact(null);
        setEditOpen(false);
        router.refresh();
      } else {
        toast(res.error || '保存失败', 'error');
      }
    } finally {
      setReviewBusy(false);
    }
  };

  /** 先算影响：没影响直接保存；有影响先给作者看清楚再决定 */
  const save = () =>
    start(async () => {
      const preview = await previewVolumeImpactAction(workId, volume.id, form);
      if (!preview.ok) {
        toast(preview.error || '检查影响失败', 'error');
        return;
      }
      if (!preview.impact.hasImpact) {
        await doSave(false);
        return;
      }
      setImpact(preview.impact);
    });

  const openVolumeAI = () => {
    setVolDraft(null);
    setVolMeta(null);
    setVolPartial('');
    setVolOpen(true);
  };

  const runVolume = async () => {
    if (volBusy) return;
    if (!models.length) {
      toast('管理员尚未配置可用的文本模型，请先到计费页查看', 'error');
      return;
    }
    setVolBusy(true);
    setVolPartial('');
    const ctrl = new AbortController();
    volCtrl.current = ctrl;
    let seen = '';
    try {
      const r = await streamPrep(
        workId,
        'volume',
        {
          volumeId: volume.id,
          requirement: volReq,
          targetWords: form.target_words || chapterWords * Math.max(1, chapters.length || 12),
          count: Math.max(1, chapters.length || 12),
          target: form,
        },
        modelId,
        ctrl.signal,
        (text) => {
          seen = text;
          setVolPartial(text);
        }
      );
      setVolDraft(r.draft as VolumeDraft);
      setVolMeta(r.meta);
      toast(`已生成卷纲草稿，预览后采纳${r.meta ? ` · ${r.meta.cost} 积分` : ''}`, 'success');
    } catch (e) {
      if (ctrl.signal.aborted) {
        toast(seen ? '已中断，已生成部分保留为草稿' : '已中断本次生成，未产生费用', 'success');
      } else {
        toast(e instanceof Error ? e.message : '生成失败', 'error');
      }
    } finally {
      setVolBusy(false);
      volCtrl.current = null;
    }
  };

  const doApplyVol = async () => {
    if (!volDraft) return;
    const res = await applyVolumePlan(workId, volume.id, {
      title: volDraft.title,
      start_state: volDraft.start_state,
      core_conflict: volDraft.core_conflict,
      end_state: volDraft.end_state,
      main_events: volDraft.main_events,
      key_characters: volDraft.key_characters,
      hook: volDraft.hook,
      target_words: volDraft.target_words,
    });
    if (!res.ok) {
      toast(res.error || '采纳失败', 'error');
      return;
    }
    setForm({
      title: volDraft.title,
      start_state: volDraft.start_state,
      core_conflict: volDraft.core_conflict,
      end_state: volDraft.end_state,
      main_events: volDraft.main_events,
      key_characters: volDraft.key_characters,
      hook: volDraft.hook,
      target_words: volDraft.target_words,
    });
    setVolDraft(null);
    setVolOpen(false);
    toast('卷纲已采纳', 'success');
    router.refresh();
  };

  const applyVol = () => {
    if (!volDraft) return;
    if (volumeHasContent(volume)) {
      setVolConfirm(true);
      return;
    }
    void doApplyVol();
  };

  const openSplit = () => {
    const free = chapters.filter((c) => !c.has_body && c.status !== 'final');
    const firstFree = free.length ? Math.min(...free.map((c) => c.idx)) : chapters.length ? Math.max(...chapters.map((c) => c.idx)) + 1 : 1;
    const count = Math.max(1, Math.min(30, free.length || 10));
    setSplitStart(firstFree);
    setSplitCount(count);
    setSplitTotalWords(chapterWords * count);
    setSplitDrafts([]);
    setSplitMeta(null);
    setSplitPartial('');
    setSplitOpen(true);
  };

  const runSplit = async () => {
    if (splitBusy) return;
    if (!models.length) {
      toast('管理员尚未配置可用的文本模型，请先到计费页查看', 'error');
      return;
    }
    setSplitBusy(true);
    setSplitDrafts([]);
    setSplitPartial('');
    const ctrl = new AbortController();
    splitCtrl.current = ctrl;
    let seen = '';
    try {
      const r = await streamPrep(
        workId,
        'chapters',
        {
          volumeId: volume.id,
          requirement: splitReq,
          startIdx: splitStart,
          endIdx: splitStart + splitCount - 1,
          count: splitCount,
          chapterWords: splitPerChapter,
          targetWords: splitTotalWords || splitPerChapter * splitCount,
        },
        modelId,
        ctrl.signal,
        (text) => {
          seen = text;
          setSplitPartial(text);
        }
      );
      const list = (r.draft as ChapterDraftItem[]).map((d) => ({ ...d, checked: true }));
      setSplitDrafts(list);
      setSplitMeta(r.meta);
      toast(`已拆出 ${list.length} 章草稿，勾选后采纳${r.meta ? ` · ${r.meta.cost} 积分` : ''}`, 'success');
    } catch (e) {
      if (ctrl.signal.aborted) {
        toast(seen ? '已中断，已生成部分保留为草稿' : '已中断本次生成，未产生费用', 'success');
      } else {
        toast(e instanceof Error ? e.message : '拆章失败', 'error');
      }
    } finally {
      setSplitBusy(false);
      splitCtrl.current = null;
    }
  };

  const patchSplit = (idx: number, patch: Partial<ChapterDraftItem>) =>
    setSplitDrafts((prev) => prev.map((d) => (d.idx === idx ? { ...d, ...patch } : d)));

  const doApplySplit = async () => {
    const picked = splitDrafts.filter((d) => d.checked);
    if (!picked.length) return toast('请至少勾选一章', 'error');
    const res = await applyChapterPlans(
      workId,
      volume.id,
      picked.map((d) => ({
        idx: d.idx,
        title: d.title,
        task_card: d.task_card,
        scenes: d.scenes,
        word_budget: d.word_budget,
        cast: d.cast,
        foreshadow: d.foreshadow,
        task_type: d.task_type,
        rhythm: d.rhythm,
        hook_type: d.hook_type,
      }))
    );
    if (!res.ok) {
      toast(res.error || '采纳失败', 'error');
      return;
    }
    toast(`已采纳 ${picked.length} 章计划`, 'success');
    setSplitDrafts([]);
    setSplitOpen(false);
    router.refresh();
  };

  const applySplit = () => {
    const picked = splitDrafts.filter((d) => d.checked);
    if (!picked.length) return toast('请至少勾选一章', 'error');
    const risky = picked.some((d) => {
      const old = chapters.find((c) => c.idx === d.idx);
      return !!old && (old.has_body || old.status === 'final' || !!old.task_card || !!old.outline);
    });
    if (risky) {
      setSplitConfirm(true);
      return;
    }
    void doApplySplit();
  };

  return (
    <div id={`volume-${volume.id}`} className="scroll-mt-4 overflow-hidden rounded-2xl border border-ink-900/[0.07] bg-white/45">
      <div className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <button onClick={() => setOpen(!open)} className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-ink-900/[0.05] text-ink-500" aria-label={open ? '收起本卷' : '展开本卷'}>
            <ChevronDown size={13} className={cn('transition', !open && '-rotate-90')} />
          </button>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <p className="min-w-0 truncate text-[13px] font-medium text-ink-900" title={volume.title}>{volume.title}</p>
              <Badge tone="default" className="!shrink-0">第 {volume.idx} 卷</Badge>
              <span className="num shrink-0 text-[9.5px] text-ink-400">{finalCount} / {chapters.length} 章定稿</span>
            </div>
            <p className="mt-0.5 line-clamp-1 text-[10px] text-ink-400" title={volume.core_conflict || ''}>冲突：{volume.core_conflict || '未填写'}</p>
            {volume.hook && <p className="line-clamp-1 text-[9.5px] text-ink-400" title={volume.hook}>钩子：{volume.hook}</p>}
            <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[9px] text-ink-400">
              <span className="num">已写 {volumeWords} 字{targetWords ? ` / 目标 ${targetWords} 字` : ''}</span>
              {targetWords > 0 && (
                <span className="h-1 w-20 overflow-hidden rounded-full bg-ink-900/[0.07]">
                  <span
                    className="block h-full origin-left rounded-full bg-jade-500 transition-transform duration-500 ease-out"
                    style={{ transform: `scaleX(${Math.min(1, volumeWords / targetWords)})` }}
                  />
                </span>
              )}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 sm:justify-end">
          <button onClick={openVolumeAI} disabled={!canEdit} className="btn-ghost shrink-0 whitespace-nowrap !px-2.5 !py-1.5 !text-[10.5px]"><Sparkles size={11} />AI 卷纲</button>
          <button onClick={openSplit} disabled={!canEdit} className="btn-ghost shrink-0 whitespace-nowrap !px-2.5 !py-1.5 !text-[10.5px]">
            <ListTree size={11} /> AI 拆章
          </button>
          <button onClick={() => setEditOpen(true)} className="btn-ghost shrink-0 whitespace-nowrap !px-2.5 !py-1.5 !text-[10.5px]"><Pencil size={11} /> 编辑</button>
          <AddChaptersButton workId={workId} volumeId={volume.id} />
        </div>
      </div>

      {open && (
        <div className="border-t border-ink-900/[0.06] bg-white/35 px-4 py-2">
          {chapters.slice(0, visible).map((ch) => (
            <ChapterRow key={ch.id} workId={workId} chapter={ch} canManage={canManage} modelId={modelId} />
          ))}
          {chapters.length > visible && (
            <button
              type="button"
              onClick={() => setVisible((v) => v + PAGE)}
              className="my-2 w-full rounded-xl border border-dashed border-ink-900/10 py-2 text-[10.5px] text-ink-500 transition hover:border-ink-900/20 hover:bg-white/60 hover:text-ink-800"
            >
              展开剩余 {chapters.length - visible} 章
            </button>
          )}
          {!chapters.length && <p className="py-5 text-center text-[11px] text-ink-400">本卷还没有章节。</p>}
        </div>
      )}

      <Modal
        open={editOpen}
        onClose={() => setEditOpen(false)}
        title="编辑卷级大纲"
        desc="每卷三句话，句句要能判断状态是否真的变了。可先保存手写内容，再用 AI 卷纲补全。"
        width="max-w-2xl"
        footer={
          <div className="flex w-full items-center justify-between">
            <button onClick={openVolumeAI} disabled={!canEdit} className="btn-secondary !py-2 !text-[12px]"><Wand2 size={12} /> AI 生成卷纲</button>
            <div className="flex gap-2">
              <button className="btn-secondary" onClick={() => setEditOpen(false)}>取消</button>
              <button className="btn-primary" onClick={save} disabled={pending}>保存</button>
            </div>
          </div>
        }
      >
        <div className="space-y-3">
          <div>
            <label className="label">卷名</label>
            <input className="field" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          </div>
          {[
            ['start_state', '本卷起点状态', '（可选）'],
            ['core_conflict', '本卷核心冲突', '（可选）'],
            ['end_state', '本卷终点状态', '（可选）'],
            ['main_events', '主要事件', '（可选）按顺序列出本卷必须发生的核心事件'],
            ['key_characters', '出场人物', '（可选）'],
            ['hook', '卷末钩子', '（可选）'],
          ].map(([key, label, placeholder]) => (
            <div key={key}>
              <label className="label">{label}</label>
              <textarea className="field-area min-h-[64px]" value={(form as any)[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} placeholder={placeholder} />
            </div>
          ))}
          <div>
            <label className="label">本卷目标字数</label>
            <input type="number" min={0} className="field" value={form.target_words} onChange={(e) => setForm({ ...form, target_words: Number(e.target.value) })} />
          </div>
        </div>
      </Modal>

      <Modal
        open={volOpen}
        onClose={() => {
          if (volBusy) volCtrl.current?.abort();
          setVolOpen(false);
        }}
        title={`AI 卷纲 · ${volume.title}`}
        desc="根据全书主线与已有卷生成结构化卷纲：每卷目标、核心冲突、主要事件、出场人物与卷末钩子。生成只做预览，采纳后才写入。"
        width="max-w-2xl"
        footer={
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <span className="text-[10px] text-ink-400">
              {volMeta ? `由 ${volMeta.model} 生成 · ${volMeta.cost} 积分` : `目标约 ${wordLabel(form.target_words || chapterWords * Math.max(1, chapters.length || 12))}字`}
            </span>
            <div className="flex flex-wrap gap-2">
              {volBusy ? (
                <button className="btn-secondary" onClick={() => volCtrl.current?.abort()}>
                  <Loader2 size={12} className="animate-spin" /> 停止
                </button>
              ) : (
                <button className="btn-secondary" onClick={runVolume}>
                  <Sparkles size={12} /> {volDraft ? '重新生成' : '生成卷纲草稿'}
                </button>
              )}
              {volDraft && (
                <button className="btn-primary" onClick={applyVol} disabled={volBusy}>
                  <Check size={12} /> 采纳到本卷
                </button>
              )}
            </div>
          </div>
        }
      >
        <div className="space-y-3">
          <AiModelPicker models={models} value={modelId} onChange={onModelChange} label="生成模型" />
          <div>
            <label className="label">给 AI 的要求（可选）</label>
            <textarea
              className="field-area min-h-[64px]"
              value={volReq}
              onChange={(e) => setVolReq(e.target.value)}
              placeholder="例如：本卷要让女主第一次主动撒谎；第 8—10 章安排一次围城危机。"
            />
          </div>
          {volPartial && (
            <div className="rounded-xl bg-ink-900/[0.03] p-3">
              <p className="mb-1 text-[9.5px] text-ink-400">已生成部分（中断后保留为草稿）</p>
              <pre className="max-h-32 overflow-y-auto whitespace-pre-wrap text-[10px] leading-relaxed text-ink-600">{volPartial}</pre>
            </div>
          )}
          {volDraft && (
            <div className="space-y-3 rounded-xl bg-white/55 p-3 hairline">
              <div>
                <label className="label">卷名</label>
                <input className="field" value={volDraft.title} onChange={(e) => setVolDraft({ ...volDraft, title: e.target.value })} />
              </div>
              {[
                ['start_state', '本卷起点状态'],
                ['core_conflict', '核心冲突'],
                ['end_state', '终点状态'],
                ['main_events', '主要事件'],
                ['key_characters', '出场人物'],
                ['hook', '卷末钩子'],
              ].map(([key, label]) => (
                <div key={key}>
                  <label className="label">{label}</label>
                  <textarea
                    className="field-area min-h-[56px]"
                    value={(volDraft as any)[key] || ''}
                    onChange={(e) => setVolDraft({ ...volDraft, [key]: e.target.value } as VolumeDraft)}
                  />
                </div>
              ))}
              <div>
                <label className="label">目标字数</label>
                <input type="number" min={0} className="field" value={volDraft.target_words || 0} onChange={(e) => setVolDraft({ ...volDraft, target_words: Number(e.target.value) })} />
              </div>
            </div>
          )}
          {!volDraft && !volPartial && (
            <p className="rounded-xl border border-dashed border-ink-900/10 py-6 text-center text-[11px] text-ink-400">
              点“生成卷纲草稿”生成预览，不会直接覆盖本卷已有内容。
            </p>
          )}
        </div>
      </Modal>

      <ConfirmDialog
        open={volConfirm}
        onClose={() => setVolConfirm(false)}
        onConfirm={() => void doApplyVol()}
        title="覆盖本卷已有卷纲？"
        desc="本卷已有作者写过的卷纲内容，采纳后会覆盖起点、冲突、终点、主要事件、人物与钩子。"
        confirmText="确认覆盖"
      />

      {/* 卷级大纲改动影响确认：有影响时先给作者看清楚再决定怎么存 */}
      <Modal
        open={impact?.kind === 'volume'}
        onClose={() => setImpact(null)}
        title={impact ? `确认保存「${impact.target}」的改动` : '确认保存'}
        desc="本次改动可能影响已写章节、伏笔或故事线。只存大纲不记录；标记复查会进入质量台账，提醒你回头核对。"
        width="max-w-xl"
        footer={
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <span className="hidden text-[9.5px] text-ink-400 sm:block">影响面来自当前章节、伏笔与故事线台账</span>
            <ImpactActions busy={reviewBusy} onCancel={() => setImpact(null)} onSave={(mark) => void doSave(mark)} />
          </div>
        }
      >
        {impact && impact.kind === 'volume' && <OutlineImpactDetail impact={impact} />}
      </Modal>

      <Modal
        open={splitOpen}
        onClose={() => {
          if (splitBusy) splitCtrl.current?.abort();
          setSplitOpen(false);
        }}
        title={`AI 拆章 · ${volume.title}`}
        desc="按卷纲拆出章节：每章目标、场景、关键事件、字数预算、涉及人物与伏笔。生成只做预览，勾选后才写入；章节正文不会被改动。"
        width="max-w-3xl"
        footer={
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <span className="text-[10px] text-ink-400">
              {splitMeta ? `由 ${splitMeta.model} 生成 · ${splitMeta.cost} 积分` : `每章约 ${splitPerChapter} 字`}
            </span>
            <div className="flex flex-wrap gap-2">
              {splitBusy ? (
                <button className="btn-secondary" onClick={() => splitCtrl.current?.abort()}>
                  <Loader2 size={12} className="animate-spin" /> 停止
                </button>
              ) : (
                <button className="btn-secondary" onClick={runSplit} disabled={!canEdit}>
                  <ListTree size={12} /> {splitDrafts.length ? '重新生成' : '生成拆章草稿'}
                </button>
              )}
              {splitDrafts.length > 0 && (
                <>
                  <button
                    className="btn-secondary"
                    onClick={() => {
                      setSplitDrafts([]);
                      setSplitPartial('');
                    }}
                  >
                    丢弃
                  </button>
                  <button className="btn-primary" onClick={applySplit} disabled={splitBusy}>
                    <Check size={12} /> 采纳勾选
                  </button>
                </>
              )}
            </div>
          </div>
        }
      >
        <div className="space-y-3">
          <AiModelPicker models={models} value={modelId} onChange={onModelChange} label="生成模型" />
          <div className="rounded-xl bg-ink-900/[0.03] px-3 py-2.5 text-[10px] leading-relaxed text-ink-500">
            本卷共 {chapters.length} 章，其中 {chapters.filter((c) => c.status !== 'final' && !c.has_body).length} 章可生成任务卡。
            起点：{volume.start_state || '—'}｜冲突：{volume.core_conflict || '—'}｜终点：{volume.end_state || '—'}
            {volume.main_events ? `｜主要事件：${volume.main_events}` : ''}
            {volume.hook ? `｜钩子：${volume.hook}` : ''}
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="label">起始章</label>
              <input type="number" min={1} className="field" value={splitStart} onChange={(e) => setSplitStart(Math.max(1, Number(e.target.value) || 1))} />
            </div>
            <div>
              <label className="label">拆几章</label>
              <input
                type="number"
                min={1}
                max={30}
                className="field"
                value={splitCount}
                onChange={(e) => {
                  const n = Math.max(1, Math.min(30, Number(e.target.value) || 1));
                  setSplitCount(n);
                  setSplitTotalWords(chapterWords * n);
                }}
              />
            </div>
            <div>
              <label className="label">本段总字数</label>
              <input type="number" min={0} className="field" value={splitTotalWords} onChange={(e) => setSplitTotalWords(Math.max(0, Number(e.target.value) || 0))} />
            </div>
          </div>
          <p className="text-[9.5px] text-ink-400">
            第 {splitStart}—{splitStart + splitCount - 1} 章，按字数自动分配每章约 {splitPerChapter} 字。
          </p>
          <div>
            <label className="label">给 AI 的要求（可选）</label>
            <textarea
              className="field-area min-h-[72px]"
              value={splitReq}
              onChange={(e) => setSplitReq(e.target.value)}
              placeholder="例如：前三章做日常铺垫；第 12 章必须出现一次反转；卷末不要让主角赢。"
            />
          </div>
          {splitPartial && (
            <div className="rounded-xl bg-ink-900/[0.03] p-3">
              <p className="mb-1 text-[9.5px] text-ink-400">已生成部分（中断后保留为草稿）</p>
              <pre className="max-h-32 overflow-y-auto whitespace-pre-wrap text-[10px] leading-relaxed text-ink-600">{splitPartial}</pre>
            </div>
          )}
          {splitDrafts.length > 0 ? (
            <div className="space-y-2">
              {splitDrafts.map((d) => (
                <div key={d.idx} className="rounded-xl bg-white/55 px-3 py-2.5 hairline">
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="flex items-center gap-2 text-[11px] text-ink-500">
                      <input
                        type="checkbox"
                        className="accent-ink-900"
                        checked={d.checked}
                        onChange={(e) => setSplitDrafts((prev) => prev.map((x) => (x.idx === d.idx ? { ...x, checked: e.target.checked } : x)))}
                      />
                      第 {d.idx} 章
                    </label>
                    <input className="field !max-w-[260px] !py-1 !text-[11px]" value={d.title} onChange={(e) => patchSplit(d.idx, { title: e.target.value })} />
                    <Badge tone="default">{d.task_type} · {d.rhythm}</Badge>
                  </div>
                  <div className="mt-2">
                    <label className="label">任务卡</label>
                    <textarea className="field-area min-h-[48px]" value={d.task_card} onChange={(e) => patchSplit(d.idx, { task_card: e.target.value })} />
                  </div>
                  <div className="mt-1.5 grid gap-2 sm:grid-cols-3">
                    <div>
                      <label className="label">字数预算</label>
                      <input type="number" min={0} className="field !py-1 !text-[11px]" value={d.word_budget} onChange={(e) => patchSplit(d.idx, { word_budget: Number(e.target.value) || 0 })} />
                    </div>
                    <div>
                      <label className="label">涉及人物</label>
                      <input className="field !py-1 !text-[11px]" value={d.cast} onChange={(e) => patchSplit(d.idx, { cast: e.target.value })} />
                    </div>
                    <div>
                      <label className="label">伏笔</label>
                      <input className="field !py-1 !text-[11px]" value={d.foreshadow} onChange={(e) => patchSplit(d.idx, { foreshadow: e.target.value })} />
                    </div>
                  </div>
                  <div className="mt-1.5">
                    <label className="label">场景</label>
                    <textarea className="field-area min-h-[52px]" value={d.scenes} onChange={(e) => patchSplit(d.idx, { scenes: e.target.value })} />
                  </div>
                </div>
              ))}
            </div>
          ) : (
            !splitPartial && (
              <p className="rounded-xl border border-dashed border-ink-900/10 py-6 text-center text-[11px] text-ink-400">
                设置区间与章数后点“生成拆章草稿”。已有正文与定稿章节不会被改动。
              </p>
            )
          )}
        </div>
      </Modal>

      <ConfirmDialog
        open={splitConfirm}
        onClose={() => setSplitConfirm(false)}
        onConfirm={() => void doApplySplit()}
        title="覆盖已有章节计划？"
        desc="勾选的章节里已有任务卡、细纲或正文，采纳后会覆盖计划字段（正文不会被删除）。"
        confirmText="确认覆盖"
      />
    </div>
  );
}

function AddChaptersButton({ workId, volumeId }: { workId: number; volumeId: number }) {
  const [pending, start] = useTransition();
  const { toast } = useToast();
  const router = useRouter();
  return (
    <button
      onClick={() =>
        start(async () => {
          const res = await appendChapters(workId, volumeId, 4);
          if (res.ok) {
            toast('已新增 4 章空白任务卡', 'success');
            router.refresh();
          } else toast(res.error || '添加失败', 'error');
        })
      }
      disabled={pending}
      className="btn-ghost shrink-0 whitespace-nowrap !px-2.5 !py-1.5 !text-[10.5px]"
    >
      {pending ? <Loader2 size={11} className="animate-spin" /> : <Plus size={11} />} 添加章节
    </button>
  );
}

function ChapterRow({ workId, chapter, canManage, modelId }: { workId: number; chapter: ChapterMeta; canManage: boolean; modelId: number | null }) {
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [aiPending, startAi] = useTransition();
  const [outlineReq, setOutlineReq] = useState('');
  const [taskReq, setTaskReq] = useState('');
  const [taskBusy, setTaskBusy] = useState(false);
  const { toast } = useToast();
  const router = useRouter();

  const [local, setLocal] = useState({
    title: chapter.title,
    task_card: chapter.task_card,
    task_type: chapter.task_type,
    rhythm: chapter.rhythm,
    hook_type: chapter.hook_type,
    hook_due_idx: chapter.hook_due_idx ?? chapter.idx + 2,
    outline: chapter.outline,
  });

  const aiTaskCard = async () => {
    if (taskBusy) return;
    setTaskBusy(true);
    try {
      const res: any = await aiChapterTaskAction(chapter.id, taskReq, modelId);
      if (!res.ok) {
        toast(res.error || '生成失败', 'error');
        return;
      }
      setLocal((l) => ({
        ...l,
        title: res.title,
        task_card: res.task_card,
        task_type: res.task_type,
        rhythm: res.rhythm,
        hook_type: res.hook_type,
      }));
      toast(`任务卡已填入，确认后保存${res.meta ? ` · ${res.meta.cost} 积分` : ''}`, 'success');
    } finally {
      setTaskBusy(false);
    }
  };

  const aiOutline = () =>
    startAi(async () => {
      const res = await chapterOutlineAction(chapter.id, null, outlineReq);
      if (res.ok) {
        setLocal((l) => ({ ...l, outline: res.outline || '' }));
        toast(`已生成逐场景细纲${res.meta ? ` · ${res.meta.cost} 积分` : ''}`, 'success');
      } else toast(res.error || '生成失败', 'error');
    });

  // 章节卡影响预览：标题/任务卡/细纲变化且本章已有正文时提醒
  const [impact, setImpact] = useState<OutlineImpact | null>(null);
  const [reviewBusy, setReviewBusy] = useState(false);

  const doSave = async (markReview: boolean) => {
    setReviewBusy(true);
    try {
      const res = await saveChapterMeta(chapter.id, local, { markReview });
      if (res.ok) {
        toast(
          markReview && res.reviewed
            ? `章节卡已保存，已把这 ${res.reviewed} 项影响记入质量台账`
            : '任务卡与细纲已保存',
          'success'
        );
        setImpact(null);
        setOpen(false);
        router.refresh();
      } else toast(res.error || '保存失败', 'error');
    } finally {
      setReviewBusy(false);
    }
  };

  /** 先算影响：没影响直接保存；有影响先给作者看清楚再决定 */
  const saveAll = () =>
    start(async () => {
      const preview = await previewChapterImpactAction(chapter.id, {
        title: local.title,
        task_card: local.task_card,
        outline: local.outline,
      });
      if (!preview.ok) {
        toast(preview.error || '检查影响失败', 'error');
        return;
      }
      if (!preview.impact.hasImpact) {
        await doSave(false);
        return;
      }
      setImpact(preview.impact);
    });

  const budget = chapter.word_budget || 0;
  const written = chapter.word_count || 0;
  const thin = written > 0 && budget > 0 && written < budget * 0.6;
  const over = written > 0 && budget > 0 && written > budget * 1.15;

  return (
    <>
      <div className="group grid grid-cols-[26px_minmax(0,1fr)] items-start gap-x-2 gap-y-1.5 border-b border-ink-900/[0.05] py-2.5 last:border-0 sm:grid-cols-[26px_minmax(0,1fr)_auto]">
        <span className="num mt-0.5 text-[9.5px] text-ink-300">{chapter.idx}</span>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <p className="min-w-0 truncate text-[11.5px] font-medium text-ink-800" title={chapter.title}>{chapterName(chapter.title)}</p>
            {chapter.task_type && (
              <span className={cn('rounded px-1.5 py-0.5 text-[8.5px]', chapter.task_type === '推进' ? 'bg-jade-50 text-jade-700' : chapter.task_type === '揭示' ? 'bg-ink-900/[0.05] text-ink-600' : 'bg-seal-50 text-seal-600')}>
                {chapter.task_type}
              </span>
            )}
            <span className="flex items-center gap-1 text-[8.5px] text-ink-400"><span className={cn('h-1.5 w-1.5 rounded-full', rhythmDot[chapter.rhythm])} />{chapter.rhythm}</span>
            <span className="text-[8.5px] text-ink-400">{chapter.hook_type || '无'}钩</span>
            {chapter.hook_status === 'resolved' && <span className="text-[8.5px] text-jade-600">已回收</span>}
          </div>
          <p className="mt-0.5 line-clamp-1 text-[9.5px] text-ink-400" title={chapter.task_card || ''}>{chapter.task_card || '任务卡为空'}</p>
        </div>
        <div className="col-span-2 flex flex-wrap items-center gap-x-2 gap-y-1 sm:col-span-1 sm:justify-end">
          <span className="num shrink-0 text-[9px] text-ink-500" title={`目标 ${budget || '未设'} 字`}>
            已写 {written}{budget ? ` / ${budget}` : ''} 字
          </span>
          {budget > 0 && (
            <span className="h-1 w-14 shrink-0 overflow-hidden rounded-full bg-ink-900/[0.07]" aria-hidden>
              <span className={cn('block h-full origin-left rounded-full transition-transform duration-500 ease-out', over ? 'bg-[#c9a14a]' : thin ? 'bg-ink-300' : 'bg-jade-500')} style={{ transform: `scaleX(${Math.min(1, written / budget)})` }} />
            </span>
          )}
          {thin && <Badge tone="amber" className="!shrink-0 !px-1.5 !py-0 !text-[8px]">偏薄</Badge>}
          {over && <Badge tone="default" className="!shrink-0 !px-1.5 !py-0 !text-[8px]">超预算</Badge>}
          {chapter.status === 'final' ? (
            <Badge tone="green" className="!shrink-0 !px-2 !py-0.5 !text-[8.5px]">已定稿</Badge>
          ) : chapter.has_body ? (
            <span className="shrink-0 text-[8.5px] text-ink-400">初稿</span>
          ) : (
            <span className="shrink-0 text-[8.5px] text-ink-300">未写</span>
          )}
          <button onClick={() => setOpen(true)} className="btn-ghost shrink-0 whitespace-nowrap !px-2 !py-1 !text-[9.5px]">任务卡</button>
          <Link href={`/app/works/${workId}/chapters/${chapter.id}`} className="btn-ghost shrink-0 whitespace-nowrap !px-2 !py-1 !text-[9.5px]">写正文 <ArrowRight size={9} /></Link>
        </div>
      </div>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={`第 ${chapter.idx} 章 · 任务卡`}
        desc="本章核心事件 + 结束时状态变化。删掉这一章后续剧情仍成立，就提示合并或删除。"
        width="max-w-2xl"
        footer={
          <div className="flex w-full items-center justify-between">
            {canManage ? (
              <ConfirmButton
                className="btn-danger !py-2 !text-[12px]"
                confirmText="确认删除本章？"
                onConfirm={() =>
                  start(async () => {
                    const res = await deleteChapter(chapter.id);
                    if (res.ok) {
                      toast('章节已删除', 'success');
                      setOpen(false);
                      router.refresh();
                    } else toast(res.error || '删除失败', 'error');
                  })
                }
              >
                <Trash2 size={12} /> 删除章节
              </ConfirmButton>
            ) : (
              <span className="text-[9.5px] text-ink-400">仅作品所有者可删除章节</span>
            )}
            <div className="flex gap-2">
              <button className="btn-secondary" onClick={() => setOpen(false)}>取消</button>
              <button className="btn-primary" onClick={saveAll} disabled={pending}>{pending ? <Loader2 size={12} className="animate-spin" /> : null}保存</button>
            </div>
          </div>
        }
      >
        <div className="space-y-3">
          <div>
            <label className="label">章节标题</label>
            <input className="field" value={local.title} onChange={(e) => setLocal({ ...local, title: e.target.value })} />
          </div>
          <div>
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
              <label className="label !mb-0">任务卡：核心事件 + 状态变化</label>
              <div className="flex flex-1 items-center justify-end gap-1.5">
                <input
                  className="field !max-w-[220px] !py-1 !text-[10px]"
                  value={taskReq}
                  onChange={(e) => setTaskReq(e.target.value)}
                  placeholder="给 AI 的要求（可选）"
                />
                <button onClick={aiTaskCard} disabled={taskBusy} className="flex shrink-0 items-center gap-1 text-[10px] text-ink-500 hover:text-ink-900">
                  {taskBusy ? <Loader2 size={10} className="animate-spin" /> : <Sparkles size={10} />}AI 任务卡
                </button>
              </div>
            </div>
            <textarea className="field-area min-h-[70px]" value={local.task_card} onChange={(e) => setLocal({ ...local, task_card: e.target.value })} placeholder="例如：主角验尸指出死者并非溺亡，决定私下查案。" />
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="label">任务类型</label>
              <Select
                value={local.task_type}
                onChange={(v) => setLocal({ ...local, task_type: v as any })}
                options={TASK_TYPES.map((v) => ({ value: v, label: v }))}
              />
            </div>
            <div>
              <label className="label">节奏标签</label>
              <Select
                value={local.rhythm}
                onChange={(v) => setLocal({ ...local, rhythm: v as any })}
                options={RHYTHMS.map((v) => ({ value: v, label: v }))}
              />
            </div>
            <div>
              <label className="label">钩子类型</label>
              <Select
                value={local.hook_type}
                onChange={(v) => setLocal({ ...local, hook_type: v as any })}
                options={HOOKS.map((v) => ({ value: v, label: v }))}
              />
            </div>
          </div>
          <div>
            <label className="label">钩子计划回应章节</label>
            <input type="number" className="field" value={local.hook_due_idx} onChange={(e) => setLocal({ ...local, hook_due_idx: Number(e.target.value) })} />
            <p className="mt-1 text-[9.5px] text-ink-400">吊太久系统会提醒；回应后记得在摘要回写里标记回收。</p>
          </div>
          <div>
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
              <label className="label !mb-0">逐场景细纲</label>
              <div className="flex flex-1 items-center justify-end gap-1.5">
                <input
                  className="field !max-w-[220px] !py-1 !text-[10px]"
                  value={outlineReq}
                  onChange={(e) => setOutlineReq(e.target.value)}
                  placeholder="给 AI 的要求（可选）"
                />
                <button onClick={aiOutline} disabled={aiPending} className="flex shrink-0 items-center gap-1 text-[10px] text-ink-500 hover:text-ink-900">
                  {aiPending ? <Loader2 size={10} className="animate-spin" /> : <Sparkles size={10} />}AI 细纲
                </button>
              </div>
            </div>
            <textarea className="field-area min-h-[140px]" value={local.outline} onChange={(e) => setLocal({ ...local, outline: e.target.value })} placeholder="场景一 / 场景二 / 场景三 / 钩子……" />
          </div>
          <div className="flex items-start gap-2 rounded-xl bg-ink-900/[0.03] p-3 text-[9.5px] leading-relaxed text-ink-500">
            <Target size={12} className="mt-0.5 shrink-0" />
            删除测试：如果删掉这一章，后续剧情仍然成立，说明它没有承担推进或揭示，考虑合并进相邻章节。
          </div>
        </div>
      </Modal>

      {/* 章节卡改动影响确认：本章已有正文且标题/任务卡/细纲变化时提醒 */}
      <Modal
        open={impact?.kind === 'chapter'}
        onClose={() => setImpact(null)}
        title={impact ? `确认保存「${impact.target}」的改动` : '确认保存'}
        desc="本章已有正文，任务卡或细纲的改动可能让正文与计划不一致。只存大纲不记录；标记复查会进入质量台账。"
        width="max-w-xl"
        footer={
          <div className="flex w-full items-center justify-end">
            <ImpactActions busy={reviewBusy} onCancel={() => setImpact(null)} onSave={(mark) => void doSave(mark)} />
          </div>
        }
      >
        {impact && impact.kind === 'chapter' && <OutlineImpactDetail impact={impact} />}
      </Modal>
    </>
  );
}
