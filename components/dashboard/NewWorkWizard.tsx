'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Plus, Loader2, Sparkles, ArrowRight, ArrowLeft, Check, Wand2, BookOpen, Calculator } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import { createWork } from '@/lib/actions/work';
import { aiDraftWorkAction, aiFieldAction, autoPlanWorkAction } from '@/lib/actions/setup';
import { resolveBookPlan, planSummaryText, wordLabel } from '@/lib/plan';
import { cn, coverStyle } from '@/lib/utils';
import { Select } from '@/components/ui/Select';
import { ChipGroup } from '@/components/ui/ChipGroup';

const GENRES = ['古风悬疑', '玄幻', '仙侠', '都市', '科幻', '悬疑', '历史', '言情', '无限流', '其他'];
const PLATFORMS = ['起点中文网', '番茄小说', '晋江文学城', '七猫中文网', '出版向'];
const POVS = ['第三人称限知', '第三人称全知', '第一人称', '双线视角'];
const TONES = ['冷峻克制', '悬疑压抑', '轻快明亮', '热血爽利', '温柔细腻', '荒诞黑色'];

export function NewWorkWizard({
  autoOpen = false,
  trigger,
  models = [],
  prefill,
}: {
  autoOpen?: boolean;
  trigger?: 'button' | 'card';
  models?: { id: number; label: string; whitelist_only: number; is_default: number }[];
  /** 从「AI 解读」的选题跳转进来时预填书名/题材/梗概 */
  prefill?: { title?: string; genre?: string; synopsis?: string };
}) {
  const prefillGenre = prefill?.genre?.trim() || '';
  const genreOptions = prefillGenre && !GENRES.includes(prefillGenre) ? [prefillGenre, ...GENRES] : GENRES;
  const [open, setOpen] = useState(autoOpen);
  const [step, setStep] = useState(1);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [requirement, setRequirement] = useState('');
  const [autoPlan, setAutoPlan] = useState(true);
  const [modelId, setModelId] = useState<number | null>(
    () => models.find((m) => m.is_default === 1)?.id ?? models[0]?.id ?? null
  );
  const { toast } = useToast();
  const router = useRouter();

  const [form, setForm] = useState({
    title: prefill?.title?.slice(0, 40) || '',
    genre: prefillGenre || '古风悬疑',
    synopsis: prefill?.synopsis?.slice(0, 2000) || '',
    reader_profile: '',
    platform: '起点中文网',
    total_words: 600000,
    chapter_words: 3000,
    pov: '第三人称限知',
    tone: '冷峻克制',
    cover_style: 'mist',
  });

  const update = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const plan = useMemo(() => resolveBookPlan(form.total_words, form.chapter_words), [form.total_words, form.chapter_words]);

  const openWizard = () => {
    setOpen(true);
    setStep(1);
    setError('');
  };

  const applyField = async (field: string) => {
    if (busy) return;
    setBusy(`field:${field}`);
    setError('');
    try {
      const res: any = await aiFieldAction(field, { ...form, requirement, modelId });
      if (!res.ok) {
        toast(res.error || '生成失败', 'error');
        return;
      }
      if (field === 'length') {
        update({ total_words: res.total_words, chapter_words: res.chapter_words });
        toast(`已推荐篇幅：${wordLabel(res.total_words)}字 / 每章 ${res.chapter_words} 字${res.note ? ` · ${res.note.slice(0, 36)}` : ''}`, 'success');
      } else {
        update({ [field]: res.value } as any);
        toast(`已生成${res.note ? ` · ${res.note.slice(0, 30)}` : ''}`, 'success');
      }
    } finally {
      setBusy(null);
    }
  };

  const aiDraft = async () => {
    if (busy) return;
    setBusy('draft');
    setError('');
    try {
      const res: any = await aiDraftWorkAction({ ...form, requirement, modelId });
      if (!res.ok || !res.draft) {
        setError(res.error || '生成失败');
        return;
      }
      update(res.draft);
      toast(res.draft.reason ? `开书方案已生成：${res.draft.reason.slice(0, 50)}` : '开书方案已生成，可逐项修改', 'success');
      setStep(1);
    } finally {
      setBusy(null);
    }
  };

  const submit = async () => {
    if (!form.title.trim()) {
      setError('先给这本书一个名字，或用 AI 一键生成');
      setStep(1);
      return;
    }
    if (busy) return;
    setBusy('create');
    setError('');
    try {
      const res = await createWork({ ...form, locked_model: modelId ? String(modelId) : null });
      if (!res.ok || !res.id) {
        setError(res.error || '创建失败');
        return;
      }
      let planned = false;
      if (autoPlan) {
        setBusy('plan');
        const plannedRes: any = await autoPlanWorkAction(res.id, requirement);
        if (plannedRes.ok) {
          planned = true;
          toast(`全书规划已写入：${plannedRes.applied.volumes} 卷 / ${plannedRes.applied.chapters} 章${plannedRes.applied.filled ? `，已拆解首卷 ${plannedRes.applied.filled} 章` : ''}`, 'success');
        } else {
          toast(`作品已创建，自动规划失败：${plannedRes.error || '可到大纲页重试'}`, 'error');
        }
      } else {
        toast('作品已创建，开始开书向导', 'success');
      }
      setOpen(false);
      router.push(`/app/works/${res.id}?tab=${planned ? 'outline' : 'prep'}`);
      router.refresh();
    } finally {
      setBusy(null);
    }
  };

  const AiBtn = ({ field, label, className }: { field: string; label: string; className?: string }) => (
    <button
      type="button"
      onClick={() => applyField(field)}
      disabled={!!busy}
      className={cn('flex items-center gap-1 text-[10.5px] font-medium text-ink-500 transition hover:text-ink-900 disabled:opacity-40', className)}
    >
      {busy === `field:${field}` ? <Loader2 size={11} className="animate-spin" /> : <Sparkles size={11} />}
      {label}
    </button>
  );

  return (
    <>
      {trigger === 'card' ? (
        <button
          onClick={openWizard}
          className="group flex min-h-[210px] flex-col items-center justify-center rounded-[1.4rem] border border-dashed border-ink-900/15 bg-white/35 p-6 text-center transition hover:border-ink-900/25 hover:bg-white/60"
        >
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-ink-500 shadow-sm transition group-hover:scale-105 group-hover:text-ink-900">
            <Plus size={17} />
          </span>
          <span className="mt-3 text-[13px] font-medium text-ink-700">新建作品</span>
          <span className="mt-1 text-[11px] text-ink-400">说一句想法，AI 帮你搭好全书骨架</span>
        </button>
      ) : (
        <button onClick={openWizard} className="btn-primary">
          <Plus size={14} /> 新建作品
        </button>
      )}

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="新建作品 · AI 开书"
        desc="先定篇幅，再由 AI 按总字数与单章字数推算卷章规模。每一步都可以提出你的要求，AI 只给方案，最终由你拍板。"
        width="max-w-3xl"
        footer={
          <div className="flex w-full items-center justify-between gap-3">
            <span className="text-[11px] text-ink-400">第 {step} / 2 步 · {planSummaryText(plan)}</span>
            <div className="flex gap-2">
              {step === 2 && (
                <button className="btn-secondary" onClick={() => setStep(1)} disabled={!!busy}>
                  <ArrowLeft size={13} /> 上一步
                </button>
              )}
              {step === 1 ? (
                <button className="btn-primary" onClick={() => setStep(2)} disabled={!!busy}>
                  下一步 <ArrowRight size={13} />
                </button>
              ) : (
                <button className="btn-primary" onClick={submit} disabled={!!busy}>
                  {busy === 'create' || busy === 'plan' ? <Loader2 size={14} className="animate-spin" /> : <Check size={13} />}
                  {autoPlan ? '创建并 AI 规划全书' : '创建并进入开书向导'}
                </button>
              )}
            </div>
          </div>
        }
      >
        {step === 1 ? (
          <div className="space-y-5">
            <div className="rounded-2xl bg-ink-900 p-4 text-white">
              <div className="flex items-start gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/10">
                  <Wand2 size={16} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-medium">AI 一键开书</p>
                  <p className="mt-0.5 text-[10.5px] leading-relaxed text-white/50">
                    说出你想写的故事、人物、冲突或语气。AI 会同时生成书名、题材、梗概、读者画像、视角、基调、平台与篇幅建议。
                  </p>
                </div>
                <button
                  onClick={aiDraft}
                  disabled={!!busy}
                  className="shrink-0 rounded-full bg-white px-3.5 py-1.5 text-[11px] font-medium text-ink-900 transition hover:bg-white/90 disabled:opacity-50"
                >
                  {busy === 'draft' ? <Loader2 size={12} className="inline animate-spin" /> : <Sparkles size={12} className="inline" />} 生成完整方案
                </button>
              </div>
              <textarea
                value={requirement}
                onChange={(e) => setRequirement(e.target.value)}
                placeholder="例如：想写一个百万字的古风悬疑，主角是大理寺查案官，每次用禁术都要折寿；我想要冷峻克制的文风，反派不要降智，感情线克制。"
                className="mt-3 min-h-[92px] w-full resize-none rounded-xl bg-white/[0.07] px-3 py-2.5 text-[12px] leading-relaxed text-white outline-none placeholder:text-white/25"
              />
              <div className="mt-2 flex flex-wrap items-center gap-2 text-[9.5px] text-white/45">
                <span>生成模型</span>
                <Select
                  variant="ghost"
                  value={modelId ? String(modelId) : ''}
                  onChange={(v) => setModelId(v ? Number(v) : null)}
                  disabled={!!busy}
                  menuWidth={220}
                  ariaLabel="选择生成模型"
                  className="!rounded-full !border !border-white/10 !bg-white/[0.07] !px-2.5 !py-1 !text-[10px] !text-white hover:!bg-white/[0.12]"
                  options={
                    models.length
                      ? models.map((m) => ({
                          value: String(m.id),
                          label: m.label,
                          hint: m.whitelist_only ? 'VIP' : undefined,
                        }))
                      : [{ value: '', label: '管理员尚未配置模型' }]
                  }
                />
                <span>创建后作品会自动锁定该模型，全部 AI 功能都可切换。</span>
              </div>
              <p className="mt-1.5 text-[9.5px] text-white/35">这段要求会用于下方每一个字段的单独生成，也会带入创建后的全书规划。</p>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label className="label !mb-0">书名</label>
                  <AiBtn field="title" label="AI 取名" />
                </div>
                <input className="field" value={form.title} onChange={(e) => update({ title: e.target.value })} placeholder="例如：夜巡人" maxLength={30} />
              </div>
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label className="label !mb-0">题材</label>
                  <AiBtn field="genre" label="AI 推荐" />
                </div>
                <Select
                  value={form.genre}
                  onChange={(v) => update({ genre: v })}
                  options={genreOptions.map((v) => ({ value: v, label: v }))}
                />
              </div>
            </div>

            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label className="label !mb-0">故事梗概</label>
                <AiBtn field="synopsis" label="按我的要求写梗概" />
              </div>
              <textarea
                className="field-area min-h-[180px]"
                value={form.synopsis}
                onChange={(e) => update({ synopsis: e.target.value })}
                placeholder={'主角是谁：……\n处境与困境：……\n要达成的目标：……\n与众不同的设定：……'}
              />
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <button
                  onClick={() =>
                    update({
                      synopsis: '主角（姓名与身份）：\n面临的困境：\n要达成的目标：\n与众不同的设定：\n一句话卖点：',
                    })
                  }
                  className="chip hover:bg-white"
                >
                  用四要素模板
                </button>
                <span className="text-[10.5px] leading-relaxed text-ink-400">已写 {form.synopsis.replace(/\s+/g, '').length} 字 · 建议 200—300 字，AI 会给候选，你随时可以改。</span>
              </div>
            </div>
            {error && <p className="rounded-xl bg-seal-50 px-3 py-2 text-[11.5px] text-seal-600">{error}</p>}
          </div>
        ) : (
          <div className="space-y-5">
            <div className="rounded-2xl border border-ink-900/[0.08] bg-white/55 p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-ink-900/[0.05] text-ink-600">
                    <Calculator size={14} />
                  </span>
                  <div>
                    <p className="text-[12.5px] font-medium text-ink-900">篇幅规划</p>
                    <p className="mt-0.5 text-[10px] text-ink-400">总字数与每章字数决定章节数、卷数与生成策略，AI 也会按这个规模判断节奏。</p>
                  </div>
                </div>
                <AiBtn field="length" label="AI 推荐篇幅" />
              </div>

              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="label">全书总字数（自定义）</label>
                  <input
                    type="number"
                    min={10000}
                    max={3000000}
                    step={10000}
                    className="field"
                    value={form.total_words}
                    onChange={(e) => update({ total_words: Number(e.target.value) })}
                  />
                  <div className="mt-1.5">
                    <ChipGroup
                      ariaLabel="总字数预设"
                      value={String(form.total_words)}
                      onChange={(v) => update({ total_words: Number(v) })}
                      options={[300000, 600000, 1000000, 2000000].map((n) => ({ value: String(n), label: `${wordLabel(n)}字` }))}
                    />
                  </div>
                </div>
                <div>
                  <label className="label">每章目标字数（自定义）</label>
                  <input
                    type="number"
                    min={800}
                    max={12000}
                    step={100}
                    className="field"
                    value={form.chapter_words}
                    onChange={(e) => update({ chapter_words: Number(e.target.value) })}
                  />
                  <div className="mt-1.5">
                    <ChipGroup
                      ariaLabel="每章字数预设"
                      value={String(form.chapter_words)}
                      onChange={(v) => update({ chapter_words: Number(v) })}
                      options={[2000, 2500, 3000, 4000].map((n) => ({ value: String(n), label: `${n} 字` }))}
                    />
                  </div>
                </div>
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl bg-ink-900/[0.03] px-3 py-2.5 text-[10.5px] text-ink-600">
                <span className="flex items-center gap-1"><BookOpen size={11} />预计 <strong className="num">{plan.totalChapters}</strong> 章</span>
                <span>分 <strong className="num">{plan.volumes}</strong> 卷</span>
                <span>每卷约 <strong className="num">{plan.chapterPerVolume}</strong> 章</span>
                <span className="text-ink-400">百万字作品建议每章 3000 字、约 17 卷</span>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label className="label !mb-0">目标发布平台</label>
                  <AiBtn field="platform" label="AI 推荐" />
                </div>
                <Select
                  value={form.platform}
                  onChange={(v) => update({ platform: v })}
                  options={PLATFORMS.map((v) => ({ value: v, label: v }))}
                />
              </div>
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label className="label !mb-0">叙述视角</label>
                  <AiBtn field="pov" label="AI 推荐" />
                </div>
                <Select
                  value={form.pov}
                  onChange={(v) => update({ pov: v })}
                  options={POVS.map((v) => ({ value: v, label: v }))}
                />
              </div>
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label className="label !mb-0">整体情绪基调</label>
                  <AiBtn field="tone" label="AI 推荐" />
                </div>
                <Select
                  value={form.tone}
                  onChange={(v) => update({ tone: v })}
                  options={TONES.map((v) => ({ value: v, label: v }))}
                />
              </div>
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label className="label !mb-0">封面气质</label>
                  <AiBtn field="cover_style" label="AI 推荐" />
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {Object.entries({ mist: '雾隐', night: '夜航', cinnabar: '朱砂', jade: '青瓷', ink: '水墨' }).map(([key, label]) => {
                    const c = coverStyle(key);
                    return (
                      <button
                        key={key}
                        onClick={() => update({ cover_style: key })}
                        className={cn(
                          'flex items-center gap-1.5 rounded-full border px-2.5 py-1.5 text-[10.5px] transition',
                          form.cover_style === key ? 'border-ink-900/30 bg-white text-ink-900' : 'border-transparent text-ink-500 hover:bg-white/70'
                        )}
                      >
                        <span className="h-3 w-3 rounded-full" style={{ background: `linear-gradient(140deg, ${c.from}, ${c.to})` }} />
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label className="label !mb-0">目标读者画像（可选）</label>
                <AiBtn field="reader_profile" label="AI 生成" />
              </div>
              <textarea
                className="field-area min-h-[70px]"
                value={form.reader_profile}
                onChange={(e) => update({ reader_profile: e.target.value })}
                placeholder="例如：20—35 岁，偏好强悬疑、冷色调古风、克制文风，讨厌降智反派。"
              />
            </div>

            <label className="flex cursor-pointer items-start gap-2.5 rounded-xl bg-ink-900/[0.03] px-3.5 py-3">
              <input type="checkbox" checked={autoPlan} onChange={(e) => setAutoPlan(e.target.checked)} className="mt-0.5 accent-ink-900" />
              <span className="text-[11px] leading-relaxed text-ink-600">
                创建后立即用 AI 规划全书：按 <strong>{wordLabel(form.total_words)}字 / {plan.totalChapters} 章</strong> 生成三幕主线、{plan.volumes} 卷卷纲与 {plan.totalChapters} 章任务卡，并拆解第一卷。
                <span className="block text-[9.5px] text-ink-400">耗时为两次模型调用，期间请勿关闭页面；若失败，作品仍会创建，可在大纲页重试。</span>
              </span>
            </label>
            {error && <p className="rounded-xl bg-seal-50 px-3 py-2 text-[11.5px] text-seal-600">{error}</p>}
          </div>
        )}
      </Modal>
    </>
  );
}
