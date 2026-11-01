import { cn } from '@/lib/utils';

/**
 * 作品封面统一渲染：
 * - 有 cover_url（AI 生成或本地上传）就显示图片，按容器尺寸 object-cover 填充；
 * - 没有就退回原来的 CSS 主题封面（渐变 + 题材 + 书名），保持各处排版不变。
 *
 * 注意有图时要强制去掉内边距（!p-0），否则 className 里原有的 p-2 / p-3.5 会留白边。
 */
export function WorkCover({
  coverUrl,
  title,
  className,
  style,
  imgClassName,
  children,
}: {
  coverUrl?: string | null;
  title?: string;
  className?: string;
  style?: React.CSSProperties;
  imgClassName?: string;
  children: React.ReactNode;
}) {
  if (coverUrl) {
    return (
      <div className={cn('relative overflow-hidden !p-0', className)} style={style}>
        {/* 封面是运行时上传的本地文件，走 /api/covers 提供，不用 next/image 优化 */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={coverUrl}
          alt={title ? `${title} 封面` : '作品封面'}
          className={cn('h-full w-full object-cover', imgClassName)}
          loading="lazy"
        />
      </div>
    );
  }
  return (
    <div className={className} style={style}>
      {children}
    </div>
  );
}
