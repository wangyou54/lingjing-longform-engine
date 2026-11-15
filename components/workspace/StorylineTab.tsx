'use client';

import { useMemo, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  GitBranch,
  Info,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { StorylineNode, StorylineWithNodes } from '@/lib/types';
import type { WorkspaceData } from '@/lib/workspace';
import { Badge, Card, EmptyState, SectionHeading, Stat } from '@/components/ui/primitives';
import { ConfirmDialog, Modal } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import { cn } from '@/lib/utils';
import {
  buildStorylineSkeletonAction,
  createNodeAction,
  createStorylineAction,
  deleteNodeAction,
  deleteStorylineAction,
  moveNodeAction,
  updateNodeAction,
  updateStorylineAction,
} from '@/lib/actions/storyline';

const TYPE_LABEL: Record<StorylineWithNodes['type'], string> = { main: '主线', sub: '支线' };
const STORY_STATUS_LABEL: Record<StorylineWithNodes['status'], string> = {
  active: '进行中',
  paused: '暂停',
  done: '已完结',
  dropped: '已放弃',
};
const KIND_LABEL: Record<StorylineNode['kind'], string> = {
  setup: '开端',
  progress: '推进',
  twist: '转折',
  payoff: '回收',
};
const NODE_STATUS_LABEL: Record<StorylineNode['status'], string> = {
  planned: '未开始',
  progress: '推进中',
  done: '已完成',
  paused: '暂停',
  dropped: '已废弃',
};

const NODE_STATUS_CLASS: Record<StorylineNode['status'], string> = {
  planned: 'border-ink-900/15 bg-white text-ink-600',
  progress: 'border-[#93b8e8] bg-[#eaf2fd] text-[#1e40af]',
  done: 'border-[#9dc9ad] bg-[#eaf6ef] text-[#166534]',
  paused: 'border-[#e2c68d] bg-[#fbf3e4] text-[#8a6417]',
  dropped: 'border-ink-900/15 border-dashed bg-ink-900/[0.03] text-ink-400 line-through',
};

const PX = 16;
const LABEL_W = 120;

const FILTERS = [
  { key: 'all', label: '全部' },
  { key: 'main', label: '主线' },
  { key: 'sub', label: '支线' },
  { key: 'risk', label: '有风险' },
] as const;

type FilterKey = (typeof FILTERS)[number]['key'];

export default function StorylineTab({ data }: { data: WorkspaceData }) {
  const { work, chapters, foreshadowings } = data;
  const { rows, stats, diagnostics } = data.storyline;
  const [filter, setFilter] = useState<FilterKey>('all');
  const [activeStoryId, setActiveStoryId] = useState<number | null>(rows[0]?.id ?? null);
  const [activeNodeId, setActiveNodeId] = useState<number | null>(null);
  const [newStoryOpen, setNewStoryOpen] = useState(false);
  const [newNodeOpen, setNewNodeOpen] = useState(false);
  const [removeStory, setRemoveStory] = useState<StorylineWithNodes | null>(null);
  const [pending, start] = useTransition();
  const { toast } = useToast();
  const router = useRouter();

  const canEdit = data.workRole === 'owner' || data.workRole === 'editor';

  const riskIds = useMemo(
    () => new Set(diagnostics.issues.map((i) => i.storylineId).filter((id): id is number => !!id)),
    [diagnostics.issues]
  );

  const visible = useMemo(
    () =>
      rows.filter((s) => {
        if (filter === 'all') return true;
        if (filter === 'risk') return riskIds.has(s.id);
        return s.type === filter;
      }),
    [rows, filter, riskIds]
  );

  const activeStory = visible.find((s) => s.id === activeStoryId) ?? visible[0] ?? null;
  const activeNode = activeStory?.nodes.find((n) => n.id === activeNodeId) ?? null;

  const totalChapters = chapters.reduce((max, c) => Math.max(max, c.idx), 0);
  const chapterCount = Math.max(1, totalChapters);
  const trackWidth = Math.max(520, chapterCount * PX + 24);

  const chapterByIdx = useMemo(() => new Map(chapters.map((c) => [c.idx, c])), [chapters]);

  const ticks = useMemo(() => {
    const step = Math.max(1, Math.ceil(chapterCount / 12));
    const out: number[] = [];
    for (let i = 1; i <= chapterCount; i += step) out.push(i);
    return out;
  }, [chapterCount]);

  const selectStory = (id: number) => {
    setActiveStoryId(id);
    setActiveNodeId(null);
  };

  const selectNode = (storyId: number, nodeId: number) => {
    setActiveStoryId(storyId);
    setActiveNodeId(nodeId);
  };

  const buildSkeleton = () =>
    start(async () => {
      const res = await buildStorylineSkeletonAction(work.id);
      if (!res.ok) {
        toast(res.error || '生成骨架失败', 'error');
        return;
      }
      const parts = [res.created ? `新增 ${res.created} 个节点` : '', res.updated ? `更新 ${res.updated} 个` : ''].filter(Boolean);
      toast(parts.length ? `骨架已就绪：${parts.join('，')}` : '骨架已是最新，无需重复生成', 'success');
      router.refresh();
    });

  return (
    <div className="space-y-5">
      <SectionHeading
        title="故事线"
        desc="主线与支线按章节区间铺开，只表达事件推进，不画人物关系。所有检查都是规则计算，不消耗积分。"
        action={
          canEdit ? (
            <>
              <button type="button" className="btn-secondary !py-2 !text-[12px]" onClick={buildSkeleton} disabled={pending}>
                {pending ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
                从大纲生成骨架
              </button>
              <button type="button" className="btn-primary !py-2 !text-[12px]" onClick={() => setNewStoryOpen(true)}>
                <Plus size={13} /> 新建故事线
              </button>
            </>
          ) : (
            <Badge tone="amber">只读：当前角色不能编辑故事线</Badge>
          )
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="主线" value={stats.main} hint={stats.main === 0 ? '建议先建一条主线' : '建议只保留一条'} />
        <Stat label="支线" value={stats.sub} hint={stats.unreturned ? `${stats.unreturned} 条未回收` : '均已安排回收'} />
        <Stat label="节点完成" value={`${stats.progress}%`} hint={`${stats.done} / ${stats.nodes} 个节点`} />
        <Stat
          label="结构评分"
          value={diagnostics.score}
          hint={diagnostics.issues.length ? `${diagnostics.issues.length} 条提示` : '暂无结构问题'}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-[190px_1fr]">
        <Card className="p-3">
          <div className="flex flex-wrap gap-1.5">
            {FILTERS.map((f) => (
              <button
                key={f.key}
                type="button"
                onClick={() => setFilter(f.key)}
                className={cn(
                  'rounded-full px-2.5 py-1 text-[11px] transition',
                  filter === f.key ? 'bg-ink-900 text-white' : 'bg-ink-900/[0.04] text-ink-500 hover:bg-ink-900/[0.08]'
                )}
              >
                {f.label}
              </button>
            ))}
          </div>
          <div className="mt-3 space-y-1">
            {visible.length === 0 && <p className="px-1 py-3 text-[11.5px] leading-relaxed text-ink-400">当前筛选下没有故事线。</p>}
            {visible.map((story) => {
              const active = activeStory?.id === story.id;
              const risk = riskIds.has(story.id);
              return (
                <button
                  key={story.id}
                  type="button"
                  onClick={() => selectStory(story.id)}
                  className={cn(
                    'w-full rounded-xl px-2.5 py-2 text-left transition',
                    active ? 'bg-ink-900 text-white' : 'hover:bg-ink-900/[0.04]'
                  )}
                >
                  <span className="flex items-center gap-1.5">
                    <span
                      className={cn(
                        'h-1.5 w-1.5 shrink-0 rounded-full',
                        story.type === 'main' ? 'bg-seal-500' : active ? 'bg-white/70' : 'bg-ink-300'
                      )}
                    />
                    <span className="truncate text-[12px] font-medium">{story.title}</span>
                    {risk && <AlertTriangle size={11} className={active ? 'text-white/80' : 'text-[#b45309]'} />}
                  </span>
                  <span className={cn('mt-0.5 block pl-3 text-[10.5px]', active ? 'text-white/65' : 'text-ink-400')}>
                    {TYPE_LABEL[story.type]} · {story.nodes.length} 节点 · {STORY_STATUS_LABEL[story.status]}
                  </span>
                </button>
              );
            })}
          </div>
        </Card>

        <Card className="overflow-hidden p-0">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink-900/[0.06] px-4 py-2.5">
            <p className="text-[11.5px] text-ink-500">按章节定位；点击节点可编辑，横向滚动查看长书。</p>
            {canEdit && activeStory && (
              <button type="button" className="btn-secondary !py-1.5 !text-[11px]" onClick={() => setNewNodeOpen(true)}>
                <Plus size={12} /> 在「{activeStory.title}」加节点
              </button>
            )}
          </div>

          {visible.length === 0 ? (
            <div className="p-4">
              <EmptyState
                icon={<GitBranch size={18} />}
                title={rows.length ? '当前筛选下没有故事线' : '还没有故事线'}
                desc={
                  rows.length
                    ? '换一个筛选条件，或新建一条支线。'
                    : '可以从现有的卷章大纲一键铺出主线骨架，也可以手动新建主线与支线。'
                }
                action={
                  canEdit && !rows.length ? (
                    <div className="flex flex-wrap justify-center gap-2">
                      <button type="button" className="btn-secondary !py-2 !text-[12px]" onClick={buildSkeleton} disabled={pending}>
                        {pending ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />} 从大纲生成骨架
                      </button>
                      <button type="button" className="btn-primary !py-2 !text-[12px]" onClick={() => setNewStoryOpen(true)}>
                        <Plus size={13} /> 新建主线
                      </button>
                    </div>
                  ) : undefined
                }
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <div style={{ width: LABEL_W + trackWidth }}>
                <div className="flex">
                  <div className="sticky left-0 z-20 w-[120px] shrink-0 border-b border-ink-900/[0.05] bg-white px-3 py-1.5 text-[10px] uppercase tracking-[0.12em] text-ink-400">
                    章节
                  </div>
                  <div className="relative h-7 border-b border-ink-900/[0.05]" style={{ width: trackWidth }}>
                    {ticks.map((idx) => (
                      <span
                        key={idx}
                        className="absolute top-1.5 text-[10px] tabular-nums text-ink-400"
                        style={{ left: (idx - 1) * PX }}
                      >
                        {idx}
                      </span>
                    ))}
                  </div>
                </div>

                {visible.map((story) => {
                  const active = activeStory?.id === story.id;
                  return (
                    <div key={story.id} className="flex">
                      <button
                        type="button"
                        onClick={() => selectStory(story.id)}
                        className={cn(
                          'sticky left-0 z-20 flex w-[120px] shrink-0 flex-col justify-center gap-0.5 border-b border-ink-900/[0.04] px-3 py-2 text-left',
                          active ? 'bg-ink-900/[0.04]' : 'bg-white'
                        )}
                      >
                        <span className="truncate text-[11.5px] font-medium text-ink-800">{story.title}</span>
                        <span className="text-[10px] text-ink-400">
                          {TYPE_LABEL[story.type]} · {STORY_STATUS_LABEL[story.status]}
                        </span>
                      </button>
                      <div
                        className="relative h-[54px] border-b border-ink-900/[0.04]"
                        style={{ width: trackWidth }}
                        onClick={() => selectStory(story.id)}
                      >
                        {story.nodes.length === 0 && (
                          <span className="absolute left-2 top-4 text-[10.5px] text-ink-300">暂无节点</span>
                        )}
                        {story.nodes.map((node) => {
                          const width = Math.max(34, (node.end_chapter - node.start_chapter + 1) * PX - 4);
                          return (
                            <button
                              key={node.id}
                              type="button"
                              title={`${node.title} · 第 ${node.start_chapter}–${node.end_chapter} 章 · ${KIND_LABEL[node.kind]} · ${NODE_STATUS_LABEL[node.status]}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                selectNode(story.id, node.id);
                              }}
                              className={cn(
                                'absolute top-2 h-9 overflow-hidden rounded-lg border px-1.5 text-left leading-tight transition hover:z-10 hover:brightness-[0.98]',
                                NODE_STATUS_CLASS[node.status],
                                activeNode?.id === node.id && 'ring-2 ring-ink-900/35'
                              )}
                              style={{ left: (node.start_chapter - 1) * PX, width }}
                            >
                              <span className="block truncate text-[10.5px] font-medium">{node.title}</span>
                              <span className="block truncate text-[9.5px] opacity-70">
                                {KIND_LABEL[node.kind]} · {node.start_chapter}–{node.end_chapter}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-ink-900/[0.06] px-4 py-2.5 text-[10.5px] text-ink-400">
            {(['planned', 'progress', 'done', 'paused', 'dropped'] as StorylineNode['status'][]).map((s) => (
              <span key={s} className="inline-flex items-center gap-1.5">
                <span className={cn('h-2 w-3 rounded-sm border', NODE_STATUS_CLASS[s])} />
                {NODE_STATUS_LABEL[s]}
              </span>
            ))}
            {canEdit && <span className="ml-auto">节点可左右平移，区间用起止章控制</span>}
          </div>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
        <Card>
          <SectionHeading
            title="结构诊断"
            desc="只报「支线断线、未回收、主线空档、区间越界」这类结构问题，不评价文笔。"
            action={
              <Badge tone={diagnostics.score >= 80 ? 'green' : diagnostics.score >= 60 ? 'amber' : 'red'}>
                {diagnostics.score} 分
              </Badge>
            }
          />
          {diagnostics.issues.length === 0 ? (
            <div className="flex items-center gap-2 rounded-xl bg-jade-50/70 px-3 py-2.5 text-[12px] text-jade-700">
              <CheckCircle2 size={14} /> 结构完整：主线、支线与节点区间都没有发现明显问题。
            </div>
          ) : (
            <ul className="space-y-2">
              {diagnostics.issues.map((issue) => {
                const clickable = !!issue.storylineId;
                const Icon = issue.level === 'error' ? AlertTriangle : issue.level === 'warn' ? AlertTriangle : Info;
                return (
                  <li key={issue.id}>
                    <button
                      type="button"
                      disabled={!clickable}
                      onClick={() => {
                        if (!issue.storylineId) return;
                        setActiveStoryId(issue.storylineId);
                        setActiveNodeId(issue.nodeId ?? null);
                      }}
                      className={cn(
                        'flex w-full items-start gap-2.5 rounded-xl px-3 py-2.5 text-left transition',
                        issue.level === 'error'
                          ? 'bg-seal-50/70 hover:bg-seal-50'
                          : issue.level === 'warn'
                            ? 'bg-[#fbf3e4]/70 hover:bg-[#fbf3e4]'
                            : 'bg-ink-900/[0.03] hover:bg-ink-900/[0.05]',
                        !clickable && 'cursor-default'
                      )}
                    >
                      <Icon
                        size={13}
                        className={cn(
                          'mt-0.5 shrink-0',
                          issue.level === 'error' ? 'text-seal-500' : issue.level === 'warn' ? 'text-[#b45309]' : 'text-ink-400'
                        )}
                      />
                      <span className="min-w-0">
                        <span className="block text-[12px] font-medium text-ink-800">{issue.title}</span>
                        <span className="mt-0.5 block text-[11px] leading-relaxed text-ink-500">{issue.detail}</span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        <Card>
          {activeNode && activeStory ? (
            <NodeEditor
              key={activeNode.id}
              data={data}
              story={activeStory}
              node={activeNode}
              canEdit={canEdit}
              chapterByIdx={chapterByIdx}
              onDeleted={() => setActiveNodeId(null)}
            />
          ) : activeStory ? (
            <StoryEditor
              key={activeStory.id}
              data={data}
              story={activeStory}
              canEdit={canEdit}
              onDelete={() => setRemoveStory(activeStory)}
              onSelectNode={(id) => selectNode(activeStory.id, id)}
            />
          ) : (
            <EmptyState icon={<GitBranch size={18} />} title="选一条故事线" desc="在左侧点选故事线或画布节点，这里会出现详情与编辑表单。" />
          )}
        </Card>
      </div>

      <NewStoryModal
        open={newStoryOpen}
        onClose={() => setNewStoryOpen(false)}
        workId={work.id}
        hasMain={rows.some((s) => s.type === 'main')}
      />

      {activeStory && (
        <NewNodeModal
          key={`${activeStory.id}-${newNodeOpen}`}
          open={newNodeOpen}
          onClose={() => setNewNodeOpen(false)}
          workId={work.id}
          story={activeStory}
          chapterCount={chapterCount}
        />
      )}

      <ConfirmDialog
        open={!!removeStory}
        onClose={() => setRemoveStory(null)}
        onConfirm={() => {
          if (!removeStory) return;
          start(async () => {
            const res = await deleteStorylineAction(work.id, removeStory.id);
            if (res.ok) {
              toast('故事线已删除', 'success');
              setActiveStoryId(null);
              setActiveNodeId(null);
              router.refresh();
            } else toast(res.error || '删除失败', 'error');
          });
        }}
        title={`删除「${removeStory?.title ?? ''}」？`}
        desc="该故事线下的所有节点会一起删除，正文与章节不受影响。此操作不可撤销。"
        confirmText="删除故事线"
      />
    </div>
  );
}

function StoryEditor({
  data,
  story,
  canEdit,
  onDelete,
  onSelectNode,
}: {
  data: WorkspaceData;
  story: StorylineWithNodes;
  canEdit: boolean;
  onDelete: () => void;
  onSelectNode: (id: number) => void;
}) {
  const [title, setTitle] = useState(story.title);
  const [summary, setSummary] = useState(story.summary);
  const [status, setStatus] = useState(story.status);
  const [pending, start] = useTransition();
  const { toast } = useToast();
  const router = useRouter();

  const save = () =>
    start(async () => {
      const res = await updateStorylineAction(data.work.id, story.id, { title, summary, status });
      if (res.ok) {
        toast('故事线已保存', 'success');
        router.refresh();
      } else toast(res.error || '保存失败', 'error');
    });

  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-[10px] uppercase tracking-[0.16em] text-ink-400">故事线详情</p>
          <h3 className="mt-1 text-[15px] font-medium text-ink-900">{story.title}</h3>
        </div>
        <Badge tone={story.type === 'main' ? 'red' : 'default'}>{TYPE_LABEL[story.type]}</Badge>
      </div>

      <label className="block">
        <span className="text-[11px] text-ink-500">名称</span>
        <input className="field mt-1" value={title} onChange={(e) => setTitle(e.target.value)} disabled={!canEdit} maxLength={60} />
      </label>
      <label className="block">
        <span className="text-[11px] text-ink-500">简介</span>
        <textarea
          className="field mt-1 min-h-[68px]"
          value={summary}
          onChange={(e) => setSummary(e.target.value)}
          disabled={!canEdit}
          maxLength={240}
          placeholder="这条线要解决的核心冲突，以及最终要走到哪里"
        />
      </label>
      <label className="block">
        <span className="text-[11px] text-ink-500">状态</span>
        <select
          className="field mt-1"
          value={status}
          onChange={(e) => setStatus(e.target.value as StorylineWithNodes['status'])}
          disabled={!canEdit}
        >
          {(Object.keys(STORY_STATUS_LABEL) as StorylineWithNodes['status'][]).map((s) => (
            <option key={s} value={s}>
              {STORY_STATUS_LABEL[s]}
            </option>
          ))}
        </select>
      </label>

      <div className="rounded-xl bg-ink-900/[0.03] px-3 py-2.5 text-[11px] text-ink-500">
        共 {story.nodes.length} 个节点 · 已完成 {story.nodes.filter((n) => n.status === 'done').length} 个
      </div>

      {story.nodes.length > 0 && (
        <div className="space-y-1">
          <p className="text-[11px] text-ink-500">节点</p>
          {story.nodes.map((n) => (
            <button
              key={n.id}
              type="button"
              onClick={() => onSelectNode(n.id)}
              className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-[11.5px] text-ink-700 transition hover:bg-ink-900/[0.04]"
            >
              <span className="truncate">
                第 {n.start_chapter}–{n.end_chapter} 章 · {n.title}
              </span>
              <span className="shrink-0 text-[10px] text-ink-400">{NODE_STATUS_LABEL[n.status]}</span>
            </button>
          ))}
        </div>
      )}

      {canEdit && (
        <div className="flex items-center gap-2 pt-1">
          <button type="button" className="btn-primary !py-1.5 !text-[11.5px]" onClick={save} disabled={pending}>
            {pending && <Loader2 size={12} className="animate-spin" />} 保存
          </button>
          <button type="button" className="btn-ghost !py-1.5 !text-[11.5px] text-seal-600" onClick={onDelete}>
            <Trash2 size={12} /> 删除
          </button>
        </div>
      )}
    </div>
  );
}

function NodeEditor({
  data,
  story,
  node,
  canEdit,
  chapterByIdx,
  onDeleted,
}: {
  data: WorkspaceData;
  story: StorylineWithNodes;
  node: StorylineNode;
  canEdit: boolean;
  chapterByIdx: Map<number, WorkspaceData['chapters'][number]>;
  onDeleted: () => void;
}) {
  const [form, setForm] = useState({
    title: node.title,
    summary: node.summary,
    kind: node.kind,
    status: node.status,
    start: String(node.start_chapter),
    end: String(node.end_chapter),
    notes: node.notes,
    foreshadowingId: node.foreshadowing_id ? String(node.foreshadowing_id) : '',
  });
  const [pending, start] = useTransition();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const { toast } = useToast();
  const router = useRouter();

  const update = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  const save = () =>
    start(async () => {
      const res = await updateNodeAction(data.work.id, node.id, {
        title: form.title,
        summary: form.summary,
        kind: form.kind,
        status: form.status,
        start_chapter: Number(form.start),
        end_chapter: Number(form.end),
        notes: form.notes,
        foreshadowing_id: form.foreshadowingId ? Number(form.foreshadowingId) : null,
      });
      if (res.ok) {
        toast('节点已保存', 'success');
        router.refresh();
      } else toast(res.error || '保存失败', 'error');
    });

  const move = (delta: number) =>
    start(async () => {
      const res = await moveNodeAction(data.work.id, node.id, delta);
      if (res.ok) router.refresh();
      else toast(res.error || '移动失败', 'error');
    });

  const chapter = chapterByIdx.get(node.start_chapter);

  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[10px] uppercase tracking-[0.16em] text-ink-400">节点详情</p>
          <h3 className="mt-1 truncate text-[15px] font-medium text-ink-900">{node.title}</h3>
          <p className="mt-0.5 text-[10.5px] text-ink-400">
            属于「{story.title}」· 第 {node.start_chapter}–{node.end_chapter} 章
          </p>
        </div>
        <span className={cn('shrink-0 rounded-full border px-2 py-0.5 text-[10px]', NODE_STATUS_CLASS[node.status])}>
          {NODE_STATUS_LABEL[node.status]}
        </span>
      </div>

      <label className="block">
        <span className="text-[11px] text-ink-500">标题</span>
        <input className="field mt-1" value={form.title} onChange={(e) => update('title', e.target.value)} disabled={!canEdit} maxLength={60} />
      </label>

      <div className="grid grid-cols-2 gap-2">
        <label className="block">
          <span className="text-[11px] text-ink-500">节点类型</span>
          <select
            className="field mt-1"
            value={form.kind}
            onChange={(e) => update('kind', e.target.value as StorylineNode['kind'])}
            disabled={!canEdit}
          >
            {(Object.keys(KIND_LABEL) as StorylineNode['kind'][]).map((k) => (
              <option key={k} value={k}>
                {KIND_LABEL[k]}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="text-[11px] text-ink-500">状态</span>
          <select
            className="field mt-1"
            value={form.status}
            onChange={(e) => update('status', e.target.value as StorylineNode['status'])}
            disabled={!canEdit}
          >
            {(Object.keys(NODE_STATUS_LABEL) as StorylineNode['status'][]).map((s) => (
              <option key={s} value={s}>
                {NODE_STATUS_LABEL[s]}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <label className="block">
          <span className="text-[11px] text-ink-500">起始章</span>
          <input
            type="number"
            min={1}
            className="field mt-1"
            value={form.start}
            onChange={(e) => update('start', e.target.value)}
            disabled={!canEdit}
          />
        </label>
        <label className="block">
          <span className="text-[11px] text-ink-500">结束章</span>
          <input
            type="number"
            min={1}
            className="field mt-1"
            value={form.end}
            onChange={(e) => update('end', e.target.value)}
            disabled={!canEdit}
          />
        </label>
      </div>

      <label className="block">
        <span className="text-[11px] text-ink-500">摘要</span>
        <textarea
          className="field mt-1 min-h-[64px]"
          value={form.summary}
          onChange={(e) => update('summary', e.target.value)}
          disabled={!canEdit}
          maxLength={400}
          placeholder="这个节点推进了什么冲突，结束时留下什么"
        />
      </label>

      <label className="block">
        <span className="text-[11px] text-ink-500">关联伏笔</span>
        <select
          className="field mt-1"
          value={form.foreshadowingId}
          onChange={(e) => update('foreshadowingId', e.target.value)}
          disabled={!canEdit}
        >
          <option value="">不关联</option>
          {data.foreshadowings.map((f) => (
            <option key={f.id} value={f.id}>
              第 {f.planted_chapter} 章 · {f.title}（{f.status === 'pending' ? '待回收' : f.status === 'resolved' ? '已回收' : '已作废'}）
            </option>
          ))}
        </select>
      </label>

      <label className="block">
        <span className="text-[11px] text-ink-500">备注</span>
        <textarea
          className="field mt-1 min-h-[52px]"
          value={form.notes}
          onChange={(e) => update('notes', e.target.value)}
          disabled={!canEdit}
          maxLength={400}
          placeholder="写作时的提醒，例如「只露线索，不揭答案」"
        />
      </label>

      <div className="flex flex-wrap items-center gap-2 pt-1">
        {canEdit && (
          <>
            <button type="button" className="btn-primary !py-1.5 !text-[11.5px]" onClick={save} disabled={pending}>
              {pending && <Loader2 size={12} className="animate-spin" />} 保存
            </button>
            <button type="button" className="btn-ghost !py-1.5 !text-[11.5px]" onClick={() => move(-1)} disabled={pending || node.start_chapter <= 1}>
              <ArrowLeft size={12} /> 左移
            </button>
            <button type="button" className="btn-ghost !py-1.5 !text-[11.5px]" onClick={() => move(1)} disabled={pending}>
              右移 <ArrowRight size={12} />
            </button>
            <button type="button" className="btn-ghost !py-1.5 !text-[11.5px] text-seal-600" onClick={() => setConfirmOpen(true)}>
              <Trash2 size={12} /> 删除
            </button>
          </>
        )}
        {chapter ? (
          <Link
            href={`/app/works/${data.work.id}/chapters/${chapter.id}`}
            className="ml-auto text-[11px] text-ink-500 underline decoration-ink-900/20 underline-offset-2 hover:text-ink-800"
          >
            打开第 {node.start_chapter} 章
          </Link>
        ) : (
          <span className="ml-auto text-[10.5px] text-ink-300">第 {node.start_chapter} 章尚未创建</span>
        )}
      </div>

      {node.source_key && (
        <p className="text-[10px] text-ink-300">该节点由大纲骨架生成（{node.source_key}），重复生成只会更新区间，不会覆盖你改过的状态。</p>
      )}

      <ConfirmDialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        onConfirm={() =>
          start(async () => {
            const res = await deleteNodeAction(data.work.id, node.id);
            if (res.ok) {
              toast('节点已删除', 'success');
              onDeleted();
              router.refresh();
            } else toast(res.error || '删除失败', 'error');
          })
        }
        title={`删除节点「${node.title}」？`}
        desc="只删除故事线里的这个节点，正文与章节不受影响。"
      />
    </div>
  );
}

function NewStoryModal({
  open,
  onClose,
  workId,
  hasMain,
}: {
  open: boolean;
  onClose: () => void;
  workId: number;
  hasMain: boolean;
}) {
  const [title, setTitle] = useState('');
  const [type, setType] = useState<'main' | 'sub'>('sub');
  const [summary, setSummary] = useState('');
  const [pending, start] = useTransition();
  const { toast } = useToast();
  const router = useRouter();

  const submit = () =>
    start(async () => {
      const res = await createStorylineAction(workId, { title, type, summary });
      if (res.ok) {
        toast(type === 'main' ? '主线已创建' : '支线已创建', 'success');
        setTitle('');
        setSummary('');
        setType('sub');
        onClose();
        router.refresh();
      } else toast(res.error || '创建失败', 'error');
    });

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="新建故事线"
      desc={hasMain ? '支线建议写清「开始—推进—回收」，否则会出现在结构诊断里。' : '还没有主线，建议先建一条主线作为全书基准。'}
      width="max-w-lg"
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose}>
            取消
          </button>
          <button type="button" className="btn-primary" onClick={submit} disabled={pending || !title.trim()}>
            {pending && <Loader2 size={13} className="animate-spin" />} 创建
          </button>
        </>
      }
    >
      <div className="space-y-3">
        <label className="block">
          <span className="text-[12px] text-ink-600">名称</span>
          <input
            className="field mt-1"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={60}
            placeholder="例如：寻找失踪的师父"
            data-autofocus
          />
        </label>
        <label className="block">
          <span className="text-[12px] text-ink-600">类型</span>
          <select className="field mt-1" value={type} onChange={(e) => setType(e.target.value as 'main' | 'sub')}>
            <option value="sub">支线</option>
            <option value="main">主线</option>
          </select>
        </label>
        <label className="block">
          <span className="text-[12px] text-ink-600">简介（可选）</span>
          <textarea
            className="field mt-1 min-h-[72px]"
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            maxLength={240}
            placeholder="这条线要解决的核心冲突，以及最终要走到哪里"
          />
        </label>
      </div>
    </Modal>
  );
}

function NewNodeModal({
  open,
  onClose,
  workId,
  story,
  chapterCount,
}: {
  open: boolean;
  onClose: () => void;
  workId: number;
  story: StorylineWithNodes;
  chapterCount: number;
}) {
  const nextStart = story.nodes.reduce((max, n) => Math.max(max, n.end_chapter + 1), 1);
  const [title, setTitle] = useState('');
  const [kind, setKind] = useState<StorylineNode['kind']>('progress');
  const [status, setStatus] = useState<StorylineNode['status']>('planned');
  const [start, setStart] = useState(String(Math.min(nextStart, Math.max(1, chapterCount))));
  const [end, setEnd] = useState(String(Math.min(nextStart, Math.max(1, chapterCount))));
  const [summary, setSummary] = useState('');
  const [pending, startTransition] = useTransition();
  const { toast } = useToast();
  const router = useRouter();

  const submit = () =>
    startTransition(async () => {
      const res = await createNodeAction(workId, story.id, {
        title,
        kind,
        status,
        start_chapter: Number(start),
        end_chapter: Number(end),
        summary,
      });
      if (res.ok) {
        toast('节点已创建', 'success');
        setTitle('');
        setSummary('');
        onClose();
        router.refresh();
      } else toast(res.error || '创建失败', 'error');
    });

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`在「${story.title}」加节点`}
      desc="节点表示一段章节区间内发生的事。一个故事线至少要有开端与回收。"
      width="max-w-lg"
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose}>
            取消
          </button>
          <button type="button" className="btn-primary" onClick={submit} disabled={pending || !title.trim()}>
            {pending && <Loader2 size={13} className="animate-spin" />} 创建
          </button>
        </>
      }
    >
      <div className="space-y-3">
        <label className="block">
          <span className="text-[12px] text-ink-600">标题</span>
          <input
            className="field mt-1"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={60}
            placeholder="例如：第一次拿到残缺地图"
            data-autofocus
          />
        </label>
        <div className="grid grid-cols-2 gap-2">
          <label className="block">
            <span className="text-[12px] text-ink-600">类型</span>
            <select className="field mt-1" value={kind} onChange={(e) => setKind(e.target.value as StorylineNode['kind'])}>
              {(Object.keys(KIND_LABEL) as StorylineNode['kind'][]).map((k) => (
                <option key={k} value={k}>
                  {KIND_LABEL[k]}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="text-[12px] text-ink-600">状态</span>
            <select className="field mt-1" value={status} onChange={(e) => setStatus(e.target.value as StorylineNode['status'])}>
              {(Object.keys(NODE_STATUS_LABEL) as StorylineNode['status'][]).map((s) => (
                <option key={s} value={s}>
                  {NODE_STATUS_LABEL[s]}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <label className="block">
            <span className="text-[12px] text-ink-600">起始章</span>
            <input type="number" min={1} className="field mt-1" value={start} onChange={(e) => setStart(e.target.value)} />
          </label>
          <label className="block">
            <span className="text-[12px] text-ink-600">结束章</span>
            <input type="number" min={1} className="field mt-1" value={end} onChange={(e) => setEnd(e.target.value)} />
          </label>
        </div>
        <label className="block">
          <span className="text-[12px] text-ink-600">摘要（可选）</span>
          <textarea
            className="field mt-1 min-h-[72px]"
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            maxLength={400}
            placeholder="这个节点推进了什么冲突，结束时留下什么"
          />
        </label>
        <p className="text-[10.5px] text-ink-400">当前作品共 {chapterCount} 章，区间超出会在结构诊断里提示。</p>
      </div>
    </Modal>
  );
}
