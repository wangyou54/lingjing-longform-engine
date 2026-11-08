'use client';

import { useEffect, useMemo, useState, useTransition } from 'react';
import Link from 'next/link';
import { Check, Loader2, Play, SpellCheck, Sparkles, Undo2, Wand2 } from 'lucide-react';
import type { WorkspaceData } from '@/lib/workspace';
import { Badge, Card, Progress, SectionHeading } from '@/components/ui/primitives';
import { ConfirmDialog } from '@/components/ui/Modal';
import { Select } from '@/components/ui/Select';
import { AiModelPicker } from '@/components/workspace/AiModelPicker';
import { useToast } from '@/components/ui/Toast';
import { cn, fmt } from '@/lib/utils';
import { localProofread, splitParagraphs } from '@/lib/qa-text';
import type { QaItem } from '@/lib/qa-text';
import { applyQaFixesAction, chapterTextAction, deaiBatchAction, proofreadBatchAction } from '@/lib/actions/qa';

const KIND_META = {
  proofread: {
    title: 'AI 纠错',
    desc: '错别字、标点、的地得、人称与时间线矛盾、设定冲突、重复用词。逐条定位并区分「确定错误」与「建议」，可单条或批量替换。',
    cta: '开始纠错',
    icon: SpellCheck,
  },
  deai: {
    title: 'AI 去痕',
    desc: '识别套话、排比堆砌、过度总结、解释性旁白、机械过渡词，逐段给出改写建议并尽量保留你的语气。可只看不改。',
    cta: '开始去痕',
    icon: Wand2,
  },
} as const;

function keyOf(item: { para: number; before: string }) {
  return `${item.para}|${item.before}`;
}

