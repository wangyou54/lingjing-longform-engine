import { NextRequest } from 'next/server';
import { getDb } from '@/lib/db';
import { getCurrentUser } from '@/lib/auth';
import { buildSkillPackage, parseFrontmatter, readZip, slugify } from '@/lib/skill-package';

export const maxDuration = 60;

const MAX_UPLOAD = 4 * 1024 * 1024;
const MAX_FILE_PREVIEW = 60 * 1024;
const MAX_TOTAL_PREVIEW = 2 * 1024 * 1024;

/**
 * 上传技能包（zip）。
 * 只解析元数据与 SKILL.md，参考资料按需保留文本内容供详情页预览，
 * 图片只记大小不存内容——避免一个技能包把数据库撑大。
 */
export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ ok: false, error: '请先登录' }, { status: 401 });

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return Response.json({ ok: false, error: '请求格式错误' }, { status: 400 });
  }

  const file = form.get('file');
  if (!(file instanceof File)) return Response.json({ ok: false, error: '没有收到文件' }, { status: 400 });
  if (file.size > MAX_UPLOAD) {
    return Response.json({ ok: false, error: `压缩包超过 ${MAX_UPLOAD / 1024 / 1024}MB 上限` }, { status: 400 });
  }

  let pkg;
  try {
    const buf = Buffer.from(await file.arrayBuffer());
    pkg = buildSkillPackage(readZip(buf));
  } catch (e) {
    return Response.json({ ok: false, error: e instanceof Error ? e.message : '解析失败' }, { status: 400 });
  }

  const fm = parseFrontmatter(pkg.skillMd);
  // name 缺失时退回压缩包文件名，去掉版本号与扩展名
  const fallbackName = file.name.replace(/\.zip$/i, '').replace(/[-_]\d+(\.\d+)*$/, '');
  const name = (fm.name || fallbackName || '未命名技能').slice(0, 60);
  const description = (fm.description || '').slice(0, 600);

  const db = getDb();
  // key 冲突时加后缀，保证同一份技能可以重复导入而不会互相覆盖
  let key = slugify(name);
  let n = 1;
  while (db.prepare(`SELECT 1 FROM skills WHERE key = ?`).get(key)) {
    n += 1;
    key = `${slugify(name)}-${n}`;
    if (n > 50) return Response.json({ ok: false, error: '同名技能过多，请改名后重试' }, { status: 400 });
  }

  let budget = MAX_TOTAL_PREVIEW;
  const files = pkg.files.map((f) => {
    const item: { path: string; size: number; content?: string } = {
      path: f.path.startsWith(pkg.rootPrefix) ? f.path.slice(pkg.rootPrefix.length) : f.path,
      size: f.size,
    };
    if (f.content && budget > 0) {
      const slice = f.content.slice(0, Math.min(MAX_FILE_PREVIEW, budget));
      item.content = slice;
      budget -= slice.length;
    }
    return item;
  });

  const totalBytes = pkg.totalBytes;
  // 先审后发：普通用户上传进待审队列，管理员自己传的直接发布
  const isAdmin = user.role === 'admin';
  const status = isAdmin ? 'published' : 'pending';
  db.prepare(
    `INSERT INTO skills (key, name, version, description, category, tags, author_name, source, owner_id,
                         content, files, file_count, total_bytes, status)
     VALUES (?, ?, ?, ?, '写作方法', '[]', ?, 'upload', ?, ?, ?, ?, ?, ?)`
  ).run(
    key,
    name,
    (fm.version || '1.0.0').slice(0, 20),
    description,
    user.name || '匿名作者',
    user.id,
    pkg.skillMd,
    JSON.stringify(files),
    files.length,
    totalBytes,
    status
  );

  return Response.json({
    ok: true,
    key,
    name,
    fileCount: files.length,
    totalBytes,
    status,
    hasSkillMd: true,
  });
}
