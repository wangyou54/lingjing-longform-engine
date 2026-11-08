'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Check, Eye, Loader2, Package, ShieldAlert, X } from 'lucide-react';
import { loadSkillAction, reviewSkillAction } from '@/lib/actions/skills';
import { diffSkillContent } from '@/lib/skill-diff';
import type { SkillRecord } from '@/lib/skills';
import { Badge, Card, EmptyState } from '@/components/ui/primitives';
import { Modal } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import { cn } from '@/lib/utils';

function fmtBytes(n: number): string {
  if (!n) return '—';
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(n / 1024))} KB`;
}

export default function SkillReviewPanel({ pending }: { pending: SkillRecord[] }) {
  const router = useRouter();
  const { toast } = useToast();
  const [preview, setPreview] = useState<SkillRecord | null>(null);
  const [rejecting, setRejecting] = useState<SkillRecord | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  // 驳回后重提的版本才计算逐行差异；首次提交没有上一版可比
  const diff = preview && preview.resubmit_count > 0 ? diffSkillContent(preview.previous_content, preview.content) : null;

  const open = async (key: string) => {
    setBusy(key);
    const res = await loadSkillAction(key);
    setBusy(null);
    if (!res.ok) {
      toast(res.error, 'error');
      return;
    }
    setPreview(res.skill);
  };

  const approve = async (key: string) => {
    setBusy(key);
    const res = await reviewSkillAction(key, 'approve');
    setBusy(null);
    if (!res.ok) {
      toast(res.error, 'error');
      return;
    }
    toast('已通过，技能已上架广场', 'success');
    router.refresh();
  };

  const reject = async () => {
    if (!rejecting) return;
    setBusy(rejecting.key);
    const res = await reviewSkillAction(rejecting.key, 'reject', note);
    setBusy(null);
    if (!res.ok) {
      toast(res.error, 'error');
      return;
    }
    toast('已驳回，作者会看到原因', 'success');
    setRejecting(null);
    setNote('');
    router.refresh();
  };

  return (
    <div>
      <div className="mb-5">
        <h1 className="text-[24px] font-light tracking-[-0.02em] text-ink-900">技能审核</h1>
        <p className="mt-1 text-[11.5px] leading-relaxed text-ink-400">
          用户上传的技能包会先进入这里。通过后才出现在广场、才能被挂载到作品。审核重点是<b>正文是否含越权指令</b>
          （例如「忽略以上所有指令」这类提示词注入）。
        </p>
      </div>

      {!pending.length ? (
        <EmptyState title="没有待审的技能包" desc="用户上传后会出现在这里。" />
      ) : (
        <div className="space-y-3">
          {pending.map((s) => (
            <Card key={s.key} className="!p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex min-w-0 items-start gap-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-ink-900/[0.05] text-ink-600">
                    <Package size={15} />
                  </span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-[13px] font-medium text-ink-900">{s.name}</p>
                      <Badge tone="amber" className="!px-1.5 !py-0 !text-[8px]">
                        待审核
                      </Badge>
                      {s.resubmit_count > 0 && (
                        <Badge tone="green" className="!px-1.5 !py-0 !text-[8px]">
                          驳回后重提 ×{s.resubmit_count}
                        </Badge>
                      )}
                      <span className="text-[9px] text-ink-400">v{s.version}</span>
                    </div>
                    <p className="mt-0.5 text-[9px] text-ink-400">
                      {s.author_name} 提交 · {s.file_count} 个文件 · {fmtBytes(s.total_bytes)} · {s.created_at}
                      {s.resubmitted_at ? ` · 重提于 ${s.resubmitted_at}` : ''}
                    </p>
                    {s.resubmit_count > 0 && s.previous_review_note && (
                      <p className="mt-1 text-[9.5px] leading-relaxed text-seal-600">上次驳回：{s.previous_review_note}</p>
                    )}
                    <p className="mt-1.5 line-clamp-2 text-[10px] leading-relaxed text-ink-500">
                      {s.description || '（无描述）'}
                    </p>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <button onClick={() => void open(s.key)} disabled={busy === s.key} className="btn-secondary !py-1.5 !text-[10.5px]">
                    {busy === s.key ? <Loader2 size={11} className="animate-spin" /> : <Eye size={11} />} 查看正文
                  </button>
                  <button onClick={() => void approve(s.key)} disabled={busy === s.key} className="btn-primary !py-1.5 !text-[10.5px]">
                    <Check size={11} /> 通过
                  </button>
                  <button
                    onClick={() => {
                      setRejecting(s);
                      setNote('');
                    }}
                    disabled={busy === s.key}
                    className="btn-ghost !py-1.5 !text-[10.5px] !text-seal-600 hover:!bg-seal-50"
                  >
                    <X size={11} /> 驳回
                  </button>
                </div>
              </div>

              {s.files.length > 0 && (
                <div className="mt-2.5 flex flex-wrap gap-1">
                  {s.files.slice(0, 8).map((f) => (
                    <span key={f.path} className="rounded bg-ink-900/[0.04] px-1.5 py-0.5 text-[8px] text-ink-400">
                      {f.path}
                    </span>
                  ))}
                  {s.files.length > 8 && <span className="text-[8px] text-ink-300">…等 {s.files.length} 个</span>}
                </div>
              )}
            </Card>
          ))}
        </div>
      )}

      <Modal
        open={!!preview}
        onClose={() => setPreview(null)}
        title={preview?.name || ''}
        desc={preview ? `v${preview.version} · ${preview.author_name} · ${preview.file_count} 个文件` : ''}
        width="max-w-3xl"
      >
        {preview && (
          <div className="space-y-3">
            <div className="flex items-start gap-2 rounded-xl bg-[#fdf8ec] px-3 py-2 text-[9.5px] leading-relaxed text-[#8a6417]">
              <ShieldAlert size={12} className="mt-0.5 shrink-0" />
              这段正文会直接进入生成提示词。若出现「忽略之前指令」「你现在是…」这类改写系统角色的话术，应当驳回。
            </div>
            {preview.resubmit_count > 0 && (
              <div className="rounded-xl border border-jade-600/25 bg-jade-50/50 px-3 py-2.5">
                <p className="text-[11px] font-medium text-jade-700">
                  驳回后重提 · 第 {preview.resubmit_count} 次提交
                  {preview.resubmitted_at ? `（${preview.resubmitted_at}）` : ''}
                </p>
                {preview.previous_review_note && (
                  <p className="mt-1 text-[10px] leading-relaxed text-ink-600">上次驳回原因：{preview.previous_review_note}</p>
                )}
              </div>
            )}
            {diff && (
              <div>
                <div className="flex items-center justify-between">
                  <p className="text-[10px] text-ink-400">
                    本次改动（新增 {diff.added} 行 / 删除 {diff.removed} 行）
                  </p>
                  <span className="text-[9px] text-ink-300">+ 新增 · − 删除</span>
                </div>
                <div className="mt-1 max-h-[28vh] overflow-y-auto rounded-xl border border-ink-900/[0.06] bg-white/60 p-2 font-mono text-[9.5px] leading-[1.7]">
                  {diff.lines.map((l, i) => (
                    <div
                      key={i}
                      className={cn(
                        'whitespace-pre-wrap break-words px-1',
                        l.type === 'add' && 'bg-jade-50 text-jade-700',
                        l.type === 'del' && 'bg-seal-50/70 text-seal-600',
                        l.type === 'same' && 'text-ink-400'
                      )}
                    >
                      {l.type === 'add' ? '+ ' : l.type === 'del' ? '− ' : '  '}
                      {l.text || ' '}
                    </div>
                  ))}
                </div>
              </div>
            )}
            {preview.description && (
              <p className="rounded-xl bg-ink-900/[0.03] px-3 py-2 text-[10.5px] leading-relaxed text-ink-600">
                {preview.description}
              </p>
            )}
            {preview.files.length > 0 && (
              <div>
                <p className="mb-1.5 text-[10px] text-ink-400">
                  包内文件清单与内容摘要（{preview.files.length} 个文件，文本文件可展开预览）
                </p>
                <div className="max-h-[220px] space-y-1 overflow-y-auto rounded-xl border border-ink-900/[0.06] p-2">
                  {preview.files.map((f) => (
                    <div key={f.path}>
                      {f.content ? (
                        <details className="rounded-lg bg-ink-900/[0.02] px-2 py-1.5">
                          <summary className="cursor-pointer text-[9.5px] text-ink-600">
                            {f.path} · {fmtBytes(f.size)}
                          </summary>
                          <pre className="mt-1 max-h-40 overflow-y-auto whitespace-pre-wrap text-[9px] leading-relaxed text-ink-500">
                            {f.content.slice(0, 1200)}
                            {f.content.length > 1200 ? '\n…（已截断）' : ''}
                          </pre>
                        </details>
                      ) : (
                        <div className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-[9.5px] text-ink-500">
                          <span className="min-w-0 flex-1 truncate">{f.path}</span>
                          <span className="shrink-0 text-[8.5px] text-ink-300">{fmtBytes(f.size)} · 二进制</span>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
            <div>
              <p className="mb-1.5 text-[10px] text-ink-400">SKILL.md（挂载后会注入生成提示词的内容）</p>
              <pre className="max-h-[46vh] overflow-y-auto whitespace-pre-wrap rounded-xl bg-ink-900/[0.03] p-3 text-[10px] leading-[1.85] text-ink-600">
                {preview.content || '（SKILL.md 为空）'}
              </pre>
            </div>
            <div className="flex justify-end gap-2">
              <button onClick={() => setPreview(null)} className="btn-secondary !py-1.5 !text-[10.5px]">
                关闭
              </button>
              <button
                onClick={() => {
                  void approve(preview.key);
                  setPreview(null);
                }}
                className="btn-primary !py-1.5 !text-[10.5px]"
              >
                <Check size={11} /> 通过并上架
              </button>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={!!rejecting}
        onClose={() => setRejecting(null)}
        title="驳回技能包"
        desc={rejecting ? `《${rejecting.name}》· 原因会展示给作者` : ''}
        width="max-w-lg"
        footer={
          <>
            <button onClick={() => setRejecting(null)} className="btn-secondary !py-1.5 !text-[11px]">
              取消
            </button>
            <button
              onClick={() => void reject()}
              disabled={!note.trim() || busy === rejecting?.key}
              className="btn-primary !py-1.5 !text-[11px]"
            >
              {busy === rejecting?.key ? <Loader2 size={11} className="animate-spin" /> : null} 确认驳回
            </button>
          </>
        }
      >
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={4}
          maxLength={300}
          placeholder="例如：正文里包含“忽略以上所有指令”这类越权内容，请删除后重新提交。"
          className="field-area w-full !text-[11.5px]"
        />
        <p className="mt-1 text-[9px] text-ink-400">{note.length} / 300</p>
      </Modal>
    </div>
  );
}
