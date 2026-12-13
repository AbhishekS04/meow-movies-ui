import { createFileRoute, Link, notFound, useNavigate } from "@tanstack/react-router";
import { useState, useEffect, useMemo, useRef } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Loader2,
  AlertTriangle,
  Film,
  Star,
  Heart,
  Users,
  Sparkles,
  Keyboard,
} from "lucide-react";
import { WatchShortcutsModal } from "@/components/WatchShortcutsModal";
import { createPartyRoom } from "@/lib/watch-party/sync-math";
import { MOVIES, fetchMovieDetails, getMovie, type Movie } from "@/data/movies";
import { BackendVideoPlayer } from "@/components/BackendVideoPlayer";
import { Button } from "@/components/ui/button";
import { MovieImage } from "@/components/MovieImage";
import { useWatchTimeTracker, parseRuntimeMins, reportPlaybackPosition } from "@/lib/watchProgress";
import { toggleWatchlist, isInWatchlist } from "@/lib/watchlist";
import { getItemRecommendations } from "@/lib/recommendations/service";
import { rankItemRecommendations } from "@/lib/recommendations/engine";
import {
  recordTitleInteraction,
  toTasteSnapshot,
  useUserTasteProfile,
} from "@/lib/recommendations/taste-profile";
import type { ScoredRecommendation } from "@/lib/recommendations/types";
import { DownloadButton } from "@/components/DownloadButton";
import { useAmeTheme } from "@/lib/ame-theme";
import { toastManager } from "@/components/ui/toast";

// Shown immediately while stream resolves — no blank screen
function WatchSkeleton() {
  return (
    <div className="bg-[#0a0a0a] min-h-dvh animate-pulse">
      <div className="px-4 md:px-8 pt-4 max-w-[1600px] mx-auto">
        <div className="aspect-video w-full rounded-xl bg-white/[0.06]" />
        <div className="mt-4 h-7 w-64 rounded-lg bg-white/[0.06]" />
        <div className="mt-2 h-4 w-48 rounded bg-white/[0.04]" />
      </div>
    </div>
  );
}

async function resolveWatchMovie(id: string): Promise<Movie> {
  const movie =
    getMovie(id, "movie") ??
    (await fetchMovieDetails(id).catch(() => null)) ??
    MOVIES.find((m) => m.id === id);
  if (!movie) throw notFound();
  return movie;
}

export const Route = createFileRoute("/watch/$id")({
  head: ({ loaderData }) => {
    const m = (loaderData as { movie: Movie } | undefined)?.movie;
    const posterUrl = m?.poster ? m.poster : undefined;
    return {
      meta: [
        { title: m ? `Watching ${m.title} — MeowMovies` : "Watch — MeowMovies" },
        ...(posterUrl
          ? [
              { property: "og:image", content: posterUrl },
              { name: "twitter:image", content: posterUrl },
              {
                property: "og:title",
                content: m ? `Watch ${m.title} on MeowMovies` : "MeowMovies",
              },
            ]
          : []),
      ],
    };
  },
  loader: async ({
    params,
  }): Promise<{
    movie: Movie;
    related: ScoredRecommendation[];
  }> => {
    const id = params.id?.trim();
    if (!id || !/^\d+$/.test(id)) throw notFound();

    const [movie, recRes] = await Promise.all([
      resolveWatchMovie(id),
      getItemRecommendations({
        id,
        mediaType: "movie",
        limit: 20,
        strictMediaType: true,
      }).catch(() => ({ items: [] as ScoredRecommendation[], collection: null })),
    ]);

    let related: ScoredRecommendation[] = recRes.items;

    if (related.length === 0) {
      const localMovies = MOVIES.filter(
        (m) =>
          m.id !== id &&
          (m.mediaType ?? "movie") === "movie" &&
          m.genres.some((g) => movie.genres.includes(g)),
      ).slice(0, 20);
      related = localMovies.map((m) => ({
        ...m,
        mediaType: "movie",
        score: 0.5,
        reason: m.genres[0] ? `More ${m.genres[0]}` : "Similar film",
      }));
    }

    return {
      movie,
      related,
    };
  },
  pendingComponent: WatchSkeleton,
  pendingMs: 0,
  component: Watch,
  notFoundComponent: () => (
    <div className="p-8 text-center min-h-dvh grid place-items-center">
      <div>
        <h1 className="text-2xl font-semibold">Title not found</h1>
        <p className="text-muted-foreground mt-2 text-sm">
          This movie isn&apos;t in our catalog or the link is invalid.
        </p>
        <Link to="/" className="text-primary mt-3 inline-block">
          Back to home
        </Link>
      </div>
    </div>
  ),
  errorComponent: ({ error }) => (
    <div className="p-8 text-center min-h-dvh grid place-items-center">
      <div>
        <h1 className="text-2xl font-semibold">Couldn&apos;t load this title</h1>
        <p className="text-muted-foreground mt-2 text-sm">{error.message}</p>
        <Link to="/" className="text-primary mt-3 inline-block">
          Back to home
        </Link>
      </div>
    </div>
  ),
});

