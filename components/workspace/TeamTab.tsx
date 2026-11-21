'use client';

import { useEffect, useMemo, useState, useTransition } from 'react';
import type { ReactNode } from 'react';
import {
  Activity,
  ArrowRight,
  Bot,
  Check,
  CheckCircle2,
  CircleDashed,
  CircleDot,
  ClipboardCheck,
  Clock,
  Copy,
  Crown,
  Eye,
  FolderTree,
  LayoutGrid,
  MessageSquare,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  Trash2,
  UserPlus,
  UserRound,
  Wand2,
} from 'lucide-react';
import type { WorkspaceData } from '@/lib/workspace';
import type { ChapterAssignment } from '@/lib/types';
import { Badge, Card, EmptyState, SectionHeading } from '@/components/ui/primitives';
import { ConfirmButton, Modal } from '@/components/ui/Modal';
import { Select } from '@/components/ui/Select';
import { ChipGroup } from '@/components/ui/ChipGroup';
import { PillNav } from '@/components/ui/PillNav';
import { PreviewPick } from '@/components/ui/PreviewPanel';
import { useToast } from '@/components/ui/Toast';
import { cn, parseJSON, timeAgo } from '@/lib/utils';
import { ACTIVITY_LABEL, type ActivityAction } from '@/lib/activity-labels';
import {
  addWorkMember,
  createAgentTask,
  deleteDepartment,
  finishAgentTask,
  removeWorkMember,
  runAgentFlow,
  saveDepartment,
  toggleWorkSkill,
} from '@/lib/actions/team';
import { deleteAssignmentAction, saveAssignmentAction, setAssignmentStatusAction } from '@/lib/actions/assignments';
import {
  applyAssignmentSuggestionsAction,
  continueWithStyleAction,
  deleteWorkGroupAction,
  markCommentAddressedAction,
  reviewAssignmentAction,
  saveProposalDraftAction,
  saveWorkGroupAction,
  submitAssignmentAction,
  suggestAssignmentsAction,
  updateWorkMemberAction,
} from '@/lib/actions/collab';
import { replyCommentAction, setCommentResolvedAction } from '@/lib/actions/comments';
import { getChapterContentAction } from '@/lib/actions/write';

const ROLE_LABEL: Record<string, string> = { owner: '所有者', editor: '可编辑', reviewer: '可审阅', viewer: '只读' };
const ROLE_HINT: Record<string, string> = {
  editor: '改正文、写章节、用 AI',
  reviewer: '批注、通过/打回，不能改正文',
  viewer: '只读与查看进度',
};
const ROLE_TONE: Record<string, 'ink' | 'green' | 'amber' | 'default'> = {
  owner: 'ink',
  editor: 'green',
  reviewer: 'amber',
  viewer: 'default',
};

const STATUS_META: Record<
  string,
  { label: string; tone: 'default' | 'amber' | 'ink' | 'green' | 'red'; empty: string; icon: ReactNode }
> = {
  todo: { label: '待办', tone: 'default', empty: '暂无待办任务', icon: <CircleDashed size={9} /> },
  doing: { label: '进行中', tone: 'amber', empty: '没有人在写', icon: <CircleDot size={9} /> },
  review: { label: '待审', tone: 'ink', empty: '本卷暂无待审章节', icon: <Eye size={9} /> },
  approved: { label: '已通过', tone: 'green', empty: '还没有通过的章节', icon: <CheckCircle2 size={9} /> },
  done: { label: '已完成', tone: 'green', empty: '还没有完成的章节', icon: <Check size={9} /> },
};
const COLUMNS: (keyof typeof STATUS_META)[] = ['todo', 'doing', 'review', 'approved', 'done'];

function scopeText(raw?: string) {
  const ids = parseJSON<number[]>(raw, []);
  return ids.length ? ids.join(', ') : '全部';
}

/** 标题里自带「第N章」时不要再拼一遍 */
function chapterName(title: string) {
  return title.replace(/^第\s*\d+\s*章[\s·:：.-]*/, '').trim() || title;
}

function dayKey(raw: string) {
  return raw.slice(0, 10);
}

