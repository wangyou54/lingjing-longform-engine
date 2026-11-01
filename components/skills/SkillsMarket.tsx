'use client';

import { useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Check,
  FileText,
  Loader2,
  Package,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
  PackagePlus,
} from 'lucide-react';
import { deleteSkillAction, loadSkillAction, mountSkillAction } from '@/lib/actions/skills';
import type { SkillRecord } from '@/lib/skills';
import { Badge, Card, EmptyState } from '@/components/ui/primitives';
import { Modal, ConfirmButton } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import { cn } from '@/lib/utils';

const CATEGORIES = ['全部', '写作方法', '结构工具', '文风调校', '题材模板'];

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

  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('全部');
  const [mountSet, setMountSet] = useState<string[]>(mounted);
  const [detail, setDetail] = useState<SkillRecord | null>(null);
  const [detailLoading, setDetailLoading] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return skills.filter((s) => {
      if (category !== '全部' && s.category !== category) return false;
      if (!q) return true;
      const hay = `${s.name} ${s.key} ${s.description} ${s.tags.join(' ')}`.toLowerCase();
      return hay.includes(q);
    });
  }, [skills, query, category]);

  const openDetail = async (key: string) => {
    setDetailLoading(key);
    const res = await loadSkillAction(key);
    setDetailLoading(null);
    if (!res.ok) {
      toast(res.error, 'error');
      return;
    }
    setDetail(res.skill);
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

  const upload = async (file: File) => {
    setUploading(true);
    try {
      const form = new FormData();
      form.append('file', file);
      const res = await fetch('/api/skills/upload', { method: 'POST', body: form });
      const data = await res.json().catch(() => ({ ok: false, error: '返回格式异常' }));
      if (!res.ok || !data.ok) {
        toast(data.error || '上传失败', 'error');
        return;
      }
      if (data.status === 'pending') {
        toast(`《${data.name}》已提交审核：${data.fileCount} 个文件。管理员通过后会出现在广场。`, 'success');
      } else {
        toast(`已收录《${data.name}》：${data.fileCount} 个文件，${fmtBytes(data.totalBytes)}`, 'success');
      }
      router.refresh();
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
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
                  if (f) void upload(f);
                }}
              />
              <button
                onClick={() => fileRef.current?.click()}
                disabled={uploading}
                className="btn-primary !py-2 !text-[11.5px]"
              >
                {uploading ? <Loader2 size={12} className="animate-spin" /> : <Upload size={12} />} 上传技能包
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
                <button onClick={() => void openDetail(s.key)} className="text-ink-500 underline decoration-dotted hover:text-ink-900">
                  查看
                </button>
                {s.review_note && <span className="text-[#8a6417]">原因：{s.review_note}</span>}
              </div>
            ))}
          </div>
          <p className="mt-2 text-[8.5px] leading-relaxed text-[#8a6417]/80">
            审核通过后才会出现在下面的广场里。被驳回的可以修改后重新上传。
          </p>
        </Card>
      )}

      <div className="mb-4 flex flex-wrap items-center gap-1.5">
        {CATEGORIES.map((c) => (
          <button
            key={c}
            onClick={() => setCategory(c)}
            className={cn(
              'rounded-full px-3 py-1 text-[10.5px] transition hairline',
              category === c ? 'bg-ink-900 text-white' : 'bg-white/55 text-ink-500 hover:bg-white'
            )}
          >
            {c}
          </button>
        ))}
        <span className="ml-1 text-[10px] text-ink-400">
          共 {filtered.length} 个{workId ? ` · 已挂载 ${mountSet.length} 个` : ''}
        </span>
      </div>

      {!filtered.length && (
        <EmptyState
          title="没有匹配的技能包"
          desc="换个关键词，或上传一个 zip（根目录或第一层子目录里要有 SKILL.md）。"
        />
      )}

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

            {detail.files.length > 0 && (
              <div>
                <p className="mb-1.5 flex items-center gap-1.5 text-[10px] text-ink-400">
                  <PackagePlus size={11} /> 包内文件（{detail.files.length}）
                </p>
                <div className="max-h-[160px] overflow-y-auto rounded-xl border border-ink-900/[0.06]">
                  {detail.files.map((f) => (
                    <div
                      key={f.path}
                      className="flex items-center gap-2 border-b border-ink-900/[0.04] px-2.5 py-1.5 last:border-0"
                    >
                      <FileText size={10} className="shrink-0 text-ink-300" />
                      <span className="min-w-0 flex-1 truncate text-[9.5px] text-ink-600">{f.path}</span>
                      <span className="shrink-0 text-[8.5px] text-ink-300">{fmtBytes(f.size)}</span>
                    </div>
                  ))}
                </div>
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
    </div>
  );
}
