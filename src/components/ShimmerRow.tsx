export function ShimmerRow({ count = 6 }: { count?: number }) {
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between px-4 md:px-6 lg:px-8">
        <div className="h-5 w-40 rounded-md ff-shimmer" />
        <div className="h-4 w-12 rounded-md ff-shimmer" />
      </div>
      <div className="flex gap-3 overflow-hidden px-4 md:px-6 lg:px-8">
        {Array.from({ length: count }).map((_, idx) => (
          <div key={idx} className="w-[126px] sm:w-[144px] lg:w-[164px] shrink-0">
            <div className="aspect-[2/3] w-full rounded-xl ff-shimmer" />
            <div className="mt-2 h-3.5 w-4/5 rounded ff-shimmer" />
            <div className="mt-1.5 h-2.5 w-1/2 rounded ff-shimmer" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function ShimmerGrid({ count = 12 }: { count?: number }) {
  return (
    <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-7 gap-3 sm:gap-4">
      {Array.from({ length: count }).map((_, idx) => (
        <div key={idx}>
          <div className="aspect-[2/3] w-full rounded-xl ff-shimmer" />
          <div className="mt-2 h-3.5 w-4/5 rounded ff-shimmer" />
          <div className="mt-1.5 h-2.5 w-1/2 rounded ff-shimmer" />
        </div>
      ))}
    </div>
  );
}
