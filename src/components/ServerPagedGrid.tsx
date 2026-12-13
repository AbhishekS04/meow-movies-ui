/**
 * ServerPagedGrid — pure display component for paginated movie/TV catalogs.
 *
 * NO client-side fetching. Data comes from the TanStack Router SSR loader.
 * Filter changes and pagination trigger new navigations → new SSR loads.
 *
 * This is what works on Vercel: SSR loader → TMDB directly.
 */
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { SlidersHorizontal, AlertCircle, Film } from "lucide-react";
import { MovieCard } from "@/components/MovieCard";
import type { Movie } from "@/data/movies";
import {
  FilterSelect,
  CATALOG_SORT_OPTIONS,
  CATALOG_GENRE_OPTIONS,
  buildYearOptions,
} from "@/components/ui/FilterSelect";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Pagination,
  PaginationContent,
  PaginationEllipsis,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
} from "@/components/ui/pagination";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const YEAR_OPTIONS = buildYearOptions(80);

// ── Types ─────────────────────────────────────────────────────────────────────

export type GridSearchParams = {
  page?: number;
  sort?: string;
  genre?: string;
  year?: string;
};

// ── Skeleton ──────────────────────────────────────────────────────────────────

function SkeletonCard() {
  return <div className="rounded-2xl border border-white/[0.06] aspect-[2/3] skeleton" />;
}

// ── Page window helper ─────────────────────────────────────────────────────────

function pageWindow(current: number, total: number): (number | "…")[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const pages: (number | "…")[] = [1];
  const left = Math.max(2, current - 2);
  const right = Math.min(total - 1, current + 2);
  if (left > 2) pages.push("…");
  for (let p = left; p <= right; p++) pages.push(p);
  if (right < total - 1) pages.push("…");
  pages.push(total);
  return pages;
}

// ── Main component ─────────────────────────────────────────────────────────────

