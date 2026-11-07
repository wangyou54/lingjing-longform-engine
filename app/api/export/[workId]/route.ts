import { NextRequest } from 'next/server';
import { canAccessWork, getCurrentUser } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { buildDocx } from '@/lib/export/docx';
import { buildChapterZip } from '@/lib/export/chapter-zip';
import { buildEpub } from '@/lib/export/epub';
import { buildPdf } from '@/lib/export/pdf';
import { partLabel, platformLimit, splitByParagraphs } from '@/lib/export/chapter-split';
import { logActivity } from '@/lib/activity';
import type { Chapter, Volume, Work } from '@/lib/types';

export const runtime = 'nodejs';

export async function GET(req: NextRequest, { params }: { params: Promise<{ workId: string }> }) {
  const user = await getCurrentUser();
  if (!user) return new Response('请先登录', { status: 401 });
  const { workId } = await params;
  const db = getDb();
  const work = db.prepare(`SELECT * FROM works WHERE id = ?`).get(Number(workId)) as Work | undefined;
  if (!work || !canAccessWork(work.id, user)) {
    return new Response('无权导出该作品', { status: 403 });
  }
  const requested = req.nextUrl.searchParams.get('format');
  const format =
    requested === 'md' || requested === 'docx' || requested === 'split' || requested === 'epub' || requested === 'pdf'
      ? requested
      : 'txt';
  const volumes = db.prepare(`SELECT * FROM volumes WHERE work_id = ? ORDER BY idx`).all(work.id) as Volume[];
  const chapters = db.prepare(`SELECT * FROM chapters WHERE work_id = ? ORDER BY idx`).all(work.id) as Chapter[];
  const chapterCount = chapters.filter((c) => c.final || c.draft).length;
  const owner = db.prepare(`SELECT name FROM users WHERE id = ?`).get(work.user_id) as { name: string } | undefined;
  // 默认按作品目标平台的单章上限切分超长章节；platform=none 可关闭
  const platformParam = req.nextUrl.searchParams.get('platform');
  const limit = platformParam === 'none' ? 0 : platformLimit(platformParam || work.platform);

  const logExport = (label: string) =>
    logActivity(work.id, user.id, 'export', `导出《${work.title}》${label}`, { format: label, chapterCount });

  if (format === 'epub') {
    const buffer = buildEpub(work, owner?.name || user.name, chapters);
    logExport('EPUB');
    return new Response(new Uint8Array(buffer), {
      headers: {
        'Content-Type': 'application/epub+zip',
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(`${work.title}.epub`)}`,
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
          'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(`${work.title}.pdf`)}`,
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
    const filename = format === 'docx' ? `${work.title}.docx` : `${work.title}_分章.zip`;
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
  const filename = `${work.title}_${format === 'md' ? 'markdown' : 'txt'}.${format === 'md' ? 'md' : 'txt'}`;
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
