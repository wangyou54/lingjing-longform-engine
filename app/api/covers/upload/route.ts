import { NextRequest } from 'next/server';
import { getCurrentUser, workRoleFor } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { removeCoverFile, saveCoverFile } from '@/lib/ai/cover';

const MAX_UPLOAD = 6 * 1024 * 1024;
const ALLOWED = ['image/png', 'image/jpeg', 'image/webp'];

/** 本地上传封面：存到 data/covers，并替换 works.cover_url */
export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ ok: false, error: '请先登录' }, { status: 401 });

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return Response.json({ ok: false, error: '请求格式错误' }, { status: 400 });
  }

  const workId = Number(form.get('workId'));
  if (!workId) return Response.json({ ok: false, error: '缺少作品 ID' }, { status: 400 });

  const role = workRoleFor(workId, user);
  if (!role) return Response.json({ ok: false, error: '无权访问该作品' }, { status: 403 });
  if (role !== 'owner' && role !== 'editor')
    return Response.json({ ok: false, error: role === 'reviewer' ? '审阅成员不能修改封面' : '只读成员不能修改封面' }, { status: 403 });

  const file = form.get('file');
  if (!(file instanceof File)) return Response.json({ ok: false, error: '没有收到图片' }, { status: 400 });
  if (!ALLOWED.includes(file.type)) {
    return Response.json({ ok: false, error: '只支持 PNG / JPEG / WebP' }, { status: 400 });
  }
  if (file.size > MAX_UPLOAD) {
    return Response.json({ ok: false, error: `图片超过 ${MAX_UPLOAD / 1024 / 1024}MB 上限` }, { status: 400 });
  }

  const db = getDb();
  const work = db.prepare(`SELECT cover_url FROM works WHERE id = ?`).get(workId) as { cover_url: string | null } | undefined;
  if (!work) return Response.json({ ok: false, error: '作品不存在' }, { status: 404 });

  const buffer = Buffer.from(await file.arrayBuffer());
  const url = saveCoverFile(workId, buffer, file.type);
  removeCoverFile(work.cover_url);
  db.prepare(`UPDATE works SET cover_url = ?, updated_at = datetime('now','localtime') WHERE id = ?`).run(url, workId);

  return Response.json({ ok: true, url });
}
