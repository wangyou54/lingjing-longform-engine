'use client';

import { useState, useTransition } from 'react';
import { ChipGroup } from '@/components/ui/ChipGroup';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Users,
  ShieldCheck,
  Clock3,
  GitBranch,
  Plus,
  Trash2,
  Pencil,
  Loader2,
  AlertTriangle,
  ChevronRight,
  History,
  Check,
  X,
  RefreshCw,
  ScanSearch,
  Activity,
  MapPin,
} from 'lucide-react';
import type { WorkspaceData } from '@/lib/workspace';
import type { Foreshadowing } from '@/lib/types';
import { appendCharacterState } from '@/lib/actions/prep';
import { addTimelineEntry, deleteTimelineEntry, saveForeshadowing, setForeshadowingStatus, deleteForeshadowing, acceptMemoryCandidate, ignoreMemoryCandidate, runMemoryExtractionAction } from '@/lib/actions/memory';
import { Modal, ConfirmButton } from '@/components/ui/Modal';
import { Badge, Card, EmptyState, SectionHeading } from '@/components/ui/primitives';
import CharacterArcTimeline from '@/components/workspace/CharacterArcTimeline';
import ForeshadowVault from '@/components/workspace/ForeshadowVault';
import { useToast } from '@/components/ui/Toast';
import { cn, fmt, parseJSON, timeAgo } from '@/lib/utils';

const DOMAINS = [
  { key: 'characters', label: '人物档案', icon: Users },
  { key: 'arcs', label: '人物弧线', icon: Activity },
  { key: 'rules', label: '世界规则', icon: ShieldCheck },
  { key: 'entities', label: '地点与物品', icon: MapPin },
  { key: 'timeline', label: '时间线', icon: Clock3 },
  { key: 'foreshadowing', label: '伏笔保险箱', icon: GitBranch },
] as const;

