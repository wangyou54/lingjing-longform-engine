import { readFormLimited, BodyTooLargeError } from '@/lib/http-body';
import { NextRequest } from 'next/server';
import { revalidatePath } from 'next/cache';
import sharp from 'sharp';
import { getCurrentUser, workRoleFor } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { saveCoverFile } from '@/lib/ai/cover';
import { archiveCoverVersion } from '@/lib/cover-versions';

const MAX_UPLOAD = 6 * 1024 * 1024;
const ALLOWED = ['image/png', 'image/jpeg', 'image/webp'];
// 站内最大展示位是移动端封面大图 214×300 CSS px，2x 屏需要 428×600 的真实像素
const MIN_WIDTH = 428;
const MIN_HEIGHT = 600;

/** 本地上传封面：存到 data/covers，并替换 works.cover_url */
export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ ok: false, error: '请先登录' }, { status: 401 });

  let form: FormData;
  try {
    form = await readFormLimited(req, MAX_UPLOAD + 1024 * 1024);
  } catch (e) {
    if (e instanceof BodyTooLargeError) return Response.json({ ok: false, error: '上传内容过大' }, { status: 413 });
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

  // 原图原样落盘，不做压缩；但低于 2x 展示所需像素的图在卡片/大图上必然发虚，直接拦下并给出可用尺寸
  let width = 0;
  let height = 0;
  let format = '';
  try {
    const meta = await sharp(buffer).metadata();
    width = meta.width ?? 0;
    height = meta.height ?? 0;
    format = meta.format ?? '';
  } catch {
    return Response.json({ ok: false, error: '图片文件已损坏或无法识别' }, { status: 400 });
  }
  const expectedFormat = file.type === 'image/jpeg' ? 'jpeg' : file.type.split('/')[1];
  if (format !== expectedFormat) {
    return Response.json({ ok: false, error: '图片内容与文件格式不一致，请重新导出后再上传' }, { status: 400 });
  }
  if (width < MIN_WIDTH || height < MIN_HEIGHT) {
    return Response.json(
      { ok: false, error: `图片分辨率 ${width}×${height} 太低，显示会发虚；封面至少需要 ${MIN_WIDTH}×${MIN_HEIGHT}（建议 1024×1536）` },
      { status: 400 }
    );
  }

  const url = saveCoverFile(workId, buffer, file.type);
  archiveCoverVersion(workId, work.cover_url, '上传前封面');
  db.prepare(`UPDATE works SET cover_url = ?, updated_at = datetime('now','localtime') WHERE id = ?`).run(url, workId);
  // 与 AI 生成封面保持一致：让工作台作品卡片与详情页的服务端缓存同时失效
  revalidatePath('/app');
  revalidatePath(`/app/works/${workId}`);

  return Response.json({ ok: true, url });
}
