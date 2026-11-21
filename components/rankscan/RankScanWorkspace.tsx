'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  ArrowUpRight,
  ArrowDownRight,
  Copy,
  ExternalLink,
  LayoutGrid,
  Loader2,
  RefreshCw,
  Rows3,
  Sparkles,
  Square,
  Trash2,
  Telescope,
  TrendingUp,
} from 'lucide-react';

import { Badge, Card, EmptyState, PageHeader } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/Toast';
import { cn } from '@/lib/utils';
import type { RankSourceView, RankBook } from '@/lib/rankscan/types';
import { importRankBooksAction, rankTrendAction, deleteRankSnapshotAction } from '@/lib/actions/rankscan';

export interface RecentItem {
  listKey: string;
  platform: string;
  listName: string;
  paramLabels: string;
  createdAt: string;
  count: number;
}

interface ScanMeta {
  platform: string;
  list: string;
  heatLabel: string;
  listKey: string;
  cached: boolean;
  url: string;
}

interface TrendPoint {
  at: string;
  rank: number | null;
}

const WORD_RANGES: { key: string; label: string; test: (n: number) => boolean }[] = [
  { key: 'all', label: '全部字数', test: () => true },
  { key: 'lt50', label: '50万以内', test: (n) => n > 0 && n < 5e5 },
  { key: '50-150', label: '50–150万', test: (n) => n >= 5e5 && n < 1.5e6 },
  { key: '150-300', label: '150–300万', test: (n) => n >= 1.5e6 && n < 3e6 },
  { key: 'gt300', label: '300万以上', test: (n) => n >= 3e6 },
];

const SORTS = [
  { key: 'rank', label: '按名次' },
  { key: 'votes', label: '按热度' },
  { key: 'words', label: '按字数' },
  { key: 'rise', label: '按涨幅' },
] as const;

const fmtHeat = (n: number) => (n >= 1e8 ? `${(n / 1e8).toFixed(1)}亿` : n >= 1e4 ? `${(n / 1e4).toFixed(2).replace(/\.?0+$/, '')}万` : n ? String(n) : '—');
const fmtWan = (n: number) => (n >= 1e4 ? `${((n / 1e4).toFixed(1).replace(/\.0$/, ''))}万` : n ? String(n) : '—');
const fmtShortDate = (iso: string) => (iso ? iso.slice(5, 16).replace('T', ' ') : '');

/** 名次变动徽标：新上榜 / ↑N / ↓N / 持平 */
function Movement({ book, compact }: { book: Pick<RankBook, 'prevRank' | 'rank' | 'isNew'>; compact?: boolean }) {  if (book.isNew) return <Badge tone="green">{compact ? '新' : '新上榜'}</Badge>;
  if (book.prevRank == null) return <span className="text-[10px] text-ink-300">—</span>;
  if (book.prevRank > book.rank)
    return (
      <span className="inline-flex items-center gap-0.5 text-[10.5px] font-medium text-jade-700">
        <ArrowUpRight className="h-3 w-3" />
        {book.prevRank - book.rank}
      </span>
    );
  if (book.prevRank < book.rank)
    return (
      <span className="inline-flex items-center gap-0.5 text-[10.5px] font-medium text-[#8a6417]">
        <ArrowDownRight className="h-3 w-3" />
        {book.rank - book.prevRank}
      </span>
    );
  return <span className="text-[10px] text-ink-300">持平</span>;
}

/** 封面：走本机代理；取不到（源规则不抓封面/图挂了）回退书名首字文字封面 */
function CoverImg({ listKey, rank, title, className }: { listKey: string; rank: number; title: string; className?: string }) {
  return (
    <span className={cn('relative flex shrink-0 items-center justify-center overflow-hidden rounded-md bg-ink-900/[0.05]', className)}>
      <span className="px-1 text-center text-[11px] font-medium leading-tight text-ink-300">{title.slice(0, 4)}</span>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={`/api/rankscan/cover?k=${encodeURIComponent(listKey)}&r=${rank}`}
        alt=""
        className="absolute inset-0 h-full w-full object-cover"
        onError={(e) => ((e.target as HTMLImageElement).style.visibility = 'hidden')}
      />
    </span>
  );
}

