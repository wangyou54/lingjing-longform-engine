'use client';

import { Select } from '@/components/ui/Select';
import { useCallback, useEffect, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import {
  Copy,
  CornerDownRight,
  Loader2,
  Maximize2,
  Minimize2,
  PenLine,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  Sparkles,
  Split,
  X,
  ClipboardPaste,
} from 'lucide-react';
import type { WorkspaceData } from '@/lib/workspace';
import { getChapterContentAction, saveChapterContentAction } from '@/lib/actions/write';
import { assistWriteAction } from '@/lib/actions/cowrite';
import type { AssistMode } from '@/lib/ai/cowrite';
import { Badge, Card, SectionHeading } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/Toast';
import { cn, countWords, fmt } from '@/lib/utils';

type AssistResultState = {
  mode: AssistMode;
  content?: string;
  items?: any[];
  meta?: { cost: number; model: string; via: string; cacheHit: boolean };
} | null;

const MODES: { key: AssistMode; label: string; desc: string; cost: string; icon: any; needSelection?: boolean }[] = [
  { key: 'continue', label: '续写一段', desc: '从正文末尾接 250—400 字，不整章代写', cost: '25 积分', icon: Sparkles },
  { key: 'polish', label: '润色选中', desc: '只改表达与节奏，不改情节', cost: '15 积分', icon: PenLine, needSelection: true },
  { key: 'expand', label: '扩写选中', desc: '补感官与动作细节，不增情节点', cost: '20 积分', icon: Maximize2, needSelection: true },
  { key: 'condense', label: '缩写选中', desc: '压到七成，保留信息点与伏笔', cost: '15 积分', icon: Minimize2, needSelection: true },
  { key: 'rewrite', label: '改写选中', desc: '换句式与角度，情节人物不变', cost: '15 积分', icon: RefreshCw, needSelection: true },
  { key: 'from', label: '按意图续写', desc: '照下方填的意图往下推一段', cost: '25 积分', icon: CornerDownRight },
  { key: 'options', label: '三个走向', desc: '给出三条接下来可走的方向，你来选', cost: '10 积分', icon: Split },
  { key: 'check', label: '一致性检查', desc: '按五标准做本地规则初筛，免费', cost: '免费', icon: ShieldCheck },
];

const RESULT_TITLE: Record<string, string> = {
  continue: '续写结果',
  polish: '润色结果',
  expand: '扩写结果',
  condense: '缩写结果',
  rewrite: '改写结果',
  from: '续写结果',
  options: '三个走向',
  check: '检查结果',
};

export default function CoWriteTab({ data }: { data: WorkspaceData }) {
  const { work, chapters, skills: mountedSkillKeys, skillsPool } = data;
  const editable = chapters.filter((c) => c.status !== 'final');
  const [chapterId, setChapterId] = useState<number>(editable[0]?.id ?? chapters[0]?.id ?? 0);
  const chapter = chapters.find((c) => c.id === chapterId);
  // 正文不再随工作台列表下发（整书体积过大），进入本页后按需拉取
  const [content, setContent] = useState('');
  const [bodyLoading, setBodyLoading] = useState(true);
  const [dirty, setDirty] = useState(false);
  const [selection, setSelection] = useState({ start: 0, end: 0 });
  const [instruction, setInstruction] = useState('');
  // 本次辅助使用的技能包：默认沿用作品挂载的，可临时增减
  const [selectedSkills, setSelectedSkills] = useState<string[]>(mountedSkillKeys ?? []);
  const [result, setResult] = useState<AssistResultState>(null);
  // 流式辅助：逐字显示 + 可停止
  const [streaming, setStreaming] = useState(false);
  const [streamText, setStreamText] = useState('');
  const abortRef = useRef<AbortController | null>(null);
  const [pending, start] = useTransition();
  const { toast } = useToast();
  const router = useRouter();

  const selectedText = content.slice(selection.start, selection.end).trim();
  const words = countWords(content);

  const loadBody = useCallback(
    async (id: number) => {
      setBodyLoading(true);
      const res = await getChapterContentAction(id);
      if (res.ok) {
        setContent(res.content ?? '');
      } else {
        setContent('');
        toast(res.error || '读取正文失败', 'error');
      }
      setBodyLoading(false);
    },
    [toast]
  );

  useEffect(() => {
    if (chapterId) void loadBody(chapterId);
  }, [chapterId, loadBody]);

  const switchChapter = (id: number) =>
    start(async () => {
      if (dirty && chapterId) {
        const saved = await saveChapterContentAction(chapterId, content, false);
        if (!saved.ok) {
          toast(saved.error || '保存失败，已取消切换', 'error');
          return;
        }
      }
      setChapterId(id);
      setDirty(false);
      setResult(null);
      setSelection({ start: 0, end: 0 });
    });

  const save = () =>
    start(async () => {
      if (!chapterId) return;
      const res = await saveChapterContentAction(chapterId, content, false);
      if (res.ok) {
        toast('草稿已保存', 'success');
        setDirty(false);
        router.refresh();
      } else toast(res.error || '保存失败', 'error');
    });

  /** 本地规则校验不经过模型，继续走 server action；AI 辅助走 SSE 流式 */
  const assist = (mode: AssistMode, needSelection?: boolean) => {
    if (mode === 'check') {
      start(async () => {
        if (!chapterId) return;
        const res = await assistWriteAction(work.id, chapterId, mode, content, needSelection ? selection : null, instruction, selectedSkills);
        if (!res.ok) {
          toast(res.error || '辅助失败', 'error');
          return;
        }
        const payload = res as { items?: any[] };
        setResult({ mode, items: payload.items });
      });
      return;
    }
    if (!chapterId) return;
    if (needSelection && !selectedText) {
      toast('先在正文里选中要润色的段落', 'error');
      return;
    }
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    setStreaming(true);
    setStreamText('');
    setResult(null);
    (async () => {
      try {
        const res = await fetch('/api/cowrite/stream', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: ac.signal,
          body: JSON.stringify({
            workId: work.id,
            chapterId,
            mode,
            content,
            selection: needSelection ? selection : null,
            instruction,
            skills: selectedSkills,
          }),
        });
        if (!res.ok || !res.body) {
          const data = await res.json().catch(() => ({ error: '辅助失败' }));
          throw new Error(data.error || `辅助失败（${res.status}）`);
        }
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buf = '';
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          const lines = buf.split('\n\n');
          buf = lines.pop() || '';
          for (const line of lines) {
            const data = line.startsWith('data: ') ? JSON.parse(line.slice(6)) : null;
            if (!data) continue;
            if (data.type === 'delta') setStreamText((t) => t + data.text);
            if (data.type === 'result') {
              setResult({ mode, content: data.content, items: data.items, meta: data.meta });
              if (data.meta) toast(`已完成 · ${data.meta.cost} 积分`, 'success');
            }
            if (data.type === 'error') throw new Error(data.error);
          }
        }
      } catch (e) {
        if ((e as Error).name !== 'AbortError') toast((e as Error).message || '辅助失败', 'error');
      } finally {
        setStreaming(false);
        setStreamText('');
      }
    })();
  };

  // 离开页面中止进行中的辅助，避免后台继续烧 token
  useEffect(() => () => abortRef.current?.abort(), []);

  const insertContinue = () => {
    if (!result?.content) return;
    const next = `${content.trimEnd()}\n\n${result.content.trim()}`;
    setContent(next);
    setDirty(true);
    setResult(null);
    toast('续写已插入正文末尾，记得保存', 'success');
  };

  const replaceSelection = () => {
    if (!result?.content || !selectedText) return;
    const next = content.slice(0, selection.start) + result.content.trim() + content.slice(selection.end);
    setContent(next);
    setDirty(true);
    setResult(null);
    toast('已替换选中段落，记得保存', 'success');
  };

  const copyResult = async () => {
    if (!result?.content) return;
    try {
      await navigator.clipboard.writeText(result.content);
      toast('已复制到剪贴板', 'success');
    } catch {
      toast('剪贴板不可用', 'error');
    }
  };

  if (!chapters.length) {
    return <Card className="py-10 text-center text-[12px] text-ink-400">还没有章节。先在大纲里建一卷一章，再来辅助写作。</Card>;
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
      <Card className="!p-0 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink-900/[0.06] px-4 py-2.5">
          <div className="flex items-center gap-2">
            <Select
              className="!w-auto !py-1.5 !text-[11px]"
              value={String(chapterId)}
              onChange={(v) => switchChapter(Number(v))}
              disabled={pending}
              menuWidth={250}
              ariaLabel="选择章节"
              options={chapters.map((c) => ({
                value: String(c.id),
                label: `第 ${c.idx} 章 · ${c.title}${c.status === 'final' ? '（已定稿）' : ''}`,
              }))}
            />
            <Badge tone={chapter?.status === 'final' ? 'green' : 'amber'} className="!px-2 !py-0.5 !text-[8.5px]">
              {chapter?.status === 'final' ? '定稿只读' : '草稿'}
            </Badge>
          </div>
          <div className="flex items-center gap-3 text-[9.5px] text-ink-400">
            <span className="num">{bodyLoading ? '读取中…' : `${fmt(words)} 字`}</span>
            <span className={cn(dirty ? 'text-[#a07a20]' : 'text-ink-400')}>{dirty ? '未保存' : '已同步'}</span>
            <button onClick={save} disabled={pending || !dirty} className="btn-ghost !px-2.5 !py-1.5 !text-[10.5px]">
              {pending ? <Loader2 size={11} className="animate-spin" /> : <Save size={11} />} 保存
            </button>
          </div>
        </div>
        <div className="px-6 py-6 sm:px-9 sm:py-8">
          {chapter?.status === 'final' ? (
            <div className="prose-doc">
              {bodyLoading ? (
                <p className="doc-p text-ink-300">正在读取正文…</p>
              ) : (
                (content || '（无正文）').split(/\n+/).filter(Boolean).map((p, i) => (
                  <p key={i} className="doc-p">{p}</p>
                ))
              )}
            </div>
          ) : (
            <textarea
              value={content}
              disabled={bodyLoading}
              onChange={(e) => {
                setContent(e.target.value);
                setDirty(true);
              }}
              onSelect={(e) => setSelection({ start: e.currentTarget.selectionStart, end: e.currentTarget.selectionEnd })}
              placeholder={bodyLoading ? '正在读取正文…' : '从这里开始写。写不动时，用右侧「续写一段」让 AI 补下一段，自己再改。'}
              className="min-h-[56vh] w-full resize-none bg-transparent font-sans text-[16px] leading-[2.05] text-ink-800 outline-none placeholder:text-ink-300"
            />
          )}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-ink-900/[0.06] bg-white/40 px-4 py-2 text-[9.5px] text-ink-400">
          <span>{selectedText ? `已选中 ${fmt(countWords(selectedText))} 字` : '未选中段落：润色需先选中'}</span>
          <span>你的正文永远是主稿，AI 产出需手动插入</span>
        </div>
      </Card>

      <aside className="space-y-3">
        <Card>
          <SectionHeading title="AI 辅助" desc="按需调用，一次只处理一小段。结果不会自动覆盖正文。" />
          <input
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            placeholder="续写意图（仅「按意图续写」用）：例如让主角第一次主动撒谎"
            className="field mb-2 !text-[10.5px]"
          />
          {skillsPool.length > 0 && (
            <div className="mb-2 rounded-lg bg-ink-900/[0.03] px-2 py-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[9px] text-ink-500">本次使用的技能包</span>
                <span className="num text-[8px] text-ink-400">
                  {selectedSkills.length}/{skillsPool.length}
                </span>
              </div>
              <div className="mt-1 flex flex-wrap gap-1">
                {skillsPool.map((s) => {
                  const on = selectedSkills.includes(s.key);
                  return (
                    <button
                      key={s.key}
                      onClick={() =>
                        setSelectedSkills((prev) => (prev.includes(s.key) ? prev.filter((k) => k !== s.key) : [...prev, s.key]))
                      }
                      title={s.description}
                      className={cn(
                        'rounded-full px-1.5 py-0.5 text-[8px] transition hairline',
                        on ? 'bg-ink-900 text-white' : 'bg-white/70 text-ink-500 hover:bg-white'
                      )}
                    >
                      {on ? '✓ ' : ''}
                      {s.name}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          <div className="space-y-2">
            {MODES.map((m) => (
              <button
                key={m.key}
                onClick={() => assist(m.key, m.needSelection)}
                disabled={pending || (m.needSelection && !selectedText)}
                className="w-full rounded-xl bg-white/55 px-3 py-2.5 text-left hairline transition hover:bg-white disabled:opacity-45"
              >
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-[11px] font-medium text-ink-800">
                    <m.icon size={12} className="text-ink-500" /> {m.label}
                  </span>
                  <span className="text-[8.5px] text-ink-400">{m.cost}</span>
                </div>
                <p className="mt-0.5 text-[9px] leading-relaxed text-ink-400">{m.desc}</p>
              </button>
            ))}
          </div>
          <p className="mt-2 text-[8.5px] leading-relaxed text-ink-400">
            按段计费，不走整章一口价；失败或只读成员调用会自动拒绝。
          </p>
        </Card>

        {streaming && (
          <div className="mt-3 rounded-xl border border-ink-900/[0.08] bg-white/70 p-3">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-[10px] text-ink-500">
                <Loader2 size={11} className="animate-spin" /> 正在生成…
              </span>
              <button
                onClick={() => abortRef.current?.abort()}
                className="text-[9.5px] text-seal-600 hover:text-seal-700"
              >
                停止
              </button>
            </div>
            <pre className="mt-2 max-h-[36vh] overflow-y-auto whitespace-pre-wrap rounded-lg bg-ink-900/[0.03] p-2.5 text-[10.5px] leading-[1.9] text-ink-600">
              {streamText || '正在组织语言…'}
              <span className="ml-0.5 inline-block h-3 w-[1px] animate-blink bg-ink-900/50 align-middle" />
            </pre>
          </div>
        )}
        {result && (
          <Card>
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-[12px] font-semibold text-ink-900">
                  {RESULT_TITLE[result.mode] || '处理结果'}
                </h3>
                {result.meta && (
                  <p className="mt-0.5 text-[8.5px] text-ink-400">
                    本次 {result.meta.cost} 积分 · {result.meta.model}
                  </p>
                )}
              </div>
              <button onClick={() => setResult(null)} className="text-ink-300 hover:text-ink-700" aria-label="丢弃结果">
                <X size={12} />
              </button>
            </div>

            {result.items ? (
              <div className="mt-2 space-y-1.5">
                {result.items.map((c: any) => (
                  <div key={c.key} className={cn('rounded-lg px-2 py-1.5 text-[9px]', c.pass ? 'bg-jade-50/60 text-jade-700' : 'bg-seal-50/70 text-seal-600')}>
                    <p className="font-medium">{c.pass ? '✓' : '×'} {c.title}</p>
                    <p className="mt-0.5 opacity-80">{c.detail}</p>
                  </div>
                ))}
              </div>
            ) : (
              <>
                <pre className="mt-2 max-h-[42vh] overflow-y-auto whitespace-pre-wrap rounded-xl bg-ink-900/[0.03] p-3 text-[10.5px] leading-[1.9] text-ink-600">
                  {result.content}
                </pre>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {(result.mode === 'continue' || result.mode === 'from') && (
                    <button onClick={insertContinue} className="btn-primary flex-1 !py-1.5 !text-[10.5px]">
                      <ClipboardPaste size={11} /> 追加到正文
                    </button>
                  )}
                  {['polish', 'expand', 'condense', 'rewrite'].includes(result.mode) && (
                    <button onClick={replaceSelection} className="btn-primary flex-1 !py-1.5 !text-[10.5px]">
                      <RotateCcw size={11} /> 替换选中
                    </button>
                  )}
                  <button onClick={copyResult} className="btn-secondary !py-1.5 !text-[10.5px]">
                    <Copy size={11} /> 复制
                  </button>
                </div>
              </>
            )}
          </Card>
        )}

        <Card className="!bg-ink-900 !text-white">
          <p className="text-[11.5px] font-medium">人机分工</p>
          <div className="mt-2 space-y-1 text-[9.5px] leading-relaxed text-white/55">
            <p>· 你负责：情节判断、人物底色、最终定稿。</p>
            <p>· AI 负责：补一段、润一段、给方向、做初筛。</p>
            <p>· 所有 AI 产出都是素材，不写进正文就不生效。</p>
          </div>
        </Card>
      </aside>
    </div>
  );
}
