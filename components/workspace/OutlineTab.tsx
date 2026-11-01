'use client';

import { Select } from '@/components/ui/Select';
import { useState, useTransition } from 'react';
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
} from 'lucide-react';
import type { WorkspaceData } from '@/lib/workspace';
import type { ChapterMeta, Volume } from '@/lib/types';
import type { BookPlanDraft } from '@/lib/plan';
import { planSummaryText, resolveBookPlan, wordLabel } from '@/lib/plan';
import { appendChapters, deleteChapter, saveChapterMeta, saveOutlineMainline, saveVolume } from '@/lib/actions/work';
import { chapterOutlineAction, volumeOutlineAction } from '@/lib/actions/write';
import {
  aiChapterTaskAction,
  aiMainlineAction,
  aiNextVolumeAction,
  applyBookPlanAction,
  planVolumeChaptersAction,
  previewBookPlanAction,
} from '@/lib/actions/setup';
import { Modal, ConfirmButton } from '@/components/ui/Modal';
import { Badge, Card, EmptyState, SectionHeading } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/Toast';
import { cn, countWords, parseJSON } from '@/lib/utils';

const TASK_TYPES = ['推进', '揭示', '情绪'] as const;
const RHYTHMS = ['日常铺垫', '推进', '小高潮', '过渡'] as const;
const HOOKS = ['悬念', '反转', '冲突', '新信息', '两难'] as const;

const rhythmDot: Record<string, string> = {
  日常铺垫: 'bg-ink-200',
  推进: 'bg-jade-300',
  小高潮: 'bg-seal-400',
  过渡: 'bg-ink-300',
};

