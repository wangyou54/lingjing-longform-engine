'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Bookmark,
  BookmarkCheck,
  Check,
  Eye,
  Loader2,
  PenLine,
  Plus,
  Send,
  Sparkles,
  Trash2,
  Users,
  Undo2,
} from 'lucide-react';
import {
  applyStyleProfileAction,
  deleteStyleProfileAction,
  publishStyleProfileAction,
  toggleFavoriteStyleAction,
  unpublishStyleProfileAction,
} from '@/lib/actions/styles';
import type { StyleProfileView } from '@/lib/styles';
import { Badge, Card, EmptyState, PageHeader } from '@/components/ui/primitives';
import { Modal, ConfirmButton } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import { ChipGroup } from '@/components/ui/ChipGroup';
import { PillNav } from '@/components/ui/PillNav';
import { Select } from '@/components/ui/Select';
import { StyleProfileDetail } from './StyleProfileDetail';

const STATUS_LABEL: Record<string, { label: string; tone: 'default' | 'amber' | 'green' | 'red' | 'ink' }> = {
  draft: { label: '草稿', tone: 'default' },
  pending: { label: '审核中', tone: 'amber' },
  published: { label: '已上架', tone: 'green' },
  rejected: { label: '已驳回', tone: 'red' },
  hidden: { label: '已下架', tone: 'red' },
};

function sourceLabel(p: StyleProfileView): string {
  const meta = p.sourceMeta as { workTitle?: string; chapterTitles?: string[]; fileName?: string };
  if (meta.workTitle) return `蒸馏自《${meta.workTitle}》`;
  if (meta.chapterTitles?.length) return `蒸馏自 ${meta.chapterTitles[0]}${meta.chapterTitles.length > 1 ? ` 等 ${meta.chapterTitles.length} 章` : ''}`;
  if (meta.fileName) return `蒸馏自文件 ${meta.fileName}`;
  if (p.sourceType === 'chapter') return '蒸馏自作品章节';
  if (p.sourceType === 'upload') return '蒸馏自上传文本';
  return '用户原创';
}

function exampleOf(p: StyleProfileView): string {
  return p.examples[0]?.quote || p.profile.summary || '（暂无示例）';
}

function tagsOf(p: StyleProfileView): string[] {
  return Array.from(new Set([...p.profile.tones, ...p.profile.rhetoric])).slice(0, 4);
}

