import { readJsonLimited, BodyTooLargeError } from '@/lib/http-body';
/**
 * 热榜风向 · SSE 抓榜接口。
 *
 * POST { sourceKey, listId, params?, limit?, force? } → text/event-stream：
 *   {type:'progress', text}   抓页/补详情进度
 *   {type:'meta', platform, list, heatLabel, listKey, cached}  榜单元信息
 *   {type:'listed', books, dropped, compared}                   榜单已出（含升降）
 *   {type:'done', books, fetchedAt}                             全部完成（快照已存）
 *   {type:'error', code, error, retryable}                      失败（已推的数据仍有效）
 *
 * 照 app/api/chat/stream 的模板：handler 内自查登录，客户端断开（req.signal）
 * 时引擎即刻收手。1 小时内的最新快照直接回缓存（force=true 才联网重取）。
 */

import { NextRequest } from 'next/server';
import { getCurrentUser } from '@/lib/auth';
import { crawlRankList } from '@/lib/rankscan/crawl';
import { compareWithBase, pickBase } from '@/lib/rankscan/compare';
import { getRankRule, latestSnapshot, listKeyId, saveSnapshot, snapshotRounds } from '@/lib/rankscan/store';
import { RankScanError } from '@/lib/rankscan/types';

export const maxDuration = 300;

const STALE_MS = 60 * 60 * 1000;

export async function POST(req: NextRequest) {
  const u = await getCurrentUser();
  if (!u) return new Response('未登录', { status: 401 });

  let body: { sourceKey?: string; listId?: string; params?: Record<string, string>; limit?: number; force?: boolean };
  try {
    body = await readJsonLimited(req, 256_000);
  } catch (e) {
    const tooLarge = e instanceof BodyTooLargeError;
    return Response.json({ ok: false, error: tooLarge ? '请求体过大' : '请求体不对' }, { status: tooLarge ? 413 : 400 });
  }
  const sourceKey = String(body.sourceKey || '').slice(0, 40);
  const listId = String(body.listId || '').slice(0, 40);
  const limit = Math.max(5, Math.min(100, Math.round(Number(body.limit) || 30)));
  if (!sourceKey || !listId) {
    return Response.json({ ok: false, error: '缺少平台或榜单' }, { status: 400 });
  }

  const rule = getRankRule(sourceKey);
  if (!rule || !rule.enabled) {
    return Response.json({ ok: false, error: '平台不存在或已停用' }, { status: 404 });
  }
  const list = rule.lists.find((l) => l.id === listId && l.enabled !== false);
  if (!list) {
    return Response.json({ ok: false, error: '该平台下没有这个榜单' }, { status: 404 });
  }

  const listKey = listKeyId(sourceKey, listId, body.params || {});
  const params = body.params || {};
  const paramLabels = (list.params || [])
    .map((p) => {
      const value = params[p.key];
      if (!value) return '';
      const option = p.options.find((o) => o.value === value);
      return `${p.label}:${option?.label || value}`;
    })
    .filter(Boolean)
    .join(' · ');

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      let closed = false;
      const send = (data: Record<string, unknown>) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(data)}\n\n`));
        } catch {
          closed = true;
        }
      };

      try {
        // 1 小时内的快照直接回缓存，不重取
        if (!body.force) {
          const cached = latestSnapshot(u.id, listKey);
          if (cached && Date.now() - cached.createdAtMs < STALE_MS && cached.books.length > 0) {
            const cachedBase = pickBase(
              snapshotRounds(u.id, listKey, 5).map((s) => ({ booksJson: JSON.stringify(s.books), createdAtMs: s.createdAtMs })),
              Date.now()
            );
            send({ type: 'meta', platform: rule.name, list: list.name, heatLabel: list.heatLabel || '', listKey, cached: true, url: cached.url });
            send({
              type: 'listed',
              books: cached.books,
              dropped: cached.dropped,
              compared: cached.books.some((b) => b.prevRank != null),
              baseAt: cachedBase ? new Date(cachedBase.takenAt).toISOString() : null,
            });
            send({ type: 'done', books: cached.books, fetchedAt: cached.createdAt, listKey, cached: true });
            closed = true;
            controller.close();
            return;
          }
        }

        send({ type: 'meta', platform: rule.name, list: list.name, heatLabel: list.heatLabel || '', listKey, cached: false, url: '' });

        // 基准快照：最近一份满 6 小时的（取榜前读，避免抓完把上一轮覆盖）
        const history = snapshotRounds(u.id, listKey, 5);
        const base = pickBase(
          history.map((s) => ({ booksJson: JSON.stringify(s.books), createdAtMs: s.createdAtMs })),
          Date.now()
        );

        const outcome = await crawlRankList(rule, list, {
          params,
          limit,
          signal: req.signal,
          onProgress: (text) => send({ type: 'progress', text }),
        });

        // 详情补全被打断（停止/熔断）时结果仍可用，但标记不完整
        if (outcome.incomplete && !req.signal.aborted) {
          send({ type: 'progress', text: '详情补全提前收手，榜单仍可用' });
        }

        const comparison = compareWithBase(
          outcome.books.map((b) => ({ title: b.title, author: b.author, link: b.link, votes: b.votes, words: b.words })),
          base
        );
        const books = comparison.items.map((b, i) => ({ ...outcome.books[i], rank: b.rank, prevRank: b.prevRank, isNew: b.isNew }));

        send({ type: 'listed', books, dropped: comparison.dropped, compared: comparison.compared, baseAt: base ? new Date(base.takenAt).toISOString() : null });

        const fetchedAt = new Date();
        saveSnapshot({
          userId: u.id,
          listKey,
          platform: rule.name,
          listName: list.name,
          paramLabels,
          url: outcome.listUrl,
          books,
          dropped: comparison.dropped,
          incomplete: outcome.incomplete,
        });
        send({ type: 'done', books, fetchedAt: fetchedAt.toISOString(), listKey, cached: false });
      } catch (e) {
        const err = e instanceof RankScanError ? e : new RankScanError('INTERNAL_ERROR', String((e as Error)?.message || '抓取失败'), true);
        send({ type: 'error', code: err.code, error: err.message, retryable: err.retryable });
      } finally {
        if (!closed) {
          closed = true;
          try {
            controller.close();
          } catch {
            // 已被客户端断开
          }
        }
      }
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    },
  });
}
