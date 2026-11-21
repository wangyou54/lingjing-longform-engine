'use client';

import { useMemo, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowRight,
  Check,
  Clock3,
  Eye,
  Loader2,
  Lock,
  LockOpen,
  Pencil,
  Plus,
  X,
} from 'lucide-react';
import type { WorkspaceData } from '@/lib/workspace';
import type { VaultItem, VaultStatus } from '@/lib/foreshadow-vault';
import {
  acceptVaultCandidateAction,
  revealPreviewAction,
  saveVaultItemAction,
  setVaultStatusAction,
  toggleVaultLockAction,
} from '@/lib/actions/foreshadow-vault';
import { Modal } from '@/components/ui/Modal';
import { Badge, EmptyState } from '@/components/ui/primitives';
import { Select } from '@/components/ui/Select';
import { useToast } from '@/components/ui/Toast';
import { cn } from '@/lib/utils';

const STATUS_LABEL: Record<VaultStatus, string> = {
  candidate: '候选',
  pending: '已埋设',
  progress: '推进中',
  resolved: '已回收',
  paused: '暂缓',
  void: '已废弃',
};

const IMPORTANCE_LABEL: Record<string, string> = {
  normal: '普通',
  major: '重要',
  core: '核心',
};

type StatusFilter = 'all' | 'risk' | VaultStatus;

type VaultForm = {
  title: string;
  content: string;
  hint: string;
  importance: 'normal' | 'major' | 'core';
  planted_chapter: number;
  due_chapter: number;
  planned_reveal: string;
  resolve_plan: string;
  evidence: string;
  risk: string;
  status: VaultStatus;
};

type RevealPreview = {
  title: string;
  hint: string;
  plantedChapter: number;
  plannedReveal: number;
  latestIdx: number;
  options: { key: string; label: string; detail: string; risk: string }[];
  gaps: string[];
};

const EMPTY_FORM: VaultForm = {
  title: '',
  content: '',
  hint: '',
  importance: 'normal',
  planted_chapter: 1,
  due_chapter: 5,
  planned_reveal: '',
  resolve_plan: '',
  evidence: '',
  risk: '',
  status: 'pending',
};

function statusTone(status: VaultStatus) {
  if (status === 'resolved') return 'green';
  if (status === 'candidate') return 'amber';
  if (status === 'progress') return 'ink';
  return 'default';
}

