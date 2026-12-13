import { useEffect, useMemo, useState } from "react";
import { createFileRoute, Link, notFound, useNavigate } from "@tanstack/react-router";
import { Play, Plus, Share2, ThumbsUp, ThumbsDown, Star, Check, Users, Film } from "lucide-react";
import { createPartyRoom } from "@/lib/watch-party/sync-math";
import { type Movie } from "@/data/movies";
import { ContentRow } from "@/components/ContentRow";
import { MovieImage } from "@/components/MovieImage";
import { toggleWatchlist, isInWatchlist, useWatchlist } from "@/lib/watchlist";
import { markWatchStarted } from "@/lib/watchProgress";
import { toShareUrl } from "@/lib/site-url";
import { type MovieDetailPayload, getDetail } from "@/routes/api/movie/$id";
import {
  recordTitleInteraction,
  toggleTitleDislike,
  toggleTitleLike,
  toTasteSnapshot,
  useTitleFeedback,
  useUserTasteProfile,
} from "@/lib/recommendations/taste-profile";
import { rankItemRecommendations } from "@/lib/recommendations/engine";
import { getItemRecommendations } from "@/lib/recommendations/service";
import type { ScoredRecommendation } from "@/lib/recommendations/types";
import { useAmeTheme } from "@/lib/ame-theme";
import { useTrailerKey } from "@/hooks/useTrailerKey";
import { useTitleLogo } from "@/hooks/useTitleLogo";
import BlurText from "@/components/BlurText";
import CountUp from "@/components/CountUp";
import ShinyText from "@/components/ShinyText";
import SpecularButton from "@/components/SpecularButton";
import { ProgressiveBlur } from "@/components/ui/progressive-blur";
import { LiquidGlassPanel } from "@/components/ui/LiquidGlassPanel";
import { DownloadButton } from "@/components/DownloadButton";
import { TrailerModal } from "@/components/TrailerModal";
import {
  PersonFilmographyDialog,
  type PersonSelection,
} from "@/components/PersonFilmographyDialog";
import { toastManager } from "@/components/ui/toast";

// ── Constants ─────────────────────────────────────────────────────────────────

/** After this age (7 days), trigger a background revalidation. */
const STALE_AFTER_MS = 7 * 24 * 60 * 60_000;

// ── In-memory cache (fast revisits within same Lambda warm instance) ──────────
// The main 30-day cache is in app-cache.ts / /api/movie/:id.
// This is an ultra-fast L0 layer for within-page navigations.

const L0_TTL = 15 * 60_000; // 15 min
const l0Cache = new Map<string, { payload: MovieDetailPayload; at: number }>();

function l0Get(id: string): MovieDetailPayload | null {
  const hit = l0Cache.get(id);
  if (hit && Date.now() - hit.at < L0_TTL) return hit.payload;
  if (hit) l0Cache.delete(id);
  return null;
}

function l0Set(id: string, payload: MovieDetailPayload): void {
  if (l0Cache.size >= 200) {
    const oldest = l0Cache.keys().next().value;
    if (oldest !== undefined) l0Cache.delete(oldest);
  }
  l0Cache.set(id, { payload, at: Date.now() });
}

// ── Loader fetch via internal /api/movie/:id gateway ─────────────────────────

