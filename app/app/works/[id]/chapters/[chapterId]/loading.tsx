import { Skeleton, SkeletonCard, SkeletonLine } from '@/components/ui/Skeleton';

/** 章节编辑器骨架：尺寸与真实页头、正文卡、侧栏一致，避免加载完成时跳版。 */
export default function Loading() {
  return (
    <div className="pb-12 lg:pb-0" aria-busy="true" aria-label="正在加载章节">
      <SkeletonLine className="mb-2 h-3 w-44" />
      <div className="mb-1 flex flex-wrap items-center gap-3">
        <Skeleton className="h-8 w-64 max-w-full" />
      </div>
      <SkeletonLine className="mb-6 mt-3 h-3 w-72 max-w-full" />

      <div className="mb-5 flex flex-wrap items-center gap-2">
        <Skeleton className="h-9 w-24 rounded-full" />
        <Skeleton className="h-9 w-20 rounded-full" />
        <Skeleton className="h-9 w-20 rounded-full" />
        <Skeleton className="h-9 w-16 rounded-full" />
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="card !p-0 overflow-hidden">
          <div className="border-b border-ink-900/[0.06] px-5 py-3">
            <Skeleton className="h-7 w-28 rounded-full" />
          </div>
          <div className="space-y-4 px-5 py-7 sm:px-9 sm:py-9">
            {Array.from({ length: 9 }).map((_, i) => (
              <SkeletonLine key={i} className={i % 4 === 3 ? 'h-3 w-2/3' : 'h-3 w-full'} />
            ))}
          </div>
          <div className="border-t border-ink-900/[0.06] px-5 py-3">
            <SkeletonLine className="h-3 w-48" />
          </div>
        </div>

        <div className="space-y-4">
          <SkeletonCard lines={4} />
          <SkeletonCard lines={3} />
          <SkeletonCard lines={2} />
        </div>
      </div>
    </div>
  );
}
