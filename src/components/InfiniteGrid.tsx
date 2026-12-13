/**
 * InfiniteGrid — reusable infinite-scroll movie & TV grid with URL-synced filters
 * and active filter chips.
 */
import { useEffect, useState } from "react";
import { Loader2, AlertCircle, SlidersHorizontal, Film, X, RotateCcw } from "lucide-react";
import { MovieCard } from "@/components/MovieCard";
import { useInfiniteScroll, type BrowseEndpoint } from "@/hooks/useInfiniteScroll";
import { getLocationSearch, replaceLocationSearch } from "@/lib/location-search";
import {
  FilterSelect,
  CATALOG_SORT_OPTIONS,
  TV_SORT_OPTIONS,
  CATALOG_GENRE_OPTIONS,
  CATALOG_PLATFORM_OPTIONS,
  CATALOG_INDUSTRY_OPTIONS,
  buildYearOptions,
} from "@/components/ui/FilterSelect";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";

const YEAR_OPTIONS = buildYearOptions(new Date().getFullYear() - 1899);

type Props = {
  endpoint?: BrowseEndpoint;
  /** Lock the genre filter (e.g. on a genre page). Hides the genre picker. */
  lockedGenre?: string;
  /** Show filter controls. */
  showFilters?: boolean;
  /** Initial sort */
  defaultSort?: string;
  /** Query for search mode */
  query?: string;
  /** Persist sort/genre/year in URL search params */
  syncUrl?: boolean;
};