async function loadMovieDetail(id: string): Promise<MovieDetailPayload> {
  if (!id || !/^\d+$/.test(id)) {
    throw notFound();
  }

  // L0 in-process cache: instant for revisits in same Lambda session
  const l0 = l0Get(id);
  if (l0) {
    // Background refresh if stale
    if (l0.cachedAt && Date.now() - l0.cachedAt > STALE_AFTER_MS) {
      void bgRevalidate(id);
    }
    return l0;
  }

  let payload: MovieDetailPayload;

  if (typeof window === "undefined") {
    try {
      payload = await getDetail(id);
    } catch (err) {
      if ((err as { isNotFound?: boolean })?.isNotFound) throw err;
      const msg = err instanceof Error ? err.message.toLowerCase() : "";
      if (msg.includes("not found") || msg.includes("404")) {
        throw notFound();
      }
      throw err;
    }
  } else {
    try {
      const res = await fetch(`/api/movie/${id}`, {
        signal: AbortSignal.timeout(6_000),
        headers: { accept: "application/json" },
      });

      if (res.status === 404) throw notFound();
      if (!res.ok) throw new Error(`Failed to load movie (${res.status})`);

      payload = (await res.json()) as MovieDetailPayload;
    } catch (err) {
      if ((err as { isNotFound?: boolean })?.isNotFound) throw err;
      const { MOVIES, fetchMovieDetails } = await import("@/data/movies");
      const fallback =
        MOVIES.find((m) => m.id === id) ?? (await fetchMovieDetails(id).catch(() => null));
      if (fallback) {
        payload = { movie: fallback, similar: [], cachedAt: Date.now() };
      } else {
        throw err;
      }
    }
  }

  // Populate L0
  l0Set(id, payload);

  // Trigger background refresh if data is stale (from CDN/app cache)
  if (payload.cachedAt && Date.now() - payload.cachedAt > STALE_AFTER_MS) {
    void bgRevalidate(id);
  }

  return payload;
}

async function bgRevalidate(id: string): Promise<void> {
  try {
    if (typeof window === "undefined") {
      const fresh = await getDetail(id, true);
      l0Set(id, fresh);
    } else {
      const res = await fetch(`/api/movie/${id}?refresh=1`, {
        signal: AbortSignal.timeout(15_000),
      });
      if (res.ok) {
        const fresh = (await res.json()) as MovieDetailPayload;
        l0Set(id, fresh);
      }
    }
  } catch {
    // Background refresh — swallow errors
  }
}

// ── Pending skeleton shown immediately while loader runs ──────────────────────

function MovieSkeleton() {
  return (
    <div className="animate-pulse">
      <div
        className="h-[68svh] min-h-[440px] skeleton"
        style={{ marginTop: "calc(-4.5rem - var(--safe-top))" }}
      />
      <div className="px-4 md:px-12 py-10 space-y-4">
        <div className="h-8 w-64 rounded-xl skeleton" />
        <div className="h-4 w-full max-w-2xl rounded skeleton" />
        <div className="h-4 w-3/4 max-w-xl rounded skeleton" />
        <div className="flex gap-3 mt-6">
          {[120, 100, 48, 48, 48].map((w, i) => (
            <div key={i} className="h-12 rounded-full skeleton" style={{ width: w }} />
          ))}
        </div>
      </div>
    </div>
  );
}

// ── Route ─────────────────────────────────────────────────────────────────────

const LOAD_TIMEOUT_MS = 12_000;

/** A loader must never leave <main> empty; fail visibly instead. */
function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export const Route = createFileRoute("/movie/$id")({
  head: ({ loaderData }) => {
    const m = (loaderData as MovieDetailPayload | undefined)?.movie;
    return {
      meta: [
        { title: m ? `${m.title} — MeowMovies` : "Movie — MeowMovies" },
        { name: "description", content: m?.description ?? "" },
        ...(m?.poster
          ? [
              { property: "og:image", content: m.poster },
              { name: "twitter:image", content: m.poster },
            ]
          : []),
        ...(m
          ? [
              { property: "og:title", content: `${m.title} on MeowMovies` },
              {
                property: "og:description",
                content: m.description || `Watch ${m.title} on MeowMovies`,
              },
            ]
          : []),
      ],
    };
  },
  loader: async ({ params }): Promise<MovieDetailPayload> => {
    return withTimeout(
      loadMovieDetail(params.id),
      LOAD_TIMEOUT_MS,
      "Timed out loading this title. Check your connection and try again.",
    );
  },
  pendingComponent: MovieSkeleton,
  pendingMs: 0, // show skeleton immediately — no delay
  notFoundComponent: () => (
    <div className="min-h-dvh grid place-items-center p-8 text-center">
      <div>
        <h1 className="text-2xl font-semibold">We couldn't find that title</h1>
        <Link to="/" className="text-primary mt-3 inline-block">
          Back to home
        </Link>
      </div>
    </div>
  ),
  errorComponent: ({ error }) => (
    <div className="min-h-dvh grid place-items-center p-8 text-center">
      <div>
        <h1 className="text-2xl font-semibold">Failed to load</h1>
        <p className="text-muted-foreground mt-2 text-sm">{error.message}</p>
        <Link to="/" className="text-primary mt-3 inline-block">
          Back to home
        </Link>
      </div>
    </div>
  ),
  component: MoviePage,
});

