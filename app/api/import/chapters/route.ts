import { readFormLimited, BodyTooLargeError } from '@/lib/http-body';
import { NextRequest } from 'next/server';
import { revalidatePath } from 'next/cache';
import { canEditWork, getCurrentUser } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { extractImportText } from '@/lib/import/extract';
import { normalizePattern, parseChapters } from '@/lib/import/chapter-split';
import { logActivity } from '@/lib/activity';
import { countWords } from '@/lib/utils';
import type { User, Volume } from '@/lib/types';

export const runtime = 'nodejs';

const MAX_FILE_BYTES = 8 * 1024 * 1024;
const patternKey = (workId: number) => `chapter_split_pattern:${workId}`;

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

function fail(message: string, status = 400) {
  return json({ ok: false, error: message }, status);
}

export async function POST(req: NextRequest) {
  const user: User | null = await getCurrentUser();
  if (!user) return fail('请先登录', 401);

  let form: FormData;
  try {
    form = await readFormLimited(req, MAX_FILE_BYTES + 1024 * 1024);
  } catch (e) {
    if (e instanceof BodyTooLargeError) return fail('上传内容过大', 413);
    return fail('上传内容无法解析，请重试');
  }

  const workId = Number(form.get('workId'));
  if (!Number.isFinite(workId) || !canEditWork(workId, user)) return fail('无权导入该作品', 403);

  const mode = String(form.get('mode') || 'preview');
  const file = form.get('file');
  if (!file || typeof file === 'string') return fail('请选择要导入的文件');
  if (file.size > MAX_FILE_BYTES) return fail('文件超过 8MB，请先拆分后再导入', 413);

  const db = getDb();
  const savedPattern = (db.prepare(`SELECT v FROM meta WHERE k = ?`).get(patternKey(workId)) as { v: string } | undefined)?.v;
  const rawPattern = String(form.get('pattern') || '').trim();
  const pattern = rawPattern || savedPattern || '';

  let text: string;
  try {
    text = extractImportText(file.name, Buffer.from(await file.arrayBuffer()));
  } catch (e) {
    return fail(e instanceof Error ? e.message : '文件解析失败');
  }

  let parsed;
  try {
    parsed = parseChapters(text, normalizePattern(pattern));
  } catch (e) {
    return fail(e instanceof Error ? e.message : '无法按章节标题切分');
  }

  if (mode === 'preview') {
    return json({
      ok: true,
      pattern: parsed.pattern,
      savedPattern: savedPattern || '',
      ignoredChars: parsed.ignoredChars,
      totalWords: parsed.chapters.reduce((sum, c) => sum + c.words, 0),
      fileName: file.name,
      chapters: parsed.chapters.map((ch, index) => ({
        index,
        title: ch.title,
        words: ch.words,
        excerpt: ch.content.replace(/\s+/g, ' ').slice(0, 60),
      })),
    });
  }

  if (mode !== 'commit') return fail('未知操作');

  const volumeId = Number(form.get('volumeId'));
  const volume = db.prepare(`SELECT * FROM volumes WHERE id = ? AND work_id = ?`).get(volumeId, workId) as Volume | undefined;
  if (!volume) return fail('目标分卷不存在，请重新选择');

  const rawIndices = String(form.get('indices') || '');
  const wanted = new Set(
    rawIndices
      .split(',')
      .map((v) => Number(v.trim()))
      .filter((v) => Number.isInteger(v) && v >= 0 && v < parsed.chapters.length)
  );
  const picked = parsed.chapters.filter((_, index) => wanted.has(index));
  if (!picked.length) return fail('请至少勾选一个章节');

  const shouldSavePattern = String(form.get('savePattern') || '') === '1';
  const maxRow = db.prepare(`SELECT MAX(idx) AS m FROM chapters WHERE work_id = ?`).get(workId) as { m: number | null };
  let idx = (maxRow.m ?? 0) + 1;
  const insert = db.prepare(
    `INSERT INTO chapters (work_id, volume_id, idx, title, draft, word_count, status, task_type, rhythm, hook_type)
     VALUES (?, ?, ?, ?, ?, ?, ?, '推进', '推进', '悬念')`
  );
  const createdIds: number[] = [];
  db.transaction(() => {
    for (const ch of picked) {
      const id = Number(
        insert.run(
          workId,
          volume.id,
          idx++,
          ch.title.slice(0, 120),
          ch.content,
          ch.words || countWords(ch.content),
          ch.content ? 'draft' : 'empty'
        ).lastInsertRowid
      );
      createdIds.push(id);
    }
    if (shouldSavePattern && rawPattern) {
      db.prepare(`INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v`).run(patternKey(workId), rawPattern);
    }
    db.prepare(`UPDATE works SET updated_at = datetime('now','localtime') WHERE id = ?`).run(workId);
  })();

  logActivity(workId, user.id, 'chapter_import', `从 ${file.name} 导入 ${picked.length} 章到「${volume.title}」`, {
    file: file.name,
    volumeId: volume.id,
    chapterIds: createdIds,
    pattern: parsed.pattern,
  });
  revalidatePath(`/app/works/${workId}`);
  revalidatePath('/app');

  return json({ ok: true, created: createdIds.length, firstIdx: idx - picked.length, lastIdx: idx - 1 });
}
