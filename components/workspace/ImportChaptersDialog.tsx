'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertTriangle, FileUp, Loader2, Upload } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { Select } from '@/components/ui/Select';
import { useToast } from '@/components/ui/Toast';
import { cn, fmt } from '@/lib/utils';

interface PreviewChapter {
  index: number;
  title: string;
  words: number;
  excerpt: string;
}

/**
 * TXT / Word 批量建章。
 * 先解析成预览（标题 + 字数 + 首句），用户勾选并确认后才写入；
 * 提交时重新上传同一个文件，避免把整本书正文再经浏览器回传一次。
 */
export default function ImportChaptersDialog({
  workId,
  volumes,
  defaultVolumeId,
  canEdit,
}: {
  workId: number;
  volumes: { id: number; idx: number; title: string }[];
  defaultVolumeId?: number;
  canEdit: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [pattern, setPattern] = useState('');
  const [preview, setPreview] = useState<PreviewChapter[]>([]);
  const [ignoredChars, setIgnoredChars] = useState(0);
  const [totalWords, setTotalWords] = useState(0);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [volumeId, setVolumeId] = useState(String(defaultVolumeId || volumes[0]?.id || ''));
  const [savePattern, setSavePattern] = useState(true);
  const [busy, setBusy] = useState<'preview' | 'commit' | null>(null);
  const [error, setError] = useState('');
  const { toast } = useToast();
  const router = useRouter();

  const reset = () => {
    setFile(null);
    setPattern('');
    setPreview([]);
    setSelected(new Set());
    setError('');
    setIgnoredChars(0);
    setTotalWords(0);
  };

  const post = async (mode: 'preview' | 'commit') => {
    if (!file) {
      setError('请先选择 .txt 或 .docx 文件');
      return;
    }
    setBusy(mode);
    setError('');
    try {
      const form = new FormData();
      form.set('workId', String(workId));
      form.set('mode', mode);
      form.set('file', file);
      form.set('pattern', pattern);
      if (mode === 'commit') {
        form.set('volumeId', volumeId);
        form.set('indices', [...selected].sort((a, b) => a - b).join(','));
        form.set('savePattern', savePattern ? '1' : '0');
      }
      const res = await fetch('/api/import/chapters', { method: 'POST', body: form });
      const data = await res.json().catch(() => ({ ok: false, error: '服务端返回无法解析' }));
      if (!res.ok || !data.ok) throw new Error(data.error || '导入失败');

      if (mode === 'preview') {
        setPreview(data.chapters);
        setSelected(new Set(data.chapters.map((c: PreviewChapter) => c.index)));
        setIgnoredChars(data.ignoredChars || 0);
        setTotalWords(data.totalWords || 0);
        setPattern(data.pattern || '');
        if (!volumeId) setVolumeId(String(data.volumeId || volumes[0]?.id || ''));
      } else {
        toast(`已导入 ${data.created} 章（第 ${data.firstIdx}—${data.lastIdx} 章）`, 'success');
        setOpen(false);
        reset();
        router.refresh();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : '导入失败');
    } finally {
      setBusy(null);
    }
  };

  const toggle = (index: number) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  };

  if (!canEdit) return null;

  return (
    <>
      <button onClick={() => setOpen(true)} className="btn-secondary !py-2 !text-[12px]">
        <Upload size={13} /> 导入 TXT / Word
      </button>
      <Modal
        open={open}
        onClose={() => {
          if (busy) return;
          setOpen(false);
          reset();
        }}
        title="批量建章"
        desc="从 .txt / .docx 按章节标题切分，先预览识别结果，勾选确认后才写入；只新增章节，不改动已有正文。"
        width="max-w-3xl"
        footer={
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] text-ink-400">写入到</span>
              <Select
                className="!w-auto !py-1.5 !text-[11px]"
                value={volumeId}
                onChange={setVolumeId}
                menuWidth={200}
                ariaLabel="目标分卷"
                options={volumes.map((v) => ({ value: String(v.id), label: `第 ${v.idx} 卷 · ${v.title}` }))}
              />
              <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-ink-500">
                <input type="checkbox" checked={savePattern} onChange={(e) => setSavePattern(e.target.checked)} />
                保存切分规则
              </label>
            </div>
            <div className="flex gap-2">
              <button className="btn-secondary" onClick={() => { setOpen(false); reset(); }} disabled={!!busy}>
                取消
              </button>
              <button className="btn-primary" onClick={() => post('commit')} disabled={!!busy || !preview.length || !selected.size}>
                {busy === 'commit' ? <Loader2 size={12} className="animate-spin" /> : <FileUp size={12} />} 确认导入 {selected.size} 章
              </button>
            </div>
          </div>
        }
      >
        <div className="space-y-3">
          <div className="rounded-xl bg-white/55 p-3 hairline">
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="file"
                accept=".txt,.docx"
                onChange={(e) => {
                  setFile(e.target.files?.[0] || null);
                  setPreview([]);
                  setSelected(new Set());
                  setError('');
                }}
                className="min-w-0 flex-1 text-[11px] text-ink-600 file:mr-2 file:rounded-full file:border-0 file:bg-ink-900 file:px-3 file:py-1.5 file:text-[11px] file:text-white"
              />
              <button onClick={() => post('preview')} disabled={!!busy || !file} className="btn-secondary !py-2 !text-[11px]">
                {busy === 'preview' ? <Loader2 size={11} className="animate-spin" /> : null} 解析预览
              </button>
            </div>
            <div className="mt-2">
              <label className="label">章节标题切分规则（正则，留空使用已保存规则）</label>
              <input
                className="field !py-1.5 !text-[11px]"
                value={pattern}
                onChange={(e) => setPattern(e.target.value)}
                placeholder="默认匹配「第X章 / 第X回 / Chapter N」"
                spellCheck={false}
              />
              <p className="mt-1 text-[11px] leading-relaxed text-ink-400">
                标题行到下一个标题行之间即为正文；规则可保存，下次打开自动带入。
              </p>
            </div>
            {file && (
              <p className="mt-2 text-[11px] text-ink-400">
                已选择：{file.name}（{file.size < 1024 * 1024 ? `${(file.size / 1024).toFixed(1)} KB` : `${(file.size / 1024 / 1024).toFixed(2)} MB`}）
              </p>
            )}
            {error && (
              <p className="mt-2 flex items-start gap-1.5 rounded-lg bg-seal-50 px-2.5 py-2 text-[11px] leading-relaxed text-seal-600">
                <AlertTriangle size={11} className="mt-0.5 shrink-0" /> {error}
              </p>
            )}
          </div>

          {preview.length > 0 && (
            <div className="rounded-xl bg-white/55 hairline">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink-900/[0.06] px-3 py-2">
                <div className="flex items-center gap-2 text-[11px] text-ink-500">
                  <label className="flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={selected.size === preview.length}
                      onChange={(e) => setSelected(e.target.checked ? new Set(preview.map((c) => c.index)) : new Set())}
                    />
                    全选
                  </label>
                  <span>共识别 {preview.length} 章 · {fmt(totalWords)} 字</span>
                </div>
                <span className="text-[11px] text-ink-400">已选 {selected.size} 章</span>
              </div>
              {ignoredChars > 0 && (
                <p className="border-b border-ink-900/[0.06] px-3 py-2 text-[11px] leading-relaxed text-ink-400">
                  第一个章节标题之前有 {fmt(ignoredChars)} 字未纳入（通常是前言 / 版权说明）。如需保留，请调整切分规则。
                </p>
              )}
              <div className="max-h-[46vh] overflow-y-auto">
                {preview.map((ch) => {
                  const checked = selected.has(ch.index);
                  return (
                    <label
                      key={ch.index}
                      className={cn(
                        'flex cursor-pointer items-start gap-2 border-b border-ink-900/[0.04] px-3 py-2 last:border-0',
                        checked ? 'bg-white/70' : 'opacity-55'
                      )}
                    >
                      <input type="checkbox" className="mt-0.5" checked={checked} onChange={() => toggle(ch.index)} />
                      <span className="num mt-0.5 w-6 shrink-0 text-[11px] text-ink-300">{ch.index + 1}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[11px] font-medium text-ink-800" title={ch.title}>
                          {ch.title}
                        </span>
                        <span className="mt-0.5 block truncate text-[11px] text-ink-400" title={ch.excerpt}>
                          {ch.excerpt || '（本章无正文）'}
                        </span>
                      </span>
                      <span className={cn('num shrink-0 text-[11px]', ch.words ? 'text-ink-500' : 'text-seal-500')}>
                        {fmt(ch.words)} 字
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </Modal>
    </>
  );
}
