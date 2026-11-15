'use client';

import { useEffect, useMemo, useRef, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowRight,
  BookOpen,
  Loader2,
  Plus,
  Search,
  Sparkles,
  Square,
  Trash2,
  Upload,
} from 'lucide-react';
import type { MarketBook, MarketReport, MarketStats, ReportPayload } from '@/lib/insights';
import { Badge, Card, EmptyState, PageHeader, SectionHeading } from '@/components/ui/primitives';
import { ConfirmDialog, Modal } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import { cn, fmt, parseJSON, timeAgo } from '@/lib/utils';
import {
  clearMarketAction,
  createReportAction,
  deleteReportAction,
  generateReportAction,
  importCrawledAction,
  importMarketAction,
} from '@/lib/actions/insights';
import { listRankSourcesAction } from '@/lib/actions/rankscan';
import type { RankSourceView } from '@/lib/rankscan/types';

const EMPTY_PAYLOAD: ReportPayload = { core_conclusion: [], trend: '', settings: [], booklist: '', topics: [] };

const SAMPLE = `1 | 神宠供应商 | 轻泉流响 | 都市 | 174.9万 | 4.69万 | 御兽、日常 | 海洋纪元，人类与灵兽共存，体长百米的巨兽随潮汐登陆
2 | 玄鉴仙族 | 季越人 | 仙侠 | 461.7万 | 4.53万 | 群像、家族 | 陆江仙魂穿成一面满是裂痕的青色铜镜，见证一个家族修仙
3 | 夜无疆 | 辰东 | 玄幻 | 492.9万 | 3.57万 | 热血、升级 | 那一天太阳落下后，再也没有升起
4 | 隐秘之主 | 爱潜水的乌贼 | 西幻 | 446.8万 | 3.52万 | 克苏鲁、蒸汽 | 周明瑞醒来，发现自己成了神秘世界的一员`;

