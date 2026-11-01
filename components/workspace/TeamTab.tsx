'use client';

import { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Plus,
  Loader2,
  Play,
  Sparkles,
  Users,
  PenLine,
  ShieldCheck,
  Search,
  Wrench,
  CheckCircle2,
  ChevronRight,
  ArrowRight,
  Database,
  Package,
  CircleDot,
  UserPlus,
  Trash2,
  ClipboardList,
  Activity,
  UserCheck,
  CalendarClock,
  Save,
  MessageSquare,
  ClipboardCheck,
} from 'lucide-react';
import type { WorkspaceData } from '@/lib/workspace';
import {
  addWorkMember,
  createAgentTask,
  deleteDepartment,
  finishAgentTask,
  removeWorkMember,
  runAgentFlow,
  saveDepartment,
  toggleWorkSkill,
  updateWorkMemberRole,
} from '@/lib/actions/team';
import { deleteAssignmentAction, saveAssignmentAction, setAssignmentStatusAction } from '@/lib/actions/assignments';

import { Modal, ConfirmButton } from '@/components/ui/Modal';
import { Badge, Card, EmptyState, SectionHeading } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/Toast';
import { cn, fmt, parseJSON, timeAgo } from '@/lib/utils';
import { Select } from '@/components/ui/Select';

const ICONS: Record<string, any> = { sparkles: Sparkles, pen: PenLine, shield: ShieldCheck, search: Search, wrench: Wrench, users: Users };

const SKILL_ICONS: Record<string, any> = { power_check: ShieldCheck, dialogue_calibrate: PenLine, foreshadow_remind: CircleDot };

const ACTIVITY_LABEL: Record<string, string> = {
  work_create: '新建作品',
  work_update: '修改作品设置',
  chapter_save: '保存章节',
  chapter_final: '章节定稿',
  chapter_reopen: '重新修订',
  summary_confirm: '确认摘要',
  comment_add: '添加批注',
  comment_resolve: '解决批注',
  member_add: '邀请成员',
  member_role: '调整成员权限',
  member_remove: '移除成员',
  task_assign: '指派任务',
  task_status: '更新任务状态',
  task_delete: '删除任务',
  export: '导出作品',
  memory_accept: '采纳记忆候选',
};

const ACTIVITY_GROUPS: Record<string, string[]> = {
  chapter: ['chapter_save', 'chapter_final', 'chapter_reopen', 'summary_confirm', 'work_create'],
  collab: ['member_add', 'member_role', 'member_remove', 'comment_add', 'comment_resolve', 'work_update'],
  task: ['task_assign', 'task_status', 'task_delete'],
  export: ['export', 'memory_accept'],
};

const ACTIVITY_ICON: Record<string, any> = {
  chapter_final: CheckCircle2,
  chapter_save: Save,
  chapter_reopen: PenLine,
  summary_confirm: ClipboardCheck,
  comment_add: MessageSquare,
  comment_resolve: CheckCircle2,
  member_add: UserPlus,
  member_role: UserCheck,
  member_remove: Trash2,
  task_assign: ClipboardList,
  task_status: Activity,
  export: Package,
  memory_accept: Database,
};

