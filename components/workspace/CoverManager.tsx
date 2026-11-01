'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Image as ImageIcon, Loader2, Sparkles, Trash2, Upload } from 'lucide-react';
import { clearCoverAction, genCoverImageAction, genCoverPromptAction } from '@/lib/actions/cover';
import { Modal } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import { cn, coverStyle } from '@/lib/utils';

/**
 * 封面管理：AI 生成（先出画面描述、可改、再出图）/ 本地上传 / 移除。
 *
 * 分两步是刻意的：图像生成按次收费，先让作者看到并修改描述再花钱，
 * 比"点了就烧一次额度、不满意再烧一次"更合理。
 */
export default function CoverManager({
  work,
  canEdit,
}: {
  work: { id: number; title: string; genre: string; cover_style: string; cover_url?: string | null };
  canEdit: boolean;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);

  const [current, setCurrent] = useState<string | null>(work.cover_url || null);
  const [open, setOpen] = useState(false);
  const [extra, setExtra] = useState('');
  const [promptText, setPromptText] = useState('');
  const [promptModel, setPromptModel] = useState('');
  const [busy, setBusy] = useState<'prompt' | 'image' | 'upload' | 'clear' | null>(null);

  const c = coverStyle(work.cover_style);

  const makePrompt = async () => {
    setBusy('prompt');
    const res = await genCoverPromptAction(work.id, extra);
    setBusy(null);
    if (!res.ok) {
      toast(res.error, 'error');
      return;
    }
    setPromptText(res.promptText);
    setPromptModel(res.model);
    toast(`画面描述已生成 · ${res.cost} 积分，可先修改再出图`, 'success');
  };

  const makeImage = async () => {
    if (!promptText.trim()) {
      toast('先生成或填写画面描述', 'error');
      return;
    }
    setBusy('image');
    const res = await genCoverImageAction(work.id, promptText);
    setBusy(null);
    if (!res.ok) {
      toast(res.error, 'error');
      return;
    }
    setCurrent(res.url);
    setOpen(false);
    toast(`封面已生成 · ${res.cost} 积分（${res.model}）`, 'success');
    router.refresh();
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

  return (
    <div>
      <div
        className={cn(
          'relative mx-auto aspect-[3/4.2] w-[190px] overflow-hidden rounded-[7px] shadow-lift',
          current && '!p-0'
        )}
        style={{ background: `linear-gradient(155deg, ${c.from}, ${c.to})` }}
      >
        {current ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={current} alt={`${work.title} 封面`} className="h-full w-full object-cover" />
        ) : (
          <div className="flex h-full flex-col justify-between p-3.5" style={{ color: c.ink }}>
            <span className="text-[7.5px] uppercase tracking-[0.22em]" style={{ opacity: 0.55 }}>
              {work.genre}
            </span>
            <div>
              <p className="font-serif text-[17px] font-medium leading-[1.35] tracking-[0.04em]">{work.title}</p>
              <span className="mt-2.5 block h-[3px] w-7 rounded-full" style={{ background: c.accent, opacity: 0.85 }} />
            </div>
            <span className="text-[7px]" style={{ opacity: 0.45 }}>
              主题封面 · {c.name}
            </span>
          </div>
        )}
      </div>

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
        <button
          onClick={() => {
            setPromptText('');
            setPromptModel('');
            setExtra('');
            setOpen(true);
          }}
          disabled={!canEdit || busy !== null}
          className="btn-primary w-full !py-2 !text-[11px]"
        >
          {busy === 'image' ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />} AI 生成封面
        </button>
        <div className="flex gap-1.5">
          <button
            onClick={() => fileRef.current?.click()}
            disabled={!canEdit || busy !== null}
            className="btn-secondary flex-1 !py-1.5 !text-[10.5px]"
          >
            {busy === 'upload' ? <Loader2 size={11} className="animate-spin" /> : <Upload size={11} />} 上传
          </button>
          {current && (
            <button
              onClick={() => void clear()}
              disabled={!canEdit || busy !== null}
              className="btn-ghost !py-1.5 !text-[10.5px] !text-seal-600 hover:!bg-seal-50"
            >
              {busy === 'clear' ? <Loader2 size={11} className="animate-spin" /> : <Trash2 size={11} />} 移除
            </button>
          )}
        </div>
        <p className="text-center text-[8.5px] leading-relaxed text-ink-400">
          比例 2:3（1024×1536），主流阅读器与平台通用
        </p>
      </div>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="AI 生成封面"
        desc="先按作品内容生成画面描述，你可以修改，确认后再出图。"
        width="max-w-2xl"
        footer={
          <>
            <button onClick={() => setOpen(false)} className="btn-secondary !py-1.5 !text-[11px]">
              取消
            </button>
            <button
              onClick={() => void makeImage()}
              disabled={busy !== null || !promptText.trim()}
              className="btn-primary !py-1.5 !text-[11px]"
            >
              {busy === 'image' ? <Loader2 size={11} className="animate-spin" /> : <ImageIcon size={11} />} 用这段描述出图
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <div>
            <label className="label">补充要求（可选）</label>
            <input
              value={extra}
              onChange={(e) => setExtra(e.target.value)}
              placeholder="例如：主角是女的、要出现一把断剑、雨夜不要白天"
              className="field !text-[11.5px]"
            />
          </div>

          <button onClick={() => void makePrompt()} disabled={busy !== null} className="btn-secondary w-full !py-2 !text-[11.5px]">
            {busy === 'prompt' ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}{' '}
            {promptText ? '重新生成画面描述' : '生成画面描述'}
          </button>

          <div>
            <div className="mb-1 flex items-center justify-between">
              <label className="label !mb-0">画面描述（可直接修改）</label>
              {promptModel && <span className="text-[8.5px] text-ink-400">{promptModel}</span>}
            </div>
            <textarea
              value={promptText}
              onChange={(e) => setPromptText(e.target.value)}
              rows={7}
              placeholder="点上面的按钮，AI 会根据书名、题材、梗概与人物卡写一段可绘图的描述。"
              className="field-area w-full !text-[11.5px]"
            />
            <p className="mt-1 text-[8.5px] leading-relaxed text-ink-400">
              描述越具体越好：主体、服饰、环境、光线、色调、画风。生成后按 2:3 竖版出图，上方留白用于加书名。
            </p>
          </div>
        </div>
      </Modal>
    </div>
  );
}