export default function MemoryTab({ data }: { data: WorkspaceData }) {
  const { work, characters, rules, timeline, foreshadowings, summaries, characterStates, memoryPreview, memoryCandidates, conflicts } = data;
  const [tab, setTab] = useState<(typeof DOMAINS)[number]['key']>('characters');
  const [busyId, setBusyId] = useState<number | null>(null);
  const [pending, start] = useTransition();
  const { toast } = useToast();
  const router = useRouter();
  const canEdit = data.workRole === 'owner' || data.workRole === 'editor';
  const latestIdx = Math.max(0, ...data.chapters.map((c) => c.idx));
  const overdue = foreshadowings.filter((f) => f.status === 'pending' && f.due_chapter <= latestIdx);
  const staleRules = rules.filter((r) => r.rule_type === 'fixed' && r.referenced === 0);
  const noState = characters.filter((c) => !c.current_state);
  const unconfirmed = data.chapters.filter((c) => c.has_body && !summaries.some((s) => s.chapter_id === c.id && s.confirmed === 1));

  const handleCandidate = (id: number, action: 'accept' | 'ignore') => {
    setBusyId(id);
    start(async () => {
      const res = action === 'accept' ? await acceptMemoryCandidate(work.id, id) : await ignoreMemoryCandidate(work.id, id);
      setBusyId(null);
      if (res.ok) {
        toast(action === 'accept' ? '已写入记忆库' : '已忽略该候选', 'success');
        router.refresh();
      } else toast(res.error || '操作失败', 'error');
    });
  };

  const rerunExtraction = () =>
    start(async () => {
      const res = await runMemoryExtractionAction(work.id);
      if (res.ok) {
        toast(`已重新扫描章节，新增 ${res.total ?? 0} 条候选`, 'success');
        router.refresh();
      } else toast(res.error || '抽取失败', 'error');
    });

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
      <div>
        <Card className="mb-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-ink-900 text-white">
                  <ScanSearch size={13} />
                </span>
                <h3 className="text-[13px] font-semibold text-ink-900">自动抽取与冲突检测</h3>
              </div>
              <p className="mt-1.5 text-[10px] leading-relaxed text-ink-400">
                章节定稿并确认摘要后，人物状态、地点/物品与伏笔会自动回写；正文抽取的额外候选仍需在这里逐条确认。
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Badge tone={memoryCandidates.length ? 'amber' : 'default'} className="!text-[9px]">
                {memoryCandidates.length} 条待确认
              </Badge>
              <Badge tone={conflicts.length ? 'red' : 'green'} className="!text-[9px]">
                {conflicts.length ? `${conflicts.length} 项冲突` : '无冲突'}
              </Badge>
              {canEdit && (
                <button onClick={rerunExtraction} disabled={pending} className="btn-ghost !py-1.5 !text-[10px]">
                  {pending ? <Loader2 size={10} className="animate-spin" /> : <RefreshCw size={10} />} 重新扫描
                </button>
              )}
            </div>
          </div>

          {memoryCandidates.length > 0 && (
            <div className="mt-3 space-y-1.5">
              {memoryCandidates.slice(0, 6).map((candidate) => (
                <div key={candidate.id} className="flex flex-wrap items-start gap-2 rounded-xl bg-white/60 px-3 py-2.5 hairline">
                  <Badge
                    tone={candidate.kind === 'character' ? 'ink' : candidate.kind === 'rule' ? 'green' : 'amber'}
                    className="!px-2 !py-0.5 !text-[8.5px]"
                  >
                    {candidate.kind === 'character' ? '人物' : candidate.kind === 'rule' ? '规则' : '伏笔'}
                  </Badge>
                  <div className="min-w-0 flex-1">
                    <p className="text-[10.5px] font-medium text-ink-800">{candidate.name}</p>
                    <p className="mt-0.5 line-clamp-2 text-[9.5px] leading-relaxed text-ink-500">{candidate.content}</p>
                    <p className="mt-1 text-[8.5px] text-ink-400">
                      {candidate.chapter_idx ? `来自第 ${candidate.chapter_idx} 章 · ` : ''}
                      {timeAgo(candidate.created_at)}
                    </p>
                  </div>
                  {canEdit && (
                    <div className="flex shrink-0 gap-1">
                      <button
                        onClick={() => handleCandidate(candidate.id, 'accept')}
                        disabled={pending}
                        className="flex items-center gap-1 rounded-full bg-ink-900 px-2.5 py-1 text-[9px] text-white transition hover:bg-ink-800 disabled:opacity-50"
                      >
                        {busyId === candidate.id && pending ? <Loader2 size={9} className="animate-spin" /> : <Check size={9} />} 采纳
                      </button>
                      <button
                        onClick={() => handleCandidate(candidate.id, 'ignore')}
                        disabled={pending}
                        className="flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[9px] text-ink-500 hairline transition hover:text-ink-800 disabled:opacity-50"
                      >
                        <X size={9} /> 忽略
                      </button>
                    </div>
                  )}
                </div>
              ))}
              {memoryCandidates.length > 6 && (
                <p className="text-[9px] text-ink-400">还有 {memoryCandidates.length - 6} 条待确认，处理完当前条目后会继续显示。</p>
              )}
            </div>
          )}

          {conflicts.length > 0 && (
            <div className="mt-3 space-y-1.5 border-t border-ink-900/[0.06] pt-3">
              <p className="text-[9px] uppercase tracking-[0.14em] text-ink-400">冲突检测</p>
              {conflicts.slice(0, 4).map((conflict) => (
                <div key={conflict.id} className="rounded-xl bg-seal-50/50 px-3 py-2.5 hairline">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <AlertTriangle size={10} className={conflict.severity === 'red' ? 'text-seal-500' : 'text-[#b08b3e]'} />
                    <span className="text-[10px] font-medium text-ink-800">{conflict.title}</span>
                    <Badge tone={conflict.severity === 'red' ? 'red' : 'amber'} className="!px-1.5 !py-0 !text-[8px]">
                      {conflict.type}
                    </Badge>
                  </div>
                  <p className="mt-1 text-[9px] leading-relaxed text-ink-500">{conflict.detail}</p>
                  <div className="mt-1.5 grid gap-1 text-[8.5px] leading-relaxed text-ink-500 sm:grid-cols-2">
                    <p className="rounded-lg bg-white/70 px-2 py-1.5">A · {conflict.evidenceA}</p>
                    <p className="rounded-lg bg-white/70 px-2 py-1.5">B · {conflict.evidenceB}</p>
                  </div>
                  <p className="mt-1.5 text-[8.5px] leading-relaxed text-[#8a6417]">建议 · {conflict.suggestion}</p>
                </div>
              ))}
            </div>
          )}

          {!memoryCandidates.length && !conflicts.length && (
            <p className="mt-3 rounded-xl border border-dashed border-ink-900/10 px-3 py-4 text-center text-[10px] text-ink-400">
              暂无新的抽取候选，也没有发现规则或人物状态冲突。定稿并确认摘要后会自动再更新一次。
            </p>
          )}
        </Card>

        <div className="mb-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-6">
          {DOMAINS.map((d) => {
            const count =
              d.key === 'characters'
                ? characters.length
                : d.key === 'arcs'
                ? characterStates.length
                : d.key === 'rules'
                ? rules.length
                : d.key === 'entities'
                ? data.entities.length
                : d.key === 'timeline'
                ? timeline.length
                : foreshadowings.length;
            return (
              <button
                key={d.key}
                onClick={() => setTab(d.key)}
                className={cn(
                  'rounded-2xl p-3.5 text-left transition',
                  tab === d.key ? 'bg-ink-900 text-white shadow-md' : 'card-flat bg-white/55 text-ink-600 hover:bg-white/80'
                )}
              >
                <div className="flex items-center justify-between">
                  <d.icon size={15} strokeWidth={1.8} className={tab === d.key ? 'text-white/70' : 'text-ink-400'} />
                  <span className={cn('num text-[16px] font-light', tab === d.key ? 'text-white' : 'text-ink-900')}>{count}</span>
                </div>
                <p className={cn('mt-2 text-[11px] font-medium', tab === d.key ? 'text-white' : 'text-ink-700')}>{d.label}</p>
                <p className={cn('mt-0.5 text-[11px]', tab === d.key ? 'text-white/50' : 'text-ink-400')}>
                  {d.key === 'characters'
                    ? '实时状态与历史'
                    : d.key === 'arcs'
                    ? '按章节回看变化'
                    : d.key === 'rules'
                    ? '已定死 / 留白'
                    : d.key === 'entities'
                    ? '定稿自动更新'
                    : d.key === 'timeline'
                    ? '按章节追加'
                    : '候选 / 风险 / 回收'}
                </p>
              </button>
            );
          })}
        </div>

        {tab === 'characters' && <CharacterArchive data={data} />}
        {tab === 'arcs' && <CharacterArcTimeline data={data} />}
        {tab === 'rules' && <RulesArchive data={data} />}
        {tab === 'entities' && <EntitiesArchive data={data} />}
        {tab === 'timeline' && <TimelineArchive data={data} />}
        {tab === 'foreshadowing' && <ForeshadowArchive data={data} />}
      </div>

      <aside className="space-y-4">
        <Card>
          <div className="flex items-center justify-between">
            <h3 className="section-title">按需检索</h3>
            <span className="h-1.5 w-1.5 rounded-full bg-jade-400" />
          </div>
          <p className="mt-1 text-[10px] text-ink-400">
            下一章：{memoryPreview.chapter ? `第 ${memoryPreview.chapter.idx} 章《${memoryPreview.chapter.title}》` : '未选择'}
          </p>
          <div className="mt-3 space-y-1.5">
            {[
              ['出场人物', `${memoryPreview.characters.length} 张卡`, memoryPreview.characters.join('、') || '—'],
              ['规则与力量', `${memoryPreview.rules} 条`, '已按本章关联度筛选'],
              ['临近伏笔', `${memoryPreview.foreshadowings.length} 条`, memoryPreview.foreshadowings.map((f) => f.title).join('、') || '—'],
              ['近三章摘要', `${memoryPreview.summaries} 条`, '只带已确认的摘要'],
            ].map(([label, count, hint]) => (
              <div key={label as string} className="rounded-lg bg-white/55 px-2.5 py-2 hairline">
                <div className="flex items-center justify-between text-[10px]">
                  <span className="text-ink-600">{label}</span>
                  <span className="text-ink-400">{count}</span>
                </div>
                <p className="mt-0.5 truncate text-[8.5px] text-ink-400">{hint}</p>
              </div>
            ))}
          </div>
          <div className="mt-3 rounded-xl bg-ink-900 p-3 text-white">
            <div className="flex items-center justify-between text-[9px] text-white/45">
              <span>上下文预算</span>
              <span className="num">{fmt(memoryPreview.stats.tokens)} tokens</span>
            </div>
            <div className="mt-2 h-1 overflow-hidden rounded-full bg-white/15">
              <div className="h-full rounded-full bg-white/60" style={{ width: `${Math.min(96, Math.round(memoryPreview.stats.tokens / 200))}%` }} />
            </div>
            <p className="mt-2 text-[8.5px] leading-relaxed text-white/45">省略：{memoryPreview.stats.omitted.join('；') || '无'}</p>
          </div>
          <Link href={`/app/works/${work.id}?tab=write`} className="btn-secondary mt-3 w-full !py-2 !text-[11px]">
            去写作台验证召回 <ChevronRight size={12} />
          </Link>
        </Card>

        <Card>
          <SectionHeading title="记忆库核对" desc="卷末做一次全量清理，避免过期信息污染上下文。" />
          <div className="space-y-2">
            {[
              ['超期未收伏笔', overdue.length, overdue.length > 0],
              ['未被引用的规则', staleRules.length, false],
              ['角色缺少当前状态', noState.length, noState.length > 0],
              ['未确认摘要的章节', unconfirmed.length, unconfirmed.length > 0],
            ].map(([label, count, warn]) => (
              <div key={label as string} className="flex items-center justify-between text-[11px]">
                <span className={cn(warn ? 'text-seal-600' : 'text-ink-500')}>{label}</span>
                <span className={cn('num', warn ? 'text-seal-600' : 'text-ink-700')}>{count}</span>
              </div>
            ))}
          </div>
          {(overdue.length > 0 || unconfirmed.length > 0) && (
            <div className="mt-3 flex gap-2 rounded-xl bg-seal-50/60 p-2.5 text-[9.5px] leading-relaxed text-seal-600">
              <AlertTriangle size={12} className="mt-0.5 shrink-0" />
              <p>优先处理红色项：{overdue.length ? `回收或作废「${overdue[0].title}」` : ''}{unconfirmed.length ? `；确认第 ${unconfirmed[0].idx} 章摘要` : ''}。</p>
            </div>
          )}
          {overdue.length === 0 && unconfirmed.length === 0 && (
            <p className="mt-3 text-[10px] text-jade-600">当前记忆库没有阻断性问题。</p>
          )}
        </Card>

        <Card>
          <h3 className="section-title">摘要回写记录</h3>
          <div className="mt-2.5 space-y-1.5">
            {summaries.slice(-5).reverse().map((s) => (
              <div key={s.id} className="flex items-center gap-2 rounded-lg bg-white/50 px-2.5 py-2 text-[10px] hairline">
                <span className={cn('h-1.5 w-1.5 rounded-full', s.confirmed ? 'bg-jade-500' : 'bg-[#c9a14a]')} />
                <span className="min-w-0 flex-1 truncate text-ink-600">第 {s.chapter_idx} 章 · {s.core_event}</span>
                <span className="text-[8.5px] text-ink-400">{s.confirmed ? '已确认' : '待审'}</span>
              </div>
            ))}
            {!summaries.length && <p className="text-[10px] text-ink-400">还没有摘要。每章定稿后会自动生成并等待确认。</p>}
          </div>
        </Card>
      </aside>
    </div>
  );
}

