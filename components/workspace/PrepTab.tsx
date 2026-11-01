'use client';

import { Select } from '@/components/ui/Select';
import { useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import {
  Plus,
  Sparkles,
  Lock,
  Unlock,
  Trash2,
  Pencil,
  Loader2,
  Wand2,
  ShieldCheck,
  Users,
  Layers,
  PenLine,
  CheckCircle2,
  ChevronRight,
  Circle,
} from 'lucide-react';
import type { WorkspaceData } from '@/lib/workspace';
import type { Character, CharacterCard, WorldRule } from '@/lib/types';
import {
  aiGenerateCharacters,
  aiGenerateRules,
  deleteCharacter,
  deleteRule,
  deleteStyleSample,
  saveCharacter,
  savePowerSystem,
  saveRule,
  saveStyleSample,
} from '@/lib/actions/prep';
import { aiPowerAction, aiPrepBundleAction, aiStyleAction } from '@/lib/actions/setup';
import { Modal, ConfirmButton } from '@/components/ui/Modal';
import { Badge, Card, SectionHeading } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/Toast';
import { cn, parseJSON } from '@/lib/utils';

const TIER_LABEL: Record<string, string> = { lead: '主角 / 重要反派', support: '重要配角', extra: '龙套' };
const TIER_TONE: Record<string, 'ink' | 'green' | 'default'> = { lead: 'ink', support: 'green', extra: 'default' };
const CATEGORIES = ['时代背景', '地理格局', '社会结构', '力量体系', '经济与日常', '核心矛盾', '留白', '其他'];

const PROFILE_FIELDS: { key: keyof CharacterCard; label: string; skeleton: boolean; hint?: string }[] = [
  { key: 'basic', label: '基本信息', skeleton: false },
  { key: 'outer', label: '性格底色 · 外在', skeleton: true },
  { key: 'inner', label: '性格底色 · 真实内在', skeleton: true },
  { key: 'situation', label: '特定情境反应', skeleton: true },
  { key: 'motive', label: '核心动机', skeleton: true },
  { key: 'fear', label: '恐惧与软肋', skeleton: true },
  { key: 'abilities', label: '能力与边界', skeleton: false },
  { key: 'voice', label: '说话习惯', skeleton: false, hint: '句长、口头禅、称呼、语气变化' },
  { key: 'relations', label: '关系网络', skeleton: false },
  { key: 'arc', label: '成长弧线', skeleton: false },
  { key: 'rules', label: '行为准则（硬约束）', skeleton: true, hint: '写“绝对不会做什么”，生成时违反即打回' },
  { key: 'appearances', label: '出场记录', skeleton: false },
];

export default function PrepTab({ data }: { data: WorkspaceData }) {
  const { work, rules, characters, power, styles } = data;
  const [quickOpen, setQuickOpen] = useState(false);
  const [quickMode, setQuickMode] = useState<'characters' | 'rules'>('characters');
  const [keyword, setKeyword] = useState('');
  const [pending, start] = useTransition();
  const [candidates, setCandidates] = useState<any[]>([]);
  const [meta, setMeta] = useState<any>(null);
  const [adopted, setAdopted] = useState<number[]>([]);
  const [extraBusy, setExtraBusy] = useState<string | null>(null);
  const [bundleBusy, setBundleBusy] = useState(false);
  const [powerPreview, setPowerPreview] = useState<{ name: string; tiers: any[]; note?: string; meta?: any } | null>(null);
  const [stylePreview, setStylePreview] = useState<{ content: string; meta?: any } | null>(null);
  const { toast } = useToast();
  const router = useRouter();

  const readiness = useMemo(
    () => [
      { label: '世界观规则', done: rules.filter((r) => r.rule_type === 'fixed').length >= 3, count: `${rules.filter((r) => r.rule_type === 'fixed').length} 条` },
      { label: '人物设定卡', done: characters.length >= 2 && characters.some((c) => c.tier === 'lead'), count: `${characters.length} 张` },
      { label: '力量体系', done: !!power && parseJSON<any[]>(power.tiers, []).length > 0, count: power ? `${parseJSON<any[]>(power.tiers, []).length} 阶` : '未建' },
      { label: '风格样本', done: styles.length > 0, count: `${styles.length} 份` },
    ],
    [rules, characters, power, styles]
  );

  const runQuick = (mode: 'characters' | 'rules') => {
    setQuickMode(mode);
    setQuickOpen(true);
    setCandidates([]);
    setAdopted([]);
    setMeta(null);
  };

  const generate = () => {
    start(async () => {
      const res = quickMode === 'characters' ? await aiGenerateCharacters(work.id, keyword) : await aiGenerateRules(work.id, keyword);
      if (!res.ok) {
        toast(res.error || '生成失败', 'error');
        return;
      }
      setCandidates(res.candidates || []);
      setMeta((res as any).meta);
      toast(res.candidates?.length ? '已生成初稿候选，逐条采纳' : '模型未返回可用结果', 'success');
    });
  };

  const generateBundle = async () => {
    if (bundleBusy) return;
    setBundleBusy(true);
    try {
      const res: any = await aiPrepBundleAction(work.id, keyword);
      if (!res.ok) {
        toast(res.error || '生成失败', 'error');
        return;
      }
      toast(res.note || '前期准备已生成', 'success');
      router.refresh();
    } finally {
      setBundleBusy(false);
    }
  };

  const generatePower = async () => {
    if (extraBusy) return;
    setExtraBusy('power');
    try {
      const res: any = await aiPowerAction(work.id, keyword);
      if (!res.ok) {
        toast(res.error || '生成失败', 'error');
        return;
      }
      setPowerPreview({ name: res.name, tiers: res.tiers, note: res.note, meta: res.meta });
      toast(`已生成力量体系草案${res.meta ? ` · ${res.meta.cost} 积分` : ''}`, 'success');
    } finally {
      setExtraBusy(null);
    }
  };

  const generateStyle = async () => {
    if (extraBusy) return;
    setExtraBusy('style');
    try {
      const res: any = await aiStyleAction(work.id, keyword);
      if (!res.ok) {
        toast(res.error || '生成失败', 'error');
        return;
      }
      setStylePreview({ content: res.content, meta: res.meta });
      toast(`已生成文风样本${res.meta ? ` · ${res.meta.cost} 积分` : ''}`, 'success');
    } finally {
      setExtraBusy(null);
    }
  };

  const adoptPower = () => {
    if (!powerPreview) return;
    start(async () => {
      const res = await savePowerSystem(work.id, powerPreview.name, powerPreview.tiers);
      if (!res.ok) {
        toast(res.error || '保存失败', 'error');
        return;
      }
      setPowerPreview(null);
      toast('力量体系已写入记忆库', 'success');
      router.refresh();
    });
  };

  const adoptStyle = () => {
    if (!stylePreview) return;
    start(async () => {
      const res = await saveStyleSample(work.id, 'AI 风格样本', stylePreview.content, 'AI 生成');
      if (!res.ok) {
        toast(res.error || '保存失败', 'error');
        return;
      }
      setStylePreview(null);
      toast('风格样本已保存', 'success');
      router.refresh();
    });
  };

  const adopt = (idx: number, candidate: any) => {
    start(async () => {
      if (quickMode === 'characters') {
        const res = await saveCharacter(work.id, {
          name: candidate.name,
          tier: candidate.tier || 'support',
          archetype: candidate.archetype || '',
          profile: candidate.profile || {},
          locked_fields: candidate.locked_fields || ['outer', 'inner', 'motive', 'fear', 'rules'],
          first_chapter: 1,
        });
        if (!res.ok) return toast(res.error || '采纳失败', 'error');
      } else {
        const res = await saveRule(work.id, {
          category: candidate.category || '其他',
          content: candidate.content || '',
          rule_type: candidate.rule_type || 'fixed',
        });
        if (!res.ok) return toast(res.error || '采纳失败', 'error');
      }
      setAdopted((prev) => [...prev, idx]);
      toast('已采纳并写入记忆库', 'success');
      router.refresh();
    });
  };

  const adoptAll = () => {
    start(async () => {
      let count = 0;
      for (let i = 0; i < candidates.length; i++) {
        if (adopted.includes(i)) continue;
        const candidate = candidates[i];
        if (quickMode === 'characters') {
          const res = await saveCharacter(work.id, {
            name: candidate.name,
            tier: candidate.tier || 'support',
            archetype: candidate.archetype || '',
            profile: candidate.profile || {},
            locked_fields: candidate.locked_fields || ['outer', 'inner', 'motive', 'fear', 'rules'],
            first_chapter: 1,
          });
          if (res.ok) count++;
        } else {
          const res = await saveRule(work.id, {
            category: candidate.category || '其他',
            content: candidate.content || '',
            rule_type: candidate.rule_type || 'fixed',
          });
          if (res.ok) count++;
        }
        setAdopted((prev) => [...prev, i]);
      }
      toast(`已采纳 ${count} 条`, 'success');
      router.refresh();
    });
  };

  return (
    <div>
      <div className="mb-4 grid gap-2.5 sm:grid-cols-4">
        {readiness.map((item, i) => (
          <div key={item.label} className="card-flat flex items-center gap-2.5 bg-white/55 p-3.5">
            {item.done ? <CheckCircle2 size={15} className="text-jade-500" /> : <Circle size={15} className="text-ink-300" />}
            <div className="min-w-0">
              <p className="text-[9px] uppercase tracking-wide text-ink-400">STEP 0{i + 1}</p>
              <p className="truncate text-[11.5px] font-medium text-ink-800">{item.label}</p>
              <p className="text-[9px] text-ink-400">{item.count}</p>
            </div>
          </div>
        ))}
      </div>

      <Card className="mb-4 !bg-ink-900 !text-white">
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/10">
            <Wand2 size={16} />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-medium">一键构建角色与世界观</p>
            <p className="mt-0.5 text-[10.5px] text-white/50">只给几个关键词，系统生成初稿并按结构归位；骨架仍需你锁定，AI 只补血肉。</p>
          </div>
          <div className="flex items-center gap-2 rounded-full bg-white/[0.07] px-3 py-1.5">
            <input
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="例如：长安 / 查案 / 以寿换术"
              className="w-48 bg-transparent text-[11px] text-white outline-none placeholder:text-white/30"
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={generateBundle}
              disabled={bundleBusy || !!extraBusy}
              className="rounded-full bg-white px-3.5 py-1.5 text-[11px] font-medium text-ink-900 transition hover:bg-white/90 disabled:opacity-50"
            >
              {bundleBusy ? <Loader2 size={11} className="inline animate-spin" /> : <Sparkles size={11} className="inline" />} AI 一键生成全部
            </button>
            <button onClick={() => runQuick('characters')} className="rounded-full bg-white/10 px-3.5 py-1.5 text-[11px] text-white/80 transition hover:bg-white/15">
              生成人物
            </button>
            <button onClick={() => runQuick('rules')} className="rounded-full bg-white/10 px-3.5 py-1.5 text-[11px] text-white/80 transition hover:bg-white/15">
              生成规则
            </button>
            <button onClick={generatePower} disabled={!!extraBusy} className="rounded-full bg-white/10 px-3.5 py-1.5 text-[11px] text-white/80 transition hover:bg-white/15 disabled:opacity-40">
              {extraBusy === 'power' ? <Loader2 size={11} className="inline animate-spin" /> : null} 生成力量体系
            </button>
            <button onClick={generateStyle} disabled={!!extraBusy} className="rounded-full bg-white/10 px-3.5 py-1.5 text-[11px] text-white/80 transition hover:bg-white/15 disabled:opacity-40">
              {extraBusy === 'style' ? <Loader2 size={11} className="inline animate-spin" /> : null} 生成文风样本
            </button>
          </div>
        </div>
      </Card>

      <div className="space-y-4">
        <RulesPanel workId={work.id} rules={rules} />
        <CharactersPanel workId={work.id} characters={characters} />
        <div className="grid gap-4 lg:grid-cols-2">
          <PowerPanel workId={work.id} power={power} />
          <StylePanel workId={work.id} styles={styles} />
        </div>
      </div>

      <Modal
        open={quickOpen}
        onClose={() => setQuickOpen(false)}
        title={quickMode === 'characters' ? 'AI 人物设定初稿' : 'AI 世界观规则初稿'}
        desc="产物是素材，不会直接锁进记忆库。逐条核对、采纳后再写入；骨架字段由你最终拍板。"
        width="max-w-3xl"
        footer={
          <>
            <button className="btn-secondary" onClick={() => setQuickOpen(false)}>关闭</button>
            <button className="btn-primary" onClick={adoptAll} disabled={pending || !candidates.length || adopted.length >= candidates.length}>
              {pending ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />}
              采纳全部（{candidates.length - adopted.length}）
            </button>
          </>
        }
      >
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <div className="flex flex-1 items-center gap-2 rounded-xl bg-white/70 px-3 py-2 hairline">
            <Sparkles size={13} className="text-ink-400" />
            <input
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder={quickMode === 'characters' ? '角色关键词、关系或反差设定' : '世界观关键词、规则方向'}
              className="min-w-0 flex-1 bg-transparent text-[12px] outline-none placeholder:text-ink-400"
            />
          </div>
          <button onClick={generate} disabled={pending} className="btn-primary !py-2 !text-[12px]">
            {pending ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
            {candidates.length ? '重新生成' : '生成初稿'}
          </button>
        </div>
        {meta && (
          <p className="mb-3 text-[10px] text-ink-400">
            由 {meta.model} 生成 · 消耗 {meta.cost} 积分
          </p>
        )}
        <div className="space-y-2.5">
          {candidates.map((c, i) => (
            <div key={i} className={cn('rounded-xl border p-4', adopted.includes(i) ? 'border-jade-200 bg-jade-50/40' : 'border-ink-900/[0.07] bg-white/60')}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  {quickMode === 'characters' ? (
                    <>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[13px] font-medium text-ink-900">{c.name}</span>
                        <Badge tone={TIER_TONE[c.tier] || 'default'}>{TIER_LABEL[c.tier] || c.tier}</Badge>
                        <span className="text-[10px] text-ink-400">{c.archetype}</span>
                      </div>
                      <p className="mt-1.5 text-[11.5px] text-ink-600">动机：{c.profile?.motive || '—'}</p>
                      <p className="mt-0.5 text-[10.5px] text-ink-400">恐惧：{c.profile?.fear || '—'}</p>
                      <p className="mt-0.5 text-[10.5px] text-ink-400">准则：{c.profile?.rules || '—'}</p>
                    </>
                  ) : (
                    <>
                      <div className="flex items-center gap-2">
                        <Badge tone={c.rule_type === 'blank' ? 'default' : 'ink'}>{c.rule_type === 'blank' ? '留白' : '已定死'}</Badge>
                        <span className="text-[10px] text-ink-400">{c.category}</span>
                      </div>
                      <p className="mt-2 text-[12px] leading-relaxed text-ink-700">{c.content}</p>
                    </>
                  )}
                </div>
                <button onClick={() => adopt(i, c)} disabled={adopted.includes(i) || pending} className="btn-secondary shrink-0 !px-3 !py-1.5 !text-[11px]">
                  {adopted.includes(i) ? '已采纳' : '采纳'}
                </button>
              </div>
            </div>
          ))}
          {!candidates.length && !pending && <p className="rounded-xl border border-dashed border-ink-900/10 py-10 text-center text-[11.5px] text-ink-400">填写关键词后点“生成初稿”。</p>}
        </div>
      </Modal>

      <Modal
        open={!!powerPreview}
        onClose={() => setPowerPreview(null)}
        title="AI 力量体系草案"
        desc="每一阶都要有升级条件与不可逆代价。确认后才会写入记忆库，之后每次生成都会校验。"
        width="max-w-2xl"
        footer={
          <>
            <button className="btn-secondary" onClick={() => setPowerPreview(null)}>放弃</button>
            <button className="btn-primary" onClick={adoptPower} disabled={pending}>
              {pending ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />}采纳并保存
            </button>
          </>
        }
      >
        {powerPreview && (
          <div className="space-y-3">
            <div className="rounded-xl bg-ink-900/[0.03] px-3 py-2.5">
              <p className="text-[13px] font-medium text-ink-900">{powerPreview.name}</p>
              {powerPreview.note && <p className="mt-1 text-[10px] leading-relaxed text-ink-500">{powerPreview.note}</p>}
              {powerPreview.meta && <p className="mt-1 text-[9.5px] text-ink-400">由 {powerPreview.meta.model} 生成 · {powerPreview.meta.cost} 积分</p>}
            </div>
            {powerPreview.tiers.map((tier, i) => (
              <div key={i} className="rounded-xl bg-white/60 p-3 hairline">
                <p className="text-[11.5px] font-medium text-ink-800">{tier.name || `第 ${i + 1} 阶`}</p>
                <div className="mt-1.5 grid gap-1.5 text-[10px] leading-relaxed text-ink-500 sm:grid-cols-3">
                  <p><span className="text-ink-400">升级条件：</span>{tier.condition || '—'}</p>
                  <p><span className="text-ink-400">能力：</span>{tier.abilities || '—'}</p>
                  <p><span className="text-ink-400">代价：</span>{tier.cost || '—'}</p>
                </div>
              </div>
            ))}
          </div>
        )}
      </Modal>

      <Modal
        open={!!stylePreview}
        onClose={() => setStylePreview(null)}
        title="AI 文风样本"
        desc="这段文字会成为后续生成与润色的文风基准。你可以先改，再保存。"
        width="max-w-2xl"
        footer={
          <>
            <button className="btn-secondary" onClick={() => setStylePreview(null)}>放弃</button>
            <button className="btn-primary" onClick={adoptStyle} disabled={pending}>
              {pending ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />}保存为风格样本
            </button>
          </>
        }
      >
        {stylePreview && (
          <div className="space-y-2">
            <pre className="whitespace-pre-wrap rounded-xl bg-ink-900/[0.03] p-4 text-[12px] leading-relaxed text-ink-700">{stylePreview.content}</pre>
            <textarea
              className="field-area min-h-[120px]"
              value={stylePreview.content}
              onChange={(e) => setStylePreview({ ...stylePreview, content: e.target.value })}
            />
            {stylePreview.meta && <p className="text-[9.5px] text-ink-400">由 {stylePreview.meta.model} 生成 · {stylePreview.meta.cost} 积分</p>}
          </div>
        )}
      </Modal>
    </div>
  );
}

function RulesPanel({ workId, rules }: { workId: number; rules: WorldRule[] }) {
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<WorldRule | null>(null);
  const [form, setForm] = useState({ category: '留白', content: '', rule_type: 'fixed' });
  const [pending, start] = useTransition();
  const { toast } = useToast();
  const router = useRouter();

  const groups = CATEGORIES.map((cat) => ({ cat, items: rules.filter((r) => r.category === cat) })).filter((g) => g.items.length);
  const others = rules.filter((r) => !CATEGORIES.includes(r.category));

  const openNew = () => {
    setEditing(null);
    setForm({ category: '留白', content: '', rule_type: 'fixed' });
    setOpen(true);
  };
  const openEdit = (rule: WorldRule) => {
    setEditing(rule);
    setForm({ category: rule.category, content: rule.content, rule_type: rule.rule_type });
    setOpen(true);
  };
  const save = () => {
    start(async () => {
      const res = await saveRule(workId, { id: editing?.id, ...form } as any);
      if (!res.ok) return toast(res.error || '保存失败', 'error');
      toast('规则已保存', 'success');
      setOpen(false);
      router.refresh();
    });
  };

  return (
    <Card>
      <SectionHeading
        title="世界观规则清单"
        desc="不写设定散文，只写能判断对错的条目。“已定死”任何生成不得违反；“留白”允许补充，但新增设定会先做冲突检测。"
        action={<button onClick={openNew} className="btn-secondary !py-2 !text-[12px]"><Plus size={13} /> 新增规则</button>}
      />
      <div className="space-y-4">
        {groups.map((g) => (
          <div key={g.cat}>
            <p className="mb-1.5 text-[10px] font-medium uppercase tracking-[0.12em] text-ink-400">{g.cat}</p>
            <div className="space-y-1.5">
              {g.items.map((rule) => <RuleRow key={rule.id} rule={rule} workId={workId} onEdit={openEdit} />)}
            </div>
          </div>
        ))}
        {others.length > 0 && (
          <div>
            <p className="mb-1.5 text-[10px] font-medium uppercase tracking-[0.12em] text-ink-400">其他</p>
            {others.map((rule) => <RuleRow key={rule.id} rule={rule} workId={workId} onEdit={openEdit} />)}
          </div>
        )}
        {!rules.length && <p className="py-6 text-center text-[11.5px] text-ink-400">还没有规则。先录入三到六条已定死的核心规则。</p>}
      </div>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={editing ? '编辑规则' : '新增规则'}
        desc="一句话，具体到可以被程序校验。避免“境界越高越强”这类无法判断的表述。"
        footer={<><button className="btn-secondary" onClick={() => setOpen(false)}>取消</button><button className="btn-primary" onClick={save} disabled={pending}>保存</button></>}
      >
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label">分类</label>
              <Select
                value={form.category}
                onChange={(v) => setForm({ ...form, category: v })}
                options={CATEGORIES.map((v) => ({ value: v, label: v }))}
              />
            </div>
            <div>
              <label className="label">类型</label>
              <Select
                value={form.rule_type}
                onChange={(v) => setForm({ ...form, rule_type: v })}
                options={[
                  { value: 'fixed', label: '已定死 · 生成不得违反' },
                  { value: 'blank', label: '留白 · 允许补充' },
                ]}
              />
            </div>
          </div>
          <div>
            <label className="label">规则内容</label>
            <textarea className="field-area min-h-[100px]" value={form.content} onChange={(e) => setForm({ ...form, content: e.target.value })} placeholder="例如：术法分四境，每境三层；施术须以寿数或记忆为代价。" />
          </div>
          <div className="flex items-center gap-2 rounded-xl bg-ink-900/[0.03] p-3 text-[10.5px] leading-relaxed text-ink-500">
            <ShieldCheck size={13} className="shrink-0" />
            删除测试：这条规则如果长期不被剧情引用，建议删掉，避免规则泛滥反过来限制写作自由。
          </div>
        </div>
      </Modal>
    </Card>
  );
}

function RuleRow({ rule, workId, onEdit }: { rule: WorldRule; workId: number; onEdit: (r: WorldRule) => void }) {
  const [pending, start] = useTransition();
  const { toast } = useToast();
  const router = useRouter();
  return (
    <div className="group flex items-start gap-2.5 rounded-xl bg-white/50 px-3 py-2.5 hairline transition hover:bg-white">
      <span className={cn('mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full', rule.rule_type === 'fixed' ? 'bg-ink-800' : 'bg-ink-300')} />
      <p className="min-w-0 flex-1 text-[11.5px] leading-relaxed text-ink-700">{rule.content}</p>
      <div className="flex shrink-0 items-center gap-1.5">
        {rule.rule_type === 'fixed' && rule.referenced === 1 && <span className="rounded bg-jade-50 px-1.5 py-0.5 text-[8.5px] text-jade-700">已引用</span>}
        <span className="rounded bg-ink-900/[0.04] px-1.5 py-0.5 text-[8.5px] text-ink-400">{rule.rule_type === 'fixed' ? '已定死' : '留白'}</span>
        <button onClick={() => onEdit(rule)} className="rounded p-1 text-ink-300 opacity-0 transition hover:bg-ink-900/5 hover:text-ink-700 group-hover:opacity-100" aria-label="编辑">
          <Pencil size={11} />
        </button>
        <ConfirmButton
          onConfirm={() =>
            start(async () => {
              const res = await deleteRule(workId, rule.id);
              if (res.ok) {
                toast('规则已删除', 'success');
                router.refresh();
              } else toast(res.error || '删除失败', 'error');
            })
          }
          className="rounded p-1 text-ink-300 opacity-0 transition hover:bg-seal-50 hover:text-seal-500 group-hover:opacity-100"
          confirmText="再点删除"
        >
          <Trash2 size={11} />
        </ConfirmButton>
      </div>
    </div>
  );
}

function CharactersPanel({ workId, characters }: { workId: number; characters: Character[] }) {
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Character | null>(null);
  const [form, setForm] = useState({
    name: '',
    tier: 'support',
    archetype: '',
    profile: {} as CharacterCard,
    locked: [] as string[],
    current_state: '',
    first_chapter: 1,
  });
  const [pending, start] = useTransition();
  const { toast } = useToast();
  const router = useRouter();

  const openNew = () => {
    setEditing(null);
    setForm({ name: '', tier: 'support', archetype: '', profile: {}, locked: ['outer', 'inner', 'motive', 'fear', 'rules'], current_state: '', first_chapter: 1 });
    setOpen(true);
  };
  const openEdit = (c: Character) => {
    setEditing(c);
    setForm({
      name: c.name,
      tier: c.tier,
      archetype: c.archetype,
      profile: parseJSON<CharacterCard>(c.profile, {}),
      locked: parseJSON<string[]>(c.locked_fields, []),
      current_state: c.current_state,
      first_chapter: c.first_chapter || 1,
    });
    setOpen(true);
  };
  const save = () => {
    if (!form.name.trim()) return toast('请填写角色名', 'error');
    start(async () => {
      const res = await saveCharacter(workId, {
        id: editing?.id,
        name: form.name,
        tier: form.tier,
        archetype: form.archetype,
        profile: form.profile,
        locked_fields: form.locked,
        current_state: form.current_state,
        first_chapter: form.first_chapter,
      });
      if (!res.ok) return toast(res.error || '保存失败', 'error');
      toast('人物卡已保存', 'success');
      setOpen(false);
      router.refresh();
    });
  };
  const updateField = (key: keyof CharacterCard, value: string) => setForm((f) => ({ ...f, profile: { ...f.profile, [key]: value } }));
  const toggleLock = (key: string) =>
    setForm((f) => ({ ...f, locked: f.locked.includes(key) ? f.locked.filter((k) => k !== key) : [...f.locked, key] }));

  return (
    <Card>
      <SectionHeading
        title="人物设定卡"
        desc="主角与重要反派用完整十字段卡。性格底色、核心动机、恐惧软肋、行为准则四项由你手写并锁定；AI 只补外貌、说话习惯、小动作。"
        action={<button onClick={openNew} className="btn-secondary !py-2 !text-[12px]"><Plus size={13} /> 新建人物</button>}
      />
      <div className="grid gap-2.5 sm:grid-cols-2">
        {characters.map((c) => {
          const p = parseJSON<CharacterCard>(c.profile, {});
          const locked = parseJSON<string[]>(c.locked_fields, []);
          return (
            <button key={c.id} onClick={() => openEdit(c)} className="group rounded-xl bg-white/55 p-3.5 text-left hairline transition hover:-translate-y-0.5 hover:bg-white hover:shadow-sm">
              <div className="flex items-start gap-2.5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-ink-900 text-[11px] font-medium text-white">{c.name.slice(0, 1)}</span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[12.5px] font-medium text-ink-900">{c.name}</span>
                    <Badge tone={TIER_TONE[c.tier] || 'default'} className="!px-2 !py-0.5 !text-[9px]">{TIER_LABEL[c.tier]}</Badge>
                  </div>
                  <p className="mt-0.5 truncate text-[10px] text-ink-400">{c.archetype}</p>
                </div>
                <span className="flex items-center gap-1 text-[9px] text-ink-400"><Lock size={9} /> {locked.length}</span>
              </div>
              <p className="mt-2 line-clamp-2 text-[10.5px] leading-relaxed text-ink-500">{p.motive || '未填写核心动机'}</p>
              <p className="mt-1 line-clamp-1 text-[9.5px] text-ink-400">准则：{p.rules || '未填写'}</p>
            </button>
          );
        })}
        {characters.length === 0 && <p className="col-span-2 rounded-xl border border-dashed border-ink-900/10 py-8 text-center text-[11.5px] text-ink-400">还没有人物卡。先建立主角与重要反派。</p>}
      </div>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={editing ? `编辑 · ${editing.name}` : '新建人物'}
        desc="锁定的字段在后续生成中不允许 AI 改写；未锁定的字段可由 AI 补全候选后逐条筛改。"
        width="max-w-3xl"
        footer={
          <div className="flex w-full items-center justify-between">
            <div>
              {editing && (
                <ConfirmButton
                  className="btn-danger !py-2 !text-[12px]"
                  confirmText="确认删除该角色？"
                  onConfirm={() =>
                    start(async () => {
                      const res = await deleteCharacter(workId, editing.id);
                      if (res.ok) {
                        toast('角色已删除', 'success');
                        setOpen(false);
                        router.refresh();
                      } else toast(res.error || '删除失败', 'error');
                    })
                  }
                >
                  <Trash2 size={13} /> 删除角色
                </ConfirmButton>
              )}
            </div>
            <div className="flex gap-2">
              <button className="btn-secondary" onClick={() => setOpen(false)}>取消</button>
              <button className="btn-primary" onClick={save} disabled={pending}>{pending ? <Loader2 size={13} className="animate-spin" /> : null}保存</button>
            </div>
          </div>
        }
      >
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="label">姓名</label>
              <input className="field" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </div>
            <div>
              <label className="label">档位</label>
              <Select
                value={form.tier}
                onChange={(v) => setForm({ ...form, tier: v })}
                menuWidth={230}
                options={[
                  { value: 'lead', label: '主角 / 重要反派（十字段）' },
                  { value: 'support', label: '重要配角（精简卡）' },
                  { value: 'extra', label: '龙套（一句话印象）' },
                ]}
              />
            </div>
            <div>
              <label className="label">出场章节</label>
              <input type="number" min={1} className="field" value={form.first_chapter} onChange={(e) => setForm({ ...form, first_chapter: Number(e.target.value) })} />
            </div>
          </div>
          <div>
            <label className="label">一句话角色定位</label>
            <input className="field" value={form.archetype} onChange={(e) => setForm({ ...form, archetype: e.target.value })} placeholder="例如：冷面查案者 / 复仇者" />
          </div>
          <div>
            <label className="label">当前状态</label>
            <input className="field" value={form.current_state} onChange={(e) => setForm({ ...form, current_state: e.target.value })} placeholder="在哪、伤势、实力、与谁关系如何" />
          </div>
          <div className="space-y-3">
            {PROFILE_FIELDS.map((field) => {
              const lockedField = form.locked.includes(field.key as string);
              return (
                <div key={field.key} className={cn('rounded-xl p-3', field.skeleton ? 'bg-ink-900/[0.025]' : 'bg-white/50 hairline')}>
                  <div className="mb-1.5 flex items-center justify-between">
                    <label className="text-[11px] font-medium text-ink-600">
                      {field.label}
                      {field.hint && <span className="ml-1.5 font-normal text-ink-400">· {field.hint}</span>}
                    </label>
                    {field.skeleton && (
                      <button onClick={() => toggleLock(field.key as string)} className={cn('flex items-center gap-1 rounded-full px-2 py-0.5 text-[9px]', lockedField ? 'bg-ink-900 text-white' : 'bg-ink-900/[0.06] text-ink-400')}>
                        {lockedField ? <Lock size={8} /> : <Unlock size={8} />}
                        {lockedField ? '已锁定' : '未锁定'}
                      </button>
                    )}
                  </div>
                  <textarea
                    className={cn('field-area min-h-[62px] !text-[12px]', field.skeleton && '!bg-white/80')}
                    value={(form.profile as any)[field.key] || ''}
                    onChange={(e) => updateField(field.key, e.target.value)}
                    placeholder={field.key === 'rules' ? '绝不滥杀；不喝陌生人的酒；不在人前显露术法……' : ''}
                  />
                </div>
              );
            })}
          </div>
        </div>
      </Modal>
    </Card>
  );
}

function PowerPanel({ workId, power }: { workId: number; power: WorkspaceData['power'] }) {
  const rows = parseJSON<any[]>(power?.tiers || '[]', []);
  const [name, setName] = useState(power?.name || '');
  const [tiers, setTiers] = useState(rows.length ? rows : [{ name: '', condition: '', abilities: '', cost: '' }]);
  const [pending, start] = useTransition();
  const { toast } = useToast();
  const router = useRouter();

  const save = () => {
    start(async () => {
      const res = await savePowerSystem(workId, name, tiers.filter((t) => t.name.trim()));
      if (res.ok) {
        toast('力量体系已保存', 'success');
        router.refresh();
      } else toast(res.error || '保存失败', 'error');
    });
  };

  return (
    <Card>
      <SectionHeading
        title="力量体系表"
        desc="等级、升级条件、能力差异、升级代价全部条目化。每次主角变强，系统都会回表校验。"
        action={<button onClick={save} disabled={pending} className="btn-secondary !py-2 !text-[12px]">{pending ? <Loader2 size={12} className="animate-spin" /> : null}保存</button>}
      />
      <div className="space-y-3">
        <div>
          <label className="label">体系名称</label>
          <input className="field" value={name} onChange={(e) => setName(e.target.value)} placeholder="例如：观星术 · 四境十二层" />
        </div>
        {tiers.map((tier, i) => (
          <div key={i} className="rounded-xl bg-white/50 p-3 hairline">
            <div className="mb-2 flex items-center justify-between gap-2">
              <input className="field !py-1.5 !text-[12px]" value={tier.name} onChange={(e) => setTiers(tiers.map((t, j) => (j === i ? { ...t, name: e.target.value } : t)))} placeholder={`第 ${i + 1} 阶名称`} />
              <button onClick={() => setTiers(tiers.filter((_, j) => j !== i))} className="rounded p-1 text-ink-300 hover:text-seal-500" aria-label="删除等级">
                <Trash2 size={12} />
              </button>
            </div>
            <div className="grid gap-2 sm:grid-cols-3">
              <textarea className="field-area min-h-[54px] !text-[10.5px]" value={tier.condition} onChange={(e) => setTiers(tiers.map((t, j) => (j === i ? { ...t, condition: e.target.value } : t)))} placeholder="升级条件" />
              <textarea className="field-area min-h-[54px] !text-[10.5px]" value={tier.abilities} onChange={(e) => setTiers(tiers.map((t, j) => (j === i ? { ...t, abilities: e.target.value } : t)))} placeholder="该阶能力差异" />
              <textarea className="field-area min-h-[54px] !text-[10.5px]" value={tier.cost} onChange={(e) => setTiers(tiers.map((t, j) => (j === i ? { ...t, cost: e.target.value } : t)))} placeholder="升级代价" />
            </div>
          </div>
        ))}
        <button onClick={() => setTiers([...tiers, { name: '', condition: '', abilities: '', cost: '' }])} className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-ink-900/15 py-2 text-[11px] text-ink-400 hover:bg-white/50 hover:text-ink-700">
          <Plus size={12} /> 增加一阶
        </button>
      </div>
    </Card>
  );
}

function StylePanel({ workId, styles }: { workId: number; styles: WorkspaceData['styles'] }) {
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [pending, start] = useTransition();
  const { toast } = useToast();
  const router = useRouter();

  const add = () => {
    if (content.trim().length < 80) return toast('风格样本建议至少 80 字', 'error');
    start(async () => {
      const res = await saveStyleSample(workId, title || '风格样本', content);
      if (res.ok) {
        toast('风格样本已保存', 'success');
        setTitle('');
        setContent('');
        router.refresh();
      } else toast(res.error || '保存失败', 'error');
    });
  };

  return (
    <Card>
      <SectionHeading title="风格样本" desc="作者手写、改出来的或认可的同类型片段。每次生成与润色都会对照它。" />
      <div className="space-y-2">
        {styles.map((s) => (
          <div key={s.id} className="group rounded-xl bg-white/50 p-3 hairline">
            <div className="flex items-center justify-between">
              <p className="text-[11px] font-medium text-ink-700">{s.title}</p>
              <ConfirmButton
                className="rounded p-1 text-ink-300 opacity-0 transition hover:text-seal-500 group-hover:opacity-100"
                confirmText="确认删除"
                onConfirm={() =>
                  start(async () => {
                    const res = await deleteStyleSample(workId, s.id);
                    if (res.ok) {
                      toast('已删除', 'success');
                      router.refresh();
                    }
                  })
                }
              >
                <Trash2 size={11} />
              </ConfirmButton>
            </div>
            <p className="mt-1 line-clamp-3 whitespace-pre-wrap text-[10px] leading-relaxed text-ink-400">{s.content}</p>
            <p className="mt-1.5 text-[8.5px] text-ink-300">{s.source}</p>
          </div>
        ))}
      </div>
      <div className="mt-3 space-y-2">
        <input className="field !py-2 !text-[11.5px]" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="样本标题（可选）" />
        <textarea className="field-area min-h-[96px]" value={content} onChange={(e) => setContent(e.target.value)} placeholder="粘贴一段你认可的文字，作为全书文风基准……" />
        <button onClick={add} disabled={pending} className="btn-secondary w-full !py-2 !text-[11.5px]">{pending ? <Loader2 size={12} className="animate-spin" /> : <PenLine size={12} />}保存样本</button>
      </div>
    </Card>
  );
}