function dayLabel(raw: string) {
  const key = dayKey(raw);
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const d = new Date(`${key}T00:00:00`);
  if (key === today) return '今天';
  const y = new Date(now.getTime() - 86400000);
  const yesterday = `${y.getFullYear()}-${String(y.getMonth() + 1).padStart(2, '0')}-${String(y.getDate()).padStart(2, '0')}`;
  if (key === yesterday) return '昨天';
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日`;
}

function clock(raw: string) {
  return raw.slice(11, 16);
}

type Suggestion = {
  chapter_idx: number;
  chapter_id: number | null;
  chapter_title: string;
  assignee_id: number;
  assignee_name: string;
  assignee_email: string;
  reviewer_id: number | null;
  reviewer_name: string;
  reason: string;
  due_date: string;
};

type FlowStepView = { name: string; duty: string; status: string; log: string; output: string; via?: string; cost?: number; deptId?: number | null };

/** 兼容旧版步骤 JSON（无 via 字段）与新版（含真实模型产出），坏数据按空处理不阻塞页面 */
function parseFlowSteps(raw: string | null | undefined): FlowStepView[] {
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    return arr
      .filter((s) => s && typeof s === 'object')
      .map((s) => ({
        name: String(s.name ?? ''),
        duty: String(s.duty ?? ''),
        status: String(s.status ?? 'done'),
        log: String(s.log ?? ''),
        output: String(s.output ?? ''),
        via: typeof s.via === 'string' ? s.via : undefined,
        cost: typeof s.cost === 'number' ? s.cost : undefined,
        deptId: typeof s.deptId === 'number' ? s.deptId : null,
      }));
  } catch {
    return [];
  }
}

function clampText(text: string, max: number) {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

export default function TeamTab({ data }: { data: WorkspaceData }) {
  const { work, workOwner, workMembers, workGroups, assignments, comments, chapters, activities, departments, agentTasks } = data;
  const textModels = data.models.filter((m) => m.kind === 'text' && m.enabled);
  const canEdit = data.workRole === 'owner' || data.workRole === 'editor';
  const canManage = !!data.canManageMembers;
  const canReview = data.workRole === 'owner' || data.workRole === 'reviewer';
  const [page, setPage] = useState('board');
  const [boardStatus, setBoardStatus] = useState('all');
  const [boardQuery, setBoardQuery] = useState('');
  const [commentScope, setCommentScope] = useState<'open' | 'all'>('open');
  const [activityKind, setActivityKind] = useState('all');
  const [agentChapter, setAgentChapter] = useState('');
  const [pending, start] = useTransition();
  const { toast } = useToast();

  // 五个二级页来回切换（甚至切到别的作品 Tab 再回来）时，保留上次的页与筛选
  useEffect(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem('lj-team-ui') || '{}');
      if (saved.page) setPage(saved.page);
      if (saved.boardStatus) setBoardStatus(saved.boardStatus);
      if (saved.commentScope === 'all' || saved.commentScope === 'open') setCommentScope(saved.commentScope);
      if (saved.activityKind) setActivityKind(saved.activityKind);
    } catch {
      /* 隐私模式下 sessionStorage 不可用，忽略 */
    }
  }, []);
  useEffect(() => {
    try {
      sessionStorage.setItem('lj-team-ui', JSON.stringify({ page, boardStatus, commentScope, activityKind }));
    } catch {
      /* 同上 */
    }
  }, [page, boardStatus, commentScope, activityKind]);

  const memberName = (id?: number | null) => {
    if (!id) return '未指定';
    if (id === workOwner?.id) return workOwner?.name || workOwner?.email || '所有者';
    const m = workMembers.find((x) => x.user_id === id);
    return m ? m.name || m.email : `用户 #${id}`;
  };
  const members = useMemo(
    () => (workOwner ? [{ id: workOwner.id, name: workOwner.name, email: workOwner.email, role: 'owner' }] : []).concat(
      workMembers.map((m) => ({ id: m.user_id, name: m.name, email: m.email, role: m.role }))
    ),
    [workOwner, workMembers]
  );
  const assigneeOptions = members
    .filter((m) => m.role === 'owner' || m.role === 'editor')
    .map((m) => ({ value: String(m.id), label: `${m.name || m.email}`, hint: ROLE_LABEL[m.role] }));
  const reviewerOptions = [{ value: '0', label: '暂不指定' }].concat(
    members
      .filter((m) => m.role === 'owner' || m.role === 'reviewer' || m.role === 'editor')
      .map((m) => ({ value: String(m.id), label: `${m.name || m.email}`, hint: ROLE_LABEL[m.role] }))
  );

  const chapterOf = (id: number | null) => (id ? chapters.find((c) => c.id === id) : null);
  const pendingReview = assignments.filter((a) => a.status === 'review').length;
  const openComments = comments.filter((c) => !c.parent_id && !c.resolved).length;
  const boardCount = assignments.filter((a) => a.status !== 'done').length;

  const query = boardQuery.trim().toLowerCase();
  const boardAssignments = assignments.filter((a) => {
    if (boardStatus !== 'all' && a.status !== boardStatus) return false;
    if (!query) return true;
    const ch = chapterOf(a.chapter_id);
    return [a.title, ch ? `第 ${ch.idx} 章 ${chapterName(ch.title)}` : '', memberName(a.assignee_id), memberName(a.reviewer_id), a.note || '']
      .join(' ')
      .toLowerCase()
      .includes(query);
  });

  const ACTIVITY_KINDS = [
    { value: 'all', label: '全部' },
    { value: 'task', label: '任务' },
    { value: 'review', label: '审阅批注' },
    { value: 'member', label: '成员' },
    { value: 'ai', label: 'AI' },
    { value: 'work', label: '作品' },
  ];
  const activityKindOf = (action: string) => {
    if (['task_assign', 'task_status', 'task_delete'].includes(action)) return 'task';
    if (['chapter_review_pass', 'chapter_review_rework', 'comment_add', 'comment_addressed', 'comment_resolve'].includes(action)) return 'review';
    if (['member_add', 'member_role', 'member_remove'].includes(action)) return 'member';
    if (['chat_apply', 'summary_confirm', 'memory_accept', 'long_memory'].includes(action)) return 'ai';
    return 'work';
  };
  const shownActivities = activities.filter((a) => activityKind === 'all' || activityKindOf(a.action) === activityKind);
  const activityDays = shownActivities.reduce<{ day: string; items: typeof shownActivities }[]>((acc, a) => {
    const key = dayKey(a.created_at);
    const last = acc[acc.length - 1];
    if (last && last.day === key) last.items.push(a);
    else acc.push({ day: key, items: [a] });
    return acc;
  }, []);

  // —— 任务表单 ——
  const [assignForm, setAssignForm] = useState<null | {
    id?: number;
    chapterId: string;
    assigneeId: string;
    reviewerId: string;
    title: string;
    note: string;
    dueDate: string;
  }>(null);
  const openAssign = (a?: ChapterAssignment) =>
    setAssignForm({
      id: a?.id,
      chapterId: a?.chapter_id ? String(a.chapter_id) : '',
      assigneeId: a ? String(a.assignee_id) : String(workOwner?.id ?? ''),
      reviewerId: a?.reviewer_id ? String(a.reviewer_id) : '0',
      title: a?.title || '',
      note: a?.note || '',
      dueDate: a?.due_date || '',
    });

  const saveAssign = () =>
    start(async () => {
      if (!assignForm) return;
      const chapterId = Number(assignForm.chapterId) || null;
      const chapter = chapterId ? chapters.find((c) => c.id === chapterId) : null;
      const res = await saveAssignmentAction(work.id, {
        id: assignForm.id,
        chapterId,
        assigneeId: Number(assignForm.assigneeId),
        reviewerId: Number(assignForm.reviewerId) || null,
        title: assignForm.title.trim() || (chapter ? `第 ${chapter.idx} 章《${chapterName(chapter.title)}》` : ''),
        note: assignForm.note,
        dueDate: assignForm.dueDate || null,
      });
      if (!res.ok) return toast(res.error || '保存失败', 'error');
      toast(assignForm.id ? '任务已更新' : '任务已指派', 'success');
      setAssignForm(null);
    });

  // —— 审阅 ——
  const [reviewTarget, setReviewTarget] = useState<null | { id: number; title: string; note: string }>(null);
  const doReview = (verdict: 'pass' | 'rework') =>
    start(async () => {
      if (!reviewTarget) return;
      const res = await reviewAssignmentAction(work.id, reviewTarget.id, verdict, reviewTarget.note);
      if (!res.ok) return toast(res.error || '审阅失败', 'error');
      toast(verdict === 'pass' ? '已通过（不会自动定稿）' : '已打回，任务回到进行中', 'success');
      setReviewTarget(null);
    });

  // —— 成员范围 ——
  const [memberForm, setMemberForm] = useState<null | {
    userId: number;
    email: string;
    role: string;
    groupId: string;
    volumes: string;
    chapters: string;
    styleId: string;
  }>(null);
  const saveMember = () =>
    start(async () => {
      if (!memberForm) return;
      const res = await updateWorkMemberAction(work.id, memberForm.userId, {
        role: memberForm.role,
        groupId: Number(memberForm.groupId) || null,
        scopeVolumes: memberForm.volumes,
        scopeChapters: memberForm.chapters,
        styleProfileId: Number(memberForm.styleId) || null,
      });
      if (!res.ok) return toast(res.error || '保存失败', 'error');
      // 明确回执：谁的权限、变成什么、范围到哪，避免「改了但不确定生效」
      toast(
        `${memberForm.email}：${ROLE_LABEL[memberForm.role] || memberForm.role} · 卷 ${memberForm.volumes.trim() || '全部'} · 章 ${memberForm.chapters.trim() || '全部'}，已生效`,
        'success'
      );
      setMemberForm(null);
    });

  // —— 分组 ——
  const [groupForm, setGroupForm] = useState<null | {
    id?: number;
    name: string;
    duty: string;
    volumes: string;
    chapters: string;
    lead: string;
  }>(null);
  const saveGroup = () =>
    start(async () => {
      if (!groupForm) return;
      const res = await saveWorkGroupAction(work.id, {
        id: groupForm.id,
        name: groupForm.name,
        duty: groupForm.duty,
        scopeVolumes: groupForm.volumes,
        scopeChapters: groupForm.chapters,
        leadUserId: Number(groupForm.lead) || null,
      });
      if (!res.ok) return toast(res.error || '保存失败', 'error');
      toast('分组已保存', 'success');
      setGroupForm(null);
    });

  // —— 邀请 ——
  const [invite, setInvite] = useState({ email: '', role: 'editor' });
  const sendInvite = () =>
    start(async () => {
      const res = await addWorkMember(work.id, invite.email.trim(), invite.role as 'editor' | 'reviewer' | 'viewer');
      if (!res.ok) return toast(res.error || '邀请失败', 'error');
      toast('已加入协作', 'success');
      setInvite({ email: '', role: 'editor' });
    });

  // —— 批注 ——
  const [replyTarget, setReplyTarget] = useState<null | { id: number; quote: string; note: string }>(null);
  const topComments = comments.filter((c) => !c.parent_id);
  const repliesOf = (id: number) => comments.filter((c) => c.parent_id === id).sort((a, b) => a.id - b.id);
  const shownComments = commentScope === 'open' ? topComments.filter((c) => !c.resolved) : topComments;
  const [compareOpen, setCompareOpen] = useState<number | null>(null);
  const [chapterTexts, setChapterTexts] = useState<Record<number, string>>({});
  const loadChapterText = async (chapterId: number) => {
    if (chapterTexts[chapterId] !== undefined) return;
    const res = await getChapterContentAction(chapterId);
    setChapterTexts((prev) => ({ ...prev, [chapterId]: res.ok ? res.content ?? '' : '' }));
  };

  // —— AI 分派 ——
  const [aiModel, setAiModel] = useState<number>(data.preferredModelId ?? textModels[0]?.id ?? 0);
  const [suggestions, setSuggestions] = useState<Suggestion[] | null>(null);
  const [picked, setPicked] = useState<number[]>([]);
  const [suggestLoading, setSuggestLoading] = useState(false);
  const runSuggestions = async () => {
    setSuggestLoading(true);
    const res = await suggestAssignmentsAction(work.id, aiModel || null);
    setSuggestLoading(false);
    if (!res.ok) return toast(res.error || '生成失败', 'error');
    setSuggestions(res.suggestions);
    setPicked(res.suggestions.map((_, i) => i));
    toast(`已生成 ${res.suggestions.length} 条建议 · ${res.cost} 积分`, 'success');
  };
  const applySuggestions = () =>
    start(async () => {
      if (!suggestions) return;
      const items = picked
        .map((i) => suggestions[i])
        .filter(Boolean)
        .map((s) => ({
          chapter_id: Number(s.chapter_id),
          assignee_id: s.assignee_id,
          reviewer_id: s.reviewer_id,
          reason: s.reason,
          due_date: s.due_date,
        }));
      const res = await applyAssignmentSuggestionsAction(work.id, items);
      if (!res.ok) return toast(res.error || '采纳失败', 'error');
      const skipped = Math.max(0, suggestions.length - items.length);
      toast(
        skipped ? `已分派 ${res.created} 个任务，跳过 ${skipped} 条建议（未勾选，不会写入）` : `已分派 ${res.created} 个任务`,
        'success'
      );
      setSuggestions(null);
      setPicked([]);
    });

  // —— 按文风续写 ——
  const [styleForm, setStyleForm] = useState<null | {
    memberId: string;
    chapterId: string;
    requirement: string;
    result: string;
    meta: string;
  }>(null);
  const styleMembers = workMembers
    .filter((m) => m.style_profile_id)
    .map((m) => ({
      value: String(m.user_id),
      label: m.name || m.email,
      hint: data.styleProfiles.find((p) => p.id === m.style_profile_id)?.name || '已绑定文风',
    }));
  const runStyle = async () => {
    if (!styleForm) return;
    const memberId = Number(styleForm.memberId);
    const chapterId = Number(styleForm.chapterId);
    if (!memberId || !chapterId) return toast('先选成员与章节', 'error');
    setStyleForm({ ...styleForm, result: '', meta: '' });
    const res = await continueWithStyleAction(work.id, chapterId, memberId, styleForm.requirement, aiModel || null);
    if (!res.ok) return toast(res.error || '续写失败', 'error');
    setStyleForm({ ...styleForm, result: res.content, meta: `${res.model} · ${res.cost} 积分` });
  };
  const saveStyleDraft = () =>
    start(async () => {
      if (!styleForm?.result) return;
      const res = await saveProposalDraftAction(work.id, Number(styleForm.chapterId) || null, styleForm.result);
      if (!res.ok) return toast(res.error || '保存失败', 'error');
      toast('已存进草稿箱', 'success');
    });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PillNav
          ariaLabel="协作引擎分区"
          value={page}
          onChange={setPage}
          items={[
            { key: 'board', label: `看板 ${boardCount}`, icon: <LayoutGrid size={12} /> },
            { key: 'team', label: '成员与团队', icon: <UserRound size={12} /> },
            {
              key: 'review',
              label: `审阅批注${pendingReview + openComments ? ` ${pendingReview + openComments}` : ''}`,
              icon: <ClipboardCheck size={12} />,
            },
            { key: 'activity', label: '动态', icon: <Activity size={12} /> },
            { key: 'ai', label: 'AI 协作', icon: <Bot size={12} /> },
          ]}
        />
        {canEdit && page === 'board' && (
          <button type="button" className="btn-primary max-sm:w-full" onClick={() => openAssign()}>
            <Plus size={13} />
            新建任务
          </button>
        )}
      </div>

      {/* ───────── 看板 ───────── */}
      {page === 'board' && (
        <>
          {assignments.length === 0 ? (
            <EmptyState
              icon={<LayoutGrid size={18} />}
              title="还没有分派任务"
              desc="把章节拆成任务、指定执行者与审阅人，进度会汇总到这块看板。"
              action={
                canEdit ? (
                  <button type="button" className="btn-secondary" onClick={() => openAssign()}>
                    指派第一个任务
                  </button>
                ) : undefined
              }
            />
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative w-full sm:w-[240px]">
                  <Search size={11} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-300" />
                  <input
                    className="field !h-8 !pl-7 !text-[10.5px]"
                    value={boardQuery}
                    onChange={(e) => setBoardQuery(e.target.value)}
                    placeholder="搜索章节、任务或成员"
                    aria-label="搜索任务"
                  />
                </div>
                <ChipGroup
                  ariaLabel="按状态筛选"
                  value={boardStatus}
                  onChange={setBoardStatus}
                  options={['all', ...COLUMNS].map((k) => ({
                    value: k,
                    label: k === 'all' ? `全部 ${assignments.length}` : `${STATUS_META[k].label} ${assignments.filter((a) => a.status === k).length}`,
                  }))}
                />
                {(boardQuery || boardStatus !== 'all') && (
                  <span className="text-[9.5px] text-ink-400">
                    匹配 {boardAssignments.length} 条
                    <button
                      type="button"
                      onClick={() => {
                        setBoardQuery('');
                        setBoardStatus('all');
                      }}
                      className="ml-1 text-seal-600 hover:text-seal-700"
                    >
                      清除筛选
                    </button>
                  </span>
                )}
              </div>

              <div className="space-y-2 lg:hidden">
                {boardAssignments.map((a) => (
                  <BoardCard
                    key={a.id}
                    a={a}
                    chapter={chapterOf(a.chapter_id)}
                    status={STATUS_META[a.status] || STATUS_META.todo}
                    assignee={memberName(a.assignee_id)}
                    reviewer={a.reviewer_id ? memberName(a.reviewer_id) : ''}
                    canEdit={canEdit}
                    canReview={canReview}
                    isAssignee={a.assignee_id === data.viewerId}
                    onEdit={() => openAssign(a)}
                    onStatus={(s) => start(async () => {
                      const res = await setAssignmentStatusAction(work.id, a.id, s);
                      if (!res.ok) toast(res.error || '更新失败', 'error');
                    })}
                    onSubmit={() => start(async () => {
                      const res = await submitAssignmentAction(work.id, a.id);
                      if (!res.ok) toast(res.error || '提交失败', 'error');
                      else toast('已提交审阅', 'success');
                    })}
                    onReview={() => setReviewTarget({ id: a.id, title: a.title, note: '' })}
                    onDelete={() => start(async () => {
                      const res = await deleteAssignmentAction(work.id, a.id);
                      if (!res.ok) toast(res.error || '删除失败', 'error');
                    })}
                  />
                ))}
                {!boardAssignments.length && (
                  <p className="rounded-xl border border-dashed border-ink-900/10 px-3 py-8 text-center text-[10.5px] text-ink-400">
                    没有匹配的任务，换个关键词或清除筛选。
                  </p>
                )}
              </div>

              <div className="hidden gap-3 lg:grid lg:grid-cols-5">
                {COLUMNS.map((key) => {
                  const list = boardAssignments.filter((a) => a.status === key);
                  return (
                    <div key={key} className="min-w-0">
                      <div className="mb-2 flex items-center justify-between px-1">
                        <span className="flex items-center gap-1 text-[11.5px] font-medium text-ink-700">
                          {STATUS_META[key].icon}
                          {STATUS_META[key].label}
                          <span className="font-normal text-ink-400">{list.length}</span>
                        </span>
                      </div>
                      <div className="max-h-[calc(100dvh-360px)] space-y-2 overflow-y-auto pr-0.5">
                        {list.map((a) => (
                          <BoardCard
                            key={a.id}
                            a={a}
                            chapter={chapterOf(a.chapter_id)}
                            status={STATUS_META[a.status] || STATUS_META.todo}
                            assignee={memberName(a.assignee_id)}
                            reviewer={a.reviewer_id ? memberName(a.reviewer_id) : ''}
                            canEdit={canEdit}
                            canReview={canReview}
                            isAssignee={a.assignee_id === data.viewerId}
                            compact
                            onEdit={() => openAssign(a)}
                            onStatus={(s) => start(async () => {
                              const res = await setAssignmentStatusAction(work.id, a.id, s);
                              if (!res.ok) toast(res.error || '更新失败', 'error');
                            })}
                            onSubmit={() => start(async () => {
                              const res = await submitAssignmentAction(work.id, a.id);
                              if (!res.ok) toast(res.error || '提交失败', 'error');
                              else toast('已提交审阅', 'success');
                            })}
                            onReview={() => setReviewTarget({ id: a.id, title: a.title, note: '' })}
                            onDelete={() => start(async () => {
                              const res = await deleteAssignmentAction(work.id, a.id);
                              if (!res.ok) toast(res.error || '删除失败', 'error');
                            })}
                          />
                        ))}
                        {!list.length && (
                          <p className="rounded-xl border border-dashed border-ink-900/10 px-2 py-5 text-center text-[9.5px] leading-relaxed text-ink-400">
                            {boardQuery || boardStatus !== 'all' ? '没有匹配的任务' : STATUS_META[key].empty}
                          </p>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </>
      )}

      {/* ───────── 成员与团队 ───────── */}
      {page === 'team' && (
        <div className="grid gap-4 xl:grid-cols-[1.15fr_1fr]">
          <Card>
            <SectionHeading
              title="成员"
              desc="角色决定能做什么：可编辑写正文，可审阅批注与通过/打回，只读只能看。"
            />
            <div className="space-y-2">
              {workOwner && (
                <div className="flex items-center justify-between gap-3 rounded-xl border border-ink-900/[0.06] bg-white/60 px-3 py-2.5">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="grid h-8 w-8 place-items-center rounded-full bg-ink-900 text-[11px] font-semibold text-white">
                      {(workOwner.name || workOwner.email).slice(0, 1)}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-[12.5px] font-medium text-ink-900">{workOwner.name || workOwner.email}</p>
                      <p className="truncate text-[9.5px] text-ink-400">{workOwner.email}</p>
                    </div>
                  </div>
                  <Badge tone="ink">
                    <Crown size={10} className="mr-0.5" /> 所有者
                  </Badge>
                </div>
              )}
              {workMembers.map((m) => {
                const group = workGroups.find((g) => g.id === m.group_id);
                const style = data.styleProfiles.find((p) => p.id === m.style_profile_id);
                return (
                  <div key={m.user_id} className="rounded-xl border border-ink-900/[0.06] bg-white/60 px-3 py-2.5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-seal-50 text-[11px] font-semibold text-seal-600">
                          {(m.name || m.email).slice(0, 1)}
                        </span>
                        <div className="min-w-0">
                          <p className="truncate text-[12.5px] font-medium text-ink-900">{m.name || m.email}</p>
                          <p className="truncate text-[9.5px] text-ink-400">
                            {m.email}
                            {group ? ` · ${group.name}` : ''}
                            {style ? ` · 文风：${style.name}` : ''}
                          </p>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <Badge tone={ROLE_TONE[m.role] || 'default'}>{ROLE_LABEL[m.role] || m.role}</Badge>
                        {canManage && (
                          <>
                            <button
                              type="button"
                              className="inline-flex items-center gap-1 rounded-full border border-ink-900/10 px-2 py-1 text-[9px] text-ink-500 transition hover:border-ink-900/20 hover:text-ink-800"
                              aria-label={`调整 ${m.email} 的协作范围`}
                              title="改角色与可编辑的卷/章范围"
                              onClick={() =>
                                setMemberForm({
                                  userId: m.user_id,
                                  email: m.email,
                                  role: m.role,
                                  groupId: m.group_id ? String(m.group_id) : '0',
                                  volumes: scopeText(m.scope_volumes) === '全部' ? '' : scopeText(m.scope_volumes),
                                  chapters: scopeText(m.scope_chapters) === '全部' ? '' : scopeText(m.scope_chapters),
                                  styleId: m.style_profile_id ? String(m.style_profile_id) : '0',
                                })
                              }
                            >
                              <Pencil size={10} />
                              <span className="max-sm:hidden">编辑范围</span>
                            </button>
                            <ConfirmButton
                              className="rounded-full p-1.5 text-ink-400 transition hover:bg-seal-50 hover:text-seal-600"
                              title="移除成员"
                              desc={`确定把 ${m.email} 移出这个作品？对方将立即失去访问权限。`}
                              confirmText="移除"
                              onConfirm={() =>
                                start(async () => {
                                  const res = await removeWorkMember(work.id, m.user_id);
                                  if (!res.ok) toast(res.error || '移除失败', 'error');
                                  else toast(`已移除 ${m.email}，对方已失去该作品访问权限`, 'success');
                                })
                              }
                            >
                              <Trash2 size={13} />
                            </ConfirmButton>
                          </>
                        )}
                      </div>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[9.5px] text-ink-500">
                      <span className="rounded-full bg-ink-900/[0.04] px-2 py-0.5">卷 {scopeText(m.scope_volumes)}</span>
                      <span className="rounded-full bg-ink-900/[0.04] px-2 py-0.5">章 {scopeText(m.scope_chapters)}</span>
                      <span className="text-ink-400">{ROLE_HINT[m.role]}</span>
                    </div>
                  </div>
                );
              })}
              {!workMembers.length && (
                <p className="rounded-xl border border-dashed border-ink-900/10 px-3 py-6 text-center text-[10.5px] text-ink-400">
                  还没有协作成员。邀请后可按角色限制能做什么。
                </p>
              )}
            </div>

            {canManage && (
              <div className="mt-4 flex flex-col gap-2 rounded-xl bg-ink-900/[0.025] p-3 sm:flex-row sm:items-end">
                <label className="min-w-0 flex-1">
                  <span className="mb-1 block text-[10px] text-ink-500">成员邮箱</span>
                  <input
                    className="field"
                    value={invite.email}
                    onChange={(e) => setInvite({ ...invite, email: e.target.value })}
                    placeholder="对方注册用的邮箱"
                    inputMode="email"
                  />
                </label>
                <div className="sm:w-32">
                  <span className="mb-1 block text-[10px] text-ink-500">角色</span>
                  <Select
                    value={invite.role}
                    onChange={(v) => setInvite({ ...invite, role: v })}
                    options={[
                      { value: 'editor', label: '可编辑', hint: '写正文' },
                      { value: 'reviewer', label: '可审阅', hint: '批注/通过打回' },
                      { value: 'viewer', label: '只读', hint: '仅查看' },
                    ]}
                  />
                </div>
                <button type="button" className="btn-primary" disabled={pending} onClick={sendInvite}>
                  <UserPlus size={13} />
                  邀请
                </button>
              </div>
            )}
          </Card>

          <Card>
            <SectionHeading
              title="分组与职责"
              desc="按卷/章划定范围，分派时只会落在职责范围内的人。"
              action={
                canEdit ? (
                  <button type="button" className="btn-secondary !px-3 !py-1.5 !text-[11px]" onClick={() => setGroupForm({ name: '', duty: '', volumes: '', chapters: '', lead: '' })}>
                    <Plus size={12} />
                    新建分组
                  </button>
                ) : undefined
              }
            />
            <div className="space-y-2">
              {workGroups.map((g) => {
                const count = workMembers.filter((m) => m.group_id === g.id).length;
                return (
                  <div key={g.id} className="rounded-xl border border-ink-900/[0.06] bg-white/60 p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <FolderTree size={14} className="text-seal-500" />
                        <p className="truncate text-[12px] font-medium text-ink-900">{g.name}</p>
                        <Badge>{count} 人</Badge>
                      </div>
                      {canEdit && (
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            className="rounded-full p-1.5 text-ink-400 transition hover:bg-ink-900/5 hover:text-ink-800"
                            aria-label={`编辑分组 ${g.name}`}
                            onClick={() =>
                              setGroupForm({
                                id: g.id,
                                name: g.name,
                                duty: g.duty,
                                volumes: scopeText(g.scope_volumes) === '全部' ? '' : scopeText(g.scope_volumes),
                                chapters: scopeText(g.scope_chapters) === '全部' ? '' : scopeText(g.scope_chapters),
                                lead: g.lead_user_id ? String(g.lead_user_id) : '0',
                              })
                            }
                          >
                            <Wand2 size={13} />
                          </button>
                          <ConfirmButton
                            className="rounded-full p-1.5 text-ink-400 transition hover:bg-seal-50 hover:text-seal-600"
                            title="删除分组"
                            desc={`删除「${g.name}」后，组内成员会变回未分组，不会删除成员。`}
                            confirmText="删除"
                            onConfirm={() =>
                              start(async () => {
                                const res = await deleteWorkGroupAction(work.id, g.id);
                                if (!res.ok) toast(res.error || '删除失败', 'error');
                              })
                            }
                          >
                            <Trash2 size={13} />
                          </ConfirmButton>
                        </div>
                      )}
                    </div>
                    {g.duty && <p className="mt-1 text-[10.5px] leading-relaxed text-ink-500">{g.duty}</p>}
                    <div className="mt-1.5 flex flex-wrap gap-1.5 text-[9.5px] text-ink-500">
                      <span className="rounded-full bg-ink-900/[0.04] px-2 py-0.5">卷 {scopeText(g.scope_volumes)}</span>
                      <span className="rounded-full bg-ink-900/[0.04] px-2 py-0.5">章 {scopeText(g.scope_chapters)}</span>
                      {g.lead_user_id && <span className="rounded-full bg-ink-900/[0.04] px-2 py-0.5">负责人 {memberName(g.lead_user_id)}</span>}
                    </div>
                  </div>
                );
              })}
              {!workGroups.length && (
                <p className="rounded-xl border border-dashed border-ink-900/10 px-3 py-6 text-center text-[10.5px] text-ink-400">
                  还没有分组。可以按「主线组 / 支线组」或按卷拆分，分派时更方便。
                </p>
              )}
            </div>
          </Card>
        </div>
      )}

      {/* ───────── 审阅批注 ───────── */}
      {page === 'review' && (
        <div className="grid gap-4 xl:grid-cols-[1fr_1.05fr]">
          <Card>
            <SectionHeading title="待审任务" desc="审阅通过只标记任务，不改正文也不定稿；定稿仍只由所有者执行。" />
            <div className="space-y-2">
              {assignments.filter((a) => a.status === 'review').map((a) => (
                <div key={a.id} className="rounded-xl border border-seal-500/20 bg-white/70 p-3">
                  <p className="text-[12px] font-medium text-ink-900">{a.title}</p>
                  <p className="mt-0.5 text-[10px] text-ink-400">
                    {chapterOf(a.chapter_id) ? `第 ${chapterOf(a.chapter_id)!.idx} 章 · ` : ''}
                    {memberName(a.assignee_id)} 提交 · 审阅人 {a.reviewer_id ? memberName(a.reviewer_id) : '未指定'}
                  </p>
                  {(a.review_note || a.note) && <p className="mt-1 text-[10px] leading-relaxed text-ink-500">{a.review_note || a.note}</p>}
                  {canReview && (
                    <div className="mt-2 flex flex-wrap gap-2">
                      <button type="button" className="btn-secondary !px-2.5 !py-1 !text-[10.5px]" onClick={() => setReviewTarget({ id: a.id, title: a.title, note: '' })}>
                        <MessageSquare size={11} />
                        写意见
                      </button>
                      <button
                        type="button"
                        className="btn-primary !px-2.5 !py-1 !text-[10.5px]"
                        disabled={pending}
                        onClick={() =>
                          start(async () => {
                            const res = await reviewAssignmentAction(work.id, a.id, 'pass');
                            if (!res.ok) toast(res.error || '审阅失败', 'error');
                            else toast('已通过（不会自动定稿）', 'success');
                          })
                        }
                      >
                        <Check size={11} />
                        通过
                      </button>
                    </div>
                  )}
                </div>
              ))}
              {!assignments.some((a) => a.status === 'review') && (
                <p className="rounded-xl border border-dashed border-ink-900/10 px-3 py-6 text-center text-[10.5px] text-ink-400">
                  没有待审任务。执行者提交后会出现在这里。
                </p>
              )}
              {assignments.filter((a) => a.status === 'approved').length > 0 && (
                <div className="pt-1">
                  <p className="mb-1.5 text-[10px] font-medium text-ink-500">最近通过</p>
                  {assignments
                    .filter((a) => a.status === 'approved')
                    .slice(0, 5)
                    .map((a) => (
                      <div key={a.id} className="flex items-center justify-between gap-2 border-b border-ink-900/[0.04] py-1.5 last:border-0">
                        <span className="truncate text-[10.5px] text-ink-600">{a.title}</span>
                        <span className="shrink-0 text-[9px] text-ink-400">{a.reviewed_at ? timeAgo(a.reviewed_at) : '已通过'}</span>
                      </div>
                    ))}
                </div>
              )}
            </div>
          </Card>

          <Card>
            <SectionHeading
              title="批注流转"
              desc="谁提、正文改没改、是否解决，分开记录。"
              action={
                <ChipGroup
                  ariaLabel="批注筛选"
                  value={commentScope}
                  onChange={(v) => setCommentScope(v as 'open' | 'all')}
                  options={[
                    { value: 'open', label: `未解决 ${openComments}` },
                    { value: 'all', label: `全部 ${topComments.length}` },
                  ]}
                />
              }
            />
            <div className="space-y-2">
              {shownComments.slice(0, 30).map((c) => {
                const chapter = chapters.find((x) => x.id === c.chapter_id);
                const replies = repliesOf(c.id);
                const state = c.resolved ? 'resolved' : c.addressed_at ? 'pending' : 'open';
                const isComparing = compareOpen === c.id;
                const loaded = chapterTexts[c.chapter_id] !== undefined;
                const paragraphs = loaded ? chapterTexts[c.chapter_id].split(/\n{2,}/) : [];
                const current = paragraphs[c.paragraph_index] ?? '';
                const quoteStill = loaded && c.quote ? chapterTexts[c.chapter_id].includes(c.quote) : null;
                return (
                  <div
                    key={c.id}
                    className={cn(
                      'rounded-xl border p-3',
                      state === 'resolved'
                        ? 'border-ink-900/[0.05] bg-white/40'
                        : state === 'pending'
                          ? 'border-[#e3caa0] bg-[#fdfaf3]/70'
                          : 'border-seal-500/20 bg-white/70'
                    )}
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[10.5px] font-medium text-ink-800">{c.user_name || `用户 #${c.user_id}`}</span>
                      {chapter && <Badge>{`第 ${chapter.idx} 章 · 第 ${c.paragraph_index + 1} 段`}</Badge>}
                      {state === 'resolved' && (
                        <Badge tone="green">
                          <span className="inline-flex items-center gap-0.5">
                            <CheckCircle2 size={9} /> 已解决
                          </span>
                        </Badge>
                      )}
                      {state === 'pending' && (
                        <Badge tone="amber">
                          <span className="inline-flex items-center gap-0.5">
                            <Clock size={9} /> 已改待确认
                          </span>
                        </Badge>
                      )}
                      {state === 'open' && (
                        <Badge>
                          <span className="inline-flex items-center gap-0.5">
                            <CircleDashed size={9} /> 未改
                          </span>
                        </Badge>
                      )}
                      <span className="ml-auto text-[9px] text-ink-400">{timeAgo(c.created_at)}</span>
                    </div>

                    {c.quote && (
                      <div className="mt-2 rounded-lg border-l-2 border-seal-400/70 bg-seal-500/[0.03] px-2.5 py-1.5">
                        <p className="text-[8.5px] font-medium tracking-wide text-ink-400">原文摘录</p>
                        <p className="mt-0.5 break-words text-[10.5px] leading-relaxed text-ink-600">{c.quote}</p>
                      </div>
                    )}
                    <p className="mt-1.5 whitespace-pre-wrap break-words text-[11.5px] leading-[1.75] text-ink-700">{c.content}</p>

                    {c.quote && (
                      <button
                        type="button"
                        onClick={() => {
                          if (isComparing) {
                            setCompareOpen(null);
                            return;
                          }
                          setCompareOpen(c.id);
                          void loadChapterText(c.chapter_id);
                        }}
                        className="mt-1.5 inline-flex items-center gap-1 text-[9px] text-ink-400 transition hover:text-ink-800"
                      >
                        <ArrowRight size={9} /> {isComparing ? '收起对照' : '对照当前正文'}
                      </button>
                    )}
                    {isComparing && (
                      <div className="mt-1.5 rounded-lg bg-ink-900/[0.025] px-2.5 py-2">
                        {!loaded ? (
                          <p className="text-[9.5px] text-ink-400">读取当前正文…</p>
                        ) : (
                          <>
                            <p className="text-[8.5px] font-medium tracking-wide text-ink-400">当前第 {c.paragraph_index + 1} 段</p>
                            <p className="mt-0.5 whitespace-pre-wrap break-words text-[10.5px] leading-relaxed text-ink-600">
                              {current || '这一段当前为空（可能已删除或段落顺序变了）。'}
                            </p>
                            <p className={cn('mt-1 text-[8.5px]', quoteStill ? 'text-ink-400' : 'text-seal-600')}>
                              {quoteStill ? '摘录仍能在正文中匹配到。' : '摘录已不在正文中，说明这段被改写过。'}
                            </p>
                          </>
                        )}
                      </div>
                    )}

                    {replies.length > 0 && (
                      <div className="mt-2 space-y-1.5 rounded-lg border-l-2 border-ink-900/10 bg-ink-900/[0.02] py-1.5 pl-2.5 pr-2">
                        {replies.map((r) => (
                          <p key={r.id} className="text-[10px] leading-relaxed text-ink-500">
                            <span className="font-medium text-ink-700">{r.user_name || `用户 #${r.user_id}`}</span>
                            <span className="ml-1 text-[8.5px] text-ink-400">{timeAgo(r.created_at)}</span>
                            <br />
                            {r.content}
                          </p>
                        ))}
                      </div>
                    )}

                    {canEdit || canReview ? (
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        <button type="button" className="btn-ghost !px-2 !py-0.5 !text-[9.5px]" onClick={() => setReplyTarget({ id: c.id, quote: c.quote, note: '' })}>
                          回复
                        </button>
                        {!c.resolved && (
                          <button
                            type="button"
                            className="btn-ghost !px-2 !py-0.5 !text-[9.5px]"
                            disabled={pending}
                            onClick={() =>
                              start(async () => {
                                const res = await markCommentAddressedAction(work.id, c.id, !c.addressed_at);
                                if (!res.ok) toast(res.error || '操作失败', 'error');
                              })
                            }
                          >
                            {c.addressed_at ? '撤销已改' : '标记正文已改'}
                          </button>
                        )}
                        {state === 'pending' && (
                          <button
                            type="button"
                            className="btn-primary !px-2.5 !py-0.5 !text-[9.5px]"
                            disabled={pending}
                            onClick={() =>
                              start(async () => {
                                const res = await setCommentResolvedAction(work.id, c.id, true);
                                if (!res.ok) toast(res.error || '确认失败', 'error');
                                else toast('已确认修改并归档这条批注', 'success');
                              })
                            }
                          >
                            <Check size={10} /> 确认修改并解决
                          </button>
                        )}
                        {state !== 'pending' && (
                          <button
                            type="button"
                            className="btn-ghost !px-2 !py-0.5 !text-[9.5px]"
                            disabled={pending}
                            onClick={() =>
                              start(async () => {
                                const res = await setCommentResolvedAction(work.id, c.id, !c.resolved);
                                if (!res.ok) toast(res.error || '操作失败', 'error');
                                else toast(c.resolved ? '已重新打开' : '已标记解决', 'success');
                              })
                            }
                          >
                            {c.resolved ? '重新打开' : '标记解决'}
                          </button>
                        )}
                      </div>
                    ) : null}
                  </div>
                );
              })}
              {!shownComments.length && (
                <p className="rounded-xl border border-dashed border-ink-900/10 px-3 py-6 text-center text-[10.5px] text-ink-400">
                  {commentScope === 'open' ? '没有未解决的批注。' : '还没有批注，可以在章节编辑器里选中正文添加。'}
                </p>
              )}
            </div>
          </Card>
        </div>
      )}

      {/* ───────── 动态 ───────── */}
      {page === 'activity' && (
        <Card>
          <SectionHeading
            title="协作动态"
            desc="成员、任务、审阅与 AI 动作都在这里留痕；按天分组，便于回看某一天发生了什么。"
            action={
              <ChipGroup
                ariaLabel="动态类型筛选"
                value={activityKind}
                onChange={setActivityKind}
                options={ACTIVITY_KINDS}
              />
            }
          />
          {shownActivities.length ? (
            <div className="space-y-4">
              {activityDays.map((g) => (
                <section key={g.day}>
                  <div className="mb-2 flex items-center gap-2">
                    <span className="text-[10.5px] font-medium text-ink-700">{dayLabel(`${g.day} 00:00:00`)}</span>
                    <span className="text-[8.5px] text-ink-400">{g.items.length} 条</span>
                    <span className="h-px flex-1 bg-ink-900/[0.06]" />
                  </div>
                  <ol className="relative space-y-1.5 before:absolute before:inset-y-1 before:left-[5px] before:w-px before:bg-ink-900/[0.08]">
                    {g.items.map((a) => {
                      const kind = activityKindOf(a.action);
                      const tone =
                        kind === 'task'
                          ? 'bg-seal-500/50'
                          : kind === 'review'
                            ? 'bg-[#c58a3d]/60'
                            : kind === 'member'
                              ? 'bg-jade-500/50'
                              : kind === 'ai'
                                ? 'bg-ink-900/40'
                                : 'bg-ink-900/20';
                      return (
                        <li key={a.id} className="relative pl-5">
                          <span className={cn('absolute left-0 top-1.5 h-[11px] w-[11px] rounded-full border-2 border-white', tone)} />
                          <div className="flex flex-wrap items-baseline gap-1.5">
                            <span className="text-[10.5px] font-medium text-ink-800">{ACTIVITY_LABEL[a.action as ActivityAction] || a.action}</span>
                            <span className="text-[9px] text-ink-400">{a.user_name || '系统'}</span>
                            <span className="ml-auto text-[8.5px] tabular-nums text-ink-400">{clock(a.created_at)}</span>
                          </div>
                          <p className="mt-0.5 text-[10px] leading-relaxed text-ink-500">{a.detail}</p>
                        </li>
                      );
                    })}
                  </ol>
                </section>
              ))}
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-ink-900/10 px-3 py-8 text-center">
              <p className="text-[10.5px] text-ink-400">
                {activityKind === 'all' ? '还没有协作动态。' : `这段时间没有「${ACTIVITY_KINDS.find((k) => k.value === activityKind)?.label}」类动态。`}
              </p>
              {activityKind !== 'all' && (
                <button type="button" onClick={() => setActivityKind('all')} className="mt-1.5 text-[9.5px] text-seal-600 hover:text-seal-700">
                  查看全部动态
                </button>
              )}
            </div>
          )}
        </Card>
      )}

      {/* ───────── AI 协作 ───────── */}
      {page === 'ai' && (
        <div className="space-y-4">
          <div className="grid gap-4 xl:grid-cols-2">
            <Card>
              <SectionHeading
                title="AI 建议分派"
                desc="按成员角色与职责范围，为未定稿章节给出执行者与审阅人建议；勾选后才落库。"
                action={
                  <div className="w-40">
                    <Select
                      value={String(aiModel || 0)}
                      onChange={(v) => setAiModel(Number(v))}
                      variant="ghost"
                      options={(textModels.length ? textModels : [{ id: 0, label: '默认模型' } as any]).map((m) => ({
                        value: String(m.id),
                        label: m.label,
                      }))}
                    />
                  </div>
                }
              />
              <button type="button" className="btn-primary w-full" disabled={suggestLoading || !canEdit} onClick={runSuggestions}>
                {suggestLoading ? <RefreshCw size={13} className="animate-spin" /> : <Sparkles size={13} />}
                {suggestLoading ? '正在排期…' : '生成分派建议（会计费一次）'}
              </button>
              <p className="mt-2 text-[9.5px] leading-relaxed text-ink-400">
                建议只进入预览，不会自动改你的任务表；未勾选的直接丢弃。
              </p>
            </Card>

            <Card>
              <SectionHeading title="按成员文风续写" desc="用成员绑定的文风画像生成一段候选，先看再决定是否存入草稿箱。" />
              {styleMembers.length ? (
                <div className="space-y-2">
                  <div className="grid gap-2 sm:grid-cols-2">
                    <label>
                      <span className="mb-1 block text-[10px] text-ink-500">成员</span>
                      <Select
                        value={styleForm?.memberId || ''}
                        onChange={(v) => setStyleForm({ ...(styleForm || { chapterId: '', requirement: '', result: '', meta: '' }), memberId: v })}
                        options={styleMembers}
                        placeholder="选择已绑定文风的成员"
                      />
                    </label>
                    <label>
                      <span className="mb-1 block text-[10px] text-ink-500">章节</span>
                      <Select
                        value={styleForm?.chapterId || ''}
                        onChange={(v) => setStyleForm({ ...(styleForm || { memberId: '', requirement: '', result: '', meta: '' }), chapterId: v })}
                        options={chapters.filter((c) => c.status !== 'final').map((c) => ({ value: String(c.id), label: `第 ${c.idx} 章《${c.title}》` }))}
                        placeholder="选择章节"
                        searchable
                      />
                    </label>
                  </div>
                  <label>
                    <span className="mb-1 block text-[10px] text-ink-500">补充要求（可选）</span>
                    <input
                      className="field"
                      value={styleForm?.requirement || ''}
                      onChange={(e) => setStyleForm({ ...(styleForm || { memberId: '', chapterId: '', result: '', meta: '' }), requirement: e.target.value })}
                      placeholder="例如：接在打斗之后，收束情绪"
                    />
                  </label>
                  <button type="button" className="btn-secondary w-full" disabled={!canEdit} onClick={runStyle}>
                    <Wand2 size={12} />
                    生成续写候选（会计费一次）
                  </button>
                  {styleForm?.result && (
                    <div className="rounded-xl border border-ink-900/[0.08] bg-white/70 p-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[9.5px] text-ink-400">{styleForm.meta}</span>
                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            className="btn-ghost !px-2 !py-0.5 !text-[9.5px]"
                            onClick={() => navigator.clipboard?.writeText(styleForm.result).then(() => toast('已复制', 'success'))}
                          >
                            <Copy size={10} /> 复制
                          </button>
                          <button type="button" className="btn-ghost !px-2 !py-0.5 !text-[9.5px]" disabled={pending} onClick={saveStyleDraft}>
                            存草稿
                          </button>
                        </div>
                      </div>
                      <p className="mt-1.5 max-h-48 overflow-y-auto whitespace-pre-wrap text-[11px] leading-[1.8] text-ink-700">{styleForm.result}</p>
                    </div>
                  )}
                </div>
              ) : (
                <p className="rounded-xl border border-dashed border-ink-900/10 px-3 py-6 text-center text-[10.5px] text-ink-400">
                  还没有成员绑定文风画像。在「成员与团队」里给成员绑定后即可使用。
                </p>
              )}
            </Card>
          </div>

          <Card>
            <SectionHeading title="智能体部门流水线" desc="按部门顺序串起 AI 步骤，每步都可停下来人工确认。" />
            <div className="mb-3 flex flex-wrap gap-2">
              {departments.map((d, i) => (
                <div key={d.id} className="flex items-center gap-1.5 rounded-full bg-ink-900/[0.04] px-2.5 py-1 text-[10px] text-ink-600">
                  <span className="font-medium text-ink-800">{d.name}</span>
                  <span className="text-ink-400">{d.agent_count} 人</span>
                  {i < departments.length - 1 && <ArrowRight size={10} className="text-ink-300" />}
                </div>
              ))}
              {canEdit && (
                <button
                  type="button"
                  className="inline-flex items-center gap-1 rounded-full border border-dashed border-ink-900/15 px-2.5 py-1 text-[10px] text-ink-500 transition hover:bg-white"
                  onClick={() =>
                    start(async () => {
                      const res = await saveDepartment(work.id, { name: '新部门', duty: '', agent_count: 1 });
                      if (!res.ok) toast(res.error || '创建失败', 'error');
                    })
                  }
                >
                  <Plus size={10} /> 部门
                </button>
              )}
            </div>
            {departments.length > 0 && (
              <div className="mb-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                {departments.map((d) => (
                  <div key={d.id} className="rounded-xl border border-ink-900/[0.06] bg-white/60 p-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate text-[11px] font-medium text-ink-900">{d.name}</p>
                      {canEdit && (
                        <ConfirmButton
                          className="rounded-full p-1 text-ink-400 hover:bg-seal-50 hover:text-seal-600"
                          title="删除部门"
                          desc={`确定删除「${d.name}」？`}
                          confirmText="删除"
                          onConfirm={() =>
                            start(async () => {
                              const res = await deleteDepartment(work.id, d.id);
                              if (!res.ok) toast(res.error || '删除失败', 'error');
                            })
                          }
                        >
                          <Trash2 size={11} />
                        </ConfirmButton>
                      )}
                    </div>
                    {d.duty && <p className="mt-0.5 line-clamp-2 text-[9.5px] leading-relaxed text-ink-400">{d.duty}</p>}
                    <p className="mt-1 text-[9px] text-ink-400">输入：{(d.input_spec || '未填写').slice(0, 24)}</p>
                  </div>
                ))}
              </div>
            )}
            <div className="space-y-2">
              {agentTasks.length ? (
                agentTasks.slice(0, 8).map((t) => {
                  const steps = parseFlowSteps(t.steps);
                  return (
                  <div key={t.id} className="rounded-xl border border-ink-900/[0.06] bg-white/60 px-3 py-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-[11.5px] font-medium text-ink-800">{t.title}</p>
                        <p className="text-[9px] text-ink-400">
                          {chapterOf(t.chapter_id) ? `第 ${chapterOf(t.chapter_id)!.idx} 章 · ` : ''}
                          {t.status === 'running' ? '流程运行中' : t.status === 'waiting' ? '等待人工确认' : t.status === 'done' ? '已完成' : t.status === 'failed' ? '失败' : '未开始'}
                          {steps.length ? ` · ${steps.filter((s) => s.via === 'model').length}/${steps.filter((s) => s.deptId != null).length} 环节走模型` : ''}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {t.status === 'waiting' && (
                          <button
                            type="button"
                            className="btn-secondary !px-2 !py-1 !text-[10px]"
                            onClick={() =>
                              start(async () => {
                                const res = await finishAgentTask(work.id, t.id);
                                if (!res.ok) toast(res.error || '操作失败', 'error');
                              })
                            }
                          >
                            <Check size={10} /> 确认
                          </button>
                        )}
                        {(t.status === 'idle' || t.status === 'failed') && canEdit && (
                          <button
                            type="button"
                            className="btn-secondary !px-2 !py-1 !text-[10px]"
                            onClick={() =>
                              start(async () => {
                                const res = await runAgentFlow(work.id, t.id);
                                if (!res.ok) toast(res.error || '启动失败', 'error');
                                else toast('流转完成，展开任务卡查看各部门产出', 'success');
                              })
                            }
                          >
                            <Send size={10} /> {t.status === 'failed' ? '重试' : '启动'}
                          </button>
                        )}
                      </div>
                    </div>
                    {steps.length > 0 && (
                      <details className="mt-1.5">
                        <summary className="cursor-pointer list-none text-[9.5px] text-ink-500 transition hover:text-ink-800">
                          执行轨迹 · {steps.length} 步（点击展开各部门产出）
                        </summary>
                        <ol className="mt-1.5 space-y-1.5 border-l border-ink-900/10 pl-2.5">
                          {steps.map((s, i) => (
                            <li key={i} className="text-[10px] leading-relaxed">
                              <p className="flex flex-wrap items-center gap-1.5">
                                <span className="font-medium text-ink-800">{s.name}</span>
                                {s.via === 'model' && (
                                  <span className="rounded-full bg-emerald-50 px-1.5 py-0.5 text-[8.5px] text-emerald-700">模型{s.cost != null ? ` · ${s.cost} 积分` : ''}</span>
                                )}
                                {s.via === 'rules' && <span className="rounded-full bg-ink-100 px-1.5 py-0.5 text-[8.5px] text-ink-500">规则引擎</span>}
                                {s.status === 'waiting' && <span className="rounded-full bg-amber-50 px-1.5 py-0.5 text-[8.5px] text-amber-700">待确认</span>}
                              </p>
                              {s.log && <p className="mt-0.5 text-[9px] text-ink-400">{s.log}</p>}
                              {s.output && <p className="mt-0.5 whitespace-pre-wrap text-[9.5px] text-ink-600">{clampText(s.output, 400)}</p>}
                            </li>
                          ))}
                        </ol>
                      </details>
                    )}
                  </div>
                  );
                })
              ) : (
                <p className="rounded-xl border border-dashed border-ink-900/10 px-3 py-5 text-center text-[10.5px] text-ink-400">
                  还没有 AI 任务。可先建部门流水线，再把章节交给它。
                </p>
              )}
              {canEdit && chapters.length > 0 && (
                <div className="flex items-end gap-2">
                  <div className="min-w-0 flex-1">
                    <span className="mb-1 block text-[10px] text-ink-500">把哪一章交给流水线</span>
                    <Select
                      value={agentChapter}
                      onChange={setAgentChapter}
                      options={chapters.filter((c) => c.status !== 'final').map((c) => ({ value: String(c.id), label: `第 ${c.idx} 章《${c.title}》` }))}
                      searchable
                    />
                  </div>
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={!agentChapter || pending}
                    onClick={() =>
                      start(async () => {
                        const ch = chapters.find((c) => c.id === Number(agentChapter));
                        const res = await createAgentTask(work.id, Number(agentChapter), ch ? `第 ${ch.idx} 章《${ch.title}》AI 协作` : 'AI 协作任务');
                        if (!res.ok) toast(res.error || '创建失败', 'error');
                        else toast('任务已创建', 'success');
                      })
                    }
                  >
                    <Plus size={12} />
                    建任务
                  </button>
                </div>
              )}
            </div>
          </Card>

          <Card>
            <SectionHeading title="技能包" desc="挂载后会进入章节生成与审阅提示词；使用次数按作品统计。" />
            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {data.skillsPool.map((s) => {
                const on = data.skills.includes(s.key);
                return (
                  <button
                    key={s.key}
                    type="button"
                    disabled={!canEdit || pending}
                    onClick={() =>
                      start(async () => {
                        const res = await toggleWorkSkill(work.id, s.key);
                        if (!res.ok) toast(res.error || '操作失败', 'error');
                      })
                    }
                    className={cn(
                      'rounded-xl border p-2.5 text-left transition',
                      on ? 'border-seal-500/30 bg-white' : 'border-ink-900/[0.06] bg-white/40 hover:bg-white'
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate text-[11px] font-medium text-ink-900">{s.name}</p>
                      <Badge tone={on ? 'green' : 'default'}>{on ? '已挂载' : '未挂载'}</Badge>
                    </div>
                    <p className="mt-0.5 line-clamp-2 text-[9.5px] leading-relaxed text-ink-400">{s.description}</p>
                    {data.skillUsage[s.key] ? <p className="mt-1 text-[9px] text-ink-400">已用 {data.skillUsage[s.key]} 次</p> : null}
                  </button>
                );
              })}
            </div>
          </Card>
        </div>
      )}

      {/* ───────── 弹窗 ───────── */}
      <Modal
        open={!!assignForm}
        onClose={() => setAssignForm(null)}
        title={assignForm?.id ? '编辑任务' : '新建章节任务'}
        desc="指定执行者与审阅人；审阅通过只更新任务状态，不会动正文。"
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={() => setAssignForm(null)}>
              取消
            </button>
            <button type="button" className="btn-primary" disabled={pending} onClick={saveAssign}>
              保存
            </button>
          </>
        }
      >
        {assignForm && (
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="sm:col-span-2">
              <span className="mb-1 block text-[11px] text-ink-500">任务标题</span>
              <input className="field" value={assignForm.title} onChange={(e) => setAssignForm({ ...assignForm, title: e.target.value })} placeholder="留空则用章节名" />
            </label>
            <label>
              <span className="mb-1 block text-[11px] text-ink-500">关联章节</span>
              <Select
                value={assignForm.chapterId}
                onChange={(v) => setAssignForm({ ...assignForm, chapterId: v })}
                options={[{ value: '', label: '不关联章节' }].concat(
                  chapters.map((c) => ({ value: String(c.id), label: `第 ${c.idx} 章《${c.title}》${c.status === 'final' ? ' · 已定稿' : ''}` }))
                )}
                searchable
              />
            </label>
            <label>
              <span className="mb-1 block text-[11px] text-ink-500">执行者</span>
              <Select value={assignForm.assigneeId} onChange={(v) => setAssignForm({ ...assignForm, assigneeId: v })} options={assigneeOptions} />
            </label>
            <label>
              <span className="mb-1 block text-[11px] text-ink-500">审阅人</span>
              <Select value={assignForm.reviewerId} onChange={(v) => setAssignForm({ ...assignForm, reviewerId: v })} options={reviewerOptions} />
            </label>
            <label>
              <span className="mb-1 block text-[11px] text-ink-500">截止日期</span>
              <input type="date" className="field" value={assignForm.dueDate} onChange={(e) => setAssignForm({ ...assignForm, dueDate: e.target.value })} />
            </label>
            <label className="sm:col-span-2">
              <span className="mb-1 block text-[11px] text-ink-500">任务说明</span>
              <textarea className="field min-h-[90px] resize-y" value={assignForm.note} onChange={(e) => setAssignForm({ ...assignForm, note: e.target.value })} placeholder="写清范围、交付物与注意事项" />
            </label>
          </div>
        )}
      </Modal>

      <Modal
        open={!!reviewTarget}
        onClose={() => setReviewTarget(null)}
        title="审阅结论"
        desc={reviewTarget ? reviewTarget.title : undefined}
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={() => setReviewTarget(null)}>
              取消
            </button>
            <button type="button" className="btn-secondary" disabled={pending} onClick={() => doReview('rework')}>
              打回重写
            </button>
            <button type="button" className="btn-primary" disabled={pending} onClick={() => doReview('pass')}>
              通过
            </button>
          </>
        }
      >
        {reviewTarget && (
          <label>
            <span className="mb-1 block text-[11px] text-ink-500">审阅意见（打回时必填）</span>
            <textarea
              className="field min-h-[120px] resize-y"
              value={reviewTarget.note}
              onChange={(e) => setReviewTarget({ ...reviewTarget, note: e.target.value })}
              placeholder="指出要改的具体位置与原因"
            />
          </label>
        )}
      </Modal>

      <Modal
        open={!!memberForm}
        onClose={() => setMemberForm(null)}
        title="协作范围"
        desc={memberForm?.email}
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={() => setMemberForm(null)}>
              取消
            </button>
            <button type="button" className="btn-primary" disabled={pending} onClick={saveMember}>
              保存
            </button>
          </>
        }
      >
        {memberForm && (
          <div className="grid gap-3 sm:grid-cols-2">
            <label>
              <span className="mb-1 block text-[11px] text-ink-500">角色</span>
              <Select
                value={memberForm.role}
                onChange={(v) => setMemberForm({ ...memberForm, role: v })}
                options={[
                  { value: 'editor', label: '可编辑', hint: ROLE_HINT.editor },
                  { value: 'reviewer', label: '可审阅', hint: ROLE_HINT.reviewer },
                  { value: 'viewer', label: '只读', hint: ROLE_HINT.viewer },
                ]}
              />
            </label>
            <label>
              <span className="mb-1 block text-[11px] text-ink-500">所属分组</span>
              <Select
                value={memberForm.groupId}
                onChange={(v) => setMemberForm({ ...memberForm, groupId: v })}
                options={[{ value: '0', label: '不分组' }].concat(workGroups.map((g) => ({ value: String(g.id), label: g.name })))}
              />
            </label>
            <label>
              <span className="mb-1 block text-[11px] text-ink-500">可编辑卷（逗号或 1-3）</span>
              <input className="field" value={memberForm.volumes} onChange={(e) => setMemberForm({ ...memberForm, volumes: e.target.value })} placeholder="留空 = 全部" />
            </label>
            <label>
              <span className="mb-1 block text-[11px] text-ink-500">可编辑章（逗号或 1-3）</span>
              <input className="field" value={memberForm.chapters} onChange={(e) => setMemberForm({ ...memberForm, chapters: e.target.value })} placeholder="留空 = 全部" />
            </label>
            <label className="sm:col-span-2">
              <span className="mb-1 block text-[11px] text-ink-500">绑定文风画像</span>
              <Select
                value={memberForm.styleId}
                onChange={(v) => setMemberForm({ ...memberForm, styleId: v })}
                options={[{ value: '0', label: '不绑定' }].concat(data.styleProfiles.map((p) => ({ value: String(p.id), label: p.name })))}
              />
            </label>
          </div>
        )}
      </Modal>

      <Modal
        open={!!groupForm}
        onClose={() => setGroupForm(null)}
        title={groupForm?.id ? '编辑分组' : '新建分组'}
        desc="分组用来说明职责范围，分派建议会参考它。"
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={() => setGroupForm(null)}>
              取消
            </button>
            <button type="button" className="btn-primary" disabled={pending} onClick={saveGroup}>
              保存
            </button>
          </>
        }
      >
        {groupForm && (
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="sm:col-span-2">
              <span className="mb-1 block text-[11px] text-ink-500">分组名称</span>
              <input className="field" value={groupForm.name} onChange={(e) => setGroupForm({ ...groupForm, name: e.target.value })} placeholder="例如：主线组 / 第一卷组" />
            </label>
            <label className="sm:col-span-2">
              <span className="mb-1 block text-[11px] text-ink-500">职责</span>
              <textarea className="field min-h-[80px] resize-y" value={groupForm.duty} onChange={(e) => setGroupForm({ ...groupForm, duty: e.target.value })} placeholder="这个组负责什么" />
            </label>
            <label>
              <span className="mb-1 block text-[11px] text-ink-500">负责卷</span>
              <input className="field" value={groupForm.volumes} onChange={(e) => setGroupForm({ ...groupForm, volumes: e.target.value })} placeholder="留空 = 全部" />
            </label>
            <label>
              <span className="mb-1 block text-[11px] text-ink-500">负责章</span>
              <input className="field" value={groupForm.chapters} onChange={(e) => setGroupForm({ ...groupForm, chapters: e.target.value })} placeholder="留空 = 全部" />
            </label>
            <label className="sm:col-span-2">
              <span className="mb-1 block text-[11px] text-ink-500">负责人</span>
              <Select
                value={groupForm.lead}
                onChange={(v) => setGroupForm({ ...groupForm, lead: v })}
                options={[{ value: '0', label: '不指定' }].concat(members.map((m) => ({ value: String(m.id), label: m.name || m.email, hint: ROLE_LABEL[m.role] })))}
              />
            </label>
          </div>
        )}
      </Modal>

      <Modal
        open={!!replyTarget}
        onClose={() => setReplyTarget(null)}
        title="回复批注"
        desc={replyTarget?.quote ? `原文：${replyTarget.quote}` : undefined}
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={() => setReplyTarget(null)}>
              取消
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={pending}
              onClick={() =>
                start(async () => {
                  if (!replyTarget) return;
                  const res = await replyCommentAction(work.id, replyTarget.id, replyTarget.note);
                  if (!res.ok) return toast(res.error || '回复失败', 'error');
                  setReplyTarget(null);
                })
              }
            >
              发送回复
            </button>
          </>
        }
      >
        {replyTarget && (
          <textarea
            className="field min-h-[110px] resize-y"
            value={replyTarget.note}
            onChange={(e) => setReplyTarget({ ...replyTarget, note: e.target.value })}
            placeholder="说明处理方式或不同意见"
          />
        )}
      </Modal>

      <Modal
        open={!!suggestions}
        onClose={() => setSuggestions(null)}
        title="AI 分派建议"
        desc="勾选要采纳的条目。未勾选＝跳过，不会写入任务，也不会产生后续计费。"
        width="max-w-3xl"
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={() => setSuggestions(null)}>
              放弃
            </button>
            <button type="button" className="btn-primary" disabled={pending || !picked.length} onClick={applySuggestions}>
              采纳 {picked.length} 条
              {suggestions && suggestions.length - picked.length > 0 ? ` · 跳过 ${suggestions.length - picked.length} 条` : ''}
            </button>
          </>
        }
      >
        {suggestions && (
          <div className="space-y-2">
            {suggestions.map((s, i) => (
              <PreviewPick
                key={`${s.chapter_idx}-${i}`}
                checked={picked.includes(i)}
                onChange={(next) => setPicked(next ? [...picked, i] : picked.filter((x) => x !== i))}
                title={`第 ${s.chapter_idx} 章《${chapterName(s.chapter_title)}》`}
                hint={`执行：${s.assignee_name}${s.reviewer_name ? ` · 审阅：${s.reviewer_name}` : ''}${s.due_date ? ` · 截止 ${s.due_date}` : ''}`}
              >
                <p className="text-[10px] leading-relaxed text-ink-500">{s.reason || '（未给理由）'}</p>
                {!picked.includes(i) && <p className="mt-1 text-[9px] text-seal-600">已跳过：不会创建任务</p>}
              </PreviewPick>
            ))}
          </div>
        )}
      </Modal>

      {pending && <p className="text-center text-[9.5px] text-ink-400">正在保存…</p>}
    </div>
  );
}