function CharacterArchive({ data }: { data: WorkspaceData }) {
  const { work, characters, characterStates } = data;
  const [editing, setEditing] = useState<any>(null);
  const [state, setState] = useState('');
  const [pending, start] = useTransition();
  const { toast } = useToast();
  const router = useRouter();

  return (
    <Card>
      <SectionHeading
        title="人物档案"
        desc="状态变化自动追加而不覆盖历史。每个角色都能回看到它在哪一章变成现在这样。"
        action={<Link href={`/app/works/${work.id}?tab=prep`} className="btn-secondary !py-2 !text-[12px]">编辑人物卡</Link>}
      />
      <div className="space-y-2.5">
        {characters.map((c) => {
          const p = parseJSON<Record<string, string>>(c.profile, {});
          const history = characterStates.filter((s) => s.character_id === c.id).slice(0, 4);
          return (
            <div key={c.id} className="rounded-xl bg-white/55 p-3.5 hairline">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-8 w-8 items-center justify-center rounded-full bg-ink-900 text-[11px] font-medium text-white">{c.name.slice(0, 1)}</span>
                  <div>
                    <div className="flex items-center gap-1.5">
                      <p className="text-[12.5px] font-medium text-ink-900">{c.name}</p>
                      <Badge tone={c.tier === 'lead' ? 'ink' : c.tier === 'support' ? 'green' : 'default'} className="!px-2 !py-0.5 !text-[9px]">
                        {c.tier === 'lead' ? '主角 / 反派' : c.tier === 'support' ? '重要配角' : '龙套'}
                      </Badge>
                    </div>
                    <p className="mt-0.5 text-[9.5px] text-ink-400">{c.archetype} · 第 {c.first_chapter ?? 1} 章起</p>
                  </div>
                </div>
                <button onClick={() => { setEditing(c); setState(c.current_state); }} className="text-[10px] text-ink-400 hover:text-ink-800">
                  更新状态
                </button>
              </div>
              <div className="mt-2.5 grid gap-2 sm:grid-cols-2">
                <div className="rounded-lg bg-ink-900/[0.03] px-2.5 py-2">
                  <p className="text-[8.5px] uppercase tracking-wide text-ink-400">当前状态</p>
                  <p className="mt-1 text-[10.5px] leading-relaxed text-ink-700">{c.current_state || '未记录'}</p>
                </div>
                <div className="rounded-lg bg-ink-900/[0.03] px-2.5 py-2">
                  <p className="text-[8.5px] uppercase tracking-wide text-ink-400">行为准则</p>
                  <p className="mt-1 line-clamp-2 text-[10.5px] leading-relaxed text-ink-700">{p.rules || '未设置硬约束'}</p>
                </div>
              </div>
              {history.length > 0 && (
                <div className="mt-2 flex items-start gap-1.5 text-[9px] text-ink-400">
                  <History size={10} className="mt-0.5 shrink-0" />
                  <p className="line-clamp-1">{history.map((h) => h.state.slice(0, 34)).join(' / ')}</p>
                </div>
              )}
            </div>
          );
        })}
        {!characters.length && <EmptyState title="还没有人物档案" desc="到前期准备建立主角与重要反派。" />}
      </div>

      <Modal
        open={!!editing}
        onClose={() => setEditing(null)}
        title={`更新状态 · ${editing?.name ?? ''}`}
        desc="只追加状态，不覆盖历史。写清“在哪、伤势、实力、与谁关系如何”。"
        footer={
          <>
            <button className="btn-secondary" onClick={() => setEditing(null)}>取消</button>
            <button
              className="btn-primary"
              disabled={pending}
              onClick={() =>
                start(async () => {
                  if (!state.trim()) return toast('状态不能为空', 'error');
                  const res = await appendCharacterState(work.id, editing.id, state.trim());
                  if (res.ok) {
                    toast('状态已追加到档案', 'success');
                    setEditing(null);
                    router.refresh();
                  } else toast(res.error || '更新失败', 'error');
                })
              }
            >
              {pending ? <Loader2 size={13} className="animate-spin" /> : null}追加状态
            </button>
          </>
        }
      >
        <textarea className="field-area min-h-[120px]" value={state} onChange={(e) => setState(e.target.value)} placeholder="例如：在西市星砂铺用完照心术，鬓角生出白发，寿数再减三月。" />
      </Modal>
    </Card>
  );
}

