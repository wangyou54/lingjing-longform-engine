'use client';

import { useState, useTransition } from 'react';
import Link from 'next/link';
import {
  BookOpen,
  Loader2,
  Upload,
  ChevronLeft,
  Layers,
  Trash2,
  ArrowRight,
  Copy,
  FileText,
  Sparkles,
} from 'lucide-react';
import type { WorkspaceData } from '@/lib/workspace';
import { Badge, EmptyState, Progress } from '@/components/ui/primitives';
import { ConfirmButton, ConfirmDialog, Modal } from '@/components/ui/Modal';
import { AiModelPicker } from '@/components/workspace/AiModelPicker';
import { useToast } from '@/components/ui/Toast';
import { cn, fmt, timeAgo } from '@/lib/utils';
import { splitReferenceChapters } from '@/lib/qa-text';
import {
  convertDissectionAction,
  deleteDissectionAction,
  dissectBatchAction,
  dissectionDetailAction,
  listDissectionsAction,
  parseReferenceFileAction,
} from '@/lib/actions/qa';

interface DissectionListItem {
  id: number;
  title: string;
  sourceName: string;
  totalChapters: number;
  summary: string;
  createdAt: string;
}

interface ChapterView {
  idx: number;
  title: string;
  wordCount: number;
  functions: string[];
  rhythm: string;
  hooks: string[];
  characters: string[];
  highlights: string[];
  summary: string;
}

const RHYTHM_TONE: Record<string, string> = {
  小高潮: 'text-seal-600',
  大高潮: 'text-seal-600',
  铺垫: 'text-ink-500',
  过渡: 'text-ink-500',
  推进: 'text-jade-600',
};

/** 每批最多 2 章 / 6000 字，长文本不整本进模型 */
function batchChapters(chapters: { idx: number; title: string; body: string }[]) {
  const batches: { idx: number; title: string; body: string }[][] = [];
  let current: { idx: number; title: string; body: string }[] = [];
  let chars = 0;
  for (const c of chapters) {
    const size = Math.min(c.body.length, 2500);
    if (current.length && (current.length >= 2 || chars + size > 6000)) {
      batches.push(current);
      current = [];
      chars = 0;
    }
    current.push(c);
    chars += size;
  }
  if (current.length) batches.push(current);
  return batches;
}

