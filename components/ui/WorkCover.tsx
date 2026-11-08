import { cn, coverStyle } from '@/lib/utils';

export type CoverPreset = 'library' | 'detail' | 'archive' | 'side' | 'mobile' | 'mobileLarge' | 'manager';

type Preset = {
  /** 尺寸 / 圆角 / 阴影，不含布局与内边距 */
  frame: string;
  /** 无封面时的内边距与对齐 */
  body: string;
  genre: string;
  title: string;
  bar: string;
  /** 展示宽度（CSS px），用于 img 的 width/height/sizes 提示 */
  width: number;
  height: number;
  showGenre?: boolean;
  showBar?: boolean;
  /** 色条紧跟书名下方（封面管理页版式），而不是单独占底部一行 */
  barInline?: boolean;
  /** 回收站管理页底部的「主题封面 · xxx」 */
  footer?: boolean;
  /** 侧栏小图标只显示书名前两个字 */
  twoChars?: boolean;
};

const PRESETS: Record<CoverPreset, Preset> = {
  // 工作台作品库主卡 76×104
  library: {
    frame: 'h-[104px] w-[76px] rounded-[6px] shadow-sm',
    body: 'p-2.5',
    genre: 'text-[6.5px] uppercase tracking-[0.16em]',
    title: 'font-serif text-[13px] font-medium leading-[1.35] tracking-[0.06em]',
    bar: 'h-[2px] w-5',
    width: 76,
    height: 104,
  },
  // 作品详情页标题旁 68×94
  detail: {
    frame: 'h-[94px] w-[68px] rounded-[5px] shadow-sm',
    body: 'p-2',
    genre: 'text-[6px] uppercase tracking-[0.16em]',
    title: 'font-serif text-[12px] font-medium leading-[1.35] tracking-[0.05em]',
    bar: 'h-[2px] w-4',
    width: 68,
    height: 94,
  },
  // 回收站列表 62×86
  archive: {
    frame: 'h-[86px] w-[62px] rounded-[5px]',
    body: 'p-2',
    genre: 'text-[6px] uppercase tracking-[0.16em]',
    title: 'font-serif text-[11px] font-medium leading-[1.3] tracking-[0.05em]',
    bar: 'h-[2px] w-4',
    width: 62,
    height: 86,
  },
  // 侧栏「我的作品」24×32
  side: {
    frame: 'h-8 w-6 rounded-[4px]',
    body: 'items-end justify-center pb-0.5',
    genre: '',
    title: 'text-[7px] font-medium',
    bar: '',
    width: 24,
    height: 32,
    showGenre: false,
    showBar: false,
    twoChars: true,
  },
  // 移动端作品头部 40×54
  mobile: {
    frame: 'h-[54px] w-[40px] rounded-[5px] shadow-sm',
    body: 'p-1.5',
    genre: 'text-[5.5px] uppercase tracking-[0.14em]',
    title: 'line-clamp-2 font-serif text-[8px] font-medium leading-[1.25]',
    bar: '',
    width: 40,
    height: 54,
    showBar: false,
  },
  // 移动端封面大图 214×300
  mobileLarge: {
    frame: 'h-[300px] w-[214px] rounded-xl shadow-md',
    body: 'p-4',
    genre: 'text-[8px] uppercase tracking-[0.18em]',
    title: 'font-serif text-[24px] font-medium leading-[1.3]',
    bar: 'h-[3px] w-7',
    width: 214,
    height: 300,
  },
  // 封面管理页预览 190×266
  manager: {
    frame: 'aspect-[3/4.2] w-[190px] rounded-[7px] shadow-lift',
    body: 'p-3.5',
    genre: 'text-[7.5px] uppercase tracking-[0.22em]',
    title: 'font-serif text-[17px] font-medium leading-[1.35] tracking-[0.04em]',
    bar: 'mt-2.5 block h-[3px] w-7',
    width: 190,
    height: 266,
    barInline: true,
    footer: true,
  },
};

/**
 * 作品封面统一渲染（全站唯一实现）：
 * - 有 cover_url（AI 生成或本地上传）就按容器尺寸 object-cover 渲染原图；
 * - 没有才退回 CSS 主题封面（渐变 + 题材 + 书名 + 色条），尺寸档位由 preset 决定。
 *
 * 图片走 /api/covers（该接口需要登录态，不能交给 next/image 优化器抓取），
 * 渲染时按容器宽度给出 srcset/sizes，由封面接口按实际像素输出并缓存 WebP 缩略图，
 * 避免把 1024px 原图硬塞进 76px 小框造成发虚/浪费流量。
 */
function sizedCoverUrl(url: string, px: number) {
  // 只有本站封面接口支持 ?w=，外部/内联 URL 原样返回
  if (!url.startsWith('/api/covers/')) return url;
  return `${url}${url.includes('?') ? '&' : '?'}w=${px}`;
}
export function WorkCover({
  coverUrl,
  title,
  genre,
  coverStyleKey,
  preset = 'library',
  className,
  style,
  imgClassName,
  alt,
  priority = false,
  sizes,
}: {
  coverUrl?: string | null;
  title?: string;
  genre?: string;
  coverStyleKey?: string | null;
  preset?: CoverPreset;
  className?: string;
  style?: React.CSSProperties;
  imgClassName?: string;
  alt?: string;
  priority?: boolean;
  sizes?: string;
}) {
  const p = PRESETS[preset];
  const c = coverStyle(coverStyleKey ?? '');

  if (coverUrl) {
    const w1 = p.width;
    const w2 = p.width * 2;
    const w3 = p.width * 3;
    const srcSet =
      coverUrl.startsWith('/api/covers/')
        ? `${sizedCoverUrl(coverUrl, w1)} ${w1}w, ${sizedCoverUrl(coverUrl, w2)} ${w2}w, ${sizedCoverUrl(coverUrl, w3)} ${w3}w`
        : undefined;
    return (
      <div className={cn('relative overflow-hidden', p.frame, className)} style={style}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={sizedCoverUrl(coverUrl, w2)}
          srcSet={srcSet}
          sizes={sizes ?? `${p.width}px`}
          alt={alt ?? (title ? `${title} 封面` : '作品封面')}
          width={p.width * 2}
          height={p.height * 2}
          decoding="async"
          loading={priority ? 'eager' : 'lazy'}
          className={cn('h-full w-full object-cover', imgClassName)}
        />
      </div>
    );
  }

  return (
    <div
      className={cn('relative flex flex-col justify-between overflow-hidden', p.frame, p.body, className)}
      style={{ background: `linear-gradient(155deg, ${c.from}, ${c.to})`, ...style }}
    >
      {p.showGenre !== false && (
        <span className={cn('uppercase', p.genre)} style={{ color: c.ink, opacity: 0.55 }}>
          {genre}
        </span>
      )}
      <div className="min-w-0">
        <span className={cn('block', p.title)} style={{ color: c.ink }}>
          {p.twoChars ? title?.slice(0, 2) : title}
        </span>
        {p.barInline && p.showBar !== false && (
          <span className={cn('rounded-full', p.bar)} style={{ background: c.accent, opacity: 0.8 }} />
        )}
      </div>
      {p.showBar !== false && !p.barInline && (
        <span className={cn('rounded-full', p.bar)} style={{ background: c.accent, opacity: 0.8 }} />
      )}
      {p.footer && (
        <span className="text-[7px]" style={{ color: c.ink, opacity: 0.45 }}>
          主题封面 · {c.name}
        </span>
      )}
    </div>
  );
}
