import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { getRouteApi } from "@tanstack/react-router";
import { HeroBanner } from "@/components/HeroBanner";
import { ContentRow } from "@/components/ContentRow";
import { SkeletonHero, SkeletonRow } from "@/components/SkeletonLoaders";
import { useState, useEffect, useMemo } from "react";
import { Button } from "@/components/ui/button";
import { AlertTriangle, RefreshCw, X } from "lucide-react";
import { reloadCatalogToOnline } from "@/lib/catalog-reloader";
import { useInProgress } from "@/lib/watchProgress";
import { resolveInProgressConcurrently } from "@/lib/movie-resolver";
import { ROWS, moviesByIds, FEATURED_IDS, MOVIES, type Movie } from "@/data/movies";
import { useUserTasteProfile } from "@/lib/recommendations/taste-profile";
import { rankPersonalizedFeed } from "@/lib/recommendations/engine";
import { loadPersonalizedRows, movieToCandidate } from "@/lib/recommendations/service";
import type { RecommendationRow } from "@/lib/recommendations/types";

const rootRoute = getRouteApi("__root__");

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "MeowMovies — Watch Movies & Shows" },
      {
        name: "description",
        content: "Cinematic originals, blockbusters and indie gems — curated for tonight.",
      },
    ],
  }),
  component: Home,
});

