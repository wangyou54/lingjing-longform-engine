'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Send,
  Square,
  Loader2,
  Sparkles,
  FileEdit,
  Check,
  X,
  ArrowRight,
  Database,
  PenLine,
  ChevronRight,
  ShieldCheck,
} from 'lucide-react';
import type { WorkspaceData } from '@/lib/workspace';
import { acceptChatAction, rejectChatAction, clearChatAction } from '@/lib/actions/chat';
import { Badge, Card } from '@/components/ui/primitives';
import { ConfirmButton } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import { cn, parseJSON, timeAgo, wordDiff } from '@/lib/utils';

const ACTION_LABEL: Record<string, string> = {
  rule_add: '新增规则',
  character_update: '更新角色档案',
  chapter_update: '修改章节任务卡',
  chapter_generate: '生成章节初稿',
};

/** 服务端真正实现的动作类型；不在列表里的（例如旧模板残留的 outline_update）要显式提示，不能等用户点了才报错 */
const SUPPORTED_ACTIONS = Object.keys(ACTION_LABEL);

/**
 * 从尚未完成的 JSON 流里实时抠出 reply 字段，处理 JSON 转义。
 * AI 输出形如 {"reply":"……","actions":[…] }，reply 是第一个字符串字段，
 * 我们边收边解码，让用户能在解析过程中就看到 AI 正在回什么。
 */
function extractReply(partial: string): string {
  const m = partial.match(/"reply"\s*:\s*"/);
  if (!m) return '';
  const raw = partial.slice(m.index! + m[0].length);
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === '"') break; // reply 字段收尾
    if (ch === '\\' && i + 1 < raw.length) {
      const n = raw[i + 1];
      if (n === 'n') { out += '\n'; i++; }
      else if (n === 't') { out += '\t'; i++; }
      else if (n === '"') { out += '"'; i++; }
      else if (n === '\\') { out += '\\'; i++; }
      else if (n === 'u' && i + 5 < raw.length) {
        out += String.fromCharCode(parseInt(raw.slice(i + 2, i + 6), 16));
        i += 5;
      } else out += ch;
    } else out += ch;
  }
  return out;
}