export default function TeamTab({ data }: { data: WorkspaceData }) {
  const { work, workOwner, workMembers, canManageMembers, departments, skills, skillsPool, skillUsage, agentTasks, chapters, memoryPreview, assignments, activities } = data;
  const [memberEmail, setMemberEmail] = useState('');
  const [memberRole, setMemberRole] = useState<'editor' | 'viewer'>('editor');
  const [deptOpen, setDeptOpen] = useState(false);
  const [editing, setEditing] = useState<any>(null);
  const [form, setForm] = useState({ name: '', duty: '', agent_count: 2, input_spec: '', output_spec: '', icon: 'sparkles' });
  const [taskOpen, setTaskOpen] = useState(false);
  const [taskForm, setTaskForm] = useState({ chapterId: chapters.find((c) => c.status !== 'final')?.id || chapters[0]?.id || 0, title: '' });
  const [activeTask, setActiveTask] = useState<any>(agentTasks[0] || null);
  const [steps, setSteps] = useState<any[]>(activeTask ? parseJSON(activeTask.steps, []) : []);
  const [assignOpen, setAssignOpen] = useState(false);
  const [assignForm, setAssignForm] = useState({
    id: 0,
    chapterId: chapters.find((c) => c.status !== 'final')?.id || chapters[0]?.id || 0,
    assigneeId: workOwner?.id || workMembers[0]?.user_id || 0,
    title: '',
    note: '',
    dueDate: '',
  });
  const [activityFilter, setActivityFilter] = useState('all');
  const [pending, start] = useTransition();
  const { toast } = useToast();
  const router = useRouter();
  const canEdit = data.workRole !== 'viewer';
  const assigneeOptions = [
    ...(workOwner ? [{ id: workOwner.id, name: workOwner.name || '所有者', email: workOwner.email, owner: true }] : []),
    ...workMembers.map((m) => ({ id: m.user_id, name: m.name, email: m.email, owner: false })),
  ];
  const feed = activities.filter((a) => (activityFilter === 'all' ? true : (ACTIVITY_GROUPS[activityFilter] || []).includes(a.action)));
  const now = new Date();
  const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

  const openDept = (dept?: any) => {
    setEditing(dept || null);
    setForm(dept ? { name: dept.name, duty: dept.duty, agent_count: dept.agent_count, input_spec: dept.input_spec, output_spec: dept.output_spec, icon: dept.icon } : { name: '', duty: '', agent_count: 2, input_spec: '', output_spec: '', icon: 'sparkles' });
    setDeptOpen(true);
  };

  const saveDept = () =>
    start(async () => {
      const res = await saveDepartment(work.id, { id: editing?.id, ...form } as any);
      if (res.ok) {
        toast('部门配置已保存', 'success');
        setDeptOpen(false);
        router.refresh();
      } else toast(res.error || '保存失败', 'error');
    });

  const addMember = () =>
    start(async () => {
      const res = await addWorkMember(work.id, memberEmail, memberRole);
      if (res.ok) {
        toast(`${res.name || '成员'} 已加入协作`, 'success');
        setMemberEmail('');
        router.refresh();
      } else toast(res.error || '邀请失败', 'error');
    });

  const changeRole = (userId: number, role: string) =>
    start(async () => {
      const res = await updateWorkMemberRole(work.id, userId, role);
      if (res.ok) {
        toast('成员角色已更新', 'success');
        router.refresh();
      } else toast(res.error || '调整失败', 'error');
    });

  const removeMember = (userId: number) =>
    start(async () => {
      const res = await removeWorkMember(work.id, userId);
      if (res.ok) {
        toast('已移除协作成员', 'success');
        router.refresh();
      } else toast(res.error || '移除失败', 'error');
    });

  const toggleSkill = (skillKey: string) =>
    start(async () => {
      const res = await toggleWorkSkill(work.id, skillKey);
      if (res.ok) {
        toast(res.mounted ? '技能包已挂载，本章提示词会追加专项约束' : '已取消挂载技能包', 'success');
        router.refresh();
      } else toast(res.error || '操作失败', 'error');
    });

  const createTask = () =>
    start(async () => {
      const res = await createAgentTask(work.id, taskForm.chapterId || null, taskForm.title);
      if (res.ok) {
        toast('任务已创建', 'success');
        setTaskOpen(false);
        router.refresh();
      } else toast(res.error || '创建失败', 'error');
    });

  const runTask = (task: any) =>
    start(async () => {
      const res = await runAgentFlow(work.id, task.id);
      if (!res.ok) return toast(res.error || '流转失败', 'error');
      setActiveTask({ ...task, status: 'waiting' });
      setSteps(res.steps || []);
      toast('自动流转完成，等你最终确认', 'success');
      router.refresh();
    });

  const finish = (task: any) =>
    start(async () => {
      const res = await finishAgentTask(work.id, task.id);
      if (res.ok) {
        toast('任务已完成', 'success');
        router.refresh();
      } else toast(res.error || '操作失败', 'error');
    });

  const openAssign = (item?: any) => {
    setAssignForm({
      id: item?.id || 0,
      chapterId: item?.chapter_id ?? (chapters.find((c) => c.status !== 'final')?.id || chapters[0]?.id || 0),
      assigneeId: item?.assignee_id ?? (workOwner?.id || workMembers[0]?.user_id || 0),
      title: item?.title || '',
      note: item?.note || '',
      dueDate: item?.due_date || '',
    });
    setAssignOpen(true);
  };

  const saveAssign = () =>
    start(async () => {
      const res = await saveAssignmentAction(work.id, {
        id: assignForm.id || undefined,
        chapterId: assignForm.chapterId || null,
        assigneeId: assignForm.assigneeId,
        title: assignForm.title,
        note: assignForm.note,
        dueDate: assignForm.dueDate || null,
      });
      if (!res.ok) return toast(res.error || '保存失败', 'error');
      toast(assignForm.id ? '任务已更新' : '任务已指派', 'success');
      setAssignOpen(false);
      router.refresh();
    });

  const changeAssignStatus = (id: number, status: 'todo' | 'doing' | 'done') =>
    start(async () => {
      const res = await setAssignmentStatusAction(work.id, id, status);
      if (res.ok) {
        toast('任务状态已更新', 'success');
        router.refresh();
      } else toast(res.error || '更新失败', 'error');
    });

  const removeAssign = (id: number) =>
    start(async () => {
      const res = await deleteAssignmentAction(work.id, id);
      if (res.ok) {
        toast('任务已删除', 'success');
        router.refresh();
      } else toast(res.error || '删除失败', 'error');
    });

  return (
    <div className="space-y-4">
      <Card className="!p-0">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-ink-900/[0.06] px-5 py-4">
          <div>
            <h2 className="text-[15px] font-semibold text-ink-900">创作团队</h2>
            <p className="mt-0.5 text-[10.5px] text-ink-400">自定义部门与智能体数量。部门的职责说明，就是该环节的任务指令来源。</p>
          </div>
          <button onClick={() => openDept()} className="btn-secondary !py-2 !text-[11.5px]"><Plus size={13} /> 添加部门</button>
        </div>
        <div className="flex gap-2 overflow-x-auto px-5 py-4">
          {departments.map((d, i) => {
            const Icon = ICONS[d.icon] || Sparkles;
            return (
              <div key={d.id} className="group relative w-[176px] shrink-0">
                <div className="h-full rounded-xl border border-ink-900/[0.07] bg-white/55 p-3.5">
                  <div className="flex items-start justify-between">
                    <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-ink-900/[0.05] text-ink-600"><Icon size={13} /></span>
                    <span className="flex gap-0.5">
                      {Array.from({ length: d.agent_count }).map((_, j) => <span key={j} className="h-1.5 w-1.5 rounded-full bg-ink-300" />)}
                    </span>
                  </div>
                  <p className="mt-2 text-[12px] font-medium text-ink-900">{d.name}</p>
                  <p className="mt-1 text-[9px] leading-relaxed text-ink-400">{d.duty}</p>
                  <div className="mt-2 flex items-center justify-between text-[8.5px] text-ink-400">
                    <span>{d.agent_count} 个智能体</span>
                    <button onClick={() => openDept(d)} className="opacity-0 transition group-hover:opacity-100">编辑</button>
                  </div>
                </div>
                {i < departments.length - 1 && (
                  <span className="absolute -right-1.5 top-1/2 hidden -translate-y-1/2 text-ink-300 sm:block">
                    <ChevronRight size={12} />
                  </span>
                )}
              </div>
            );
          })}
          {!departments.length && <p className="py-8 text-[11.5px] text-ink-400">还没有部门。先建一个“编辑部”。</p>}
        </div>
        <div className="border-t border-ink-900/[0.06] px-5 py-3 text-[9px] text-ink-400">
          流转规则：每个部门声明接收什么输入、产出什么输出、交给谁。系统自动更新任务状态与记忆片段。
        </div>
      </Card>

      <div className="grid gap-4 lg:grid-cols-[1fr_330px]">
        <div className="space-y-4">
          <Card>
            <SectionHeading
              title="任务流转"
              desc="编辑部产出初稿 → 审校部一致性审查 → 回到作者确认。自动流转不等于失控。"
              action={<button onClick={() => setTaskOpen(true)} className="btn-secondary !py-2 !text-[11.5px]"><Plus size={12} /> 新建任务</button>}
            />
            <div className="mb-3 flex gap-2 overflow-x-auto">
              {agentTasks.slice(0, 4).map((t) => (
                <button
                  key={t.id}
                  onClick={() => { setActiveTask(t); setSteps(parseJSON(t.steps, [])); }}
                  className={cn('min-w-[180px] flex-1 rounded-xl p-3 text-left transition', activeTask?.id === t.id ? 'bg-ink-900 text-white' : 'bg-white/55 hairline hover:bg-white')}
                >
                  <div className="flex items-center justify-between">
                    <Badge tone={t.status === 'done' ? 'green' : t.status === 'waiting' ? 'amber' : 'default'} className="!px-1.5 !py-0 !text-[8px]">{t.status === 'done' ? '已完成' : t.status === 'waiting' ? '待确认' : '待流转'}</Badge>
                    <span className={cn('text-[8px]', activeTask?.id === t.id ? 'text-white/40' : 'text-ink-400')}>{timeAgo(t.updated_at)}</span>
                  </div>
                  <p className={cn('mt-1.5 line-clamp-2 text-[10px] leading-relaxed', activeTask?.id === t.id ? 'text-white' : 'text-ink-700')}>{t.title}</p>
                </button>
              ))}
              {!agentTasks.length && <p className="py-4 text-[10.5px] text-ink-400">还没有任务。</p>}
            </div>

            {activeTask ? (
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-ink-900/[0.03] px-3.5 py-3">
                  <div>
                    <p className="text-[11.5px] font-medium text-ink-800">{activeTask.title}</p>
                    <p className="mt-0.5 text-[9px] text-ink-400">当前任务卡片 · {steps.length} 个流转节点</p>
                  </div>
                  <div className="flex gap-1.5">
                    <button onClick={() => runTask(activeTask)} disabled={pending} className="btn-primary !py-1.5 !text-[10px]"><Play size={10} /> {steps.length ? '重新流转' : '开始流转'}</button>
                    {activeTask.status !== 'done' && steps.length > 0 && <button onClick={() => finish(activeTask)} disabled={pending} className="btn-secondary !py-1.5 !text-[10px]"><CheckCircle2 size={10} /> 作者确认</button>}
                  </div>
                </div>
                {steps.length ? (
                  <div className="mt-3 space-y-0">
                    {steps.map((step, i) => (
                      <div key={i} className="relative flex gap-3 pb-3">
                        <div className="relative flex w-7 shrink-0 flex-col items-center">
                          <span className={cn('flex h-6 w-6 items-center justify-center rounded-full text-[9px]', step.status === 'done' ? 'bg-jade-500 text-white' : 'bg-ink-900 text-white')}>
                            {step.status === 'done' ? <CheckCircle2 size={10} /> : <Loader2 size={10} />}
                          </span>
                          {i < steps.length - 1 && <span className="mt-1 w-px flex-1 bg-ink-900/10" />}
                        </div>
                        <div className="min-w-0 flex-1 rounded-lg bg-white/55 px-3 py-2 hairline">
                          <div className="flex flex-wrap items-center justify-between gap-1">
                            <p className="text-[10.5px] font-medium text-ink-800">{step.name}</p>
                            <span className="text-[8px] text-ink-400">{step.agents} 智能体 · {step.status === 'done' ? '完成' : '等待作者'}</span>
                          </div>
                          <p className="mt-0.5 text-[9px] leading-relaxed text-ink-400">{step.log}</p>
                          {step.output && <p className="mt-1 text-[8.5px] text-ink-500">产出：{step.output}</p>}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="mt-3 rounded-xl border border-dashed border-ink-900/10 py-8 text-center text-[10.5px] text-ink-400">点击“开始流转”，按部门链路自动生成任务日志。</p>
                )}
              </div>
            ) : (
              <EmptyState title="还没有任务" desc="新建一个“完成第 12 章：从初稿到一致性审校”任务试试。" />
            )}
          </Card>

          <Card>
            <SectionHeading
              title="智能体市场"
              desc="预设技能包。挂载后会以【专项技能约束】追加到本章生成提示词，并计入上下文 Token。"
              action={
                <div className="flex items-center gap-2">
                  <Badge tone={skills.length ? 'green' : 'default'}>{skills.length ? `已挂载 ${skills.length}/${skillsPool.length}` : '市场预览'}</Badge>
                  <Link href={`/app/skills?work=${work.id}`} className="text-[9.5px] text-ink-400 transition hover:text-ink-900">
                    去广场 →
                  </Link>
                </div>
              }
            />
            <div className="grid gap-2.5 sm:grid-cols-3">
              {skillsPool.map((m) => {
                const mounted = skills.includes(m.key);
                const Icon = SKILL_ICONS[m.key] || Sparkles;
                return (
                  <div key={m.key} className={cn('rounded-xl p-3.5 hairline transition', mounted ? 'bg-jade-50/60' : 'bg-white/55')}>
                    <div className="flex items-start justify-between">
                      <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-ink-900/[0.05] text-ink-600"><Icon size={13} /></span>
                      <span className={cn('rounded px-1.5 py-0.5 text-[8px]', mounted ? 'bg-jade-500/15 text-jade-700' : 'bg-ink-900/[0.04] text-ink-400')}>
                        {mounted ? '已挂载' : m.tags[0] || '技能包'}
                      </span>
                    </div>
                    <p className="mt-2 text-[11px] font-medium text-ink-800">{m.name}</p>
                    <p className="mt-1 text-[9px] leading-relaxed text-ink-400">{m.description}</p>
                    <p className="mt-1 text-[8px] text-ink-400">
                      {skillUsage[m.key] ? `已用于 ${skillUsage[m.key]} 次生成` : '尚未用于生成'}
                    </p>
                    <button
                      onClick={() => toggleSkill(m.key)}
                      disabled={pending}
                      className={cn('mt-2 flex items-center gap-1 text-[9px] transition', mounted ? 'text-ink-500 hover:text-seal-500' : 'text-ink-500 hover:text-ink-900')}
                    >
                      {pending ? <Loader2 size={9} className="animate-spin" /> : null}
                      {mounted ? '取消挂载' : '挂载技能包 →'}
                    </button>
                  </div>
                );
              })}
            </div>
          </Card>
        </div>

        <aside className="space-y-4">
          <Card>
            <SectionHeading title="智能上下文调度" desc="点生成之前，先看到会喂给 AI 什么、省略了什么。" />
            <div className="space-y-2">
              {[
                ['项目资料', `${data.chapters.length} 章 · ${data.characters.length} 角色 · ${data.rules.length} 设定`],
                ['本次任务', memoryPreview.chapter ? `第 ${memoryPreview.chapter.idx} 章《${memoryPreview.chapter.title}》` : '待选章节'],
                ['带入文件', `${memoryPreview.stats.files} 个 · ${fmt(memoryPreview.stats.tokens)} tokens`],
                ['已省略', memoryPreview.stats.omitted.join('；') || '无'],
              ].map(([label, value]) => (
                <div key={label} className="rounded-lg bg-white/55 px-2.5 py-2 hairline">
                  <p className="text-[8.5px] uppercase tracking-wide text-ink-400">{label}</p>
                  <p className="mt-0.5 text-[9.5px] leading-relaxed text-ink-600">{value}</p>
                </div>
              ))}
            </div>
            <div className="mt-2 flex flex-wrap gap-1">
              {memoryPreview.characters.slice(0, 4).map((name) => <span key={name} className="chip !text-[8.5px]">{name}</span>)}
            </div>
            <div className="mt-3 rounded-xl bg-ink-900 p-3 text-white">
              <div className="flex items-center justify-between text-[9px] text-white/40">
                <span>上下文已就绪</span>
                <span className="num">{fmt(memoryPreview.stats.tokens)} tokens</span>
              </div>
              <div className="mt-2 h-1 overflow-hidden rounded-full bg-white/15">
                <div className="h-full rounded-full bg-white/60" style={{ width: '58%' }} />
              </div>
              <p className="mt-2 text-[8.5px] leading-relaxed text-white/45">手动增删上下文时，系统会提示对一致性与成本的权衡。</p>
            </div>
          </Card>

          <Card>
            <SectionHeading
              title="协作成员"
              desc="被邀请的账号可以进入本作品并参与编辑，生成消耗记在操作者自己的积分账户。"
              action={<Badge tone={workMembers.length ? 'green' : 'default'}>{workMembers.length} 人</Badge>}
            />
            <div className="space-y-1.5">
              {workMembers.map((m) => (
                <div key={m.user_id} className="flex items-center gap-2 rounded-lg bg-white/55 px-2.5 py-2 hairline">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-ink-900/[0.06] text-[9px] text-ink-600">
                    {m.name.slice(0, 1)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[10px] text-ink-700">
                      {m.name} <span className="text-[8.5px] text-ink-400">{m.email}</span>
                    </p>
                    <p className="text-[8px] text-ink-400">
                      {m.role === 'viewer' ? '只读成员' : '可编辑协作者'} · 加入于 {m.created_at.slice(0, 10)}
                    </p>
                  </div>
                  {canManageMembers && (
                    <>
                      <Select
                        className="shrink-0 !w-auto !rounded-lg !px-1.5 !py-0.5 !text-[8.5px]"
                        value={m.role === 'viewer' ? 'viewer' : 'editor'}
                        onChange={(v) => changeRole(m.user_id, v)}
                        disabled={pending}
                        menuWidth={110}
                        ariaLabel="调整成员权限"
                        options={[
                          { value: 'editor', label: '可编辑' },
                          { value: 'viewer', label: '只读' },
                        ]}
                      />
                      <button
                        onClick={() => removeMember(m.user_id)}
                        disabled={pending}
                        className="shrink-0 text-ink-300 transition hover:text-seal-500"
                        title="移除成员"
                      >
                        <Trash2 size={10} />
                      </button>
                    </>
                  )}
                </div>
              ))}
              {!workMembers.length && <p className="text-[9.5px] text-ink-400">还没有协作者。邀请后可多人共写一本书。</p>}
            </div>
            {canManageMembers && (
              <div className="mt-2 flex gap-1.5">
                <Select
                  className="shrink-0 !w-auto !py-1.5 !text-[10px]"
                  value={memberRole}
                  onChange={(v) => setMemberRole(v as 'editor' | 'viewer')}
                  menuWidth={110}
                  ariaLabel="新成员权限"
                  options={[
                    { value: 'editor', label: '可编辑' },
                    { value: 'viewer', label: '只读' },
                  ]}
                />
                <input
                  className="field !py-1.5 !text-[10px]"
                  placeholder="输入已注册账号的邮箱"
                  value={memberEmail}
                  onChange={(e) => setMemberEmail(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && memberEmail.trim()) addMember();
                  }}
                />
                <button
                  onClick={addMember}
                  disabled={pending || !memberEmail.trim()}
                  className="btn-secondary shrink-0 !px-2.5 !py-1.5 !text-[10px]"
                >
                  {pending ? <Loader2 size={10} className="animate-spin" /> : <UserPlus size={10} />}
                </button>
              </div>
            )}
            <p className="mt-2 text-[8.5px] leading-relaxed text-ink-400">
              仅作品所有者可邀请、调整或移除成员。可编辑成员能改正文与记忆库；只读成员仅可查看与导出。计费按操作者账号结算。
            </p>
          </Card>

          <Card>
            <h3 className="section-title">部门职责 → 模块调用</h3>
            <div className="mt-2.5 space-y-2 text-[9.5px] leading-relaxed text-ink-500">
              <p><span className="text-ink-700">拆解大纲 · 创作正文</span> → 调用单章正文生成模块</p>
              <p><span className="text-ink-700">检查逻辑 · 修复冲突</span> → 调用一致性检查模块</p>
              <p><span className="text-ink-700">维护动机 · 校准对白</span> → 读取人物说话习惯</p>
              <p><span className="text-ink-700">检验世界观一致性</span> → 读取规则与力量体系</p>
            </div>
          </Card>

          <Card className="!bg-ink-900 !text-white">
            <div className="flex items-center gap-2"><Package size={13} className="text-white/60" /><p className="text-[11.5px] font-medium">编排演练</p></div>
            <p className="mt-2 text-[9.5px] leading-relaxed text-white/50">
              当前流转为本地编排演练，展示部门交接、状态更新与审查结果；不会额外消耗积分。正式生成仍在写作台逐章执行。
            </p>
            <Link href={`/app/works/${work.id}?tab=write`} className="mt-3 flex items-center justify-between rounded-lg bg-white/[0.06] px-3 py-2 text-[10px] text-white/70 hover:bg-white/10">
              去写作台 <ArrowRight size={10} />
            </Link>
          </Card>
        </aside>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
        <Card>
          <SectionHeading
            title="章节任务指派"
            desc="把章节任务指给协作者，带状态与截止提醒。成员可以在自己的作品里看到并推进。"
            action={
              canEdit ? (
                <button onClick={() => openAssign()} className="btn-secondary !py-2 !text-[11px]">
                  <Plus size={12} /> 指派任务
                </button>
              ) : undefined
            }
          />
          <div className="space-y-2">
            {assignments.map((item) => {
              const overdue = item.status !== 'done' && item.due_date && item.due_date < todayStr;
              return (
                <div key={item.id} className="rounded-xl bg-white/55 px-3.5 py-3 hairline">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex min-w-0 items-start gap-2">
                      <span className={cn('mt-1 h-1.5 w-1.5 shrink-0 rounded-full', item.status === 'done' ? 'bg-jade-500' : item.status === 'doing' ? 'bg-[#c9a14a]' : 'bg-ink-300')} />
                      <div className="min-w-0">
                        <p className={cn('text-[11.5px] font-medium', item.status === 'done' ? 'text-ink-400 line-through' : 'text-ink-800')}>{item.title}</p>
                        <p className="mt-0.5 text-[9px] text-ink-400">
                          {item.chapter_idx ? `第 ${item.chapter_idx} 章${item.chapter_title ? `《${item.chapter_title}》` : ''}` : '不关联章节'}
                          {' · '}
                          {item.assignee_name || item.assignee_email}
                          {item.due_date ? ` · 截止 ${item.due_date}` : ''}
                          {overdue ? ' · 已超期' : ''}
                        </p>
                        {item.note && <p className="mt-1 line-clamp-2 text-[9.5px] leading-relaxed text-ink-500">{item.note}</p>}
                      </div>
                    </div>
                    {canEdit && (
                      <div className="flex shrink-0 items-center gap-1.5">
                        <Select
                          value={item.status}
                          onChange={(v) => changeAssignStatus(item.id, v as 'todo' | 'doing' | 'done')}
                          className="!w-auto !py-1 !text-[9px]"
                          menuWidth={110}
                          ariaLabel="更新任务状态"
                          options={[
                            { value: 'todo', label: '待办' },
                            { value: 'doing', label: '进行中' },
                            { value: 'done', label: '已完成' },
                          ]}
                        />
                        <button onClick={() => openAssign(item)} className="text-ink-300 transition hover:text-ink-700" title="编辑任务">
                          <PenLine size={10} />
                        </button>
                        <ConfirmButton
                          className="text-ink-300 transition hover:text-seal-500"
                          confirmText="确认删除？"
                          onConfirm={() => removeAssign(item.id)}
                        >
                          <Trash2 size={10} />
                        </ConfirmButton>
                      </div>
                    )}
                  </div>
                  {overdue && <p className="mt-1.5 text-[8.5px] text-seal-500">已超过截止日期，建议改派或调整优先级。</p>}
                </div>
              );
            })}
            {!assignments.length && (
              <EmptyState
                icon={<ClipboardList size={18} strokeWidth={1.7} />}
                title="还没有被指派的任务"
                desc={canEdit ? '把“第 5 章二稿校对”指给协作者，任务会出现在成员的作品里。' : '作品所有者还没有指派任务。'}
                className="!py-8"
              />
            )}
          </div>
        </Card>

        <Card>
          <SectionHeading
            title="成员动态"
            desc="记录章节保存、定稿、成员与任务变更。只读可查，不可编辑。"
            action={<Badge tone="default">{activities.length} 条</Badge>}
          />
          <div className="mb-3 flex flex-wrap gap-1">
            {[
              ['all', '全部'],
              ['chapter', '章节'],
              ['collab', '协作'],
              ['task', '任务'],
              ['export', '导出'],
            ].map(([key, label]) => (
              <button
                key={key}
                onClick={() => setActivityFilter(key)}
                className={cn(
                  'rounded-full px-2.5 py-1 text-[9px] transition',
                  activityFilter === key ? 'bg-ink-900 text-white' : 'bg-ink-900/[0.04] text-ink-500 hover:text-ink-800'
                )}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="max-h-[360px] space-y-1.5 overflow-y-auto pr-1">
            {feed.slice(0, 30).map((item) => {
              const Icon = ACTIVITY_ICON[item.action] || Activity;
              return (
                <div key={item.id} className="flex items-start gap-2 rounded-lg bg-white/55 px-2.5 py-2 hairline">
                  <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-ink-900/[0.05] text-ink-500">
                    <Icon size={9} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-[9.5px] text-ink-700">
                      <span className="font-medium">{item.user_name || '系统'}</span>
                      <span className="mx-1 text-ink-300">·</span>
                      {ACTIVITY_LABEL[item.action] || item.action}
                    </p>
                    <p className="mt-0.5 line-clamp-2 text-[8.5px] leading-relaxed text-ink-400">{item.detail}</p>
                  </div>
                  <span className="shrink-0 text-[8px] text-ink-400">{timeAgo(item.created_at)}</span>
                </div>
              );
            })}
            {!feed.length && <p className="py-6 text-center text-[10px] text-ink-400">这个筛选下还没有动态。</p>}
          </div>
          <p className="mt-2 text-[8.5px] leading-relaxed text-ink-400">自动保存每 10 分钟最多记一条，避免刷屏。</p>
        </Card>
      </div>

      <Modal
        open={assignOpen}
        onClose={() => setAssignOpen(false)}
        title={assignForm.id ? '编辑章节任务' : '指派章节任务'}
        desc="任务会出现在协作者的作品页，并带上状态与截止提示。"
        footer={
          <>
            <button className="btn-secondary" onClick={() => setAssignOpen(false)}>取消</button>
            <button className="btn-primary" onClick={saveAssign} disabled={pending || !assignForm.title.trim()}>
              {pending ? <Loader2 size={12} className="animate-spin" /> : <ClipboardList size={12} />} 保存
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label">关联章节</label>
              <Select
                value={String(assignForm.chapterId)}
                onChange={(v) => setAssignForm({ ...assignForm, chapterId: Number(v) })}
                menuWidth={240}
                ariaLabel="关联章节"
                options={[
                  { value: '0', label: '不关联章节' },
                  ...chapters.map((c) => ({ value: String(c.id), label: `第 ${c.idx} 章 · ${c.title}` })),
                ]}
              />
            </div>
            <div>
              <label className="label">指派给</label>
              <Select
                value={String(assignForm.assigneeId)}
                onChange={(v) => setAssignForm({ ...assignForm, assigneeId: Number(v) })}
                menuWidth={200}
                ariaLabel="指派给"
                options={assigneeOptions.map((m) => ({ value: String(m.id), label: `${m.name}${m.owner ? '（所有者）' : ''}` }))}
              />
            </div>
          </div>
          <div>
            <label className="label">任务标题</label>
            <input
              className="field"
              value={assignForm.title}
              onChange={(e) => setAssignForm({ ...assignForm, title: e.target.value })}
              placeholder="例如：第 5 章二稿校对，重点看时间线"
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label">截止日期</label>
              <input type="date" className="field" value={assignForm.dueDate} onChange={(e) => setAssignForm({ ...assignForm, dueDate: e.target.value })} />
            </div>
            <div>
              <label className="label">说明（可选）</label>
              <input className="field" value={assignForm.note} onChange={(e) => setAssignForm({ ...assignForm, note: e.target.value })} placeholder="交接时要注意什么" />
            </div>
          </div>
        </div>
      </Modal>

      <Modal
        open={deptOpen}
        onClose={() => setDeptOpen(false)}
        title={editing ? '编辑部门' : '添加部门'}
        desc="一句话写清职责，例如“拆解大纲·创作正文”。职责就是该环节智能体的任务指令来源。"
        footer={
          <div className="flex w-full items-center justify-between">
            {editing ? (
              <ConfirmButton
                className="btn-danger !py-2 !text-[11px]"
                confirmText="确认删除部门？"
                onConfirm={() =>
                  start(async () => {
                    const res = await deleteDepartment(work.id, editing.id);
                    if (res.ok) {
                      toast('部门已删除', 'success');
                      setDeptOpen(false);
                      router.refresh();
                    } else toast(res.error || '删除失败', 'error');
                  })
                }
              >
                删除部门
              </ConfirmButton>
            ) : <span />}
            <div className="flex gap-2">
              <button className="btn-secondary" onClick={() => setDeptOpen(false)}>取消</button>
              <button className="btn-primary" onClick={saveDept} disabled={pending}>{pending ? <Loader2 size={12} className="animate-spin" /> : null}保存</button>
            </div>
          </div>
        }
      >
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label">部门名称</label>
              <input className="field" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="例如：设定顾问" />
            </div>
            <div>
              <label className="label">智能体数量</label>
              <input type="number" min={1} max={9} className="field" value={form.agent_count} onChange={(e) => setForm({ ...form, agent_count: Number(e.target.value) })} />
            </div>
          </div>
          <div>
            <label className="label">一句话职责</label>
            <input className="field" value={form.duty} onChange={(e) => setForm({ ...form, duty: e.target.value })} placeholder="例如：检验世界观一致性" />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label">接收输入</label>
              <input className="field" value={form.input_spec} onChange={(e) => setForm({ ...form, input_spec: e.target.value })} placeholder="例如：初稿 + 规则库" />
            </div>
            <div>
              <label className="label">产出输出</label>
              <input className="field" value={form.output_spec} onChange={(e) => setForm({ ...form, output_spec: e.target.value })} placeholder="例如：规则冲突报告" />
            </div>
          </div>
          <div>
            <label className="label">部门图标</label>
            <div className="flex flex-wrap gap-1.5">
              {Object.keys(ICONS).map((key) => {
                const Icon = ICONS[key];
                return (
                  <button key={key} onClick={() => setForm({ ...form, icon: key })} className={cn('flex h-8 w-8 items-center justify-center rounded-lg', form.icon === key ? 'bg-ink-900 text-white' : 'bg-white/55 text-ink-500 hairline')}>
                    <Icon size={13} />
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </Modal>

      <Modal
        open={taskOpen}
        onClose={() => setTaskOpen(false)}
        title="新建流转任务"
        desc="任务卡片写明进度，例如“完成第 12 章：从初稿到一致性审校”。"
        footer={<><button className="btn-secondary" onClick={() => setTaskOpen(false)}>取消</button><button className="btn-primary" onClick={createTask} disabled={pending}>创建</button></>}
      >
        <div className="space-y-3">
          <div>
            <label className="label">关联章节</label>
            <Select
              value={String(taskForm.chapterId)}
              onChange={(v) => setTaskForm({ ...taskForm, chapterId: Number(v) })}
              menuWidth={240}
              ariaLabel="任务章节"
              options={chapters.map((c) => ({ value: String(c.id), label: `第 ${c.idx} 章 · ${c.title}` }))}
            />
          </div>
          <div>
            <label className="label">任务标题</label>
            <input className="field" value={taskForm.title} onChange={(e) => setTaskForm({ ...taskForm, title: e.target.value })} placeholder="例如：完成第 12 章：从初稿到一致性审校" />
          </div>
        </div>
      </Modal>
    </div>
  );
}
