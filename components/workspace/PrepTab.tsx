'use client';

import Link from 'next/link';
import { Select } from '@/components/ui/Select';
import { useMemo, useRef, useState, useTransition } from 'react';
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
  PenLine,
  CheckCircle2,
  Palette,
  FileText,
  Globe2,
  Users,
  Flame,
  ListChecks,
  TriangleAlert,
  ArrowRight,
} from 'lucide-react';
import type { WorkspaceData } from '@/lib/workspace';
import type { Character, CharacterCard, WorldRule } from '@/lib/types';
import {
  deleteCharacter,
  deleteRule,
  deleteStyleSample,
  saveCharacter,
  savePowerSystem,
  saveRule,
  saveStyleSample,
} from '@/lib/actions/prep';
import { checkSetupAction, applySetupFixAction, type SetupIssue } from '@/lib/actions/setupflow';
import { saveVolume } from '@/lib/actions/work';
import { AiModelPicker, resolveDefaultModel } from '@/components/workspace/AiModelPicker';
import type { PrepKind, PrepInput, VolumeDraft, PowerDraft, WorldDraftItem, CharacterDraftItem } from '@/lib/ai/prep';
import { Modal, ConfirmButton, ConfirmDialog } from '@/components/ui/Modal';
import { Badge, Card, SectionHeading } from '@/components/ui/primitives';
import { PreviewPanel, PreviewPick, DiffView } from '@/components/ui/PreviewPanel';
import { ChipGroup } from '@/components/ui/ChipGroup';
import { useToast } from '@/components/ui/Toast';
import { cn, parseJSON } from '@/lib/utils';

const TIER_LABEL: Record<string, string> = { lead: '主角 / 重要反派', support: '重要配角', extra: '龙套' };
const TIER_TONE: Record<string, 'ink' | 'green' | 'default'> = { lead: 'ink', support: 'green', extra: 'default' };
const CATEGORIES = ['地理格局', '势力组织', '社会制度', '历史沿革', '禁忌', '力量体系', '经济与日常', '其他'];

const RULE_LABEL: Record<string, string> = { fixed: '硬约束', soft: '软约束', blank: '留白' };

const PROFILE_FIELDS: { key: keyof CharacterCard; label: string; skeleton: boolean; hint?: string }[] = [
  { key: 'basic', label: '基本信息', skeleton: false },
  { key: 'appearance', label: '外貌', skeleton: false, hint: '五官、体态、标志性特征' },
  { key: 'outer', label: '性格底色 · 外在', skeleton: true },
  { key: 'inner', label: '性格底色 · 真实内在', skeleton: true },
  { key: 'situation', label: '特定情境反应', skeleton: true },
  { key: 'motive', label: '核心动机', skeleton: true },
  { key: 'fear', label: '恐惧与软肋', skeleton: true },
  { key: 'abilities', label: '能力与边界', skeleton: false },
  { key: 'realm', label: '当前境界', skeleton: false, hint: '与力量体系联动，例如“第三境 · 观火”' },
  { key: 'voice', label: '说话习惯', skeleton: false, hint: '句长、口头禅、称呼、语气变化' },
  { key: 'relations', label: '关系网络', skeleton: false },
  { key: 'arc', label: '成长弧线', skeleton: false },
  { key: 'rules', label: '行为准则（硬约束）', skeleton: true, hint: '写“绝对不会做什么”，生成时违反即打回' },
  { key: 'appearances', label: '出场记录', skeleton: false },
];

type StepKey = 'outline' | 'world' | 'characters' | 'power' | 'check';

const STEPS: { key: StepKey; label: string; hint: string; icon: typeof FileText }[] = [
  { key: 'outline', label: '大纲', hint: '确认这一卷的起止与核心冲突', icon: FileText },
  { key: 'world', label: '世界观', hint: '先把硬规则定死', icon: Globe2 },
  { key: 'characters', label: '人物', hint: '主角与重要反派的卡', icon: Users },
  { key: 'power', label: '力量体系', hint: '等级、代价与上限', icon: Flame },
  { key: 'check', label: '冲突检查', hint: '找出矛盾与缺漏', icon: ListChecks },
];

const SEVERITY: Record<string, { label: string; tone: 'red' | 'amber' | 'green' }> = {
  red: { label: '必须修', tone: 'red' },
  yellow: { label: '建议修', tone: 'amber' },
  green: { label: '可选补', tone: 'green' },
};

const EMPTY_PICK: Record<string, number[]> = { outline: [0], world: [], characters: [], power: [0], check: [] };

