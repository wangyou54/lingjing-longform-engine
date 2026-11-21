import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { NextRequest } from 'next/server';
import { canAccessWork, getCurrentUser } from '@/lib/auth';
import { dataDir } from '@/lib/data-paths';

const COVER_DIR = path.join(dataDir(), 'covers');
const THUMB_DIR = path.join(COVER_DIR, '.thumbs');

/** 封面文件名固定由 saveCoverFile / saveCoverSvg 生成：`<workId>-<时间戳>.<ext>` */
const COVER_NAME = /^(\d+)-\d+\.(png|jpe?g|webp|svg)$/i;

/**
 * 缩略图只允许 9 种宽度，避免 `?w=` 任意取值把 .thumbs 撑爆；
 * 请求宽度就近归一到桶里，前端 24—642px 的展示尺寸都能命中。
 */
const WIDTH_BUCKETS = [48, 76, 152, 214, 320, 428, 640, 1024, 1536];

function nearestBucket(requested: number): number {
  return WIDTH_BUCKETS.reduce((best, w) => (Math.abs(w - requested) < Math.abs(best - requested) ? w : best), WIDTH_BUCKETS[0]);
}

const MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  svg: 'image/svg+xml',
};

/**
 * 封面图读取。
 * 封面存在 data/covers/（运行时目录，不在 public 里），只能通过这个路由访问；
 * 文件名必须过白名单，避免路径穿越。
 */
export async function GET(req: NextRequest, ctx: { params: Promise<{ file: string }> }) {
  const user = await getCurrentUser();
  if (!user) return new Response('未登录', { status: 401 });

  const { file } = await ctx.params;
  const name = path.basename(decodeURIComponent(file || ''));
  if (!/^[\w.-]+$/.test(name)) return new Response('非法文件名', { status: 400 });

  // 目录里只有作品封面，文件名即归属：不校验归属等于任意登录用户都能按名字读别人的封面
  const owner = COVER_NAME.exec(name);
  if (!owner) return new Response('封面不存在', { status: 404 });
  if (!canAccessWork(Number(owner[1]), user)) return new Response('无权访问该封面', { status: 403 });

  const ext = name.split('.').pop()?.toLowerCase() || '';
  const mime = MIME[ext];
  if (!mime) return new Response('不支持的格式', { status: 400 });

  const full = path.join(COVER_DIR, name);
  if (!full.startsWith(COVER_DIR)) return new Response('非法路径', { status: 400 });
  if (!fs.existsSync(full)) return new Response('封面不存在', { status: 404 });

  const cacheHeaders = {
    // 文件名带时间戳，内容不会变，可以长缓存；接口依赖登录态，标记 private 避免被共享缓存串给其他用户
    'Cache-Control': 'private, max-age=31536000, immutable',
  };

  // 按展示尺寸输出：?w=152 返回按 152px 宽等比缩放的 WebP，结果缓存在 data/covers/.thumbs，避免把 1024px 原图塞进 76px 卡片
  const requested = Number(req.nextUrl.searchParams.get('w') || 0);
  if (Number.isFinite(requested) && requested >= 16 && requested <= 1536) {
    const w = nearestBucket(requested);
    const base = name.replace(/\.[^.]+$/, '');
    const thumbPath = path.join(THUMB_DIR, `${base}-w${w}.webp`);
    try {
      if (!fs.existsSync(thumbPath)) {
        fs.mkdirSync(THUMB_DIR, { recursive: true });
        const tmpPath = `${thumbPath}.${process.pid}.tmp`;
        await sharp(full)
          .resize({ width: w, withoutEnlargement: true })
          .webp({ quality: 82 })
          .toFile(tmpPath);
        fs.renameSync(tmpPath, thumbPath);
      }
      const thumb = fs.readFileSync(thumbPath);
      return new Response(new Uint8Array(thumb), {
        headers: { 'Content-Type': 'image/webp', ...cacheHeaders },
      });
    } catch {
      // 缩略图失败时退回原图，保证封面始终可见
    }
  }

  const buf = fs.readFileSync(full);
  return new Response(new Uint8Array(buf), {
    headers: {
      'Content-Type': mime,
      // SVG 是服务端合成的静态封面，禁止脚本与外链，避免被当成可执行文档
      ...(ext === 'svg'
        ? { 'Content-Security-Policy': "default-src 'none'; img-src data:; style-src 'unsafe-inline'" }
        : {}),
      ...cacheHeaders,
    },
  });
}
