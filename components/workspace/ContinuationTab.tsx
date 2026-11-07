'use client';

import { Select } from '@/components/ui/Select';
import { useMemo, useRef, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  BookOpen,
  Loader2,
  Sparkles,
  Upload,
  ScanLine,
  ClipboardList,
  Database,
  Target,
  GitBranch,
  Play,
  CheckCircle2,
  AlertTriangle,
  ArrowRight,
  ChevronDown,
  FileText,
  Gauge,
  Copy,
} from 'lucide-react';
import type { WorkspaceData } from '@/lib/workspace';
import {
  importContinuation,
  analyzeContinuation,
  applyExtraction,
  saveContinuationNotes,
  saveContinuationPlan,
  createContinuationChapter,
  evaluateContinuation,
} from '@/lib/actions/continuation';
import { Modal } from '@/components/ui/Modal';
import { Badge, Card, Progress, SectionHeading } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/Toast';
import { cn, countWords, fmt, parseJSON } from '@/lib/utils';

const STEPS = [
  '导入全文',
  '通读摘要',
  '四套拆解',
  '状态评估',
  '落库',
  '续写规划',
  '五维验收',
];

const BREAK_TYPES = ['悬念当口', '冲突进行中', '自然段落', '时间跳跃'];
const SCALES = ['单章', '情节段三到八章', '整卷'];