function BoardCard({
  a,
  chapter,
  status,
  assignee,
  reviewer,
  canEdit,
  canReview,
  isAssignee,
  compact,
  onEdit,
  onStatus,
  onSubmit,
  onReview,
  onDelete,
}: {
  a: ChapterAssignment;
  chapter: { idx: number; title: string } | null | undefined;
  status: { label: string; tone: 'default' | 'amber' | 'ink' | 'green' | 'red'; icon?: ReactNode };
  assignee: string;
  reviewer: string;
  canEdit: boolean;
  canReview: boolean;
  isAssignee: boolean;
  compact?: boolean;
  onEdit: () => void;
  onStatus: (s: 'todo' | 'doing' | 'review' | 'done') => void;
  onSubmit: () => void;
  onReview: () => void;
  onDelete: () => void;
}) {
  const overdue = !!a.due_date && a.status !== 'done' && a.status !== 'approved' && a.due_date < new Date().toISOString().slice(0, 10);
  const statusOptions = [
    { value: 'todo', label: '待办' },
    { value: 'doing', label: '进行中' },
    { value: 'review', label: '提交审阅' },
    { value: 'done', label: '已完成' },
  ];
  if (a.status === 'approved') statusOptions.push({ value: 'approved', label: '已通过' });
  return (
    <div className={cn('rounded-xl border border-ink-900/[0.06] bg-white/70 transition hover:border-ink-900/[0.12]', compact ? 'p-2.5' : 'p-3')}>
      <div className="flex items-start justify-between gap-1.5">
        <div className="min-w-0 flex-1">
          {chapter && (
            <p className="truncate text-[9px] text-ink-400">
              第 {chapter.idx} 章 · {chapterName(chapter.title)}
            </p>
          )}
          <p className={cn('mt-0.5 break-words font-medium text-ink-900', compact ? 'line-clamp-2 text-[11px] leading-snug' : 'text-[12px]')}>{a.title}</p>
        </div>
        <Badge tone={status.tone} className="!shrink-0 !whitespace-nowrap !px-1.5 !py-0 !text-[8.5px]">
          <span className="inline-flex items-center gap-0.5">
            {status.icon}
            {status.label}
          </span>
        </Badge>
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-1 text-[9px] text-ink-500">
        <span className="max-w-[96px] truncate rounded-full bg-ink-900/[0.04] px-1.5 py-0.5">执行 {assignee}</span>
        {reviewer && <span className="max-w-[96px] truncate rounded-full bg-ink-900/[0.04] px-1.5 py-0.5">审阅 {reviewer}</span>}
        {a.due_date && (
          <span className={cn('rounded-full px-1.5 py-0.5', overdue ? 'bg-seal-50 text-seal-600' : 'bg-ink-900/[0.04]')}>
            {overdue ? '逾期 ' : ''}
            {a.due_date.slice(5)}
          </span>
        )}
      </div>
      {a.review_note && <p className="mt-1.5 line-clamp-2 text-[9.5px] leading-relaxed text-seal-600">审阅意见：{a.review_note}</p>}
      <div className="mt-2 flex items-center gap-1">
        {canEdit ? (
          <div className="min-w-0 flex-1">
            <Select
              variant="ghost"
              ariaLabel="任务状态"
              value={a.status}
              onChange={(v) => onStatus(v as 'todo' | 'doing' | 'review' | 'done')}
              options={statusOptions}
              className="!py-0.5 !text-[9px]"
            />
          </div>
        ) : null}
        {(canEdit || isAssignee) && a.status !== 'review' && a.status !== 'approved' && a.status !== 'done' && (
          <button type="button" className="btn-ghost shrink-0 !px-1.5 !py-0.5 !text-[9px]" onClick={onSubmit} title="提交后进入待审">
            <Send size={9} /> 提交
          </button>
        )}
        {canReview && a.status === 'review' && (
          <button type="button" className="btn-ghost shrink-0 !px-1.5 !py-0.5 !text-[9px]" onClick={onReview}>
            <ClipboardCheck size={9} /> 审阅
          </button>
        )}
        {canEdit && (
          <>
            <button type="button" className="shrink-0 rounded-full p-1 text-ink-400 transition hover:bg-ink-900/5 hover:text-ink-800" onClick={onEdit} aria-label={`编辑任务 ${a.title}`} title="编辑任务">
              <Pencil size={10} />
            </button>
            <ConfirmButton
              className="shrink-0 rounded-full p-1 text-ink-400 transition hover:bg-seal-50 hover:text-seal-600"
              title="删除任务"
              desc={`确定删除「${a.title}」？`}
              confirmText="删除"
              onConfirm={onDelete}
            >
              <Trash2 size={10} />
            </ConfirmButton>
          </>
        )}
      </div>
    </div>
  );
}