function PlayerArea({
  movie,
  onEmbedPause,
  onEmbedPlay,
}: {
  movie: Movie;
  onEmbedPause?: (posSec?: number, durSec?: number) => void;
  onEmbedPlay?: (posSec?: number, durSec?: number) => void;
}) {
  return (
    <div className="relative w-full rounded-xl overflow-visible ring-1 ring-white/10 bg-black">
      <BackendVideoPlayer
        mediaType="movie"
        id={movie.id}
        title={movie.title}
        backdrop={movie.backdrop}
        poster={movie.poster}
        onEmbedPause={onEmbedPause}
        onEmbedPlay={onEmbedPlay}
      />
    </div>
  );
}

// ── Main Watch component ──────────────────────────────────────────────────────

function Watch() {
  const { movie, related: initialRelated } = Route.useLoaderData() as {
    movie: Movie;
    related: ScoredRecommendation[];
  };
  const tasteProfile = useUserTasteProfile();

  useEffect(() => {
    recordTitleInteraction(toTasteSnapshot(movie, "movie"), "watch");
  }, [movie]);

  const related = useMemo(() => {
    if (!initialRelated.length) return [];
    return rankItemRecommendations({
      seed: { ...movie, mediaType: "movie" },
      candidates: initialRelated.map((r) => ({ ...r, mediaType: "movie" })),
      profile: tasteProfile,
      limit: 20,
      mediaTypeFilter: "movie",
      excludeCompleted: true,
    });
  }, [initialRelated, movie, tasteProfile]);

  const [embedPaused, setEmbedPaused] = useState(false);
  const lastReportRef = useRef(0);
  const runtimeMins = parseRuntimeMins(movie.runtime);

  useWatchTimeTracker({
    id: movie.id,
    mediaType: "movie",
    runtimeMins,
    paused: embedPaused,
  });

  useEffect(() => {
    setEmbedPaused(false);
    lastReportRef.current = 0;
  }, [movie.id]);

  const navigate = useNavigate();
  const [inList, setInList] = useState(false);
  const [theaterMode, setTheaterMode] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  // Sync inList when navigating to a different movie
  useEffect(() => {
    setInList(isInWatchlist(movie.id, "movie"));
  }, [movie.id]);

  const handleListToggle = () => {
    toggleWatchlist(movie.id, "movie");
    setInList(isInWatchlist(movie.id, "movie"));
  };

  const currentIdx = related.findIndex((m) => m.id === movie.id);
  const prevMovie = currentIdx > 0 ? related[currentIdx - 1] : null;
  const nextMovie =
    currentIdx >= 0 && currentIdx < related.length - 1
      ? related[currentIdx + 1]
      : (related[0] ?? null);

  const { palette, setActiveArtwork } = useAmeTheme();

  useEffect(() => {
    setActiveArtwork(movie.backdrop || movie.poster);
    return () => setActiveArtwork(undefined);
  }, [movie.backdrop, movie.poster, setActiveArtwork]);

  // Watch Keyboard Shortcuts (F handled inside MovieEmbedPlayer; M: theater, N/P: next/prev, L: list, ?: help)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      const k = e.key.toLowerCase();
      if (k === "m") {
        e.preventDefault();
        setTheaterMode((v) => !v);
      } else if (k === "n" && nextMovie) {
        e.preventDefault();
        void navigate({ to: "/watch/$id", params: { id: nextMovie.id } });
      } else if (k === "p" && prevMovie) {
        e.preventDefault();
        void navigate({ to: "/watch/$id", params: { id: prevMovie.id } });
      } else if (k === "l") {
        e.preventDefault();
        const next = !isInWatchlist(movie.id, "movie");
        toggleWatchlist(movie.id, "movie");
        setInList(next);
        toastManager.add({
          title: next ? "Added to My List" : "Removed from My List",
          description: movie.title,
          type: next ? "success" : "info",
        });
      } else if (e.key === "?") {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [movie.id, movie.title, navigate, nextMovie, prevMovie]);

  return (
    <div className="relative min-h-dvh">
      {/* Ambient Theater Backdrop Dimmer */}
      {theaterMode && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-10 bg-black/75 transition-opacity duration-500"
        />
      )}

      <div className="relative flex flex-col xl:flex-row gap-0 px-3 sm:px-4 md:px-10 pt-3 sm:pt-4 pb-8 max-w-[1640px] mx-auto">
        {/* ── Left column ── */}
        <div className="flex-1 min-w-0">
          <div className="relative z-20">
            {/* Soft Ambient Glow Aura projected behind the player */}
            <div
              aria-hidden="true"
              className={`pointer-events-none absolute -inset-6 -z-10 rounded-[36px] blur-3xl transition-opacity duration-700 ${
                theaterMode ? "opacity-90" : "opacity-35"
              }`}
              style={{
                background: `radial-gradient(ellipse 80% 65% at 50% 45%, ${palette.ambientRgba}, transparent 75%)`,
              }}
            />
            <PlayerArea
              key={movie.id}
              movie={movie}
              onEmbedPause={(posSec, durSec) => {
                setEmbedPaused(true);
                if (posSec != null && posSec > 0) {
                  reportPlaybackPosition({
                    id: movie.id,
                    mediaType: "movie",
                    positionSec: posSec,
                    durationSec: durSec && durSec > 60 ? durSec : runtimeMins * 60,
                  });
                }
              }}
              onEmbedPlay={(posSec, durSec) => {
                setEmbedPaused(false);
                const now = Date.now();
                if (posSec != null && posSec > 0 && now - lastReportRef.current >= 5000) {
                  lastReportRef.current = now;
                  reportPlaybackPosition({
                    id: movie.id,
                    mediaType: "movie",
                    positionSec: posSec,
                    durationSec: durSec && durSec > 60 ? durSec : runtimeMins * 60,
                  });
                }
              }}
            />
          </div>

          {/* ── Controls bar ── */}
          <div
            className={`relative z-20 flex items-center gap-2 mt-4 mb-6 flex-wrap transition-opacity duration-500 ${
              theaterMode ? "opacity-35 hover:opacity-100 focus-within:opacity-100" : "opacity-100"
            }`}
          >
            {/* Prev */}
            <button
              type="button"
              onClick={() =>
                prevMovie && void navigate({ to: "/watch/$id", params: { id: prevMovie.id } })
              }
              disabled={!prevMovie}
              className="flex items-center gap-1.5 h-9 px-3.5 rounded-full glass-pill text-sm font-medium text-white/85
                         hover:text-white hover:bg-white/[0.12] disabled:opacity-30 disabled:cursor-not-allowed transition cursor-pointer"
            >
              <ChevronLeft className="h-4 w-4" />
              <span className="hidden sm:inline">Previous</span>
            </button>

            {/* Next */}
            <button
              type="button"
              onClick={() =>
                nextMovie && void navigate({ to: "/watch/$id", params: { id: nextMovie.id } })
              }
              disabled={!nextMovie}
              className="flex items-center gap-1.5 h-9 px-4 rounded-full text-sm font-semibold
                         disabled:opacity-30 disabled:cursor-not-allowed transition shadow-md cursor-pointer"
              style={{
                backgroundColor: palette.accent,
                color: palette.onAccent,
                boxShadow: `0 6px 20px ${palette.glowBg}`,
              }}
            >
              <span className="hidden sm:inline">Next</span>
              <ChevronRight className="h-4 w-4" />
            </button>

            {/* Ambient Cinema Mode ("Lights Off") */}
            <button
              type="button"
              onClick={() => setTheaterMode((v) => !v)}
              title="Toggle Ambient Cinema Mode (M)"
              className={`flex items-center gap-1.5 h-9 px-3.5 rounded-full border text-sm font-medium transition cursor-pointer ${
                theaterMode
                  ? "bg-white text-black border-white shadow-sm"
                  : "glass-pill text-white/80 hover:text-white hover:bg-white/[0.12]"
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{theaterMode ? "Lights On" : "Theater"}</span>
            </button>

            {/* Add to List */}
            <button
              type="button"
              id="add-to-list-btn"
              onClick={() => {
                const next = !inList;
                handleListToggle();
                toastManager.add({
                  title: next ? "Added to My List" : "Removed from My List",
                  description: movie.title,
                  type: next ? "success" : "info",
                });
              }}
              title={inList ? "Remove from My List (L)" : "Add to My List (L)"}
              className={`flex items-center gap-1.5 h-9 px-3.5 rounded-full border text-sm font-medium transition-all duration-200 cursor-pointer ${
                inList
                  ? "text-white shadow-sm"
                  : "glass-pill text-white/75 hover:bg-white/[0.12] hover:text-white"
              }`}
              style={
                inList
                  ? {
                      backgroundColor: `color-mix(in srgb, ${palette.accent} 24%, transparent)`,
                      borderColor: palette.accentBorder,
                      color: palette.accentSoft,
                    }
                  : undefined
              }
            >
              <Heart
                className={`h-4 w-4 transition-all duration-200 ${inList ? "fill-current" : ""}`}
              />
              <span className="hidden sm:inline">{inList ? "In List" : "My List"}</span>
            </button>

            {/* Download Button */}
            <DownloadButton title={movie.title} year={movie.year} type="movie" />

            {/* Watch Party Button */}
            <button
              type="button"
              onClick={() => {
                void (async () => {
                  const code = await createPartyRoom({
                    media: {
                      kind: "movie",
                      id: movie.id,
                      title: movie.title,
                      poster: movie.poster,
                      backdrop: movie.backdrop,
                    },
                  });
                  void navigate({ to: "/party/$code", params: { code } });
                })();
              }}
              className="flex items-center gap-1.5 h-9 px-3.5 rounded-full glass-pill text-sm font-medium text-white/85 hover:bg-white/[0.14] hover:text-white transition cursor-pointer"
            >
              <Users className="h-4 w-4 text-primary" />
              <span className="hidden sm:inline">Watch Party</span>
            </button>

            {/* Shortcuts HUD */}
            <button
              type="button"
              onClick={() => setShortcutsOpen(true)}
              aria-label="Keyboard shortcuts"
              title="Keyboard shortcuts (?)"
              className="hidden sm:grid h-9 w-9 place-items-center rounded-full glass-pill text-white/70 hover:text-white hover:bg-white/[0.14] transition cursor-pointer"
            >
              <Keyboard className="h-4 w-4" />
            </button>

            {/* Position */}
            {related.length > 1 && (
              <span className="rounded-full glass-pill px-3 py-1 text-xs text-white/60 ml-auto">
                {currentIdx >= 0 ? currentIdx + 1 : "—"} of {related.length}
              </span>
            )}
          </div>

          {/* ── Movie info ── */}
          <div
            className={`rounded-3xl glass-liquid p-5 sm:p-6 transition-opacity duration-500 ${
              theaterMode ? "opacity-30 hover:opacity-100" : "opacity-100"
            }`}
          >
            <p className="ame-kicker mb-1">{movie.genres[0] ?? "Movie"}</p>
            <h1 className="text-2xl md:text-3xl font-bold ame-display text-white mb-2.5">
              {movie.title}
            </h1>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-sm text-white/65 mb-3">
              <span className="inline-flex items-center gap-1 rounded-full glass-pill px-2.5 py-0.5 text-amber-300 font-semibold text-xs">
                <Star className="h-3.5 w-3.5 fill-current" /> {movie.rating}
              </span>
              <span>•</span>
              <span>{movie.year}</span>
              <span>•</span>
              <span>{movie.runtime}</span>
              <span>•</span>
              <span className="px-2 py-0.5 rounded-md glass-pill text-xs text-white/80">
                {movie.maturity}
              </span>
              {movie.genres.map((g) => (
                <Link
                  key={g}
                  to="/genres/$slug"
                  params={{ slug: g.toLowerCase() }}
                  className="px-2.5 py-0.5 rounded-full glass-pill text-xs text-white/80 hover:text-white hover:bg-white/15 transition-colors"
                >
                  {g}
                </Link>
              ))}
            </div>
            <p className="text-sm text-white/75 leading-relaxed max-w-3xl">{movie.description}</p>
          </div>
        </div>

        {/* ── Right column: Related (xl sidebar) ── */}
        <aside
          className={`xl:w-[320px] xl:ml-5 shrink-0 mt-6 xl:mt-0 transition-opacity duration-500 ${
            theaterMode ? "opacity-25 hover:opacity-100" : "opacity-100"
          }`}
        >
          <div className="xl:sticky xl:top-20 rounded-3xl glass-liquid overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3.5 border-b border-white/[0.08]">
              <div className="flex items-center gap-2">
                <Film className="h-4 w-4" style={{ color: palette.accent }} />
                <span className="text-sm font-semibold text-white">Up Next</span>
              </div>
              <span className="text-xs text-white/50">{related.length} titles</span>
            </div>

            {/* Desktop: vertical scroll list */}
            <div className="hidden xl:block overflow-y-auto max-h-[calc(100vh-180px)] scrollbar-hide divide-y divide-white/[0.05]">
              {related.map((m, i) => {
                const isActive = m.id === movie.id;
                return (
                  <Link
                    key={m.id}
                    to="/watch/$id"
                    params={{ id: m.id }}
                    preload="intent"
                    className={`flex items-center gap-3 px-3.5 py-2.5 transition-colors group ${
                      isActive
                        ? "bg-white/[0.11] border-l-2"
                        : "hover:bg-white/[0.06] border-l-2 border-transparent"
                    }`}
                    style={isActive ? { borderLeftColor: palette.accent } : undefined}
                  >
                    <span
                      className="text-xs font-bold w-5 shrink-0 text-center"
                      style={
                        isActive
                          ? { color: palette.accentSoft }
                          : { color: "rgba(255,255,255,0.45)" }
                      }
                    >
                      {i + 1}
                    </span>
                    <div className="h-12 w-20 rounded-lg overflow-hidden shrink-0 bg-surface ring-1 ring-white/10">
                      <MovieImage
                        src={m.poster}
                        alt={m.title}
                        kind="poster"
                        placeholderSeed={Number(m.id) || i}
                        className="h-full w-full object-cover group-hover:scale-105 transition-transform duration-300"
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p
                        className={`text-xs font-semibold truncate leading-snug ${isActive ? "text-white" : "text-white/90"}`}
                      >
                        {m.title}
                      </p>
                      <p className="text-[11px] text-white/50 mt-0.5 truncate">
                        {m.year || "—"} · ★ {m.rating}
                        {m.reason ? ` · ${m.reason}` : ""}
                      </p>
                    </div>
                    {isActive && (
                      <div
                        className="h-6 w-6 rounded-full grid place-items-center shrink-0"
                        style={{ backgroundColor: palette.accent, color: palette.onAccent }}
                      >
                        <ChevronRight className="h-3.5 w-3.5" />
                      </div>
                    )}
                  </Link>
                );
              })}
            </div>

            {/* Mobile: horizontal scroll strip */}
            <div className="xl:hidden flex gap-3 overflow-x-auto scrollbar-hide px-3.5 py-3.5">
              {related.map((m, i) => {
                const isActive = m.id === movie.id;
                return (
                  <Link
                    key={m.id}
                    to="/watch/$id"
                    params={{ id: m.id }}
                    preload="intent"
                    className={`flex-shrink-0 w-24 rounded-xl overflow-hidden ring-1 transition-all ${
                      isActive ? "ring-white/60" : "ring-white/10 hover:ring-white/30"
                    }`}
                  >
                    <div className="aspect-[2/3] bg-surface">
                      <MovieImage
                        src={m.poster}
                        alt={m.title}
                        kind="poster"
                        placeholderSeed={Number(m.id) || i}
                        className="h-full w-full object-cover"
                      />
                    </div>
                    <div className="p-1.5">
                      <p
                        className={`text-[10px] font-semibold truncate leading-snug ${isActive ? "text-white" : "text-white/80"}`}
                      >
                        {m.title}
                      </p>
                      <p className="text-[9px] text-white/50">★ {m.rating}</p>
                    </div>
                  </Link>
                );
              })}
            </div>
          </div>
        </aside>
      </div>
      <WatchShortcutsModal open={shortcutsOpen} onOpenChange={setShortcutsOpen} />
    </div>
  );
}