function RulesArchive({ data }: { data: WorkspaceData }) {
  return (
    <Card>
      <SectionHeading title="世界观规则" desc="已定死规则是任何生成不得违反的硬约束；留白区允许在不冲突的前提下补充。" />
      <div className="space-y-4">
        {[
          { type: 'fixed', label: '已定死规则' },
          { type: 'blank', label: '留白区' },
        ].map((group) => {
          const items = data.rules.filter((r) => r.rule_type === group.type);
          return (
            <div key={group.type}>
              <div className="mb-1.5 flex items-center gap-2">
                <p className="text-[10px] font-medium uppercase tracking-[0.12em] text-ink-400">{group.label}</p>
                <span className="num text-[9px] text-ink-300">{items.length}</span>
              </div>
              <div className="space-y-1.5">
                {items.map((r) => (
                  <div key={r.id} className="flex items-start gap-2.5 rounded-xl bg-white/55 px-3 py-2.5 hairline">
                    <span className={cn('mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full', r.rule_type === 'fixed' ? 'bg-ink-800' : 'bg-ink-300')} />
                    <p className="min-w-0 flex-1 text-[11px] leading-relaxed text-ink-700">{r.content}</p>
                    <span className="shrink-0 text-[8.5px] text-ink-400">{r.category}</span>
                    {r.rule_type === 'fixed' && <span className={cn('shrink-0 rounded px-1.5 py-0.5 text-[8px]', r.referenced ? 'bg-jade-50 text-jade-700' : 'bg-ink-900/[0.04] text-ink-400')}>{r.referenced ? '已引用' : '未引用'}</span>}
                  </div>
                ))}
                {!items.length && <p className="py-3 text-[10.5px] text-ink-400">暂无。</p>}
              </div>
            </div>
          );
        })}
      </div>
    </Card>
  );
}

