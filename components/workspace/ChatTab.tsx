'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Send,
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
import { sendChatAction, acceptChatAction, rejectChatAction } from '@/lib/actions/chat';
import { Badge, Card } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/Toast';
import { cn, parseJSON, timeAgo, wordDiff } from '@/lib/utils';

const ACTION_LABEL: Record<string, string> = {
  rule_add: '新增规则',
  character_update: '更新角色档案',
  chapter_update: '修改章节任务卡',
  chapter_generate: '生成章节初稿',
};

export default function ChatTab({ data }: { data: WorkspaceData }) {
  const { work, chat, characters, rules, chapters } = data;
  const [input, setInput] = useState('');
  const [pending, start] = useTransition();
  const { toast } = useToast();
  const router = useRouter();
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [chat.length, pending]);

  const send = (text?: string) => {
    const message = (text ?? input).trim();
    if (!message || pending) return;
    start(async () => {
      const res = await sendChatAction(work.id, message);
      if (!res.ok) {
        toast(res.error || '指令解析失败', 'error');
        return;
      }
      setInput('');
      toast(res.meta ? `指令已解析 · ${res.meta.cost} 积分` : '指令已解析', 'success');
      router.refresh();
    });
  };

  const accept = (messageId: number, index: number, actionType?: string) =>
    start(async () => {
      // 整章生成要跑一到两分钟，且对话走的是非流式通道，必须先把预期说清楚
      if (actionType === 'chapter_generate') {
        toast('正在生成整章正文，约需 1—2 分钟，期间请勿关闭页面', 'success');
      }
      const res = await acceptChatAction(work.id, messageId, index);
      if (res.ok) {
        toast(res.detail || '改动已落盘', 'success');
        router.refresh();
      } else toast(res.error || '执行失败', 'error');
    });

  const reject = (messageId: number, index: number) =>
    start(async () => {
      const res = await rejectChatAction(work.id, messageId, index);
      if (res.ok) {
        toast('已放弃这条改动', 'success');
        router.refresh();
      } else toast(res.error || '操作失败', 'error');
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
          <Badge tone="green">文件操作可视化</Badge>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-4 py-5 sm:px-5">
          {chat.map((m: any) => {
            const actions = parseJSON<any[]>(m.actions, []);
            return (
              <div key={m.id} className={cn('flex gap-2.5', m.role === 'user' && 'flex-row-reverse')}>
                <span className={cn('mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[10px]', m.role === 'user' ? 'bg-ink-900 text-white' : 'bg-white text-ink-600 hairline')}>
                  {m.role === 'user' ? '你' : <Sparkles size={12} />}
                </span>
                <div className={cn('max-w-[86%] space-y-2', m.role === 'user' && 'text-right')}>
                  <div className={cn('inline-block rounded-2xl px-3.5 py-2.5 text-left text-[11.5px] leading-[1.8]', m.role === 'user' ? 'bg-ink-900 text-white' : 'bg-white/70 text-ink-700 hairline')}>
                    <p className="whitespace-pre-wrap">{m.content}</p>
                  </div>
                  {actions.length > 0 && (
                    <div className="space-y-2">
                      {actions.map((action, i) => (
                        <ActionCard
                          key={i}
                          action={action}
                          pending={pending}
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
          <div ref={bottomRef} />
        </div>

        <div className="border-t border-ink-900/[0.06] bg-white/40 p-3.5">
          <div className="mb-2 flex flex-wrap gap-1.5">
            {suggestions.map((s) => (
              <button key={s} onClick={() => send(s)} disabled={pending} className="rounded-full bg-white/70 px-2.5 py-1 text-[9.5px] text-ink-500 hairline transition hover:bg-white hover:text-ink-800">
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
              rows={2}
              placeholder="说一句指令，例如：给沈砚加一个怕水的设定。"
              className="min-h-[46px] flex-1 resize-none bg-transparent px-1.5 py-1 text-[12px] leading-relaxed text-ink-800 outline-none placeholder:text-ink-400"
            />
            <button onClick={() => send()} disabled={pending || !input.trim()} className="btn-primary !h-9 !w-9 !rounded-full !p-0" aria-label="发送">
              {pending ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
            </button>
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
              '把苏晚的口头禅改成“死人不会说谎”',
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
  const diff = action.before && action.after ? wordDiff(String(action.before), String(action.after)) : null;
  return (
    <div className={cn('rounded-xl border p-3 text-left', applied ? 'border-jade-200 bg-jade-50/40' : rejected ? 'border-ink-900/10 bg-ink-900/[0.03] opacity-60' : 'border-ink-900/10 bg-white/80')}>
      <div className="flex flex-wrap items-center gap-2">
        <FileEdit size={12} className="text-ink-400" />
        <span className="text-[10px] font-medium text-ink-800">{ACTION_LABEL[action.type] || action.type}</span>
        {action.target && <Badge className="!px-1.5 !py-0 !text-[8px]">{action.target}</Badge>}
        {applied && <span className="ml-auto text-[8.5px] text-jade-600">已落盘</span>}
        {rejected && <span className="ml-auto text-[8.5px] text-ink-400">已放弃</span>}
      </div>
      <p className="mt-1.5 text-[10px] leading-relaxed text-ink-500">{action.summary}</p>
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
          <button onClick={onAccept} disabled={pending} className="btn-primary !px-2.5 !py-1 !text-[9.5px]">
            <Check size={10} /> 接受并落盘
          </button>
          <button onClick={onReject} disabled={pending} className="btn-ghost !px-2.5 !py-1 !text-[9.5px]">
            <X size={10} /> 放弃
          </button>
        </div>
      )}
    </div>
  );
}