export default function InsightsWorkspace({
  books,
  lists,
  reports,
}: {
  books: MarketBook[];
  lists: { name: string; count: number }[];
  reports: MarketReport[];
}) {
  const [listName, setListName] = useState(lists[0]?.name || '月票榜 · 全站');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('all');
  const [selected, setSelected] = useState<number[]>([]);
  const [activeReportId, setActiveReportId] = useState<number | null>(reports[0]?.id ?? null);
  const [importOpen, setImportOpen] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [removing, setRemoving] = useState<MarketReport | null>(null);
  const [pending, start] = useTransition();
  const { toast } = useToast();
  const router = useRouter();

  const activeReport = reports.find((r) => r.id === activeReportId) || null;

  const listBooks = useMemo(() => books.filter((b) => b.list_name === listName), [books, listName]);
  const categories = useMemo(
    () => Array.from(new Set(listBooks.map((b) => b.category).filter(Boolean))).slice(0, 12),
    [listBooks]
  );
  const visibleBooks = useMemo(
    () =>
      listBooks.filter((b) => {
        if (category !== 'all' && b.category !== category) return false;
        if (!query.trim()) return true;
        const q = query.trim().toLowerCase();
        return (
          b.title.toLowerCase().includes(q) ||
          b.author.toLowerCase().includes(q) ||
          b.tags.toLowerCase().includes(q)
        );
      }),
    [listBooks, category, query]
  );

  const toggle = (id: number) =>
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const generateFromSelection = () =>
    start(async () => {
      if (!selected.length) return toast('先勾选至少一本书', 'error');
      const title = `${listName} · ${selected.length} 本解读`;
      const created = await createReportAction(title, selected);
      if (!created.ok) return toast(created.error || '创建解读失败', 'error');
      setActiveReportId(created.id);
      const gen = await generateReportAction(created.id);
      if (gen.ok) toast('解读已生成', 'success');
      else toast(`${gen.error || '深度解读未生成'}${'hint' in gen && gen.hint ? ` · ${gen.hint}` : ''}`, 'error');
      router.refresh();
    });

  const regenerate = (id: number) =>
    start(async () => {
      const gen = await generateReportAction(id);
      if (gen.ok) toast('解读已更新', 'success');
      else toast(`${gen.error || '生成失败'}${'hint' in gen && gen.hint ? ` · ${gen.hint}` : ''}`, 'error');
      router.refresh();
    });

  return (
    <div>
      <PageHeader
        eyebrow="Market Insight"
        title="AI 解读"
        desc="导入榜单快照，选多本书做一次合议：先看本地统计，再让模型总结题材风向与可切入的选题。不抓取正文，只分析公开元数据。"
        actions={
          <>
            <button className="btn-secondary !py-2 !text-[12px]" onClick={() => setImportOpen(true)}>
              <Upload size={13} /> 导入榜单
            </button>
            <button
              className="btn-primary !py-2 !text-[12px]"
              onClick={() => {
                setActiveReportId(null);
                setSelected([]);
              }}
            >
              <Plus size={13} /> 新建解读
            </button>
          </>
        }
      />

      <div className="grid gap-4 lg:grid-cols-[220px_1fr]">
        <aside className="space-y-3">
          <Card className="!p-3">
            <p className="px-1 text-[10px] uppercase tracking-[0.16em] text-ink-400">解读记录</p>
            <div className="mt-2 space-y-1">
              {reports.map((report) => {
                const payload = parseJSON<ReportPayload>(report.payload, EMPTY_PAYLOAD);
                const ready = payload.core_conclusion.length > 0;
                return (
                  <button
                    key={report.id}
                    onClick={() => setActiveReportId(report.id)}
                    className={cn(
                      'w-full rounded-xl px-2.5 py-2 text-left transition',
                      activeReportId === report.id ? 'bg-ink-900 text-white' : 'hover:bg-ink-900/[0.04]'
                    )}
                  >
                    <span className="block truncate text-[11.5px] font-medium">{report.title}</span>
                    <span
                      className={cn(
                        'mt-0.5 block text-[9.5px]',
                        activeReportId === report.id ? 'text-white/60' : 'text-ink-400'
                      )}
                    >
                      {ready ? '已生成' : '规则统计'} · {timeAgo(report.created_at)}
                    </span>
                  </button>
                );
              })}
              {!reports.length && <p className="px-1 py-3 text-[11px] text-ink-400">还没有解读记录。</p>}
            </div>
          </Card>

          <Card className="!p-3">
            <p className="px-1 text-[10px] uppercase tracking-[0.16em] text-ink-400">榜单库</p>
            <div className="mt-2 space-y-1">
              {lists.map((list) => (
                <button
                  key={list.name}
                  onClick={() => {
                    setListName(list.name);
                    setCategory('all');
                    setSelected([]);
                  }}
                  className={cn(
                    'flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left text-[11px] transition',
                    listName === list.name ? 'bg-ink-900/[0.06] text-ink-800' : 'text-ink-500 hover:bg-ink-900/[0.04]'
                  )}
                >
                  <span className="truncate">{list.name}</span>
                  <span className="num shrink-0 text-[9.5px] text-ink-400">{list.count}</span>
                </button>
              ))}
              {!lists.length && <p className="px-1 py-2 text-[10.5px] leading-relaxed text-ink-400">导入一份榜单开始。</p>}
            </div>
            {lists.length > 0 && (
              <button
                onClick={() => setClearing(true)}
                className="mt-2 w-full rounded-lg px-2 py-1.5 text-left text-[10.5px] text-ink-400 transition hover:bg-seal-50 hover:text-seal-600"
              >
                <Trash2 size={11} className="mr-1 inline" /> 清空当前榜单
              </button>
            )}
          </Card>
        </aside>

        <main className="min-w-0">
          {activeReport ? (
            <ReportView
              report={activeReport}
              pending={pending}
              onRegenerate={() => regenerate(activeReport.id)}
              onDelete={() => setRemoving(activeReport)}
              onBack={() => setActiveReportId(null)}
            />
          ) : (
            <Card className="overflow-hidden p-0">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink-900/[0.06] px-4 py-3">
                <div className="min-w-0">
                  <p className="text-[13px] font-medium text-ink-800">{listName}</p>
                  <p className="mt-0.5 text-[10.5px] text-ink-400">
                    共 {listBooks.length} 本 · 已选 {selected.length} 本
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    className="btn-ghost !py-1.5 !text-[11px]"
                    onClick={() => setSelected(visibleBooks.map((b) => b.id))}
                  >
                    全选当前
                  </button>
                  <button className="btn-primary !py-1.5 !text-[11px]" disabled={pending} onClick={generateFromSelection}>
                    {pending ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}
                    生成解读
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 border-b border-ink-900/[0.06] px-4 py-2.5">
                <div className="relative min-w-[180px] flex-1">
                  <Search size={12} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-300" />
                  <input
                    className="field !py-1.5 !pl-8 !text-[11.5px]"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="搜书名、作者或标签"
                  />
                </div>
                <div className="flex flex-wrap gap-1">
                  <button
                    onClick={() => setCategory('all')}
                    className={cn(
                      'rounded-full px-2.5 py-1 text-[10.5px] transition',
                      category === 'all' ? 'bg-ink-900 text-white' : 'bg-ink-900/[0.04] text-ink-500'
                    )}
                  >
                    全部
                  </button>
                  {categories.map((c) => (
                    <button
                      key={c}
                      onClick={() => setCategory(c)}
                      className={cn(
                        'rounded-full px-2.5 py-1 text-[10.5px] transition',
                        category === c ? 'bg-ink-900 text-white' : 'bg-ink-900/[0.04] text-ink-500 hover:bg-ink-900/[0.08]'
                      )}
                    >
                      {c}
                    </button>
                  ))}
                </div>
              </div>

              {visibleBooks.length ? (
                <div className="max-h-[560px] divide-y divide-ink-900/[0.05] overflow-y-auto">
                  {visibleBooks.map((book) => {
                    const active = selected.includes(book.id);
                    return (
                      <button
                        key={book.id}
                        onClick={() => toggle(book.id)}
                        className={cn(
                          'flex w-full items-start gap-3 px-4 py-2.5 text-left transition',
                          active ? 'bg-ink-900/[0.035]' : 'hover:bg-ink-900/[0.02]'
                        )}
                      >
                        <span
                          className={cn(
                            'mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border text-[9px]',
                            active ? 'border-ink-900 bg-ink-900 text-white' : 'border-ink-900/20 text-transparent'
                          )}
                        >
                          ✓
                        </span>
                        <span className="num w-5 shrink-0 text-[10px] text-ink-300">{book.rank || '—'}</span>
                        <BookCover src={book.cover_url} title={book.title} />
                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate text-[12px] font-medium text-ink-800">{book.title}</span>
                            {book.category && <Badge tone="default" className="!px-1.5 !py-0 !text-[8.5px]">{book.category}</Badge>}
                          </span>
                          <span className="mt-0.5 block truncate text-[10.5px] text-ink-400">
                            {book.author || '佚名'}
                            {book.tags ? ` · ${book.tags}` : ''}
                          </span>
                        </span>
                        <span className="shrink-0 text-right">
                          <span className="num block text-[10.5px] text-ink-600">{book.words ? `${fmt(book.words)} 字` : '—'}</span>
                          <span className="num block text-[9.5px] text-ink-400">{book.votes ? `${fmt(book.votes)} 票` : ''}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="p-4">
                  <EmptyState
                    icon={<BookOpen size={18} />}
                    title={listBooks.length ? '当前筛选下没有书' : '还没有榜单数据'}
                    desc={
                      listBooks.length
                        ? '换一个分类或清空搜索词。'
                        : '把平台后台导出的榜单、或自己整理的表格粘贴进来：书名 | 作者 | 分类 | 字数 | 票数 | 标签 | 简介。'
                    }
                    action={
                      <button className="btn-primary !py-2 !text-[12px]" onClick={() => setImportOpen(true)}>
                        <Upload size={13} /> 导入榜单
                      </button>
                    }
                  />
                </div>
              )}
            </Card>
          )}
        </main>
      </div>

      <ImportModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        defaultList={listName}
        onDone={(name) => {
          setListName(name);
          setSelected([]);
          setActiveReportId(null);
          router.refresh();
        }}
      />

      <ConfirmDialog
        open={clearing}
        onClose={() => setClearing(false)}
        onConfirm={() =>
          start(async () => {
            const res = await clearMarketAction(listName);
            if (res.ok) {
              toast('榜单已清空', 'success');
              setSelected([]);
              router.refresh();
            } else toast(res.error || '清空失败', 'error');
          })
        }
        title={`清空「${listName}」？`}
        desc="只删除这份榜单的书籍快照，已生成的解读记录保留。"
        confirmText="清空榜单"
      />

      <ConfirmDialog
        open={!!removing}
        onClose={() => setRemoving(null)}
        onConfirm={() =>
          start(async () => {
            if (!removing) return;
            const res = await deleteReportAction(removing.id);
            if (res.ok) {
              toast('解读记录已删除', 'success');
              setActiveReportId(null);
              router.refresh();
            } else toast(res.error || '删除失败', 'error');
          })
        }
        title={`删除「${removing?.title || ''}」？`}
        desc="只删除这份解读报告，榜单与作品不受影响。"
      />
    </div>
  );
}

function ReportView({
  report,
  pending,
  onRegenerate,
  onDelete,
  onBack,
}: {
  report: MarketReport;
  pending: boolean;
  onRegenerate: () => void;
  onDelete: () => void;
  onBack: () => void;
}) {
  const stats = parseJSON<MarketStats>(report.stats, {
    total: 0,
    medianWords: 0,
    avgWords: 0,
    categories: [],
    tags: [],
    topVotes: [],
    newRatio: 0,
    elements: [],
  });
  const payload = parseJSON<ReportPayload>(report.payload, EMPTY_PAYLOAD);
  const ready = payload.core_conclusion.length > 0 || !!payload.trend;

  return (
    <div className="space-y-4">
      <Card>
        <SectionHeading
          title={report.title}
          desc={`生成于 ${report.created_at}${report.model ? ` · ${report.model}` : ''}${
            report.cost ? ` · ${report.cost} 积分` : ''
          }`}
          action={
            <>
              <button className="btn-ghost !py-1.5 !text-[11px]" onClick={onBack}>
                返回选书
              </button>
              <button className="btn-secondary !py-1.5 !text-[11px]" disabled={pending} onClick={onRegenerate}>
                {pending ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}
                重新生成
              </button>
              <button className="btn-ghost !py-1.5 !text-[11px] text-seal-600" onClick={onDelete}>
                <Trash2 size={12} />
              </button>
            </>
          }
        />

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          <Fact label="样本" value={`${stats.total} 本`} />
          <Fact label="字数中位" value={stats.medianWords ? fmt(stats.medianWords) : '—'} />
          <Fact label="前五占比" value={`${Math.round(stats.newRatio * 100)}%`} />
          <Fact label="高频标签" value={stats.tags[0]?.name || '—'} hint={stats.tags[0] ? `${stats.tags[0].count} 本` : ''} />
        </div>

        {stats.elements && stats.elements.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            <span className="text-[10.5px] text-ink-400">高频元素</span>
            {stats.elements.slice(0, 8).map((e) => (
              <span key={e.name} className="pill bg-ink-900/[0.04] text-[10px] text-ink-600">
                {e.name} {e.count}
              </span>
            ))}
          </div>
        )}

        {stats.categories.length > 0 && (
          <div className="mt-3 space-y-1.5">
            {stats.categories.slice(0, 5).map((c) => (
              <div key={c.name} className="flex items-center gap-2">
                <span className="w-16 shrink-0 truncate text-[10.5px] text-ink-500">{c.name}</span>
                <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-ink-900/[0.06]">
                  <div
                    className="h-full rounded-full bg-ink-900/60"
                    style={{ width: `${Math.min(100, (c.count / Math.max(1, stats.total)) * 100)}%` }}
                  />
                </div>
                <span className="num w-8 text-right text-[9.5px] text-ink-400">{c.count}</span>
              </div>
            ))}
          </div>
        )}
      </Card>

      {!ready ? (
        <Card>
          <div className="flex flex-col items-center gap-2 py-6 text-center">
            <p className="text-[13px] font-medium text-ink-700">这份解读目前只有本地统计</p>
            <p className="max-w-md text-[11.5px] leading-relaxed text-ink-400">
              深度解读需要可用文本模型。配置后点「重新生成」，会输出核心结论、题材风向、可复用设定与 4 个可切入选题。
            </p>
            <button className="btn-primary mt-1 !py-2 !text-[12px]" disabled={pending} onClick={onRegenerate}>
              {pending ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />} 生成深度解读
            </button>
          </div>
        </Card>
      ) : (
        <>
          {payload.core_conclusion.length > 0 && (
            <Card>
              <SectionHeading title="核心结论" desc="每条都应能回到下面的样本数据。" />
              <ol className="space-y-2">
                {payload.core_conclusion.map((line, i) => (
                  <li key={i} className="flex gap-2.5 rounded-xl bg-white/55 px-3 py-2.5 hairline">
                    <span className="num mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-ink-900 text-[9px] text-white">
                      {i + 1}
                    </span>
                    <span className="text-[11.5px] leading-relaxed text-ink-700">{line}</span>
                  </li>
                ))}
              </ol>
            </Card>
          )}

          {payload.trend && (
            <Card>
              <SectionHeading title="题材风向" desc="读者正在追什么、什么已经饱和。" />
              <p className="whitespace-pre-wrap text-[12px] leading-[1.9] text-ink-600">{payload.trend}</p>
            </Card>
          )}

          {payload.settings.length > 0 && (
            <Card>
              <SectionHeading title="可复用的设定与爽点" desc="直接能放进大纲的句子，不是抽象原则。" />
              <ul className="space-y-1.5">
                {payload.settings.map((s, i) => (
                  <li key={i} className="flex gap-2 text-[11.5px] leading-relaxed text-ink-600">
                    <span className="mt-1 h-1 w-1 shrink-0 rounded-full bg-jade-500" />
                    {s}
                  </li>
                ))}
              </ul>
            </Card>
          )}

          {payload.booklist && (
            <Card>
              <SectionHeading title="书单定位" desc="这几本书各自占什么位置。" />
              <p className="whitespace-pre-wrap text-[12px] leading-[1.9] text-ink-600">{payload.booklist}</p>
            </Card>
          )}

          {payload.topics.length > 0 && (
            <div>
              <SectionHeading
                title="可切入的选题"
                desc="四个方向彼此不同。点「用这个选题开新书」会把题材、书名与梗概带进新建向导。"
                action={<Badge tone="green">{payload.topics.length} 个</Badge>}
              />
              <div className="grid gap-3 md:grid-cols-2">
                {payload.topics.map((topic, i) => {
                  const href = `/app?new=1&title=${encodeURIComponent(topic.title)}&genre=${encodeURIComponent(
                    topic.genre || ''
                  )}&idea=${encodeURIComponent(topic.summary || topic.hook || '')}`;
                  return (
                    <div key={i} className="card flex flex-col p-4">
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-[13px] font-medium text-ink-900">{topic.title}</p>
                        {topic.genre && <Badge tone="default" className="!px-2 !py-0.5 !text-[8.5px]">{topic.genre}</Badge>}
                      </div>
                      {topic.hook && <p className="mt-1.5 text-[11.5px] font-medium leading-relaxed text-ink-700">{topic.hook}</p>}
                      {topic.summary && (
                        <p className="mt-1.5 line-clamp-4 text-[11px] leading-relaxed text-ink-500">{topic.summary}</p>
                      )}
                      <div className="mt-2 space-y-1 text-[10px] leading-relaxed text-ink-400">
                        {topic.reader && <p>读者与爽点：{topic.reader}</p>}
                        {topic.risk && <p>风险：{topic.risk}</p>}
                      </div>
                      <Link href={href} className="btn-secondary mt-3 w-full !py-2 !text-[11px]">
                        用这个选题开新书 <ArrowRight size={12} />
                      </Link>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function Fact({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl bg-white/55 px-3 py-2.5 hairline">
      <p className="text-[9.5px] text-ink-400">{label}</p>
      <p className="num mt-1 text-[17px] font-light text-ink-900">{value}</p>
      {hint && <p className="text-[9px] text-ink-400">{hint}</p>}
    </div>
  );
}

function BookCover({ src, title, large = false }: { src?: string; title: string; large?: boolean }) {
  const cls = large ? 'h-[92px] w-[66px]' : 'h-[46px] w-[33px]';
  if (!src) {
    return (
      <span className={cn(cls, 'flex shrink-0 items-center justify-center rounded bg-ink-900/[0.05] text-[7px] text-ink-300')}>
        无
      </span>
    );
  }
  return (
    <img
      src={src}
      alt={title}
      referrerPolicy="no-referrer"
      loading="lazy"
      className={cn(cls, 'shrink-0 rounded object-cover')}
    />
  );
}

interface CrawledBook {
  rank: number;
  title: string;
  author: string;
  category: string;
  words: number;
  votes: number;
  intro: string;
  url: string;
  cover: string;
  status: string;
  tags: string;
  /** 快照对比：上一轮名次（热榜风向引擎在 6 小时轮次上给出） */
  prevRank?: number | null;
  isNew?: boolean;
}

function ImportModal({
  open,
  onClose,
  defaultList,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  defaultList: string;
  onDone: (name: string) => void;
}) {
  const [mode, setMode] = useState<'crawl' | 'paste'>('crawl');
  const [name, setName] = useState(defaultList);
  const [raw, setRaw] = useState('');
  const [sources, setSources] = useState<RankSourceView[]>([]);
  const [sourceKey, setSourceKey] = useState('');
  const [listId, setListId] = useState('');
  const [paramValues, setParamValues] = useState<Record<string, string>>({});
  const [limit, setLimit] = useState(30);
  const [books, setBooks] = useState<CrawledBook[]>([]);
  const [crawlError, setCrawlError] = useState('');
  const [progressText, setProgressText] = useState('');
  const [detailIdx, setDetailIdx] = useState(0);
  const [previewQuery, setPreviewQuery] = useState('');
  const [previewCat, setPreviewCat] = useState('all');

  const activeSource = sources.find((s) => s.key === sourceKey) || null;
  const activeList = activeSource?.lists.find((l) => l.id === listId) || activeSource?.lists[0] || null;
  const crawlPending = progressText !== '';
  const abortRef = useRef<AbortController | null>(null);
  const [pending, start] = useTransition();
  const { toast } = useToast();

  // 打开弹窗且在抓榜页签时拉一次平台/榜单清单
  useEffect(() => {
    if (!open || mode !== 'crawl' || sources.length) return;
    void listRankSourcesAction().then((res) => {
      if (res.ok && res.items.length) {
        setSources(res.items);
        setSourceKey((k) => k || res.items[0].key);
        setListId((l) => l || res.items[0].lists[0]?.id || '');
      }
    });
  }, [open, mode, sources.length]);

  // 切平台时落到它的第一个榜并重置参数
  const listSignature = activeSource && activeList ? `${activeSource.key}/${activeList.id}` : '';
  useEffect(() => {
    if (activeSource && !activeSource.lists.some((l) => l.id === listId)) {
      setListId(activeSource.lists[0]?.id || '');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceKey]);
  useEffect(() => {
    if (!activeList) return;
    const prefill: Record<string, string> = {};
    for (const p of activeList.params || []) prefill[p.key] = p.options[0]?.value ?? '';
    setParamValues(prefill);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listSignature]);

  const previewCats = Array.from(
    new Set(books.map((b) => (b.category || '').split(' · ')[0]).filter(Boolean))
  ).slice(0, 10);
  const filteredBooks = books.filter((b) => {
    if (previewCat !== 'all' && !b.category.startsWith(previewCat)) return false;
    if (!previewQuery.trim()) return true;
    const q = previewQuery.trim().toLowerCase();
    return b.title.toLowerCase().includes(q) || b.author.toLowerCase().includes(q) || b.tags.toLowerCase().includes(q);
  });
  const detailBook = filteredBooks[detailIdx] || filteredBooks[0] || null;

  const crawl = async () => {
    if (!activeSource || !activeList || crawlPending) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setCrawlError('');
    setProgressText('开始抓取…');
    try {
      const res = await fetch('/api/insights/rankscan', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sourceKey: activeSource.key, listId: activeList.id, params: paramValues, limit }),
        signal: controller.signal,
      });
      if (!res.ok || !res.body) {
        const payload = await res.json().catch(() => ({ error: '抓榜请求失败' }));
        throw new Error(payload.error || `抓榜请求失败（${res.status}）`);
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const frames = buf.split('\n\n');
        buf = frames.pop() || '';
        for (const frame of frames) {
          if (!frame.startsWith('data: ')) continue;
          const evt = JSON.parse(frame.slice(6));
          if (evt.type === 'progress') setProgressText(evt.text);
          if (evt.type === 'listed') {
            setBooks(
              (evt.books || []).map((b: Record<string, unknown>) => ({ ...(b as object), url: String(b.link || '') }) as CrawledBook)
            );
            setDetailIdx(0);
            setPreviewCat('all');
            setPreviewQuery('');
          }
          if (evt.type === 'done') {
            setProgressText('');
            toast(`已抓取 ${(evt.books || []).length} 本，核对后导入`, 'success');
            if (name === defaultList) {
              const d = new Date();
              setName(`${activeSource.name} · ${activeList.name} · ${d.getMonth() + 1}-${d.getDate()}`);
            }
          }
          if (evt.type === 'error') throw new Error(evt.error || '抓取失败');
        }
      }
    } catch (e) {
      if ((e as Error).name !== 'AbortError') {
        setBooks([]);
        setCrawlError((e as Error).message || '抓取失败');
      }
    } finally {
      setProgressText('');
      abortRef.current = null;
    }
  };

  const stopCrawl = () => {
    abortRef.current?.abort();
    setProgressText('');
  };

  const submit = () =>
    start(async () => {
      if (!name.trim()) return toast('先填榜单名称', 'error');
      if (mode === 'crawl') {
        const targets = filteredBooks.length ? filteredBooks : books;
        if (!targets.length) return toast('先抓取一次', 'error');
        const res = await importCrawledAction(name, targets);
        if (res.ok) {
          toast(`已导入 ${res.count} 本到「${res.listName}」`, 'success');
          setBooks([]);
          onClose();
          onDone(res.listName);
        } else toast(res.error || '导入失败', 'error');
        return;
      }
      const res = await importMarketAction(name, raw);
      if (res.ok) {
        toast(`已导入 ${res.count} 本到「${res.listName}」`, 'success');
        setRaw('');
        onClose();
        onDone(res.listName);
      } else toast(res.error || '导入失败', 'error');
    });

  const canSubmit =
    !pending &&
    !crawlPending &&
    !!name.trim() &&
    (mode === 'crawl' ? filteredBooks.length > 0 : !!raw.trim());

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="导入榜单"
      desc={
        mode === 'crawl'
          ? '直接从公开榜单页抓取书名、作者、分类、字数、状态与热度。只抓榜单页，不登录、不碰正文。'
          : '每行一本，用竖线或制表符分隔：书名 | 作者 | 分类 | 字数 | 票数 | 标签 | 简介。支持「174.9万」这类写法。'
      }
      width="max-w-3xl"
      footer={
        <>
          <button className="btn-secondary" onClick={onClose}>
            取消
          </button>
          <button className="btn-primary" disabled={!canSubmit} onClick={submit}>
            {pending && <Loader2 size={13} className="animate-spin" />} 导入
          </button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="flex gap-1 rounded-full bg-ink-900/[0.04] p-1">
          {(
            [
              ['crawl', '自动抓榜'],
              ['paste', '粘贴导入'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              onClick={() => setMode(key)}
              className={cn(
                'flex-1 rounded-full px-3 py-1.5 text-[11.5px] transition',
                mode === key ? 'bg-white text-ink-800 shadow-sm' : 'text-ink-500 hover:text-ink-700'
              )}
            >
              {label}
            </button>
          ))}
        </div>

        <label className="block">
          <span className="text-[12px] text-ink-600">榜单名称</span>
          <input
            className="field mt-1"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={40}
            placeholder="例如：七猫 · 大热榜 · 11-15"
            data-autofocus
          />
        </label>

        {mode === 'crawl' ? (
          <>
            <div className="grid gap-2 sm:grid-cols-[1fr_1fr_110px]">
              <label className="block">
                <span className="text-[12px] text-ink-600">平台</span>
                <select
                  className="field mt-1"
                  value={activeSource?.key || ''}
                  onChange={(e) => {
                    setSourceKey(e.target.value);
                    setBooks([]);
                    setCrawlError('');
                  }}
                >
                  {sources.length === 0 && <option value="">加载中…</option>}
                  {sources.map((s) => (
                    <option key={s.key} value={s.key}>
                      {s.name}（{s.lists.length} 榜）
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="text-[12px] text-ink-600">榜单</span>
                <select
                  className="field mt-1"
                  value={activeList?.id || ''}
                  onChange={(e) => {
                    setListId(e.target.value);
                    setBooks([]);
                    setCrawlError('');
                  }}
                >
                  {(activeSource?.lists || []).map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                      {l.heatLabel ? ` · ${l.heatLabel}` : ''}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="text-[12px] text-ink-600">抓取条数</span>
                <select className="field mt-1" value={limit} onChange={(e) => setLimit(Number(e.target.value))} disabled={crawlPending}>
                  <option value={20}>20 本</option>
                  <option value={30}>30 本</option>
                  <option value={50}>50 本</option>
                </select>
              </label>
            </div>

            {(activeList?.params?.length || 0) > 0 && (
              <div className="grid gap-2 sm:grid-cols-3">
                {activeList!.params.map((p) => (
                  <label key={p.key} className="block">
                    <span className="text-[12px] text-ink-600">{p.label}</span>
                    <select
                      className="field mt-1"
                      value={paramValues[p.key] ?? ''}
                      onChange={(e) => setParamValues((v) => ({ ...v, [p.key]: e.target.value }))}
                      disabled={crawlPending}
                    >
                      {p.options.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              {crawlPending ? (
                <button className="btn-secondary !py-2 !text-[12px]" onClick={stopCrawl}>
                  <Square size={13} /> 停止
                </button>
              ) : (
                <button className="btn-secondary !py-2 !text-[12px]" onClick={() => void crawl()} disabled={!activeList}>
                  <Sparkles size={13} />
                  抓取预览
                </button>
              )}
              <span className="text-[10.5px] text-ink-400">
                {progressText ||
                  activeList?.note ||
                  '只读公开榜单页；站点改版或需要验证时会提示改用粘贴。名次以 6 小时为一轮对比。'}
              </span>
            </div>

            {crawlError && (
              <div className="rounded-xl bg-seal-50 px-3 py-2.5 text-[11px] leading-relaxed text-seal-600">
                {crawlError}
                <button className="ml-2 underline underline-offset-2" onClick={() => setMode('paste')}>
                  改用粘贴导入
                </button>
              </div>
            )}

            {books.length > 0 && (
              <div className="overflow-hidden rounded-xl border border-ink-900/[0.07]">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink-900/[0.06] bg-white/60 px-3 py-2">
                  <span className="text-[10.5px] text-ink-400">
                    抓取预览 · {filteredBooks.length} / {books.length} 本
                  </span>
                  <input
                    className="field !w-[150px] !py-1 !text-[10.5px]"
                    value={previewQuery}
                    onChange={(e) => {
                      setPreviewQuery(e.target.value);
                      setDetailIdx(0);
                    }}
                    placeholder="筛书名 / 作者"
                  />
                </div>

                {previewCats.length > 1 && (
                  <div className="flex flex-wrap gap-1 border-b border-ink-900/[0.05] px-3 py-1.5">
                    <button
                      onClick={() => {
                        setPreviewCat('all');
                        setDetailIdx(0);
                      }}
                      className={cn(
                        'rounded-full px-2 py-0.5 text-[9.5px] transition',
                        previewCat === 'all' ? 'bg-ink-900 text-white' : 'bg-ink-900/[0.04] text-ink-500'
                      )}
                    >
                      全部
                    </button>
                    {previewCats.map((c) => (
                      <button
                        key={c}
                        onClick={() => {
                          setPreviewCat(c);
                          setDetailIdx(0);
                        }}
                        className={cn(
                          'rounded-full px-2 py-0.5 text-[9.5px] transition',
                          previewCat === c ? 'bg-ink-900 text-white' : 'bg-ink-900/[0.04] text-ink-500'
                        )}
                      >
                        {c}
                      </button>
                    ))}
                  </div>
                )}

                <div className="grid lg:grid-cols-[1fr_250px]">
                  <div className="max-h-[360px] divide-y divide-ink-900/[0.05] overflow-y-auto">
                    {filteredBooks.map((book, i) => (
                      <button
                        key={`${book.rank}-${book.title}`}
                        onClick={() => setDetailIdx(i)}
                        className={cn(
                          'flex w-full items-start gap-2 px-3 py-2 text-left transition',
                          i === detailIdx ? 'bg-ink-900/[0.045]' : 'hover:bg-ink-900/[0.02]'
                        )}
                      >
                        <span className="num w-5 shrink-0 text-[10px] text-ink-300">{book.rank}</span>
                        <BookCover src={book.cover} title={book.title} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[11.5px] font-medium text-ink-800">
                            {book.title}
                            {book.isNew ? (
                              <span className="ml-1 rounded-full bg-jade-50 px-1.5 py-0.5 text-[9px] text-jade-700">新上榜</span>
                            ) : book.prevRank != null && book.prevRank !== book.rank ? (
                              <span
                                className={cn(
                                  'ml-1 rounded-full px-1.5 py-0.5 text-[9px]',
                                  book.prevRank > book.rank ? 'bg-jade-50 text-jade-700' : 'bg-[#fbf3e4] text-[#8a6417]'
                                )}
                              >
                                {book.prevRank > book.rank ? `↑${book.prevRank - book.rank}` : `↓${book.rank - book.prevRank}`}
                              </span>
                            ) : null}
                          </span>
                          <span className="mt-0.5 block truncate text-[10px] text-ink-400">
                            {book.author || '佚名'}
                            {book.category ? ` · ${book.category}` : ''}
                          </span>
                        </span>
                        <span className="shrink-0 text-right text-[9.5px] text-ink-400">
                          <span className="block">{book.words ? `${fmt(book.words)} 字` : '—'}</span>
                          <span className="block">{book.votes ? `${fmt(book.votes)} 热度` : ''}</span>
                        </span>
                      </button>
                    ))}
                    {!filteredBooks.length && (
                      <p className="px-3 py-8 text-center text-[10.5px] text-ink-400">没有匹配的书，清空筛选再看看。</p>
                    )}
                  </div>

                  {detailBook && (
                    <div className="hidden border-l border-ink-900/[0.06] p-3 lg:block">
                      <div className="flex gap-2">
                        <BookCover src={detailBook.cover} title={detailBook.title} large />
                        <div className="min-w-0">
                          <p className="truncate text-[12px] font-medium text-ink-900">{detailBook.title}</p>
                          <p className="mt-0.5 truncate text-[10px] text-ink-500">{detailBook.author || '佚名'}</p>
                          <p className="mt-0.5 text-[9.5px] text-ink-400">
                            {detailBook.status || '状态未知'}
                            {detailBook.category ? ` · ${detailBook.category}` : ''}
                          </p>
                          <p className="num mt-1 text-[9.5px] text-ink-500">
                            {detailBook.words ? `${fmt(detailBook.words)} 字` : '—'}
                            {detailBook.votes ? ` · ${fmt(detailBook.votes)} 热度` : ''}
                          </p>
                        </div>
                      </div>
                      <p className="mt-2 line-clamp-6 text-[10px] leading-relaxed text-ink-500">
                        {detailBook.intro || '暂无简介'}
                      </p>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        <button
                          className="btn-ghost !px-2 !py-1 !text-[10px]"
                          onClick={() => {
                            void navigator.clipboard?.writeText(detailBook.title);
                            toast('书名已复制', 'success');
                          }}
                        >
                          复制书名
                        </button>
                        <a
                          href={detailBook.url}
                          target="_blank"
                          rel="noreferrer"
                          className="btn-ghost !px-2 !py-1 !text-[10px]"
                        >
                          打开原页
                        </a>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
          </>
        ) : (
          <label className="block">
            <span className="flex items-center justify-between text-[12px] text-ink-600">
              榜单内容
              <button className="text-[11px] text-ink-400 hover:text-ink-700" onClick={() => setRaw(SAMPLE)}>
                填入示例
              </button>
            </span>
            <textarea
              className="field mt-1 min-h-[220px] font-mono !text-[11.5px]"
              value={raw}
              onChange={(e) => setRaw(e.target.value)}
              placeholder={SAMPLE}
            />
          </label>
        )}

        <p className="text-[10.5px] leading-relaxed text-ink-400">
          只导入公开元数据，不抓正文。自动抓榜失败时可粘贴导入；两次导入同一榜单会追加，可随时清空。
        </p>
      </div>
    </Modal>
  );
}
