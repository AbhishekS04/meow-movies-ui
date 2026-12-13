/**
 * watch.tv.$id.tsx — Bulletproof TV Show Watch Page
 * Route: /watch/tv/$id
 */
import { createFileRoute, Link, notFound, useRouter, useNavigate } from "@tanstack/react-router";
import { useState, useEffect, useRef, useMemo } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Loader2,
  AlertTriangle,
  Tv,
  Star,
  Play,
  RefreshCw,
  Heart,
  Film,
  Sparkles,
  Check,
  Keyboard,
} from "lucide-react";
import { BackendVideoPlayer } from "@/components/BackendVideoPlayer";
import { getShowDetails, getSeasonEpisodes } from "@/routes/api/tv/$id";
import { MOVIES } from "@/data/movies";
import { MovieImage } from "@/components/MovieImage";
import {
  getTvLastPosition,
  useWatchTimeTracker,
  markTvWatchStarted,
  markEpisodeWatched,
  reportPlaybackPosition,
  toggleEpisodeWatched,
  useWatchedEpisodes,
} from "@/lib/watchProgress";
import { WatchShortcutsModal } from "@/components/WatchShortcutsModal";
import { toggleWatchlist, isInWatchlist } from "@/lib/watchlist";
import { upsert } from "@/data/movies";
import { DownloadButton } from "@/components/DownloadButton";
import { getLocationSearch, replaceLocationSearch } from "@/lib/location-search";
import { useAmeTheme } from "@/lib/ame-theme";
import { FilterSelect } from "@/components/ui/FilterSelect";
import { toastManager } from "@/components/ui/toast";

// ─── Types ───────────────────────────────────────────────────────────────────

type TvShow = {
  id: string;
  name: string;
  overview: string;
  poster: string;
  backdrop: string;
  rating: number;
  year: number;
  genres: string[];
  seasons: TvSeason[];
  imdbId: string | null;
  cast?: { id?: number; name: string; role: string; photo: string }[];
  creator?: string;
};
type TvSeason = { seasonNumber: number; name: string; episodeCount: number };
type TvEpisode = {
  episodeNumber: number;
  name: string;
  overview: string;
  airDate: string;
  still: string;
  runtime: number;
  rating: number;
};
type Recommendation = {
  id: string;
  title: string;
  poster: string;
  year: number;
  rating: number;
  mediaType: "movie" | "tv";
  reason?: string;
  genres?: string[];
  language?: string;
  voteCount?: number;
  scored?: ScoredRecommendation;
};

import { getItemRecommendations } from "@/lib/recommendations/service";
import { rankItemRecommendations } from "@/lib/recommendations/engine";
import {
  recordTitleInteraction,
  toTasteSnapshot,
  useUserTasteProfile,
} from "@/lib/recommendations/taste-profile";
import type { ScoredRecommendation } from "@/lib/recommendations/types";

// ─── Data loaders ─────────────────────────────────────────────────────────────

async function loadShow(id: string): Promise<TvShow> {
  if (typeof window === "undefined") {
    try {
      return await getShowDetails(id);
    } catch (err) {
      const fallback = MOVIES.find((m) => m.id === id);
      if (fallback) {
        return {
          id,
          name: fallback.title,
          overview: fallback.description,
          poster: fallback.poster,
          backdrop: fallback.backdrop,
          rating: fallback.rating,
          year: fallback.year,
          genres: fallback.genres,
          seasons: [{ seasonNumber: 1, name: "Season 1", episodeCount: 2 }],
          imdbId: null,
        };
      }
      throw err;
    }
  }
  try {
    const res = await fetch(`/api/tv/${id}`, {
      signal: AbortSignal.timeout(10_000),
      headers: { accept: "application/json" },
    });
    if (!res.ok) throw new Error(`Failed to load TV show: ${res.status}`);
    return (await res.json()) as TvShow;
  } catch (err) {
    const fallback = MOVIES.find((m) => m.id === id);
    if (fallback) {
      return {
        id,
        name: fallback.title,
        overview: fallback.description,
        poster: fallback.poster,
        backdrop: fallback.backdrop,
        rating: fallback.rating,
        year: fallback.year,
        genres: fallback.genres,
        seasons: [{ seasonNumber: 1, name: "Season 1", episodeCount: 2 }],
        imdbId: null,
      };
    }
    throw err;
  }
}