export default function OutlineTab({ data }: { data: WorkspaceData }) {
  const { work, mainline, volumes, chapters, rhythm } = data;
  const canManage = !!data.canManageMembers;
  const canEdit = data.workRole !== 'viewer';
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
  const [fillFirst, setFillFirst] = useState(true);
  const { toast } = useToast();
  const router = useRouter();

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
      const res: any = await aiMainlineAction(work.id, mainlineReq);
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
    try {
      const res: any = await previewBookPlanAction(work.id, planReq);
      if (!res.ok) {
        toast(res.error || '规划失败', 'error');
        return;
      }
      setPlanDraft(res.plan);
      setPlanMeta(res.meta);
      toast(`全书规划已生成，确认后应用${res.meta ? ` · ${res.meta.cost} 积分` : ''}`, 'success');
    } finally {
      setPlanBusy(false);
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
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => {
                setPlanDraft(null);
                setPlanMeta(null);
                setPlanReq('');
                setPlanOpen(true);
              }}
              disabled={!canManage}
              className="rounded-full bg-white px-3.5 py-1.5 text-[11px] font-medium text-ink-900 transition hover:bg-white/90 disabled:opacity-40"
            >
              <Sparkles size={11} className="inline" /> AI 规划全书
            </button>
            <button onClick={saveMainline} disabled={!canManage} className="rounded-full bg-white/10 px-3.5 py-1.5 text-[11px] text-white/80 transition hover:bg-white/15 disabled:opacity-40">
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

      <div className="grid gap-4 lg:grid-cols-[1fr_330px]">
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
            <p className="text-[11px] font-medium text-ink-800">节奏分布</p>
            <div className="mt-3 flex flex-wrap gap-1">
              {chapters.map((c) => (
                <div key={c.id} className="group relative">
                  <div className={cn('h-6 w-4 rounded-sm', rhythmDot[c.rhythm] || 'bg-ink-200')} />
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
          action={<AddVolumeButton workId={work.id} canEdit={canEdit} />}
        />
        <div className="space-y-4">
          {volumes.map((vol) => (
            <VolumeBlock key={vol.id} workId={work.id} volume={vol} chapters={chapters.filter((c) => c.volume_id === vol.id)} mainline={mainline} canManage={canManage} canEdit={canEdit} />
          ))}
          {!volumes.length && <EmptyState title="还没有卷" desc="先建第一卷，再拆 10—20 章。" />}
        </div>
      </Card>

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
        onClose={() => setPlanOpen(false)}
        title="AI 全书规划"
        desc="按目标总字数与单章字数推算卷章规模。AI 会给出三幕主线与分卷计划，确认后写入作品。"
        width="max-w-3xl"
        footer={
          <div className="flex w-full items-center justify-between gap-3">
            <span className="text-[10px] text-ink-400">{planMeta ? `由 ${planMeta.model} 生成 · ${planMeta.cost} 积分` : `当前规模：${planSummaryText(plan)}`}</span>
            <div className="flex gap-2">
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
          <div>
            <label className="label">给 AI 的要求（可选）</label>
            <textarea
              className="field-area min-h-[100px]"
              value={planReq}
              onChange={(e) => setPlanReq(e.target.value)}
              placeholder="例如：全书中段要让最重要的盟友反水；每卷结尾必须回收一条伏笔；第三幕反转要指向主角自己的身世。"
            />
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

function AddVolumeButton({ workId, canEdit }: { workId: number; canEdit: boolean }) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ title: '', start_state: '', core_conflict: '', end_state: '' });
  const [count, setCount] = useState(12);
  const [req, setReq] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [pending, start] = useTransition();
  const { toast } = useToast();
  const router = useRouter();

  const generateAI = async () => {
    if (aiBusy) return;
    setAiBusy(true);
    try {
      const res: any = await aiNextVolumeAction(workId, req);
      if (!res.ok) {
        toast(res.error || '生成失败', 'error');
        return;
      }
      setForm({
        title: res.title || '',
        start_state: res.start_state || '',
        core_conflict: res.core_conflict || '',
        end_state: res.end_state || '',
      });
      setCount(res.chapter_count || 12);
      toast(`已生成卷纲与章节数${res.meta ? ` · ${res.meta.cost} 积分` : ''}`, 'success');
    } finally {
      setAiBusy(false);
    }
  };

  const create = () =>
    start(async () => {
      if (!form.title.trim()) return toast('请填写卷名', 'error');
      const res = await saveVolume(workId, form);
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
        onClose={() => setOpen(false)}
        title="新建一卷"
        desc="可以手写三句话，也可以让 AI 根据全书进度生成下一卷与章节数。"
        width="max-w-2xl"
        footer={
          <div className="flex w-full items-center justify-between">
            <button onClick={generateAI} disabled={aiBusy} className="btn-secondary !py-2 !text-[12px]">
              {aiBusy ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />} AI 生成卷与章
            </button>
            <div className="flex gap-2">
              <button className="btn-secondary" onClick={() => setOpen(false)}>取消</button>
              <button className="btn-primary" disabled={pending} onClick={create}>创建卷与章节</button>
            </div>
          </div>
        }
      >
        <div className="space-y-3">
          <input className="field" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="卷名，例如：卷二 · 星陨太液" />
          {[
            ['start_state', '本卷起点状态', '主角刚结束上一卷的代价，带着什么问题进入新局'],
            ['core_conflict', '核心冲突', '本卷最核心的对抗是什么'],
            ['end_state', '本卷终点状态', '卷末主角变成什么样、失去什么'],
          ].map(([key, label, hint]) => (
            <div key={key}>
              <label className="label">{label}</label>
              <textarea className="field-area min-h-[60px]" value={(form as any)[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} placeholder={hint} />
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
            </div>
          </div>
        </div>
      </Modal>
    </>
  );
}

function VolumeBlock({ workId, volume, chapters, mainline, canManage, canEdit }: { workId: number; volume: Volume; chapters: ChapterMeta[]; mainline: WorkspaceData['mainline']; canManage: boolean; canEdit: boolean }) {
  const [open, setOpen] = useState(true);
  const [editOpen, setEditOpen] = useState(false);
  const [form, setForm] = useState({ title: volume.title, start_state: volume.start_state, core_conflict: volume.core_conflict, end_state: volume.end_state });
  const [pending, start] = useTransition();
  const [aiOpen, setAiOpen] = useState(false);
  const [aiContent, setAiContent] = useState('');
  const [volReq, setVolReq] = useState('');
  const [splitOpen, setSplitOpen] = useState(false);
  const [splitReq, setSplitReq] = useState('');
  const [splitBusy, setSplitBusy] = useState(false);
  const { toast } = useToast();
  const router = useRouter();
  const finalCount = chapters.filter((c) => c.status === 'final').length;

  const save = () =>
    start(async () => {
      const res = await saveVolume(workId, { id: volume.id, ...form });
      if (res.ok) {
        toast('卷级大纲已保存', 'success');
        setEditOpen(false);
        router.refresh();
      } else toast(res.error || '保存失败', 'error');
    });

  const generate = () =>
    start(async () => {
      const res = await volumeOutlineAction(workId, { ...form, chapter_count: chapters.length, requirement: volReq });
      if (res.ok) {
        setAiContent(res.content || '');
        setAiOpen(true);
        toast(`已生成卷级大纲建议${res.meta ? ` · ${res.meta.cost} 积分` : ''}`, 'success');
      } else toast(res.error || '生成失败', 'error');
    });

  const splitChapters = async () => {
    if (splitBusy) return;
    setSplitBusy(true);
    try {
      const res: any = await planVolumeChaptersAction(workId, volume.id, splitReq);
      if (!res.ok) {
        toast(res.error || '拆章失败', 'error');
        return;
      }
      toast(`已为 ${res.updated} 章生成任务卡${res.meta ? ` · ${res.meta.cost} 积分` : ''}`, 'success');
      setSplitOpen(false);
      router.refresh();
    } finally {
      setSplitBusy(false);
    }
  };

  return (
    <div className="overflow-hidden rounded-2xl border border-ink-900/[0.07] bg-white/45">
      <div className="flex flex-wrap items-center gap-3 px-4 py-3">
        <button onClick={() => setOpen(!open)} className="flex h-6 w-6 items-center justify-center rounded-md bg-ink-900/[0.05] text-ink-500">
          <ChevronDown size={13} className={cn('transition', !open && '-rotate-90')} />
        </button>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-[13px] font-medium text-ink-900">{volume.title}</p>
            <Badge tone="default">第 {volume.idx} 卷</Badge>
            <span className="text-[9.5px] text-ink-400">{finalCount} / {chapters.length} 章定稿</span>
          </div>
          <p className="mt-0.5 line-clamp-1 text-[10px] text-ink-400">冲突：{volume.core_conflict || '未填写'}</p>
        </div>
        <div className="flex items-center gap-1.5">
          <button onClick={generate} disabled={pending || !canEdit} className="btn-ghost !px-2.5 !py-1.5 !text-[10.5px]">{pending ? <Loader2 size={11} className="animate-spin" /> : <Sparkles size={11} />}AI 卷纲</button>
          <button
            onClick={() => setSplitOpen(true)}
            disabled={!canEdit}
            className="btn-ghost !px-2.5 !py-1.5 !text-[10.5px]"
          >
            <ListTree size={11} /> AI 拆章
          </button>
          <button onClick={() => setEditOpen(true)} className="btn-ghost !px-2.5 !py-1.5 !text-[10.5px]"><Pencil size={11} /> 编辑</button>
          <AddChaptersButton workId={workId} volumeId={volume.id} />
        </div>
      </div>

      {open && (
        <div className="border-t border-ink-900/[0.06] bg-white/35 px-4 py-2">
          {chapters.map((ch) => (
            <ChapterRow key={ch.id} workId={workId} chapter={ch} canManage={canManage} />
          ))}
          {!chapters.length && <p className="py-5 text-center text-[11px] text-ink-400">本卷还没有章节。</p>}
        </div>
      )}

      <Modal
        open={editOpen}
        onClose={() => setEditOpen(false)}
        title="编辑卷级大纲"
        desc="每卷三句话，句句要能判断状态是否真的变了。"
        width="max-w-2xl"
        footer={
          <div className="flex w-full items-center justify-between">
            <button onClick={generate} disabled={pending} className="btn-secondary !py-2 !text-[12px]"><Wand2 size={12} /> 生成扩写建议</button>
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
            ['start_state', '本卷起点状态', volume.start_state],
            ['core_conflict', '本卷核心冲突', volume.core_conflict],
            ['end_state', '本卷终点状态', volume.end_state],
          ].map(([key, label, placeholder]) => (
            <div key={key}>
              <label className="label">{label}</label>
              <textarea className="field-area min-h-[70px]" value={(form as any)[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} placeholder={placeholder || '（可选）'} />
            </div>
          ))}
          <div>
            <label className="label">给 AI 的扩写要求（可选）</label>
            <textarea
              className="field-area min-h-[60px]"
              value={volReq}
              onChange={(e) => setVolReq(e.target.value)}
              placeholder="例如：本卷要让女主第一次主动撒谎；第 8—10 章安排一次围城危机。"
            />
          </div>
        </div>
      </Modal>

      <Modal
        open={splitOpen}
        onClose={() => setSplitOpen(false)}
        title={`AI 拆章 · ${volume.title}`}
        desc="只为还没有正文的章节生成任务卡，已写或已定稿的章节不会被覆盖。"
        width="max-w-xl"
        footer={
          <>
            <button className="btn-secondary" onClick={() => setSplitOpen(false)}>取消</button>
            <button className="btn-primary" onClick={splitChapters} disabled={splitBusy}>
              {splitBusy ? <Loader2 size={13} className="animate-spin" /> : <ListTree size={13} />}生成并写入
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="rounded-xl bg-ink-900/[0.03] px-3 py-2.5 text-[10px] leading-relaxed text-ink-500">
            本卷共 {chapters.length} 章，其中 {chapters.filter((c) => c.status !== 'final' && !c.has_body).length} 章可生成任务卡。
            起点：{volume.start_state || '—'}｜冲突：{volume.core_conflict || '—'}｜终点：{volume.end_state || '—'}
          </div>
          <div>
            <label className="label">给 AI 的要求（可选）</label>
            <textarea
              className="field-area min-h-[100px]"
              value={splitReq}
              onChange={(e) => setSplitReq(e.target.value)}
              placeholder="例如：这一卷节奏要慢一点，前三章做日常铺垫；第 12 章必须出现一次反转；卷末不要让主角赢。"
            />
          </div>
        </div>
      </Modal>

      <Modal
        open={aiOpen}
        onClose={() => setAiOpen(false)}
        title="卷级大纲建议"
        desc="AI 只是素材。把建议里的有效部分手工写进三句话，不要整段替换作者判断。"
        width="max-w-2xl"
        footer={<button className="btn-primary" onClick={() => setAiOpen(false)}>知道了</button>}
      >
        <pre className="whitespace-pre-wrap rounded-xl bg-ink-900/[0.03] p-4 text-[11.5px] leading-relaxed text-ink-700">{aiContent}</pre>
        <button
          onClick={() => {
            navigator.clipboard?.writeText(aiContent);
            toast('已复制到剪贴板', 'success');
          }}
          className="btn-secondary mt-3 !py-2 !text-[11px]"
        >
          复制全文
        </button>
      </Modal>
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
      className="btn-ghost !px-2.5 !py-1.5 !text-[10.5px]"
    >
      {pending ? <Loader2 size={11} className="animate-spin" /> : <Plus size={11} />} 添加章节
    </button>
  );
}

function ChapterRow({ workId, chapter, canManage }: { workId: number; chapter: ChapterMeta; canManage: boolean }) {
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [aiPending, startAi] = useTransition();
  const [outlineReq, setOutlineReq] = useState('');
  const [taskReq, setTaskReq] = useState('');
  const [taskBusy, setTaskBusy] = useState(false);
  const { toast } = useToast();
  const router = useRouter();

  const save = () =>
    start(async () => {
      const res = await saveChapterMeta(chapter.id, {
        title: chapter.title,
        task_card: chapter.task_card,
        task_type: chapter.task_type,
        rhythm: chapter.rhythm,
        hook_type: chapter.hook_type,
        hook_due_idx: chapter.hook_due_idx ?? chapter.idx + 2,
        outline: chapter.outline,
      });
      if (res.ok) {
        toast('任务卡已保存', 'success');
        setOpen(false);
        router.refresh();
      } else toast(res.error || '保存失败', 'error');
    });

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
      const res: any = await aiChapterTaskAction(chapter.id, taskReq);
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

  const saveAll = () =>
    start(async () => {
      const res = await saveChapterMeta(chapter.id, local);
      if (res.ok) {
        toast('任务卡与细纲已保存', 'success');
        setOpen(false);
        router.refresh();
      } else toast(res.error || '保存失败', 'error');
    });

  return (
    <>
      <div className="group flex flex-wrap items-center gap-2 border-b border-ink-900/[0.05] py-2.5 last:border-0">
        <span className="num w-6 shrink-0 text-[9.5px] text-ink-300">{chapter.idx}</span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <p className="text-[11.5px] font-medium text-ink-800">{chapter.title}</p>
            <span className={cn('rounded px-1.5 py-0.5 text-[8.5px]', chapter.task_type === '推进' ? 'bg-jade-50 text-jade-700' : chapter.task_type === '揭示' ? 'bg-ink-900/[0.05] text-ink-600' : 'bg-seal-50 text-seal-600')}>
              {chapter.task_type}
            </span>
            <span className="flex items-center gap-1 text-[8.5px] text-ink-400"><span className={cn('h-1.5 w-1.5 rounded-full', rhythmDot[chapter.rhythm])} />{chapter.rhythm}</span>
            <span className="text-[8.5px] text-ink-400">{chapter.hook_type || '无'}钩</span>
            {chapter.hook_status === 'resolved' && <span className="text-[8.5px] text-jade-600">已回收</span>}
          </div>
          <p className="mt-0.5 line-clamp-1 text-[9.5px] text-ink-400">{chapter.task_card || '任务卡为空'}</p>
        </div>
        <div className="flex items-center gap-1.5">
          {chapter.word_count > 0 && <span className="num text-[9px] text-ink-400">{chapter.word_count} 字</span>}
          {chapter.status === 'final' && <Badge tone="green" className="!px-2 !py-0.5 !text-[8.5px]">已定稿</Badge>}
          <button onClick={() => setOpen(true)} className="btn-ghost !px-2 !py-1 !text-[9.5px]">任务卡</button>
          <Link href={`/app/works/${workId}/chapters/${chapter.id}`} className="btn-ghost !px-2 !py-1 !text-[9.5px]">写正文 <ArrowRight size={9} /></Link>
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
            <textarea className="field-area min-h-[70px]" value={local.task_card} onChange={(e) => setLocal({ ...local, task_card: e.target.value })} placeholder="例如：苏晚验尸指出死者并非溺亡；沈砚决定私下查术案。" />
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
    </>
  );
}