function Home() {
  const { catalogError, isDemo } = rootRoute.useLoaderData();
  const router = useRouter();
  const hasHero = FEATURED_IDS.length > 0;
  const hasRows = ROWS.some((r) => moviesByIds(r.ids).length > 0);
  const [isRetrying, setIsRetrying] = useState(false);
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const showBanner = Boolean(catalogError && !bannerDismissed);

  const inProgress = useInProgress();
  const [continueMovies, setContinueMovies] = useState<
    (Movie & { progress: number; lastSeason?: number; lastEpisode?: number })[]
  >([]);
  const tasteProfile = useUserTasteProfile();
  const [personalizedRows, setPersonalizedRows] = useState<RecommendationRow[]>([]);

  const handleReload = async () => {
    setIsRetrying(true);
    try {
      await reloadCatalogToOnline(router);
    } finally {
      setIsRetrying(false);
    }
  };

  useEffect(() => {
    const signal = { cancelled: false };
    void resolveInProgressConcurrently(inProgress, signal).then((resolved) => {
      if (!signal.cancelled) setContinueMovies(resolved);
    });
    return () => {
      signal.cancelled = true;
    };
  }, [inProgress]);

  useEffect(() => {
    let cancelled = false;
    void loadPersonalizedRows(tasteProfile).then((rows) => {
      if (!cancelled) setPersonalizedRows(rows);
    });
    return () => {
      cancelled = true;
    };
  }, [tasteProfile]);

  const instantForYou = useMemo(() => {
    if (personalizedRows.length > 0 || !MOVIES.length) return [];
    const pool = MOVIES.map((m, idx) => movieToCandidate(m, "catalog", idx));
    return rankPersonalizedFeed({
      candidates: pool,
      profile: tasteProfile,
      limit: 12,
      excludeSeen: true,
    });
  }, [personalizedRows.length, tasteProfile]);

  return (
    <div className="page-enter">
      {showBanner && (
        <div className="relative z-30 mx-3 sm:mx-4 md:mx-10 pt-1 pb-2">
          <div
            className={`rounded-2xl glass-liquid-strong px-3.5 py-2.5 sm:px-5 sm:py-3.5 flex gap-3 items-center sm:items-start ${
              isDemo ? "border-amber-400/25" : "border-rose-400/25"
            }`}
          >
            <AlertTriangle
              className={`h-4 w-4 sm:h-5 sm:w-5 shrink-0 ${isDemo ? "text-amber-300" : "text-rose-400"}`}
            />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs sm:text-sm font-semibold text-white">
                  {isDemo ? "Offline demo catalog" : "Catalog notice"}
                </p>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={isRetrying}
                  className="h-7 sm:h-8 px-2.5 sm:px-3 text-[11px] sm:text-xs gap-1.5 cursor-pointer rounded-full glass-pill text-white border-white/15"
                  onClick={() => void handleReload()}
                >
                  <RefreshCw className={`h-3 w-3 ${isRetrying ? "animate-spin" : ""}`} />
                  <span>
                    {isRetrying ? "Checking..." : isDemo ? "Reload Online" : "Retry TMDB"}
                  </span>
                </Button>
              </div>
              <p className="text-[11px] sm:text-xs text-white/65 mt-0.5 line-clamp-2 sm:line-clamp-none">
                {catalogError}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setBannerDismissed(true)}
              aria-label="Dismiss catalog notice"
              className="h-7 w-7 rounded-full glass-pill grid place-items-center text-white/55 hover:text-white transition cursor-pointer shrink-0"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {!hasRows ? (
        /* ── Skeleton loading state ── */
        <div>
          <SkeletonHero />
          <div className="relative z-10 space-y-2 -mt-16 md:-mt-20">
            <SkeletonRow count={7} variant="landscape" />
            <SkeletonRow count={9} variant="poster" />
            <SkeletonRow count={9} variant="poster" />
            <SkeletonRow count={9} variant="poster" />
          </div>
        </div>
      ) : (
        <>
          {hasHero && <HeroBanner compactTop={showBanner} />}
          <div className={`relative z-10 space-y-2 ${hasHero ? "-mt-16 md:-mt-20" : "pt-8"}`}>
            {continueMovies.length > 0 && (
              <ContentRow
                title="Continue Watching"
                movies={continueMovies}
                showProgress={true}
                priority={true}
              />
            )}
            {personalizedRows.length > 0
              ? personalizedRows.map((recRow, recIdx) => (
                  <ContentRow
                    key={recRow.id}
                    title={recRow.title}
                    movies={recRow.items}
                    priority={recIdx === 0}
                  />
                ))
              : instantForYou.length > 0 && (
                  <ContentRow title="Recommended for You" movies={instantForYou} priority={true} />
                )}
            {ROWS.map((r, rowIdx) => {
              const movies = moviesByIds(r.ids);
              if (movies.length === 0) return null;
              return (
                <ContentRow
                  key={r.title}
                  title={r.title}
                  movies={movies}
                  showProgress={r.title === "Continue Watching"}
                  priority={rowIdx === 0}
                />
              );
            })}
            <footer className="px-4 md:px-10 pt-10 pb-8 text-xs text-white/45">
              <div className="rounded-3xl glass-liquid px-6 py-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <p className="ame-kicker mb-1">MEOWMOVIES CINEMA</p>
                  <p>
                    © <span suppressHydrationWarning>{new Date().getFullYear()}</span> MeowMovies.
                    Metadata via{" "}
                    <Link to="/browse" className="underline text-white/75 hover:text-white">
                      TMDB
                    </Link>
                    {isDemo ? " (demo fallback)" : ""}.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Link
                    to="/movies"
                    className="rounded-full glass-pill px-3 py-1 text-white/70 hover:text-white transition"
                  >
                    Movies
                  </Link>
                  <Link
                    to="/tv-shows"
                    className="rounded-full glass-pill px-3 py-1 text-white/70 hover:text-white transition"
                  >
                    TV Shows
                  </Link>
                  <Link
                    to="/genres"
                    className="rounded-full glass-pill px-3 py-1 text-white/70 hover:text-white transition"
                  >
                    Genres
                  </Link>
                  <Link
                    to="/profile"
                    className="rounded-full glass-pill px-3 py-1 text-white/70 hover:text-white transition"
                  >
                    Glass Tuner
                  </Link>
                </div>
              </div>
            </footer>
          </div>
        </>
      )}
    </div>
  );
}
