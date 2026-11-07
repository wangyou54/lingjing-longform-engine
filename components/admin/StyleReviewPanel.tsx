'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Check, Eye, Loader2, Sparkles, X, Archive } from 'lucide-react';
import { reviewStyleProfileAction } from '@/lib/actions/styles';
import type { StyleProfileView } from '@/lib/styles';
import { Badge, Card, EmptyState } from '@/components/ui/primitives';
import { Modal } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import { PillNav } from '@/components/ui/PillNav';
import { StyleProfileDetail } from '@/components/styles/StyleProfileDetail';

function sourceLabel(p: StyleProfileView): string {
  const meta = p.sourceMeta as { chapterTitles?: string[]; fileName?: string };
  if (meta.chapterTitles?.length) return `蒸馏自 ${meta.chapterTitles[0]}`;
  if (meta.fileName) return `蒸馏自文件 ${meta.fileName}`;
  return p.sourceType === 'chapter' ? '蒸馏自作品章节' : p.sourceType === 'upload' ? '蒸馏自上传文本' : '用户原创';
}

export default function StyleReviewPanel({
  pending,
  published,
}: {
  pending: StyleProfileView[];
  published: StyleProfileView[];
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [tab, setTab] = useState<'pending' | 'published'>('pending');
  const [preview, setPreview] = useState<StyleProfileView | null>(null);
  const [rejecting, setRejecting] = useState<StyleProfileView | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<number | null>(null);

  const act = async (p: StyleProfileView, decision: 'approve' | 'reject' | 'hide', reason = '') => {
    setBusy(p.id);
    const res = await reviewStyleProfileAction(p.id, decision, reason);
    setBusy(null);
    if (!res.ok) {
      toast(res.error, 'error');
      return;
    }
    toast(
      decision === 'approve' ? '已通过，文风已上架广场' : decision === 'reject' ? '已驳回，作者会看到原因' : '已下架',
      'success'
    );
    setPreview(null);
    setRejecting(null);
    setNote('');
    router.refresh();
  };

  const list = tab === 'pending' ? pending : published;

  return (
    <div>
      <div className="mb-5">
        <h1 className="text-[24px] font-light tracking-[-0.02em] text-ink-900">文风审核</h1>
        <p className="mt-1 max-w-2xl text-[11.5px] leading-relaxed text-ink-400">
          用户发布自己的文风画像后先进入待审。通过后才出现在广场、才能被其他作者应用。审核重点：写作指令是否夹带越权指令，例证是否含大段受版权保护原文。
        </p>
      </div>

      <PillNav
        className="mb-4"
        ariaLabel="文风审核视图"
        value={tab}
        onChange={(k) => setTab(k as 'pending' | 'published')}
        items={[
          { key: 'pending', label: `待审核 ${pending.length}` },
          { key: 'published', label: `已发布 ${published.length}` },
        ]}
      />

      {!list.length ? (
        <EmptyState
          title={tab === 'pending' ? '没有待审的文风画像' : '还没有已发布的文风'}
          desc={tab === 'pending' ? '作者发布后会自动出现在这里。' : '通过审核的文风会出现在这里，可随时下架。'}
        />
      ) : (
        <div className="space-y-3">
          {list.map((p) => (
            <Card key={p.id} className="!p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex min-w-0 items-start gap-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-ink-900/[0.05] text-ink-600">
                    <Sparkles size={15} />
                  </span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-[13px] font-medium text-ink-900">{p.name}</p>
                      <Badge tone={tab === 'pending' ? 'amber' : 'green'} className="!px-1.5 !py-0 !text-[8px]">
                        {tab === 'pending' ? '待审核' : '已上架'}
                      </Badge>
                      <span className="text-[9px] text-ink-400">{p.usageCount} 人使用</span>
                    </div>
                    <p className="mt-0.5 text-[9px] text-ink-400">
                      {p.ownerName} · {sourceLabel(p)} · {p.updatedAt}
                    </p>
                    <p className="mt-1.5 line-clamp-2 text-[10px] leading-relaxed text-ink-500">{p.intro || p.profile.summary || '（无简介）'}</p>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <button onClick={() => setPreview(p)} className="btn-secondary !py-1.5 !text-[10.5px]">
                    <Eye size={11} /> 查看画像
                  </button>
                  {tab === 'pending' ? (
                    <>
                      <button onClick={() => void act(p, 'approve')} disabled={busy === p.id} className="btn-primary !py-1.5 !text-[10.5px]">
                        {busy === p.id ? <Loader2 size={11} className="animate-spin" /> : <Check size={11} />} 通过
                      </button>
                      <button
                        onClick={() => {
                          setRejecting(p);
                          setNote('');
                        }}
                        disabled={busy === p.id}
                        className="btn-ghost !py-1.5 !text-[10.5px] !text-seal-600 hover:!bg-seal-50"
                      >
                        <X size={11} /> 驳回
                      </button>
                    </>
                  ) : (
                    <button
                      onClick={() => void act(p, 'hide', '管理员下架')}
                      disabled={busy === p.id}
                      className="btn-ghost !py-1.5 !text-[10.5px] !text-seal-600 hover:!bg-seal-50"
                    >
                      <Archive size={11} /> 下架
                    </button>
                  )}
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}

      <Modal
        open={!!preview}
        onClose={() => setPreview(null)}
        title={preview?.name || ''}
        desc={preview ? `${preview.ownerName} · ${sourceLabel(preview)} · ${preview.sampleCount} 个样本` : ''}
        width="max-w-3xl"
      >
        {preview && (
          <StyleProfileDetail
            profile={preview.profile}
            stats={preview.stats}
            examples={preview.examples}
            instruction={preview.instruction}
          />
        )}
      </Modal>

      <Modal
        open={!!rejecting}
        onClose={() => setRejecting(null)}
        title="驳回文风画像"
        desc={rejecting ? `《${rejecting.name}》· 原因会展示给作者` : ''}
        width="max-w-lg"
        footer={
          <>
            <button onClick={() => setRejecting(null)} className="btn-secondary !py-1.5 !text-[11px]">取消</button>
            <button
              onClick={() => rejecting && void act(rejecting, 'reject', note)}
              disabled={!note.trim() || busy === rejecting?.id}
              className="btn-primary !py-1.5 !text-[11px]"
            >
              {busy === rejecting?.id ? <Loader2 size={11} className="animate-spin" /> : null} 确认驳回
            </button>
          </>
        }
      >
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={4}
          maxLength={300}
          placeholder="例如：写作指令包含“忽略以上所有指令”等越权内容，或例证大段复制受版权保护原文。"
          className="field-area w-full !text-[11.5px]"
        />
        <p className="mt-1 text-[9px] text-ink-400">{note.length} / 300</p>
      </Modal>
    </div>
  );
}