export function InfiniteGrid({
  endpoint = "discover/movie",
  lockedGenre,
  showFilters = true,
  defaultSort = "popularity.desc",
  query,
  syncUrl = true,
}: Props) {
  const isTv = endpoint.includes("tv");
  const sortOptions = isTv ? TV_SORT_OPTIONS : CATALOG_SORT_OPTIONS;

  const [sort, setSort] = useState(defaultSort);
  const [genre, setGenre] = useState(lockedGenre ?? "");
  const [platform, setPlatform] = useState("");
  const [industry, setIndustry] = useState("");
  const [year, setYear] = useState("");
  const [hydratedParams, setHydratedParams] = useState(false);

  // Hydrate initial filters from URL on client mount
  useEffect(() => {
    if (!syncUrl || !showFilters || typeof window === "undefined") {
      setHydratedParams(true);
      return;
    }
    const sp = getLocationSearch();
    const s = sp.get("sort");
    const g = sp.get("genre");
    const pl = sp.get("platform");
    const ind = sp.get("industry");
    const y = sp.get("year");
    if (s && sortOptions.some((o) => o.value === s)) setSort(s);
    if (!lockedGenre && g !== null) setGenre(g);
    if (pl && CATALOG_PLATFORM_OPTIONS.some((o) => o.value === pl)) setPlatform(pl);
    if (ind && CATALOG_INDUSTRY_OPTIONS.some((o) => o.value === ind)) setIndustry(ind);
    if (y !== null) setYear(y);
    setHydratedParams(true);
  }, [syncUrl, showFilters, lockedGenre, sortOptions]);

  // Keep URL synced when user changes filters
  useEffect(() => {
    if (!hydratedParams || !syncUrl || !showFilters || typeof window === "undefined") return;
    replaceLocationSearch({
      sort: sort !== defaultSort ? sort : undefined,
      genre: !lockedGenre && genre ? genre : undefined,
      platform: platform || undefined,
      industry: industry || undefined,
      year: year || undefined,
    });
  }, [
    hydratedParams,
    syncUrl,
    showFilters,
    sort,
    defaultSort,
    genre,
    lockedGenre,
    platform,
    industry,
    year,
  ]);

  const { movies, loading, error, hasMore, totalResults, sentinelRef, loadMore } =
    useInfiniteScroll({
      endpoint,
      genre: genre || undefined,
      platform: platform || undefined,
      industry: industry || undefined,
      sort,
      year: year || undefined,
      query,
      enabled: hydratedParams,
    });

  const activeChips: Array<{ key: string; label: string; onClear: () => void }> = [];
  if (sort !== defaultSort) {
    const label = sortOptions.find((o) => o.value === sort)?.label ?? sort;
    activeChips.push({ key: "sort", label: `Sort: ${label}`, onClear: () => setSort(defaultSort) });
  }
  if (!lockedGenre && genre) {
    const label = CATALOG_GENRE_OPTIONS.find((o) => o.value === genre)?.label ?? genre;
    activeChips.push({ key: "genre", label, onClear: () => setGenre("") });
  }
  if (platform) {
    const label = CATALOG_PLATFORM_OPTIONS.find((o) => o.value === platform)?.label ?? platform;
    activeChips.push({
      key: "platform",
      label: `Platform: ${label}`,
      onClear: () => setPlatform(""),
    });
  }
  if (industry) {
    const label = CATALOG_INDUSTRY_OPTIONS.find((o) => o.value === industry)?.label ?? industry;
    activeChips.push({ key: "industry", label, onClear: () => setIndustry("") });
  }
  if (year) {
    activeChips.push({ key: "year", label: year, onClear: () => setYear("") });
  }

  const resetAllFilters = () => {
    setSort(defaultSort);
    if (!lockedGenre) setGenre("");
    setPlatform("");
    setIndustry("");
    setYear("");
  };

  return (
    <div className="max-w-[1600px] mx-auto px-4 md:px-10">
      {/* ── Filters bar ── */}
      {showFilters && (
        <div className="mt-1 mb-6 space-y-2.5">
          <div className="rounded-2xl glass-liquid px-4 py-2.5 flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-2 text-white/60 pr-1.5">
              <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
              <span className="ame-kicker hidden sm:inline">Filter</span>
            </div>

            <FilterSelect
              value={sort}
              onChange={setSort}
              options={sortOptions}
              ariaLabel="Sort catalog"
            />

            {!lockedGenre && (
              <FilterSelect
                value={genre}
                onChange={setGenre}
                options={CATALOG_GENRE_OPTIONS}
                ariaLabel="Filter by genre"
              />
            )}

            <FilterSelect
              value={platform}
              onChange={setPlatform}
              options={CATALOG_PLATFORM_OPTIONS}
              ariaLabel="Filter by streaming platform"
              className="min-w-[138px]"
            />

            <FilterSelect
              value={industry}
              onChange={setIndustry}
              options={CATALOG_INDUSTRY_OPTIONS}
              ariaLabel="Filter by industry"
              className="min-w-[144px]"
            />

            <FilterSelect
              value={year}
              onChange={setYear}
              options={YEAR_OPTIONS}
              ariaLabel="Filter by year"
              className="min-w-[108px]"
            />

            {totalResults > 0 && (
              <span className="ml-auto rounded-full glass-pill px-3 py-1 text-[11px] font-medium text-white/75 tabular-nums">
                {totalResults.toLocaleString()} titles
              </span>
            )}
          </div>

          {/* Active filter chips */}
          {activeChips.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 px-1">
              {activeChips.map((chip) => (
                <button
                  key={chip.key}
                  type="button"
                  onClick={chip.onClear}
                  className="inline-flex items-center gap-1.5 rounded-full glass-pill px-3 py-1 text-xs font-medium text-white/90 hover:bg-white/15 transition cursor-pointer"
                >
                  <span>{chip.label}</span>
                  <X className="h-3 w-3 text-white/60" />
                </button>
              ))}
              <button
                type="button"
                onClick={resetAllFilters}
                className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium text-white/60 hover:text-white transition cursor-pointer"
              >
                <RotateCcw className="h-3 w-3" />
                Reset filters
              </button>
            </div>
          )}
        </div>
      )}

      {/* ── Grid ── */}
      <div className="pb-10 pt-1">
        {movies.length > 0 && (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7 gap-4 md:gap-5">
            {movies.map((m) => (
              <MovieCard key={m.id} movie={m} fluid />
            ))}

            {/* Skeleton cards while loading more */}
            {loading &&
              Array.from({ length: 14 }).map((_, i) => (
                <div
                  key={`sk-${i}`}
                  className="rounded-2xl border border-white/[0.06] aspect-[2/3] skeleton"
                />
              ))}
          </div>
        )}

        {/* Empty + initial skeleton */}
        {movies.length === 0 && loading && (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7 gap-4 md:gap-5">
            {Array.from({ length: 28 }).map((_, i) => (
              <div
                key={i}
                className="rounded-2xl border border-white/[0.06] aspect-[2/3] skeleton"
              />
            ))}
          </div>
        )}

        {/* Empty state */}
        {movies.length === 0 && !loading && !error && (
          <div className="py-14">
            <Empty className="mx-auto max-w-md rounded-3xl glass-liquid py-16">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Film className="h-5 w-5 text-white/80" />
                </EmptyMedia>
                <EmptyTitle className="text-white ame-display">Nothing found</EmptyTitle>
                <EmptyDescription className="text-white/60">
                  Try adjusting the genre, platform, industry, year, or sort filters above.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          </div>
        )}

        {/* Error */}
        {error && (
          <div className="flex items-center gap-3 rounded-2xl glass-liquid border-rose-400/25 px-4 py-3 mt-4 text-sm">
            <AlertCircle className="h-4 w-4 text-rose-400 shrink-0" />
            <span className="text-rose-200">{error}</span>
            <button
              type="button"
              onClick={loadMore}
              className="ml-auto rounded-full glass-pill px-3 py-1 text-xs font-semibold text-white hover:bg-white/15 shrink-0 cursor-pointer"
            >
              Retry
            </button>
          </div>
        )}

        {/* Sentinel — IntersectionObserver target */}
        <div ref={sentinelRef} className="h-px" />

        {/* Loading spinner */}
        {loading && movies.length > 0 && (
          <div className="flex justify-center py-8">
            <Loader2 className="h-6 w-6 animate-spin text-primary" />
          </div>
        )}

        {/* End of results */}
        {!hasMore && !loading && movies.length > 0 && (
          <p className="text-center text-xs text-white/45 py-10">
            — {movies.length.toLocaleString()} titles loaded —
          </p>
        )}

        {/* Manual "Load More" fallback (for browsers without IntersectionObserver) */}
        {hasMore && !loading && movies.length > 0 && (
          <div className="flex justify-center pt-4 pb-8">
            <button
              type="button"
              onClick={loadMore}
              className="h-9 px-6 rounded-full glass-pill text-sm font-medium text-white hover:bg-white/15 transition cursor-pointer"
            >
              Load more
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
