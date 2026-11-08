/**
 * 封面提示词拼装与书名叠加（纯字符串，无 Node 依赖，客户端与服务端共用）。
 *
 * 书名叠加采用 SVG 合成：位图以 data URI 内嵌，书名用系统衬线中文字体排版。
 * 这样不需要引入任何图像/字体依赖，浏览器渲染中文稳定，服务端落盘也只是一段文本。
 */

export type CoverTitleMode = 'ai' | 'overlay';
export type CoverTitlePosition = 'top' | 'bottom';

export const COVER_TITLE_MODES: { value: CoverTitleMode; label: string; hint: string }[] = [
  {
    value: 'overlay',
    label: '生成后叠加书名',
    hint: '先出无字画面，再由服务端把中文书名叠上去，书名一定清晰可读',
  },
  {
    value: 'ai',
    label: 'AI 直接生成书名',
    hint: '把书名写进提示词交给图像模型，构图更融合，但中文可能写错或变形',
  },
];

export const COVER_TITLE_POSITIONS: { value: CoverTitlePosition; label: string }[] = [
  { value: 'top', label: '书名在上方留白' },
  { value: 'bottom', label: '书名在下方留白' },
];

export interface CoverPromptFields {
  subject: string;
  scene: string;
  composition: string;
  lighting: string;
  palette: string;
  style: string;
  negative: string;
}

export const COVER_PROMPT_FIELDS: { key: keyof CoverPromptFields; label: string; placeholder: string }[] = [
  { key: 'subject', label: '主体', placeholder: '画面里最核心的人/物，姿态、服饰、动作' },
  { key: 'scene', label: '场景', placeholder: '发生在哪里，前景与背景各有什么' },
  { key: 'composition', label: '构图', placeholder: '竖版 2:3，主体位置，留白区域' },
  { key: 'lighting', label: '光线', placeholder: '光源方向、明暗对比、氛围' },
  { key: 'palette', label: '色调', placeholder: '主色与点缀色，饱和度与冷暖' },
  { key: 'style', label: '画风', placeholder: '写实电影感 / 国风工笔 / 二次元 / 暗黑国风' },
  { key: 'negative', label: '负向提示', placeholder: '不要出现的东西：多余文字、水印、畸变肢体…' },
];

export const EMPTY_COVER_FIELDS: CoverPromptFields = {
  subject: '',
  scene: '',
  composition: '竖版 2:3 构图，主体偏中下，画面上方保留约 1/5 的干净留白',
  lighting: '',
  palette: '',
  style: '',
  negative: '不要多余文字、水印、签名、畸变肢体、扁平卡通、杂乱拼贴、低清晰度、过曝',
};

export function normalizeCoverFields(raw: unknown): CoverPromptFields {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const str = (v: unknown, fallback = '') => (typeof v === 'string' ? v.trim() : fallback);
  return {
    subject: str(o.subject),
    scene: str(o.scene),
    composition: str(o.composition, EMPTY_COVER_FIELDS.composition),
    lighting: str(o.lighting),
    palette: str(o.palette),
    style: str(o.style),
    negative: str(o.negative, EMPTY_COVER_FIELDS.negative),
  };
}

/** 书名在画面中的硬要求：两种模式互斥，避免既要求出现书名又要求无文字 */
export function coverTitleRule(title: string, mode: CoverTitleMode, position: CoverTitlePosition) {
  const place = position === 'top' ? '画面上方留白处（垂直居中偏上）' : '画面下方留白处（垂直居中偏下）';
  if (mode === 'ai') {
    return `画面中必须逐字呈现中文书名「${title}」，置于${place}；使用端正的衬线中文字体（宋体/楷体风格），字号醒目、笔画完整、横平竖直、可读，不要艺术字变形；除书名外不得出现任何其他文字。`;
  }
  return `画面内不得出现任何文字、字母、数字、水印或书法题字；${position === 'top' ? '上方' : '下方'}保留约 1/5 的干净留白（纯色或简单渐变），供后期叠加书名。`;
}

/** 把结构化字段拼成可直接交给图像模型的中文提示词 */
export function composeCoverPrompt(
  fields: CoverPromptFields,
  title: string,
  mode: CoverTitleMode,
  position: CoverTitlePosition
): string {
  const parts = [
    fields.subject && `主体：${fields.subject}`,
    fields.scene && `场景：${fields.scene}`,
    fields.composition && `构图：${fields.composition}`,
    fields.lighting && `光线：${fields.lighting}`,
    fields.palette && `色调：${fields.palette}`,
    fields.style && `画风：${fields.style}`,
  ].filter(Boolean);
  const rule = coverTitleRule(title, mode, position);
  const negative = fields.negative ? `\n负向提示（不要出现）：${fields.negative}` : '';
  return `${parts.join('\n')}\n文字要求：${rule}${negative}`.trim();
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** 位图 + 书名合成一张可直接展示的 SVG（不依赖任何图像库） */
export function buildCoverTitleSvg(opts: {
  dataUrl: string;
  title: string;
  width: number;
  height: number;
  position: CoverTitlePosition;
}): string {
  const { dataUrl, title, width, height, position } = opts;
  const safeTitle = escapeXml(title || '未命名');
  const chars = Array.from(safeTitle).length;
  // 书名越长字号越小，保证一行放得下且四周留白
  const fontSize = Math.max(
    28,
    Math.min(Math.round(width * 0.11), Math.round((width * 0.86) / Math.max(chars, 1)))
  );
  const x = Math.round(width / 2);
  const y = position === 'top' ? Math.round(height * 0.13) : Math.round(height * 0.9);
  const shadeTop = position === 'top' ? 0 : Math.round(height * 0.7);
  const shadeH = Math.round(height * 0.3);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <defs>
    <linearGradient id="shade" x1="0" y1="${shadeTop}" x2="0" y2="${shadeTop + shadeH}" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#000" stop-opacity="${position === 'top' ? 0.42 : 0}"/>
      <stop offset="1" stop-color="#000" stop-opacity="${position === 'top' ? 0 : 0.5}"/>
    </linearGradient>
  </defs>
  <image href="${escapeXml(dataUrl)}" x="0" y="0" width="${width}" height="${height}" preserveAspectRatio="xMidYMid slice"/>
  <rect x="0" y="${position === 'top' ? 0 : shadeTop}" width="${width}" height="${position === 'top' ? shadeH : shadeH}" fill="url(#shade)"/>
  <text x="${x}" y="${y}" fill="#ffffff" font-family="'Noto Serif SC','Songti SC','SimSun','STSong',serif" font-size="${fontSize}" font-weight="600" letter-spacing="${Math.round(fontSize * 0.08)}" text-anchor="middle" dominant-baseline="middle" style="paint-order:stroke;stroke:rgba(0,0,0,0.42);stroke-width:${Math.max(2, Math.round(fontSize * 0.06))}px">${safeTitle}</text>
</svg>`;
}

/** 解析 1024x1536 之类的尺寸串 */
export function coverSizeValue(size: string): { width: number; height: number } {
  const m = /^(\d+)\s*x\s*(\d+)$/.exec(size || '');
  if (!m) return { width: 1024, height: 1536 };
  return { width: Number(m[1]), height: Number(m[2]) };
}