export default function QaTextPanel({ data, kind }: { data: WorkspaceData; kind: 'proofread' | 'deai' }) {
  const meta = KIND_META[kind];
  const Icon = meta.icon;
  const { toast } = useToast();
  const [chapterId, setChapterId] = useState<number>(data.chapters[0]?.id ?? 0);
  const [modelId, setModelId] = useState<number | null>(data.preferredModelId ?? data.models[0]?.id ?? null);
  const [body, setBody] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [aiItems, setAiItems] = useState<QaItem[]>([]);
  const [ignored, setIgnored] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState<'all' | 'certain' | 'suggest'>('all');
  const [readOnly, setReadOnly] = useState(kind === 'deai');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [cost, setCost] = useState(0);
  const [confirmItems, setConfirmItems] = useState<QaItem[] | null>(null);
  const [pending, start] = useTransition();

  // 打开面板即载入本章正文，本地规则检查免费先给结果
  useEffect(() => {
    if (!chapterId) return;
    let alive = true;
    setLoaded(false);
    chapterTextAction(data.work.id, chapterId).then((res) => {
      if (!alive) return;
      if (res.ok) {
        setBody(res.body);
        setLoaded(true);
        setAiItems([]);
        setIgnored(new Set());
        setSelected(new Set());
        setProgress(null);
        setCost(0);
      } else {
        toast(res.error, 'error');
      }
    });
    return () => {
      alive = false;
    };
  }, [chapterId, data.work.id, toast]);

  const localItems = useMemo(() => {
    if (kind !== 'proofread' || !body) return [] as QaItem[];
    return localProofread(splitParagraphs(body));
  }, [body, kind]);

  const items = useMemo(() => {
    const merged = [...localItems, ...aiItems];
    const seen = new Set<string>();
    return merged.filter((it) => {
      const k = keyOf(it);
      if (seen.has(k) || ignored.has(k)) return false;
      seen.add(k);
      return true;
    });
  }, [localItems, aiItems, ignored]);

  const visible = useMemo(
    () => items.filter((it) => (filter === 'all' ? true : it.level === filter)),
    [items, filter]
  );

  const counts = {
    certain: items.filter((i) => i.level === 'certain').length,
    suggest: items.filter((i) => i.level === 'suggest').length,
  };

  const run = async () => {
    if (!chapterId) return toast('先选择章节', 'error');
    setBusy(true);
    setProgress({ done: 0, total: 0 });
    let reportId: number | null = null;
    let all: QaItem[] = [];
    let index = 0;
    let total = 0;
    let used = 0;
    try {
      while (index < 64) {
        const action = kind === 'proofread' ? proofreadBatchAction : deaiBatchAction;
        const res = await action({ workId: data.work.id, chapterId, reportId, batchIndex: index, modelId });
        if (!res.ok) {
          toast(`${res.error}${all.length ? `（已完成 ${all.length} 条结论已保存）` : ''}`, 'error');
          break;
        }
        reportId = res.reportId;
        total = res.progress.total;
        all = [...all, ...res.items];
        setAiItems([...all]);
        setProgress(res.progress);
        used += res.meta.cost ?? 0;
        setCost(used);
        if (res.progress.done >= total) break;
        index = res.progress.done;
      }
      if (reportId) {
        toast(`${meta.title}完成 · ${all.length} 条${used ? ` · ${fmt(used, 1)} 积分` : ''}`, 'success');
      }
    } finally {
      setBusy(false);
    }
  };

  const doApply = (list: QaItem[]) =>
    start(async () => {
      const sent = list.map((it) => ({ para: it.para, before: it.before, after: it.after }));
      const res = await applyQaFixesAction(data.work.id, chapterId, sent);
      if (!res.ok) return toast(res.error, 'error');
      const appliedKeys = new Set(res.applied.map((i) => keyOf(sent[i])));
      setAiItems((prev) => prev.filter((it) => !appliedKeys.has(keyOf(it))));
      setSelected(new Set());
      setConfirmItems(null);
      const fresh = await chapterTextAction(data.work.id, chapterId);
      if (fresh.ok) setBody(fresh.body);
      toast(
        res.appliedCount
          ? `已应用 ${res.appliedCount} 处${res.stale ? `，${res.stale} 处原文已变化已跳过` : ''}`
          : '没有可应用的修改，原文可能已变化',
        res.appliedCount ? 'success' : 'error'
      );
    });

  const selectedItems = items.filter((it) => selected.has(keyOf(it)));
  const toggle = (k: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });

  return (
    <Card>
      <SectionHeading
        title={meta.title}
        desc={meta.desc}
        action={
          <div className="flex flex-wrap items-center justify-end gap-2">
            <AiModelPicker models={data.models} value={modelId} onChange={setModelId} compact />
            <Select
              className="!w-auto !max-w-[170px] !py-1.5 !text-[11px]"
              value={chapterId ? String(chapterId) : ''}
              onChange={(v) => setChapterId(v ? Number(v) : 0)}
              menuWidth={240}
              ariaLabel="选择章节"
              options={data.chapters.map((c) => ({ value: String(c.id), label: `第 ${c.idx} 章 · ${c.title}` }))}
            />
            <button onClick={() => void run()} disabled={busy || !loaded} className="btn-primary shrink-0 whitespace-nowrap !py-2 !text-[11.5px]">
              {busy ? <Loader2 size={12} className="animate-spin" /> : <Play size={12} />} {busy ? '扫描中' : meta.cta}
            </button>
          </div>
        }
      />
      {!loaded && !busy && <p className="py-4 text-[10.5px] text-ink-400">正在读取本章正文…</p>}
      {loaded && !body.trim() && (
        <p className="py-4 text-[10.5px] text-ink-400">
          本章还没有正文，
          {data.chapters[0] ? <Link href={`/app/works/${data.work.id}/chapters/${chapterId}`} className="ml-1 text-ink-700 underline-offset-2 hover:underline">先去写一点</Link> : null}
          。
        </p>
      )}
      {(busy || progress) && (
        <div className="mb-3 rounded-xl bg-ink-900/[0.03] px-3 py-2">
          <div className="flex items-center justify-between text-[9.5px] text-ink-500">
            <span>进度 {progress?.done ?? 0}/{progress?.total ?? 0} 批</span>
            <span className="num">{cost ? `${fmt(cost, 1)} 积分` : '按实际用量结算'}</span>
          </div>
          <Progress value={progress?.done ?? 0} max={Math.max(1, progress?.total ?? 1)} className="mt-1.5" />
        </div>
      )}

      {loaded && body.trim() && (
        <>
          <div className="mb-2.5 flex flex-wrap items-center gap-1.5">
            {[
              ['all', `全部 ${items.length}`],
              ['certain', `确定错误 ${counts.certain}`],
              ['suggest', `建议 ${counts.suggest}`],
            ].map(([k, label]) => (
              <button
                key={k}
                onClick={() => setFilter(k as 'all' | 'certain' | 'suggest')}
                className={cn('chip !text-[9.5px]', filter === k && 'border-ink-900/25 bg-white text-ink-900')}
              >
                {label}
              </button>
            ))}
            {kind === 'deai' ? (
              <label className="ml-auto flex items-center gap-1.5 text-[9.5px] text-ink-500">
                <input type="checkbox" checked={readOnly} onChange={(e) => setReadOnly(e.target.checked)} />
                只看不改
              </label>
            ) : (
              <button
                onClick={() => {
                  const keys = visible.filter((it) => it.level === 'certain').map(keyOf);
                  setSelected(new Set(keys));
                }}
                className="ml-auto whitespace-nowrap text-[9.5px] text-ink-500 hover:text-ink-900"
              >
                <Check size={10} className="mr-1 inline" /> 全选确定错误
              </button>
            )}
          </div>

          {visible.length === 0 ? (
            <div className="flex flex-col items-center py-5 text-center">
              <Icon size={19} className="text-jade-400" />
              <p className="mt-2 text-[11.5px] text-ink-600">
                {items.length ? '当前筛选下没有条目' : kind === 'proofread' ? '本地规则未发现问题，可点「开始纠错」让 AI 再查一遍' : '还没扫描，点「开始去痕」'}
              </p>
              <p className="mt-1 max-w-md text-[9.5px] leading-relaxed text-ink-400">
                {kind === 'proofread'
                  ? '本地规则只查标点与叠字这类确定错误，的得地、人称与设定冲突由 AI 判断。'
                  : '去痕只给改写建议，默认只看不改，确认后再逐段应用。'}
              </p>
            </div>
          ) : (
            <div className="max-h-[46vh] space-y-2 overflow-y-auto pr-1">
              {visible.map((it) => {
                const k = keyOf(it);
                const checked = selected.has(k);
                return (
                  <div
                    key={k}
                    className={cn(
                      'rounded-xl p-2.5 hairline',
                      kind === 'proofread' && it.level === 'certain' ? 'bg-white/70' : 'bg-white/45'
                    )}
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      {kind === 'proofread' && !readOnly && (
                        <input type="checkbox" checked={checked} onChange={() => toggle(k)} aria-label="选择该条" />
                      )}
                      <Badge tone={kind === 'deai' ? 'default' : it.level === 'certain' ? 'red' : 'amber'} className="!px-1.5 !py-0.5 !text-[8px]">
                        {kind === 'deai' ? '建议' : it.level === 'certain' ? '确定错误' : '建议'}
                      </Badge>
                      <span className="text-[8.5px] text-ink-400">第 {it.para} 段 · {KIND_NAME[it.kind] || it.kind}</span>
                      {it.flags?.length ? (
                        <span className="text-[8.5px] text-ink-400">· {it.flags.join('、')}</span>
                      ) : null}
                      {!readOnly && (
                        <button
                          onClick={() => doApply([it])}
                          disabled={pending}
                          className="ml-auto whitespace-nowrap text-[9px] text-ink-500 hover:text-ink-900"
                        >
                          <Check size={9} className="mr-1 inline" /> 应用
                        </button>
                      )}
                      <button
                        onClick={() => setIgnored((prev) => new Set(prev).add(k))}
                        className={cn('whitespace-nowrap text-[9px] text-ink-400 hover:text-ink-700', !readOnly && 'ml-1')}
                      >
                        <Undo2 size={9} className="mr-1 inline" /> 忽略
                      </button>
                    </div>
                    <p className="mt-1.5 text-[10px] leading-relaxed text-ink-500 line-through decoration-seal-300/70">{it.before}</p>
                    {it.after && <p className="mt-0.5 text-[10.5px] leading-relaxed text-jade-700">{it.after}</p>}
                    {it.reason && <p className="mt-1 text-[9px] leading-relaxed text-ink-400">{it.reason}</p>}
                  </div>
                );
              })}
            </div>
          )}

          {!readOnly && selectedItems.length > 0 && (
            <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl bg-ink-900/[0.03] px-3 py-2">
              <span className="text-[9.5px] text-ink-500">已选 {selectedItems.length} 条</span>
              <button
                onClick={() => setConfirmItems(selectedItems)}
                disabled={pending}
                className="btn-primary ml-auto !py-1.5 !text-[10.5px]"
              >
                {pending ? <Loader2 size={11} className="animate-spin" /> : <Sparkles size={11} />} 批量应用
              </button>
            </div>
          )}
        </>
      )}

      <ConfirmDialog
        open={!!confirmItems}
        onClose={() => setConfirmItems(null)}
        onConfirm={() => confirmItems && doApply(confirmItems)}
        title={`应用 ${confirmItems?.length ?? 0} 处修改`}
        desc="会直接写回本章草稿，并保留原有章节版本记录。原文已变化的条目会自动跳过。"
        confirmText="应用修改"
      />
    </Card>
  );
}

const KIND_NAME: Record<string, string> = {
  typo: '错别字',
  punctuation: '标点',
  de_di: '的得地',
  person: '人称',
  timeline: '时间线',
  setting: '设定冲突',
  repeat: '重复用词',
  ai_flavor: 'AI 味',
  other: '其它',
};
