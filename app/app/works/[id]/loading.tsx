import { Skeleton, SkeletonLine } from '@/components/ui/Skeleton';

/**
 * 作品工作台加载骨架。
 * 对齐 app/app/works/[id]/page.tsx：返回行 + 封面与标题区 + 胶囊 Tab 条 + 内容区。
 * 切 Tab 时先见到与最终布局同尺寸的骨架，不会出现白屏和跳版。
 */
export default function WorkLoading() {
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <Skeleton className="h-3 w-16 rounded-full opacity-70" />
        <div className="flex items-center gap-2">
          <Skeleton className="h-7 w-28 rounded-full opacity-70" />
          <Skeleton className="h-7 w-20 rounded-full opacity-70" />
        </div>
      </div>

      <section className="mb-6 flex flex-wrap items-start gap-4">
        <Skeleton className="h-[94px] w-[68px] shrink-0 rounded-[5px]" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <Skeleton className="h-7 w-40" />
            <Skeleton className="h-5 w-14 rounded-full opacity-70" />
            <Skeleton className="h-5 w-16 rounded-full opacity-70" />
          </div>
          <SkeletonLine className="mt-3 w-80 opacity-70" />
          <SkeletonLine className="mt-3 w-full max-w-3xl opacity-50" />
          <SkeletonLine className="mt-2 w-2/3 max-w-xl opacity-50" />
        </div>
        <div className="flex w-full items-center gap-6 rounded-2xl bg-white/50 px-5 py-3 hairline sm:w-auto">
          {[0, 1, 2].map((i) => (
            <div key={i}>
              <Skeleton className="h-5 w-14" />
              <SkeletonLine className="mt-2 w-12 opacity-60" />
            </div>
          ))}
        </div>
      </section>

      <div className="mb-6 flex gap-1 overflow-hidden rounded-full p-1 glass">
        {[64, 56, 72, 80, 48, 64, 56, 72].map((w, i) => (
          <Skeleton
            key={i}
            className={`h-8 shrink-0 rounded-full ${i === 0 ? 'bg-ink-900/10' : 'opacity-50'}`}
            style={{ width: w }}
          />
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
        <div className="space-y-4">
          {[0, 1].map((i) => (
            <div key={i} className="rounded-2xl bg-white/55 p-5 hairline">
              <Skeleton className="h-4 w-28" />
              <div className="mt-4 space-y-2">
                <SkeletonLine className="w-full opacity-60" />
                <SkeletonLine className="w-11/12 opacity-60" />
                <SkeletonLine className="w-3/4 opacity-60" />
              </div>
              <div className="mt-4 grid gap-2 sm:grid-cols-3">
                {[0, 1, 2].map((j) => (
                  <Skeleton key={j} className="h-16 rounded-xl opacity-50" />
                ))}
              </div>
            </div>
          ))}
        </div>
        <div className="space-y-4">
          {[0, 1].map((i) => (
            <div key={i} className="rounded-2xl bg-white/55 p-5 hairline">
              <Skeleton className="h-4 w-20" />
              <div className="mt-4 space-y-2">
                <SkeletonLine className="w-full opacity-60" />
                <SkeletonLine className="w-5/6 opacity-60" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