export function ServerPagedGrid({
  movies,
  totalPages,
  totalResults,
  page,
  error,
  showFilters = true,
  lockedGenre,
  currentSearch = {},
  showSort = true,
}: {
  movies: Movie[];
  totalPages: number;
  totalResults: number;
  page: number;
  error?: string;
  showFilters?: boolean;
  lockedGenre?: string;
  currentSearch?: GridSearchParams;
  showSort?: boolean;
}) {
  const navigate = useNavigate();
  const pending = useRouterState({ select: (s) => s.status === "pending" });

  // Navigating = show skeleton (new SSR load in progress)
  const isLoading = pending;

  function update(patch: Partial<GridSearchParams>) {
    void navigate({
      // Update current route's search params — works for any route using this component
      to: ".",
      search: (prev: Record<string, unknown>) => ({
        ...prev,
        ...patch,
        // Reset to page 1 on filter change, unless explicitly setting page
        page: patch.page ?? 1,
      }),
    });
  }

  const sort = currentSearch.sort || "popularity.desc";
  const genre = lockedGenre || currentSearch.genre || "";
  const year = currentSearch.year || "";

  return (
    <div className="max-w-[1600px] mx-auto px-4 md:px-10">
      {/* ── Filter bar ──────────────────────────────────────────────────── */}
      {showFilters && (
        <div className="mt-1 mb-6 rounded-2xl border border-white/10 bg-[#0d0d12]/80 backdrop-blur-xl px-4 py-2.5 flex flex-wrap items-center gap-2.5 shadow-[0_12px_36px_-12px_rgba(0,0,0,0.75)]">
          <div className="flex items-center gap-2 text-white/60 pr-1.5">
            <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
            <span className="ame-kicker hidden sm:inline">Filter</span>
          </div>

          {showSort && (
            <FilterSelect
              value={sort}
              onChange={(v) => update({ sort: v })}
              options={CATALOG_SORT_OPTIONS}
              ariaLabel="Sort catalog"
            />
          )}

          {!lockedGenre && (
            <FilterSelect
              value={genre}
              onChange={(v) => update({ genre: v || undefined })}
              options={CATALOG_GENRE_OPTIONS}
              ariaLabel="Filter by genre"
            />
          )}

          <FilterSelect
            value={year}
            onChange={(v) => update({ year: v || undefined })}
            options={YEAR_OPTIONS}
            ariaLabel="Filter by year"
            className="min-w-[108px]"
          />

          {totalResults > 0 && (
            <span className="ml-auto rounded-full border border-white/10 bg-white/[0.05] px-3 py-1 text-[11px] font-medium text-white/70 tabular-nums">
              {totalResults.toLocaleString()} titles
            </span>
          )}
        </div>
      )}

      {/* ── Grid ──────────────────────────────────────────────────────── */}
      <div className="pb-10 pt-1 min-h-[400px]">
        {isLoading ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7 gap-4 md:gap-5">
            {Array.from({ length: 21 }).map((_, i) => (
              <SkeletonCard key={i} />
            ))}
          </div>
        ) : error ? (
          <div className="flex flex-col items-center gap-4 py-20 text-center max-w-md mx-auto rounded-3xl glass-liquid px-6">
            <AlertCircle className="h-10 w-10 text-rose-400 opacity-80" />
            <div>
              <p className="font-semibold text-rose-200">{error}</p>
              <p className="text-xs text-white/55 mt-1">
                Try refreshing — this is usually a TMDB rate limit or transient network issue.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void navigate({ to: ".", search: (p: Record<string, unknown>) => p })}
              className="h-9 px-5 rounded-full glass-pill text-sm text-white hover:bg-white/15 transition cursor-pointer"
            >
              Retry
            </button>
          </div>
        ) : movies.length === 0 ? (
          <div className="py-12">
            <Empty className="mx-auto max-w-md rounded-3xl glass-liquid py-16">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Film className="h-5 w-5 text-white/80" />
                </EmptyMedia>
                <EmptyTitle className="text-white ame-display">Nothing found</EmptyTitle>
                <EmptyDescription className="text-white/60">
                  Try adjusting the genre, year, or sort filters.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7 gap-4 md:gap-5">
            {movies.map((m) => (
              <MovieCard key={m.id} movie={m} fluid />
            ))}
          </div>
        )}
      </div>

      {/* ── Pagination ─────────────────────────────────────────────────── */}
      {!isLoading && !error && totalPages > 1 && (
        <div className="flex flex-col items-center gap-3 pb-12 px-4">
          <Pagination>
            <PaginationContent className="rounded-full glass-liquid px-2 py-1.5 gap-1">
              <PaginationItem>
                <PaginationPrevious
                  render={
                    <button
                      type="button"
                      disabled={page <= 1}
                      onClick={() => update({ page: page - 1 })}
                    />
                  }
                  className={cn(
                    buttonVariants({ size: "sm", variant: "ghost" }),
                    "rounded-full text-white/75 hover:text-white disabled:opacity-30 cursor-pointer",
                  )}
                />
              </PaginationItem>

              {pageWindow(page, totalPages).map((p, i) =>
                p === "…" ? (
                  <PaginationItem key={`e-${i}`}>
                    <PaginationEllipsis className="text-white/45" />
                  </PaginationItem>
                ) : (
                  <PaginationItem key={p}>
                    <PaginationLink
                      isActive={page === p}
                      render={<button type="button" onClick={() => update({ page: Number(p) })} />}
                      className={cn(
                        buttonVariants({
                          size: "icon-sm",
                          variant: page === p ? "default" : "ghost",
                        }),
                        "rounded-full text-xs font-semibold cursor-pointer",
                        page === p
                          ? "bg-white text-black shadow-md"
                          : "text-white/70 hover:text-white",
                      )}
                    >
                      {p}
                    </PaginationLink>
                  </PaginationItem>
                ),
              )}

              <PaginationItem>
                <PaginationNext
                  render={
                    <button
                      type="button"
                      disabled={page >= totalPages}
                      onClick={() => update({ page: page + 1 })}
                    />
                  }
                  className={cn(
                    buttonVariants({ size: "sm", variant: "ghost" }),
                    "rounded-full text-white/75 hover:text-white disabled:opacity-30 cursor-pointer",
                  )}
                />
              </PaginationItem>
            </PaginationContent>
          </Pagination>
          <span className="text-[11px] text-white/45">
            Page {page} of {totalPages.toLocaleString()}
          </span>
        </div>
      )}
    </div>
  );
}