function TimelineArchive({ data }: { data: WorkspaceData }) {
  const [form, setForm] = useState({ chapter_idx: data.chapters.length ? Math.max(...data.chapters.map((c) => c.idx)) : 1, event: '', time_span: '' });
  const [pending, start] = useTransition();
  const { toast } = useToast();
  const router = useRouter();

  return (
    <Card>
      <SectionHeading title="时间线" desc="按章节顺序追加事件，标注章节号与时间跨度。它是查时间矛盾的第一工具。" />
      <div className="relative space-y-0">
        {data.timeline.map((t, i) => (
          <div key={t.id} className="group relative flex gap-3 pb-4">
            <div className="relative flex w-8 shrink-0 flex-col items-center">
              <span className="num flex h-7 w-7 items-center justify-center rounded-full bg-white text-[9px] text-ink-500 hairline">{t.chapter_idx}</span>
              {i < data.timeline.length - 1 && <span className="mt-1 w-px flex-1 bg-ink-900/[0.08]" />}
            </div>
            <div className="min-w-0 flex-1 pb-1">
              <p className="text-[11.5px] font-medium leading-relaxed text-ink-800">{t.event}</p>
              <div className="mt-1 flex items-center justify-between">
                <p className="text-[9.5px] text-ink-400">{t.time_span || '未标注时间跨度'} · 第 {t.chapter_idx} 章</p>
                <ConfirmButton
                  className="rounded p-1 text-ink-300 opacity-0 transition hover:text-seal-500 group-hover:opacity-100"
                  confirmText="删除？"
                  title="删除这条时间线事件？"
                  desc="删除后该事件不再参与后续章节的记忆召回，已有正文不受影响。"
                  onConfirm={() =>
                    start(async () => {
                      const res = await deleteTimelineEntry(data.work.id, t.id);
                      if (res.ok) {
                        toast('时间线已更新', 'success');
                        router.refresh();
                      }
                    })
                  }
                >
                  <Trash2 size={11} />
                </ConfirmButton>
              </div>
            </div>
          </div>
        ))}
        {!data.timeline.length && <p className="py-6 text-center text-[11px] text-ink-400">还没有时间线条目。</p>}
      </div>
      <div className="mt-3 rounded-xl bg-white/50 p-3 hairline">
        <p className="mb-2 text-[10px] font-medium uppercase tracking-wide text-ink-400">追加事件</p>
        <div className="grid gap-2 sm:grid-cols-[70px_1fr_1fr]">
          <input type="number" className="field !py-2 !text-[11px]" value={form.chapter_idx} onChange={(e) => setForm({ ...form, chapter_idx: Number(e.target.value) })} placeholder="章号" />
          <input className="field !py-2 !text-[11px]" value={form.event} onChange={(e) => setForm({ ...form, event: e.target.value })} placeholder="发生了什么" />
          <input className="field !py-2 !text-[11px]" value={form.time_span} onChange={(e) => setForm({ ...form, time_span: e.target.value })} placeholder="时间跨度（如：同日·夜）" />
        </div>
        <button
          onClick={() =>
            start(async () => {
              const res = await addTimelineEntry(data.work.id, form);
              if (res.ok) {
                toast('已追加到时间线', 'success');
                setForm({ ...form, event: '', time_span: '' });
                router.refresh();
              } else toast(res.error || '保存失败', 'error');
            })
          }
          disabled={pending}
          className="btn-secondary mt-2 w-full !py-2 !text-[11px]"
        >
          {pending ? <Loader2 size={12} className="animate-spin" /> : <Plus size={12} />}追加事件
        </button>
      </div>
    </Card>
  );
}

