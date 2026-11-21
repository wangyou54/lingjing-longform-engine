'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Image as ImageIcon, Loader2, Sparkles, Trash2, Upload, X, RefreshCw, Check, History } from 'lucide-react';
import {
  clearCoverAction,
  deleteCoverVersionAction,
  genCoverPromptAction,
  listCoverVersionsAction,
  restoreCoverVersionAction,
  setCoverFromDataUrlAction,
  setCoverWithTitleAction,
} from '@/lib/actions/cover';
import type { CoverVersion } from '@/lib/cover-versions';
import { AiModelPicker, resolveDefaultModel } from '@/components/workspace/AiModelPicker';
import { ConfirmDialog, Modal } from '@/components/ui/Modal';
import { Select } from '@/components/ui/Select';
import { Badge } from '@/components/ui/primitives';
import { WorkCover } from '@/components/ui/WorkCover';
import { ChipGroup } from '@/components/ui/ChipGroup';
import { useToast } from '@/components/ui/Toast';
import { COVER_SIZES, COVER_STYLES, shouldConfirmCoverOverwrite } from '@/lib/cover-constants';
import {
  COVER_PROMPT_FIELDS,
  COVER_TITLE_MODES,
  COVER_TITLE_POSITIONS,
  EMPTY_COVER_FIELDS,
  buildCoverTitleSvg,
  composeCoverPrompt,
  coverSizeValue,
  type CoverPromptFields,
  type CoverTitleMode,
  type CoverTitlePosition,
} from '@/lib/cover-art';
import type { ModelConfig } from '@/lib/types';
import {
  findTier,
  formatPrice,
  getTierPreset,
  parseImageTierConfig,
  tierDimensions,
  tierLabel,
  tierSizeText,
} from '@/lib/image-tiers';
import { cn } from '@/lib/utils';

interface Candidate {
  dataUrl: string;
  cost: number;
  model: string;
  mode: CoverTitleMode;
  position: CoverTitlePosition;
  size: string;
}

/**
 * 封面管理：AI 生成（文本模型先读懂作品产出结构化提示词、可改、再出图）/ 本地上传 / 移除。
 *
 * 两个模型下拉严格分开：提示词只走 kind=text，出图只走 kind=image。
 * 书名有两种处理：默认「生成后叠加」（画面不带字，服务端合成中文书名），
 * 也可以选「AI 直接生成」（书名写进提示词，可能出现错字，候选图会标注待确认）。
 * 候选图全部只在浏览器预览，只有点「设为封面」的那张才落盘。
 */
