/** 封面比例与画风常量：客户端组件与 AI 模块共用，不依赖数据库/Node API */
export const COVER_SIZE = '1024x1536';

/** 上游确实支持的封面尺寸（OpenAI 兼容 images/generations 的标准规格） */
export const COVER_SIZES = [
  { value: '1024x1536', label: '竖版 2:3（1024×1536）' },
  { value: '1024x1024', label: '方图 1:1（1024×1024）' },
  { value: '1536x1024', label: '横版 3:2（1536×1024）' },
] as const;

export const COVER_STYLES = [
  { value: 'realistic', label: '写实电影感', hint: '写实摄影质感，真实材质与电影级打光，克制调色' },
  { value: 'guofeng', label: '国风工笔', hint: '中国工笔重彩，绢本质感与线描，东方留白配色' },
  { value: 'anime', label: '二次元插画', hint: '日系动画插画，干净线条与赛璐璐上色，精致五官' },
  { value: 'dark', label: '暗黑哥特', hint: '暗黑哥特氛围，强对比低调光，冷色与少量血红点缀' },
] as const;

export function coverStyleLabel(value: string): string {
  return COVER_STYLES.find((s) => s.value === value)?.label || COVER_STYLES[0].label;
}

export function coverStyleHint(value: string): string {
  return COVER_STYLES.find((s) => s.value === value)?.hint || COVER_STYLES[0].hint;
}

/** 已有封面时必须先二次确认，避免误覆盖；无封面可直接设为封面 */
export function shouldConfirmCoverOverwrite(current: string | null | undefined): boolean {
  return !!current;
}