function MoviePage() {
  const {
    movie,
    similar,
    recommendations,
    trailerKey: initialTrailerKey,
    logoUrl: initialLogoUrl,
    collection,
  } = Route.useLoaderData() as MovieDetailPayload;
  const navigate = useNavigate();
  const { palette, setActiveArtwork } = useAmeTheme();
  useWatchlist();
  const mediaType = movie.mediaType ?? "movie";
  const feedback = useTitleFeedback(movie.id, mediaType);
  const liked = feedback === "liked";
  const disliked = feedback === "disliked";
  const tasteProfile = useUserTasteProfile();
  const [enrichedRecs, setEnrichedRecs] = useState<ScoredRecommendation[] | null>(null);
  const [trailerOpen, setTrailerOpen] = useState(false);
  const [selectedPerson, setSelectedPerson] = useState<PersonSelection | null>(null);
  const [logoBroken, setLogoBroken] = useState(false);
  const inList = isInWatchlist(movie.id, mediaType);
  const fetchedTrailerKey = useTrailerKey(initialTrailerKey ? undefined : movie.id, mediaType);
  const fetchedLogoUrl = useTitleLogo(initialLogoUrl ? undefined : movie.id, mediaType);
  const trailerKey = initialTrailerKey ?? fetchedTrailerKey;
  const logoUrl = !logoBroken ? (initialLogoUrl ?? fetchedLogoUrl) : null;

  useEffect(() => {
    setLogoBroken(false);
    setEnrichedRecs(null);
  }, [movie.id]);

  // Record detail view signal & hydrate enriched hybrid recommendations when needed
  useEffect(() => {
    recordTitleInteraction(toTasteSnapshot(movie, mediaType), "view");
    if ((recommendations?.length ?? similar.length) < 10) {
      let cancelled = false;
      void getItemRecommendations({
        id: movie.id,
        mediaType,
        profile: tasteProfile,
        limit: 18,
      }).then((res) => {
        if (!cancelled && res.items.length > 0) setEnrichedRecs(res.items);
      });
      return () => {
        cancelled = true;
      };
    }
  }, [movie, mediaType, recommendations?.length, similar.length, tasteProfile]);

  const personalizedSimilar = useMemo(() => {
    const pool = enrichedRecs ?? similar;
    if (!pool.length) return [];
    const seed = { ...movie, mediaType };
    return rankItemRecommendations({
      seed,
      candidates: pool.map((p) => ({ ...p, mediaType: p.mediaType ?? mediaType })),
      profile: tasteProfile,
      limit: 12,
      mediaTypeFilter: mediaType,
    });
  }, [enrichedRecs, similar, movie, mediaType, tasteProfile]);

  const personalizedRecommended = useMemo(() => {
    const pool = enrichedRecs ?? recommendations ?? similar;
    if (!pool.length) return [];
    const seed = { ...movie, mediaType };
    const ranked = rankItemRecommendations({
      seed,
      candidates: pool.map((p) => ({ ...p, mediaType: p.mediaType ?? mediaType })),
      profile: tasteProfile,
      limit: 18,
      mediaTypeFilter: mediaType,
      excludeCompleted: true,
    });
    const sidebarIds = new Set(personalizedSimilar.slice(0, 5).map((s) => s.id));
    const fresh = ranked.filter((r) => !sidebarIds.has(r.id));
    return fresh.length >= 6 ? fresh.slice(0, 12) : ranked.slice(0, 12);
  }, [enrichedRecs, recommendations, similar, movie, mediaType, tasteProfile, personalizedSimilar]);

  useEffect(() => {
    setActiveArtwork(movie.backdrop || movie.poster);
    return () => setActiveArtwork(undefined);
  }, [movie.backdrop, movie.poster, setActiveArtwork]);

  const numericRating = Number.parseFloat(String(movie.rating)) || 0;

  return (
    <div className="page-enter">
      <div
        className="relative h-[62svh] sm:h-[70svh] min-h-[420px] sm:min-h-[480px] w-full overflow-hidden"
        style={{ marginTop: "calc(-4.5rem - var(--safe-top))" }}
      >
        <MovieImage
          src={movie.backdrop}
          alt=""
          kind="backdrop"
          loading="eager"
          placeholderSeed={Number(movie.id) || 0}
          className="absolute inset-0 h-full w-full object-cover"
        />
        <div
          className="absolute inset-0"
          style={{
            background: [
              "linear-gradient(90deg, rgba(10,10,12,0.88) 0%, rgba(10,10,12,0.52) 48%, transparent 100%)",
              "linear-gradient(180deg, rgba(10,10,12,0.5) 0%, transparent 28%, var(--bg-page) 100%)",
            ].join(", "),
          }}
        />
        <ProgressiveBlur position="bottom" height="24%" />
        <div
          className="relative z-10 h-full flex flex-col justify-end pb-8 sm:pb-12 px-4 md:px-12 max-w-4xl animate-slide-up"
          style={{ paddingTop: "calc(4.5rem + var(--safe-top) + 1rem)" }}
        >
          <div className="mb-3 inline-flex w-fit items-center gap-2 rounded-full glass-pill px-3 py-1">
            <span
              className="h-1.5 w-1.5 rounded-full"
              style={{ backgroundColor: palette.accent, boxShadow: `0 0 8px ${palette.accent}` }}
            />
            <ShinyText
              text="HDR · 4K Cinema"
              color={palette.accentSoft}
              shineColor="#ffffff"
              speed={3.4}
              trigger="loop"
              className="text-[10px] font-bold tracking-[0.2em] uppercase"
            />
          </div>

          {logoUrl ? (
            <div className="mb-3 sm:mb-4">
              <img
                src={logoUrl}
                alt={movie.title}
                onError={() => setLogoBroken(true)}
                className="max-h-20 sm:max-h-28 md:max-h-32 max-w-[260px] sm:max-w-[420px] w-auto object-contain object-left drop-shadow-[0_12px_32px_rgba(0,0,0,0.85)]"
              />
            </div>
          ) : (
            <BlurText
              text={movie.title}
              animateBy="words"
              effect="blur"
              direction="bottom"
              distance={14}
              trigger="load"
              delay={45}
              blur={6}
              className="text-3xl sm:text-5xl md:text-6xl font-black text-white ame-display mb-3 sm:mb-4 drop-shadow-2xl"
            />
          )}

          <div className="flex flex-wrap items-center gap-2.5 text-sm mb-4">
            <span className="inline-flex items-center gap-1 rounded-full glass-pill px-2.5 py-0.5 text-amber-300 font-semibold text-xs">
              <Star className="h-3.5 w-3.5 fill-current" />
              <CountUp to={numericRating} decimals={1} duration={0.8} trigger="load" />
            </span>
            <span className="text-white/75 font-medium">{movie.year || "—"}</span>
            <span className="text-white/60">{movie.runtime}</span>
            <span className="px-2 py-0.5 rounded-md glass-pill text-xs font-semibold text-white/80">
              {movie.maturity}
            </span>
          </div>

          <p className="text-sm sm:text-base md:text-lg text-white/80 max-w-2xl line-clamp-3 sm:line-clamp-4 leading-relaxed">
            {movie.description}
          </p>

          <div className="flex flex-wrap items-center gap-2.5 mt-5 sm:mt-6">
            <SpecularButton
              size="md"
              radius={999}
              tint="#ffffff"
              tintOpacity={0.94}
              textColor="#0A0A0C"
              lineColor="rgba(255,255,255,0.95)"
              baseColor="rgba(255,255,255,0.35)"
              blur={12}
              onClick={() => {
                recordTitleInteraction(toTasteSnapshot(movie, mediaType), "watch");
                markWatchStarted(movie.id, mediaType);
                void navigate({
                  to: mediaType === "tv" ? "/watch/tv/$id" : "/watch/$id",
                  params: { id: movie.id },
                });
              }}
              className="h-11 sm:h-12 px-6 sm:px-8 font-bold text-sm sm:text-base shadow-[0_14px_32px_rgba(0,0,0,0.45)]"
            >
              <Play className="h-4 w-4 sm:h-5 sm:w-5 fill-current" /> Play
            </SpecularButton>

            {trailerKey && (
              <LiquidGlassPanel
                width="auto"
                borderRadius={999}
                bevelDepth={14}
                scale={36}
                frost={0.4}
                className="inline-flex"
              >
                <button
                  type="button"
                  onClick={() => setTrailerOpen(true)}
                  className="inline-flex items-center gap-2 h-11 sm:h-12 px-5 sm:px-6 rounded-full font-semibold text-sm sm:text-base transition cursor-pointer text-white hover:bg-white/10"
                >
                  <Film className="h-4 w-4" />
                  <span>Trailer</span>
                </button>
              </LiquidGlassPanel>
            )}

            <LiquidGlassPanel
              width="auto"
              borderRadius={999}
              bevelDepth={14}
              scale={36}
              frost={0.4}
              className="inline-flex"
            >
              <button
                type="button"
                onClick={() => {
                  const next = !inList;
                  toggleWatchlist(movie.id, mediaType);
                  if (next) recordTitleInteraction(toTasteSnapshot(movie, mediaType), "watchlist");
                  toastManager.add({
                    title: next ? "Added to My List" : "Removed from My List",
                    description: movie.title,
                    type: next ? "success" : "info",
                  });
                }}
                className="inline-flex items-center gap-2 h-11 sm:h-12 px-5 sm:px-6 rounded-full font-semibold text-sm sm:text-base transition cursor-pointer text-white hover:bg-white/10"
                style={
                  inList
                    ? {
                        backgroundColor: `color-mix(in srgb, ${palette.accent} 60%, transparent)`,
                        boxShadow: `0 0 24px ${palette.glowBg}`,
                      }
                    : undefined
                }
              >
                {inList ? (
                  <Check className="h-4 w-4 sm:h-5 sm:w-5" />
                ) : (
                  <Plus className="h-4 w-4 sm:h-5 sm:w-5" />
                )}{" "}
                {inList ? "In List" : "My List"}
              </button>
            </LiquidGlassPanel>

            <LiquidGlassPanel
              width={48}
              height={48}
              borderRadius={999}
              bevelDepth={12}
              scale={28}
              frost={0.35}
              className="shrink-0"
            >
              <button
                type="button"
                aria-label="Like"
                title={liked ? "Remove like" : "More like this"}
                onClick={() => {
                  const next = toggleTitleLike(toTasteSnapshot(movie, mediaType));
                  toastManager.add({
                    title: next ? "Added to your taste profile" : "Like removed",
                    description: next
                      ? `We'll recommend more titles like ${movie.title}`
                      : movie.title,
                    type: "info",
                  });
                }}
                className={`h-full w-full grid place-items-center rounded-full transition active:scale-95 cursor-pointer ${
                  liked ? "text-rose-400" : "text-white hover:bg-white/10"
                }`}
              >
                <ThumbsUp className={`h-4 w-4 sm:h-5 sm:w-5 ${liked ? "fill-current" : ""}`} />
              </button>
            </LiquidGlassPanel>

            <LiquidGlassPanel
              width={48}
              height={48}
              borderRadius={999}
              bevelDepth={12}
              scale={28}
              frost={0.35}
              className="shrink-0"
            >
              <button
                type="button"
                aria-label="Not interested"
                title={disliked ? "Undo not interested" : "Fewer like this"}
                onClick={() => {
                  const next = toggleTitleDislike(toTasteSnapshot(movie, mediaType));
                  toastManager.add({
                    title: next ? "Marked not interested" : "Preference cleared",
                    description: next ? `We'll show fewer titles like ${movie.title}` : movie.title,
                    type: "info",
                  });
                }}
                className={`h-full w-full grid place-items-center rounded-full transition active:scale-95 cursor-pointer ${
                  disliked ? "text-amber-300" : "text-white/80 hover:bg-white/10 hover:text-white"
                }`}
              >
                <ThumbsDown className={`h-4 w-4 sm:h-5 sm:w-5 ${disliked ? "fill-current" : ""}`} />
              </button>
            </LiquidGlassPanel>

            <DownloadButton title={movie.title} year={movie.year} type="movie" />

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
              className="h-12 px-4 rounded-full glass-pill hover:bg-white/[0.14] text-sm font-medium text-white inline-flex items-center gap-2 transition active:scale-95 cursor-pointer shrink-0"
            >
              <Users className="h-4 w-4 text-primary" />
              <span className="hidden sm:inline">Watch Party</span>
            </button>

            <LiquidGlassPanel
              width={48}
              height={48}
              borderRadius={999}
              bevelDepth={12}
              scale={28}
              frost={0.35}
              className="shrink-0"
            >
              <button
                type="button"
                aria-label="Share"
                onClick={() => {
                  void (async () => {
                    const shareUrl = toShareUrl(`/movie/${movie.id}`);
                    try {
                      let shared = false;
                      if (navigator.share) {
                        await navigator.share({
                          title: movie.title,
                          text: `Check out ${movie.title} on MeowMovies!`,
                          url: shareUrl,
                        });
                        shared = true;
                      }
                      if (!shared && navigator.clipboard) {
                        await navigator.clipboard.writeText(shareUrl);
                      }
                      toastManager.add({
                        title: shared ? "Shared" : "Link copied",
                        description: shareUrl,
                        type: "success",
                      });
                    } catch {
                      if (navigator.clipboard) {
                        await navigator.clipboard.writeText(shareUrl).catch(() => {});
                      }
                    }
                  })();
                }}
                className="h-full w-full grid place-items-center rounded-full text-white hover:bg-white/10 transition cursor-pointer"
              >
                <Share2 className="h-4 w-4 sm:h-5 sm:w-5" />
              </button>
            </LiquidGlassPanel>
          </div>
        </div>
      </div>

      <div className="px-4 md:px-12 py-10 grid grid-cols-1 lg:grid-cols-[1fr_340px] gap-8">
        <div className="space-y-8">
          <section className="rounded-3xl glass-liquid p-6 sm:p-7">
            <p className="ame-kicker mb-1">Dossier</p>
            <h2 className="text-xl font-bold ame-display text-white mb-3">About the film</h2>
            <p className="text-white/75 leading-relaxed">
              {movie.description || "No description available."}
            </p>
            <dl className="mt-6 grid grid-cols-2 md:grid-cols-3 gap-4 text-sm pt-5 border-t border-white/[0.08]">
              {[
                ["Director", movie.director || "—"],
                ["Runtime", movie.runtime],
                ["Language", movie.language],
                ["Country", movie.country || "—"],
                ["Studio", movie.studio || "—"],
                ["Release", movie.year ? String(movie.year) : "—"],
              ].map(([k, v]) => (
                <div key={k as string}>
                  <dt className="ame-kicker">{k}</dt>
                  <dd className="mt-1 font-medium text-white/90">{v}</dd>
                </div>
              ))}
            </dl>
            {movie.genres.length > 0 && (
              <div className="mt-6 flex flex-wrap gap-2">
                {movie.genres.map((g) => (
                  <Link
                    key={g}
                    to="/genres/$slug"
                    params={{ slug: g.toLowerCase() }}
                    className="px-3.5 h-8 grid place-items-center rounded-full glass-pill text-xs font-medium text-white/85 hover:text-white hover:bg-white/15 transition"
                  >
                    {g}
                  </Link>
                ))}
              </div>
            )}
          </section>

          {movie.cast.length > 0 && (
            <section className="rounded-3xl glass-liquid p-6 sm:p-7">
              <p className="ame-kicker mb-1">Ensemble</p>
              <h2 className="text-xl font-bold ame-display text-white mb-5">Cast</h2>
              <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-4">
                {movie.cast.map((c) => (
                  <button
                    type="button"
                    key={c.name}
                    onClick={() => setSelectedPerson({ id: c.id, name: c.name, photo: c.photo })}
                    className="text-center group cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-2xl p-1 -m-1 transition hover:bg-white/[0.04]"
                  >
                    <div className="aspect-square rounded-full overflow-hidden ring-1 ring-white/15 mb-2.5 group-hover:ring-white/45 transition bg-surface">
                      {c.photo ? (
                        <MovieImage
                          src={c.photo}
                          alt={c.name}
                          kind="profile"
                          className="h-full w-full object-cover group-hover:scale-110 transition-transform duration-500"
                        />
                      ) : (
                        <div className="h-full w-full grid place-items-center text-lg font-semibold text-white/60">
                          {c.name
                            .split(" ")
                            .map((n) => n[0])
                            .slice(0, 2)
                            .join("")}
                        </div>
                      )}
                    </div>
                    <p className="text-xs sm:text-sm font-semibold text-white truncate">{c.name}</p>
                    <p className="text-[11px] text-white/50 truncate">{c.role}</p>
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>

        {personalizedSimilar.length > 0 && (
          <aside className="space-y-3">
            <div className="px-1">
              <p className="ame-kicker mb-0.5">Up Next</p>
              <h2 className="text-xl font-bold ame-display text-white">More like this</h2>
            </div>
            <div className="space-y-2.5">
              {personalizedSimilar.slice(0, 5).map((m) => (
                <Link
                  key={m.id}
                  to={m.mediaType === "tv" ? "/tv/$id" : "/movie/$id"}
                  params={{ id: m.id }}
                  preload="intent"
                  className="group flex gap-3 rounded-2xl overflow-hidden glass-liquid p-2 hover:bg-white/[0.09] transition"
                >
                  <div className="h-20 w-28 rounded-xl overflow-hidden shrink-0 bg-surface">
                    <MovieImage
                      src={m.poster}
                      alt={m.title}
                      kind="poster"
                      className="h-full w-full object-cover group-hover:scale-105 transition-transform duration-300"
                    />
                  </div>
                  <div className="py-1 pr-2 min-w-0">
                    <p className="text-sm font-semibold text-white truncate">{m.title}</p>
                    <p className="text-xs text-white/55 mt-0.5 truncate">
                      {m.year || "—"} · ★ {m.rating}
                      {m.reason ? ` · ${m.reason}` : ""}
                    </p>
                    <p className="text-xs text-white/50 line-clamp-2 mt-1">{m.description}</p>
                  </div>
                </Link>
              ))}
            </div>
          </aside>
        )}
      </div>

      {collection && collection.parts.length > 0 && (
        <ContentRow title={collection.name} movies={collection.parts} />
      )}
      {personalizedRecommended.length > 0 && (
        <ContentRow title="Recommended for you" movies={personalizedRecommended} />
      )}

      <TrailerModal
        open={trailerOpen}
        onOpenChange={setTrailerOpen}
        title={movie.title}
        trailerKey={trailerKey}
      />
      <PersonFilmographyDialog person={selectedPerson} onClose={() => setSelectedPerson(null)} />
    </div>
  );
}