function ForeshadowArchive({ data }: { data: WorkspaceData }) {
  const [view, setView] = useState<'vault' | 'list'>('vault');
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Foreshadowing | null>(null);
  const [form, setForm] = useState({ title: '', content: '', planted_chapter: 1, due_chapter: 5, resolve_plan: '', status: 'pending' });
  const [pending, start] = useTransition();
  const [filter, setFilter] = useState<'all' | 'pending' | 'near' | 'overdue' | 'resolved' | 'void'>('all');
  const { toast } = useToast();
  const router = useRouter();
  const latestIdx = Math.max(0, ...data.chapters.map((c) => c.idx));
  const idxToChapterId = new Map(data.chapters.map((c) => [c.idx, c.id]));

  const isOverdue = (f: Foreshadowing) => f.status === 'pending' && f.due_chapter <= latestIdx;
  const isNear = (f: Foreshadowing) => f.status === 'pending' && !isOverdue(f) && f.due_chapter - latestIdx <= 2;
  const counts = {
    all: data.foreshadowings.length,
    pending: data.foreshadowings.filter((f) => f.status === 'pending').length,
    near: data.foreshadowings.filter(isNear).length,
    overdue: data.foreshadowings.filter(isOverdue).length,
    resolved: data.foreshadowings.filter((f) => f.status === 'resolved').length,
    void: data.foreshadowings.filter((f) => f.status === 'void').length,
  };
  const list = data.foreshadowings.filter((f) => {
    if (filter === 'all') return true;
    if (filter === 'pending') return f.status === 'pending';
    if (filter === 'near') return isNear(f);
    if (filter === 'overdue') return isOverdue(f);
    if (filter === 'resolved') return f.status === 'resolved';
    return f.status === 'void';
  });

  const openNew = () => {
    setEditing(null);
    setForm({ title: '', content: '', planted_chapter: latestIdx || 1, due_chapter: (latestIdx || 1) + 4, resolve_plan: '', status: 'pending' });
    setOpen(true);
  };
  const openEdit = (f: Foreshadowing) => {
    setEditing(f);
    setForm({ title: f.title, content: f.content, planted_chapter: f.planted_chapter, due_chapter: f.due_chapter, resolve_plan: f.resolve_plan, status: f.status });
    setOpen(true);
  };
  const save = () => {
    start(async () => {
      const res = await saveForeshadowing(data.work.id, { id: editing?.id, ...form } as any);
      if (res.ok) {
        toast('伏笔已保存', 'success');
        setOpen(false);
        router.refresh();
      } else toast(res.error || '保存失败', 'error');
    });
  };

  if (view === 'vault') {
    return (
      <Card>
        <SectionHeading
          title="伏笔保险箱"
          desc="候选、已埋设、推进中、暂缓、已回收与风险统一台账；回收预演只给建议，不改正文。"
          action={
            <ChipGroup
              ariaLabel="伏笔视图"
              value={view}
              onChange={(v) => setView(v as 'vault' | 'list')}
              options={[
                { value: 'vault', label: '保险箱' },
                { value: 'list', label: '简易清单' },
              ]}
            />
          }
        />
        <ForeshadowVault data={data} />
      </Card>
    );
  }

  return (
    <Card>
      <SectionHeading
        title="伏笔清单"
        desc="每条记录内容、埋设章节、计划回收章节、回收方式与状态。临近回收期主动提醒，超期给出处置建议。"
        action={
          <div className="flex flex-wrap items-center gap-2">
            <ChipGroup
              ariaLabel="伏笔视图"
              value={view}
              onChange={(v) => setView(v as 'vault' | 'list')}
              options={[
                { value: 'vault', label: '保险箱' },
                { value: 'list', label: '简易清单' },
              ]}
            />
            <button onClick={openNew} className="btn-secondary !py-2 !text-[12px]"><Plus size={13} /> 登记伏笔</button>
          </div>
        }
      />
      <div className="mb-3">
        <ChipGroup
          ariaLabel="伏笔状态筛选"
          value={filter}
          onChange={(v) => setFilter(v as typeof filter)}
          options={[
            { value: 'all', label: '全部', hint: String(counts.all) },
            { value: 'pending', label: '待回收', hint: String(counts.pending) },
            { value: 'near', label: '临近', hint: String(counts.near) },
            { value: 'overdue', label: '超期', hint: String(counts.overdue) },
            { value: 'resolved', label: '已回收', hint: String(counts.resolved) },
            { value: 'void', label: '已作废', hint: String(counts.void) },
          ]}
        />
      </div>
      <div className="space-y-2">
        {list.map((f) => {
          const overdue = f.status === 'pending' && f.due_chapter <= latestIdx;
          const near = f.status === 'pending' && f.due_chapter - latestIdx <= 2 && !overdue;
          return (
            <div key={f.id} className="group rounded-xl bg-white/55 p-3.5 hairline">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className={cn('h-1.5 w-1.5 rounded-full', f.status === 'resolved' ? 'bg-jade-500' : f.status === 'void' ? 'bg-ink-300' : overdue ? 'bg-seal-500' : near ? 'bg-[#c9a14a]' : 'bg-ink-400')} />
                  <p className="text-[12px] font-medium text-ink-900">{f.title}</p>
                  <Badge tone={f.status === 'resolved' ? 'green' : f.status === 'void' ? 'default' : overdue ? 'red' : near ? 'amber' : 'default'} className="!px-2 !py-0.5 !text-[9px]">
                    {f.status === 'resolved' ? '已回收' : f.status === 'void' ? '已作废' : overdue ? '超期未收' : near ? '临近回收' : '待回收'}
                  </Badge>
                </div>
                <div className="flex items-center gap-1 opacity-0 transition group-hover:opacity-100">
                  <button onClick={() => openEdit(f)} className="rounded p-1 text-ink-300 hover:bg-ink-900/5 hover:text-ink-700" aria-label="编辑"><Pencil size={11} /></button>
                  <ConfirmButton className="rounded p-1 text-ink-300 hover:text-seal-500" confirmText="删除？" onConfirm={() => start(async () => { const res = await deleteForeshadowing(data.work.id, f.id); if (res.ok) { toast('已删除', 'success'); router.refresh(); } })}><Trash2 size={11} /></ConfirmButton>
                </div>
              </div>
              <p className="mt-1.5 text-[10.5px] leading-relaxed text-ink-500">{f.content}</p>
              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[9px] text-ink-400">
                <span>埋于第 {f.planted_chapter} 章</span>
                <span>计划第 {f.due_chapter} 章回收</span>
                {f.status === 'pending' && (
                  <span className={overdue ? 'text-seal-500' : near ? 'text-[#a07a20]' : ''}>
                    {overdue ? `已超期 ${latestIdx - f.due_chapter + 1} 章` : `还有 ${Math.max(0, f.due_chapter - latestIdx)} 章到期`}
                  </span>
                )}
                {(() => {
                  // 计划回收章优先，其次回到埋设章，方便直接跳去补写
                  const jumpIdx = idxToChapterId.has(f.due_chapter) ? f.due_chapter : f.planted_chapter;
                  const target = idxToChapterId.get(jumpIdx);
                  if (!target) return null;
                  return (
                    <Link
                      href={`/app/works/${data.work.id}/chapters/${target}`}
                      className="text-ink-500 underline decoration-dotted underline-offset-2 hover:text-ink-900"
                    >
                      去第 {jumpIdx} 章
                    </Link>
                  );
                })()}
                {f.resolve_plan && <span className="line-clamp-1">方式：{f.resolve_plan}</span>}
              </div>
              {f.status === 'pending' && (
                <div className="mt-2 flex gap-1.5">
                  <button onClick={() => start(async () => { const res = await setForeshadowingStatus(data.work.id, f.id, 'resolved'); if (res.ok) { toast('已标记回收', 'success'); router.refresh(); } })} className="rounded-full bg-jade-50 px-2.5 py-1 text-[9px] text-jade-700 hover:bg-jade-100">标记已回收</button>
                  <button onClick={() => start(async () => { const res = await setForeshadowingStatus(data.work.id, f.id, 'void'); if (res.ok) { toast('已作废', 'success'); router.refresh(); } })} className="rounded-full bg-ink-900/[0.04] px-2.5 py-1 text-[9px] text-ink-500 hover:bg-ink-900/[0.08]">主动作废</button>
                </div>
              )}
            </div>
          );
        })}
      </div>
      {!list.length && data.foreshadowings.length > 0 && (
        <p className="py-6 text-center text-[10.5px] text-ink-400">该分组下暂无伏笔，切换上方筛选看看其他状态。</p>
      )}
      {!data.foreshadowings.length && <EmptyState title="还没有伏笔" desc="每埋一条都记下计划回收章节，避免写到后面想不起来。" action={<button onClick={openNew} className="btn-secondary !py-2 !text-[12px]">登记第一条</button>} />}

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={editing ? '编辑伏笔' : '登记伏笔'}
        desc="把“感觉以后会用上”的东西写清楚，并给一个回收期限。"
        footer={<><button className="btn-secondary" onClick={() => setOpen(false)}>取消</button><button className="btn-primary" onClick={save} disabled={pending}>保存</button></>}
      >
        <div className="space-y-3">
          <div>
            <label className="label">伏笔名称</label>
            <input className="field" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="例如：铜镜背面的星纹" />
          </div>
          <div>
            <label className="label">内容与线索</label>
            <textarea className="field-area min-h-[80px]" value={form.content} onChange={(e) => setForm({ ...form, content: e.target.value })} />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label">埋设章节</label>
              <input type="number" className="field" value={form.planted_chapter} onChange={(e) => setForm({ ...form, planted_chapter: Number(e.target.value) })} />
            </div>
            <div>
              <label className="label">计划回收章节</label>
              <input type="number" className="field" value={form.due_chapter} onChange={(e) => setForm({ ...form, due_chapter: Number(e.target.value) })} />
            </div>
          </div>
          <div>
            <label className="label">回收方式</label>
            <textarea className="field-area min-h-[60px]" value={form.resolve_plan} onChange={(e) => setForm({ ...form, resolve_plan: e.target.value })} placeholder="计划怎么收：由谁发现、触发什么后果" />
          </div>
        </div>
      </Modal>
    </Card>
  );
}

