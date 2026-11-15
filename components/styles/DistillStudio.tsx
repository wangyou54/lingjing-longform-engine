'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, FileUp, Globe2, Loader2, Plus, RotateCcw, Save, Search, Sparkles, Trash2, X } from 'lucide-react';
import {
  distillStyleAction,
  previewStyleProfilePromptAction,
  saveStyleProfileAction,
  updateStyleProfileAction,
} from '@/lib/actions/styles';
import {
  fetchSourceSampleAction,
  importBookSourcesAction,
  searchBookSourceAction,
} from '@/lib/actions/book-sources';
import type { StyleExample, StyleProfileView } from '@/lib/styles';
import type { DistillDraft } from '@/lib/actions/styles';
import type { StyleProfilePromptPreview } from '@/lib/memory';
import { Card, PageHeader, EmptyState } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/Toast';
import { ChipGroup } from '@/components/ui/ChipGroup';
import { Select } from '@/components/ui/Select';
import { StyleProfileDetail } from './StyleProfileDetail';

type Mode = 'text' | 'upload' | 'chapter' | 'source';

type WorkWithChapters = {
  id: number;
  title: string;
  chapters: { id: number; idx: number; title: string; words: number }[];
};

function splitTags(v: string): string[] {
  return v
    .split(/[、,，;；\s]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 8);
}

/** 蒸馏初版快照：保存时写入 source_meta.distilled，编辑页据此一键还原 */
type DistilledSnapshot = {
  instruction: string;
  examples: StyleExample[];
  genres: string[];
  tones: string[];
  subjects: string[];
};

function readDistilled(initial: StyleProfileView | null | undefined): DistilledSnapshot | null {
  const raw = initial?.sourceMeta?.distilled as Partial<DistilledSnapshot> | undefined;
  if (!raw || typeof raw !== 'object' || typeof raw.instruction !== 'string') return null;
  return {
    instruction: raw.instruction,
    examples: Array.isArray(raw.examples) ? raw.examples : [],
    genres: Array.isArray(raw.genres) ? raw.genres : [],
    tones: Array.isArray(raw.tones) ? raw.tones : [],
    subjects: Array.isArray(raw.subjects) ? raw.subjects : [],
  };
}