/** 名次走势时间线（横向，最近 6 轮；掉榜轮为空心点） */
function TrendTimeline({ points }: { points: TrendPoint[] }) {
  if (!points.length) return <p className="text-[12px] text-ink-400">还没有快照轮次；隔 6 小时再抓一次就能看到走势。</p>;
  const shown = points.slice(-6);
  return (
    <div className="relative pt-1">
      <div className="absolute left-4 right-4 top-[30px] h-px bg-ink-900/10" />
      <div className="relative flex justify-between">
        {shown.map((p, i) => (
          <div key={i} className="flex min-w-0 flex-col items-center gap-1">
            <span className="h-4 whitespace-nowrap text-[10px] leading-4 text-ink-600">{p.rank == null ? '掉榜' : `第${p.rank}名`}</span>
            <span
              className={cn(
                'h-2.5 w-2.5 rounded-full',
                p.rank == null ? 'border border-ink-300 bg-white' : 'bg-jade-600'
              )}
            />
            <span className="text-[9px] text-ink-400">{fmtShortDate(p.at).slice(0, 5)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function RankScanWorkspace({ sources, recent: initialRecent }: { sources: RankSourceView[]; recent: RecentItem[] }) {
  const [sourceKey, setSourceKey] = useState(sources[0]?.key || '');
  const activeSource = sources.find((s) => s.key === sourceKey) || sources[0];
  const [listId, setListId] = useState(activeSource?.lists[0]?.id || '');
  const activeList = activeSource?.lists.find((l) => l.id === listId) || activeSource?.lists[0];
  const [paramValues, setParamValues] = useState<Record<string, string>>({});
  const [limit, setLimit] = useState(30);

  const [scanning, setScanning] = useState(false);
  const [progress, setProgress] = useState('');
  const [meta, setMeta] = useState<ScanMeta | null>(null);
  const [books, setBooks] = useState<RankBook[]>([]);
  const [compared, setCompared] = useState(false);
  const [baseAt, setBaseAt] = useState('');
  const [fetchedAt, setFetchedAt] = useState('');
  const [error, setError] = useState('');

  const [query, setQuery] = useState('');
  const [cat, setCat] = useState('all');
  const [wordsKey, setWordsKey] = useState('all');
  const [newOnly, setNewOnly] = useState(false);
  const [sort, setSort] = useState<(typeof SORTS)[number]['key']>('rank');
  const [view, setView] = useState<'rows' | 'cards'>('rows');
  const [selectedKey, setSelectedKey] = useState('');

  const [trend, setTrend] = useState<{ loading: boolean; points: TrendPoint[] }>({ loading: false, points: [] });
  const [recent, setRecent] = useState<RecentItem[]>(initialRecent);
  const [importing, setImporting] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const autoOpened = useRef(false);
  const { toast } = useToast();

  // 切平台落到第一个榜；切榜单把参数重置为默认项（引擎侧同样回退第一选项）
  useEffect(() => {
    if (activeSource && !activeSource.lists.some((l) => l.id === listId)) setListId(activeSource.lists[0]?.id || '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceKey]);
  const listSignature = activeList ? `${sourceKey}/${activeList.id}` : '';
  useEffect(() => {
    if (!activeList) return;
    const prefill: Record<string, string> = {};
    for (const p of activeList.params || []) prefill[p.key] = p.options[0]?.value ?? '';
    setParamValues(prefill);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listSignature]);

  const bookKeyOf = (b: { title: string; author: string; link?: string }) => (b.link || '').trim() || `${b.title}|${b.author}`;

  /** listKey → { 平台, 榜, 参数 }（最近看过/自动恢复用） */
  const parseListKey = (key: string) => {
    const [src, list, paramStr] = decodeURIComponent(key).split('|');
    const params: Record<string, string> = {};
    if (paramStr) {
      for (const pair of paramStr.split('&')) {
        const [k, v] = pair.split('=');
        if (k) params[decodeURIComponent(k)] = decodeURIComponent(v || '');
      }
    }
    return { src, list, params };
  };

  const scan = useCallback(
    async (opts?: { force?: boolean; source?: string; list?: string; params?: Record<string, string> }) => {
      if (scanning) return;
      const src = sources.find((s) => s.key === (opts?.source || sourceKey)) || activeSource;
      const list = src?.lists.find((l) => l.id === (opts?.list || listId)) || activeList;
      if (!src || !list) return;
      const controller = new AbortController();
      abortRef.current = controller;
      setScanning(true);
      setError('');
      setProgress('开始抓取…');
      try {
        const res = await fetch('/api/insights/rankscan', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sourceKey: src.key, listId: list.id, params: opts?.params ?? paramValues, limit, force: !!opts?.force }),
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
            if (evt.type === 'meta') setMeta(evt);
            if (evt.type === 'progress') setProgress(evt.text);
            if (evt.type === 'listed') {
              setBooks(evt.books || []);
              setCompared(!!evt.compared);
              setBaseAt(evt.baseAt || '');
              setSelectedKey('');
              setTrend({ loading: false, points: [] });
              setQuery('');
              setCat('all');
              setWordsKey('all');
              setNewOnly(false);
            }
            if (evt.type === 'done') {
              setFetchedAt(evt.fetchedAt || '');
              setProgress('');
              toast(evt.cached ? '已取本机缓存（1 小时内不重取）' : `已取到 ${(evt.books || []).length} 本`, 'success');
            }
            if (evt.type === 'error') throw new Error(evt.error || '抓取失败');
          }
        }
      } catch (e) {
        if ((e as Error).name !== 'AbortError') setError((e as Error).message || '抓取失败');
      } finally {
        setScanning(false);
        setProgress('');
        abortRef.current = null;
      }
    },
    [sources, sourceKey, listId, activeSource, activeList, paramValues, limit, scanning, toast]
  );

  const stop = () => {
    abortRef.current?.abort();
    setScanning(false);
    setProgress('');
  };

  const openRecent = (item: RecentItem) => {
    const { src, list, params } = parseListKey(item.listKey);
    if (!sources.some((s) => s.key === src)) return;
    setSourceKey(src);
    setListId(list || '');
    setParamValues(params);
    void scan({ source: src, list, params });
  };

  // 打开页面即恢复最近看过的榜（走本机缓存，不联网）
  useEffect(() => {
    if (autoOpened.current || scanning) return;
    autoOpened.current = true;
    if (initialRecent.length > 0) {
      const { src, list, params } = parseListKey(initialRecent[0].listKey);
      if (sources.some((s) => s.key === src)) {
        setSourceKey(src);
        setListId(list || '');
        setParamValues(params);
        void scan({ source: src, list, params });
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const stats = useMemo(() => {
    const catCount = new Map<string, number>();
    for (const b of books) {
      const c = (b.category || '').split(' · ')[0] || '未分类';
      catCount.set(c, (catCount.get(c) || 0) + 1);
    }
    const topCats = Array.from(catCount.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 4);
    const wordsArr = books.map((b) => b.words).filter((n) => n > 0).sort((a, b) => a - b);
    const median = wordsArr.length ? wordsArr[Math.floor(wordsArr.length / 2)] : 0;
    const max = wordsArr.length ? wordsArr[wordsArr.length - 1] : 0;
    const min = wordsArr.length ? wordsArr[0] : 0;
    const newBooks = books.filter((b) => b.isNew);
    const risers = books
      .filter((b) => typeof b.prevRank === 'number' && b.prevRank > b.rank)
      .sort((a, b) => (b.prevRank! - b.rank) - (a.prevRank! - a.rank));
    const maxVotes = books.reduce((m, b) => Math.max(m, b.votes), 0);
    return { topCats, median, max, min, newBooks, risers, maxVotes };
  }, [books]);

  const cats = useMemo(
    () => Array.from(new Set(books.map((b) => (b.category || '').split(' · ')[0]).filter(Boolean))).slice(0, 14),
    [books]
  );

  const filtered = useMemo(() => {
    const range = WORD_RANGES.find((r) => r.key === wordsKey) || WORD_RANGES[0];
    const out = books.filter((b) => {
      const c = (b.category || '').split(' · ')[0];
      if (cat !== 'all' && c !== cat) return false;
      if (newOnly && !b.isNew) return false;
      if (!range.test(b.words)) return false;
      if (!query.trim()) return true;
      const q = query.trim().toLowerCase();
      return b.title.toLowerCase().includes(q) || b.author.toLowerCase().includes(q) || b.intro.toLowerCase().includes(q);
    });
    if (sort === 'votes') out.sort((a, b) => b.votes - a.votes);
    else if (sort === 'words') out.sort((a, b) => b.words - a.words);
    else if (sort === 'rise')
      out.sort((a, b) => (b.isNew ? 999 : b.prevRank != null ? b.prevRank - b.rank : -999) - (a.isNew ? 999 : a.prevRank != null ? a.prevRank - a.rank : -999));
    return out;
  }, [books, cat, wordsKey, newOnly, query, sort]);

  const selected = useMemo(() => books.find((b) => bookKeyOf(b) === selectedKey) || null, [books, selectedKey]);

  const selectBook = async (book: RankBook) => {
    setSelectedKey(bookKeyOf(book));
    if (!meta?.listKey) return;
    setTrend({ loading: true, points: [] });
    const res = await rankTrendAction(meta.listKey, book.link || '', book.title, book.author);
    setTrend(res.ok ? { loading: false, points: res.points } : { loading: false, points: [] });
  };

  const importToLibrary = async (thenReport: boolean) => {
    if (!meta?.listKey) return;
    const targets = filtered.length ? filtered : books;
    if (!targets.length) return toast('先抓一次榜单', 'error');
    const d = new Date();
    const name = `${meta.platform} · ${meta.list}${meta.heatLabel ? `（${meta.heatLabel}）` : ''} · ${d.getMonth() + 1}-${d.getDate()}`;
    setImporting(true);
    try {
      const res = await importRankBooksAction(
        name,
        targets.map((b) => ({
          rank: b.rank, title: b.title, author: b.author, category: b.category,
          words: b.words, votes: b.votes, tags: b.tags, intro: b.intro, cover: b.cover,
        }))
      );
      if (res.ok) {
        toast(`已导入 ${res.count} 本到「${res.listName}」`, 'success');
        if (thenReport) window.location.href = '/app/insights';
      } else toast(res.error || '导入失败', 'error');
    } finally {
      setImporting(false);
    }
  };

  const clearCache = async () => {
    if (!meta?.listKey) return;
    const res = await deleteRankSnapshotAction(meta.listKey);
    if (res.ok) {
      toast('已清掉这榜的本机快照', 'success');
      setRecent((r) => r.filter((x) => x.listKey !== meta.listKey));
    }
  };

  const detailPanel = (book: RankBook | null) => {
    if (!book) {
      return (
        <Card className="!p-4">
          <EmptyState title="点一本书看详情与走势" desc="名次走势按 6 小时一轮的快痕对比。" />
        </Card>
      );
    }
    return (
      <Card className="!p-4">
        <div className="flex gap-3">
          <CoverImg listKey={meta?.listKey || ''} rank={book.rank} title={book.title} className="h-[132px] w-[92px] rounded-lg" />
          <div className="min-w-0 flex-1">
            <h3 className="text-[14.5px] font-semibold leading-snug text-ink-900">{book.title}</h3>
            <p className="mt-0.5 text-[11.5px] text-ink-500">{book.author || '佚名'}</p>
            <div className="mt-1.5 flex flex-wrap gap-1">
              {book.status && <Badge>{book.status}</Badge>}
              {book.category && <Badge tone="ink">{book.category}</Badge>}
              {book.tags
                .split(/[、,，]/)
                .filter(Boolean)
                .slice(0, 3)
                .map((t) => (
                  <Badge key={t}>{t}</Badge>
                ))}
            </div>
          </div>
        </div>

        <div className="mt-3 grid grid-cols-4 gap-2 rounded-xl bg-ink-900/[0.03] px-3 py-2.5 text-center">
          <div>
            <div className="num text-[15px] font-semibold text-ink-900">{book.rank}</div>
            <div className="text-[9.5px] text-ink-400">名次</div>
          </div>
          <div>
            <div className="flex h-[22px] items-center justify-center">
              <Movement book={book} />
            </div>
            <div className="text-[9.5px] text-ink-400">比上次</div>
          </div>
          <div>
            <div className="num text-[15px] font-semibold text-ink-900">{fmtHeat(book.votes)}</div>
            <div className="text-[9.5px] text-ink-400">{meta?.heatLabel || '热度'}</div>
          </div>
          <div>
            <div className="num text-[15px] font-semibold text-ink-900">{book.words ? fmtWan(book.words) : '—'}</div>
            <div className="text-[9.5px] text-ink-400">字数</div>
          </div>
        </div>

        {book.intro && <p className="mt-3 line-clamp-6 text-[12px] leading-relaxed text-ink-600">{book.intro}</p>}

        {meta && (
          <div className="mt-3 border-t border-ink-900/[0.06] pt-3">
            <div className="mb-1 flex items-center gap-1 text-[10px] font-medium uppercase tracking-wide text-ink-400">
              <TrendingUp className="h-3 w-3" /> 名次走势
              {trend.loading && <Loader2 className="h-3 w-3 animate-spin" />}
            </div>
            <TrendTimeline points={trend.points} />
          </div>
        )}

        <div className="mt-3 flex flex-wrap gap-1.5">
          <button
            className="btn-secondary !px-2.5 !py-1 !text-[11px]"
            onClick={() => {
              void navigator.clipboard?.writeText(book.title);
              toast('书名已复制', 'success');
            }}
          >
            <Copy className="h-3 w-3" /> 复制书名
          </button>
          {book.link && (
            <a className="btn-ghost !px-2.5 !py-1 !text-[11px] text-jade-700" href={book.link} target="_blank" rel="noreferrer">
              <ExternalLink className="h-3 w-3" /> 在浏览器打开
            </a>
          )}
        </div>
      </Card>
    );
  };

  if (!sources.length) {
    return (
      <div className="mx-auto w-full max-w-5xl px-4 py-10">
        <PageHeader eyebrow="Rank Radar" title="热榜风向" desc="看各平台公开榜单、名次升降，再用 AI 从榜单里找选题。" />
        <Card>
          <EmptyState
            title="还没有可用的榜单规则"
            desc="到运营后台「榜单规则」里启用平台（首次启动已内置 15 家）。"
            action={
              <Link href="/admin/rank-rules" className="btn-secondary">
                去后台管理规则
              </Link>
            }
          />
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-[1400px] px-4 py-8">
      <PageHeader
        eyebrow="Rank Radar"
        title="热榜风向"
        desc="只抓公开榜单元数据：不登录、不绕验证、不碰正文；名次以 6 小时为一轮对比。"
        actions={
          <>
            <span className="pill bg-ink-900 text-white">看榜</span>
            <Link href="/app/insights" className="pill bg-ink-900/[0.04] text-ink-600 hover:bg-ink-900/[0.08]">
              AI 解读
            </Link>
          </>
        }
      />

      <div className="mt-6 grid gap-5 xl:grid-cols-[240px_minmax(0,1fr)_330px]">
        {/* 左栏 */}
        <div className="flex flex-col gap-4">
          <Card className="!p-3">
            <div className="mb-1.5 text-[10px] font-medium uppercase tracking-wide text-ink-400">平台</div>
            <select className="field !py-1.5 !text-[12px]" value={sourceKey} onChange={(e) => setSourceKey(e.target.value)} disabled={scanning}>
              {sources.map((s) => (
                <option key={s.key} value={s.key}>
                  {s.name}（{s.lists.length} 榜）
                </option>
              ))}
            </select>
          </Card>

          {activeSource && (
            <Card className="!p-3">
              <div className="mb-1.5 text-[10px] font-medium uppercase tracking-wide text-ink-400">榜单</div>
              <div className="flex flex-col">
                {activeSource.lists.map((l) => (
                  <div key={l.id}>
                    <button
                      onClick={() => setListId(l.id)}
                      className={cn(
                        'flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-[12px] transition-colors',
                        l.id === activeList?.id ? 'bg-ink-900/[0.06] font-medium text-ink-900' : 'text-ink-600 hover:bg-ink-900/[0.03]'
                      )}
                    >
                      <span className="truncate">{l.name}</span>
                      {l.heatLabel && <span className="ml-2 shrink-0 text-[9.5px] text-ink-400">{l.heatLabel}</span>}
                    </button>
                    {l.id === activeList?.id && (l.params?.length || 0) > 0 && (
                      <div className="mb-2 mt-1 space-y-2 border-l border-ink-900/[0.07] pl-2.5">
                        {l.params!.map((p) => (
                          <div key={p.key}>
                            <div className="mb-1 text-[9.5px] text-ink-400">{p.label}</div>
                            <div className="flex flex-wrap gap-1">
                              {p.options.slice(0, 12).map((o) => (
                                <button
                                  key={o.value}
                                  onClick={() => setParamValues((v) => ({ ...v, [p.key]: o.value }))}
                                  className={cn(
                                    'rounded-full px-2 py-0.5 text-[9.5px] transition',
                                    (paramValues[p.key] ?? p.options[0]?.value) === o.value
                                      ? 'bg-ink-900 text-white'
                                      : 'bg-ink-900/[0.04] text-ink-500 hover:bg-ink-900/[0.08]'
                                  )}
                                >
                                  {o.label}
                                </button>
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </Card>
          )}

          {recent.length > 0 && (
            <Card className="!p-3">
              <div className="mb-1.5 flex items-center gap-1 text-[10px] font-medium uppercase tracking-wide text-ink-400">
                <TrendingUp className="h-3 w-3" /> 最近看过
              </div>
              <div className="flex flex-col gap-0.5">
                {recent.slice(0, 8).map((r) => (
                  <button
                    key={r.listKey}
                    onClick={() => openRecent(r)}
                    className={cn(
                      'flex items-start gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-ink-900/[0.04]',
                      meta?.listKey === r.listKey && 'bg-ink-900/[0.05]'
                    )}
                  >
                    <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded bg-[#c93f2c] text-[9px] font-bold text-white">
                      {r.platform.slice(0, 1)}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[11px] text-ink-700">
                        {r.platform} · {r.listName}
                        {r.paramLabels ? ` · ${r.paramLabels}` : ''}
                      </span>
                      <span className="block text-[9.5px] text-ink-400">
                        {r.count} 本 · {fmtShortDate(r.createdAt)}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            </Card>
          )}
        </div>

        {/* 主区 */}
        <div className="flex min-w-0 flex-col gap-4">
          <Card className="!p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="flex items-center gap-2 text-[16px] font-semibold tracking-tight text-ink-900">
                  {meta ? meta.list : activeList?.name || '—'}
                  {activeList && (activeList.params?.length || 0) > 0 && (
                    <span className="text-[11px] font-normal text-ink-400">
                      {activeList.params!
                        .map((p) => p.options.find((o) => o.value === (paramValues[p.key] ?? p.options[0]?.value))?.label || '')
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  )}
                </h2>
                <p className="mt-0.5 text-[11.5px] text-ink-400">
                  {activeSource?.site || activeSource?.name || ''}
                  {books.length ? ` · ${books.length} 本` : ''}
                  {baseAt ? ` · 和 ${fmtShortDate(baseAt)} 那次比` : compared ? '' : books.length ? ' · 首次抓取，下次和这次比' : ''}
                  {meta?.cached ? ' · 本机缓存' : ''}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {scanning ? (
                  <button className="btn-secondary !py-1.5 !text-[12px]" onClick={stop}>
                    <Square className="h-3.5 w-3.5" /> 停止
                  </button>
                ) : (
                  <button className="btn-primary !py-1.5 !text-[12px]" onClick={() => scan()} disabled={!activeList}>
                    {progress ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                    {books.length ? '刷新榜单' : '抓取榜单'}
                  </button>
                )}
                <select className="field !w-[86px] !py-1.5 !text-[12px]" value={limit} onChange={(e) => setLimit(Number(e.target.value))} disabled={scanning}>
                  {[20, 30, 50, 100].map((n) => (
                    <option key={n} value={n}>
                      {n} 本
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] text-ink-400">
              {fetchedAt && <span>取于 {fmtShortDate(fetchedAt)}</span>}
              {fetchedAt && !scanning && (
                <button className="inline-flex items-center gap-0.5 hover:text-ink-600" onClick={() => scan({ force: true })} title="强制重取（忽略 1 小时缓存）">
                  <RefreshCw className="h-3 w-3" /> 强制重取
                </button>
              )}
              {meta && (
                <button className="inline-flex items-center gap-0.5 hover:text-ink-600" onClick={clearCache} title="清掉本机快照与走势">
                  <Trash2 className="h-3 w-3" /> 清缓存
                </button>
              )}
              <span className="ml-auto flex items-center gap-1.5">
                <button className="btn-secondary !px-2.5 !py-1 !text-[10.5px]" onClick={() => importToLibrary(false)} disabled={importing || !books.length}>
                  导入榜单库
                </button>
                <button className="btn-primary !px-2.5 !py-1 !text-[10.5px]" onClick={() => importToLibrary(true)} disabled={importing || !books.length}>
                  <Telescope className="h-3 w-3" /> 导入并生成解读
                </button>
              </span>
            </div>

            {scanning && progress && (
              <div className="mt-2.5 flex items-center gap-2 text-[12px] text-ink-500">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                {progress}
              </div>
            )}
            {error && (
              <div className="mt-2.5 rounded-lg bg-seal-50 px-3 py-2 text-[12px] leading-relaxed text-seal-700">
                {error}
                <button className="ml-2 underline" onClick={() => setError('')}>
                  关闭
                </button>
              </div>
            )}
          </Card>

          {books.length > 0 && (
            <>
              {/* 统计条 */}
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <Card className="!p-3">
                  <div className="text-[10px] font-medium uppercase tracking-wide text-ink-400">题材</div>
                  <div className="mt-1.5 flex h-1.5 gap-0.5 overflow-hidden rounded-full">
                    {stats.topCats.map((c, i) => (
                      <div
                        key={c.name}
                        className={cn('h-full', ['bg-ink-900', 'bg-jade-600', 'bg-[#c93f2c]', 'bg-[#8a6417]'][i])}
                        style={{ width: `${(c.count / Math.max(1, books.length)) * 100}%` }}
                      />
                    ))}
                  </div>
                  <div className="mt-1.5 truncate text-[11px] text-ink-600">
                    {stats.topCats.map((c) => `${c.name} ${c.count}`).join(' · ') || '—'}
                  </div>
                </Card>
                <Card className="!p-3">
                  <div className="text-[10px] font-medium uppercase tracking-wide text-ink-400">字数中位</div>
                  <div className="num mt-0.5 text-[18px] font-semibold text-ink-900">{stats.median ? fmtWan(stats.median) : '—'}</div>
                  <div className="mt-0.5 truncate text-[10.5px] text-ink-400">
                    {stats.max ? `最长 ${fmtWan(stats.max)} · 最短 ${fmtWan(stats.min)}` : '—'}
                  </div>
                </Card>
                <Card className="!p-3">
                  <button className="flex w-full items-center justify-between text-left" onClick={() => setNewOnly((v) => !v)}>
                    <span className="text-[10px] font-medium uppercase tracking-wide text-ink-400">新上榜</span>
                    <span className="num text-[15px] font-semibold text-ink-900">{stats.newBooks.length}</span>
                  </button>
                  <div className="mt-1 space-y-0.5">
                    {stats.newBooks.slice(0, 2).map((b) => (
                      <div key={bookKeyOf(b)} className="truncate text-[10.5px] text-ink-600">
                        <span className="text-ink-400">第{b.rank}</span> {b.title}
                      </div>
                    ))}
                    {stats.newBooks.length > 2 && (
                      <button className="text-[10px] text-jade-700" onClick={() => setNewOnly(true)}>
                        还有 {stats.newBooks.length - 2} 本
                      </button>
                    )}
                  </div>
                </Card>
                <Card className="!p-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-medium uppercase tracking-wide text-ink-400">升得最快</span>
                    <span className="num text-[15px] font-semibold text-ink-900">{stats.risers.length} 本在升</span>
                  </div>
                  <div className="mt-1 space-y-0.5">
                    {stats.risers.slice(0, 2).map((b) => (
                      <div key={bookKeyOf(b)} className="flex items-center justify-between gap-2 text-[10.5px]">
                        <span className="truncate text-ink-600">{b.title}</span>
                        <span className="shrink-0 font-medium text-jade-700">↑{b.prevRank! - b.rank}</span>
                      </div>
                    ))}
                    {stats.risers.length === 0 && <div className="text-[10.5px] text-ink-400">暂无名次上升</div>}
                    {stats.risers.length > 2 && <div className="text-[10px] text-ink-400">还有 {stats.risers.length - 2} 本</div>}
                  </div>
                </Card>
              </div>

              {/* 筛选行 */}
              <div className="flex flex-wrap items-center gap-2">
                <input
                  className="field !w-52 !py-1.5 !text-[12px]"
                  placeholder="搜书名 / 作者 / 简介"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
                {cats.length > 1 && (
                  <select className="field !w-28 !py-1.5 !text-[12px]" value={cat} onChange={(e) => setCat(e.target.value)}>
                    <option value="all">全部题材</option>
                    {cats.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                )}
                <select className="field !w-28 !py-1.5 !text-[12px]" value={wordsKey} onChange={(e) => setWordsKey(e.target.value)}>
                  {WORD_RANGES.map((r) => (
                    <option key={r.key} value={r.key}>
                      {r.label}
                    </option>
                  ))}
                </select>
                <button
                  className={cn('pill text-[11px]', newOnly ? 'bg-jade-600 text-white' : 'bg-ink-900/[0.04] text-ink-500')}
                  onClick={() => setNewOnly((v) => !v)}
                >
                  新上榜 {stats.newBooks.length}
                </button>
                <select
                  className="field !w-24 !py-1.5 !text-[12px]"
                  value={sort}
                  onChange={(e) => setSort(e.target.value as (typeof SORTS)[number]['key'])}
                >
                  {SORTS.map((s) => (
                    <option key={s.key} value={s.key}>
                      {s.label}
                    </option>
                  ))}
                </select>
                <span className="ml-auto flex overflow-hidden rounded-lg border border-ink-900/[0.08]">
                  <button
                    className={cn('px-2 py-1.5', view === 'rows' ? 'bg-ink-900 text-white' : 'text-ink-400 hover:text-ink-700')}
                    onClick={() => setView('rows')}
                    title="列表"
                  >
                    <Rows3 className="h-3.5 w-3.5" />
                  </button>
                  <button
                    className={cn('px-2 py-1.5', view === 'cards' ? 'bg-ink-900 text-white' : 'text-ink-400 hover:text-ink-700')}
                    onClick={() => setView('cards')}
                    title="卡片"
                  >
                    <LayoutGrid className="h-3.5 w-3.5" />
                  </button>
                </span>
                <span className="text-[10.5px] text-ink-400">
                  {filtered.length} / {books.length} 本
                </span>
              </div>

              {/* 书单 */}
              {view === 'rows' ? (
                <div className="overflow-hidden rounded-2xl border border-ink-900/[0.07] bg-white">
                  {filtered.map((b) => (
                    <button
                      key={bookKeyOf(b)}
                      onClick={() => void selectBook(b)}
                      className={cn(
                        'flex w-full items-start gap-3 border-b border-ink-900/[0.05] px-4 py-3 text-left transition-colors last:border-b-0',
                        selectedKey === bookKeyOf(b) ? 'bg-ink-900/[0.045]' : 'hover:bg-ink-900/[0.02]'
                      )}
                    >
                      <span
                        className={cn(
                          'num w-9 shrink-0 pt-1 text-right text-[19px] font-bold leading-none',
                          b.rank <= 3 ? 'text-[#c9932c]' : 'text-ink-300'
                        )}
                      >
                        {String(b.rank).padStart(2, '0')}
                      </span>
                      <CoverImg listKey={meta?.listKey || ''} rank={b.rank} title={b.title} className="h-[76px] w-[54px]" />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5">
                          <span className="truncate text-[13px] font-semibold text-ink-900">{b.title}</span>
                          <Movement book={b} compact />
                        </span>
                        <span className="mt-0.5 block truncate text-[10.5px] text-ink-400">{b.author || '佚名'}</span>
                        {b.intro && <span className="mt-1 line-clamp-2 block text-[11px] leading-relaxed text-ink-500">{b.intro}</span>}
                        <span className="mt-1 block text-[10px] text-ink-400">
                          {[b.status, b.category, b.words ? `${fmtWan(b.words)}字` : ''].filter(Boolean).join(' · ')}
                        </span>
                      </span>
                      <span className="w-24 shrink-0 pt-1 text-right">
                        <span className="num block text-[13px] font-semibold text-ink-900">{fmtHeat(b.votes)}</span>
                        <span className="block text-[9px] text-ink-400">{meta?.heatLabel || '热度'}</span>
                        <span className="mt-1 block h-1 overflow-hidden rounded-full bg-ink-900/[0.06]">
                          <span
                            className="block h-full rounded-full bg-ink-900/50"
                            style={{ width: `${Math.max(3, Math.round((b.votes / Math.max(1, stats.maxVotes)) * 100))}%` }}
                          />
                        </span>
                      </span>
                    </button>
                  ))}
                  {!filtered.length && <p className="px-4 py-10 text-center text-[12px] text-ink-400">没有匹配的书，清空筛选再看看。</p>}
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                  {filtered.map((b) => (
                    <button
                      key={bookKeyOf(b)}
                      onClick={() => void selectBook(b)}
                      className={cn(
                        'rounded-xl border bg-white p-2.5 text-left transition-colors',
                        selectedKey === bookKeyOf(b) ? 'border-ink-900/30' : 'border-ink-900/[0.07] hover:border-ink-900/20'
                      )}
                    >
                      <CoverImg listKey={meta?.listKey || ''} rank={b.rank} title={b.title} className="h-[120px] w-full rounded-lg" />
                      <div className="mt-1.5 flex items-center gap-1">
                        <span className={cn('num text-[12px] font-bold', b.rank <= 3 ? 'text-[#c9932c]' : 'text-ink-300')}>{b.rank}</span>
                        <Movement book={b} compact />
                      </div>
                      <div className="mt-0.5 truncate text-[11.5px] font-medium text-ink-900">{b.title}</div>
                      <div className="num mt-0.5 text-[10px] text-ink-500">
                        {fmtHeat(b.votes)} {meta?.heatLabel || '热度'}
                      </div>
                    </button>
                  ))}
                  {!filtered.length && <p className="col-span-full py-10 text-center text-[12px] text-ink-400">没有匹配的书。</p>}
                </div>
              )}
            </>
          )}

          {books.length === 0 && !scanning && !error && (
            <Card>
              <EmptyState
                title="选一个平台和榜单，点「抓取榜单」"
                desc="榜单一般一天一更；1 小时内重复看走本机缓存，不重复抓站点。打开页面时会自动恢复最近看过的榜。"
              />
            </Card>
          )}
        </div>

        {/* 右侧详情面板 */}
        <div className="hidden xl:block">
          <div className="sticky top-6 lg:top-[76px]">{detailPanel(selected)}</div>
        </div>
      </div>

      {/* 窄屏时详情放在列表下方 */}
      {selected && (
        <div className="mt-4 xl:hidden">
          <h3 className="mb-2 text-[11px] font-medium uppercase tracking-wide text-ink-400">选中详情</h3>
          {detailPanel(selected)}
        </div>
      )}
    </div>
  );
}
