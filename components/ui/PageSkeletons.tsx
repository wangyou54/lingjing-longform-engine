import { Skeleton, SkeletonLine } from '@/components/ui/Skeleton';

/**
 * 页面级骨架。
 * 不再用路由级 loading.tsx（它会在数据到达前先 flush 壳层，导致 notFound 只能返回 200），
 * 改为页面内部 Suspense 的 fallback，既有骨架又能在流式响应开始前定下 404 状态码。
 */

/** 工作台首页骨架：尺寸对齐 app/app/page.tsx 的真实布局，避免加载完成时跳版 */
export function AppLoadingSkeleton() {
  return (
    <div>
      <div className="mb-6">
        <Skeleton className="h-7 w-48" />
        <SkeletonLine className="mt-3 w-72 opacity-70" />
      </div>

      <div className="mb-6 grid gap-3 sm:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="rounded-2xl bg-white/55 px-4 py-3.5 hairline">
            <SkeletonLine className="w-16 opacity-70" />
            <Skeleton className="mt-2 h-6 w-24" />
          </div>
        ))}
      </div>

      <div className="mb-4 flex items-center justify-between">
        <Skeleton className="h-4 w-24" />
        <Skeleton className="h-7 w-20 rounded-full opacity-70" />
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <div key={i} className="rounded-2xl bg-white/55 p-4 hairline">
            <div className="flex items-start gap-3">
              <Skeleton className="h-[64px] w-[46px] shrink-0 rounded-[5px]" />
              <div className="min-w-0 flex-1">
                <Skeleton className="h-4 w-3/4" />
                <SkeletonLine className="mt-2 w-1/2 opacity-70" />
              </div>
            </div>
            <SkeletonLine className="mt-4 w-full opacity-50" />
            <SkeletonLine className="mt-2 w-2/3 opacity-50" />
            <Skeleton className="mt-4 h-1 w-full rounded-full opacity-60" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** 作品工作台骨架：返回行 + 封面与标题区 + 胶囊 Tab 条 + 内容区 */
export function WorkLoadingSkeleton() {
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