export default function BookDissectPanel({
  open,
  onClose,
  data,
}: {
  open: boolean;
  onClose: () => void;
  data: WorkspaceData;
}) {
  const { work } = data;
  const { toast } = useToast();
  const [mode, setMode] = useState<'input' | 'report'>('input');
  const [text, setText] = useState('');
  const [fileName, setFileName] = useState('');
  const [bookTitle, setBookTitle] = useState('');
  const [modelId, setModelId] = useState<number | null>(data.preferredModelId ?? data.models[0]?.id ?? null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number; cost: number }>({ done: 0, total: 0, cost: 0 });
  const [dissectionId, setDissectionId] = useState<number | null>(null);
  const [book, setBook] = useState<Record<string, string>>({});
  const [chapters, setChapters] = useState<ChapterView[]>([]);
  const [activeIdx, setActiveIdx] = useState(1);
  const [saved, setSaved] = useState<DissectionListItem[] | null>(null);
  const [outlineConfirm, setOutlineConfirm] = useState(false);
  const [pending, start] = useTransition();

  const reset = () => {
    setMode('input');
    setText('');
    setFileName('');
    setBookTitle('');
    setProgress({ done: 0, total: 0, cost: 0 });
    setDissectionId(null);
    setBook({});
    setChapters([]);
    setActiveIdx(1);
  };

  const loadSaved = () => {
    start(async () => {
      const res = await listDissectionsAction(work.id);
      if (res.ok) setSaved(res.items);
      else toast(res.error, 'error');
    });
  };

  const openSaved = (id: number) => {
    start(async () => {
      const res = await dissectionDetailAction(work.id, id);
      if (!res.ok) return toast(res.error, 'error');
      setDissectionId(res.report.id);
      setBookTitle(res.report.title);
      setBook(res.report.book);
      setChapters(res.chapters);
      setActiveIdx(res.chapters[0]?.idx ?? 1);
      setMode('report');
    });
  };

  const pickFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 12 * 1024 * 1024) return toast('文件超过 12MB，请拆分后再上传', 'error');
    const name = file.name;
    setFileName(name);
    if (!bookTitle) setBookTitle(name.replace(/\.[^.]+$/, ''));
    if (/\.txt|\.md$/i.test(name)) {
      const content = await file.text();
      setText(content);
      toast(`已读取 ${fmt(content.length)} 字`, 'success');
      return;
    }
    // docx 交给服务端解析（只依赖 Node 自带 zlib）
    const fd = new FormData();
    fd.append('file', file);
    const res = await parseReferenceFileAction(fd);
    if (!res.ok) return toast(res.error, 'error');
    setText(res.text);
    toast(`已读取 ${fmt(res.text.length)} 字`, 'success');
  };

  const run = async () => {
    if (!text.trim()) return toast('先粘贴正文或上传 txt / docx', 'error');
    const parsed = splitReferenceChapters(text);
    if (!parsed.length) return toast('没有识别到可解析的正文', 'error');
    if (parsed.some((c) => c.body.length < 300) && parsed.length < 3) {
      // 太短不作为硬阻断，只是提醒
      toast('正文较短，结构结论会偏概括', 'success');
    }
    const batches = batchChapters(parsed);
    setBusy(true);
    setProgress({ done: 0, total: batches.length, cost: 0 });
    let id = dissectionId;
    let used = 0;
    let doneCount = 0;
    const merged: ChapterView[] = [];
    let lastBook: Record<string, string> = book;
    try {
      for (let i = 0; i < batches.length; i++) {
        const res = await dissectBatchAction({
          workId: work.id,
          dissectionId: id,
          bookTitle: bookTitle.trim() || fileName || '参考作品',
          sourceName: fileName,
          chapters: batches[i],
          isFirst: i === 0 && !id,
          modelId,
        });
        if (!res.ok) {
          toast(`${res.error}${i > 0 ? `（前 ${i} 批结论已保存）` : ''}`, 'error');
          break;
        }
        id = res.dissectionId;
        doneCount = i + 1;
        used += res.meta?.cost ?? 0;
        lastBook = res.book || lastBook;
        for (const c of res.chapters) {
          const row = merged.find((m) => m.idx === c.idx);
          const view: ChapterView = {
            idx: c.idx,
            title: c.title,
            wordCount: 0,
            functions: c.functions,
            rhythm: c.rhythm,
            hooks: c.hooks,
            characters: [],
            highlights: [],
            summary: c.summary,
          };
          if (row) Object.assign(row, view);
          else merged.push(view);
        }
        setProgress({ done: i + 1, total: batches.length, cost: used });
        setChapters([...merged].sort((a, b) => a.idx - b.idx));
      }
      if (id) {
        setDissectionId(id);
        setBook(lastBook);
        const detail = await dissectionDetailAction(work.id, id);
        if (detail.ok) {
          setChapters(detail.chapters);
          setBook(detail.report.book);
          setActiveIdx(detail.chapters[0]?.idx ?? 1);
          setMode('report');
          setSaved(null);
          toast(
            `拆解完成 · ${detail.chapters.length} 章${used ? ` · ${fmt(used, 1)} 积分` : ''}${
              doneCount < batches.length ? '（部分批次失败，可重跑补齐）' : ''
            }`,
            'success'
          );
        }
      }
    } finally {
      setBusy(false);
    }
  };

  const convert = (target: 'outline' | 'setup') =>
    start(async () => {
      if (!dissectionId) return;
      const res = await convertDissectionAction(work.id, dissectionId, target);
      if (!res.ok) return toast(res.error, 'error');
      if (target === 'outline' && 'chapters' in res) {
        toast(`已新建 1 卷 / ${res.chapters} 章任务卡，可在「大纲」里继续改`, 'success');
      } else {
        toast('已写入作品资产，可在下方「其他产出」查看', 'success');
      }
    });

  const current = chapters.find((c) => c.idx === activeIdx) ?? chapters[0];

  return (
    <Modal open={open} onClose={onClose} title="AI 拆书" desc="给一部参考作品，拆出结构、节奏、人物关系与每章的叙事功能。只做结构参考，不搬运原文。" width="max-w-4xl">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <button onClick={() => { reset(); }} className={cn('chip', mode === 'input' && 'border-ink-900/25 bg-white')}>
          <Upload size={11} className="mr-1 inline" /> 新建拆解
        </button>
        <button
          onClick={() => { setMode('report'); loadSaved(); }}
          className={cn('chip', mode === 'report' && 'border-ink-900/25 bg-white')}
        >
          <BookOpen size={11} className="mr-1 inline" /> 已存报告{saved ? ` · ${saved.length}` : ''}
        </button>
        {mode === 'input' && <AiModelPicker models={data.models} value={modelId} onChange={setModelId} compact className="ml-auto" />}
      </div>

      {mode === 'input' && (
        <div className="space-y-3">
          <div className="grid gap-2 sm:grid-cols-2">
            <div>
              <label className="label">参考作品名（可选）</label>
              <input
                className="field"
                value={bookTitle}
                onChange={(e) => setBookTitle(e.target.value)}
                placeholder="例如：某部同题材爆款"
              />
            </div>
            <div>
              <label className="label">上传 txt / docx</label>
              <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-dashed border-ink-900/15 px-3 py-2.5 text-[11px] text-ink-500 hover:border-ink-900/30">
                <Upload size={13} />
                <span className="truncate">{fileName || '选择文件，或直接粘贴正文'}</span>
                <input
                  type="file"
                  accept=".txt,.md,.docx"
                  className="hidden"
                  onChange={(e) => void pickFile(e.target.files?.[0])}
                />
              </label>
            </div>
          </div>
          <div>
            <div className="mb-1 flex items-center justify-between">
              <label className="label !mb-0">参考正文</label>
              <span className="text-[9.5px] text-ink-400">
                {text ? `${fmt(text.length)} 字 · 识别到 ${splitReferenceChapters(text).length} 段` : '按「第 N 章」自动切分'}
              </span>
            </div>
            <textarea
              className="field-area min-h-[220px] font-mono text-[11px]"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="粘贴参考作品正文；有章节标题时会按章拆解，没有则按约 3000 字一段拆解。"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button onClick={() => void run()} disabled={busy} className="btn-primary !py-2 !text-[11.5px]">
              {busy ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />} {busy ? '拆解中' : '开始拆解'}
            </button>
            {text && <span className="text-[9.5px] text-ink-400">分批请求，不会把整本一次塞进模型</span>}
          </div>
          {(busy || progress.total > 0) && (
            <div className="rounded-xl bg-ink-900/[0.03] px-3 py-2.5">
              <div className="flex items-center justify-between text-[10px] text-ink-500">
                <span>进度 {progress.done}/{progress.total} 批</span>
                <span className="num">{progress.cost ? `${fmt(progress.cost, 1)} 积分` : '计费中'}</span>
              </div>
              <Progress value={progress.done} max={Math.max(1, progress.total)} className="mt-1.5" />
            </div>
          )}
          {chapters.length > 0 && busy && (
            <p className="text-[9.5px] text-ink-400">已完成 {chapters.length} 章结论，失败批次可重跑补齐。</p>
          )}
        </div>
      )}

      {mode === 'report' && !chapters.length && (
        <div>
          {pending ? (
            <p className="flex items-center gap-2 py-6 text-[11px] text-ink-500">
              <Loader2 size={12} className="animate-spin" /> 读取中
            </p>
          ) : saved && saved.length ? (
            <div className="space-y-2">
              {saved.map((s) => (
                <button
                  key={s.id}
                  onClick={() => openSaved(s.id)}
                  className="flex w-full items-start gap-3 rounded-xl bg-white/55 p-3 text-left hairline hover:bg-white"
                >
                  <BookOpen size={13} className="mt-0.5 shrink-0 text-ink-400" />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                      <span className="truncate text-[11.5px] font-medium text-ink-800">{s.title}</span>
                      <Badge tone="default" className="shrink-0 !px-1.5 !py-0.5 !text-[8.5px]">{s.totalChapters} 章</Badge>
                    </span>
                    <span className="mt-0.5 line-clamp-2 block text-[9.5px] leading-relaxed text-ink-400">{s.summary || '暂无汇总'}</span>
                    <span className="mt-1 block text-[8.5px] text-ink-300">{timeAgo(s.createdAt)}</span>
                  </span>
                  <ArrowRight size={12} className="mt-1 shrink-0 text-ink-300" />
                </button>
              ))}
            </div>
          ) : saved ? (
            <EmptyState title="还没有拆书报告" desc="切到「新建拆解」，粘贴一部参考作品开始。" />
          ) : (
            <div className="py-4">
              <button onClick={loadSaved} className="btn-secondary !py-2 !text-[11px]">
                <BookOpen size={12} /> 读取已存报告
              </button>
            </div>
          )}
        </div>
      )}

      {mode === 'report' && chapters.length > 0 && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <button onClick={reset} className="btn-secondary !py-1.5 !text-[10.5px]">
              <ChevronLeft size={11} /> 返回新建
            </button>
            <button onClick={() => setOutlineConfirm(true)} className="btn-secondary !py-1.5 !text-[10.5px]">
              <Layers size={11} /> 转成我的大纲
            </button>
            <button onClick={() => convert('setup')} disabled={pending} className="btn-secondary !py-1.5 !text-[10.5px]">
              <FileText size={11} /> 转成设定
            </button>
            {dissectionId && (
              <ConfirmButton
                className="ml-auto whitespace-nowrap text-[9.5px] text-ink-400 hover:text-seal-500"
                confirmText="确认删除？"
                title="删除拆书报告"
                desc="只删除这份拆解报告，不会影响已转换成的大纲与资产。"
                onConfirm={() =>
                  start(async () => {
                    const res = await deleteDissectionAction(work.id, dissectionId);
                    if (res.ok) {
                      toast('拆书报告已删除', 'success');
                      reset();
                    }
                  })
                }
              >
                <Trash2 size={11} /> 删除报告
              </ConfirmButton>
            )}
          </div>

          {(book.structure || book.pace || book.transferable) && (
            <div className="grid gap-2 sm:grid-cols-3">
              {[
                ['结构骨架', book.structure],
                ['节奏曲线', book.pace],
                ['可迁移写法', book.transferable],
              ]
                .filter(([, v]) => v)
                .map(([k, v]) => (
                  <div key={k as string} className="rounded-xl bg-ink-900/[0.03] p-2.5">
                    <p className="text-[9px] uppercase tracking-wide text-ink-400">{k}</p>
                    <p className="mt-1 line-clamp-3 text-[10px] leading-relaxed text-ink-600">{v}</p>
                  </div>
                ))}
            </div>
          )}

          <div className="grid gap-3 lg:grid-cols-[180px_1fr]">
            <div className="max-h-[42vh] space-y-1 overflow-y-auto pr-1">
              {chapters.map((c) => (
                <button
                  key={c.idx}
                  onClick={() => setActiveIdx(c.idx)}
                  className={cn(
                    'flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[10px]',
                    c.idx === activeIdx ? 'bg-ink-900 text-white' : 'bg-white/55 text-ink-600 hairline hover:bg-white'
                  )}
                >
                  <span className={cn('num shrink-0 text-[9px]', c.idx === activeIdx ? 'text-white/50' : 'text-ink-300')}>
                    {c.idx}
                  </span>
                  <span className="truncate">{c.title}</span>
                  {c.rhythm && (
                    <span
                      className={cn(
                        'ml-auto shrink-0 text-[8.5px]',
                        c.idx === activeIdx ? 'text-white/60' : RHYTHM_TONE[c.rhythm] || 'text-ink-400'
                      )}
                    >
                      {c.rhythm}
                    </span>
                  )}
                </button>
              ))}
            </div>

            {current && (
              <div className="min-h-[42vh] rounded-xl bg-white/55 p-3.5 hairline">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-[13px] font-semibold text-ink-900">
                    第 {current.idx} 段 · {current.title}
                  </h3>
                  {current.rhythm && <Badge tone="default">{current.rhythm}</Badge>}
                  <button
                    onClick={() => {
                      const lines = [
                        `第 ${current.idx} 段 · ${current.title}`,
                        `节奏：${current.rhythm}`,
                        `功能：${current.functions.join('、')}`,
                        `钩子：${current.hooks.join('、')}`,
                        `人物：${current.characters.join('、')}`,
                        `爽点分布：${current.highlights.join('、')}`,
                        `摘要：${current.summary}`,
                      ].join('\n');
                      navigator.clipboard?.writeText(lines);
                      toast('已复制本章拆解', 'success');
                    }}
                    className="ml-auto text-[9px] text-ink-400 hover:text-ink-800"
                  >
                    <Copy size={9} className="mr-1 inline" /> 复制
                  </button>
                </div>
                <div className="mt-2.5 space-y-2">
                  <Row label="叙事功能" items={current.functions} />
                  <Row label="钩子" items={current.hooks} />
                  <Row label="人物" items={current.characters} />
                  <Row label="爽点分布" items={current.highlights} />
                  {current.summary && <p className="text-[10px] leading-relaxed text-ink-500">{current.summary}</p>}
                </div>
                {dissectionId && (
                  <Link
                    href={`/app/works/${work.id}?tab=outline`}
                    className="mt-3 inline-flex items-center gap-1 text-[9.5px] text-ink-400 hover:text-ink-900"
                  >
                    去大纲页对照自己的章节 <ArrowRight size={9} />
                  </Link>
                )}
              </div>
            )}
          </div>
        </div>
      )}
      <ConfirmDialog
        open={outlineConfirm}
        onClose={() => setOutlineConfirm(false)}
        onConfirm={() => {
          setOutlineConfirm(false);
          convert('outline');
        }}
        title="转成我的大纲"
        desc="会在作品末尾新增 1 卷，并按拆解结论生成章节任务卡；已有章节与正文不受影响。"
        confirmText="确认新建"
      />
    </Modal>
  );
}

function Row({ label, items }: { label: string; items: string[] }) {
  if (!items?.length) return null;
  return (
    <div>
      <p className="text-[9px] uppercase tracking-wide text-ink-400">{label}</p>
      <div className="mt-1 flex flex-wrap gap-1.5">
        {items.map((t, i) => (
          <span key={i} className="chip !text-[9.5px]">{t}</span>
        ))}
      </div>
    </div>
  );
}