export default function CoverManager({
  work,
  canEdit,
  imageModels = [],
  textModels = [],
}: {
  work: { id: number; title: string; genre: string; cover_style: string; cover_url?: string | null };
  canEdit: boolean;
  imageModels?: ModelConfig[];
  textModels?: ModelConfig[];
}) {
  const router = useRouter();
  const { toast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);

  const [current, setCurrent] = useState<string | null>(work.cover_url || null);
  const [open, setOpen] = useState(false);
  const [extra, setExtra] = useState('');
  const [style, setStyle] = useState<string>(COVER_STYLES[0].value);
  const [size, setSize] = useState<string>(COVER_SIZES[0].value);
  const [tier, setTier] = useState('');
  const [count, setCount] = useState(2);
  const [title, setTitle] = useState(work.title);
  const [titleMode, setTitleMode] = useState<CoverTitleMode>('overlay');
  const [titlePosition, setTitlePosition] = useState<CoverTitlePosition>('top');
  const [fields, setFields] = useState<CoverPromptFields>(EMPTY_COVER_FIELDS);
  const [manualPrompt, setManualPrompt] = useState<string | null>(null);
  const [promptReady, setPromptReady] = useState(false);
  const [promptModel, setPromptModel] = useState('');
  const [textModelId, setTextModelId] = useState<number | null>(() => resolveDefaultModel(textModels));
  const [imageModelId, setImageModelId] = useState<number | null>(() => resolveDefaultModel(imageModels));
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [genBusy, setGenBusy] = useState(false);
  const [regenIndex, setRegenIndex] = useState<number | null>(null);
  const [setting, setSetting] = useState(false);
  const [preview, setPreview] = useState<Candidate | null>(null);
  const [pendingApply, setPendingApply] = useState<Candidate | null>(null);
  const [busy, setBusy] = useState<'prompt' | 'upload' | 'clear' | null>(null);
  const [promptCost, setPromptCost] = useState(0);
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [versions, setVersions] = useState<CoverVersion[]>([]);
  const [versionsLoading, setVersionsLoading] = useState(false);
  const [pendingRestore, setPendingRestore] = useState<CoverVersion | null>(null);
  const [versionBusy, setVersionBusy] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  const imageModel = imageModels.find((m) => m.id === imageModelId);
  const tierConfig = useMemo(() => parseImageTierConfig(imageModel?.image_tiers), [imageModel?.image_tiers]);
  const selectedTier = findTier(tierConfig, tier);
  const selectedPreset = selectedTier ? getTierPreset(selectedTier.key) : undefined;
  const selectedDims = selectedPreset ? tierDimensions(size, selectedPreset.longEdge) : null;
  const tierReady = !!selectedTier && selectedTier.price > 0;

  // 换模型或模型档位变化时，若当前档位不被支持就自动落到第一个可用档位
  useEffect(() => {
    const first = tierConfig.tiers[0]?.key ?? '';
    setTier((prev) => (tierConfig.tiers.some((t) => t.key === prev) ? prev : first));
  }, [tierConfig]);

  // 历史封面只在打开弹窗时才查，避免每次进入发布页都多一次查询
  useEffect(() => {
    if (!versionsOpen) return;
    setVersionsLoading(true);
    listCoverVersionsAction(work.id)
      .then((res) => {
        if (res.ok) setVersions(res.versions);
        else toast(res.error || '读取历史封面失败', 'error');
      })
      .finally(() => setVersionsLoading(false));
  }, [versionsOpen, work.id, toast]);

  const anyBusy = genBusy || busy !== null || setting;
  const composed = composeCoverPrompt(fields, title.trim() || work.title, titleMode, titlePosition);
  const promptText = manualPrompt ?? composed;

  const setField = (key: keyof CoverPromptFields, value: string) => {
    setFields((prev) => ({ ...prev, [key]: value }));
    setManualPrompt(null);
  };

  const changeMode = (mode: CoverTitleMode) => {
    setTitleMode(mode);
    setManualPrompt(null);
  };

  const makePrompt = async () => {
    if (!textModels.length) {
      toast('管理员尚未配置可用的文本模型，请先到计费页查看', 'error');
      return;
    }
    setBusy('prompt');
    // 生成失败时不重置 fields / prompt，避免把作者已经改好的内容吞掉
    const res = await genCoverPromptAction(work.id, {
      extra,
      style,
      modelId: textModelId,
      titleMode,
      titlePosition,
    });
    setBusy(null);
    if (!res.ok) {
      toast(res.error, 'error');
      return;
    }
    setFields(res.fields);
    setManualPrompt(null);
    setPromptReady(true);
    setPromptModel(res.model);
    setPromptCost(res.cost);
    toast(`提示词已生成 · ${res.cost} 积分，可修改后再出图`, 'success');
  };

  /** 生成候选图：图片只回传 dataURL，不写库；replaceIndex 用于单张重生成 */
  const generateCandidates = async (replaceIndex?: number) => {
    if (!imageModels.length) {
      toast('管理员尚未配置可用的图像模型，请先到计费页查看', 'error');
      return;
    }
    if (!promptText.trim()) {
      toast('先生成或填写提示词', 'error');
      return;
    }
    if (!tierReady) {
      toast('当前图像模型没有可用的清晰度档位价格，请先在管理后台配置', 'error');
      return;
    }
    if (genBusy) return;
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setGenBusy(true);
    setRegenIndex(replaceIndex ?? null);
    if (replaceIndex === undefined) setCandidates([]);
    let total = 0;
    try {
      const res = await fetch('/api/generate/cover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workId: work.id,
          prompt: promptText,
          modelId: imageModelId,
          size,
          tier,
          count: replaceIndex === undefined ? count : 1,
        }),
        signal: ctrl.signal,
      });
      if (!res.ok || !res.body) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `生成失败（${res.status}）`);
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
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
          if (evt.type === 'image') {
            total += Number(evt.cost) || 0;
            const item: Candidate = {
              dataUrl: evt.dataUrl,
              cost: evt.cost,
              model: evt.model,
              mode: titleMode,
              position: titlePosition,
              size,
            };
            if (replaceIndex !== undefined) {
              setCandidates((prev) => prev.map((x, i) => (i === replaceIndex ? item : x)));
            } else {
              setCandidates((prev) => [...prev, item]);
            }
          } else if (evt.type === 'error') {
            throw new Error(evt.message || '图片生成失败');
          } else if (evt.type === 'done') {
            total = Number(evt.totalCost) || total;
          }
        }
      }
      toast(`已生成候选图 · ${total} 积分。选中一张后才会设为封面`, 'success');
    } catch (e) {
      if (ctrl.signal.aborted) {
        toast('已中断本次出图，未完成的图片已自动退款', 'success');
      } else {
        toast(e instanceof Error ? e.message : '生成封面失败', 'error');
      }
    } finally {
      setGenBusy(false);
      setRegenIndex(null);
      abortRef.current = null;
    }
  };

  /** 叠加模式只用于预览：用同一段 SVG 合成逻辑，所见即最终落盘效果 */
  const previewSrc = (cand: Candidate) => {
    if (cand.mode !== 'overlay') return cand.dataUrl;
    const { width, height } = coverSizeValue(cand.size);
    const svg = buildCoverTitleSvg({
      dataUrl: cand.dataUrl,
      title: title.trim() || work.title,
      width,
      height,
      position: cand.position,
    });
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  };

  const doApply = async (candidate: Candidate) => {
    if (setting) return;
    setSetting(true);
    try {
      const res =
        candidate.mode === 'overlay'
          ? await setCoverWithTitleAction(work.id, candidate.dataUrl, title.trim() || work.title, candidate.size, candidate.position)
          : await setCoverFromDataUrlAction(work.id, candidate.dataUrl);
      if (!res.ok) {
        toast(res.error || '设置封面失败', 'error');
        return;
      }
      setCurrent(res.url);
      setOpen(false);
      setCandidates([]);
      setPreview(null);
      toast(candidate.mode === 'overlay' ? '封面已更新 · 书名已叠加' : '封面已更新', 'success');
      router.refresh();
    } finally {
      setSetting(false);
    }
  };

  /** 已有封面时先二次确认，避免误覆盖用户当前封面 */
  const requestApply = (candidate: Candidate) => {
    if (shouldConfirmCoverOverwrite(current)) {
      setPendingApply(candidate);
      return;
    }
    void doApply(candidate);
  };

  const upload = async (file: File) => {
    setBusy('upload');
    try {
      const form = new FormData();
      form.append('file', file);
      form.append('workId', String(work.id));
      const res = await fetch('/api/covers/upload', { method: 'POST', body: form });
      const data = await res.json().catch(() => ({ ok: false, error: '返回格式异常' }));
      if (!res.ok || !data.ok) {
        toast(data.error || '上传失败', 'error');
        return;
      }
      setCurrent(data.url);
      toast('封面已更新', 'success');
      router.refresh();
    } finally {
      setBusy(null);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const clear = async () => {
    setBusy('clear');
    const res = await clearCoverAction(work.id);
    setBusy(null);
    if (!res.ok) {
      toast(res.error, 'error');
      return;
    }
    setCurrent(null);
    toast('已恢复默认主题封面', 'success');
    router.refresh();
  };

  const restoreVersion = async (version: CoverVersion) => {
    setPendingRestore(null);
    setVersionBusy(true);
    const res = await restoreCoverVersionAction(work.id, version.id);
    setVersionBusy(false);
    if (!res.ok) {
      toast(res.error, 'error');
      return;
    }
    setCurrent(res.url);
    setVersions((prev) => prev.filter((v) => v.id !== version.id));
    toast('已恢复这张封面', 'success');
    router.refresh();
  };

  const removeVersion = async (version: CoverVersion) => {
    setVersionBusy(true);
    const res = await deleteCoverVersionAction(work.id, version.id);
    setVersionBusy(false);
    if (!res.ok) {
      toast(res.error, 'error');
      return;
    }
    setVersions((prev) => prev.filter((v) => v.id !== version.id));
  };

  const openModal = () => {
    setFields(EMPTY_COVER_FIELDS);
    setManualPrompt(null);
    setPromptReady(false);
    setPromptModel('');
    setPromptCost(0);
    setExtra('');
    setCandidates([]);
    setPreview(null);
    setTitle(work.title);
    setOpen(true);
  };

  const ratioClass = size === '1024x1024' ? 'aspect-square' : size === '1536x1024' ? 'aspect-[3/2]' : 'aspect-[3/4]';

  return (
    <div>
      <WorkCover
        coverUrl={current}
        title={work.title}
        genre={work.genre}
        coverStyleKey={work.cover_style}
        preset="manager"
        className="mx-auto"
      />

      <div className="mx-auto mt-3 flex w-[190px] flex-col gap-1.5">
        <input
          ref={fileRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void upload(f);
          }}
        />
        <button onClick={openModal} disabled={!canEdit || anyBusy} className="btn-primary w-full !py-2 !text-[11px]">
          {genBusy ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />} AI 生成封面
        </button>
        <div className="flex gap-1.5">
          <button onClick={() => fileRef.current?.click()} disabled={!canEdit || anyBusy} className="btn-secondary flex-1 !py-1.5 !text-[10.5px]">
            {busy === 'upload' ? <Loader2 size={11} className="animate-spin" /> : <Upload size={11} />} 上传
          </button>
          {current && (
            <button
              onClick={() => void clear()}
              disabled={!canEdit || anyBusy}
              className="btn-ghost !py-1.5 !text-[10.5px] !text-seal-600 hover:!bg-seal-50"
            >
              {busy === 'clear' ? <Loader2 size={11} className="animate-spin" /> : <Trash2 size={11} />} 移除
            </button>
          )}
        </div>
        <button
          onClick={() => setVersionsOpen(true)}
          className="btn-ghost w-full !py-1.5 !text-[10.5px]"
        >
          <History size={11} /> 历史封面
        </button>
        {imageModels.length ? (
          <p className="text-center text-[11px] leading-relaxed text-ink-400">AI 可生成竖版或方图，选定后才写入作品封面</p>
        ) : (
          <p className="rounded-lg bg-amber-100/60 px-2 py-1.5 text-center text-[11px] leading-relaxed text-amber-900">
            暂未配置图像模型，AI 出图不可用；仍可上传本地封面。管理员在「管理后台 · 模型」接入
            kind=image 并配置清晰度档位与价格后会自动可用。
          </p>
        )}
      </div>

      <Modal
        open={open}
        onClose={() => {
          if (genBusy) abortRef.current?.abort();
          setOpen(false);
        }}
        title="AI 生成封面"
        desc="先由文本模型读懂作品、产出结构化提示词，你可以逐项修改或整段重写；再选图像模型出图。只有点「设为封面」的那张会落盘。"
        width="max-w-3xl"
        footer={
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <button onClick={() => setOpen(false)} className="btn-secondary !py-1.5 !text-[11px]">关闭</button>
            <div className="flex flex-wrap gap-2">
              {genBusy ? (
                <button onClick={() => abortRef.current?.abort()} className="btn-secondary !py-1.5 !text-[11px]">
                  <Loader2 size={11} className="animate-spin" /> 停止
                </button>
              ) : (
                <button
                  onClick={() => void generateCandidates()}
                  disabled={!canEdit || !imageModels.length || !promptText.trim() || !tierReady}
                  className="btn-primary !py-1.5 !text-[11px]"
                >
                  <ImageIcon size={11} /> 生成 {count} 张{selectedTier ? ` · ${tierLabel(selectedTier.key)}` : ''}
                </button>
              )}
            </div>
          </div>
        }
      >
        <div className="space-y-4">
          {/* 第一步：文本模型读懂作品 -> 结构化提示词 */}
          <section className="rounded-xl bg-white/50 p-3 hairline">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <p className="text-[11px] font-medium text-ink-800">第一步 · 生成绘图提示词</p>
              {promptModel && (
                <span className="text-[11px] text-ink-400">
                  {promptModel} · {promptCost} 积分
                </span>
              )}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <AiModelPicker
                kind="text"
                models={textModels}
                value={textModelId}
                onChange={setTextModelId}
                label="提示词模型（文本）"
              />
              <div>
                <label className="label">画风</label>
                <Select
                  value={style}
                  onChange={setStyle}
                  options={COVER_STYLES.map((s) => ({ value: s.value, label: s.label }))}
                  variant="field"
                  ariaLabel="选择封面画风"
                />
              </div>
            </div>

            <div className="mt-3">
              <label className="label">书名（画面中呈现的书名）</label>
              <input value={title} onChange={(e) => { setTitle(e.target.value); setManualPrompt(null); }} className="field !text-[11.5px]" />
            </div>

            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <div>
                <label className="label">书名处理</label>
                <Select
                  value={titleMode}
                  onChange={(v) => changeMode(v as CoverTitleMode)}
                  options={COVER_TITLE_MODES.map((m) => ({ value: m.value, label: m.label }))}
                  variant="field"
                  ariaLabel="选择书名处理方式"
                />
                <p className="mt-1 text-[11px] leading-relaxed text-ink-400">
                  {COVER_TITLE_MODES.find((m) => m.value === titleMode)?.hint}
                </p>
              </div>
              <div>
                <label className="label">书名位置</label>
                <Select
                  value={titlePosition}
                  onChange={(v) => { setTitlePosition(v as CoverTitlePosition); setManualPrompt(null); }}
                  options={COVER_TITLE_POSITIONS.map((p) => ({ value: p.value, label: p.label }))}
                  variant="field"
                  ariaLabel="选择书名位置"
                />
              </div>
            </div>

            <div className="mt-3">
              <label className="label">补充要求（可选）</label>
              <input
                value={extra}
                onChange={(e) => setExtra(e.target.value)}
                placeholder="例如：主角是女的、要出现一把断剑、雨夜不要白天"
                className="field !text-[11.5px]"
              />
            </div>

            <button onClick={() => void makePrompt()} disabled={anyBusy} className="btn-secondary mt-3 w-full !py-2 !text-[11.5px]">
              {busy === 'prompt' ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}{' '}
              {promptReady ? '重新生成提示词（不出图）' : '生成提示词'}
            </button>
          </section>

          {/* 提示词：结构化字段可逐项编辑，整段也可改 */}
          <section>
            {promptReady || fields.subject || fields.scene ? (
              <>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <label className="label !mb-0">结构化提示词（逐项可改）</label>
                  {manualPrompt !== null && (
                    <button
                      onClick={() => setManualPrompt(null)}
                      className="text-[9px] text-jade-700 underline-offset-2 hover:underline"
                    >
                      恢复按字段合并
                    </button>
                  )}
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  {COVER_PROMPT_FIELDS.map((f) => (
                    <div key={f.key}>
                      <label className="mb-0.5 block text-[9.5px] text-ink-500">{f.label}</label>
                      <textarea
                        value={fields[f.key]}
                        onChange={(e) => setField(f.key, e.target.value)}
                        rows={2}
                        placeholder={f.placeholder}
                        className="field-area w-full !text-[11px]"
                      />
                    </div>
                  ))}
                </div>
                <div className="mt-3">
                  <div className="mb-1 flex items-center justify-between">
                    <label className="label !mb-0">最终提示词（可直接修改）</label>
                    <span className="text-[11px] text-ink-400">{manualPrompt !== null ? '手动编辑中' : '按字段自动合并'}</span>
                  </div>
                  <textarea
                    value={promptText}
                    onChange={(e) => setManualPrompt(e.target.value)}
                    rows={5}
                    className="field-area w-full !text-[11.5px]"
                  />
                </div>
              </>
            ) : (
              <p className="rounded-xl border border-dashed border-ink-900/10 py-6 text-center text-[11px] text-ink-400">
                点「生成提示词」，文本模型会读梗概、卷纲、人物、世界观与前几章，产出可编辑的结构化提示词。
                <br />
                只重生成提示词不会出图、也不会扣图像费用。
              </p>
            )}
          </section>

          {/* 第二步：图像模型出图 */}
          <section className="rounded-xl bg-white/50 p-3 hairline">
            <p className="mb-2 text-[11px] font-medium text-ink-800">第二步 · 出图</p>
            {!imageModels.length && (
              <p className="mb-2 rounded-lg bg-amber-100/60 px-2.5 py-2 text-[11px] leading-relaxed text-amber-900">
                当前没有可用的图像模型，出图按钮会保持禁用。请管理员在「管理后台 · 模型」接入 kind=image 的供应商并完成定价；
                在此之前可以先保存提示词，或直接上传本地封面。
              </p>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <AiModelPicker
                kind="image"
                models={imageModels}
                value={imageModelId}
                onChange={setImageModelId}
                label="出图模型（图像）"
              />
              <div>
                <label className="label">尺寸比例</label>
                <Select
                  value={size}
                  onChange={setSize}
                  options={COVER_SIZES.map((s) => ({ value: s.value, label: s.label }))}
                  variant="field"
                  ariaLabel="选择封面尺寸"
                />
              </div>
            </div>
            <div className="mt-3">
              <label className="label">清晰度</label>
              <Select
                value={tier}
                onChange={setTier}
                options={tierConfig.tiers.map((t) => {
                  const preset = getTierPreset(t.key);
                  const dims = preset ? tierDimensions(size, preset.longEdge) : null;
                  const priced = t.price > 0;
                  return {
                    value: t.key,
                    label: `${tierLabel(t.key)}${dims ? ` · ${tierSizeText(dims)}` : ''}`,
                    hint: priced ? `¥${formatPrice(t.price)}/张` : '未定价',
                    disabled: !priced,
                  };
                })}
                placeholder={tierConfig.tiers.length ? '选择清晰度' : '该模型未配置档位'}
                disabled={!tierConfig.tiers.length}
                variant="field"
                ariaLabel="选择清晰度档位"
              />
              {selectedTier && selectedDims ? (
                <p className="mt-2 text-[11px] leading-relaxed text-ink-500">
                  <span className="num font-medium text-ink-800">{tierLabel(selectedTier.key)}</span>
                  {' · '}长边 {selectedPreset?.longEdge}px
                  {' · '}实际 {tierSizeText(selectedDims)}
                  {' · '}每张 <span className="num text-ink-800">¥{formatPrice(selectedTier.price)}</span>
                  {count > 1 && (
                    <>
                      {' · '}
                      共 {count} 张约 <span className="num text-ink-800">¥{formatPrice(selectedTier.price * count)}</span>
                    </>
                  )}
                  <span className="text-ink-400">（积分按账户会员折扣结算）</span>
                </p>
              ) : imageModels.length ? (
                <p className="mt-2 rounded-lg bg-amber-100/60 px-2.5 py-2 text-[11px] leading-relaxed text-amber-900">
                  当前图像模型还没有配置可用的清晰度档位价格，出图不可用。请联系管理员在「管理后台 · 模型」补全档位与每档价格。
                </p>
              ) : null}
            </div>
            <div className="mt-3">
              <label className="label">候选张数</label>
              <ChipGroup
                options={['1', '2', '3', '4'].map((n) => ({ value: n, label: `${n} 张` }))}
                value={String(count)}
                onChange={(v) => setCount(Number(v))}
                ariaLabel="选择候选张数"
              />
            </div>
          </section>

          {candidates.length > 0 && (
            <div>
              <div className="mb-2 flex items-center justify-between">
                <p className="text-[11px] font-medium text-ink-800">候选图（{candidates.length}）</p>
                <span className="text-[9px] text-ink-400">未选中的不会写入作品</span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {candidates.map((cand, i) => (
                  <div key={`${i}-${cand.dataUrl.slice(-24)}`} className="overflow-hidden rounded-xl bg-white/60 hairline">
                    <button
                      type="button"
                      onClick={() => setPreview(cand)}
                      className={cn('relative block w-full overflow-hidden bg-ink-900/[0.04]', ratioClass)}
                      aria-label={`查看第 ${i + 1} 张候选大图`}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={previewSrc(cand)} alt={`封面候选 ${i + 1}`} className="h-full w-full object-cover" />
                      <span className="absolute left-1.5 top-1.5">
                        {cand.mode === 'overlay' ? (
                          <Badge tone="green">书名已叠加 · 可读</Badge>
                        ) : (
                          <Badge tone="amber">书名 AI 直出 · 请确认可读</Badge>
                        )}
                      </span>
                    </button>
                    <div className="flex items-center justify-between gap-1 px-2 py-1.5">
                      <span className="text-[9px] text-ink-400">{cand.cost} 积分</span>
                      <div className="flex items-center gap-1">
                        <button
                          onClick={() => void generateCandidates(i)}
                          disabled={genBusy || setting}
                          className="rounded-md px-1.5 py-1 text-[9.5px] text-ink-500 transition hover:bg-ink-900/5 hover:text-ink-800 disabled:opacity-40"
                          title="只重生成这一张"
                        >
                          {regenIndex === i ? <Loader2 size={10} className="animate-spin" /> : <RefreshCw size={10} />}
                        </button>
                        <button
                          onClick={() => requestApply(cand)}
                          disabled={setting || genBusy}
                          className="inline-flex items-center gap-1 rounded-md bg-ink-900 px-2 py-1 text-[9.5px] text-white transition hover:bg-ink-800 disabled:opacity-40"
                        >
                          <Check size={10} /> 设为封面
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {!candidates.length && (
            <p className="rounded-xl border border-dashed border-ink-900/10 py-7 text-center text-[11px] text-ink-400">
              {!imageModels.length
                ? '出图暂不可用：未配置图像模型。提示词可以先生成并修改，配置好模型后回来直接出图。'
                : titleMode === 'ai'
                ? '书名由图像模型直接绘制。出图后请逐张确认书名是否清晰可读，写坏了的建议改用「生成后叠加书名」。'
                : '同一张底图会按上方书名与位置实时合成预览，点「设为封面」才写入 SVG 封面文件。'}
            </p>
          )}
        </div>
      </Modal>

      <Modal
        open={!!preview}
        onClose={() => setPreview(null)}
        title="候选图预览"
        desc={preview?.mode === 'overlay' ? '书名已按当前输入合成；可返回修改书名、位置后再出图。' : 'AI 直出图像，请确认书名是否可读。'}
        width="max-w-xl"
        footer={
          <div className="flex w-full justify-between gap-2">
            <button onClick={() => setPreview(null)} className="btn-secondary !py-1.5 !text-[11px]">
              <X size={11} /> 返回
            </button>
            {preview && (
              <button onClick={() => requestApply(preview)} disabled={setting} className="btn-primary !py-1.5 !text-[11px]">
                <Check size={11} /> 设为封面
              </button>
            )}
          </div>
        }
      >
        {preview && (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={previewSrc(preview)} alt="封面候选大图" className="mx-auto max-h-[62vh] w-auto rounded-xl object-contain" />
            <div className="mt-2 flex items-center justify-center gap-3">
              {preview.mode === 'overlay' ? (
                <Badge tone="green">书名：服务端叠加 · 清晰可读</Badge>
              ) : (
                <Badge tone="amber">书名：AI 直出 · 请确认可读</Badge>
              )}
              <span className="text-[9.5px] text-ink-400">
                {preview.model} · {preview.cost} 积分
              </span>
            </div>
          </>
        )}
      </Modal>

      <Modal
        open={versionsOpen}
        onClose={() => setVersionsOpen(false)}
        title="历史封面"
        desc="换封面时旧图会自动留档，最多保留 12 张；回滚会把当前封面也存进历史，随时可以再切回来。"
        width="max-w-2xl"
        footer={
          <button type="button" className="btn-secondary" onClick={() => setVersionsOpen(false)}>
            关闭
          </button>
        }
      >
        {versionsLoading ? (
          <p className="py-8 text-center text-[11.5px] text-ink-400">正在读取历史封面…</p>
        ) : versions.length === 0 ? (
          <p className="rounded-xl border border-dashed border-ink-900/10 py-10 text-center text-[11.5px] text-ink-400">
            还没有历史封面。之后每次更换封面，上一张都会自动出现在这里。
          </p>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {versions.map((v) => (
              <div key={v.id} className="overflow-hidden rounded-xl bg-white/60 hairline">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={v.url} alt={v.label || '历史封面'} className="aspect-[3/4] w-full bg-ink-900/[0.04] object-cover" />
                <div className="space-y-1 px-2 py-1.5">
                  <p className="truncate text-[10px] text-ink-400" title={v.created_at}>
                    {v.created_at}
                  </p>
                  <div className="flex items-center justify-between gap-1">
                    <button
                      type="button"
                      onClick={() => setPendingRestore(v)}
                      disabled={!canEdit || versionBusy}
                      className="rounded-md bg-ink-900 px-2 py-1 text-[9.5px] text-white disabled:opacity-40"
                    >
                      恢复
                    </button>
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => void removeVersion(v)}
                        disabled={versionBusy}
                        className="rounded-md px-1.5 py-1 text-[9.5px] text-seal-600 transition hover:bg-seal-50 disabled:opacity-40"
                      >
                        删除
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={!!pendingRestore}
        onClose={() => setPendingRestore(null)}
        onConfirm={() => {
          if (pendingRestore) void restoreVersion(pendingRestore);
        }}
        title="恢复这张封面？"
        desc="当前封面会转入历史，这张会重新写入作品。"
        confirmText="恢复封面"
      />

      <ConfirmDialog
        open={!!pendingApply}
        onClose={() => setPendingApply(null)}
        onConfirm={() => {
          const target = pendingApply;
          setPendingApply(null);
          if (target) void doApply(target);
        }}
        title="覆盖现有封面？"
        desc="当前封面会被这张候选图替换，旧封面文件将被删除。此操作不可撤销。"
        confirmText="覆盖并设为封面"
      />
    </div>
  );
}

