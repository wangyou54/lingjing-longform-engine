'use client';

import { useMemo, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Layers,
  RefreshCw,
  Loader2,
  AlertTriangle,
  ShieldAlert,
  GitBranch,
  UserX,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Database,
  Sparkles,
  ScrollText,
  Clock,
} from 'lucide-react';
import type { WorkspaceData } from '@/lib/workspace';
import { Badge, Card, EmptyState, Progress, SectionHeading } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/Toast';
import { cn, parseJSON } from '@/lib/utils';
import { buildLongMemoryAction, refreshCanonAction, syncCanonFactsAction } from '@/lib/actions/longform';
import { setForeshadowingStatus } from '@/lib/actions/memory';

const LEVEL_TONE: Record<string, 'red' | 'amber' | 'default'> = { error: 'red', warn: 'amber', info: 'default' };

export default function LongformTab({ data }: { data: WorkspaceData }) {
  const { work, longform, longformLayers } = data;
  const [pending, start] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);
  const [openSection, setOpenSection] = useState<string | null>('layers');
  const { toast } = useToast();
  const router = useRouter();
  const canEdit = data.workRole !== 'viewer';

  const layers = longformLayers;
  const recap = layers.recap;
  const maxPartChars = Math.max(1, ...recap.parts.map((p) => p.chars));

  const totalBudget = useMemo(() => recap.parts.reduce((s, p) => s + p.chars, 0), [recap.parts]);

  const run = (key: string, fn: () => Promise<{ ok: boolean; error?: string; [k: string]: any }>, okMsg: (r: any) => string) => {
    if (!canEdit) return;
    setBusy(key);
    start(async () => {
      const r = await fn();
      setBusy(null);
      if (r.ok) {
        toast(okMsg(r), 'success');
        router.refresh();
      } else {
        toast(r.error || '操作失败', 'error');
      }
    });
  };

  const toggle = (k: string) => setOpenSection((cur) => (cur === k ? null : k));

  return (
    <div className="space-y-5">
      {/* ── 总览：健康分 + 进度 ── */}
      <Card>
        <SectionHeading
          title="长线健康度"
          desc="百万字作品最容易断在三个地方：摘要没确认、段落记忆没压缩、伏笔悬太久。这里只做结构性体检，不花积分。"
          action={
            canEdit ? (
              <div className="flex flex-wrap gap-2">
                <button
                  className="btn-primary !py-1.5 !text-[11.5px]"
                  disabled={pending || !layers.pending.length}
                  onClick={() =>
                    run(
                      'build',
                      () => buildLongMemoryAction(work.id, 6) as any,
                      (r) => (r.built ? `已构建 ${r.built} 段记忆，剩余 ${r.remaining} 段` : '分层记忆已是最新')
                    )
                  }
                >
                  {busy === 'build' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Layers className="h-3.5 w-3.5" />}
                  构建记忆{layers.pending.length ? `（${layers.pending.length}）` : ''}
                </button>
                <button
                  className="btn-ghost !py-1.5 !text-[11.5px]"
                  disabled={pending}
                  onClick={() => run('canon', () => refreshCanonAction(work.id) as any, () => '全书总纲已刷新')}
                >
                  {busy === 'canon' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                  刷新总纲
                </button>
                <button
                  className="btn-ghost !py-1.5 !text-[11.5px]"
                  disabled={pending}
                  onClick={() => run('sync', () => syncCanonFactsAction(work.id) as any, (r) => `沉淀 ${r.added} 条已坐实事实`)}
                >
                  {busy === 'sync' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Database className="h-3.5 w-3.5" />}
                  同步台账
                </button>
              </div>
            ) : null
          }
        />

        <div className="grid gap-4 sm:grid-cols-[auto_1fr]">
          <div className="flex items-center gap-4">
            <div className="relative h-[86px] w-[86px] shrink-0">
              <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90">
                <circle cx="50" cy="50" r="42" className="fill-none stroke-ink-900/[0.08]" strokeWidth="8" />
                <circle
                  cx="50"
                  cy="50"
                  r="42"
                  className={cn(
                    'fill-none transition-all duration-700',
                    longform.score >= 80 ? 'stroke-jade-500' : longform.score >= 55 ? 'stroke-[#c99a3a]' : 'stroke-seal-500'
                  )}
                  strokeWidth="8"
                  strokeLinecap="round"
                  strokeDasharray={`${(longform.score / 100) * 264} 264`}
                />
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-[22px] font-semibold leading-none text-ink-900">{longform.score}</span>
                <span className="mt-0.5 text-[10px] text-ink-400">健康分</span>
              </div>
            </div>
            <div className="space-y-1.5 text-[12px]">
              <div className="text-ink-500">
                已写 <b className="text-ink-900">{longform.progress.writtenWords.toLocaleString('zh-CN')}</b> 字 / 目标{' '}
                {(longform.progress.targetWords / 10000).toFixed(0)} 万字
              </div>
              <Progress value={longform.progress.percent} tone="jade" className="w-[150px]" />
              <div className="text-ink-400">
                计划 {longform.progress.targetChapters} 章 / {longform.progress.volumes} 卷，已完成 {longform.progress.percent}%
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {longform.layers.map((l) => (
              <div key={l.key} className="rounded-xl border border-ink-900/[0.07] bg-white/60 px-3 py-2">
                <div className="text-[10.5px] text-ink-400">{l.label}</div>
                <div className={cn('text-[17px] font-semibold', l.count ? 'text-ink-900' : 'text-ink-300')}>{l.count}</div>
              </div>
            ))}
          </div>
        </div>
      </Card>

      {/* ── 分层回放覆盖：证明长线记忆真的建起来了 ── */}
      <Card>
        <SectionHeading
          title="下一章的长线回放"
          desc="旧实现在 334 章时只覆盖到第 245 章——最近 85 章被字数预算从头截断。现在按「从最新往回」分配，各层预算恒定。"
        />
        {recap.parts.length ? (
          <>
            <div className="mb-3 flex flex-wrap items-center gap-2 text-[12px]">
              <Badge tone="ink">
                覆盖第 {recap.fromIdx} — {recap.toIdx} 章
              </Badge>
              <span className="text-ink-400">共 {totalBudget.toLocaleString('zh-CN')} 字，不随总章数增长</span>
            </div>
            <div className="space-y-2">
              {recap.parts.map((p) => (
                <div key={p.key} className="flex items-center gap-3">
                  <span className="w-[190px] shrink-0 truncate text-[11.5px] text-ink-600" title={p.label}>
                    {p.label}
                  </span>
                  <div className="h-2 flex-1 overflow-hidden rounded-full bg-ink-900/[0.06]">
                    <div
                      className="h-full rounded-full bg-ink-900/70 transition-all duration-700"
                      style={{ width: `${Math.max(4, (p.chars / maxPartChars) * 100)}%` }}
                    />
                  </div>
                  <span className="w-[92px] shrink-0 text-right text-[11px] tabular-nums text-ink-400">
                    {p.lines} 条 · {p.chars} 字
                  </span>
                </div>
              ))}
            </div>
          </>
        ) : (
          <EmptyState
            icon={<ScrollText className="h-5 w-5" />}
            title="还没有长线回放"
            desc="先写几章正文、生成并确认章节摘要，分层记忆才有材料可压。"
          />
        )}
      </Card>

      {/* ── 体检问题 ── */}
      <Card>
        <SectionHeading title="结构性缺口" desc="按严重度排序。带章号的条目可点开直接跳到对应章节。" />
        {longform.issues.length ? (
          <div className="space-y-2">
            {longform.issues.map((it) => (
              <div
                key={it.key}
                className={cn(
                  'rounded-xl border px-3.5 py-3',
                  it.level === 'error' ? 'border-seal-200/70 bg-seal-50/50' : it.level === 'warn' ? 'border-[#f0e2c4] bg-[#fdf8ec]' : 'border-ink-900/[0.07] bg-white/60'
                )}
              >
                <div className="flex items-start gap-2.5">
                  {it.level === 'error' ? (
                    <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-seal-500" />
                  ) : it.level === 'warn' ? (
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#b3841f]" />
                  ) : (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-ink-300" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-[13px] font-medium text-ink-900">{it.title}</span>
                      <Badge tone={LEVEL_TONE[it.level]}>{it.level === 'error' ? '严重' : it.level === 'warn' ? '警告' : '提示'}</Badge>
                    </div>
                    <p className="mt-1 text-[12px] leading-relaxed text-ink-500">{it.detail}</p>
                    {it.chapters?.length ? (
                      <div className="mt-2 flex flex-wrap gap-1">
                        {it.chapters.slice(0, 24).map((idx) => {
                          const ch = data.chapters.find((c) => c.idx === idx);
                          return ch ? (
                            <Link
                              key={idx}
                              href={`/app/works/${work.id}/chapters/${ch.id}`}
                              className="rounded-md bg-ink-900/[0.05] px-1.5 py-0.5 text-[11px] text-ink-600 transition hover:bg-ink-900/[0.1]"
                            >
                              第 {idx} 章
                            </Link>
                          ) : (
                            <span key={idx} className="rounded-md bg-ink-900/[0.05] px-1.5 py-0.5 text-[11px] text-ink-400">
                              第 {idx} 章
                            </span>
                          );
                        })}
                        {it.chapters.length > 24 && <span className="text-[11px] text-ink-400">等 {it.chapters.length} 章</span>}
                      </div>
                    ) : null}
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <EmptyState
            icon={<CheckCircle2 className="h-5 w-5" />}
            title="没有结构性缺口"
            desc="摘要、段落记忆、伏笔与人物状态都在轨道上。"
          />
        )}
      </Card>

      {/* ── 逾期伏笔 ── */}
      {longform.overdue.length ? (
        <Card>
          <SectionHeading
            title="逾期未回收的伏笔"
            desc="长篇里悬太久的伏笔会被读者当成作者忘了。要么尽快回收，要么明确改期。"
            action={<Badge tone="red">{longform.overdue.length} 条</Badge>}
          />
          <div className="space-y-2">
            {longform.overdue.map((f) => (
              <div key={f.id} className="flex items-center gap-3 rounded-xl border border-ink-900/[0.07] bg-white/60 px-3.5 py-2.5">
                <GitBranch className="h-4 w-4 shrink-0 text-ink-400" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[12.5px] text-ink-900">{f.title}</div>
                  <div className="text-[11px] text-ink-400">
                    第 {f.planted} 章埋 · 计划第 {f.due} 章回收
                  </div>
                </div>
                <Badge tone={f.behind >= 30 ? 'red' : 'amber'}>逾期 {f.behind} 章</Badge>
                {canEdit && (
                  <button
                    className="btn-ghost !px-2 !py-1 !text-[11px]"
                    disabled={pending}
                    onClick={() =>
                      run(
                        `fs-${f.id}`,
                        async () => {
                          const r = await setForeshadowingStatus(work.id, f.id, 'resolved');
                          return { ok: !r.error, error: r.error };
                        },
                        () => '已标记为回收'
                      )
                    }
                  >
                    {busy === `fs-${f.id}` ? <Loader2 className="h-3 w-3 animate-spin" /> : '标记回收'}
                  </button>
                )}
              </div>
            ))}
          </div>
        </Card>
      ) : null}

      {/* ── 失联人物 ── */}
      {longform.coldCharacters.length ? (
        <Card>
          <SectionHeading
            title="长期未出场的主要角色"
            desc="主角与重要配角超过 20 章没有状态更新，人物会掉线。安排一次出场或侧面交代，人物才立得起来。"
            action={<Badge tone="amber">{longform.coldCharacters.length} 人</Badge>}
          />
          <div className="grid gap-2 sm:grid-cols-2">
            {longform.coldCharacters.map((c) => (
              <div key={c.id} className="flex items-center gap-3 rounded-xl border border-ink-900/[0.07] bg-white/60 px-3.5 py-2.5">
                <UserX className="h-4 w-4 shrink-0 text-ink-300" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[12.5px] text-ink-900">{c.name}</div>
                  <div className="text-[11px] text-ink-400">{c.lastIdx ? `最后一次出现在第 ${c.lastIdx} 章` : '从未出场'}</div>
                </div>
                <Badge tone={c.behind >= 40 ? 'red' : 'amber'}>{c.behind} 章</Badge>
              </div>
            ))}
          </div>
        </Card>
      ) : null}

      {/* ── 分层记忆明细 ── */}
      <Card>
        <SectionHeading
          title="分层记忆"
          desc={`章级摘要每 ${layers.arcSpan} 章压成一条段落记忆，整卷写完后压成卷级记忆，卷级记忆再汇总成全书总纲。任一层都可手动重算。`}
        />
        <div className="space-y-2">
          <LayerSection
            icon={BookOpen}
            label="全书总纲"
            open={openSection === 'book'}
            onToggle={() => toggle('book')}
            count={layers.book ? 1 : 0}
          >
            {layers.book ? (
              <div className="space-y-2">
                <div className="text-[13px] font-medium text-ink-900">{layers.book.title}</div>
                <p className="whitespace-pre-wrap text-[12.5px] leading-relaxed text-ink-600">{layers.book.content}</p>
                <ThreadList title="长线未决线索" items={parseJSON<string[]>(layers.book.open_threads, [])} />
              </div>
            ) : (
              <p className="text-[12px] text-ink-400">还没有全书总纲，写满一卷后点「刷新总纲」生成。</p>
            )}
          </LayerSection>

          <LayerSection
            icon={Layers}
            label="卷级记忆"
            open={openSection === 'volume'}
            onToggle={() => toggle('volume')}
            count={layers.volumes.length}
          >
            {layers.volumes.length ? (
              <div className="space-y-3">
                {layers.volumes.map((v) => (
                  <div key={v.id} className="rounded-xl border border-ink-900/[0.06] bg-white/70 p-3">
                    <div className="text-[12.5px] font-medium text-ink-900">
                      {v.title} · 第 {v.start_idx}—{v.end_idx} 章
                    </div>
                    <p className="mt-1.5 whitespace-pre-wrap text-[12px] leading-relaxed text-ink-600">{v.content}</p>
                    <ThreadList title="本卷遗留线索" items={parseJSON<string[]>(v.open_threads, [])} />
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-[12px] text-ink-400">整卷章都出过摘要后才会生成卷级记忆。</p>
            )}
          </LayerSection>

          <LayerSection
            icon={ScrollText}
            label={`段落记忆（每 ${layers.arcSpan} 章）`}
            open={openSection === 'arc'}
            onToggle={() => toggle('arc')}
            count={layers.arcs.length}
          >
            {layers.arcs.length ? (
              <div className="space-y-3">
                {layers.arcs.map((a) => (
                  <div key={a.id} className="rounded-xl border border-ink-900/[0.06] bg-white/70 p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12.5px] font-medium text-ink-900">
                        {a.title} · 第 {a.start_idx}—{a.end_idx} 章
                      </span>
                      {canEdit && (
                        <button
                          className="btn-ghost !px-2 !py-0.5 !text-[10.5px]"
                          disabled={pending}
                          onClick={() => import('@/lib/actions/longform').then((m) =>
                            run(
                              `arc-${a.id}`,
                              () => m.rebuildSegmentAction(work.id, 'arc', a.start_idx, a.end_idx) as any,
                              () => '该段记忆已重算'
                            )
                          )}
                        >
                          {busy === `arc-${a.id}` ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
                        </button>
                      )}
                    </div>
                    <p className="mt-1.5 whitespace-pre-wrap text-[12px] leading-relaxed text-ink-600">{a.content}</p>
                    <ThreadList title="关键事件" items={parseJSON<string[]>(a.key_events, [])} />
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-[12px] text-ink-400">
                {layers.pending.length
                  ? `有 ${layers.pending.length} 段材料已齐待压缩，点上方「构建记忆」生成。`
                  : '每写满 10 章并确认摘要后，才具备生成段落记忆的条件。'}
              </p>
            )}
          </LayerSection>

          <LayerSection
            icon={Database}
            label="已坐实事实台账"
            open={openSection === 'canon'}
            onToggle={() => toggle('canon')}
            count={layers.facts.length}
          >
            {layers.facts.length ? (
              <div className="space-y-1.5">
                {layers.facts.map((f) => (
                  <div key={f.id} className="flex gap-2 text-[12px]">
                    <span className="shrink-0 tabular-nums text-ink-400">第 {f.source_chapter} 章</span>
                    <span className="text-ink-700">{f.fact}</span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-[12px] text-ink-400">确认章节摘要时填写「揭示」，已发生的事实会自动沉淀到这里，防止后续章节改写前文。</p>
            )}
          </LayerSection>
        </div>
      </Card>
    </div>
  );
}

function ThreadList({ title, items }: { title: string; items: string[] }) {
  if (!items?.length) return null;
  return (
    <div className="mt-2">
      <div className="mb-1 text-[10.5px] text-ink-400">{title}</div>
      <div className="flex flex-wrap gap-1">
        {items.slice(0, 8).map((t, i) => (
          <span key={i} className="rounded-md bg-ink-900/[0.05] px-1.5 py-0.5 text-[11px] text-ink-600">
            {t}
          </span>
        ))}
      </div>
    </div>
  );
}

function LayerSection({
  icon: Icon,
  label,
  count,
  open,
  onToggle,
  children,
}: {
  icon: any;
  label: string;
  count: number;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="overflow-hidden rounded-xl border border-ink-900/[0.07]">
      <button onClick={onToggle} className="flex w-full items-center gap-2.5 bg-white/60 px-3.5 py-2.5 text-left transition hover:bg-white">
        {open ? <ChevronDown className="h-3.5 w-3.5 text-ink-400" /> : <ChevronRight className="h-3.5 w-3.5 text-ink-400" />}
        <Icon className="h-4 w-4 text-ink-500" />
        <span className="flex-1 text-[12.5px] font-medium text-ink-900">{label}</span>
        <Badge tone={count ? 'ink' : 'default'}>{count}</Badge>
      </button>
      {open && <div className="border-t border-ink-900/[0.06] bg-white/40 p-3.5">{children}</div>}
    </div>
  );
}