async function loadEpisodes(showId: string, season: number): Promise<TvEpisode[]> {
  try {
    if (typeof window === "undefined") {
      const payload = await getSeasonEpisodes(showId, season);
      return payload.episodes;
    }
    const res = await fetch(`/api/tv/${showId}?season=${season}`, {
      signal: AbortSignal.timeout(10_000),
      headers: { accept: "application/json" },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as TvEpisode[];
  } catch {
    return [];
  }
}

function TvWatchError({ error, reset }: { error: unknown; reset: () => void }) {
  const router = useRouter();
  return (
    <div className="min-h-dvh grid place-items-center text-center px-4">
      <div className="max-w-md">
        <AlertTriangle className="h-12 w-12 text-amber-400 mx-auto mb-4" />
        <h1 className="text-xl font-semibold">Couldn&apos;t load this show</h1>
        <p className="text-muted-foreground mt-2 text-sm">
          {error instanceof Error ? error.message : "Something went wrong loading this TV show."}
        </p>
        <div className="flex gap-3 justify-center mt-6">
          <button
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="inline-flex items-center gap-2 h-10 px-5 rounded-full bg-primary text-white text-sm font-semibold hover:bg-primary/90 transition"
          >
            <RefreshCw className="h-4 w-4" /> Try again
          </button>
          <Link
            to="/"
            className="inline-flex items-center h-10 px-5 rounded-full border border-white/20 text-sm font-medium hover:bg-white/5 transition"
          >
            Go home
          </Link>
        </div>
      </div>
    </div>
  );
}

export const Route = createFileRoute("/watch/tv/$id")({
  head: ({ loaderData }) => {
    const show = (loaderData as { show: TvShow } | undefined)?.show;
    return { meta: [{ title: show ? `${show.name} — MeowMovies` : "Watch TV — MeowMovies" }] };
  },

  loader: async ({
    params,
    location,
  }): Promise<{
    show: TvShow;
    episodes: TvEpisode[];
    recommendations: Recommendation[];
    initialSeason: number;
  }> => {
    const id = params.id?.trim();
    if (!id || !/^\d+$/.test(id)) throw notFound();

    // location.search is already parsed by the router (works for browser and
    // hash history alike) — no window access here.
    const sp = (location.search ?? {}) as Record<string, unknown>;
    const requestedSeason = Number(sp.s);
    const season =
      Number.isFinite(requestedSeason) && requestedSeason >= 1 ? Math.floor(requestedSeason) : 1;

    // Launch show, initial season episodes, and recommendations concurrently (eliminates sequential waterfall)
    const showPromise = (async (): Promise<TvShow> => {
      try {
        return await loadShow(id);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "";
        if (msg.includes("404")) throw notFound();
        throw err;
      }
    })();

    const [show, episodes, recommendations] = await Promise.all([
      showPromise,
      loadEpisodes(id, season),
      (async (): Promise<Recommendation[]> => {
        try {
          const res = await getItemRecommendations({
            id,
            mediaType: "tv",
            limit: 20,
            strictMediaType: true,
          });
          return res.items.map((r) => ({
            id: r.id,
            title: r.title,
            poster: r.poster,
            year: r.year,
            rating: r.rating,
            mediaType: r.mediaType,
            reason: r.reason,
            genres: r.genres,
            language: r.language,
            voteCount: r.voteCount,
            scored: r,
          }));
        } catch {
          return [];
        }
      })(),
    ]);

    if (!show.seasons.length) throw notFound();
    return { show, episodes, recommendations, initialSeason: season };
  },

  pendingMs: 0,
  pendingComponent: () => (
    <div className="bg-[#0a0a0a] min-h-dvh animate-pulse px-4 md:px-8 pt-4 max-w-[1700px] mx-auto">
      <div className="aspect-video w-full rounded-xl bg-white/[0.06]" />
      <div className="mt-4 h-7 w-64 rounded-lg bg-white/[0.06]" />
      <div className="mt-2 h-4 w-48 rounded bg-white/[0.04]" />
    </div>
  ),

  notFoundComponent: () => (
    <div className="min-h-dvh grid place-items-center text-center px-4">
      <div>
        <div className="text-5xl mb-4">📺</div>
        <h1 className="text-2xl font-semibold">TV show not found</h1>
        <p className="text-muted-foreground mt-2 text-sm">
          This title isn&apos;t in our catalog or the link is invalid.
        </p>
        <Link to="/" className="text-primary mt-4 inline-block hover:underline">
          ← Back to home
        </Link>
      </div>
    </div>
  ),

  errorComponent: TvWatchError,

  component: TvWatch,
});

// ─── Episode card ─────────────────────────────────────────────────────────────

function EpisodeCard({
  ep,
  active,
  watched,
  onClick,
  onToggleWatched,
}: {
  ep: TvEpisode;
  active: boolean;
  watched: boolean;
  onClick: () => void;
  onToggleWatched: () => void;
}) {
  return (
    <div
      className={`flex items-start gap-3 p-2.5 rounded-xl text-left transition-all w-full group
        ${active ? "bg-primary/20 ring-1 ring-primary/40" : "hover:bg-white/[0.06] ring-1 ring-transparent"}`}
    >
      <button
        type="button"
        onClick={onClick}
        className="flex items-start gap-3 flex-1 min-w-0 text-left cursor-pointer"
      >
        <div className="relative w-28 shrink-0 aspect-video rounded-md overflow-hidden bg-white/[0.06]">
          {ep.still ? (
            <MovieImage
              src={ep.still}
              alt={ep.name}
              kind="backdrop"
              className="w-full h-full object-cover"
              loading="lazy"
            />
          ) : (
            <div className="w-full h-full grid place-items-center">
              <Tv className="h-6 w-6 text-white/20" />
            </div>
          )}
          {active && (
            <div className="absolute inset-0 bg-black/50 grid place-items-center">
              <Play className="h-5 w-5 text-white fill-current" />
            </div>
          )}
          <span className="absolute bottom-1 right-1 text-[10px] font-bold bg-black/70 px-1.5 rounded text-white">
            E{ep.episodeNumber}
          </span>
        </div>
        <div className="flex-1 min-w-0 pt-0.5">
          <p
            className={`text-xs font-semibold line-clamp-1 ${active ? "text-primary" : "text-white/90 group-hover:text-white"}`}
          >
            {ep.name}
          </p>
          {ep.airDate && <p className="text-[11px] text-muted-foreground mt-0.5">{ep.airDate}</p>}
          {ep.overview && (
            <p className="text-[11px] text-muted-foreground mt-1 line-clamp-2 leading-relaxed">
              {ep.overview}
            </p>
          )}
        </div>
      </button>
      <button
        type="button"
        onClick={onToggleWatched}
        title={watched ? "Marked watched (click to undo)" : "Mark episode watched"}
        aria-label={watched ? "Mark episode unwatched" : "Mark episode watched"}
        className={`shrink-0 mt-1 h-6 w-6 rounded-full grid place-items-center border transition cursor-pointer ${
          watched
            ? "bg-emerald-500/20 border-emerald-400/50 text-emerald-300"
            : "bg-white/[0.04] border-white/15 text-white/35 hover:text-white"
        }`}
      >
        <Check className="h-3 w-3" />
      </button>
    </div>
  );
}

// ─── Recommendation card ──────────────────────────────────────────────────────

function RecommendationCard({ rec }: { rec: Recommendation }) {
  const to = rec.mediaType === "movie" ? "/watch/$id" : "/watch/tv/$id";
  return (
    <Link
      to={to as "/watch/$id"}
      params={{ id: rec.id }}
      preload="intent"
      className="flex items-center gap-3 p-2.5 rounded-lg hover:bg-white/[0.06] transition-all group ring-1 ring-transparent hover:ring-white/10"
    >
      <div className="relative w-14 shrink-0 aspect-[2/3] rounded-md overflow-hidden bg-white/[0.06]">
        {rec.poster ? (
          <img
            src={rec.poster}
            alt={rec.title}
            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
            loading="lazy"
          />
        ) : (
          <div className="w-full h-full grid place-items-center">
            {rec.mediaType === "tv" ? (
              <Tv className="h-5 w-5 text-white/20" />
            ) : (
              <Film className="h-5 w-5 text-white/20" />
            )}
          </div>
        )}
        {/* Media type badge */}
        <span
          className={`absolute top-1 left-1 text-[8px] font-bold px-1 py-0.5 rounded ${
            rec.mediaType === "tv" ? "bg-blue-500/80" : "bg-primary/80"
          } text-white`}
        >
          {rec.mediaType === "tv" ? "TV" : "MV"}
        </span>
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-xs font-semibold line-clamp-2 text-white/90 group-hover:text-white leading-snug">
          {rec.title}
        </p>
        <div className="flex items-center gap-1.5 mt-1 truncate">
          {rec.year > 0 && <span className="text-[10px] text-muted-foreground">{rec.year}</span>}
          {rec.rating > 0 && (
            <span className="flex items-center gap-0.5 text-[10px] text-yellow-400 font-medium">
              <Star className="h-2.5 w-2.5 fill-current" />
              {rec.rating.toFixed(1)}
            </span>
          )}
          {rec.reason && <span className="text-[10px] text-white/45 truncate">· {rec.reason}</span>}
        </div>
      </div>
      <ChevronRight className="h-3.5 w-3.5 text-white/20 group-hover:text-white/60 shrink-0 transition-colors" />
    </Link>
  );
}

// ─── Main component ───────────────────────────────────────────────────────────

function TvWatch() {
  const {
    show,
    episodes: initEps,
    recommendations: initialRecommendations,
    initialSeason,
  } = Route.useLoaderData() as {
    show: TvShow;
    episodes: TvEpisode[];
    recommendations: Recommendation[];
    initialSeason: number;
  };
  const tasteProfile = useUserTasteProfile();

  const recommendations = useMemo(() => {
    const candidates = initialRecommendations
      .map((r) => r.scored)
      .filter((x): x is ScoredRecommendation => Boolean(x));
    if (!candidates.length) return initialRecommendations;
    const ranked = rankItemRecommendations({
      seed: {
        id: show.id,
        title: show.name,
        year: show.year,
        runtime: "45m",
        rating: show.rating,
        maturity: "TV-14",
        genres: show.genres,
        description: show.overview,
        backdrop: show.backdrop,
        poster: show.poster,
        cast: show.cast ?? [],
        director: show.creator ?? "—",
        directorOrCreator: show.creator && show.creator !== "—" ? show.creator : undefined,
        castNames: (show.cast ?? []).map((c) => c.name),
        language: "en",
        country: "",
        studio: "",
        mediaType: "tv",
      },
      candidates,
      profile: tasteProfile,
      limit: 20,
      mediaTypeFilter: "tv",
      excludeCompleted: true,
    });
    return ranked.map((r) => ({
      id: r.id,
      title: r.title,
      poster: r.poster,
      year: r.year,
      rating: r.rating,
      mediaType: r.mediaType,
      reason: r.reason,
      genres: r.genres,
      language: r.language,
      voteCount: r.voteCount,
      scored: r,
    }));
  }, [initialRecommendations, show, tasteProfile]);

  // 2.4 / 1.1 SSR HYDRATION FIX:
  // Never read window.location.search or localStorage in the render body.
  // The loader parses ?s= from the router location (hash-aware on mobile), so
  // initialSeason is the canonical first value on both server and client.
  const [season, setSeason] = useState(initialSeason);
  const [episode, setEpisode] = useState(1);
  const [episodes, setEpisodes] = useState<TvEpisode[]>(initEps);
  const [loadingEps, setLoadingEps] = useState(false);
  const [showPanel, setShowPanel] = useState(true);
  const [panelTab, setPanelTab] = useState<"episodes" | "recommendations">("episodes");
  const [inList, setInList] = useState(false);
  const [isReady, setIsReady] = useState(false);
  const [theaterMode, setTheaterMode] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [unwatchedOnly, setUnwatchedOnly] = useState(false);
  const [embedPaused, setEmbedPaused] = useState(false);
  const [nextEpCountdown, setNextEpCountdown] = useState<number | null>(null);
  const lastReportRef = useRef(0);
  const watchedEpisodes = useWatchedEpisodes(show.id);
  // Resuming saved progress changes season programmatically; don't reset that
  // episode to 1 the way a deliberate season switch does.
  const keepRestoredEpisode = useRef(false);

  useEffect(() => {
    setInList(isInWatchlist(show.id, "tv"));
  }, [show.id]);

  const handleListToggle = () => {
    toggleWatchlist(show.id, "tv");
    setInList(isInWatchlist(show.id, "tv"));
  };

  // Upsert show details into in-memory catalog cache for synchronous lookups
  useEffect(() => {
    if (typeof window === "undefined") return;
    upsert({
      id: show.id,
      title: show.name,
      year: show.year,
      runtime: "45 min",
      rating: show.rating,
      maturity: "TV-14",
      genres: show.genres,
      description: show.overview,
      backdrop: show.backdrop,
      poster: show.poster,
      cast: [],
      director: "—",
      language: "en",
      country: "",
      studio: "",
      mediaType: "tv",
    });
    recordTitleInteraction(
      toTasteSnapshot(
        {
          id: show.id,
          title: show.name,
          year: show.year,
          rating: show.rating,
          genres: show.genres,
          poster: show.poster,
          backdrop: show.backdrop,
          language: "en",
          cast: show.cast ?? [],
          director: show.creator ?? "—",
        },
        "tv",
      ),
      "watch",
    );
  }, [show]);

  // Sync / restore state whenever show.id changes (initial mount AND recommendation navigation).
  const loadedEpisodeKeyRef = useRef<string>(`${show.id}:${initialSeason}`);
  const pendingShowSeasonRef = useRef<{ showId: string; season: number } | null>(null);
  const prevShowId = useRef<string | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const sp = getLocationSearch();
    const urlEp = Number(sp.get("e") || 0);
    const urlS = Number(sp.get("s") || 0);

    let targetSeason = urlS > 0 ? urlS : initialSeason;
    let targetEpisode = urlEp > 0 ? urlEp : 1;

    // Only restore the last-watched position when the URL doesn't say where to go.
    if (!(urlS > 0) && !(urlEp > 0)) {
      const savedPos = getTvLastPosition(show.id);
      if (savedPos) {
        targetSeason = savedPos.season;
        targetEpisode = savedPos.episode;
      }
    }

    // When navigating from another TV show while this route stays mounted,
    // immediately seed episodes from the new show's loader and reset season tracking.
    if (prevShowId.current !== null && prevShowId.current !== show.id) {
      loadedEpisodeKeyRef.current = `${show.id}:${initialSeason}`;
      setEpisodes(initEps);
    }
    prevShowId.current = show.id;

    if (targetSeason !== season) {
      keepRestoredEpisode.current = true;
      pendingShowSeasonRef.current = { showId: show.id, season: targetSeason };
      setSeason(targetSeason);
    } else {
      pendingShowSeasonRef.current = null;
    }
    setEpisode(targetEpisode);
    markTvWatchStarted(show.id, targetSeason, targetEpisode);
    setIsReady(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [show.id]);

  // Mark TV watch started on episode/season change when ready
  useEffect(() => {
    if (!isReady || typeof window === "undefined") return;
    markTvWatchStarted(show.id, season, episode);
  }, [season, episode, show.id, isReady]);

  const currentEp = episodes.find((ep) => ep.episodeNumber === episode) ?? episodes[0];
  const currentSeason = show.seasons.find((s) => s.seasonNumber === season);

  const epRuntimeMins = currentEp?.runtime || 45;

  // Track watch progress once position is ready
  useWatchTimeTracker({
    id: show.id,
    mediaType: "tv",
    season,
    episode,
    runtimeMins: epRuntimeMins,
    enabled: isReady,
    paused: embedPaused,
  });

  useEffect(() => {
    setEmbedPaused(false);
    setNextEpCountdown(null);
    lastReportRef.current = 0;
  }, [show.id, season, episode]);

  // Sync URL when s/e change
  useEffect(() => {
    if (typeof window === "undefined") return;
    replaceLocationSearch({ s: season, e: episode });
  }, [season, episode]);

  // Load new season's episodes (skipping stale season commits during show-to-show navigation)
  useEffect(() => {
    const pending = pendingShowSeasonRef.current;
    if (pending && pending.showId === show.id && pending.season !== season) {
      return;
    }
    if (pending && pending.showId === show.id && pending.season === season) {
      pendingShowSeasonRef.current = null;
    }
    const targetKey = `${show.id}:${season}`;
    if (loadedEpisodeKeyRef.current === targetKey) {
      keepRestoredEpisode.current = false;
      return;
    }
    loadedEpisodeKeyRef.current = targetKey;

    let cancelled = false;
    setLoadingEps(true);
    const keepEpisode = keepRestoredEpisode.current;
    keepRestoredEpisode.current = false;
    loadEpisodes(show.id, season)
      .then((eps) => {
        if (cancelled) return;
        setEpisodes(eps);
        if (!keepEpisode) setEpisode(1);
      })
      .finally(() => {
        if (!cancelled) setLoadingEps(false);
      });
    return () => {
      cancelled = true;
    };
  }, [season, show.id]);

  // Build TV-specific sources for each season/episode
  const { palette, setActiveArtwork } = useAmeTheme();

  useEffect(() => {
    setActiveArtwork(show.backdrop || show.poster);
    return () => setActiveArtwork(undefined);
  }, [show.backdrop, show.poster, setActiveArtwork]);

  const navigate = useNavigate();
  const handleBack = () => {
    if (typeof window !== "undefined" && window.history.length > 1) {
      window.history.back();
    } else {
      void navigate({ to: "/" });
    }
  };

  const hasPrev = episodes.some((ep) => ep.episodeNumber === episode - 1);
  const hasNext = episodes.some((ep) => ep.episodeNumber === episode + 1);
  const nextEpisodeObj = episodes.find((ep) => ep.episodeNumber === episode + 1);

  // Auto-advance countdown for Next Episode
  useEffect(() => {
    if (nextEpCountdown === null) return;
    if (nextEpCountdown <= 0) {
      setNextEpCountdown(null);
      if (hasNext) setEpisode((e) => e + 1);
      return;
    }
    const timer = setTimeout(() => {
      setNextEpCountdown((c) => (c !== null ? c - 1 : null));
    }, 1000);
    return () => clearTimeout(timer);
  }, [nextEpCountdown, hasNext]);
  const visibleEpisodes = unwatchedOnly
    ? episodes.filter((ep) => !watchedEpisodes.has(`S${season}E${ep.episodeNumber}`))
    : episodes;

  // Watch Keyboard Shortcuts (F handled in MovieEmbedPlayer; M: theater, N/P: next/prev ep, L: list, ?: help)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      const k = e.key.toLowerCase();
      if (k === "m") {
        e.preventDefault();
        setTheaterMode((v) => !v);
      } else if (k === "n" && hasNext) {
        e.preventDefault();
        setEpisode((ep) => ep + 1);
      } else if (k === "p" && hasPrev) {
        e.preventDefault();
        setEpisode((ep) => ep - 1);
      } else if (k === "l") {
        e.preventDefault();
        const next = !isInWatchlist(show.id, "tv");
        toggleWatchlist(show.id, "tv");
        setInList(next);
        toastManager.add({
          title: next ? "Added to My List" : "Removed from My List",
          description: show.name,
          type: next ? "success" : "info",
        });
      } else if (e.key === "?") {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [hasNext, hasPrev, show.id, show.name]);

  return (
    <div className="relative min-h-dvh">
      {theaterMode && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-10 bg-black/75 transition-opacity duration-500"
        />
      )}

      <div className="relative flex flex-col xl:flex-row gap-0 px-3 sm:px-4 md:px-10 pt-3 sm:pt-4 pb-8 max-w-[1640px] mx-auto">
        {/* ── Left: Player ── */}
        <div className="flex-1 min-w-0 xl:pr-5">
          {/* Back + breadcrumb */}
          <div
            className={`flex items-center gap-3 mb-3 flex-wrap transition-opacity duration-500 ${
              theaterMode ? "opacity-30 hover:opacity-100" : "opacity-100"
            }`}
          >
            <button
              type="button"
              onClick={handleBack}
              className="flex items-center gap-1 rounded-full glass-pill px-3 py-1 text-xs font-medium text-white/75 hover:text-white transition-colors cursor-pointer"
            >
              <ChevronLeft className="h-3.5 w-3.5" /> Back
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <Tv className="h-4 w-4 text-sky-400 shrink-0" />
              <Link
                to="/tv/$id"
                params={{ id: show.id }}
                className="font-semibold text-white/95 hover:underline truncate"
              >
                {show.name}
              </Link>
              <span className="rounded-full glass-pill px-2 py-0.5 text-xs text-white/75 shrink-0">
                S{season} E{episode}
              </span>
              {currentEp && <span className="text-white/55 truncate">· {currentEp.name}</span>}
            </div>
          </div>

          {/* Player — key forces full remount on episode change */}
          <div
            key={`${show.id}-${season}-${episode}`}
            className="relative w-full overflow-visible z-20"
          >
            <div
              aria-hidden="true"
              className={`pointer-events-none absolute -inset-6 -z-10 rounded-[36px] blur-3xl transition-opacity duration-700 ${
                theaterMode ? "opacity-90" : "opacity-35"
              }`}
              style={{
                background: `radial-gradient(ellipse 80% 65% at 50% 45%, ${palette.ambientRgba}, transparent 75%)`,
              }}
            />
            <BackendVideoPlayer
              mediaType="tv"
              id={show.id}
              title={`${show.name} S${season}E${episode}`}
              season={season}
              episode={episode}
              imdbId={show.imdbId}
              backdrop={show.backdrop}
              poster={show.poster}
              onEmbedPause={(posSec, durSec) => {
                setEmbedPaused(true);
                if (posSec != null && posSec > 0) {
                  reportPlaybackPosition({
                    id: show.id,
                    mediaType: "tv",
                    season,
                    episode,
                    positionSec: posSec,
                    durationSec: durSec && durSec > 60 ? durSec : epRuntimeMins * 60,
                  });
                }
              }}
              onEmbedPlay={(posSec, durSec) => {
                setEmbedPaused(false);
                const effectiveDur = durSec && durSec > 60 ? durSec : epRuntimeMins * 60;
                const now = Date.now();
                if (posSec != null && posSec > 0 && now - lastReportRef.current >= 5000) {
                  lastReportRef.current = now;
                  reportPlaybackPosition({
                    id: show.id,
                    mediaType: "tv",
                    season,
                    episode,
                    positionSec: posSec,
                    durationSec: effectiveDur,
                  });
                  if (
                    hasNext &&
                    nextEpCountdown === null &&
                    durSec &&
                    durSec > 120 &&
                    posSec / durSec >= 0.96
                  ) {
                    markEpisodeWatched(show.id, season, episode);
                    setNextEpCountdown(10);
                  }
                }
              }}
              onEmbedEnded={() => {
                markEpisodeWatched(show.id, season, episode);
                if (hasNext) {
                  setNextEpCountdown(10);
                }
              }}
            />

            {/* Floating Binge Auto-Advance Next Episode Pill */}
            {nextEpCountdown !== null && hasNext && (
              <div className="absolute bottom-4 right-4 z-40 max-w-xs rounded-2xl glass-liquid-strong border border-white/20 p-3.5 shadow-2xl animate-fade-in">
                <p className="ame-kicker text-[10px] text-white/65">
                  Up Next in {nextEpCountdown}s
                </p>
                <p className="text-xs font-bold text-white mt-0.5 truncate">
                  S{season}·E{episode + 1}
                  {nextEpisodeObj?.name ? ` · ${nextEpisodeObj.name}` : ""}
                </p>
                <div className="flex items-center gap-2 mt-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setNextEpCountdown(null);
                      setEpisode((e) => e + 1);
                    }}
                    className="h-8 px-3.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition"
                    style={{ backgroundColor: palette.accent, color: palette.onAccent }}
                  >
                    <Play className="h-3 w-3 fill-current" />
                    Play Now
                  </button>
                  <button
                    type="button"
                    onClick={() => setNextEpCountdown(null)}
                    className="h-8 px-3 rounded-full glass-pill text-xs font-medium text-white/80 hover:text-white cursor-pointer transition"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Controls */}
          <div
            className={`relative z-20 flex items-center gap-2 mt-4 mb-5 flex-wrap transition-opacity duration-500 ${
              theaterMode ? "opacity-35 hover:opacity-100 focus-within:opacity-100" : "opacity-100"
            }`}
          >
            <button
              type="button"
              onClick={() => {
                if (hasPrev) setEpisode((e) => e - 1);
              }}
              disabled={!hasPrev}
              className="flex items-center gap-1.5 h-9 px-3.5 rounded-full glass-pill text-sm font-medium text-white/85 hover:text-white hover:bg-white/[0.12] disabled:opacity-30 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              <ChevronLeft className="h-4 w-4" /> Prev
            </button>
            <button
              type="button"
              onClick={() => {
                if (hasNext) setEpisode((e) => e + 1);
              }}
              disabled={!hasNext}
              className="flex items-center gap-1.5 h-9 px-4 rounded-full text-sm font-semibold disabled:opacity-30 disabled:cursor-not-allowed transition-colors cursor-pointer"
              style={{
                backgroundColor: palette.accent,
                color: palette.onAccent,
                boxShadow: `0 6px 20px ${palette.glowBg}`,
              }}
            >
              Next <ChevronRight className="h-4 w-4" />
            </button>

            {/* Season picker */}
            <div className="ml-1">
              <FilterSelect
                value={String(season)}
                onChange={(v) => setSeason(Number(v) || 1)}
                options={show.seasons.map((s) => ({
                  value: String(s.seasonNumber),
                  label: s.name || `Season ${s.seasonNumber}`,
                }))}
                ariaLabel="Select season"
                className="h-9 min-w-[130px]"
              />
            </div>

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

            <button
              type="button"
              onClick={() => setShowPanel((v) => !v)}
              className={`ml-auto flex items-center gap-1.5 h-9 px-3.5 rounded-full text-sm font-medium transition-colors cursor-pointer ${
                showPanel
                  ? "glass-pill bg-white/[0.14] text-white"
                  : "glass-pill text-white/65 hover:text-white"
              }`}
            >
              <Tv className="h-4 w-4" /> Episodes
            </button>

            <button
              type="button"
              onClick={() => setShortcutsOpen(true)}
              aria-label="Keyboard shortcuts"
              title="Keyboard shortcuts (?)"
              className="hidden sm:grid h-9 w-9 place-items-center rounded-full glass-pill text-white/70 hover:text-white hover:bg-white/[0.14] transition cursor-pointer"
            >
              <Keyboard className="h-4 w-4" />
            </button>

            {/* Add to List */}
            <button
              type="button"
              id="tv-add-to-list-btn"
              onClick={() => {
                const next = !inList;
                handleListToggle();
                toastManager.add({
                  title: next ? "Added to My List" : "Removed from My List",
                  description: show.name,
                  type: next ? "success" : "info",
                });
              }}
              title={inList ? "Remove from My List" : "Add to My List"}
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
            <DownloadButton
              title={show.name}
              year={show.year}
              type="tv"
              season={season}
              episode={episode}
            />
          </div>

          {/* Show meta */}
          <div
            className={`rounded-3xl glass-liquid p-5 sm:p-6 flex gap-4 mb-6 transition-opacity duration-500 ${
              theaterMode ? "opacity-30 hover:opacity-100" : "opacity-100"
            }`}
          >
            {show.poster && (
              <img
                src={show.poster}
                alt={show.name}
                className="hidden sm:block w-20 aspect-[2/3] rounded-xl object-cover shrink-0 ring-1 ring-white/15"
              />
            )}
            <div className="min-w-0">
              <p className="ame-kicker mb-1">Series</p>
              <h1 className="text-xl md:text-2xl font-bold ame-display text-white leading-tight">
                {show.name}
              </h1>
              <div className="flex items-center gap-2 mt-1.5 text-sm text-white/65 flex-wrap">
                {show.year > 0 && <span>{show.year}</span>}
                {show.rating > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-full glass-pill px-2 py-0.5 text-amber-300 text-xs font-semibold">
                    <Star className="h-3 w-3 fill-current" />
                    {show.rating.toFixed(1)}
                  </span>
                )}
                {show.genres.slice(0, 3).map((g) => (
                  <span
                    key={g}
                    className="px-2.5 py-0.5 rounded-full glass-pill text-xs text-white/80"
                  >
                    {g}
                  </span>
                ))}
                <span className="flex items-center gap-1 text-sky-400 text-xs font-semibold">
                  <Tv className="h-3 w-3" /> TV Series
                </span>
              </div>
              {show.overview && (
                <p className="text-sm text-white/75 mt-2.5 line-clamp-3 leading-relaxed">
                  {show.overview}
                </p>
              )}
            </div>
          </div>
        </div>

        {/* ── Right: Episode / Recommendations panel ── */}
        {showPanel && (
          <div
            className={`xl:w-[350px] shrink-0 transition-opacity duration-500 ${
              theaterMode ? "opacity-25 hover:opacity-100" : "opacity-100"
            }`}
          >
            <div className="xl:sticky xl:top-20 rounded-3xl glass-liquid overflow-hidden">
              {/* ── Tab switcher header ── */}
              <div className="flex items-center border-b border-white/[0.08] p-1.5 gap-1">
                <button
                  type="button"
                  onClick={() => setPanelTab("episodes")}
                  className={`flex-1 flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-semibold rounded-2xl transition-all duration-200 cursor-pointer ${
                    panelTab === "episodes"
                      ? "bg-white/[0.14] text-white shadow-sm"
                      : "text-white/55 hover:text-white hover:bg-white/[0.06]"
                  }`}
                >
                  <Tv className="h-3.5 w-3.5" />
                  Episodes
                  {loadingEps && panelTab === "episodes" && (
                    <Loader2 className="h-3 w-3 animate-spin ml-1" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setPanelTab("recommendations")}
                  className={`flex-1 flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-semibold rounded-2xl transition-all duration-200 cursor-pointer ${
                    panelTab === "recommendations"
                      ? "bg-white/[0.14] text-white shadow-sm"
                      : "text-white/55 hover:text-white hover:bg-white/[0.06]"
                  }`}
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Up Next
                  {recommendations.length > 0 && (
                    <span className="ml-1 px-1.5 py-0.5 rounded-full glass-pill text-white text-[10px] font-bold">
                      {recommendations.length}
                    </span>
                  )}
                </button>
              </div>

              {/* ── Episodes tab ── */}
              {panelTab === "episodes" && (
                <div className="overflow-y-auto max-h-[calc(100dvh-220px)] p-2 space-y-1">
                  {/* Season info pill + Unwatched filter */}
                  <div className="flex items-center justify-between px-1 py-1.5 mb-0.5 gap-2">
                    <p className="text-xs font-medium text-muted-foreground truncate">
                      {currentSeason?.name || `Season ${season}`} ·{" "}
                      {currentSeason?.episodeCount ?? episodes.length} episodes
                    </p>
                    <button
                      type="button"
                      onClick={() => setUnwatchedOnly((u) => !u)}
                      className={`shrink-0 px-2.5 py-0.5 rounded-full text-[10px] font-semibold border transition cursor-pointer ${
                        unwatchedOnly
                          ? "bg-white text-black border-white"
                          : "bg-white/[0.05] border-white/15 text-white/65 hover:text-white"
                      }`}
                    >
                      Unwatched
                    </button>
                  </div>
                  {loadingEps ? (
                    Array.from({ length: 5 }).map((_, i) => (
                      <div key={i} className="flex gap-3 p-2.5 animate-pulse">
                        <div className="w-28 aspect-video rounded-md bg-white/[0.07]" />
                        <div className="flex-1 space-y-2 pt-1">
                          <div className="h-3 rounded bg-white/[0.07] w-4/5" />
                          <div className="h-2.5 rounded bg-white/[0.05] w-2/3" />
                        </div>
                      </div>
                    ))
                  ) : visibleEpisodes.length === 0 ? (
                    <div className="py-8 text-center">
                      <AlertTriangle className="h-8 w-8 text-amber-400 mx-auto mb-2" />
                      <p className="text-sm text-muted-foreground">
                        {unwatchedOnly
                          ? "All episodes in this season are watched!"
                          : "No episodes found for this season"}
                      </p>
                    </div>
                  ) : (
                    visibleEpisodes.map((ep) => (
                      <EpisodeCard
                        key={ep.episodeNumber}
                        ep={ep}
                        active={ep.episodeNumber === episode}
                        watched={watchedEpisodes.has(`S${season}E${ep.episodeNumber}`)}
                        onClick={() => setEpisode(ep.episodeNumber)}
                        onToggleWatched={() =>
                          toggleEpisodeWatched(show.id, season, ep.episodeNumber)
                        }
                      />
                    ))
                  )}
                </div>
              )}

              {/* ── Up Next / Recommendations tab ── */}
              {panelTab === "recommendations" && (
                <div className="overflow-y-auto max-h-[calc(100dvh-220px)] p-2 space-y-1">
                  {recommendations.length === 0 ? (
                    <div className="py-10 text-center px-4">
                      <Sparkles className="h-8 w-8 text-white/20 mx-auto mb-3" />
                      <p className="text-sm text-muted-foreground">
                        No recommendations available right now
                      </p>
                    </div>
                  ) : (
                    <>
                      <p className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold px-1 py-1.5 mb-0.5">
                        Because you're watching {show.name}
                      </p>
                      {recommendations.map((rec) => (
                        <RecommendationCard key={rec.id} rec={rec} />
                      ))}
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
      <WatchShortcutsModal open={shortcutsOpen} onOpenChange={setShortcutsOpen} isTv />
    </div>
  );
}
