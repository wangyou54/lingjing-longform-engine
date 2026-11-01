import fs from 'node:fs';
import path from 'node:path';
import { getDb } from '../db';
import { generate, generateImage } from './gateway';
import type { User, Work } from '../types';

const COVER_DIR = path.join(process.cwd(), 'data', 'covers');

/** 小说封面比例 2:3（1024×1536），主流图像模型里唯一的竖版尺寸 */
export const COVER_SIZE = '1024x1536';

export const GENRE_HINT: Record<string, string> = {
  都市: '现代都市，霓虹与雨夜，冷色调，写实电影感',
  玄幻: '东方玄幻，云海仙山，金红主色，恢弘史诗感',
  仙侠: '东方仙侠，青绿山水，雾气与剑光，清冷出尘',
  悬疑: '悬疑惊悚，低调打光，大面积阴影，克制的冷灰',
  科幻: '未来科幻，金属与冷蓝光，几何结构，硬核质感',
  言情: '情感氛围，暖光与浅景深，细腻柔和',
  历史: '历史正剧，厚重布景，暖褐与铜色，油画质感',
};

function genreHint(genre: string): string {
  const key = Object.keys(GENRE_HINT).find((k) => genre.includes(k));
  return key ? GENRE_HINT[key] : '贴合题材的视觉风格，构图讲究，光影克制';
}

/**
 * 第一步：让对话模型根据作品内容写一段可直接用于绘图的画面描述。
 * 不把书名、简介原样丢给图像模型——图像模型对文字理解有限，需要转成视觉语言。
 */
export async function generateCoverPrompt(user: User, workId: number, extra = '') {
  const db = getDb();
  const work = db.prepare(`SELECT * FROM works WHERE id = ?`).get(workId) as Work | undefined;
  if (!work) throw new Error('作品不存在');

  const leads = db
    .prepare(`SELECT name, tier, profile FROM characters WHERE work_id = ? ORDER BY CASE tier WHEN 'lead' THEN 0 WHEN 'support' THEN 1 ELSE 2 END, id LIMIT 4`)
    .all(workId) as { name: string; tier: string; profile: string }[];

  const leadText = leads.length
    ? leads
        .map((c) => {
          let outer = '';
          let inner = '';
          try {
            const p = JSON.parse(c.profile || '{}');
            outer = p.outer || '';
            inner = p.inner || '';
          } catch {
            /* 档案不是 JSON 就跳过细节 */
          }
          return `- ${c.name}${c.tier === 'lead' ? '（主角）' : ''}${outer ? `：${outer}` : ''}${inner ? `｜${inner}` : ''}`;
        })
        .join('\n')
    : '（暂无人物卡，按题材自行想象一个主视觉人物）';

  const prompt = `你是中文小说的封面美术指导。请为下面这部作品写一段可直接喂给 AI 绘图的画面描述。

【作品】《${work.title}》｜题材：${work.genre}｜视角：${work.pov}｜文风：${work.tone}
【梗概】${(work.synopsis || '（暂无梗概）').slice(0, 400)}
【主要人物】
${leadText}
【题材视觉基调】${genreHint(work.genre)}
${extra ? `【作者补充要求】${extra}` : ''}

【硬要求】
1. 只描述画面本身：主体、人物姿态与服饰、环境、光线、色调、画风、镜头感。不要写书名、不要写任何文字元素、不要出现"封面""插画""海报"这些词。
2. 竖版构图：视觉主体偏中下或居中，画面上方留出约 1/4 的空白用于后期加书名。
3. 与题材和文风严格匹配，不要混搭（例如悬疑不要出现明亮暖阳）。
4. 150—220 字，中文，具体到"能照着画出来"的程度；避免"气氛很好""很有感觉"这类空话。
5. 只输出画面描述正文，不要标题、不要分点、不要解释。`;

  const result = await generate({
    taskKey: 'cover_prompt',
    prompt,
    user,
    module: '封面',
    workId,
    expectedOutputTokens: 400,
    maxTokens: 900,
    useCache: false,
  });

  return {
    promptText: result.content.trim(),
    cost: result.cost,
    model: result.modelLabel,
  };
}

/** 把图片写到 data/covers/，返回可访问的相对地址 */
export function saveCoverFile(workId: number, buffer: Buffer, mime: string): string {
  fs.mkdirSync(COVER_DIR, { recursive: true });
  const ext = mime.includes('jpeg') || mime.includes('jpg') ? 'jpg' : mime.includes('webp') ? 'webp' : 'png';
  const name = `${workId}-${Date.now()}.${ext}`;
  fs.writeFileSync(path.join(COVER_DIR, name), buffer);
  return `/api/covers/${name}`;
}

/** 删掉旧封面文件，避免 data/covers 里堆垃圾（同一作品多次重生成） */
export function removeCoverFile(url: string | null | undefined) {
  if (!url || !url.startsWith('/api/covers/')) return;
  const name = path.basename(url);
  if (!/^[\w.-]+$/.test(name)) return;
  try {
    fs.unlinkSync(path.join(COVER_DIR, name));
  } catch {
    /* 文件可能已不存在，忽略 */
  }
}

/** 第二步：用图像模型出图，成功后写入 works.cover_url */
export async function generateCoverImage(
  user: User,
  workId: number,
  promptText: string,
  opts: { size?: string; modelId?: number | null } = {}
) {
  const db = getDb();
  const work = db.prepare(`SELECT cover_url FROM works WHERE id = ?`).get(workId) as { cover_url: string | null } | undefined;
  if (!work) throw new Error('作品不存在');

  const result = await generateImage(user, {
    prompt: promptText,
    size: opts.size || COVER_SIZE,
    modelId: opts.modelId ?? null,
    taskKey: 'cover_image',
    workId,
    module: '封面',
    note: 'AI 生成封面',
  });

  const url = saveCoverFile(workId, result.buffer, result.mime);
  removeCoverFile(work.cover_url);
  db.prepare(`UPDATE works SET cover_url = ?, updated_at = datetime('now','localtime') WHERE id = ?`).run(url, workId);

  return { url, cost: result.cost, model: result.model };
}
