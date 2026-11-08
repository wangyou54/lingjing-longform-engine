import { NextRequest } from 'next/server';
import { canAccessWork, getCurrentUser } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { buildDocx } from '@/lib/export/docx';
import { buildChapterZip } from '@/lib/export/chapter-zip';
import { buildEpub } from '@/lib/export/epub';
import { buildPdf } from '@/lib/export/pdf';
import { partLabel, platformLimit, splitByParagraphs } from '@/lib/export/chapter-split';
import { convertScript, type ScriptMode } from '@/lib/export/script';
import { buildCommentsMarkdown, type CommentExportRow } from '@/lib/export/comments';
import { logActivity } from '@/lib/activity';
import type { Chapter, Volume, Work } from '@/lib/types';

export const runtime = 'nodejs';

export async function GET(req: NextRequest, { params }: { params: Promise<{ workId: string }> }) {
  const user = await getCurrentUser();
  if (!user) return new Response('请先登录', { status: 401 });
  const { workId } = await params;
  const db = getDb();
  let work = db.prepare(`SELECT * FROM works WHERE id = ?`).get(Number(workId)) as Work | undefined;
  if (!work || !canAccessWork(work.id, user)) {
    return new Response('无权导出该作品', { status: 403 });
  }
  const requested = req.nextUrl.searchParams.get('format');
  const format =
    requested === 'md' ||
    requested === 'docx' ||
    requested === 'split' ||
    requested === 'epub' ||
    requested === 'pdf' ||
    requested === 'comments'
      ? requested
      : 'txt';
  let volumes = db.prepare(`SELECT * FROM volumes WHERE work_id = ? ORDER BY idx`).all(work.id) as Volume[];
  let chapters = db.prepare(`SELECT * FROM chapters WHERE work_id = ? ORDER BY idx`).all(work.id) as Chapter[];

  // 按卷导出：volume=<id> 只取该卷章节；分章 ZIP / 合稿 / EPUB 等共用同一批数据与打包逻辑
  const volumeParam = req.nextUrl.searchParams.get('volume');
  const volumeId = volumeParam && volumeParam !== 'all' ? Number(volumeParam) : 0;
  if (volumeId) {
    const picked = volumes.find((v) => v.id === volumeId);
    if (!picked) return new Response('分卷不存在或不属于该作品', { status: 404 });
    volumes = [picked];
    chapters = chapters.filter((c) => c.volume_id === picked.id);
  }
  const volumeTag = volumeId ? `_${volumes[0].title}` : '';
  const chapterCount = chapters.filter((c) => c.final || c.draft).length;
  const owner = db.prepare(`SELECT name FROM users WHERE id = ?`).get(work.user_id) as { name: string } | undefined;

  // 繁简转换：作用于作品信息、卷名、章节标题与正文（批注走单独的 format=comments）
  const scriptRaw = req.nextUrl.searchParams.get('script');
  const script: ScriptMode = scriptRaw === 'simplified' || scriptRaw === 'traditional' ? scriptRaw : 'original';
  if (script !== 'original') {
    work = {
      ...work,
      title: convertScript(work.title, script),
      genre: convertScript(work.genre, script),
      synopsis: convertScript(work.synopsis, script),
      pov: convertScript(work.pov, script),
      tone: convertScript(work.tone, script),
    };
    volumes = volumes.map((v) => ({ ...v, title: convertScript(v.title, script) }));
    chapters = chapters.map((c) => ({
      ...c,
      title: convertScript(c.title, script),
      draft: convertScript(c.draft, script),
      final: convertScript(c.final, script),
    }));
  }
  // 默认按作品目标平台的单章上限切分超长章节；platform=none 可关闭
  const platformParam = req.nextUrl.searchParams.get('platform');
  const limit = platformParam === 'none' ? 0 : platformLimit(platformParam || work.platform);

  const scopeNote = [
    volumeId ? `第 ${volumes[0].idx} 卷` : '',
    script === 'traditional' ? '繁体' : script === 'simplified' ? '简体' : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const logExport = (label: string) =>
    logActivity(work.id, user.id, 'export', `导出《${work.title}》${label}${scopeNote ? `（${scopeNote}）` : ''}`, {
      format: label,
      chapterCount,
      script,
      volume: volumeId || null,
    });

  if (format === 'epub') {
    const buffer = buildEpub(work, owner?.name || user.name, chapters);
    logExport('EPUB');
    return new Response(new Uint8Array(buffer), {
      headers: {
        'Content-Type': 'application/epub+zip',
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(`${work.title}${volumeTag}.epub`)}`,
        'Content-Length': String(buffer.length),
        'X-Chapter-Count': String(chapterCount),
      },
    });
  }

  if (format === 'pdf') {
    try {
      const buffer = await buildPdf(work, owner?.name || user.name, volumes, chapters);
      logExport('PDF');
      return new Response(new Uint8Array(buffer), {
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(`${work.title}${volumeTag}.pdf`)}`,
          'Content-Length': String(buffer.length),
          'X-Chapter-Count': String(chapterCount),
        },
      });
    } catch (e) {
      const message = e instanceof Error ? e.message : 'PDF 生成失败';
      // 错误信息里已带降级建议时不再重复追加
      const hint = /DOCX|EPUB/i.test(message) ? '' : '\n\n可改用 DOCX / EPUB / 分章 ZIP 导出。';
      return new Response(`${message}${hint}`, {
        status: 503,
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-PDF-Fallback': 'docx,epub,split',
        },
      });
    }
  }

  if (format === 'docx' || format === 'split') {
    const buffer = format === 'docx' ? buildDocx(work, volumes, chapters) : buildChapterZip(work, chapters, limit);
    const filename = format === 'docx' ? `${work.title}${volumeTag}.docx` : `${work.title}${volumeTag}_分章.zip`;
    logExport(format === 'docx' ? 'Word' : '分章 ZIP');
    return new Response(new Uint8Array(buffer), {
      headers: {
        'Content-Type':
          format === 'docx'
            ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
            : 'application/zip',
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
        'Content-Length': String(buffer.length),
        'X-Chapter-Count': String(chapterCount),
      },
    });
  }

  if (format === 'comments') {
    const rows = db
      .prepare(
        `SELECT cm.chapter_id, cm.parent_id, cm.paragraph_index, cm.quote, cm.content, cm.resolved, cm.created_at,
                COALESCE(u.name, '成员') AS author
         FROM comments cm LEFT JOIN users u ON u.id = cm.user_id
         WHERE cm.work_id = ? ORDER BY cm.chapter_id, cm.paragraph_index, cm.id`
      )
      .all(work.id) as CommentExportRow[];
    const text = buildCommentsMarkdown(work, chapters, rows, script);
    const filename = `${work.title}${volumeTag}_批注.md`;
    logExport('批注');
    return new Response(text, {
      headers: {
        'Content-Type': 'text/markdown; charset=utf-8',
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
        'X-Chapter-Count': String(chapterCount),
      },
    });
  }

  const lines: string[] = [];
  if (format === 'md') {
    lines.push(`# ${work.title}`, '', `> ${work.genre} · ${work.pov} · ${work.tone}`, '');
    if (work.synopsis) lines.push(work.synopsis, '');
  } else {
    lines.push(work.title, `${work.genre} · ${work.pov} · ${work.tone}`, '');
    if (work.synopsis) lines.push(work.synopsis, '');
    lines.push('─'.repeat(24), '');
  }
  const groups = volumes.map((volume) => ({
    title: volume.title,
    list: chapters.filter((c) => c.volume_id === volume.id),
  }));
  const knownVolumeIds = new Set(volumes.map((v) => v.id));
  const orphans = chapters.filter((c) => !knownVolumeIds.has(c.volume_id));
  if (orphans.length) groups.push({ title: '未分卷', list: orphans });

  for (const group of groups) {
    if (!group.list.length) continue;
    if (format === 'md') lines.push(`## ${group.title}`, '');
    else lines.push(`【${group.title}】`, '');
    for (const ch of group.list) {
      const content = (ch.final || ch.draft || '').trim();
      if (!content) continue;
      const parts = splitByParagraphs(content, limit);
      parts.forEach((part, index) => {
        const suffix = parts.length > 1 ? `（${partLabel(index, parts.length)}）` : '';
        if (format === 'md') lines.push(`### 第 ${ch.idx} 章 ${ch.title}${suffix}`, '');
        else lines.push(`第 ${ch.idx} 章 ${ch.title}${suffix}`, '');
        lines.push(part, '');
      });
    }
  }
  const text = lines.join('\n');
  const filename = `${work.title}${volumeTag}_${format === 'md' ? 'markdown' : 'txt'}.${format === 'md' ? 'md' : 'txt'}`;
  const body = format === 'txt' ? '\uFEFF' + text : text;
  logExport(format === 'md' ? 'Markdown' : 'TXT');
  return new Response(body, {
    headers: {
      'Content-Type': `text/${format === 'md' ? 'markdown' : 'plain'}; charset=utf-8`,
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
      'X-Chapter-Count': String(chapterCount),
    },
  });
}
