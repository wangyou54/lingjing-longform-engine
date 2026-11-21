import fs from 'node:fs';
import path from 'node:path';
import { getDb } from '../db';
import { getPromptTemplate, renderTemplate } from '../memory';
import { generate, generateImage } from './gateway';
import type { User, Work } from '../types';
import {
  COVER_SIZE,
  COVER_SIZES,
  COVER_STYLES,
  coverStyleHint,
  coverStyleLabel,
} from '../cover-constants';
import {
  buildCoverTitleSvg,
  composeCoverPrompt,
  coverSizeValue,
  coverTitleRule,
  normalizeCoverFields,
  type CoverPromptFields,
  type CoverTitleMode,
  type CoverTitlePosition,
} from '../cover-art';
import { strictJSON } from './prep';
import { dataDir } from '../data-paths';
import { archiveCoverVersion } from '../cover-versions';

export { COVER_SIZE, COVER_SIZES, COVER_STYLES, coverStyleHint, coverStyleLabel };

const COVER_DIR = path.join(dataDir(), 'covers');

/** 校验图片真实类型：不信任前端给的 MIME，按文件头判断 */
export function sniffImageMime(buffer: Buffer): string | null {
  if (buffer.length < 12) return null;
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return 'image/png';
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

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

/** 收集能让文本模型「读懂这本书」的材料：梗概、卷纲、人物、硬规则、前几章正文与已确认摘要 */
function coverContext(workId: number, work: Work): Record<string, string> {
  const db = getDb();
  const mainline = db
    .prepare(`SELECT motivation, obstacle, goal, cost, growth FROM mainlines WHERE work_id = ?`)
    .get(workId) as { motivation: string; obstacle: string; goal: string; cost: string; growth: string } | undefined;
  const volumes = db
    .prepare(`SELECT title, core_conflict, end_state, hook FROM volumes WHERE work_id = ? ORDER BY idx LIMIT 3`)
    .all(workId) as { title: string; core_conflict: string; end_state: string; hook: string }[];
  const characters = db
    .prepare(
      `SELECT name, tier, profile FROM characters WHERE work_id = ?
       ORDER BY CASE tier WHEN 'lead' THEN 0 WHEN 'support' THEN 1 ELSE 2 END, id LIMIT 4`
    )
    .all(workId) as { name: string; tier: string; profile: string }[];
  const rules = db
    .prepare(`SELECT category, content FROM world_rules WHERE work_id = ? AND rule_type = 'fixed' ORDER BY id LIMIT 6`)
    .all(workId) as { category: string; content: string }[];
  const chapters = db
    .prepare(`SELECT idx, title, draft, final FROM chapters WHERE work_id = ? ORDER BY idx LIMIT 3`)
    .all(workId) as { idx: number; title: string; draft: string | null; final: string | null }[];
  const summaries = db
    .prepare(
      `SELECT c.idx, s.core_event FROM summaries s JOIN chapters c ON c.id = s.chapter_id
       WHERE s.work_id = ? AND s.confirmed = 1 ORDER BY c.idx LIMIT 6`
    )
    .all(workId) as { idx: number; core_event: string }[];

  const characterText =
    characters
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
      .join('\n') || '（暂无人物卡，按题材自行想象主视觉人物）';

  const volumeText =
    volumes
      .map((v) => `- ${v.title}｜核心冲突：${v.core_conflict || '—'}｜收束：${v.end_state || '—'}｜钩子：${v.hook || '—'}`)
      .join('\n') || '（暂无卷纲）';

  const chapterText =
    chapters
      .map((c) => {
        const body = (c.final || c.draft || '').replace(/\s+/g, ' ').trim().slice(0, 260);
        return `- 第 ${c.idx} 章《${c.title}》${body ? `：${body}` : ''}`;
      })
      .join('\n') || '（暂无正文）';

  const summaryText = summaries.map((s) => `- 第 ${s.idx} 章：${s.core_event}`).join('\n') || '（暂无已确认摘要）';

  const plan = mainline
    ? `动机：${mainline.motivation || '—'}｜阻碍：${mainline.obstacle || '—'}｜目标：${mainline.goal || '—'}｜代价：${mainline.cost || '—'}｜成长：${mainline.growth || '—'}`
    : '（暂无主线设定）';

  return {
    synopsis: (work.synopsis || '（暂无梗概）').slice(0, 600),
    plan,
    volumes: volumeText,
    characters: characterText,
    rules: rules.map((r) => `- ${r.category}：${r.content}`).join('\n') || '（暂无硬规则）',
    chapters: chapterText,
    summaries: summaryText,
    genre_hint: genreHint(work.genre),
  };
}

export interface CoverPromptResult {
  fields: CoverPromptFields;
  title: string;
  promptText: string;
  cost: number;
  model: string;
}

/**
 * 第一步：文本模型先读懂作品（梗概、卷纲、人物、硬规则、前几章、已确认摘要），
 * 产出结构化绘图提示词。JSON 校验失败会抛错并触发网关全额退款；
 * 校验通过后书名以作品名为准，避免模型写错或漏写。
 */
export async function generateCoverPrompt(
  user: User,
  workId: number,
  opts: {
    extra?: string;
    style?: string;
    modelId?: number | null;
    titleMode?: CoverTitleMode;
    titlePosition?: CoverTitlePosition;
  } = {}
): Promise<CoverPromptResult> {
  const db = getDb();
  const work = db.prepare(`SELECT * FROM works WHERE id = ?`).get(workId) as Work | undefined;
  if (!work) throw new Error('作品不存在');

  const style = opts.style || COVER_STYLES[0].value;
  const mode: CoverTitleMode = opts.titleMode === 'ai' ? 'ai' : 'overlay';
  const position: CoverTitlePosition = opts.titlePosition === 'bottom' ? 'bottom' : 'top';
  const ctx = coverContext(workId, work);
  const tpl = getPromptTemplate('cover_prompt');
  const prompt = renderTemplate(tpl.content, {
    ...ctx,
    work: `《${work.title}》｜题材：${work.genre}｜视角：${work.pov}｜文风：${work.tone}`,
    style_hint: coverStyleHint(style),
    title_rule: coverTitleRule(work.title, mode, position),
    extra: (opts.extra || '').trim().slice(0, 200) || '（无）',
  });

  const validate = (content: string) => {
    const parsed = strictJSON<{
      title?: string;
      subject?: string;
      scene?: string;
      composition?: string;
      lighting?: string;
      palette?: string;
      style?: string;
      negative?: string;
    }>(content);
    const fields = normalizeCoverFields(parsed);
    if (!fields.subject.trim() || !fields.scene.trim()) {
      throw new Error('提示词缺少主体或场景，无法用于绘图');
    }
    return { ...fields, title: work.title };
  };

  const result = await generate({
    taskKey: 'cover_prompt',
    prompt,
    user,
    modelId: opts.modelId ?? null,
    module: '封面',
    workId,
    expectedOutputTokens: 700,
    maxTokens: 1600,
    useCache: false,
    validate,
  });

  const fields = result.parsed as CoverPromptFields;
  return {
    fields,
    title: work.title,
    promptText: composeCoverPrompt(fields, work.title, mode, position),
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

/** 书名叠加后的封面是 SVG（位图以 data URI 内嵌），同样放 data/covers 下 */
export function saveCoverSvg(workId: number, svg: string): string {
  fs.mkdirSync(COVER_DIR, { recursive: true });
  const name = `${workId}-${Date.now()}.svg`;
  fs.writeFileSync(path.join(COVER_DIR, name), svg, 'utf8');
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
  opts: { size?: string; tier?: string; modelId?: number | null } = {}
) {
  const db = getDb();
  const work = db.prepare(`SELECT cover_url FROM works WHERE id = ?`).get(workId) as { cover_url: string | null } | undefined;
  if (!work) throw new Error('作品不存在');

  const result = await generateImage(user, {
    prompt: promptText,
    size: opts.size || COVER_SIZE,
    tier: opts.tier,
    modelId: opts.modelId ?? null,
    taskKey: 'cover_image',
    workId,
    module: '封面',
    note: 'AI 生成封面',
  });

  const url = saveCoverFile(workId, result.buffer, result.mime);
  archiveCoverVersion(workId, work.cover_url, 'AI 生成前封面');
  db.prepare(`UPDATE works SET cover_url = ?, updated_at = datetime('now','localtime') WHERE id = ?`).run(url, workId);

  return { url, cost: result.cost, model: result.model };
}

/** 服务端合成：位图 + 书名，写入 .svg 并更新作品封面 */
export function coverSvgForBuffer(buffer: Buffer, mime: string, title: string, size: string, position: CoverTitlePosition) {
  const { width, height } = coverSizeValue(size);
  return buildCoverTitleSvg({
    dataUrl: `data:${mime};base64,${buffer.toString('base64')}`,
    title,
    width,
    height,
    position,
  });
}
