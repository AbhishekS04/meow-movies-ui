/** Shimmer skeleton placeholder cards for loading state */
export function SkeletonCard({ variant = "poster" }: { variant?: "poster" | "landscape" }) {
  return (
    <div
      className={`shrink-0 rounded-2xl overflow-hidden border border-white/[0.06] skeleton ${
        variant === "poster"
          ? "w-[140px] sm:w-[170px] md:w-[190px]"
          : "w-[240px] sm:w-[300px] md:w-[340px]"
      }`}
      style={{ aspectRatio: variant === "poster" ? "2/3" : "16/9" }}
    />
  );
}

export function SkeletonRow({
  count = 7,
  variant = "poster",
}: {
  count?: number;
  variant?: "poster" | "landscape";
}) {
  return (
    <section className="py-3 sm:py-4">
      <div className="flex items-center gap-3 px-4 md:px-10 mb-3 sm:mb-4">
        <div className="w-1 h-5 rounded-full skeleton" />
        <div className="space-y-1.5">
          <div className="h-2.5 w-20 rounded-full skeleton opacity-60" />
          <div className="h-5 w-40 rounded-lg skeleton" />
        </div>
      </div>
      <div className="flex gap-3 md:gap-3.5 overflow-hidden px-4 md:px-10">
        {Array.from({ length: count }).map((_, i) => (
          <SkeletonCard key={i} variant={variant} />
        ))}
      </div>
    </section>
  );
}

export function SkeletonHero() {
  return (
    <div
      className="relative h-[82svh] sm:h-[88svh] lg:h-[92dvh] min-h-[520px] w-full overflow-hidden rounded-none skeleton"
      style={{ marginTop: "calc(-4.5rem - var(--safe-top))" }}
    >
      <div className="absolute inset-0 flex flex-col justify-end pb-22 sm:pb-28 px-5 md:px-12 gap-4">
        <div className="h-6 w-32 rounded-full skeleton opacity-70" />
        <div className="h-12 sm:h-16 w-72 sm:w-96 rounded-2xl skeleton opacity-70" />
        <div className="h-4 w-28 rounded-full skeleton opacity-60" />
        <div className="h-16 w-80 rounded-2xl skeleton opacity-60" />
        <div className="flex gap-3 mt-2">
          <div className="h-11 w-36 rounded-full skeleton opacity-75" />
          <div className="h-11 w-32 rounded-full skeleton opacity-55" />
          <div className="h-11 w-11 rounded-full skeleton opacity-55" />
        </div>
      </div>
    </div>
  );
}
