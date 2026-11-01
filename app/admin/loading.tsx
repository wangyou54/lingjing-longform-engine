import { Skeleton, SkeletonLine } from '@/components/ui/Skeleton';

/** 运营后台加载骨架：对齐 PageHeader + 四个统计卡 + 双列卡片布局 */
export default function AdminLoading() {
  return (
    <div>
      <div className="mb-6">
        <Skeleton className="h-6 w-32" />
        <SkeletonLine className="mt-3 w-64 opacity-70" />
      </div>

      <div className="mb-4 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="rounded-2xl bg-white/55 p-4 hairline">
            <SkeletonLine className="w-16 opacity-70" />
            <Skeleton className="mt-2 h-6 w-20" />
          </div>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.2fr_0.8fr]">
        <div className="rounded-2xl bg-white/55 p-5 hairline">
          <Skeleton className="h-4 w-28" />
          <div className="mt-4 space-y-3">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="flex items-center gap-3">
                <Skeleton className="h-7 w-7 shrink-0 rounded-full opacity-60" />
                <SkeletonLine className="flex-1 opacity-60" />
                <Skeleton className="h-3 w-12 shrink-0 opacity-60" />
              </div>
            ))}
          </div>
        </div>
        <div className="rounded-2xl bg-white/55 p-5 hairline">
          <Skeleton className="h-4 w-24" />
          <div className="mt-4 space-y-2">
            <SkeletonLine className="w-full opacity-60" />
            <SkeletonLine className="w-5/6 opacity-60" />
            <SkeletonLine className="w-2/3 opacity-60" />
          </div>
        </div>
      </div>
    </div>
  );
}