export default function ContinuationTab({ data }: { data: WorkspaceData }) {
  const { work, continuation } = data;
  const [raw, setRaw] = useState(continuation?.raw_text || '');
  const [fileName, setFileName] = useState('');
  const [reimportOpen, setReimportOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const [showRaw, setShowRaw] = useState(false);
  const [goals, setGoals] = useState(continuation?.goals || '');
  const [redlines, setRedlines] = useState(continuation?.redlines || '');
  const [breakType, setBreakType] = useState(continuation?.break_type || BREAK_TYPES[0]);
  const [scale, setScale] = useState(continuation?.scale || SCALES[1]);
  const [scores, setScores] = useState<any>(continuation?.scores ? parseJSON(continuation.scores, {}) : null);
  const [plan, setPlan] = useState(continuation?.plan || '');
  const [structure, setStructure] = useState(continuation?.structure_summary || '');
  const [extraction, setExtraction] = useState<any>(continuation?.extraction ? parseJSON(continuation.extraction, {}) : {});
  const [pending, start] = useTransition();
  const { toast } = useToast();
  const router = useRouter();

  const stage = continuation?.stage || 0;
  const applied = continuation?.applied === 1;
  const scoresData = scores?.score ? scores : (scores && Object.keys(scores).length ? scores : null);

  const chapterCount = useMemo(
    () => (raw.match(/第\s*[0-9一二三四五六七八九十百零]+\s*章/g) || []).length,
    [raw]
  );

  const readTxt = async (file: File) => {
    if (!/\.txt$/i.test(file.name)) {
      toast('请选择 .txt 文本文件', 'error');
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      toast('文件超过 8MB，建议先拆分后再导入', 'error');
      return;
    }
    try {
      const text = await file.text();
      if (!text.trim()) {
        toast('文件内容为空', 'error');
        return;
      }
      setRaw(text);
      setFileName(file.name);
      toast(`已读取 ${file.name} · ${fmt(countWords(text))} 字`, 'success');
    } catch {
      toast('文件读取失败，请确认是 UTF-8 编码的文本', 'error');
    }
  };

  const doImport = () =>
    start(async () => {
      const res = await importContinuation(work.id, raw);
      if (res.ok) {
        toast('已导入旧稿，请继续通读拆解', 'success');
        router.refresh();
      } else toast(res.error || '导入失败', 'error');
    });

  const doReimport = () =>
    start(async () => {
      const res = await importContinuation(work.id, raw);
      if (!res.ok) return toast(res.error || '导入失败', 'error');
      toast('旧稿已替换，通读与拆解进度已重置', 'success');
      setReimportOpen(false);
      router.refresh();
    });

  const doAnalyze = () =>
    start(async () => {
      const res = await analyzeContinuation(work.id);
      if (!res.ok) return toast(res.error || '拆解失败', 'error');
      setStructure(res.structure || '');
      setExtraction(res.extraction || {});
      setGoals(res.goals || '');
      setRedlines(res.redlines || '');
      toast(`已完成通读与拆解${res.meta ? ` · ${res.meta.cost} 积分` : ''}`, 'success');
      router.refresh();
    });

  const doApply = () =>
    start(async () => {
      const res = await applyExtraction(work.id);
      if (!res.ok) return toast(res.error || '落库失败', 'error');
      toast(`已写入记忆库：${res.characters} 人物 / ${res.rules} 规则 / ${res.timeline} 时间线`, 'success');
      router.refresh();
    });

  const doSaveNotes = () =>
    start(async () => {
      const res = await saveContinuationNotes(work.id, goals, redlines);
      if (res.ok) {
        toast('续写目标与红线已保存', 'success');
        router.refresh();
      } else toast(res.error || '保存失败', 'error');
    });

  const doPlan = () =>
    start(async () => {
      const res = await saveContinuationPlan(work.id, breakType, scale);
      if (!res.ok) return toast(res.error || '规划失败', 'error');
      setPlan(res.plan || '');
      toast('续写规划已生成', 'success');
      router.refresh();
    });

  const doCreate = () =>
    start(async () => {
      const res = await createContinuationChapter(work.id);
      if (!res.ok) return toast(res.error || '创建失败', 'error');
      toast('续写章节已创建，进入写作台按六步循环生成', 'success');
      router.push(`/app/works/${work.id}/chapters/${res.chapterId}`);
    });

  const doEvaluate = () =>
    start(async () => {
      const res = await evaluateContinuation(work.id);
      if (!res.ok) return toast(res.error || '验收失败', 'error');
      const result: any = res;
      setScores(result);
      toast(`五维验收：${result.total} / 25 · ${result.pass ? '通过' : '需要定向返工'}`, result.pass ? 'success' : 'error');
      router.refresh();
    });

  return (
    <div>
      <div className="mb-2 flex items-center justify-between px-1 sm:hidden">
        <span className="num text-[9.5px] text-ink-400">第 {stage} / {STEPS.length} 步</span>
        <span className="text-[10.5px] font-medium text-ink-800">{STEPS[stage - 1]}</span>
      </div>
      <div className="mb-5 overflow-x-auto rounded-2xl p-3 glass no-scrollbar">
        <div className="flex min-w-[640px] items-center gap-1">
          {STEPS.map((s, i) => {
            const done = stage > i + 1;
            const current = stage === i + 1;
            return (
              <div key={s} className="flex flex-1 items-center gap-1">
                <div className={cn('flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[9px]', done ? 'bg-jade-500 text-white' : current ? 'bg-ink-900 text-white' : 'bg-ink-900/[0.06] text-ink-400')}>
                  {done ? <CheckCircle2 size={11} /> : i + 1}
                </div>
                <span className={cn('whitespace-nowrap text-[9.5px]', current ? 'font-medium text-ink-900' : done ? 'text-ink-600' : 'text-ink-400')}>{s}</span>
                {i < STEPS.length - 1 && <span className="mx-1 h-px flex-1 bg-ink-900/10" />}
              </div>
            );
          })}
        </div>
      </div>

      {!continuation ? (
        <Card className="mx-auto max-w-3xl">
          <div className="text-center">
            <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-ink-900 text-white">
              <Upload size={21} strokeWidth={1.7} />
            </span>
            <h2 className="mt-4 text-[22px] font-light tracking-tight text-ink-900">接住一个已经存在的世界</h2>
            <p className="mx-auto mt-2 max-w-lg text-[12px] leading-relaxed text-ink-500">
              粘贴已有正文，或直接导入 TXT 文件（支持多章合并稿）。系统会先通读，再逆向拆出人物、规则、时间线与文风，最后用五维验收把“感觉还行”变成分数。
            </p>
          </div>
          <textarea
            className="field-area mt-6 min-h-[240px]"
            value={raw}
            onChange={(e) => setRaw(e.target.value)}
            placeholder="粘贴旧稿正文（至少 200 字）。支持直接粘贴多章内容，系统会按“第 X 章”自动分章。"
          />
          <div className="mt-3 flex flex-wrap items-end justify-between gap-2">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <button onClick={() => fileRef.current?.click()} className="btn-secondary !py-1.5 !text-[10.5px]">
                  <Upload size={11} /> 导入 TXT 文件
                </button>
                <input
                  ref={fileRef}
                  type="file"
                  accept=".txt,text/plain"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void readTxt(file);
                    e.target.value = '';
                  }}
                />
                {fileName && <span className="chip !text-[8.5px]">{fileName}</span>}
                {chapterCount > 0 && <span className="text-[9px] text-ink-400">识别到 {chapterCount} 章</span>}
              </div>
              <p className="text-[10px] text-ink-400">
                当前 {fmt(countWords(raw))} 字 · 支持 UTF-8 编码的 .txt，内容仅保存在本机
              </p>
            </div>
            <button onClick={doImport} disabled={pending || countWords(raw) < 200} className="btn-primary">
              {pending ? <Loader2 size={13} className="animate-spin" /> : <ScanLine size={13} />} 导入并开始通读
            </button>
          </div>
        </Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
          <div className="space-y-4">
            <Card>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <Badge tone="ink">第一阶段 · 通读摘要</Badge>
                  <p className="mt-2 max-w-2xl text-[12px] leading-relaxed text-ink-700">{structure || '还没有通读摘要。点击下方按钮让 AI 通读全文。'}</p>
                </div>
                <div className="flex gap-2">
                  <button onClick={doAnalyze} disabled={pending} className="btn-secondary !py-2 !text-[11px]">
                    {pending ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />} {structure ? '重新拆解' : '通读并拆解'}
                  </button>
                  <button onClick={() => setShowRaw(!showRaw)} className="btn-ghost !py-2 !text-[11px]">
                    <FileText size={12} /> 旧稿 <ChevronDown size={11} className={cn('transition', showRaw && 'rotate-180')} />
                  </button>
                  <button onClick={() => setReimportOpen(true)} className="btn-secondary !py-2 !text-[11px]" title="重新导入 TXT 或粘贴正文">
                    <Upload size={12} /> 重新导入
                  </button>
                </div>
              </div>
              {showRaw && (
                <div className="mt-3 max-h-[260px] overflow-y-auto whitespace-pre-wrap rounded-xl bg-ink-900/[0.03] p-3 text-[10.5px] leading-[1.9] text-ink-500">
                  {continuation.raw_text}
                </div>
              )}
            </Card>

            {stage >= 2 && (
              <Card>
                <SectionHeading title="第二阶段 · 四套信息逆向提取" desc="全部要求有原文台词或行为作证据；不确定的内容不会编造。" action={<Badge tone={applied ? 'green' : 'amber'}>{applied ? '已写入记忆库' : '待落库'}</Badge>} />
                <div className="grid gap-3 md:grid-cols-2">
                  <ExtractionBlock title="人物档案" icon={ClipboardList} count={(extraction.characters || []).length}>
                    {(extraction.characters || []).map((c: any, i: number) => (
                      <div key={i} className="rounded-lg bg-white/55 p-2.5 hairline">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[11px] font-medium text-ink-800">{c.name}</span>
                          <Badge className="!px-1.5 !py-0 !text-[8px]">{c.tier === 'lead' ? '主角' : c.tier === 'support' ? '配角' : '角色'}</Badge>
                        </div>
                        <p className="mt-1 text-[9px] leading-relaxed text-ink-500">动机：{c.motive || '—'}｜说话：{c.voice || '—'}</p>
                        <p className="mt-0.5 text-[8.5px] text-ink-400">证据：{c.evidence || '—'}</p>
                      </div>
                    ))}
                  </ExtractionBlock>
                  <ExtractionBlock title="世界观规则" icon={Database} count={(extraction.rules || []).length}>
                    {(extraction.rules || []).map((r: any, i: number) => (
                      <div key={i} className="flex items-start gap-2 rounded-lg bg-white/55 p-2.5 hairline">
                        <Badge tone={r.type === 'blank' ? 'default' : 'ink'} className="!px-1.5 !py-0 !text-[8px]">{r.type === 'blank' ? '留白' : '已定死'}</Badge>
                        <p className="text-[9px] leading-relaxed text-ink-600">{r.content}</p>
                      </div>
                    ))}
                  </ExtractionBlock>
                  <ExtractionBlock title="时间线" icon={GitBranch} count={(extraction.timeline || []).length}>
                    {(extraction.timeline || []).map((t: any, i: number) => (
                      <div key={i} className="flex gap-2 rounded-lg bg-white/55 p-2 hairline">
                        <span className="num text-[8.5px] text-ink-400">第{t.chapter}章</span>
                        <p className="line-clamp-2 text-[9px] leading-relaxed text-ink-600">{t.event}</p>
                      </div>
                    ))}
                  </ExtractionBlock>
                  <ExtractionBlock title="文风特征与样本" icon={FileText} count={(extraction.style?.samples || []).length}>
                    <p className="text-[9px] leading-relaxed text-ink-600">{extraction.style?.features || '—'}</p>
                    {(extraction.style?.samples || []).slice(0, 2).map((s: string, i: number) => (
                      <p key={i} className="line-clamp-3 rounded-lg bg-white/55 p-2 text-[8.5px] leading-relaxed text-ink-400 hairline">{s}</p>
                    ))}
                  </ExtractionBlock>
                </div>
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[9.5px] text-ink-400">当前剧情位置：{extraction.position || '待评估'}｜未解冲突：{extraction.conflicts || '—'}</p>
                  <button onClick={doApply} disabled={pending || applied} className="btn-primary !py-2 !text-[11px]">
                    {pending ? <Loader2 size={12} className="animate-spin" /> : <Database size={12} />} {applied ? '已落库' : '写入续写记忆库'}
                  </button>
                </div>
              </Card>
            )}

            {stage >= 2 && (
              <Card>
                <SectionHeading title="第三阶段 · 状态评估与可验收目标" desc="先回答三个问题，再写出续写目标与红线硬约束。" />
                <div className="grid gap-2 sm:grid-cols-3">
                  {[
                    ['未解冲突', extraction.conflicts || '待评估'],
                    ['读者最想知道', extraction.readerWant || '待评估'],
                    ['AI 最自然走向', '顺着旧稿最后一段的情绪与物件推进'],
                  ].map(([label, value]) => (
                    <div key={label} className="rounded-xl bg-white/55 p-3 hairline">
                      <p className="text-[8.5px] uppercase tracking-wide text-ink-400">{label}</p>
                      <p className="mt-1 text-[10px] leading-relaxed text-ink-600">{value}</p>
                    </div>
                  ))}
                </div>
                <div className="mt-3 space-y-2">
                  <div>
                    <label className="label">续写目标（可验收）</label>
                    <textarea className="field-area min-h-[62px] !text-[11px]" value={goals} onChange={(e) => setGoals(e.target.value)} />
                  </div>
                  <div>
                    <label className="label">红线硬约束（违反即打回）</label>
                    <textarea className="field-area min-h-[92px] !text-[11px]" value={redlines} onChange={(e) => setRedlines(e.target.value)} />
                  </div>
                  <button onClick={doSaveNotes} disabled={pending} className="btn-secondary !py-2 !text-[11px]">保存目标与红线</button>
                </div>
              </Card>
            )}

            {stage >= 4 && (
              <Card>
                <SectionHeading title="第五阶段 · 续写规划" desc="按断点类型推荐开头策略，按续写规模决定规划深度。" />
                <div className="grid gap-2 sm:grid-cols-2">
                  <div>
                    <label className="label">断点类型</label>
                    <Select
                      value={breakType}
                      onChange={setBreakType}
                      options={BREAK_TYPES.map((v) => ({ value: v, label: v }))}
                    />
                  </div>
                  <div>
                    <label className="label">续写规模</label>
                    <Select
                      value={scale}
                      onChange={setScale}
                      options={SCALES.map((v) => ({ value: v, label: v }))}
                    />
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button onClick={doPlan} disabled={pending} className="btn-primary !py-2 !text-[11px]">
                    {pending ? <Loader2 size={12} className="animate-spin" /> : <Target size={12} />} {plan ? '重新生成规划' : '生成续写规划'}
                  </button>
                </div>
                {plan && (
                  <div className="mt-3 overflow-hidden rounded-xl border border-ink-900/[0.08] bg-white/55">
                    <div className="flex items-center justify-between gap-2 border-b border-ink-900/[0.06] px-3 py-2">
                      <span className="text-[9px] text-ink-400">生成结果 · 可先复制留档，再决定是否开写</span>
                      <button
                        onClick={() => {
                          navigator.clipboard?.writeText(plan);
                          toast('规划已复制', 'success');
                        }}
                        className="btn-ghost shrink-0 whitespace-nowrap !px-2 !py-1 !text-[9.5px]"
                      >
                        <Copy size={10} /> 复制
                      </button>
                    </div>
                    <pre className="max-h-[40vh] overflow-y-auto whitespace-pre-wrap px-3.5 py-3 text-[10.5px] leading-[1.9] text-ink-600">{plan}</pre>
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-ink-900/[0.06] px-3 py-2">
                      <span className="text-[9px] text-ink-400">采纳后会按规划创建一个新章节草稿，不改动已有正文。</span>
                      <button onClick={doCreate} disabled={pending} className="btn-primary shrink-0 whitespace-nowrap !py-1.5 !text-[10.5px]">
                        {pending ? <Loader2 size={11} className="animate-spin" /> : <Play size={11} />} 采纳规划并开写
                      </button>
                    </div>
                  </div>
                )}
              </Card>
            )}

            {stage >= 4 && (
              <Card>
                <SectionHeading
                  title="第七阶段 · 五维验收"
                  desc="衔接、人物、世界观、文风、伏笔各 1—5 分，总分 25。要求 ≥20 且无单项低于 3，否则定向返工。"
                  action={<button onClick={doEvaluate} disabled={pending} className="btn-secondary !py-2 !text-[11px]">{pending ? <Loader2 size={12} className="animate-spin" /> : <Gauge size={12} />} 对最新一章验收</button>}
                />
                {scoresData?.score ? (
                  <div>
                    <div className="flex items-center justify-between rounded-xl bg-ink-900 px-4 py-3 text-white">
                      <div>
                        <p className="text-[9px] uppercase tracking-wide text-white/40">Total score</p>
                        <p className="num mt-1 text-[26px] font-light">{scoresData.total} <span className="text-[11px] text-white/40">/ 25</span></p>
                      </div>
                      <span className={cn('rounded-full px-3 py-1 text-[10px]', scoresData.pass ? 'bg-jade-500/20 text-jade-300' : 'bg-seal-500/20 text-seal-300')}>
                        {scoresData.pass ? '通过 · 可继续' : '未通过 · 定向返工'}
                      </span>
                    </div>
                    <div className="mt-3 space-y-2.5">
                      {Object.entries(scoresData.score).map(([key, value]) => (
                        <div key={key}>
                          <div className="flex justify-between text-[10px]">
                            <span className="text-ink-600">{dimLabel(key)}</span>
                            <span className="num text-ink-400">{Number(value)} / 5</span>
                          </div>
                          <Progress value={Number(value)} max={5} tone={Number(value) < 3 ? 'seal' : 'dark'} className="mt-1" />
                        </div>
                      ))}
                    </div>
                    {(scoresData.notes || []).length > 0 && (
                      <div className="mt-3 space-y-1">
                        {scoresData.notes.map((n: string, i: number) => <p key={i} className="text-[9px] leading-relaxed text-ink-400">· {n}</p>)}
                      </div>
                    )}
                    <p className="mt-2 text-[9px] text-ink-400">验收对象：{scoresData.chapterTitle || '最新章节'} · {scoresData.chars ? `${fmt(scoresData.chars)} 字` : ''}</p>
                  </div>
                ) : (
                  <p className="py-6 text-center text-[11px] text-ink-400">还没有验收记录。续写一章后运行五维验收。</p>
                )}
              </Card>
            )}
          </div>

          <aside className="space-y-4">
            <Card>
              <h3 className="section-title">旧稿状态</h3>
              <div className="mt-3 space-y-2 text-[10.5px]">
                {[
                  ['原始字数', `${fmt(countWords(continuation.raw_text))} 字`],
                  ['当前阶段', `第 ${stage || 1} / 7 阶段`],
                  ['记忆库落库', applied ? '已写入' : '未写入'],
                  ['续写规模', scale],
                  ['断点类型', breakType],
                ].map(([k, v]) => (
                  <div key={k} className="flex justify-between">
                    <span className="text-ink-400">{k}</span>
                    <span className="text-ink-700">{v}</span>
                  </div>
                ))}
              </div>
              <div className="mt-3">
                <div className="mb-1 flex justify-between text-[9px] text-ink-400">
                  <span>流程进度</span>
                  <span>{Math.min(100, Math.round((stage / 7) * 100))}%</span>
                </div>
                <Progress value={stage} max={7} />
              </div>
            </Card>

            <Card>
              <h3 className="section-title">断点开头策略</h3>
              <div className="mt-2.5 space-y-2 text-[9.5px] leading-relaxed text-ink-500">
                {[
                  ['悬念当口', '先不解释，让主角做一个错误但有理由的选择'],
                  ['冲突进行中', '从第二拍切入，先写代价，再写立场'],
                  ['自然段落', '用日常动作回到人物身体，第三段再引入事件'],
                  ['时间跳跃', '用时间标记与旧物件完成跳跃，解释留到对白'],
                ].map(([t, d]) => (
                  <p key={t}><span className="font-medium text-ink-700">{t}</span> · {d}</p>
                ))}
              </div>
            </Card>

            <Card className="!bg-white/55">
              <div className="flex items-center gap-2">
                <BookOpen size={13} className="text-ink-400" />
                <p className="text-[11.5px] font-medium text-ink-700">续写与从零写共用一套记忆</p>
              </div>
              <p className="mt-2 text-[9.5px] leading-relaxed text-ink-500">
                落库后，人物、规则、时间线与文风样本会进入同一个记忆库。从轻量续写切换到深度续写不会割裂。
              </p>
              <Link href={`/app/works/${work.id}?tab=memory`} className="mt-3 flex items-center justify-between rounded-lg bg-ink-900/[0.04] px-3 py-2 text-[10px] text-ink-600 hover:bg-ink-900/[0.07]">
                查看续写记忆库 <ArrowRight size={10} />
              </Link>
            </Card>

            {!applied && stage >= 2 && (
              <Card className="!border-seal-200 !bg-seal-50/50">
                <div className="flex gap-2 text-[9.5px] leading-relaxed text-seal-600">
                  <AlertTriangle size={13} className="mt-0.5 shrink-0" />
                  <p>拆解结果尚未写入记忆库。落库后才会参与后续生成；建议先逐项核对人物证据与规则类型。</p>
                </div>
              </Card>
            )}
          </aside>
        </div>
      )}

      <Modal
        open={reimportOpen}
        onClose={() => setReimportOpen(false)}
        title="重新导入旧稿"
        desc="替换后会重置通读、拆解与验收进度；已写入记忆库的人物与规则不会删除。"
        width="max-w-3xl"
        footer={
          <>
            <button className="btn-secondary" onClick={() => setReimportOpen(false)}>取消</button>
            <button className="btn-primary" onClick={doReimport} disabled={pending || countWords(raw) < 200}>
              {pending ? <Loader2 size={13} className="animate-spin" /> : <ScanLine size={13} />} 确认替换并重置
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <button onClick={() => fileRef.current?.click()} className="btn-secondary !py-1.5 !text-[10.5px]">
              <Upload size={11} /> 选择 TXT 文件
            </button>
            <input
              ref={fileRef}
              type="file"
              accept=".txt,text/plain"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void readTxt(file);
                e.target.value = '';
              }}
            />
            {fileName && <span className="chip !text-[8.5px]">{fileName}</span>}
            {chapterCount > 0 && <span className="text-[9px] text-ink-400">识别到 {chapterCount} 章</span>}
            <span className="text-[9px] text-ink-400">当前 {fmt(countWords(raw))} 字</span>
          </div>
          <textarea
            className="field-area min-h-[200px] !text-[11px]"
            value={raw}
            onChange={(e) => setRaw(e.target.value)}
            placeholder="粘贴旧稿正文，或先选择 TXT 文件。支持多章合并稿。"
          />
        </div>
      </Modal>
    </div>
  );
}

function ExtractionBlock({ title, icon: Icon, count, children }: { title: string; icon: any; count: number; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-ink-900/[0.06] p-3">
      <div className="mb-2 flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          <Icon size={12} className="text-ink-400" />
          <p className="text-[10.5px] font-medium text-ink-700">{title}</p>
        </div>
        <span className="num text-[9px] text-ink-400">{count}</span>
      </div>
      <div className="max-h-[200px] space-y-1.5 overflow-y-auto">{children}</div>
    </div>
  );
}

function dimLabel(key: string) {
  const map: Record<string, string> = { continuity: '衔接', character: '人物', world: '世界观', style: '文风', foreshadowing: '伏笔' };
  return map[key] || key;
}