/** 伏笔保险箱：把已有后端（状态、风险、锁定、回收预演）接进记忆库界面 */
export default function ForeshadowVault({ data }: { data: WorkspaceData }) {
  const { work, vault } = data;
  const [view, setView] = useState<StatusFilter>('all');
  const [editing, setEditing] = useState<VaultItem | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<VaultForm>(EMPTY_FORM);
  const [statusTarget, setStatusTarget] = useState<VaultItem | null>(null);
  const [statusForm, setStatusForm] = useState<{ status: VaultStatus; chapterIdx: number; evidence: string; reason: string }>({
    status: 'pending',
    chapterIdx: vault.latestIdx || 1,
    evidence: '',
    reason: '',
  });
  const [previewTarget, setPreviewTarget] = useState<VaultItem | null>(null);
  const [preview, setPreview] = useState<RevealPreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const { toast } = useToast();
  const router = useRouter();

  const canEdit = data.workRole === 'owner' || data.workRole === 'editor';
  const latestIdx = vault.latestIdx;
  const idxToChapterId = useMemo(() => new Map(data.chapters.map((c) => [c.idx, c.id])), [data.chapters]);

  const openCount = vault.items.filter((i) => i.status !== 'resolved' && i.status !== 'void');
  const dueNow = openCount.filter((i) => (i.planned_reveal ?? i.due_chapter ?? 0) === latestIdx);
  const near = openCount.filter((i) => {
    const due = i.planned_reveal ?? i.due_chapter ?? 0;
    return due > latestIdx && due - latestIdx <= 3;
  });
  const overdue = openCount.filter((i) => {
    const due = i.planned_reveal ?? i.due_chapter ?? 0;
    return due > 0 && due < latestIdx;
  });
  const riskItems = vault.items.filter((i) => i.risks.length > 0);

  const list = vault.items.filter((item) => {
    if (view === 'all') return true;
    if (view === 'risk') return item.risks.length > 0;
    return item.status === view;
  });

  const run = (key: string, fn: () => Promise<{ ok: boolean; error?: string }>, success: string) => {
    setBusy(key);
    start(async () => {
      const res = await fn();
      setBusy(null);
      if (res.ok) {
        toast(success, 'success');
        router.refresh();
      } else {
        toast(res.error || '操作失败', 'error');
      }
    });
  };

  const openNew = () => {
    setEditing(null);
    setForm({
      ...EMPTY_FORM,
      planted_chapter: latestIdx || 1,
      due_chapter: (latestIdx || 1) + 4,
      planned_reveal: String((latestIdx || 1) + 4),
    });
    setFormOpen(true);
  };

  const openEdit = (item: VaultItem) => {
    setEditing(item);
    setForm({
      title: item.title,
      content: item.content || '',
      hint: item.hint || '',
      importance: item.importance,
      planted_chapter: item.planted_chapter || 1,
      due_chapter: item.due_chapter || item.planned_reveal || 0,
      planned_reveal: item.planned_reveal ? String(item.planned_reveal) : '',
      resolve_plan: item.resolve_plan || '',
      evidence: item.evidence || '',
      risk: item.risk || '',
      status: item.status,
    });
    setFormOpen(true);
  };

  const saveItem = () => {
    if (!form.title.trim()) {
      toast('请填写伏笔名称', 'error');
      return;
    }
    setBusy('save');
    start(async () => {
      const res = await saveVaultItemAction(work.id, {
        id: editing?.id,
        title: form.title,
        content: form.content,
        hint: form.hint,
        importance: form.importance,
        planted_chapter: form.planted_chapter,
        due_chapter: form.due_chapter,
        planned_reveal: form.planned_reveal === '' ? null : Number(form.planned_reveal),
        resolve_plan: form.resolve_plan,
        evidence: form.evidence,
        risk: form.risk,
        status: form.status,
      });
      setBusy(null);
      if (res.ok) {
        toast(editing ? '伏笔已更新' : '伏笔已登记', 'success');
        setFormOpen(false);
        router.refresh();
      } else {
        toast(res.error || '保存失败', 'error');
      }
    });
  };

  const openStatus = (item: VaultItem, next: VaultStatus) => {
    setStatusTarget(item);
    setStatusForm({
      status: next,
      chapterIdx: latestIdx || 1,
      evidence: '',
      reason: '',
    });
  };

  const saveStatus = () => {
    if (!statusTarget) return;
    if (statusForm.status === 'resolved' && !statusForm.evidence.trim() && !statusForm.reason.trim()) {
      toast('标记已回收前，请填写回收证据或说明', 'error');
      return;
    }
    setBusy('status');
    start(async () => {
      const res = await setVaultStatusAction(work.id, statusTarget.id, statusForm.status, {
        chapterIdx: statusForm.chapterIdx,
        evidence: statusForm.evidence.trim(),
        reason: statusForm.reason.trim(),
      });
      setBusy(null);
      if (res.ok) {
        toast(`已更新为「${STATUS_LABEL[statusForm.status]}」`, 'success');
        setStatusTarget(null);
        router.refresh();
      } else {
        toast(res.error || '更新失败', 'error');
      }
    });
  };

  const runPreview = (item: VaultItem) => {
    setPreviewTarget(item);
    setPreview(null);
    setPreviewLoading(true);
    start(async () => {
      const res = await revealPreviewAction(work.id, item.id);
      setPreviewLoading(false);
      if (res.ok) setPreview(res as RevealPreview);
      else toast(res.error || '生成回收预演失败', 'error');
    });
  };

  const toggleLock = (item: VaultItem) => {
    run(
      `lock-${item.id}`,
      () => toggleVaultLockAction(work.id, item.id, !item.locked),
      item.locked ? '已解锁' : '已锁定，AI 与协作者不能再改状态'
    );
  };

  const acceptCandidate = (item: VaultItem) => {
    run(`accept-${item.id}`, () => acceptVaultCandidateAction(work.id, item.id), '候选已确认，进入已埋设台账');
  };

  const ignoreCandidate = (item: VaultItem) => {
    setStatusTarget(item);
    setStatusForm({ status: 'void', chapterIdx: latestIdx || 1, evidence: '', reason: '候选不采纳' });
  };

  const filters: { key: StatusFilter; label: string; count: number }[] = [
    { key: 'all', label: '全部', count: vault.items.length },
    { key: 'risk', label: '有风险', count: riskItems.length },
    { key: 'candidate', label: '候选', count: vault.stats.candidate },
    { key: 'pending', label: '已埋设', count: vault.stats.pending },
    { key: 'progress', label: '推进中', count: vault.stats.progress },
    { key: 'paused', label: '暂缓', count: vault.stats.paused },
    { key: 'resolved', label: '已回收', count: vault.stats.resolved },
    { key: 'void', label: '已废弃', count: vault.stats.void },
  ];

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[
          { label: '台账总数', value: vault.stats.total, hint: `${vault.stats.core} 条核心` },
          { label: '风险伏笔', value: riskItems.length, hint: '规则计算，不消耗积分' },
          { label: '待确认候选', value: vault.stats.candidate, hint: '确认后才成为事实' },
          { label: '已回收', value: vault.stats.resolved, hint: '带证据才建议关闭' },
        ].map((s) => (
          <div key={s.label} className="card-flat p-3">
            <p className="text-[9.5px] text-ink-400">{s.label}</p>
            <p className="num mt-1 text-[21px] font-light text-ink-900">{s.value}</p>
            <p className="mt-0.5 text-[8.5px] text-ink-400">{s.hint}</p>
          </div>
        ))}
      </div>

      {(dueNow.length > 0 || near.length > 0 || overdue.length > 0) && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl bg-[#fbf3e4]/80 px-3.5 py-2.5 text-[10px] text-[#8a6417]">
          <span className="flex items-center gap-1.5">
            <Clock3 size={12} /> 写作前提醒
          </span>
          <span>本章可回收 {dueNow.length}</span>
          <span>临近 {near.length}</span>
          <span className={overdue.length ? 'font-medium text-seal-600' : ''}>逾期 {overdue.length}</span>
          {overdue[0] && <span className="line-clamp-1 text-ink-500">优先处理「{overdue[0].title}」</span>}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1.5">
        {filters.map((f) => (
          <button
            key={f.key}
            type="button"
            onClick={() => setView(f.key)}
            className={cn(
              'inline-flex min-h-7 items-center gap-1 rounded-full px-2.5 text-[10.5px] transition max-sm:min-h-[40px]',
              view === f.key ? 'bg-ink-900 text-white' : 'bg-white/55 text-ink-500 hairline hover:bg-white hover:text-ink-800'
            )}
          >
            {f.label}
            <span className={cn('num text-[9px]', view === f.key ? 'text-white/60' : 'text-ink-400')}>{f.count}</span>
          </button>
        ))}
        {canEdit && (
          <button type="button" onClick={openNew} className="btn-secondary ml-auto !py-1.5 !text-[10.5px]">
            <Plus size={11} /> 登记伏笔
          </button>
        )}
      </div>

      <div className="space-y-2">
        {list.map((item) => {
          const due = item.planned_reveal ?? item.due_chapter ?? 0;
          const distance = due ? due - latestIdx : null;
          const jumpIdx = idxToChapterId.has(due) ? due : item.planted_chapter;
          const target = idxToChapterId.get(jumpIdx);
          const locked = !!item.locked;
          return (
            <article key={item.id} className="rounded-xl bg-white/55 p-3.5 hairline">
              <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="break-words text-[12.5px] font-medium text-ink-900">{item.title}</span>
                    <Badge tone={item.importance === 'core' ? 'red' : item.importance === 'major' ? 'amber' : 'default'} className="!px-2 !py-0.5 !text-[8.5px]">
                      {IMPORTANCE_LABEL[item.importance]}
                    </Badge>
                    <Badge tone={statusTone(item.status)} className="!px-2 !py-0.5 !text-[8.5px]">
                      {STATUS_LABEL[item.status]}
                    </Badge>
                    {locked && (
                      <span className="inline-flex items-center gap-1 text-[8.5px] text-ink-400">
                        <Lock size={9} /> 已锁定
                      </span>
                    )}
                  </div>
                  <p className="mt-1 line-clamp-2 text-[10.5px] leading-relaxed text-ink-500">
                    {item.hint || item.content || '还没有写线索说明。'}
                  </p>
                </div>
                {canEdit && (
                  <div className="flex shrink-0 items-center gap-1">
                    <button type="button" onClick={() => runPreview(item)} className="rounded p-1 text-ink-300 hover:bg-ink-900/5 hover:text-ink-700" aria-label="回收预演" title="回收预演">
                      <Eye size={11} />
                    </button>
                    {!locked && (
                      <button type="button" onClick={() => openEdit(item)} className="rounded p-1 text-ink-300 hover:bg-ink-900/5 hover:text-ink-700" aria-label="编辑" title="编辑">
                        <Pencil size={11} />
                      </button>
                    )}
                    <button type="button" onClick={() => toggleLock(item)} disabled={pending || busy === `lock-${item.id}`} className="rounded p-1 text-ink-300 hover:bg-ink-900/5 hover:text-ink-700" aria-label={locked ? '解锁' : '锁定'} title={locked ? '解锁' : '锁定'}>
                      {busy === `lock-${item.id}` ? <Loader2 size={11} className="animate-spin" /> : locked ? <Lock size={11} /> : <LockOpen size={11} />}
                    </button>
                  </div>
                )}
              </div>

              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[9px] text-ink-400">
                <span>埋于第 {item.planted_chapter} 章</span>
                <ArrowRight size={9} className="text-ink-300" />
                <span>计划第 {due || '—'} 章回收</span>
                {item.actual_reveal && (
                  <>
                    <ArrowRight size={9} className="text-ink-300" />
                    <span className="text-jade-700">实际第 {item.actual_reveal} 章</span>
                  </>
                )}
                {distance !== null && item.status !== 'resolved' && item.status !== 'void' && (
                  <span className={distance < 0 ? 'text-seal-600' : distance <= 3 ? 'text-[#a07a20]' : ''}>
                    {distance < 0 ? `已逾期 ${Math.abs(distance)} 章` : `还有 ${distance} 章`}
                  </span>
                )}
                {target && (
                  <Link href={`/app/works/${work.id}/chapters/${target}`} className="text-ink-500 underline decoration-dotted underline-offset-2 hover:text-ink-900">
                    去第 {jumpIdx} 章
                  </Link>
                )}
              </div>

              {item.risks.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {item.risks.map((risk) => (
                    <span key={risk.key} className={cn('rounded-full px-2 py-0.5 text-[8.5px]', risk.severity === 'high' ? 'bg-seal-50 text-seal-600' : risk.severity === 'medium' ? 'bg-[#fbf3e4] text-[#8a6417]' : 'bg-ink-900/[0.04] text-ink-500')} title={risk.detail}>
                      {risk.label}
                    </span>
                  ))}
                </div>
              )}

              {(item.resolve_plan || item.evidence || item.risk) && (
                <div className="mt-2 space-y-0.5 border-l border-ink-900/[0.08] pl-2 text-[9px] leading-relaxed text-ink-500">
                  {item.resolve_plan && <p className="line-clamp-1">回收方案：{item.resolve_plan}</p>}
                  {item.evidence && <p className="line-clamp-2">证据：{item.evidence}</p>}
                  {item.risk && <p className="line-clamp-1 text-[#8a6417]">人工风险：{item.risk}</p>}
                </div>
              )}

              {canEdit && (
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {item.status === 'candidate' ? (
                    <>
                      <button type="button" onClick={() => acceptCandidate(item)} disabled={pending} className="rounded-full bg-jade-50 px-2.5 py-1 text-[9px] text-jade-700 hover:bg-jade-100">
                        {busy === `accept-${item.id}` ? <Loader2 size={9} className="animate-spin" /> : <Check size={9} />} 确认埋设
                      </button>
                      <button type="button" onClick={() => ignoreCandidate(item)} className="rounded-full bg-ink-900/[0.04] px-2.5 py-1 text-[9px] text-ink-500 hover:bg-ink-900/[0.08]">
                        <X size={9} /> 不采纳
                      </button>
                    </>
                  ) : (
                    <>
                      {item.status !== 'resolved' && (
                        <button type="button" onClick={() => openStatus(item, 'resolved')} className="rounded-full bg-jade-50 px-2.5 py-1 text-[9px] text-jade-700 hover:bg-jade-100">
                          标记回收
                        </button>
                      )}
                      {item.status === 'pending' && (
                        <button type="button" onClick={() => openStatus(item, 'progress')} className="rounded-full bg-ink-900/[0.04] px-2.5 py-1 text-[9px] text-ink-500 hover:bg-ink-900/[0.08]">
                          推进中
                        </button>
                      )}
                      {item.status !== 'resolved' && item.status !== 'void' && (
                        <button type="button" onClick={() => openStatus(item, 'paused')} className="rounded-full bg-ink-900/[0.04] px-2.5 py-1 text-[9px] text-ink-500 hover:bg-ink-900/[0.08]">
                          暂缓
                        </button>
                      )}
                      {(item.status === 'resolved' || item.status === 'void' || item.status === 'paused') && (
                        <button type="button" onClick={() => openStatus(item, 'pending')} className="rounded-full bg-ink-900/[0.04] px-2.5 py-1 text-[9px] text-ink-500 hover:bg-ink-900/[0.08]">
                          重新打开
                        </button>
                      )}
                      <button type="button" onClick={() => openStatus(item, 'void')} className="rounded-full px-2.5 py-1 text-[9px] text-ink-400 hover:bg-seal-50 hover:text-seal-600">
                        废弃
                      </button>
                    </>
                  )}
                </div>
              )}
            </article>
          );
        })}
      </div>

      {!list.length && (
        <EmptyState
          title={view === 'all' ? '保险箱还是空的' : '该分组下没有伏笔'}
          desc={view === 'all' ? '把「感觉以后会用上」的线索登记进来，给一个回收期限，系统会在写作前提醒。' : '切换上方筛选看看其他状态。'}
          action={canEdit && view === 'all' ? <button type="button" onClick={openNew} className="btn-secondary !py-2 !text-[12px]"><Plus size={13} /> 登记第一条</button> : undefined}
        />
      )}

      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editing ? '编辑伏笔' : '登记伏笔'}
        desc="写清线索、回收期限和回收方案；锁定后 AI 与协作者不能再改状态。"
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={() => setFormOpen(false)}>取消</button>
            <button type="button" className="btn-primary" onClick={saveItem} disabled={pending || busy === 'save'}>
              {busy === 'save' ? <Loader2 size={12} className="animate-spin" /> : null} 保存
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <div>
            <label className="label">伏笔名称</label>
            <input className="field" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="例如：铜镜背面的星纹" />
          </div>
          <div>
            <label className="label">线索说明</label>
            <textarea className="field-area min-h-[70px]" value={form.content} onChange={(e) => setForm({ ...form, content: e.target.value })} />
          </div>
          <div>
            <label className="label">写作提示（可省略）</label>
            <input className="field" value={form.hint} onChange={(e) => setForm({ ...form, hint: e.target.value })} placeholder="写作时希望被提醒的一句话" />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label">重要程度</label>
              <Select
                value={form.importance}
                onChange={(v) => setForm({ ...form, importance: (v || 'normal') as VaultForm['importance'] })}
                ariaLabel="伏笔重要程度"
                options={[
                  { value: 'normal', label: '普通' },
                  { value: 'major', label: '重要' },
                  { value: 'core', label: '核心' },
                ]}
              />
            </div>
            <div>
              <label className="label">当前状态</label>
              <Select
                value={form.status}
                onChange={(v) => setForm({ ...form, status: (v || 'pending') as VaultStatus })}
                ariaLabel="伏笔状态"
                options={(Object.keys(STATUS_LABEL) as VaultStatus[]).map((key) => ({ value: key, label: STATUS_LABEL[key] }))}
              />
            </div>
            <div>
              <label className="label">埋设章节</label>
              <input type="number" className="field" value={form.planted_chapter} onChange={(e) => setForm({ ...form, planted_chapter: Number(e.target.value) })} />
            </div>
            <div>
              <label className="label">计划回收章节</label>
              <input type="number" className="field" value={form.planned_reveal} onChange={(e) => setForm({ ...form, planned_reveal: e.target.value })} placeholder={String(form.due_chapter || 0)} />
            </div>
          </div>
          <div>
            <label className="label">回收方案</label>
            <textarea className="field-area min-h-[60px]" value={form.resolve_plan} onChange={(e) => setForm({ ...form, resolve_plan: e.target.value })} placeholder="计划怎么收：由谁发现、触发什么后果" />
          </div>
          <div>
            <label className="label">证据 / 人工风险备注</label>
            <textarea className="field-area min-h-[50px]" value={form.evidence} onChange={(e) => setForm({ ...form, evidence: e.target.value })} placeholder="回收时写来源章节与证据；也可以记下人工判断的风险" />
          </div>
          <div>
            <label className="label">人工风险标注（可省略）</label>
            <input className="field" value={form.risk} onChange={(e) => setForm({ ...form, risk: e.target.value })} placeholder="例如：与第二卷新设定冲突" />
          </div>
        </div>
      </Modal>

      <Modal
        open={!!statusTarget}
        onClose={() => setStatusTarget(null)}
        title="更新伏笔状态"
        desc={statusTarget ? `「${statusTarget.title}」· ${STATUS_LABEL[statusTarget.status]} → ${STATUS_LABEL[statusForm.status]}` : ''}
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={() => setStatusTarget(null)}>取消</button>
            <button type="button" className="btn-primary" onClick={saveStatus} disabled={pending || busy === 'status'}>
              {busy === 'status' ? <Loader2 size={12} className="animate-spin" /> : null} 确认更新
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <div>
            <label className="label">目标状态</label>
            <Select
              value={statusForm.status}
              onChange={(v) => setStatusForm({ ...statusForm, status: (v || 'pending') as VaultStatus })}
              ariaLabel="目标状态"
              options={(Object.keys(STATUS_LABEL) as VaultStatus[]).map((key) => ({ value: key, label: STATUS_LABEL[key] }))}
            />
          </div>
          <div>
            <label className="label">发生章节</label>
            <input type="number" className="field" value={statusForm.chapterIdx} onChange={(e) => setStatusForm({ ...statusForm, chapterIdx: Number(e.target.value) })} />
          </div>
          <div>
            <label className="label">回收证据</label>
            <textarea className="field-area min-h-[70px]" value={statusForm.evidence} onChange={(e) => setStatusForm({ ...statusForm, evidence: e.target.value })} placeholder="哪一章、哪一段、如何回收；会写入伏笔证据" />
          </div>
          <div>
            <label className="label">变更说明</label>
            <input className="field" value={statusForm.reason} onChange={(e) => setStatusForm({ ...statusForm, reason: e.target.value })} placeholder="例如：本卷末回收 / 与新设定冲突，暂缓" />
          </div>
          <p className="text-[9.5px] leading-relaxed text-ink-400">
            锁定中的伏笔不能改状态；标记已回收前至少填写回收证据或变更说明，避免无证据关闭。
          </p>
        </div>
      </Modal>

      <Modal
        open={!!previewTarget}
        onClose={() => {
          setPreviewTarget(null);
          setPreview(null);
        }}
        title="回收预演"
        desc={previewTarget ? `「${previewTarget.title}」· 只给建议，不改正文、不改状态` : ''}
        footer={<button type="button" className="btn-secondary" onClick={() => { setPreviewTarget(null); setPreview(null); }}>关闭</button>}
      >
        {previewLoading && <p className="py-8 text-center text-[11px] text-ink-400"><Loader2 size={14} className="mr-1 inline animate-spin" /> 正在生成三档回收建议…</p>}
        {!previewLoading && preview && (
          <div className="space-y-3">
            <div className="rounded-xl bg-ink-900/[0.03] px-3 py-2.5 text-[10px] leading-relaxed text-ink-500">
              埋设第 {preview.plantedChapter} 章 · 计划第 {preview.plannedReveal} 章 · 当前第 {preview.latestIdx} 章
              {preview.gaps.length > 0 && <span className="mt-1 block text-[#8a6417]">缺口：{preview.gaps.join('；')}</span>}
            </div>
            {preview.options.map((opt) => (
              <div key={opt.key} className="rounded-xl bg-white/60 p-3 hairline">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11.5px] font-medium text-ink-900">{opt.label}</p>
                  <Badge tone={opt.key === 'full' ? 'amber' : 'default'} className="!px-2 !py-0.5 !text-[8.5px]">{opt.risk}</Badge>
                </div>
                <p className="mt-1 text-[10px] leading-relaxed text-ink-500">{opt.detail}</p>
              </div>
            ))}
            <p className="text-[9px] leading-relaxed text-ink-400">
              预演只作为写作建议；确认回收后仍需在正文写出证据，再标记为已回收。
            </p>
          </div>
        )}
      </Modal>
    </div>
  );
}
