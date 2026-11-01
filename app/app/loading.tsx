import { Skeleton, SkeletonLine } from '@/components/ui/Skeleton';

/**
 * 工作台首页加载骨架。
 * 尺寸对齐 app/app/page.tsx 的真实布局（标题 + 三个统计块 + 作品列表），避免加载完成时跳版。
 */
export default function AppLoading() {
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