export default function ChatTab({ data }: { data: WorkspaceData }) {
  const { work, chat, characters, rules, chapters } = data;
  const [input, setInput] = useState('');
  const [pending, start] = useTransition();
  // 动作级忙碌标记：只禁用正在执行的那一张卡，不要因为一个动作把整页按钮都锁住
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [optimistic, setOptimistic] = useState<any[]>([]);
  const [streaming, setStreaming] = useState(false);
  const [streamText, setStreamText] = useState('');
  const abortRef = useRef<AbortController | null>(null);
  const { toast } = useToast();
  const router = useRouter();
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [chat.length, pending, optimistic.length, streaming]);

  // 离开页面中止进行中的解析，避免后台继续烧 token
  useEffect(() => () => abortRef.current?.abort(), []);

  // 服务端消息 + 本地乐观消息
  const messages = optimistic.length ? [...chat, ...optimistic] : chat;

  const send = (text?: string) => {
    const message = (text ?? input).trim();
    if (!message || streaming) return;
    // 乐观插入：AI 解析要等十几秒，不能让用户打完字看不到自己说的话
    setOptimistic([
      { id: -Date.now(), role: 'user', content: message, actions: '[]', created_at: new Date().toISOString() },
    ]);
    setInput('');
    setStreaming(true);
    setStreamText('');
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    (async () => {
      try {
        const res = await fetch('/api/chat/stream', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: ac.signal,
          body: JSON.stringify({ workId: work.id, message }),
        });
        if (!res.ok || !res.body) {
          const data = await res.json().catch(() => ({ error: '指令解析失败' }));
          throw new Error(data.error || `指令解析失败（${res.status}）`);
        }
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buf = '';
        let acc = '';
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          const lines = buf.split('\n\n');
          buf = lines.pop() || '';
          for (const line of lines) {
            const data = line.startsWith('data: ') ? JSON.parse(line.slice(6)) : null;
            if (!data) continue;
            if (data.type === 'delta') {
              acc += data.text;
              setStreamText(extractReply(acc));
            }
            if (data.type === 'result') {
              toast(data.meta ? `指令已解析 · ${data.meta.cost} 积分` : '指令已解析', 'success');
              router.refresh();
            }
            if (data.type === 'error') throw new Error(data.error);
          }
        }
      } catch (e) {
        if ((e as Error).name !== 'AbortError') {
          toast((e as Error).message || '指令解析失败', 'error');
          setInput(message); // 失败把话还回输入框，别让用户重打
        }
      } finally {
        setStreaming(false);
        setStreamText('');
        setOptimistic([]);
      }
    })();
  };

  const accept = (messageId: number, index: number, actionType?: string) =>
    start(async () => {
      setBusyKey(`${messageId}-${index}`);
      try {
        if (actionType === 'chapter_generate') {
          toast('正在转交写作台，整章会在那边流式生成，可随时停止', 'success');
        }
        const res = await acceptChatAction(work.id, messageId, index);
        if (!res.ok) {
          toast(res.error || '执行失败', 'error');
          return;
        }
        // 整章生成不在这里跑完，而是跳到编辑器用流式通道写
        if ('redirect' in res && res.redirect) {
          toast(res.detail || '已转交写作台', 'success');
          router.push(res.redirect);
          return;
        }
        toast(res.detail || '改动已落盘', 'success');
        router.refresh();
      } finally {
        setBusyKey(null);
      }
    });

  const reject = (messageId: number, index: number) =>
    start(async () => {
      setBusyKey(`${messageId}-${index}`);
      try {
        const res = await rejectChatAction(work.id, messageId, index);
        if (res.ok) {
          toast('已放弃这条改动', 'success');
          router.refresh();
        } else toast(res.error || '操作失败', 'error');
      } finally {
        setBusyKey(null);
      }
    });

  const clearAll = () =>
    start(async () => {
      const res = await clearChatAction(work.id);
      if (res.ok) {
        toast('对话已清空', 'success');
        router.refresh();
      } else toast(res.error || '清空失败', 'error');
    });

  const suggestions = [
    `给${characters[0]?.name || '主角'}加一个怕水的设定`,
    `写第 ${chapters.find((c) => c.status !== 'final')?.idx ?? 1} 章初稿`,
    `把第 ${chapters.find((c) => c.status !== 'final')?.idx ?? 5} 章的钩子改成两难钩`,
    '列出本章需要回收的伏笔',
  ];

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_310px]">
      <Card className="!flex !flex-col !p-0 overflow-hidden" style={{ minHeight: 'calc(100vh - 260px)' }}>
        <div className="flex items-center justify-between border-b border-ink-900/[0.06] px-5 py-3.5">
          <div>
            <h2 className="text-[14px] font-semibold text-ink-900">对话即创作</h2>
            <p className="mt-0.5 text-[10px] text-ink-400">每次指令都会解析成具体的文件操作，先提方案，再落盘。</p>
          </div>
          <div className="flex items-center gap-2">
            <Badge tone="green">文件操作可视化</Badge>
            {chat.length > 0 && (
              <ConfirmButton
                onConfirm={clearAll}
                confirmText="确认清空？"
                className="rounded-full px-2 py-1 text-[9px] text-ink-400 transition hover:bg-ink-900/[0.04] hover:text-seal-500"
              >
                清空对话
              </ConfirmButton>
            )}
          </div>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-4 py-5 sm:px-5">
          {messages.map((m: any) => {
            const actions = parseJSON<any[]>(m.actions, []);
            return (
              <div key={m.id} className={cn('flex gap-2.5', m.role === 'user' && 'flex-row-reverse')}>
                <span className={cn('mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[10px]', m.role === 'user' ? 'bg-ink-900 text-white' : 'bg-white text-ink-600 hairline')}>
                  {m.role === 'user' ? '你' : <Sparkles size={12} />}
                </span>
                <div className={cn('max-w-[86%] space-y-2', m.role === 'user' && 'text-right')}>
                  <div className={cn('inline-block rounded-2xl px-3.5 py-2.5 text-left text-[11.5px] leading-[1.8]', m.role === 'user' ? 'bg-ink-900 text-white' : 'bg-white/70 text-ink-700 hairline', m.id < 0 && 'opacity-60')}>
                    <p className="whitespace-pre-wrap">{m.content}</p>
                  </div>
                  {actions.length > 0 && (
                    <div className="space-y-2">
                      {actions.map((action, i) => (
                        <ActionCard
                          key={i}
                          action={action}
                          pending={busyKey === `${m.id}-${i}`}
                          onAccept={() => accept(m.id, i, action.type)}
                          onReject={() => reject(m.id, i)}
                        />
                      ))}
                    </div>
                  )}
                  <p className={cn('text-[8.5px] text-ink-300', m.role === 'user' && 'text-right')}>{timeAgo(m.created_at)}</p>
                </div>
              </div>
            );
          })}
          {pending && (
            <div className="flex items-center gap-2 pl-9 text-[10.5px] text-ink-400">
              <Loader2 size={12} className="animate-spin" /> 正在解析指令并组装文件操作…
            </div>
          )}
          {/* 流式解析中：实时显示 AI 正在写的 reply（从 JSON 流里增量提取） */}
          {streaming && (
            <div className="flex gap-2.5">
              <span className="mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white text-ink-600 hairline">
                <Sparkles size={12} />
              </span>
              <div className="max-w-[86%]">
                <div className="inline-block rounded-2xl bg-white/70 px-3.5 py-2.5 text-left text-[11.5px] leading-[1.8] text-ink-700 hairline">
                  <p className="whitespace-pre-wrap">
                    {streamText || '正在理解你的指令…'}
                    <span className="ml-0.5 inline-block h-3 w-[1px] animate-blink bg-ink-900/50 align-middle" />
                  </p>
                </div>
                <div className="mt-1.5 flex items-center gap-2 pl-1">
                  <span className="text-[8.5px] text-ink-300">解析中 · 动作将在完成后出现</span>
                  <button onClick={() => abortRef.current?.abort()} className="text-[8.5px] text-seal-600 hover:text-seal-700">
                    停止
                  </button>
                </div>
              </div>
            </div>
          )}
          <div ref={bottomRef} />
        </div>

        <div className="border-t border-ink-900/[0.06] bg-white/40 p-3.5">
          <div className="mb-2 flex flex-wrap gap-1.5">
            {suggestions.map((s) => (
              <button key={s} onClick={() => send(s)} disabled={pending || streaming} className="rounded-full bg-white/70 px-2.5 py-1 text-[9.5px] text-ink-500 hairline transition hover:bg-white hover:text-ink-800">
                {s}
              </button>
            ))}
          </div>
          <div className="flex items-end gap-2 rounded-xl border border-ink-900/10 bg-white/80 p-2 focus-within:border-ink-900/25">
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  send();
                }
              }}
              disabled={streaming}
              rows={2}
              placeholder="说一句指令，例如：给主角加一个怕水的设定。"
              className="min-h-[46px] flex-1 resize-none bg-transparent px-1.5 py-1 text-[12px] leading-relaxed text-ink-800 outline-none placeholder:text-ink-400"
            />
            {streaming ? (
              <button
                onClick={() => abortRef.current?.abort()}
                className="btn-primary !h-9 !w-9 !rounded-full !p-0"
                aria-label="停止"
                title="停止解析（已扣积分按失败自动退还）"
              >
                <Square size={12} />
              </button>
            ) : (
              <button onClick={() => send()} disabled={!input.trim()} className="btn-primary !h-9 !w-9 !rounded-full !p-0" aria-label="发送">
                <Send size={14} />
              </button>
            )}
          </div>
          <p className="mt-1.5 flex items-center justify-between px-1 text-[8.5px] text-ink-400">
            <span>Enter 发送 · Shift + Enter 换行</span>
            <span>指令解析 10 积分 / 次 · 改动落盘不额外扣费</span>
          </p>
        </div>
      </Card>

      <aside className="space-y-4">
        <Card>
          <h3 className="section-title">本次可操作的文件</h3>
          <p className="mt-1 text-[9.5px] leading-relaxed text-ink-400">对话中提到的角色、设定与章节会自动关联到文件。</p>
          <div className="mt-3 space-y-1.5">
            {[
              ['人物档案', `${characters.length} 个`, characters.slice(0, 4).map((c) => c.name).join('、')],
              ['世界观规则', `${rules.length} 条`, rules[0]?.content.slice(0, 34) + '…'],
              ['章节', `${chapters.length} 章`, `当前第 ${data.memoryPreview.chapter?.idx ?? 1} 章`],
              ['记忆上下文', `${data.memoryPreview.stats.files} 个文件`, `${data.memoryPreview.stats.tokens} tokens`],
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
          <Link href={`/app/works/${work.id}?tab=memory`} className="mt-3 flex items-center justify-between rounded-lg bg-ink-900 px-3 py-2 text-[10px] text-white/70 transition hover:bg-ink-800">
            打开外置记忆库 <ChevronRight size={11} />
          </Link>
        </Card>

        <Card>
          <h3 className="section-title">协同原则</h3>
          <div className="mt-3 space-y-2.5 text-[9.5px] leading-relaxed text-ink-500">
            {[
              { icon: FileEdit, text: 'AI 提修改方案，作者做最终裁决' },
              { icon: ShieldCheck, text: '不接受的改动不落盘，定稿不被覆盖' },
              { icon: Database, text: '每次落盘后自动刷新相关记忆片段' },
            ].map((p, i) => (
              <div key={i} className="flex items-start gap-2">
                <p.icon size={12} className="mt-0.5 shrink-0 text-ink-400" />
                <p>{p.text}</p>
              </div>
            ))}
          </div>
          <p className="mt-3 rounded-lg bg-ink-900/[0.03] p-2.5 text-[9px] leading-relaxed text-ink-400">
            对话不是闲聊。无法解析成文件操作的指令，会退回为一句可执行提示，而不是假装执行。
          </p>
        </Card>

        <Card>
          <h3 className="section-title">示例指令</h3>
          <div className="mt-2 space-y-1.5">
            {[
              '把主角的口头禅改成“死人不会说谎”',
              '给第五章加一个雨夜的场景',
              '写第八章的初稿，用标准模型',
              '检查第 1—3 章有没有漏掉的伏笔',
            ].map((s) => (
              <button key={s} onClick={() => send(s)} disabled={pending} className="flex w-full items-start gap-2 rounded-lg bg-white/55 px-2.5 py-2 text-left text-[9.5px] leading-relaxed text-ink-500 hairline hover:bg-white">
                <PenLine size={10} className="mt-1 shrink-0 text-ink-300" /> {s}
              </button>
            ))}
          </div>
        </Card>
      </aside>
    </div>
  );
}