export default function PrepTab({ data }: { data: WorkspaceData }) {
  const { work, rules, characters, power, styles, volumes } = data;
  const models = data.models || [];
  const [modelId, setModelId] = useState<number | null>(() =>
    resolveDefaultModel(models, data.preferredModelId, work.locked_model)
  );
  const [step, setStep] = useState<StepKey>('outline');
  const [requirement, setRequirement] = useState('');
  const [count, setCount] = useState(4);
  const [groups, setGroups] = useState<string[]>(['地理格局', '势力组织', '社会禁忌']);
  const [streaming, setStreaming] = useState(false);
  const [partial, setPartial] = useState('');
  const [meta, setMeta] = useState<{ cost?: number; model?: string } | null>(null);
  const [outlineDraft, setOutlineDraft] = useState<VolumeDraft | null>(null);
  const [worldDraft, setWorldDraft] = useState<WorldDraftItem[]>([]);
  const [charDraft, setCharDraft] = useState<CharacterDraftItem[]>([]);
  const [powerDraft, setPowerDraft] = useState<PowerDraft | null>(null);
  const [picked, setPicked] = useState<Record<string, number[]>>(EMPTY_PICK);
  const [diff, setDiff] = useState<{ step: StepKey; before: string; after: string } | null>(null);
  const [issues, setIssues] = useState<SetupIssue[] | null>(null);
  const [checkBusy, setCheckBusy] = useState(false);
  const [checkMeta, setCheckMeta] = useState<{ cost?: number; model?: string } | null>(null);
  const [checkApplied, setCheckApplied] = useState<string[]>([]);
  const [confirmPower, setConfirmPower] = useState(false);
  const [pending, start] = useTransition();
  const abortRef = useRef<AbortController | null>(null);
  const { toast } = useToast();
  const router = useRouter();

  const progress = useMemo(
    () => ({
      outline: volumes.length > 0,
      world: rules.filter((r) => r.rule_type === 'fixed').length >= 3 || rules.length >= 5,
      characters: characters.length >= 2 && characters.some((c) => c.tier === 'lead'),
      power: !!power && parseJSON<any[]>(power.tiers, []).length > 0,
      check: !!issues || !!checkApplied.length,
    }),
    [volumes, rules, characters, power, issues, checkApplied]
  );

  /** 统一的流式生成：只进预览，不写库；中断不扣未产生的费用 */
  const runStream = async (kind: PrepKind, input: PrepInput, onDraft: (draft: any, m: any) => void) => {
    if (!models.length) {
      toast('管理员尚未配置可用的文本模型，请先到计费页查看', 'error');
      return;
    }
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setStreaming(true);
    setPartial('');
    let text = '';
    try {
      const res = await fetch('/api/generate/prep', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, workId: work.id, modelId, input }),
        signal: ctrl.signal,
      });
      if (!res.ok || !res.body) {
        const payload = await res.json().catch(() => ({}));
        throw new Error(payload.error || `生成失败（${res.status}）`);
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let done = false;
      while (!done) {
        const chunk = await reader.read();
        if (chunk.done) break;
        buffer += decoder.decode(chunk.value, { stream: true });
        const blocks = buffer.split('\n\n');
        buffer = blocks.pop() || '';
        for (const block of blocks) {
          const line = block.split('\n').find((l) => l.startsWith('data:'));
          if (!line) continue;
          let evt: any;
          try {
            evt = JSON.parse(line.slice(5).trim());
          } catch {
            continue;
          }
          if (evt.type === 'chunk') {
            text += evt.text || '';
            setPartial(text);
          } else if (evt.type === 'draft') {
            onDraft(evt.data, evt.meta);
          } else if (evt.type === 'meta') {
            setMeta({ cost: evt.cost, model: evt.model });
          } else if (evt.type === 'error') {
            throw new Error(evt.message || '生成失败');
          } else if (evt.type === 'done') {
            done = true;
          }
        }
      }
    } catch (e) {
      if (ctrl.signal.aborted) {
        toast(text.trim() ? '已中断，本次结果未写入；可重新生成' : '已中断本次生成，未产生费用', 'success');
      } else {
        toast(e instanceof Error ? e.message : '生成失败', 'error');
      }
    } finally {
      setStreaming(false);
      if (abortRef.current === ctrl) abortRef.current = null;
    }
  };

  const generateCurrent = () => {
    setMeta(null);
    setDiff(null);
    if (step === 'outline') {
      void runStream('volume', { requirement, count: 1 }, (draft, m) => {
        setOutlineDraft(draft);
        setPicked((p) => ({ ...p, outline: [0] }));
        setMeta(m);
        toast('卷纲草案已生成，确认后写入', 'success');
      });
      return;
    }
    if (step === 'world') {
      void runStream('world', { count, groups, requirement }, (draft, m) => {
        const list: WorldDraftItem[] = Array.isArray(draft) ? draft : draft?.world || [];
        setWorldDraft(list);
        setPicked((p) => ({ ...p, world: list.map((_, i) => i) }));
        setMeta(m);
        toast(`已生成 ${list.length} 条规则草案`, 'success');
      });
      return;
    }
    if (step === 'characters') {
      void runStream('characters', { count, requirement }, (draft, m) => {
        const list: CharacterDraftItem[] = Array.isArray(draft) ? draft : draft?.characters || [];
        setCharDraft(list);
        setPicked((p) => ({ ...p, characters: list.map((_, i) => i) }));
        setMeta(m);
        toast(`已生成 ${list.length} 张人物卡草案`, 'success');
      });
      return;
    }
    if (step === 'power') {
      void runStream('power', { requirement }, (draft, m) => {
        setPowerDraft(draft);
        setPicked((p) => ({ ...p, power: [0] }));
        setMeta(m);
        toast('力量体系草案已生成', 'success');
      });
    }
  };

  const runCheck = async () => {
    setCheckBusy(true);
    setCheckApplied([]);
    const res = await checkSetupAction(work.id, modelId);
    setCheckBusy(false);
    if (!res.ok) return toast(res.error || '检查失败', 'error');
    setIssues(res.issues);
    setPicked((p) => ({ ...p, check: res.issues.map((_, i) => i) }));
    setCheckMeta({ cost: res.cost, model: res.model });
    toast(`检查完成 · 发现 ${res.issues.length} 个问题`, 'success');
  };

  const adoptOutline = () =>
    start(async () => {
      if (!outlineDraft) return;
      const res = await saveVolume(work.id, { ...outlineDraft });
      if (!res.ok) return toast(res.error || '保存失败', 'error');
      setOutlineDraft(null);
      toast('卷纲已写入大纲', 'success');
      router.refresh();
    });

  const adoptWorld = () =>
    start(async () => {
      let ok = 0;
      for (const i of picked.world) {
        const item = worldDraft[i];
        if (!item?.content?.trim()) continue;
        const res = await saveRule(work.id, {
          category: item.category || '其他',
          name: item.name || '',
          content: item.content,
          rule_type: item.strength || 'soft',
        });
        if (res.ok) ok++;
      }
      if (!ok) return toast('没有可采纳的规则', 'error');
      setWorldDraft([]);
      setPicked((p) => ({ ...p, world: [] }));
      toast(`已采纳 ${ok} 条规则`, 'success');
      router.refresh();
    });

  const adoptCharacters = () =>
    start(async () => {
      let ok = 0;
      for (const i of picked.characters) {
        const item = charDraft[i];
        if (!item?.name?.trim()) continue;
        const res = await saveCharacter(work.id, {
          name: item.name,
          tier: item.tier || 'support',
          archetype: item.archetype || '',
          profile: (item.profile || {}) as CharacterCard,
          locked_fields: ['outer', 'inner', 'motive', 'fear', 'rules'],
          first_chapter: item.first_chapter || 1,
        });
        if (res.ok) ok++;
      }
      if (!ok) return toast('没有可采纳的人物卡', 'error');
      setCharDraft([]);
      setPicked((p) => ({ ...p, characters: [] }));
      toast(`已采纳 ${ok} 张人物卡`, 'success');
      router.refresh();
    });

  const adoptPower = () => {
    if (!powerDraft) return;
    if (power) {
      setConfirmPower(true);
      return;
    }
    doAdoptPower();
  };
  const doAdoptPower = () =>
    start(async () => {
      if (!powerDraft) return;
      const res = await savePowerSystem(work.id, powerDraft.name || '力量体系', powerDraft.tiers || []);
      if (!res.ok) return toast(res.error || '保存失败', 'error');
      setConfirmPower(false);
      setPowerDraft(null);
      setPicked((p) => ({ ...p, power: [] }));
      toast('力量体系已写入', 'success');
      router.refresh();
    });

  const adoptCheck = () =>
    start(async () => {
      if (!issues) return;
      let applied = 0;
      let failed = 0;
      for (const i of picked.check) {
        const issue = issues[i];
        if (!issue || issue.fix?.kind === 'note') continue;
        const res = await applySetupFixAction(work.id, issue);
        if (res.ok) {
          applied++;
          if (res.applied) setCheckApplied((prev) => [res.applied!, ...prev]);
        } else failed++;
      }
      setIssues((prev) => (prev ? prev.filter((_, i) => !picked.check.includes(i) || prev[i].fix?.kind === 'note') : prev));
      setPicked((p) => ({ ...p, check: [] }));
      if (applied) toast(`已应用 ${applied} 条修复${failed ? `，${failed} 条需手动处理` : ''}`, 'success');
      else toast('选中的条目需要手动修改，已附建议', 'error');
      if (applied) router.refresh();
    });

  const regenWorld = (i: number) => {
    const target = worldDraft[i];
    if (!target) return;
    void runStream('world', { count: 1, groups: [target.category], target, requirement: '在原条目基础上重写' }, (draft, m) => {
      const list: WorldDraftItem[] = Array.isArray(draft) ? draft : draft?.world || [];
      const next = list[0];
      if (!next) return;
      setWorldDraft((prev) => prev.map((x, j) => (j === i ? next : x)));
      setDiff({ step: 'world', before: target.content, after: next.content });
      setMeta(m);
    });
  };

  const regenCharacter = (i: number) => {
    const target = charDraft[i];
    if (!target) return;
    void runStream('characters', { count: 1, target, requirement: '在同一角色定位上重写人物卡' }, (draft, m) => {
      const list: CharacterDraftItem[] = Array.isArray(draft) ? draft : draft?.characters || [];
      const next = list[0];
      if (!next) return;
      setCharDraft((prev) => prev.map((x, j) => (j === i ? next : x)));
      setDiff({
        step: 'characters',
        before: JSON.stringify(target.profile || {}, null, 2),
        after: JSON.stringify(next.profile || {}, null, 2),
      });
      setMeta(m);
    });
  };

  const toggle = (key: string, i: number) =>
    setPicked((p) => ({
      ...p,
      [key]: p[key].includes(i) ? p[key].filter((x) => x !== i) : [...p[key], i],
    }));

  const currentStep = STEPS.find((s) => s.key === step)!;
  const hasDraft =
    step === 'outline'
      ? !!outlineDraft
      : step === 'world'
        ? worldDraft.length > 0
        : step === 'characters'
          ? charDraft.length > 0
          : step === 'power'
            ? !!powerDraft
            : !!issues;

  const powerBefore = power
    ? `${power.name}\n${parseJSON<any[]>(power.tiers, [])
        .map((t) => `${t.name}｜条件：${t.condition || '—'}｜能力：${t.abilities || '—'}｜代价：${t.cost || '—'}`)
        .join('\n')}`
    : '';
  const powerAfter = powerDraft
    ? `${powerDraft.name}\n${(powerDraft.tiers || [])
        .map((t) => `${t.name}｜条件：${t.condition || '—'}｜能力：${t.abilities || '—'}｜代价：${t.cost || '—'}`)
        .join('\n')}`
    : '';

  const stepButtonLabel: Record<StepKey, string> = {
    outline: '生成卷纲草案',
    world: '生成世界观草案',
    characters: '生成人物卡草案',
    power: '生成力量体系草案',
    check: '开始冲突检查',
  };
  const adoptLabel: Record<StepKey, string> = {
    outline: '采纳这一卷',
    world: `采纳选中 ${picked.world.length} 条`,
    characters: `采纳选中 ${picked.characters.length} 张`,
    power: '采纳力量体系',
    check: `应用选中 ${picked.check.length} 条`,
  };

  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="flex items-center gap-1.5 text-[14px] font-semibold text-ink-900">
              <Wand2 size={14} className="text-seal-500" />
              设定构建
            </h2>
            <p className="mt-0.5 max-w-xl text-[10.5px] leading-relaxed text-ink-400">
              五步走完一套可用的开书设定。每步单独生成、单独确认，不会一口气跑完再统一采纳，也不会在你看不到时连续扣费。
            </p>
          </div>
          <AiModelPicker models={models} value={modelId} onChange={setModelId} label="本流程模型" compact />
        </div>

        <ol className="mt-3 grid gap-1.5 sm:grid-cols-2 xl:grid-cols-5">
          {STEPS.map((s, i) => {
            const on = s.key === step;
            const done = progress[s.key];
            const Icon = s.icon;
            return (
              <li key={s.key}>
                <button
                  type="button"
                  onClick={() => setStep(s.key)}
                  className={cn(
                    'flex w-full items-center gap-2 rounded-xl border px-2.5 py-2 text-left transition max-sm:min-h-[44px]',
                    on ? 'border-ink-900/20 bg-white shadow-sm' : 'border-ink-900/[0.06] bg-white/40 hover:bg-white/70'
                  )}
                >
                  <span
                    className={cn(
                      'grid h-6 w-6 shrink-0 place-items-center rounded-full text-[10px] font-semibold',
                      done ? 'bg-jade-50 text-jade-700' : on ? 'bg-ink-900 text-white' : 'bg-ink-900/[0.06] text-ink-500'
                    )}
                  >
                    {done ? <CheckCircle2 size={13} /> : i + 1}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className={cn('flex items-center gap-1 truncate text-[11.5px]', on ? 'font-medium text-ink-900' : 'text-ink-600')}>
                      <Icon size={11} /> {s.label}
                    </span>
                    <span className="mt-0.5 block truncate text-[9px] text-ink-400">{s.hint}</span>
                  </span>
                  {on ? <ArrowRight size={12} className="shrink-0 text-seal-500" /> : null}
                </button>
              </li>
            );
          })}
        </ol>
      </Card>

      <div className="grid gap-4 xl:grid-cols-[0.85fr_1.15fr]">
        <Card className="!self-start">
          <SectionHeading title={`第 ${STEPS.findIndex((s) => s.key === step) + 1} 步 · ${currentStep.label}`} desc={currentStep.hint} />

          {step === 'outline' && (
            <div className="space-y-3">
              <p className="rounded-xl bg-ink-900/[0.025] px-3 py-2 text-[10px] leading-relaxed text-ink-500">
                已有 {volumes.length} 卷 / {data.chapters.length} 章。
                <Link href={`/app/works/${work.id}?tab=outline`} className="ml-1 text-seal-600 underline underline-offset-2">
                  去大纲页调整结构
                </Link>
              </p>
              <label>
                <span className="label">这一卷要写什么</span>
                <textarea
                  className="field-area min-h-[90px]"
                  value={requirement}
                  onChange={(e) => setRequirement(e.target.value)}
                  placeholder="例如：第二卷，主角进入矿区，发现灵气衰退的真相，结尾与旧友决裂"
                />
              </label>
            </div>
          )}

          {step === 'world' && (
            <div className="space-y-3">
              <div>
                <span className="label">目标分组</span>
                <ChipGroup multiple ariaLabel="世界观分组" value={groups} onChange={setGroups} options={CATEGORIES.map((c) => ({ value: c, label: c }))} />
              </div>
              <label>
                <span className="label">补充要求</span>
                <textarea
                  className="field-area min-h-[80px]"
                  value={requirement}
                  onChange={(e) => setRequirement(e.target.value)}
                  placeholder="例如：规则要能用一句话判断对错，不要散文式设定"
                />
              </label>
              <label className="block">
                <span className="label">本步条数</span>
                <Select
                  value={String(count)}
                  onChange={(v) => setCount(Number(v))}
                  options={[2, 3, 4, 5, 6, 8].map((n) => ({ value: String(n), label: `${n} 条` }))}
                  menuWidth={120}
                />
              </label>
            </div>
          )}

          {step === 'characters' && (
            <div className="space-y-3">
              <label>
                <span className="label">人物要求</span>
                <textarea
                  className="field-area min-h-[90px]"
                  value={requirement}
                  onChange={(e) => setRequirement(e.target.value)}
                  placeholder="例如：一个表面温和、实际狠辣的掌权者，与主角有旧恩"
                />
              </label>
              <label className="block">
                <span className="label">本步张数</span>
                <Select
                  value={String(count)}
                  onChange={(v) => setCount(Number(v))}
                  options={[2, 3, 4, 5, 6].map((n) => ({ value: String(n), label: `${n} 张` }))}
                  menuWidth={120}
                />
              </label>
              <p className="text-[9.5px] leading-relaxed text-ink-400">
                性格底色、核心动机、恐惧、行为准则会默认锁定；AI 只补外貌、说话习惯与小动作。
              </p>
            </div>
          )}

          {step === 'power' && (
            <div className="space-y-3">
              <label>
                <span className="label">体系要求</span>
                <textarea
                  className="field-area min-h-[100px]"
                  value={requirement}
                  onChange={(e) => setRequirement(e.target.value)}
                  placeholder="例如：四境十二层，每次晋升要付出记忆；越高阶越难隐藏气息"
                />
              </label>
              {power && (
                <p className="flex items-start gap-1.5 rounded-xl bg-amber-50/70 px-3 py-2 text-[10px] leading-relaxed text-amber-700">
                  <TriangleAlert size={12} className="mt-0.5 shrink-0" />
                  作品已有力量体系。采纳会覆盖现有层级，下一步会先给你差异对照。
                </p>
              )}
            </div>
          )}

          {step === 'check' && (
            <div className="space-y-3">
              <p className="text-[10.5px] leading-relaxed text-ink-500">
                检查会读取当前大纲、世界观规则、人物卡与力量体系，找出前后矛盾、缺失代价、能力越界与人物断层。
              </p>
              <p className="text-[10.5px] leading-relaxed text-ink-500">
                每条问题都会给一个可执行修复；只有你勾选并点「应用」才会写库，纯建议类不会自动改。
              </p>
              {progress.check && (
                <p className="flex items-center gap-1.5 text-[10px] text-jade-700">
                  <CheckCircle2 size={12} /> 已经检查过，可随时重新检查
                </p>
              )}
            </div>
          )}

          <button
            type="button"
            className="btn-primary mt-4 w-full"
            disabled={streaming || checkBusy || !models.length}
            onClick={() => (step === 'check' ? void runCheck() : generateCurrent())}
          >
            {streaming || checkBusy ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
            {streaming || checkBusy ? '正在生成…' : stepButtonLabel[step]}
          </button>
          {(streaming || checkBusy) && (
            <button
              type="button"
              className="btn-secondary mt-2 w-full"
              onClick={() => {
                abortRef.current?.abort();
                setCheckBusy(false);
              }}
            >
              中断
            </button>
          )}
          <p className="mt-2 text-center text-[9.5px] text-ink-400">生成会按任务单独计费，确认前不会写入作品。</p>
        </Card>

        <PreviewPanel
          title={`${currentStep.label}预览`}
          subtitle="结果先进入这里；勾选后采纳，未勾选的直接丢弃。"
          meta={meta?.cost ? <Badge tone="ink">{meta.cost} 积分</Badge> : checkMeta?.cost ? <Badge tone="ink">{checkMeta.cost} 积分</Badge> : undefined}
          empty={!hasDraft && !partial && !(streaming || checkBusy)}
          actions={
            hasDraft ? (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[9.5px] text-ink-400">
                  {step === 'outline' || step === 'power' ? '确认后写入' : '勾选要采纳的条目'}
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    className="btn-secondary !py-1.5 !text-[11px]"
                    disabled={streaming || checkBusy}
                    onClick={() => (step === 'check' ? void runCheck() : generateCurrent())}
                  >
                    重新生成
                  </button>
                  <button
                    type="button"
                    className="btn-primary !py-1.5 !text-[11px]"
                    disabled={pending || (step === 'world' && !picked.world.length) || (step === 'characters' && !picked.characters.length)}
                    onClick={() =>
                      step === 'outline'
                        ? adoptOutline()
                        : step === 'world'
                          ? adoptWorld()
                          : step === 'characters'
                            ? adoptCharacters()
                            : step === 'power'
                              ? adoptPower()
                              : adoptCheck()
                    }
                  >
                    {adoptLabel[step]}
                  </button>
                </div>
              </div>
            ) : undefined
          }
        >
          {(streaming || checkBusy) && !hasDraft && (
            <div className="rounded-lg border border-ink-900/[0.06] bg-white/60 p-3">
              <p className="flex items-center gap-1.5 text-[10.5px] text-ink-500">
                <Loader2 size={12} className="animate-spin" /> 正在生成，结果出来前不会扣第二次费
              </p>
              {partial && (
                <p className="mt-2 max-h-64 overflow-y-auto whitespace-pre-wrap break-words text-[10px] leading-relaxed text-ink-400">
                  {partial.slice(-600)}
                </p>
              )}
            </div>
          )}

          {step === 'outline' && outlineDraft && (
            <div className="space-y-2">
              <div className="rounded-xl border border-ink-900/[0.07] bg-white/70 p-3">
                <p className="text-[12.5px] font-medium text-ink-900">{outlineDraft.title}</p>
                <div className="mt-2 grid gap-2 text-[10.5px] leading-relaxed text-ink-600 sm:grid-cols-2">
                  <p><span className="text-ink-400">起点：</span>{outlineDraft.start_state || '—'}</p>
                  <p><span className="text-ink-400">终点：</span>{outlineDraft.end_state || '—'}</p>
                  <p><span className="text-ink-400">核心冲突：</span>{outlineDraft.core_conflict || '—'}</p>
                  <p><span className="text-ink-400">卷末钩子：</span>{outlineDraft.hook || '—'}</p>
                  <p className="sm:col-span-2"><span className="text-ink-400">主要事件：</span>{outlineDraft.main_events || '—'}</p>
                  <p className="sm:col-span-2"><span className="text-ink-400">关键人物：</span>{outlineDraft.key_characters || '—'}</p>
                  <p><span className="text-ink-400">目标字数：</span>{outlineDraft.target_words || 0}</p>
                </div>
              </div>
              {volumes.length > 0 && (
                <DiffView
                  beforeLabel="现有卷纲"
                  afterLabel="新卷纲"
                  before={volumes.map((v: any) => `第 ${v.idx} 卷《${v.title}》：${v.core_conflict || '—'}`).join('\n')}
                  after={`新卷《${outlineDraft.title}》：${outlineDraft.core_conflict || '—'}`}
                />
              )}
            </div>
          )}

          {step === 'world' && worldDraft.length > 0 && (
            <div className="space-y-2">
              {worldDraft.map((item, i) => (
                <PreviewPick
                  key={i}
                  checked={picked.world.includes(i)}
                  onChange={() => toggle('world', i)}
                  title={`${item.category} · ${item.name || '未命名'}`}
                  hint={`${RULE_LABEL[item.strength] || item.strength}${item.strength === 'fixed' ? ' · 生成不得违反' : ''}`}
                  actions={
                    <button
                      type="button"
                      className="rounded p-1 text-ink-300 transition hover:text-ink-700"
                      aria-label="单条重生成"
                      disabled={streaming}
                      onClick={() => regenWorld(i)}
                    >
                      <Sparkles size={11} />
                    </button>
                  }
                >
                  <p className="text-[10.5px] leading-relaxed text-ink-600">{item.content}</p>
                </PreviewPick>
              ))}
              {diff?.step === 'world' && <DiffView before={diff.before} after={diff.after} beforeLabel="原条目" afterLabel="重写后" />}
            </div>
          )}

          {step === 'characters' && charDraft.length > 0 && (
            <div className="space-y-2">
              {charDraft.map((item, i) => (
                <PreviewPick
                  key={i}
                  checked={picked.characters.includes(i)}
                  onChange={() => toggle('characters', i)}
                  title={item.name}
                  hint={`${TIER_LABEL[item.tier] || item.tier} · ${item.archetype || '无定位'} · 第 ${item.first_chapter || 1} 章出场`}
                  actions={
                    <button
                      type="button"
                      className="rounded p-1 text-ink-300 transition hover:text-ink-700"
                      aria-label="单条重生成"
                      disabled={streaming}
                      onClick={() => regenCharacter(i)}
                    >
                      <Sparkles size={11} />
                    </button>
                  }
                >
                  <div className="grid gap-1 text-[10px] leading-relaxed text-ink-600 sm:grid-cols-2">
                    {(['outer', 'inner', 'motive', 'fear', 'rules', 'appearance', 'voice'] as const).map((k) =>
                      item.profile?.[k] ? (
                        <p key={k} className={k === 'rules' ? 'sm:col-span-2' : undefined}>
                          <span className="text-ink-400">{k === 'outer' ? '外在' : k === 'inner' ? '内在' : k === 'motive' ? '动机' : k === 'fear' ? '恐惧' : k === 'rules' ? '准则' : k === 'appearance' ? '外貌' : '说话' }：</span>
                          {item.profile[k]}
                        </p>
                      ) : null
                    )}
                  </div>
                </PreviewPick>
              ))}
              {diff?.step === 'characters' && <DiffView before={diff.before} after={diff.after} beforeLabel="原人物卡" afterLabel="重写后" />}
            </div>
          )}

          {step === 'power' && powerDraft && (
            <div className="space-y-2">
              <div className="rounded-xl border border-ink-900/[0.07] bg-white/70 p-3">
                <p className="text-[12.5px] font-medium text-ink-900">{powerDraft.name}</p>
                {powerDraft.note && <p className="mt-1 text-[10px] leading-relaxed text-ink-500">{powerDraft.note}</p>}
                <div className="mt-2 space-y-1.5">
                  {(powerDraft.tiers || []).map((t, i) => (
                    <div key={i} className="rounded-lg bg-ink-900/[0.02] px-2.5 py-1.5">
                      <p className="text-[11px] font-medium text-ink-800">{i + 1}. {t.name}</p>
                      <p className="mt-0.5 text-[9.5px] leading-relaxed text-ink-500">
                        条件 {t.condition || '—'}｜能力 {t.abilities || '—'}｜上限 {t.limit || '—'}｜代价 {t.cost || '—'}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
              {powerBefore && <DiffView before={powerBefore} after={powerAfter} beforeLabel="现有体系" afterLabel="新体系" />}
            </div>
          )}

          {step === 'check' && issues && (
            <div className="space-y-2">
              {issues.map((issue, i) => (
                <PreviewPick
                  key={i}
                  checked={picked.check.includes(i)}
                  onChange={() => toggle('check', i)}
                  title={`${issue.type} · ${issue.target || '全局'}`}
                  hint={`${issue.fix?.kind === 'note' ? '需手动修改' : '可一键应用'}${issue.fix?.kind === 'rule_add' ? ' · 新增规则' : issue.fix?.kind === 'character_patch' ? ' · 补人物字段' : issue.fix?.kind === 'power_tier' ? ' · 追加层级' : ''}`}
                  actions={<Badge tone={SEVERITY[issue.severity]?.tone || 'default'}>{SEVERITY[issue.severity]?.label || issue.severity}</Badge>}
                >
                  <p className="text-[10.5px] leading-relaxed text-ink-700">{issue.issue}</p>
                  {issue.evidence && <p className="mt-1 text-[9.5px] leading-relaxed text-ink-400">依据：{issue.evidence}</p>}
                </PreviewPick>
              ))}
              {checkApplied.length > 0 && (
                <div className="rounded-xl bg-jade-50/70 px-3 py-2">
                  <p className="text-[9.5px] font-medium text-jade-700">本次已应用</p>
                  {checkApplied.map((t, i) => (
                    <p key={i} className="mt-0.5 text-[9.5px] leading-relaxed text-jade-700">· {t}</p>
                  ))}
                </div>
              )}
            </div>
          )}
        </PreviewPanel>
      </div>

      <div className="space-y-4">
        <div className="flex items-center justify-between gap-2 px-1">
          <h3 className="text-[12.5px] font-semibold text-ink-900">已入库设定</h3>
          <p className="text-[9.5px] text-ink-400">可直接手动改；这里的修改不需要 AI，也不计费。</p>
        </div>
        <div className="grid gap-4 xl:grid-cols-2">
          <RulesPanel workId={work.id} rules={rules} />
          <CharactersPanel workId={work.id} characters={characters} />
          <PowerPanel workId={work.id} power={power} />
          <StylePanel workId={work.id} styles={styles} />
        </div>
      </div>

      <ConfirmDialog
        open={confirmPower}
        onClose={() => setConfirmPower(false)}
        onConfirm={doAdoptPower}
        title="覆盖现有力量体系？"
        desc="新草案会替换现有全部层级；人物卡里已写的境界不会自动改。确认前可以先对照上方差异。"
        confirmText="确认覆盖"
      />
    </div>
  );
}

function RulesPanel({
  workId,
  rules,
  onRegenerate,
}: {
  workId: number;
  rules: WorldRule[];
  onRegenerate?: (rule: WorldRule) => void;
}) {
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<WorldRule | null>(null);
  const [form, setForm] = useState({ category: '留白', name: '', content: '', rule_type: 'fixed' });
  const [pending, start] = useTransition();
  const { toast } = useToast();
  const router = useRouter();

  const groups = CATEGORIES.map((cat) => ({ cat, items: rules.filter((r) => r.category === cat) })).filter((g) => g.items.length);
  const others = rules.filter((r) => !CATEGORIES.includes(r.category));

  const openNew = () => {
    setEditing(null);
    setForm({ category: '留白', name: '', content: '', rule_type: 'fixed' });
    setOpen(true);
  };
  const openEdit = (rule: WorldRule) => {
    setEditing(rule);
    setForm({ category: rule.category, name: rule.name || '', content: rule.content, rule_type: rule.rule_type });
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
              {g.items.map((rule) => (
                <RuleRow key={rule.id} rule={rule} workId={workId} onEdit={openEdit} onRegenerate={onRegenerate} />
              ))}
            </div>
          </div>
        ))}
        {others.length > 0 && (
          <div>
            <p className="mb-1.5 text-[10px] font-medium uppercase tracking-[0.12em] text-ink-400">其他</p>
            {others.map((rule) => (
              <RuleRow key={rule.id} rule={rule} workId={workId} onEdit={openEdit} onRegenerate={onRegenerate} />
            ))}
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
                  { value: 'fixed', label: '硬约束 · 生成不得违反' },
                  { value: 'soft', label: '软约束 · 尽量遵守' },
                  { value: 'blank', label: '留白 · 允许补充' },
                ]}
              />
            </div>
          </div>
          <div>
            <label className="label">规则名称</label>
            <input className="field" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="例如：以寿换术" />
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

function RuleRow({
  rule,
  workId,
  onEdit,
  onRegenerate,
}: {
  rule: WorldRule;
  workId: number;
  onEdit: (r: WorldRule) => void;
  onRegenerate?: (r: WorldRule) => void;
}) {
  const [, start] = useTransition();
  const { toast } = useToast();
  const router = useRouter();
  return (
    <div className="group flex items-start gap-2.5 rounded-xl bg-white/50 px-3 py-2.5 hairline transition hover:bg-white">
      <span
        className={cn(
          'mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full',
          rule.rule_type === 'fixed' ? 'bg-ink-800' : rule.rule_type === 'soft' ? 'bg-amber-500' : 'bg-ink-300'
        )}
      />
      <p className="min-w-0 flex-1 text-[11.5px] leading-relaxed text-ink-700">
        {rule.name ? <span className="font-medium text-ink-900">{rule.name}：</span> : null}
        {rule.content}
      </p>
      <div className="flex shrink-0 items-center gap-1.5">
        {rule.rule_type === 'fixed' && rule.referenced === 1 && <span className="rounded bg-jade-50 px-1.5 py-0.5 text-[8.5px] text-jade-700">已引用</span>}
        <span className="rounded bg-ink-900/[0.04] px-1.5 py-0.5 text-[8.5px] text-ink-400">{RULE_LABEL[rule.rule_type]}</span>
        {onRegenerate && (
          <button
            onClick={() => onRegenerate(rule)}
            className="rounded p-1 text-ink-300 opacity-0 transition hover:bg-ink-900/5 hover:text-ink-700 group-hover:opacity-100"
            aria-label="AI 重生成"
          >
            <Sparkles size={11} />
          </button>
        )}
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
          title="删除这条世界规则？"
          desc="删除后本章与后续生成都不会再带入该规则，已写正文不会改动。"
        >
          <Trash2 size={11} />
        </ConfirmButton>
      </div>
    </div>
  );
}

function CharactersPanel({
  workId,
  characters,
  onRegenerate,
}: {
  workId: number;
  characters: Character[];
  onRegenerate?: (c: Character) => void;
}) {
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
            <div key={c.id} onClick={() => openEdit(c)} className="group min-w-0 cursor-pointer rounded-xl bg-white/55 p-3.5 text-left hairline transition hover:-translate-y-0.5 hover:bg-white hover:shadow-sm">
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
                {onRegenerate && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      onRegenerate(c);
                    }}
                    className="rounded p-1 text-ink-300 opacity-0 transition hover:bg-ink-900/5 hover:text-ink-700 group-hover:opacity-100"
                    aria-label="AI 重生成人物"
                  >
                    <Sparkles size={11} />
                  </button>
                )}
              </div>
              <p className="mt-2 line-clamp-2 text-[10.5px] leading-relaxed text-ink-500">{p.motive || '未填写核心动机'}</p>
              <p className="mt-1 line-clamp-1 text-[9.5px] text-ink-400">准则：{p.rules || '未填写'}</p>
              {p.realm ? <p className="mt-0.5 text-[9.5px] text-jade-600">当前境界：{p.realm}</p> : null}
            </div>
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
  const [tiers, setTiers] = useState(
    rows.length ? rows : [{ name: '', condition: '', abilities: '', limit: '', typical: '', cost: '' }]
  );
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
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
              {(['condition', 'abilities', 'limit', 'typical', 'cost'] as const).map((key) => (
                <textarea
                  key={key}
                  className="field-area min-h-[54px] !text-[10.5px]"
                  value={tier[key] || ''}
                  onChange={(e) => setTiers(tiers.map((t, j) => (j === i ? { ...t, [key]: e.target.value } : t)))}
                  placeholder={{ condition: '晋升条件', abilities: '该阶能力', limit: '能力上限', typical: '典型表现', cost: '代价限制' }[key]}
                />
              ))}
            </div>
            {tier.children?.length ? (
              <div className="mt-2 space-y-1 border-l-2 border-ink-900/10 pl-3">
                {tier.children.map((child: any, ci: number) => (
                  <p key={ci} className="text-[10px] text-ink-500">
                    · {child.name}｜{child.condition || '—'}｜{child.abilities || '—'}
                  </p>
                ))}
              </div>
            ) : null}
          </div>
        ))}
        <button onClick={() => setTiers([...tiers, { name: '', condition: '', abilities: '', limit: '', typical: '', cost: '' }])} className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-ink-900/15 py-2 text-[11px] text-ink-400 hover:bg-white/50 hover:text-ink-700">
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
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-ink-900/[0.03] px-3 py-2.5">
        <div>
          <p className="text-[11px] font-medium text-ink-700">文风画像</p>
          <p className="mt-0.5 text-[9.5px] leading-relaxed text-ink-400">
            从样本或章节蒸馏结构化画像，应用后以独立 600 字预算注入生成，不挤占风格样本额度。
          </p>
        </div>
        <Link href={`/app/styles?work=${workId}`} className="btn-secondary !py-1.5 !text-[10.5px]">
          <Palette size={11} /> 去文风广场
        </Link>
      </div>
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
