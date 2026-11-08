'use client';

import { useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  Check,
  FileText,
  Loader2,
  Package,
  Pencil,
  Search,
  Sparkles,
  Trash2,
  Upload,
  PackagePlus,
} from 'lucide-react';
import { deleteSkillAction, loadSkillAction, mountSkillAction, resubmitSkillAction } from '@/lib/actions/skills';
import type { SkillAvailability, SkillRecord } from '@/lib/skills';
import { Badge, Card, EmptyState } from '@/components/ui/primitives';
import { Modal, ConfirmButton } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import { ChipGroup } from '@/components/ui/ChipGroup';
import { cn } from '@/lib/utils';

const CATEGORIES = ['全部', '写作方法', '结构工具', '文风调校', '题材模板'];

const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

type UploadPhase = 'uploading' | 'verifying' | 'done' | 'error' | 'duplicate';

interface UploadState {
  phase: UploadPhase;
  progress: number;
  message: string;
  duplicate?: {
    duplicate: { key: string; name: string; version: string; status: string; source: string };
    canOverwrite: boolean;
  };
  confirmOverwrite: boolean;
}

function fmtBytes(n: number): string {
  if (!n) return '—';
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(n / 1024))} KB`;
}

export default function SkillsMarket({
  skills,
  submissions = [],
  workId,
  mounted,
  canUpload,
}: {
  skills: SkillRecord[];
  submissions?: SkillRecord[];
  workId: number;
  mounted: string[];
  canUpload: boolean;
  viewerName: string;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const uploadFileRef = useRef<File | null>(null);

  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('全部');
  const [mountSet, setMountSet] = useState<string[]>(mounted);
  const [detail, setDetail] = useState<(SkillRecord & { availability?: SkillAvailability }) | null>(null);
  const [detailLoading, setDetailLoading] = useState<string | null>(null);
  const [filePreview, setFilePreview] = useState<string | null>(null);
  const [uploadState, setUploadState] = useState<UploadState | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  // 驳回后重提：直接在原技能上编辑正文，不要求作者另传同 key 的新包
  const [editing, setEditing] = useState<SkillRecord | null>(null);
  const [editContent, setEditContent] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editBusy, setEditBusy] = useState(false);

  const ownKeys = useMemo(() => new Set(submissions.map((s) => s.key)), [submissions]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return skills.filter((s) => {
      if (category !== '全部' && s.category !== category) return false;
      if (!q) return true;
      const hay = `${s.name} ${s.key} ${s.description} ${s.tags.join(' ')}`.toLowerCase();
      return hay.includes(q);
    });
  }, [skills, query, category]);

  const hasFilter = query.trim() !== '' || category !== '全部';
  const clearFilters = () => {
    setQuery('');
    setCategory('全部');
  };

  const openDetail = async (key: string) => {
    setDetailLoading(key);
    setFilePreview(null);
    const res = await loadSkillAction(key);
    setDetailLoading(null);
    if (!res.ok) {
      toast(res.error, 'error');
      return;
    }
    setDetail({ ...res.skill, availability: res.availability });
  };

  /** 列表里的提交项只带摘要，重提前要按 key 取回完整正文 */
  const startEdit = async (key: string) => {
    setDetailLoading(key);
    const res = await loadSkillAction(key);
    setDetailLoading(null);
    if (!res.ok) {
      toast(res.error, 'error');
      return;
    }
    setEditing(res.skill);
    setEditContent(res.skill.content);
    setEditDescription(res.skill.description);
  };

  const submitResubmit = async () => {
    if (!editing || editBusy) return;
    if (!editContent.trim()) {
      toast('SKILL.md 正文不能为空', 'error');
      return;
    }
    setEditBusy(true);
    const res = await resubmitSkillAction(editing.key, {
      content: editContent,
      description: editDescription,
    });
    setEditBusy(false);
    if (!res.ok) {
      toast(res.error, 'error');
      return;
    }
    toast(`《${editing.name}》已重新提交审核（第 ${res.resubmitCount} 次重提）`, 'success');
    setEditing(null);
    setDetail(null);
    router.refresh();
  };

  const toggleMount = async (key: string) => {
    if (!workId) {
      toast('请从作品内进入广场，或先选择要挂载的作品', 'error');
      return;
    }
    const willMount = !mountSet.includes(key);
    setBusyKey(key);
    const res = await mountSkillAction(workId, key, willMount);
    setBusyKey(null);
    if (!res.ok) {
      toast(res.error, 'error');
      return;
    }
    setMountSet((prev) => (willMount ? [...prev, key] : prev.filter((k) => k !== key)));
    toast(willMount ? '已挂载，下次生成本章时会带上它的方法论' : '已取消挂载', 'success');
    router.refresh();
  };

  const startUpload = (file: File, mode: 'upload' | 'overwrite' | 'new-version' = 'upload', existingKey?: string) => {
    uploadFileRef.current = file;
    setUploadState({ phase: 'uploading', progress: 0, message: '', confirmOverwrite: false });

    const form = new FormData();
    form.append('file', file);
    form.append('mode', mode);
    if (existingKey) form.append('existingKey', existingKey);

    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/skills/upload');
    xhr.upload.onprogress = (e) => {
      if (!e.lengthComputable) return;
      setUploadState((prev) => (prev ? { ...prev, progress: Math.round((e.loaded / e.total) * 100) } : prev));
    };
    // 上传字节已完成，服务端仍在解析 zip 与校验 SKILL.md
    xhr.upload.onload = () => {
      setUploadState((prev) => (prev ? { ...prev, phase: 'verifying', progress: 100 } : prev));
    };
    xhr.onerror = () => {
      setUploadState((prev) =>
        prev ? { ...prev, phase: 'error', message: '网络中断或服务不可用，请检查网络后重试。' } : prev
      );
    };
    xhr.onload = () => {
      let data: any = {};
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        data = {};
      }
      if (xhr.status === 200 && data.ok) {
        setUploadState((prev) => (prev ? { ...prev, phase: 'done', message: data.message || '上传成功' } : prev));
        toast(data.message || '上传成功', 'success');
        router.refresh();
        return;
      }
      if (data.code === 'DUPLICATE') {
        setUploadState((prev) =>
          prev
            ? {
                ...prev,
                phase: 'duplicate',
                message: data.error || '已存在同名同版本技能包',
                duplicate: { duplicate: data.duplicate, canOverwrite: !!data.canOverwrite },
              }
            : prev
        );
        return;
      }
      setUploadState((prev) =>
        prev
          ? { ...prev, phase: 'error', message: data.error || `上传失败（HTTP ${xhr.status}），请稍后重试。` }
          : prev
      );
    };
    xhr.send(form);
  };

  const pickFile = (file: File) => {
    if (!/\.zip$/i.test(file.name)) {
      toast('只支持 .zip 技能包，请把 SKILL.md 与参考资料打包成 zip 后上传', 'error');
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      toast(`压缩包 ${(file.size / 1024 / 1024).toFixed(1)}MB，超过 4MB 上限`, 'error');
      return;
    }
    void startUpload(file);
  };

  const closeUpload = () => {
    const phase = uploadState?.phase;
    if (phase === 'uploading' || phase === 'verifying') return;
    setUploadState(null);
    if (fileRef.current) fileRef.current.value = '';
  };

  const unfinished = submissions.filter((s) => s.status !== 'published');

  const remove = async (key: string) => {
    const res = await deleteSkillAction(key);
    if (!res.ok) {
      toast(res.error, 'error');
      return;
    }
    toast('已删除技能包', 'success');
    setMountSet((prev) => prev.filter((k) => k !== key));
    router.refresh();
  };

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[24px] font-light tracking-[-0.02em] text-ink-900">技能广场</h1>
          <p className="mt-1 text-[11.5px] leading-relaxed text-ink-400">
            技能包 = 一份 SKILL.md + 参考资料。挂载后会把方法论以「专项技能约束」追加到本章生成提示词。
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1.5 rounded-full bg-white/70 px-3 py-1.5 hairline">
            <Search size={12} className="text-ink-400" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索技能名、关键词"
              className="w-40 bg-transparent text-[11px] text-ink-800 outline-none placeholder:text-ink-300"
            />
          </div>
          {canUpload && (
            <>
              <input
                ref={fileRef}
                type="file"
                accept=".zip"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) pickFile(f);
                }}
              />
              <button
                onClick={() => fileRef.current?.click()}
                disabled={uploadState?.phase === 'uploading' || uploadState?.phase === 'verifying'}
                className="btn-primary !py-2 !text-[11.5px]"
              >
                {uploadState?.phase === 'uploading' || uploadState?.phase === 'verifying' ? (
                  <Loader2 size={12} className="animate-spin" />
                ) : (
                  <Upload size={12} />
                )}{' '}
                上传技能包
              </button>
            </>
          )}
        </div>
      </div>

      {unfinished.length > 0 && (
        <Card className="mb-4 !bg-[#fdf8ec] !p-3.5">
          <p className="text-[10.5px] font-medium text-[#8a6417]">我的提交（{unfinished.length}）</p>
          <div className="mt-2 space-y-1.5">
            {unfinished.map((s) => (
              <div key={s.key} className="flex flex-wrap items-center gap-2 text-[9.5px]">
                <Badge tone={s.status === 'pending' ? 'amber' : 'red'} className="!px-1.5 !py-0 !text-[8px]">
                  {s.status === 'pending' ? '待审核' : '已驳回'}
                </Badge>
                <span className="text-ink-700">{s.name}</span>
                <span className="text-ink-400">v{s.version}</span>
                {s.status === 'pending' && s.resubmit_count > 0 && (
                  <span className="text-ink-400">已重提 {s.resubmit_count} 次</span>
                )}
                <button onClick={() => void openDetail(s.key)} className="text-ink-500 underline decoration-dotted hover:text-ink-900">
                  查看
                </button>
                {s.status === 'rejected' && (
                  <button
                    onClick={() => void startEdit(s.key)}
                    disabled={detailLoading === s.key}
                    className="inline-flex items-center gap-1 rounded-full bg-[#8a6417]/10 px-2 py-0.5 text-[8.5px] text-[#8a6417] hover:bg-[#8a6417]/20 disabled:opacity-60"
                  >
                    {detailLoading === s.key ? <Loader2 size={9} className="animate-spin" /> : <Pencil size={9} />}
                    修改后重提
                  </button>
                )}
                {s.review_note && <span className="text-[#8a6417]">原因：{s.review_note}</span>}
              </div>
            ))}
          </div>
          <p className="mt-2 text-[8.5px] leading-relaxed text-[#8a6417]/80">
            审核通过后才会出现在下面的广场里。被驳回的直接点「修改后重提」，在原技能上改完正文即可，不用重新上传压缩包。
          </p>
        </Card>
      )}

      <div className="mb-4 flex flex-wrap items-center gap-1.5">
        <ChipGroup
          ariaLabel="技能分类筛选"
          value={category}
          onChange={setCategory}
          options={CATEGORIES.map((c) => ({ value: c, label: c }))}
        />
        <span className="ml-1 text-[10px] text-ink-400">
          共 {filtered.length} 个{workId ? ` · 已挂载 ${mountSet.length} 个` : ''}
        </span>
        {hasFilter && (
          <button onClick={clearFilters} className="text-[10px] text-ink-500 underline decoration-dotted hover:text-ink-900">
            清空筛选
          </button>
        )}
      </div>

      {!filtered.length &&
        (hasFilter ? (
          <EmptyState
            title="没有匹配的技能包"
            desc={`当前${query.trim() ? `关键词「${query.trim()}」` : ''}${
              query.trim() && category !== '全部' ? ' + ' : ''
            }${category !== '全部' ? `分类「${category}」` : ''} 没有命中，清空筛选后再试。`}
            action={
              <button onClick={clearFilters} className="btn-secondary !py-1.5 !text-[11px]">
                清空筛选
              </button>
            }
          />
        ) : (
          <EmptyState
            title="技能广场还是空的"
            desc="上传一个 zip 技能包（根目录或第一层子目录里要有 SKILL.md），审核通过后就会出现在这里。"
          />
        ))}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {filtered.map((s) => {
          const isMounted = mountSet.includes(s.key);
          const busy = busyKey === s.key;
          return (
            <Card key={s.key} className={cn('!p-4 transition', isMounted && '!bg-jade-50/40')}>
              <div className="flex items-start justify-between gap-2">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-ink-900/[0.05] text-ink-600">
                  {s.source === 'builtin' ? <Sparkles size={14} /> : <Package size={14} />}
                </span>
                <div className="flex items-center gap-1">
                  {s.source === 'builtin' ? (
                    <Badge tone="default" className="!px-1.5 !py-0 !text-[8px]">
                      内置
                    </Badge>
                  ) : (
                    <Badge tone="green" className="!px-1.5 !py-0 !text-[8px]">
                      上传
                    </Badge>
                  )}
                  {isMounted && (
                    <Badge tone="green" className="!px-1.5 !py-0 !text-[8px]">
                      已挂载
                    </Badge>
                  )}
                </div>
              </div>

              <p className="mt-2.5 text-[12.5px] font-medium text-ink-900">{s.name}</p>
              <p className="mt-0.5 text-[8.5px] text-ink-400">
                v{s.version} · {s.author_name}
                {s.file_count ? ` · ${s.file_count} 个文件` : ''}
                {s.total_bytes ? ` · ${fmtBytes(s.total_bytes)}` : ''}
              </p>
              <p className="mt-1.5 line-clamp-2 text-[10px] leading-relaxed text-ink-500">
                {s.description || '（暂无描述）'}
              </p>
              {s.tags.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1">
                  {s.tags.slice(0, 3).map((t) => (
                    <span key={t} className="rounded bg-ink-900/[0.04] px-1.5 py-0.5 text-[8px] text-ink-400">
                      {t}
                    </span>
                  ))}
                </div>
              )}

              <div className="mt-3 flex items-center gap-2 border-t border-ink-900/[0.05] pt-2.5">
                <button onClick={() => openDetail(s.key)} className="text-[9.5px] text-ink-500 hover:text-ink-900">
                  {detailLoading === s.key ? '读取中…' : '查看详情'}
                </button>
                <span className="text-[8.5px] text-ink-300">{s.usage_count ? `用过 ${s.usage_count} 次` : ''}</span>
                <div className="ml-auto flex items-center gap-1.5">
                  {s.source === 'upload' && (
                    <ConfirmButton
                      onConfirm={() => void remove(s.key)}
                      confirmText="确认删除？"
                      className="rounded p-1 text-ink-300 hover:text-seal-500"
                    >
                      <Trash2 size={11} />
                    </ConfirmButton>
                  )}
                  <button
                    onClick={() => void toggleMount(s.key)}
                    disabled={busy}
                    className={cn(
                      'rounded-full px-2.5 py-1 text-[9px] transition',
                      isMounted
                        ? 'bg-white/80 text-ink-500 hairline hover:text-seal-500'
                        : 'bg-ink-900 text-white hover:bg-ink-800'
                    )}
                  >
                    {busy ? <Loader2 size={9} className="animate-spin" /> : isMounted ? '取消挂载' : '挂载'}
                  </button>
                </div>
              </div>
            </Card>
          );
        })}
      </div>

      <Modal
        open={!!detail}
        onClose={() => setDetail(null)}
        title={detail?.name || ''}
        desc={detail ? `v${detail.version} · ${detail.author_name} · ${detail.file_count} 个文件` : ''}
        width="max-w-3xl"
      >
        {detail && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              {detail.tags.map((t) => (
                <span key={t} className="rounded bg-ink-900/[0.05] px-2 py-0.5 text-[9px] text-ink-500">
                  {t}
                </span>
              ))}
              <button
                onClick={() => {
                  void toggleMount(detail.key);
                  setDetail(null);
                }}
                disabled={!workId}
                className="btn-primary ml-auto !py-1.5 !text-[10.5px]"
              >
                <Check size={11} /> {mountSet.includes(detail.key) ? '取消挂载' : '挂载到作品'}
              </button>
            </div>

            {detail.description && (
              <p className="rounded-xl bg-ink-900/[0.03] px-3 py-2 text-[10.5px] leading-relaxed text-ink-600">
                {detail.description}
              </p>
            )}

            {detail.status === 'rejected' && ownKeys.has(detail.key) && (
              <div className="rounded-xl border border-seal-500/30 bg-seal-500/[0.06] px-3 py-2.5">
                <p className="flex items-center gap-1 text-[11px] font-medium text-seal-600">
                  <AlertTriangle size={11} /> 已驳回，可直接在原技能上修改后重提
                </p>
                {detail.review_note && (
                  <p className="mt-1 text-[10.5px] leading-relaxed text-ink-600">驳回原因：{detail.review_note}</p>
                )}
                <p className="mt-1 text-[9.5px] leading-relaxed text-ink-400">
                  改完正文提交后会重新进入待审队列，上一版正文与这条驳回原因会保留给审核端核对，不需要重新上传压缩包。
                </p>
                <button
                  onClick={() => {
                    setEditing(detail);
                    setEditContent(detail.content);
                    setEditDescription(detail.description);
                  }}
                  className="mt-2 inline-flex items-center gap-1 rounded-full bg-seal-500/10 px-2.5 py-1 text-[10px] text-seal-600 hover:bg-seal-500/20"
                >
                  <Pencil size={10} /> 修改后重提
                </button>
              </div>
            )}

            {detail.availability && (
              <div
                className={cn(
                  'rounded-xl border px-3 py-2.5',
                  detail.availability.available ? 'border-jade-600/20 bg-jade-50/40' : 'border-[#c79a3a]/35 bg-[#fdf7e7]'
                )}
              >
                <p className={cn('text-[11px] font-medium', detail.availability.available ? 'text-jade-700' : 'text-[#8a6417]')}>
                  可用性自检 · {detail.availability.available ? '挂载后可生效' : '当前不可生效'}
                </p>
                <div className="mt-1.5 space-y-1 text-[11px] leading-relaxed text-ink-600">
                  <p>
                    注入正文：{detail.availability.sourceChars} 字，实际注入 {detail.availability.injectedChars} 字
                    {detail.availability.truncated ? '（已截断）' : ''}；单条上限 {detail.availability.perSkillLimit} 字，整章总上限{' '}
                    {detail.availability.totalLimit} 字。
                  </p>
                  <p>
                    包内文件：共 {detail.files.length} 个，已解析出文本 {detail.availability.readableFiles} 个，仅记录大小{' '}
                    {detail.availability.binaryFiles} 个。{detail.files.length > 0 ? '点击下方文件名可核对读取结果。' : ''}
                  </p>
                  <p>
                    适用模型：全部已启用且已定价的文本模型（{detail.availability.modelStats.usable} 个
                    {detail.availability.textModels.length > 0
                      ? `：${detail.availability.textModels.slice(0, 4).map((m) => m.label).join('、')}${
                          detail.availability.textModels.length > 4 ? ' 等' : ''
                        }`
                      : ''}
                    ）。技能以提示词注入实现，不依赖工具调用；图像模型不参与文本生成，不支持技能。
                  </p>
                  {detail.availability.blockers.map((b) => (
                    <p key={b} className="text-seal-500">
                      {b}
                    </p>
                  ))}
                </div>
              </div>
            )}

            {detail.files.length > 0 && (
              <div>
                <p className="mb-1.5 flex items-center gap-1.5 text-[10px] text-ink-400">
                  <PackagePlus size={11} /> 包内文件（{detail.files.length}）· 点击核对读取结果
                </p>
                <div className="max-h-[160px] overflow-y-auto rounded-xl border border-ink-900/[0.06]">
                  {detail.files.map((f) => {
                    const text = typeof f.content === 'string' ? f.content : '';
                    const active = filePreview === f.path;
                    return (
                      <button
                        type="button"
                        key={f.path}
                        onClick={() => setFilePreview(active ? null : f.path)}
                        className={cn(
                          'flex w-full items-center gap-2 border-b border-ink-900/[0.04] px-2.5 py-1.5 text-left last:border-0 hover:bg-white/70',
                          active && 'bg-white/80'
                        )}
                      >
                        <FileText size={10} className="shrink-0 text-ink-300" />
                        <span className="min-w-0 flex-1 truncate text-[11px] text-ink-600">{f.path}</span>
                        <span className={cn('shrink-0 text-[10px]', text ? 'text-jade-600' : 'text-ink-300')}>
                          {text ? `可读 ${text.length} 字` : '无文本'}
                        </span>
                        <span className="shrink-0 text-[10px] text-ink-300">{fmtBytes(f.size)}</span>
                      </button>
                    );
                  })}
                </div>
                {filePreview &&
                  (() => {
                    const f = detail.files.find((x) => x.path === filePreview);
                    if (!f) return null;
                    const text = typeof f.content === 'string' ? f.content : '';
                    return (
                      <div className="mt-1.5 rounded-xl border border-ink-900/[0.06] bg-white/60 p-2.5">
                        <p className="text-[11px] text-ink-600">
                          读取自检：{f.path} ·{' '}
                          {text ? `已读到 ${text.length} 字` : '未读到文本内容（二进制或超出解析限制）'}
                        </p>
                        {text && (
                          <pre className="mt-1.5 max-h-[140px] overflow-y-auto whitespace-pre-wrap rounded-lg bg-ink-900/[0.03] p-2 text-[11px] leading-[1.8] text-ink-600">
                            {text.slice(0, 600)}
                            {text.length > 600 ? '…' : ''}
                          </pre>
                        )}
                      </div>
                    );
                  })()}
              </div>
            )}

            <div>
              <p className="mb-1.5 text-[10px] text-ink-400">SKILL.md（挂载后注入生成提示词的内容）</p>
              <pre className="max-h-[42vh] overflow-y-auto whitespace-pre-wrap rounded-xl bg-ink-900/[0.03] p-3 text-[10px] leading-[1.85] text-ink-600">
                {detail.content}
              </pre>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={!!uploadState}
        onClose={closeUpload}
        title="上传技能包"
        desc={uploadFileRef.current?.name || ''}
        width="max-w-lg"
      >
        {uploadState && (
          <div className="space-y-3">
            {uploadState.phase === 'uploading' && (
              <div>
                <p className="flex items-center gap-2 text-[12px] text-ink-700">
                  <Loader2 size={13} className="animate-spin text-ink-400" /> 上传中 {uploadState.progress}%
                </p>
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-ink-900/[0.07]">
                  <div className="h-full bg-ink-900 transition-all" style={{ width: `${uploadState.progress}%` }} />
                </div>
              </div>
            )}

            {uploadState.phase === 'verifying' && (
              <div className="flex items-start gap-2 rounded-xl bg-ink-900/[0.03] px-3 py-2.5">
                <Loader2 size={13} className="mt-0.5 shrink-0 animate-spin text-ink-400" />
                <div>
                  <p className="text-[11.5px] text-ink-700">解析与校验中…</p>
                  <p className="mt-0.5 text-[9.5px] leading-relaxed text-ink-400">
                    正在检查 zip 结构、路径安全、文件数量与大小、SKILL.md 清单字段，请稍候。
                  </p>
                </div>
              </div>
            )}

            {uploadState.phase === 'done' && (
              <div className="flex items-start gap-2 rounded-xl bg-jade-50/60 px-3 py-2.5">
                <Check size={13} className="mt-0.5 shrink-0 text-jade-600" />
                <p className="text-[11.5px] leading-relaxed text-ink-700">{uploadState.message}</p>
              </div>
            )}

            {uploadState.phase === 'error' && (
              <div className="flex items-start gap-2 rounded-xl bg-seal-50/70 px-3 py-2.5">
                <AlertTriangle size={13} className="mt-0.5 shrink-0 text-seal-600" />
                <p className="text-[11.5px] leading-relaxed text-ink-700">{uploadState.message}</p>
              </div>
            )}

            {uploadState.phase === 'duplicate' && uploadState.duplicate && (
              <div className="space-y-2.5">
                <div className="flex items-start gap-2 rounded-xl bg-[#fdf8ec] px-3 py-2.5">
                  <AlertTriangle size={13} className="mt-0.5 shrink-0 text-[#8a6417]" />
                  <p className="text-[11px] leading-relaxed text-[#8a6417]">{uploadState.message}</p>
                </div>
                <p className="text-[10px] leading-relaxed text-ink-400">
                  现有：{uploadState.duplicate.duplicate.name} v{uploadState.duplicate.duplicate.version}（
                  {uploadState.duplicate.duplicate.status === 'published' ? '已上架' : '待审核/未上架'}）
                </p>
                {uploadState.confirmOverwrite ? (
                  <div className="rounded-xl border border-seal-200 bg-seal-50/40 px-3 py-2.5">
                    <p className="text-[11px] leading-relaxed text-seal-700">
                      覆盖会替换现有技能包的全部文件与 SKILL.md，并重新进入待审核；已挂载它的作品会看到新版本内容。
                    </p>
                    <p className="mt-1 text-[10px] text-seal-600">确定覆盖 v{uploadState.duplicate.duplicate.version}？</p>
                    <div className="mt-2 flex justify-end gap-2">
                      <button
                        onClick={() => setUploadState((prev) => (prev ? { ...prev, confirmOverwrite: false } : prev))}
                        className="btn-secondary !py-1.5 !text-[10.5px]"
                      >
                        返回
                      </button>
                      <button
                        onClick={() => {
                          const f = uploadFileRef.current;
                          if (f) startUpload(f, 'overwrite', uploadState.duplicate!.duplicate.key);
                        }}
                        className="btn-primary !py-1.5 !text-[10.5px]"
                      >
                        确认覆盖
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap justify-end gap-2">
                    {uploadState.duplicate.canOverwrite ? (
                      <button
                        onClick={() => setUploadState((prev) => (prev ? { ...prev, confirmOverwrite: true } : prev))}
                        className="btn-secondary !py-1.5 !text-[10.5px]"
                      >
                        覆盖现有
                      </button>
                    ) : (
                      <span className="mr-auto self-center text-[9.5px] text-ink-400">
                        同名同版本不是你上传的，无法覆盖，可改用新版本。
                      </span>
                    )}
                    <button
                      onClick={() => {
                        const f = uploadFileRef.current;
                        if (f) startUpload(f, 'new-version', uploadState.duplicate!.duplicate.key);
                      }}
                      className="btn-primary !py-1.5 !text-[10.5px]"
                    >
                      作为新版本提交
                    </button>
                    <button onClick={closeUpload} className="btn-ghost !py-1.5 !text-[10.5px]">
                      取消
                    </button>
                  </div>
                )}
              </div>
            )}

            {(uploadState.phase === 'done' || uploadState.phase === 'error') && (
              <div className="flex justify-end gap-2">
                {uploadState.phase === 'error' && uploadFileRef.current && (
                  <button
                    onClick={() => {
                      const f = uploadFileRef.current;
                      if (f) startUpload(f);
                    }}
                    className="btn-secondary !py-1.5 !text-[10.5px]"
                  >
                    重试
                  </button>
                )}
                <button onClick={closeUpload} className="btn-primary !py-1.5 !text-[10.5px]">
                  关闭
                </button>
              </div>
            )}
          </div>
        )}
      </Modal>

      <Modal
        open={!!editing}
        onClose={() => {
          if (!editBusy) setEditing(null);
        }}
        title="修改并重新提交"
        desc={
          editing
            ? `《${editing.name}》v${editing.version} · 在原技能上修改，提交后重新进入待审队列${
                editing.resubmit_count > 0 ? `（第 ${editing.resubmit_count + 1} 次提交）` : ''
              }`
            : undefined
        }
        width="max-w-3xl"
        footer={
          <div className="flex items-center justify-end gap-2">
            <button onClick={() => setEditing(null)} disabled={editBusy} className="btn-secondary !py-1.5 !text-[10.5px]">
              取消
            </button>
            <button
              onClick={() => void submitResubmit()}
              disabled={editBusy || !editContent.trim()}
              className="btn-primary !py-1.5 !text-[10.5px]"
            >
              {editBusy ? <Loader2 size={11} className="animate-spin" /> : <Pencil size={11} />} 重新提交审核
            </button>
          </div>
        }
      >
        {editing && (
          <div className="space-y-3">
            {editing.review_note && (
              <div className="rounded-xl border border-seal-500/30 bg-seal-500/[0.06] px-3 py-2.5">
                <p className="text-[11px] font-medium text-seal-600">驳回原因</p>
                <p className="mt-1 text-[10.5px] leading-relaxed text-ink-600">{editing.review_note}</p>
              </div>
            )}
            <div>
              <label className="text-[10.5px] text-ink-500">一句话描述（广场卡片上显示）</label>
              <input
                value={editDescription}
                onChange={(e) => setEditDescription(e.target.value)}
                maxLength={600}
                placeholder="例如：按角色说话习惯逐句标注偏移"
                className="mt-1 w-full rounded-xl bg-white/80 px-3 py-2 text-[11.5px] text-ink-800 outline-none hairline placeholder:text-ink-300"
              />
            </div>
            <div>
              <div className="flex items-center justify-between">
                <label className="text-[10.5px] text-ink-500">SKILL.md 正文（挂载后注入生成提示词的内容）</label>
                <span className="text-[9.5px] text-ink-400">{editContent.trim().length} / 20000 字</span>
              </div>
              <textarea
                value={editContent}
                onChange={(e) => setEditContent(e.target.value)}
                maxLength={20000}
                rows={13}
                spellCheck={false}
                className="mt-1 w-full resize-y rounded-xl bg-white/80 px-3 py-2 font-mono text-[11px] leading-relaxed text-ink-800 outline-none hairline"
              />
              <p className="mt-1 text-[9.5px] leading-relaxed text-ink-400">
                生成时单条技能最多注入 2000 字，建议把最关键的约束放在正文前部；提交后审核端会看到与驳回版本的逐行差异。
              </p>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
