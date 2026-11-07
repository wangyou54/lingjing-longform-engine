'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Search, Loader2, FileText, Users, Layers, GitBranch, ScrollText } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { searchWorkAction } from '@/lib/actions/search';
import type { SearchHit, SearchKind, SearchResult } from '@/lib/search';

const KINDS: { key: SearchKind; label: string; icon: any }[] = [
  { key: 'chapter', label: '章节正文', icon: FileText },
  { key: 'character', label: '人物卡', icon: Users },
  { key: 'rule', label: '世界规则', icon: Layers },
  { key: 'foreshadowing', label: '伏笔', icon: GitBranch },
  { key: 'summary', label: '章节摘要', icon: ScrollText },
];

/**
 * 作品内搜索：入口按钮 + Cmd/Ctrl+K 唤起。
 * 覆盖正文、人物卡、规则、伏笔、摘要，结果点击直达对应章节或 Tab。
 */
export default function SearchPanel({ workId }: { workId: number }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [result, setResult] = useState<SearchResult | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  // Cmd/Ctrl+K 唤起
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (open) setTimeout(() => inputRef.current?.focus(), 40);
  }, [open]);

  // 输入防抖
  useEffect(() => {
    if (!open) return;
    const q = query.trim();
    if (!q) {
      // 清空输入时必须一起收起 loading，否则上一个请求的转圈会一直挂着
      setResult(null);
      setError('');
      setPending(false);
      return;
    }
    let alive = true;
    const timer = setTimeout(async () => {
      setPending(true);
      const res = await searchWorkAction(workId, q);
      if (!alive) return;
      setPending(false);
      if (res.ok) {
        setResult({ query: res.query, hits: res.hits, counts: res.counts, tookMs: res.tookMs });
        setError('');
      } else {
        setResult(null);
        setError(res.error);
      }
    }, 260);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [query, open, workId]);

  const close = () => {
    setOpen(false);
    setQuery('');
    setResult(null);
    setError('');
    setPending(false);
  };

  const grouped = KINDS.map((k) => ({
    ...k,
    items: (result?.hits ?? []).filter((h: SearchHit) => h.kind === k.key),
  })).filter((g) => g.items.length > 0);

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="btn-ghost shrink-0 whitespace-nowrap !py-1.5 !text-[11.5px]"
        title="搜索全书（Ctrl+K）"
      >
        <Search size={12} /> 搜索
      </button>

      <Modal open={open} onClose={close} title="搜索全书" desc="正文、人物卡、世界规则、伏笔与章节摘要一起搜。" width="max-w-2xl">
        <div className="flex items-center gap-2 rounded-xl bg-ink-900/[0.04] px-3 py-2">
          <Search size={13} className="shrink-0 text-ink-400" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="输入关键词，例如：旧铜令、第 157 章的人、掌门之死"
            className="w-full bg-transparent text-[12.5px] text-ink-800 outline-none placeholder:text-ink-300"
          />
          {pending && <Loader2 size={13} className="shrink-0 animate-spin text-ink-400" />}
        </div>

        {!query.trim() && (
          <p className="mt-4 text-center text-[10.5px] leading-relaxed text-ink-400">
            支持任意长度关键词，单个汉字也能搜。
            <br />
            快捷键 Ctrl/⌘ + K 可随时唤起。
          </p>
        )}

        {error && <p className="mt-4 rounded-xl bg-seal-50 px-3 py-2 text-[10.5px] text-seal-600">{error}</p>}

        {result && !error && (
          <div className="mt-3">
            <p className="mb-2 text-[9.5px] text-ink-400">
              共 {result.hits.length} 条结果 · {result.tookMs} ms
            </p>
            {result.hits.length === 0 && (
              <p className="py-8 text-center text-[11px] text-ink-400">没有找到「{result.query}」。换个关键词试试。</p>
            )}
            <div className="max-h-[52vh] space-y-4 overflow-y-auto pr-1">
              {grouped.map((g) => (
                <div key={g.key}>
                  <div className="mb-1.5 flex items-center gap-1.5 text-[9.5px] text-ink-400">
                    <g.icon size={11} />
                    <span>{g.label}</span>
                    <span className="num opacity-70">{g.items.length}</span>
                  </div>
                  <div className="space-y-1">
                    {g.items.map((hit) => (
                      <Link
                        key={`${hit.kind}-${hit.id}`}
                        href={hit.href}
                        onClick={close}
                        className="block rounded-lg bg-white/60 px-2.5 py-2 transition hairline hover:bg-white"
                      >
                        <p className="text-[11px] text-ink-800">{hit.title}</p>
                        <p className="mt-0.5 line-clamp-2 text-[9.5px] leading-relaxed text-ink-400">{hit.snippet}</p>
                      </Link>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}