function ExampleEditor({
  values,
  onChange,
}: {
  values: StyleExample[];
  onChange: (next: StyleExample[]) => void;
}) {
  const update = (i: number, patch: Partial<StyleExample>) => {
    onChange(values.map((e, idx) => (idx === i ? { ...e, ...patch } : e)));
  };

  return (
    <div className="mt-3">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <label className="text-[10.5px] text-ink-400">原文例证（最多 5 条，用于说明文风来源，不直接注入提示词）</label>
        {values.length < 5 && (
          <button
            type="button"
            onClick={() => onChange([...values, { quote: '', note: '' }])}
            className="btn-secondary !px-2 !py-1 !text-[11px]"
          >
            <Plus size={11} /> 添加例证
          </button>
        )}
      </div>
      {values.length === 0 ? (
        <p className="rounded-xl border border-dashed border-ink-900/12 px-3 py-2 text-[11px] text-ink-400">暂无需展示的例证。</p>
      ) : (
        <div className="space-y-2">
          {values.map((e, i) => (
            <div key={i} className="rounded-xl border border-ink-900/[0.07] bg-white/50 p-2">
              <div className="flex items-start gap-2">
                <input
                  className="field flex-1"
                  value={e.quote}
                  maxLength={80}
                  placeholder="原文摘录（≤80 字）"
                  onChange={(ev) => update(i, { quote: ev.target.value })}
                />
                <button
                  type="button"
                  aria-label="删除这条例证"
                  onClick={() => onChange(values.filter((_, idx) => idx !== i))}
                  className="btn-secondary !px-2 !py-1.5"
                >
                  <Trash2 size={11} />
                </button>
              </div>
              <input
                className="field mt-1.5"
                value={e.note}
                maxLength={80}
                placeholder="特征说明（可选，≤80 字）"
                onChange={(ev) => update(i, { note: ev.target.value })}
              />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function PromptPreview({
  preview,
  loading,
  error,
}: {
  preview: StyleProfilePromptPreview | null;
  loading: boolean;
  error: string;
}) {
  return (
    <div className="mt-3 rounded-xl border border-ink-900/[0.08] bg-white/50 p-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] font-medium text-ink-700">生成时的实际注入预览</p>
        {preview && (
          <p className="text-[10.5px] text-ink-400">
            实际占用 {preview.chars} / {preview.budget} 字{preview.trimmed ? '，超出已按预算截断' : '，未触发截断'}
          </p>
        )}
      </div>
      <p className="mb-2 text-[10.5px] leading-relaxed text-ink-400">
        {preview
          ? preview.mode === 'appended'
            ? '当前 chapter_generate 模板没有 {{style_profile}} 占位符：画像以「【文风画像】」独立段追加在提示词末尾（技能包之前），不挤占风格样本的 900 字预算。'
            : `当前 chapter_generate 模板含 {{style_profile}} 占位符：画像会在模板第 ${preview.line ?? '?'} 行原位替换。`
          : '与生成共用同一套拼装和截断规则（CONTEXT_BUDGET.style_profile），预览不产生任何计费。'}
      </p>
      {loading && <p className="flex items-center gap-1.5 text-[11px] text-ink-400"><Loader2 size={12} className="animate-spin" /> 正在按真实规则拼装…</p>}
      {error && <p className="text-[11px] text-red-600">{error}</p>}
      {!loading && preview && (
        <pre className="max-h-56 overflow-y-auto whitespace-pre-wrap rounded-lg bg-ink-900/[0.03] p-3 text-[11px] leading-[1.85] text-ink-700">
          {preview.block}
        </pre>
      )}
      {!loading && !preview && !error && (
        <p className="text-[11px] text-ink-400">写作指令为空，生成时不会注入文风画像。</p>
      )}
    </div>
  );
}

export default function DistillStudio({
  works,
  initial,
  sources = [],
}: {
  works: WorkWithChapters[];
  initial?: StyleProfileView | null;
  /** 用户已导入的书源（只用于联网取材，不参与写作生成） */
  sources?: { id: number; name: string; engine: string }[];
}) {
  const router = useRouter();
  const { toast } = useToast();
  const editing = !!initial;

  const [mode, setMode] = useState<Mode>('text');
  const [text, setText] = useState('');
  const [fileName, setFileName] = useState('');
  const [workId, setWorkId] = useState<string>(works[0] ? String(works[0].id) : '');
  const [chapterIds, setChapterIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [draft, setDraft] = useState<DistillDraft | null>(null);
  const [name, setName] = useState(initial?.name || '');
  const [intro, setIntro] = useState(initial?.intro || '');
  const [instruction, setInstruction] = useState(initial?.instruction || '');
  const [genres, setGenres] = useState(initial?.profile.genres.join('、') || '');
  const [tones, setTones] = useState(initial?.profile.tones.join('、') || '');
  const [subjects, setSubjects] = useState(initial?.profile.subjects.join('、') || '');
  const [examples, setExamples] = useState<StyleExample[]>(initial?.examples ?? []);
  const [saving, setSaving] = useState(false);

  // 联网取材：只在内存里拼样本，抓到后填进 text，随蒸馏一起提交，不落库
  const [sourceList, setSourceList] = useState(sources);
  const [sourceId, setSourceId] = useState(String(sources.find((s) => s.engine === 'css')?.id ?? ''));
  const [sourceKeyword, setSourceKeyword] = useState('');
  const [sourceHits, setSourceHits] = useState<{ title: string; author: string; bookUrl: string; intro: string }[]>([]);
  const [sourceSample, setSourceSample] = useState<{ title: string; text: string; chapters: number } | null>(null);
  const [sourceBusy, setSourceBusy] = useState('');
  const [sourceError, setSourceError] = useState('');
  const [sourceImportOpen, setSourceImportOpen] = useState(false);
  const [sourceUrls, setSourceUrls] = useState('');

  const cssSources = sourceList.filter((s) => s.engine === 'css');

  const searchSource = async () => {
    if (!sourceId) return toast('先选择一个可用书源', 'error');
    setSourceBusy('search');
    setSourceError('');
    const res = await searchBookSourceAction(Number(sourceId), sourceKeyword);
    setSourceBusy('');
    if (!res.ok) {
      setSourceError(res.error);
      setSourceHits([]);
      return;
    }
    setSourceHits(res.hits);
  };

  const loadSourceSample = async (bookUrl: string) => {
    setSourceBusy('fetch');
    setSourceError('');
    const res = await fetchSourceSampleAction(Number(sourceId), bookUrl);
    setSourceBusy('');
    if (!res.ok) {
      setSourceError(res.error);
      return;
    }
    setSourceSample(res.sample);
    setText(res.sample.text);
    if (!name) setName(res.sample.title);
    toast(`已取 ${res.sample.chapters} 章 · ${res.sample.text.length} 字，仅用于文风分析`, 'success');
  };

  const importSources = async () => {
    setSourceBusy('import');
    setSourceError('');
    const res = await importBookSourcesAction(sourceUrls);
    setSourceBusy('');
    if (!res.ok) {
      setSourceError(res.error);
      return;
    }
    setSourceList(res.sources);
    setSourceImportOpen(false);
    setSourceUrls('');
    const first = res.sources.find((s) => s.engine === 'css');
    if (first) setSourceId(String(first.id));
    toast(`已导入 ${res.imported} 个可用源，跳过 ${res.skipped} 个 JS/XPath 源`, 'success');
  };

  const chapters = works.find((w) => String(w.id) === workId)?.chapters ?? [];

  const baseline = useMemo(() => {
    if (!initial) return null;
    return {
      name: initial.name,
      intro: initial.intro,
      instruction: initial.instruction,
      genres: initial.profile.genres.join('、'),
      tones: initial.profile.tones.join('、'),
      subjects: initial.profile.subjects.join('、'),
      examples: initial.examples,
    };
  }, [initial]);

  const distilled = useMemo(() => readDistilled(initial), [initial]);

  // 编辑页比较字段差异；未保存的蒸馏结果本身也算未保存（离开会丢失已计费的结果）
  const dirty = editing
    ? !!baseline &&
      (name !== baseline.name ||
        intro !== baseline.intro ||
        instruction !== baseline.instruction ||
        genres !== baseline.genres ||
        tones !== baseline.tones ||
        subjects !== baseline.subjects ||
        JSON.stringify(examples) !== JSON.stringify(baseline.examples))
    : !!draft;

  useEffect(() => {
    if (!dirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty]);

  // 预览：与生成同一套拼装规则，输入停顿 300ms 后重新计算
  const [preview, setPreview] = useState<StyleProfilePromptPreview | null>(null);
  const [previewError, setPreviewError] = useState('');
  const [previewLoading, setPreviewLoading] = useState(false);
  useEffect(() => {
    if (!editing && !draft) return;
    if (!instruction.trim()) {
      setPreview(null);
      setPreviewError('');
      setPreviewLoading(false);
      return;
    }
    let alive = true;
    setPreviewLoading(true);
    const timer = setTimeout(() => {
      previewStyleProfilePromptAction(instruction)
        .then((res) => {
          if (!alive) return;
          if (res.ok) {
            setPreview(res.preview);
            setPreviewError('');
          } else {
            setPreview(null);
            setPreviewError(res.error);
          }
        })
        .catch(() => {
          if (alive) setPreviewError('预览失败，请稍后重试');
        })
        .finally(() => {
          if (alive) setPreviewLoading(false);
        });
    }, 300);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [instruction, editing, draft]);

  const leaveWithoutSaving = (message: string) => {
    if (dirty && !window.confirm(message)) return false;
    router.push('/app/styles');
    return true;
  };

  const reset = () => {
    if (dirty && !window.confirm('重置会丢弃当前未保存的修改，继续？')) return;
    if (distilled) {
      setName(baseline?.name ?? name);
      setIntro(baseline?.intro ?? intro);
      setInstruction(distilled.instruction);
      setGenres(distilled.genres.join('、'));
      setTones(distilled.tones.join('、'));
      setSubjects(distilled.subjects.join('、'));
      setExamples(distilled.examples);
      toast('已重置到蒸馏初版', 'success');
      return;
    }
    if (!baseline) return;
    setName(baseline.name);
    setIntro(baseline.intro);
    setInstruction(baseline.instruction);
    setGenres(baseline.genres);
    setTones(baseline.tones);
    setSubjects(baseline.subjects);
    setExamples(baseline.examples);
    toast('已重置到最近保存的版本', 'success');
  };

  const readFile = async (file: File) => {
    if (!/\.(txt|md|markdown)$/i.test(file.name)) {
      toast('仅支持 txt / md 文本文件', 'error');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      toast('文件过大，请控制在 2MB 以内', 'error');
      return;
    }
    const content = await file.text();
    setText(content);
    setFileName(file.name);
    setMode('upload');
  };

  const distill = async () => {
    setLoading(true);
    try {
      const res = await distillStyleAction({
        // 联网取材在服务端就是一段文本，复用 text 模式，不新增计费项
        mode: mode === 'source' ? 'text' : mode,
        text: mode === 'chapter' ? undefined : text,
        workId: mode === 'chapter' ? Number(workId) : undefined,
        chapterIds: mode === 'chapter' ? chapterIds.map(Number) : undefined,
        sourceName: fileName || sourceSample?.title || undefined,
      });
      if (!res.ok) {
        toast(res.error, 'error');
        return;
      }
      setDraft(res.draft);
      if (!name) setName(res.suggestedName);
      if (!intro) setIntro(res.draft.profile.summary);
      if (!instruction) setInstruction(res.draft.instruction);
      if (!genres) setGenres(res.draft.profile.genres.join('、'));
      if (!tones) setTones(res.draft.profile.tones.join('、'));
      if (!subjects) setSubjects(res.draft.profile.subjects.join('、'));
      if (!examples.length) setExamples(res.draft.examples);
      toast(`蒸馏完成${res.pointsUsed ? `，消耗 ${res.pointsUsed} 积分` : ''}`, 'success');
    } finally {
      setLoading(false);
    }
  };

  const save = async () => {
    if (!name.trim()) {
      toast('请先给画像命名', 'error');
      return;
    }
    if (!instruction.trim()) {
      toast('写作指令不能为空', 'error');
      return;
    }
    setSaving(true);
    try {
      const cleanExamples = examples
        .map((e) => ({ quote: e.quote.trim(), note: e.note.trim() }))
        .filter((e) => e.quote);
      if (editing && initial) {
        const res = await updateStyleProfileAction(initial.id, {
          name,
          intro,
          instruction,
          genres: splitTags(genres),
          tones: splitTags(tones),
          subjects: splitTags(subjects),
          examples: cleanExamples,
        });
        if (!res.ok) {
          toast(res.error, 'error');
          return;
        }
        toast('已保存修改', 'success');
        router.push('/app/styles');
        router.refresh();
        return;
      }
      if (!draft) {
        toast('请先蒸馏出画像', 'error');
        return;
      }
      const res = await saveStyleProfileAction({
        name,
        intro: intro || draft.profile.summary,
        draft: {
          ...draft,
          instruction,
          examples: cleanExamples,
          profile: {
            ...draft.profile,
            instruction,
            examples: cleanExamples,
            genres: splitTags(genres),
            tones: splitTags(tones),
            subjects: splitTags(subjects),
          },
        },
      });
      if (!res.ok) {
        toast(res.error, 'error');
        return;
      }
      toast('文风画像已保存', 'success');
      router.push('/app/styles');
      router.refresh();
    } finally {
      setSaving(false);
    }
  };

  const editedProfile = (base: DistillDraft['profile']) => ({
    ...base,
    genres: splitTags(genres),
    tones: splitTags(tones),
    subjects: splitTags(subjects),
    instruction,
    examples,
  });

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader
        eyebrow="Style distill"
        title={editing ? `编辑：${initial?.name}` : '文风蒸馏'}
        desc="从文本中提炼结构化文风画像。平均句长、对话占比、段落长度、标点与视角由原文直接统计，模型描述与之冲突时以统计值为准。"
        actions={
          <Link
            href="/app/styles"
            onClick={(e) => {
              if (dirty && !window.confirm('有未保存的内容，确定离开？')) e.preventDefault();
            }}
            className="btn-secondary !py-2 !text-[11.5px]"
          >
            <ArrowLeft size={12} /> 返回广场
          </Link>
        }
      />

      {editing ? (
        <Card>
          <div className="space-y-3">
            <div>
              <label className="mb-1 block text-[10.5px] text-ink-400">名称</label>
              <input className="field" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
            </div>
            <div>
              <label className="mb-1 block text-[10.5px] text-ink-400">简介</label>
              <input className="field" value={intro} onChange={(e) => setIntro(e.target.value)} maxLength={240} placeholder="一句话说明这个文风" />
            </div>
            <div className="grid gap-2 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-[10.5px] text-ink-400">流派（顿号分隔）</label>
                <input className="field" value={genres} onChange={(e) => setGenres(e.target.value)} placeholder="玄幻、仙侠" />
              </div>
              <div>
                <label className="mb-1 block text-[10.5px] text-ink-400">基调</label>
                <input className="field" value={tones} onChange={(e) => setTones(e.target.value)} placeholder="冷峻、压抑" />
              </div>
              <div>
                <label className="mb-1 block text-[10.5px] text-ink-400">适用题材</label>
                <input className="field" value={subjects} onChange={(e) => setSubjects(e.target.value)} placeholder="权谋、成长" />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-[10.5px] text-ink-400">写作指令（300—600 字，生成时独立注入，不挤占风格样本预算）</label>
              <textarea className="field-area min-h-[180px]" value={instruction} onChange={(e) => setInstruction(e.target.value)} maxLength={600} />
              <p className="mt-1 text-right text-[9.5px] text-ink-400">{instruction.length} / 600</p>
            </div>
            <ExampleEditor values={examples} onChange={setExamples} />
            <PromptPreview preview={preview} loading={previewLoading} error={previewError} />
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-ink-900/[0.07] pt-4">
              <div className="flex flex-wrap items-center gap-2">
                <button onClick={() => leaveWithoutSaving('有未保存的修改，确定取消编辑？')} className="btn-secondary !py-2 !text-[12px]">
                  <X size={12} /> 取消
                </button>
                <button onClick={reset} className="btn-secondary !py-2 !text-[12px]" title={distilled ? '丢弃修改，回到蒸馏产出的初版' : '此画像没有蒸馏初版快照，将回到最近保存的版本'}>
                  <RotateCcw size={12} /> {distilled ? '重置到蒸馏初版' : '重置到已保存版本'}
                </button>
              </div>
              <div className="flex items-center gap-2">
                {dirty && <span className="text-[10.5px] text-[#8a6417]">有未保存的修改</span>}
                <button onClick={() => void save()} disabled={saving} className="btn-primary !py-2 !text-[12px]">
                  {saving ? <Loader2 size={12} className="animate-spin" /> : <Save size={12} />} 保存修改
                </button>
              </div>
            </div>
          </div>
          {initial && (
            <div className="mt-6 border-t border-ink-900/[0.07] pt-5">
              <StyleProfileDetail
                profile={editedProfile(initial.profile)}
                stats={initial.stats}
                examples={examples}
                instruction={instruction}
              />
            </div>
          )}
        </Card>
      ) : (
        <>
          <Card className="mb-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <p className="text-[13px] font-medium text-ink-800">1. 选择样本来源</p>
              <span className="text-[10px] text-ink-400">样本 200—20000 字，多段会合并统计</span>
            </div>
            <ChipGroup
              ariaLabel="样本来源"
              value={mode}
              onChange={(v) => setMode(v as Mode)}
              options={[
                { value: 'text', label: '粘贴文本' },
                { value: 'upload', label: '上传 txt / md' },
                { value: 'chapter', label: '作品章节' },
                { value: 'source', label: '联网取材' },
              ]}
            />

            {(mode === 'text' || mode === 'upload') && (
              <div className="mt-3 space-y-2">
                {mode === 'upload' && (
                  <label className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-ink-900/15 py-5 text-[11.5px] text-ink-500 transition hover:bg-white/60 hover:text-ink-800">
                    <FileUp size={14} />
                    {fileName ? `已读取 ${fileName}` : '点击选择 txt / md 文件'}
                    <input
                      type="file"
                      accept=".txt,.md,.markdown"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void readFile(f);
                      }}
                    />
                  </label>
                )}
                <textarea
                  className="field-area min-h-[200px]"
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder="粘贴一段或多段你认可的文本作为文风样本……"
                />
                <p className="text-right text-[9.5px] text-ink-400">{text.replace(/\s/g, '').length} 字</p>
              </div>
            )}

            {mode === 'source' && (
              <div className="mt-3 space-y-2.5">
                {!cssSources.length ? (
                  <div className="rounded-xl bg-[#fbf3e4]/70 px-3 py-2.5 text-[11px] leading-relaxed text-[#8a6417]">
                    还没有可用书源。导入订阅后，只有 CSS 规则源可用于取材。
                  </div>
                ) : (
                  <div className="flex flex-wrap items-end gap-2">
                    <label className="block min-w-[160px] flex-1">
                      <span className="text-[11px] text-ink-500">书源</span>
                      <select
                        className="field mt-1 !py-1.5 !text-[11.5px]"
                        value={sourceId}
                        onChange={(e) => setSourceId(e.target.value)}
                      >
                        {cssSources.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="block min-w-[160px] flex-[1.4]">
                      <span className="text-[11px] text-ink-500">书名 / 作者</span>
                      <input
                        className="field mt-1 !py-1.5 !text-[11.5px]"
                        value={sourceKeyword}
                        onChange={(e) => setSourceKeyword(e.target.value)}
                        placeholder="输入书名搜索"
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void searchSource();
                        }}
                      />
                    </label>
                    <button
                      className="btn-secondary !py-2 !text-[11.5px]"
                      onClick={searchSource}
                      disabled={sourceBusy === 'search'}
                    >
                      {sourceBusy === 'search' ? <Loader2 size={12} className="animate-spin" /> : <Search size={12} />} 搜索
                    </button>
                  </div>
                )}

                {sourceError && (
                  <p className="rounded-lg bg-seal-50 px-2.5 py-2 text-[10.5px] leading-relaxed text-seal-600">{sourceError}</p>
                )}

                {sourceHits.length > 0 && (
                  <div className="max-h-[190px] divide-y divide-ink-900/[0.05] overflow-y-auto rounded-xl border border-ink-900/[0.07]">
                    {sourceHits.map((hit) => (
                      <button
                        key={hit.bookUrl}
                        onClick={() => loadSourceSample(hit.bookUrl)}
                        disabled={sourceBusy === 'fetch'}
                        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left transition hover:bg-white/60 disabled:opacity-60"
                      >
                        <span className="min-w-0">
                          <span className="block truncate text-[11.5px] text-ink-800">{hit.title}</span>
                          <span className="block truncate text-[10px] text-ink-400">{hit.author || '佚名'}</span>
                        </span>
                        <span className="shrink-0 text-[10px] text-ink-400">
                          {sourceBusy === 'fetch' ? '抓取中…' : '取前 30 章'}
                        </span>
                      </button>
                    ))}
                  </div>
                )}

                {sourceSample && (
                  <div className="rounded-xl bg-jade-50/60 px-3 py-2.5 text-[11px] leading-relaxed text-jade-700">
                    已取《{sourceSample.title}》{sourceSample.chapters} 章 · {sourceSample.text.length} 字。只用于分析写法，正文不会保存。
                  </div>
                )}

                <div className="rounded-xl border border-dashed border-ink-900/10 px-3 py-2.5">
                  <button
                    className="flex w-full items-center justify-between text-[11px] text-ink-500"
                    onClick={() => setSourceImportOpen((v) => !v)}
                  >
                    <span className="flex items-center gap-1.5">
                      <Globe2 size={12} /> 导入书源订阅
                    </span>
                    <span>{sourceImportOpen ? '收起' : '展开'}</span>
                  </button>
                  {sourceImportOpen && (
                    <div className="mt-2 space-y-2">
                      <textarea
                        className="field min-h-[80px] font-mono !text-[10.5px]"
                        value={sourceUrls}
                        onChange={(e) => setSourceUrls(e.target.value)}
                        placeholder="每行一个书源订阅 JSON 地址"
                      />
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-[9.5px] text-ink-400">只支持 CSS 规则源；JS/XPath 源会标记为不可用。</p>
                        <button
                          className="btn-secondary shrink-0 !py-1.5 !text-[11px]"
                          onClick={importSources}
                          disabled={sourceBusy === 'import' || !sourceUrls.trim()}
                        >
                          {sourceBusy === 'import' && <Loader2 size={11} className="animate-spin" />} 导入
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                <p className="text-[9.5px] leading-relaxed text-ink-400">
                  联网取材取前 30 章，按章采样约 1.2 万字，用于分析句长、对话比例与用词偏好；不写入作品，也不提供全文阅读。
                </p>
              </div>
            )}

            {mode === 'chapter' && (
              <div className="mt-3 space-y-2">
                {!works.length ? (
                  <EmptyState title="还没有可用的作品章节" desc="先创建作品并写出一章正文，再回来蒸馏。" />
                ) : (
                  <>
                    <Select
                      ariaLabel="选择作品"
                      value={workId}
                      onChange={(v) => {
                        setWorkId(v);
                        setChapterIds([]);
                      }}
                      options={works.map((w) => ({ value: String(w.id), label: w.title }))}
                      className="!w-auto !min-w-[180px]"
                      menuWidth={240}
                    />
                    <ChipGroup
                      multiple
                      ariaLabel="选择章节样本"
                      value={chapterIds}
                      onChange={setChapterIds}
                      options={chapters.map((c) => ({
                        value: String(c.id),
                        label: `第 ${c.idx} 章 ${c.title}`,
                        hint: c.words ? `${c.words} 字` : '无正文',
                        disabled: !c.words,
                      }))}
                    />
                    <p className="text-[9.5px] text-ink-400">已选 {chapterIds.length} 章，最多 12 章</p>
                  </>
                )}
              </div>
            )}

            <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
              <p className="text-[10px] text-ink-400">蒸馏按现有「单价 × 用量」结算，先预扣；网关失败或结果解析失败全额退款。</p>
              <button onClick={() => void distill()} disabled={loading} className="btn-primary !py-2 !text-[12px]">
                {loading ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />} 开始蒸馏
              </button>
            </div>
          </Card>

          {draft && (
            <Card>
              <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
                <p className="text-[13px] font-medium text-ink-800">2. 检查并保存画像</p>
                <p className="text-[10px] text-ink-400">统计指标不可修改；名称、简介、标签、写作指令与例证可调整</p>
              </div>
              <div className="mb-4 grid gap-2 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[10.5px] text-ink-400">名称</label>
                  <input className="field" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="例如：冷峻仙侠文风" />
                </div>
                <div>
                  <label className="mb-1 block text-[10.5px] text-ink-400">简介</label>
                  <input className="field" value={intro} onChange={(e) => setIntro(e.target.value)} maxLength={240} placeholder="一句话说明" />
                </div>
                <div>
                  <label className="mb-1 block text-[10.5px] text-ink-400">流派（顿号分隔）</label>
                  <input className="field" value={genres} onChange={(e) => setGenres(e.target.value)} />
                </div>
                <div>
                  <label className="mb-1 block text-[10.5px] text-ink-400">基调</label>
                  <input className="field" value={tones} onChange={(e) => setTones(e.target.value)} />
                </div>
                <div>
                  <label className="mb-1 block text-[10.5px] text-ink-400">适用题材</label>
                  <input className="field" value={subjects} onChange={(e) => setSubjects(e.target.value)} />
                </div>
                <div>
                  <label className="mb-1 block text-[10.5px] text-ink-400">写作指令</label>
                  <textarea className="field-area min-h-[80px]" value={instruction} onChange={(e) => setInstruction(e.target.value)} maxLength={600} />
                  <p className="mt-1 text-right text-[9.5px] text-ink-400">{instruction.length} / 600</p>
                </div>
              </div>

              <ExampleEditor values={examples} onChange={setExamples} />
              <PromptPreview preview={preview} loading={previewLoading} error={previewError} />

              <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
                <button onClick={() => leaveWithoutSaving('蒸馏结果还没有保存，确定放弃并离开？')} className="btn-secondary !py-2 !text-[12px]">
                  <X size={12} /> 取消
                </button>
                <div className="flex items-center gap-2">
                  {dirty && <span className="text-[10.5px] text-[#8a6417]">未保存</span>}
                  <button onClick={() => void save()} disabled={saving} className="btn-primary !py-2 !text-[12px]">
                    {saving ? <Loader2 size={12} className="animate-spin" /> : <Save size={12} />} 保存到我的文风
                  </button>
                </div>
              </div>

              <div className="mt-4 rounded-xl border border-ink-900/[0.07] bg-white/40 p-4">
                <StyleProfileDetail
                  profile={editedProfile(draft.profile)}
                  stats={draft.stats}
                  examples={examples}
                  instruction={instruction}
                />
              </div>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