export default function StyleMarket({
  market,
  mine,
  favorites,
  works,
  workId,
}: {
  market: StyleProfileView[];
  mine: StyleProfileView[];
  favorites: StyleProfileView[];
  works: { id: number; title: string }[];
  workId: number;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [tab, setTab] = useState<'market' | 'mine' | 'favorites'>('market');
  const [genre, setGenre] = useState('全部');
  const [tone, setTone] = useState('全部');
  const [subject, setSubject] = useState('全部');
  const [preview, setPreview] = useState<StyleProfileView | null>(null);
  const [targetWork, setTargetWork] = useState<string>(workId ? String(workId) : works[0] ? String(works[0].id) : '');
  const [busy, setBusy] = useState<number | null>(null);
  const [favSet, setFavSet] = useState<Set<number>>(() => new Set(favorites.map((p) => p.id)));

  const source = tab === 'market' ? market : tab === 'mine' ? mine : favorites;
  const genres = useMemo(() => ['全部', ...Array.from(new Set(source.flatMap((p) => p.profile.genres))).slice(0, 12)], [source]);
  const tones = useMemo(() => ['全部', ...Array.from(new Set(source.flatMap((p) => p.profile.tones))).slice(0, 12)], [source]);
  const subjects = useMemo(() => ['全部', ...Array.from(new Set(source.flatMap((p) => p.profile.subjects))).slice(0, 12)], [source]);

  const filtered = useMemo(
    () =>
      source.filter((p) => {
        if (genre !== '全部' && !p.profile.genres.includes(genre)) return false;
        if (tone !== '全部' && !p.profile.tones.includes(tone)) return false;
        if (subject !== '全部' && !p.profile.subjects.includes(subject)) return false;
        return true;
      }),
    [source, genre, tone, subject]
  );

  const apply = async (p: StyleProfileView, closeAfter = false) => {
    if (!targetWork) {
      toast('请先选择要应用的作品', 'error');
      return;
    }
    setBusy(p.id);
    const res = await applyStyleProfileAction(Number(targetWork), p.id);
    setBusy(null);
    if (!res.ok) {
      toast(res.error, 'error');
      return;
    }
    const work = works.find((w) => String(w.id) === targetWork);
    toast(`已应用到${work ? `《${work.title}》` : '作品'}，下次生成本章会带上文风画像`, 'success');
    if (closeAfter) setPreview(null);
    router.refresh();
  };

  const favorite = async (p: StyleProfileView) => {
    setBusy(p.id);
    const res = await toggleFavoriteStyleAction(p.id);
    setBusy(null);
    if (!res.ok) {
      toast(res.error, 'error');
      return;
    }
    setFavSet((prev) => {
      const next = new Set(prev);
      if (res.favorited) next.add(p.id);
      else next.delete(p.id);
      return next;
    });
    toast(res.favorited ? '已收藏' : '已取消收藏', 'success');
    router.refresh();
  };

  const publish = async (p: StyleProfileView) => {
    setBusy(p.id);
    const res = await publishStyleProfileAction(p.id);
    setBusy(null);
    if (!res.ok) {
      toast(res.error, 'error');
      return;
    }
    toast('已提交审核，管理员通过后会出现在广场', 'success');
    setPreview(null);
    router.refresh();
  };

  const unpublish = async (p: StyleProfileView) => {
    setBusy(p.id);
    const res = await unpublishStyleProfileAction(p.id);
    setBusy(null);
    if (!res.ok) {
      toast(res.error, 'error');
      return;
    }
    toast('已撤回为私有画像', 'success');
    setPreview(null);
    router.refresh();
  };

  const remove = async (p: StyleProfileView) => {
    const res = await deleteStyleProfileAction(p.id);
    if (!res.ok) {
      toast(res.error, 'error');
      return;
    }
    toast('已删除文风画像', 'success');
    router.refresh();
  };

  return (
    <div>
      <PageHeader
        eyebrow="Style gallery"
        title="文风广场"
        desc="浏览站内公开文风，或把自己蒸馏出的画像发布上来。公开内容先审后发；私有画像只有你自己可见。"
        actions={
          <Link href="/app/styles/new" className="btn-primary !py-2 !text-[12px]">
            <Sparkles size={13} /> 蒸馏一个文风
          </Link>
        }
      />

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <PillNav
          ariaLabel="文风视图"
          value={tab}
          onChange={(k) => {
            setTab(k as 'market' | 'mine' | 'favorites');
            setGenre('全部');
            setTone('全部');
            setSubject('全部');
          }}
          items={[
            { key: 'market', label: `广场 ${market.length}` },
            { key: 'mine', label: `我的文风 ${mine.length}` },
            { key: 'favorites', label: `我的收藏 ${favorites.length}` },
          ]}
        />
        {works.length > 0 && (
          <div className="flex items-center gap-2">
            <span className="text-[10.5px] text-ink-400">应用到</span>
            <Select
              ariaLabel="选择应用作品"
              value={targetWork}
              onChange={setTargetWork}
              options={works.map((w) => ({ value: String(w.id), label: w.title }))}
              className="!w-auto !min-w-[150px] !py-1.5 !text-[11px]"
              menuWidth={220}
            />
          </div>
        )}
      </div>

      <Card className="mb-5 !p-3.5">
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="w-8 shrink-0 text-[10px] text-ink-400">流派</span>
            <ChipGroup ariaLabel="按流派筛选" value={genre} onChange={setGenre} options={genres.map((g) => ({ value: g, label: g }))} />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="w-8 shrink-0 text-[10px] text-ink-400">基调</span>
            <ChipGroup ariaLabel="按基调筛选" value={tone} onChange={setTone} options={tones.map((t) => ({ value: t, label: t }))} />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="w-8 shrink-0 text-[10px] text-ink-400">题材</span>
            <Select
              ariaLabel="按题材筛选"
              value={subject}
              onChange={setSubject}
              options={subjects.map((s) => ({ value: s, label: s }))}
              className="!w-auto !min-w-[130px] !py-1.5 !text-[11px]"
              menuWidth={200}
            />
          </div>
        </div>
      </Card>

      {!filtered.length ? (
        <EmptyState
          title={tab === 'mine' ? '还没有自己的文风画像' : tab === 'favorites' ? '还没有收藏' : '这个筛选下没有文风'}
          desc={tab === 'mine' ? '从一段你认可的文字里蒸馏出第一个画像。' : '换个流派、基调或题材试试。'}
          action={
            tab === 'mine' ? (
              <Link href="/app/styles/new" className="btn-primary !py-2 !text-[11.5px]">
                <Plus size={12} /> 去蒸馏
              </Link>
            ) : undefined
          }
        />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {filtered.map((p) => {
            const st = STATUS_LABEL[p.status] ?? STATUS_LABEL.draft;
            return (
              <Card key={p.id} className="flex flex-col !p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-[13.5px] font-medium text-ink-900">{p.name}</p>
                    <p className="mt-0.5 truncate text-[9.5px] text-ink-400">{sourceLabel(p)}</p>
                  </div>
                  {tab !== 'market' && (
                    <Badge tone={st.tone} className="shrink-0 !px-1.5 !py-0 !text-[8px]">{st.label}</Badge>
                  )}
                </div>

                <p className="mt-2 line-clamp-2 text-[11px] leading-relaxed text-ink-500">{p.intro || p.profile.summary || '—'}</p>

                <div className="mt-2 flex flex-wrap gap-1">
                  {tagsOf(p).map((t) => <Badge key={t} className="!px-1.5 !py-0 !text-[8.5px]">{t}</Badge>)}
                </div>

                <p className="mt-2.5 line-clamp-2 rounded-lg bg-ink-900/[0.03] px-2.5 py-2 text-[10px] leading-relaxed text-ink-500">
                  “{exampleOf(p)}”
                </p>

                <div className="mt-2.5 flex items-center justify-between text-[9.5px] text-ink-400">
                  <span className="flex items-center gap-1"><Users size={11} /> {p.usageCount} 人使用</span>
                  <span>{p.sampleCount} 个样本</span>
                </div>

                {tab === 'mine' && p.status === 'rejected' && p.reviewNote && (
                  <p className="mt-2 rounded-lg bg-seal-50 px-2 py-1.5 text-[9.5px] text-seal-600">驳回原因：{p.reviewNote}</p>
                )}

                <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-ink-900/[0.06] pt-3">
                  <button onClick={() => setPreview(p)} className="btn-secondary !py-1.5 !text-[10.5px]">
                    <Eye size={11} /> 预览
                  </button>
                  <button onClick={() => void apply(p)} disabled={busy === p.id || !targetWork} className="btn-primary !py-1.5 !text-[10.5px]">
                    {busy === p.id ? <Loader2 size={11} className="animate-spin" /> : <Check size={11} />} 应用
                  </button>
                  <button
                    onClick={() => void favorite(p)}
                    disabled={busy === p.id}
                    className="btn-ghost !px-2 !py-1.5 !text-[10.5px]"
                    aria-label={favSet.has(p.id) ? '取消收藏' : '收藏'}
                  >
                    {favSet.has(p.id) ? <BookmarkCheck size={12} className="text-seal-500" /> : <Bookmark size={12} />}
                  </button>
                  {tab === 'mine' && (
                    <>
                      <Link href={`/app/styles/new?edit=${p.id}`} className="btn-ghost !px-2 !py-1.5 !text-[10.5px]" aria-label="编辑">
                        <PenLine size={12} />
                      </Link>
                      {(p.status === 'draft' || p.status === 'rejected' || p.status === 'hidden') && (
                        <button onClick={() => void publish(p)} disabled={busy === p.id} className="btn-ghost !px-2 !py-1.5 !text-[10.5px]" aria-label="发布到广场">
                          <Send size={12} />
                        </button>
                      )}
                      {(p.status === 'pending' || p.status === 'published') && (
                        <button onClick={() => void unpublish(p)} disabled={busy === p.id} className="btn-ghost !px-2 !py-1.5 !text-[10.5px]" aria-label="撤回">
                          <Undo2 size={12} />
                        </button>
                      )}
                      <ConfirmButton
                        className="btn-ghost !ml-auto !px-2 !py-1.5 !text-[10.5px] hover:!text-seal-600"
                        confirmText="确认删除该文风画像？"
                        onConfirm={() => void remove(p)}
                      >
                        <Trash2 size={12} />
                      </ConfirmButton>
                    </>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <Modal
        open={!!preview}
        onClose={() => setPreview(null)}
        title={preview?.name || ''}
        desc={preview ? `${sourceLabel(preview)} · ${preview.usageCount} 人使用 · ${preview.sampleCount} 个样本` : ''}
        width="max-w-3xl"
        footer={
          preview ? (
            <>
              {tab === 'mine' && (
                <Link href={`/app/styles/new?edit=${preview.id}`} className="btn-secondary !py-2 !text-[11.5px]">
                  <PenLine size={12} /> 编辑
                </Link>
              )}
              <button onClick={() => void favorite(preview)} disabled={busy === preview.id} className="btn-secondary !py-2 !text-[11.5px]">
                {favSet.has(preview.id) ? <BookmarkCheck size={12} /> : <Bookmark size={12} />} {favSet.has(preview.id) ? '取消收藏' : '收藏'}
              </button>
              {tab === 'mine' && (preview.status === 'draft' || preview.status === 'rejected' || preview.status === 'hidden') && (
                <button onClick={() => void publish(preview)} disabled={busy === preview.id} className="btn-secondary !py-2 !text-[11.5px]">
                  <Send size={12} /> 发布到广场
                </button>
              )}
              <button onClick={() => void apply(preview, true)} disabled={busy === preview.id || !targetWork} className="btn-primary !py-2 !text-[11.5px]">
                {busy === preview.id ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />} 应用到我的作品
              </button>
            </>
          ) : null
        }
      >
        {preview && (
          <div className="space-y-4">
            {preview.status !== 'published' && tab !== 'market' && (
              <p className="rounded-xl bg-ink-900/[0.04] px-3 py-2 text-[10px] text-ink-500">
                当前状态：{STATUS_LABEL[preview.status]?.label ?? preview.status}
                {preview.reviewNote ? ` · ${preview.reviewNote}` : ''}
              </p>
            )}
            <StyleProfileDetail
              profile={preview.profile}
              stats={preview.stats}
              examples={preview.examples}
              instruction={preview.instruction}
            />
          </div>
        )}
      </Modal>
    </div>
  );
}