function ActionCard({
  action,
  pending,
  onAccept,
  onReject,
}: {
  action: any;
  pending: boolean;
  onAccept: () => void;
  onReject: () => void;
}) {
  const applied = action.status === 'applied';
  const rejected = action.status === 'rejected';
  const unsupported = !SUPPORTED_ACTIONS.includes(action.type);
  const diff = action.before && action.after ? wordDiff(String(action.before), String(action.after)) : null;
  return (
    <div className={cn('rounded-xl border p-3 text-left', applied ? 'border-jade-200 bg-jade-50/40' : rejected ? 'border-ink-900/10 bg-ink-900/[0.03] opacity-60' : unsupported ? 'border-[#e8d5a8] bg-[#fdf8ec]' : 'border-ink-900/10 bg-white/80')}>
      <div className="flex flex-wrap items-center gap-2">
        <FileEdit size={12} className="text-ink-400" />
        <span className="text-[10px] font-medium text-ink-800">{ACTION_LABEL[action.type] || action.type}</span>
        {action.target && <Badge className="!px-1.5 !py-0 !text-[8px]">{action.target}</Badge>}
        {applied && (
          <span className="ml-auto text-[8.5px] text-jade-600">{action.delegated ? '已转交写作台' : '已落盘'}</span>
        )}
        {rejected && <span className="ml-auto text-[8.5px] text-ink-400">已放弃</span>}
        {unsupported && !applied && !rejected && (
          <span className="ml-auto text-[8.5px] text-[#8a6417]">该动作暂不支持</span>
        )}
      </div>
      <p className="mt-1.5 text-[10px] leading-relaxed text-ink-500">{action.summary}</p>
      {unsupported && !applied && !rejected && (
        <p className="mt-2 rounded-lg bg-white/70 px-2 py-1.5 text-[9px] leading-relaxed text-[#8a6417]">
          这条指令被解析成了系统还没实现的操作，没有可执行的内容。可以换个说法，或直接去对应面板手动改。
        </p>
      )}
      {diff && (
        <div className="mt-2 max-h-[140px] overflow-y-auto rounded-lg border border-ink-900/[0.06] p-1.5 text-[9.5px] leading-relaxed">
          {diff.slice(0, 8).map((row, i) => (
            <div key={i} className={cn('rounded px-1.5 py-0.5', row.type === 'add' && 'diff-add', row.type === 'del' && 'diff-del')}>
              {row.text || ' '}
            </div>
          ))}
        </div>
      )}
      {!applied && !rejected && (
        <div className="mt-2.5 flex gap-1.5">
          {!unsupported && (
            <button onClick={onAccept} disabled={pending} className="btn-primary !px-2.5 !py-1 !text-[9.5px]">
              <Check size={10} /> 接受并落盘
            </button>
          )}
          <button onClick={onReject} disabled={pending} className="btn-ghost !px-2.5 !py-1 !text-[9.5px]">
            <X size={10} /> {unsupported ? '知道了' : '放弃'}
          </button>
        </div>
      )}
    </div>
  );
}
