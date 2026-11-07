'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, FileUp, Loader2, Save, Sparkles } from 'lucide-react';
import { distillStyleAction, saveStyleProfileAction, updateStyleProfileAction } from '@/lib/actions/styles';
import type { StyleProfileView } from '@/lib/styles';
import type { DistillDraft } from '@/lib/actions/styles';
import { Card, PageHeader, EmptyState } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/Toast';
import { ChipGroup } from '@/components/ui/ChipGroup';
import { Select } from '@/components/ui/Select';
import { StyleProfileDetail } from './StyleProfileDetail';

type Mode = 'text' | 'upload' | 'chapter';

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

export default function DistillStudio({
  works,
  initial,
}: {
  works: WorkWithChapters[];
  initial?: StyleProfileView | null;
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
  const [saving, setSaving] = useState(false);

  const chapters = works.find((w) => String(w.id) === workId)?.chapters ?? [];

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
        mode,
        text: mode === 'chapter' ? undefined : text,
        workId: mode === 'chapter' ? Number(workId) : undefined,
        chapterIds: mode === 'chapter' ? chapterIds.map(Number) : undefined,
        sourceName: fileName || undefined,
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
      if (editing && initial) {
        const res = await updateStyleProfileAction(initial.id, {
          name,
          intro,
          instruction,
          genres: splitTags(genres),
          tones: splitTags(tones),
          subjects: splitTags(subjects),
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
          profile: {
            ...draft.profile,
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

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader
        eyebrow="Style distill"
        title={editing ? `编辑：${initial?.name}` : '文风蒸馏'}
        desc="从文本中提炼结构化文风画像。平均句长、对话占比、段落长度、标点与视角由原文直接统计，模型描述与之冲突时以统计值为准。"
        actions={
          <Link href="/app/styles" className="btn-secondary !py-2 !text-[11.5px]">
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
            <button onClick={() => void save()} disabled={saving} className="btn-primary !py-2 !text-[12px]">
              {saving ? <Loader2 size={12} className="animate-spin" /> : <Save size={12} />} 保存修改
            </button>
          </div>
          {initial && (
            <div className="mt-6 border-t border-ink-900/[0.07] pt-5">
              <StyleProfileDetail
                profile={{
                  ...initial.profile,
                  genres: splitTags(genres),
                  tones: splitTags(tones),
                  subjects: splitTags(subjects),
                  instruction,
                }}
                stats={initial.stats}
                examples={initial.examples}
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
              ]}
            />

            {mode !== 'chapter' && (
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
                <p className="text-[10px] text-ink-400">统计指标不可修改；名称、简介与标签可调整</p>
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

              <div className="rounded-xl border border-ink-900/[0.07] bg-white/40 p-4">
                <StyleProfileDetail
                  profile={{
                    ...draft.profile,
                    genres: splitTags(genres),
                    tones: splitTags(tones),
                    subjects: splitTags(subjects),
                    instruction,
                  }}
                  stats={draft.stats}
                  examples={draft.examples}
                  instruction={instruction}
                />
              </div>

              <div className="mt-4 flex justify-end">
                <button onClick={() => void save()} disabled={saving} className="btn-primary !py-2 !text-[12px]">
                  {saving ? <Loader2 size={12} className="animate-spin" /> : <Save size={12} />} 保存到我的文风
                </button>
              </div>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