const ENTITY_META: Record<'place' | 'item' | 'org', { label: string; tone: 'default' | 'amber' | 'ink' }> = {
  place: { label: '地点', tone: 'default' },
  item: { label: '物品', tone: 'amber' },
  org: { label: '组织', tone: 'ink' },
};

function EntitiesArchive({ data }: { data: WorkspaceData }) {
  const [kind, setKind] = useState<'all' | 'place' | 'item' | 'org'>('all');
  const entities = data.entities;
  const visible = kind === 'all' ? entities : entities.filter((e) => e.type === kind);

  return (
    <Card>
      <SectionHeading
        title="地点与物品"
        desc="章节定稿并确认摘要后自动更新当前状态。只记录正文明确写到的变化，没有变化不会新建档案。"
        action={<Badge tone="default">{entities.length} 条档案</Badge>}
      />

      <div className="mb-3 flex flex-wrap gap-1.5">
        {(
          [
            ['all', '全部'],
            ['place', '地点'],
            ['item', '物品'],
            ['org', '组织'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setKind(key)}
            className={cn(
              'rounded-full px-2.5 py-1 text-[10.5px] transition',
              kind === key ? 'bg-ink-900 text-white' : 'bg-ink-900/[0.04] text-ink-500 hover:bg-ink-900/[0.08]'
            )}
          >
            {label}
          </button>
        ))}
      </div>

      {visible.length ? (
        <div className="grid gap-2 sm:grid-cols-2">
          {visible.map((entity) => {
            const meta = ENTITY_META[entity.type] ?? ENTITY_META.place;
            return (
              <div key={entity.id} className="rounded-xl bg-white/55 p-3 hairline">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <Badge tone={meta.tone} className="!px-1.5 !py-0 !text-[8.5px]">
                      {meta.label}
                    </Badge>
                    <span className="truncate text-[12px] font-medium text-ink-800">{entity.name}</span>
                  </div>
                  <span className="shrink-0 text-[9.5px] text-ink-400">
                    {entity.first_chapter ? `第 ${entity.first_chapter}` : '—'}–
                    {entity.last_chapter ? `第 ${entity.last_chapter}` : '—'} 章
                  </span>
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-ink-600">{entity.current_state || '状态未记录'}</p>
                {entity.notes && <p className="mt-0.5 text-[9.5px] leading-relaxed text-ink-400">{entity.notes}</p>}
              </div>
            );
          })}
        </div>
      ) : (
        <EmptyState
          title="还没有地点或物品档案"
          desc="定稿一章并确认摘要后，正文里明确写到的地点、物品与组织会自动建档；没有变化的实体不会凭空创建。"
        />
      )}
    </Card>
  );
}
