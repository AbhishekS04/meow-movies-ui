/**
 * /api/movie/$id — Movie Detail API Gateway
 *
 * Architecture:
 *  Browser localStorage (30d) → CDN s-maxage (30d) → App LRU (30d) → TMDB fallback
 *
 * Features:
 *  - 30-day CDN + app cache for movie details
 *  - Single-flight dedup: 100 users open same movie → 1 TMDB call
 *  - Stale-while-revalidate: serve instantly, refresh after 7 days in background
 *  - Races movie + TV endpoints simultaneously, picks winner
 *  - Circuit breaker: stops hammering TMDB during outages
 *  - ?refresh=1 forces a background TMDB re-fetch (for warm endpoint)
 */

import { createFileRoute } from "@tanstack/react-router";
import {
  detailCache,
  tmdbCircuit,
  metrics,
  singleFlight,
  TmdbNotFoundError,
  jsonWithEtag,
} from "@/lib/app-cache";
import { genreIdsToNames, normalizeGenreName } from "@/lib/tmdb-config";
import { rankItemRecommendations } from "@/lib/recommendations/engine";
import type {
  MediaKind,
  RecommendationCandidate,
  ScoredRecommendation,
} from "@/lib/recommendations/types";
import type { Movie } from "@/data/movies";
import { isAdminOrWarmAuthorized } from "@/lib/auth.server";
import { BackendHttpError, fetchBackendJson, getServerBackendUrl } from "@/lib/backend";
import { tmdbServerGet as tmdbGet } from "@/lib/tmdb-server-fetch";

const IMG_BASE = "https://image.tmdb.org/t/p";
const img = (path: string | null | undefined, size: string) =>
  path ? `${IMG_BASE}/${size}${path}` : "";

// ── TMDB Types ────────────────────────────────────────────────────────────────

type TmdbListEntry = {
  id: number;
  title?: string;
  name?: string;
  overview?: string;
  release_date?: string;
  first_air_date?: string;
  vote_average?: number;
  vote_count?: number;
  popularity?: number;
  adult?: boolean;
  backdrop_path?: string | null;
  poster_path?: string | null;
  genre_ids?: number[];
  original_language?: string;
  media_type?: string;
};

type TmdbDetail = {
  id: number;
  title?: string;
  name?: string;
  overview?: string;
  release_date?: string;
  first_air_date?: string;
  runtime?: number;
  episode_run_time?: number[];
  vote_average?: number;
  vote_count?: number;
  popularity?: number;
  adult?: boolean;
  backdrop_path?: string | null;
  poster_path?: string | null;
  genres?: { id: number; name: string }[];
  original_language?: string;
  production_countries?: { name: string }[];
  production_companies?: { name: string }[];
  belongs_to_collection?: { id: number; name: string; poster_path?: string | null } | null;
  created_by?: { name: string }[];
  release_dates?: { results: { iso_3166_1: string; release_dates: { certification: string }[] }[] };
};

type TmdbCredits = {
  cast?: { id?: number; name: string; character?: string; profile_path?: string | null }[];
  crew?: { name: string; job: string }[];
};

type TmdbMovieResult = { results?: TmdbListEntry[] };

type TmdbVideosResult = {
  results?: { key: string; site: string; type: string; official?: boolean }[];
};

type TmdbImagesResult = {
  logos?: { file_path?: string; iso_639_1?: string | null; vote_average?: number }[];
};

type TmdbKeywordsResult = {
  keywords?: { id: number; name: string }[];
  results?: { id: number; name: string }[];
};

type TmdbDetailCombined = TmdbDetail & {
  credits?: TmdbCredits;
  similar?: TmdbMovieResult;
  recommendations?: TmdbMovieResult;
  keywords?: TmdbKeywordsResult;
  videos?: TmdbVideosResult;
  images?: TmdbImagesResult;
};

// ── Fetch helpers ─────────────────────────────────────────────────────────────

function mapTmdbListEntry(
  r: TmdbListEntry,
  fallbackType: MediaKind,
  source: "collection" | "tmdb_rec" | "tmdb_similar",
  rank: number,
  collectionId?: string,
): RecommendationCandidate {
  const mediaType: MediaKind =
    r.media_type === "tv" ? "tv" : r.media_type === "movie" ? "movie" : fallbackType;
  const releaseDate = (r.release_date || r.first_air_date || "").slice(0, 10);
  const year = parseInt(releaseDate.slice(0, 4), 10) || 0;
  return {
    id: String(r.id),
    title: r.title || r.name || "Untitled",
    year,
    runtime: mediaType === "tv" ? "45m" : "—",
    rating: Math.round((r.vote_average || 0) * 10) / 10,
    maturity: r.adult ? "R" : mediaType === "tv" ? "TV-14" : "PG-13",
    genres: genreIdsToNames(r.genre_ids).map(normalizeGenreName),
    description: r.overview || "",
    backdrop: img(r.backdrop_path || r.poster_path, "w1280"),
    poster: img(r.poster_path || r.backdrop_path, "w500"),
    cast: [],
    director: "",
    language: r.original_language || "en",
    country: "",
    studio: "",
    mediaType,
    voteCount: r.vote_count,
    popularity: r.popularity,
    releaseDate,
    genreIds: r.genre_ids,
    collectionId,
    sources: [source],
    sourceRanks: { [source]: rank },
  };
}

async function fetchDetailAndSimilar(
  id: string,
  preferredType: MediaKind = "movie",
): Promise<{
  movie: Movie;
  similar: ScoredRecommendation[];
  recommendations: ScoredRecommendation[];
  trailerKey?: string | null;
  logoUrl?: string | null;
  collection?: { id: string; name: string; parts: Movie[] } | null;
}> {
  metrics.incRequest();

  const fetchByType = async (kind: MediaKind) => {
    const d = await tmdbGet<TmdbDetailCombined>(`${kind}/${id}`, {
      append_to_response:
        kind === "movie"
          ? "release_dates,credits,recommendations,similar,keywords,videos,images"
          : "credits,recommendations,similar,keywords,videos,images",
      include_image_language: "en,null",
    });
    return { d, isTv: kind === "tv" };
  };

  // Try primary type first; only fall back to the alternate type on 404 Not Found.
  // Eliminates 2x speculative TMDB traffic and guaranteed upstream 404s on valid requests.
  const secondaryType: MediaKind = preferredType === "tv" ? "movie" : "tv";
  let picked: { d: TmdbDetailCombined; isTv: boolean };
  try {
    picked = await fetchByType(preferredType);
  } catch (primaryErr) {
    if (primaryErr instanceof TmdbNotFoundError) {
      metrics.incRequest();
      picked = await fetchByType(secondaryType);
    } else {
      throw primaryErr;
    }
  }

  const { d, isTv } = picked;

  const credits: TmdbCredits = d.credits ?? { cast: [], crew: [] };

  const maturityOf = (adult?: boolean, cert?: string): Movie["maturity"] => {
    if (cert === "G" || cert === "PG") return "PG";
    if (cert === "R" || cert === "NC-17") return "R";
    if (adult) return "R";
    return "PG-13";
  };

  let cert = "";
  if (!isTv && d.release_dates) {
    const us = d.release_dates.results.find((r) => r.iso_3166_1 === "US");
    cert = us?.release_dates.find((x) => x.certification)?.certification ?? "";
  }

  const runtimeMins = isTv ? (d.episode_run_time?.[0] ?? 0) : (d.runtime ?? 0);
  const runtime = runtimeMins > 0 ? `${Math.floor(runtimeMins / 60)}h ${runtimeMins % 60}m` : "—";

  const mediaKind: MediaKind = isTv ? "tv" : "movie";
  const directorOrCreator = isTv
    ? (d.created_by || [])
        .map((c) => c.name)
        .slice(0, 2)
        .join(", ") || "—"
    : (credits.crew || []).find((c) => c.job === "Director")?.name || "—";

  const movie: Movie = {
    id: String(d.id),
    title: d.title || d.name || "Untitled",
    year: parseInt((d.release_date || d.first_air_date || "").slice(0, 4)) || 0,
    runtime,
    rating: Math.round((d.vote_average || 0) * 10) / 10,
    maturity: maturityOf(d.adult, cert),
    genres: (d.genres || []).map((g) => normalizeGenreName(g.name)),
    description: d.overview || "",
    backdrop: img(d.backdrop_path || d.poster_path, "w1280"),
    poster: img(d.poster_path || d.backdrop_path, "w500"),
    cast: (credits.cast || []).slice(0, 12).map((c) => ({
      id: c.id,
      name: c.name,
      role: c.character || "—",
      photo: c.profile_path ? img(c.profile_path, "w185") : "",
    })),
    director: directorOrCreator,
    language: d.original_language || "en",
    country: (d.production_countries || []).map((c) => c.name).join(", ") || "—",
    studio:
      (d.production_companies || [])
        .map((c) => c.name)
        .slice(0, 2)
        .join(", ") || "—",
    mediaType: mediaKind,
  };

  const kwList = (d.keywords?.keywords ?? d.keywords?.results ?? []).map((k) => k.name);
  const seedCandidate: RecommendationCandidate = {
    ...movie,
    mediaType: mediaKind,
    voteCount: d.vote_count,
    popularity: d.popularity,
    releaseDate: (d.release_date || d.first_air_date || "").slice(0, 10),
    keywords: kwList,
    castIds: movie.cast.map((c) => c.id).filter((x): x is number => typeof x === "number"),
    castNames: movie.cast.map((c) => c.name),
    directorOrCreator: directorOrCreator !== "—" ? directorOrCreator : undefined,
    collectionId: d.belongs_to_collection?.id ? String(d.belongs_to_collection.id) : undefined,
  };

  const recCandidates = (d.recommendations?.results ?? [])
    .filter((r) => r.poster_path || r.backdrop_path)
    .map((r, idx) => mapTmdbListEntry(r, mediaKind, "tmdb_rec", idx));

  const simCandidates = (d.similar?.results ?? [])
    .filter((r) => r.poster_path || r.backdrop_path)
    .map((r, idx) => mapTmdbListEntry(r, mediaKind, "tmdb_similar", idx));

  const videos = d.videos?.results ?? [];
  const trailerPick =
    videos.find((v) => v.site === "YouTube" && v.type === "Trailer" && v.official) ??
    videos.find((v) => v.site === "YouTube" && v.type === "Teaser" && v.official) ??
    videos.find((v) => v.site === "YouTube" && v.type === "Trailer") ??
    videos.find((v) => v.site === "YouTube");
  const trailerKey = trailerPick?.key ?? null;

  const logos = (d.images?.logos ?? []).filter((l) => l.file_path && !l.file_path.endsWith(".svg"));
  logos.sort((a, b) => {
    const aEn = a.iso_639_1 === "en" ? 1 : 0;
    const bEn = b.iso_639_1 === "en" ? 1 : 0;
    if (aEn !== bEn) return bEn - aEn;
    return (b.vote_average ?? 0) - (a.vote_average ?? 0);
  });
  const logoUrl = logos[0]?.file_path ? img(logos[0].file_path, "w500") : null;

  let collection: { id: string; name: string; parts: Movie[] } | null = null;
  let colCandidates: RecommendationCandidate[] = [];
  if (!isTv && d.belongs_to_collection?.id) {
    try {
      const col = await tmdbGet<{
        id: number;
        name: string;
        parts?: TmdbListEntry[];
      }>(`collection/${d.belongs_to_collection.id}`);
      colCandidates = (col.parts ?? [])
        .filter((p) => (p.poster_path || p.backdrop_path) && String(p.id) !== movie.id)
        .map((p, idx) => mapTmdbListEntry(p, "movie", "collection", idx, String(col.id)));
      if (colCandidates.length > 0) {
        const orderedParts = rankItemRecommendations({
          seed: seedCandidate,
          candidates: colCandidates,
          limit: 20,
          mediaTypeFilter: "movie",
        });
        collection = {
          id: String(col.id),
          name: col.name,
          parts: orderedParts,
        };
      }
    } catch {
      // non-fatal
    }
  }

  // Thematic / content-first "More like this" (excludes collection duplicates when collection row exists)
  const similar = rankItemRecommendations({
    seed: seedCandidate,
    candidates: [...simCandidates, ...recCandidates],
    limit: 16,
    mediaTypeFilter: mediaKind,
  });

  // Full multi-signal recommendations (collection + collaborative + thematic + quality)
  const recommendations = rankItemRecommendations({
    seed: seedCandidate,
    candidates: [...colCandidates, ...recCandidates, ...simCandidates],
    limit: 20,
    mediaTypeFilter: mediaKind,
  });

  return { movie, similar, recommendations, trailerKey, logoUrl, collection };
}

export type MovieDetailPayload = {
  movie: Movie;
  similar: ScoredRecommendation[];
  recommendations?: ScoredRecommendation[];
  trailerKey?: string | null;
  logoUrl?: string | null;
  collection?: { id: string; name: string; parts: Movie[] } | null;
  cachedAt: number;
};

async function resolveDetailPayload(
  id: string,
  preferredType: MediaKind,
  forceRefresh = false,
): Promise<MovieDetailPayload> {
  if (typeof window === "undefined" && getServerBackendUrl()) {
    try {
      const qs = new URLSearchParams({ type: preferredType });
      if (forceRefresh) qs.set("refresh", "1");
      return await fetchBackendJson<MovieDetailPayload>(`/api/movie/${id}?${qs.toString()}`, {
        timeoutMs: 12_000,
      });
    } catch (err) {
      if (err instanceof BackendHttpError && err.status === 404) {
        throw new TmdbNotFoundError("Title not found");
      }
      throw err;
    }
  }
  const resolved = await fetchDetailAndSimilar(id, preferredType);
  return {
    movie: resolved.movie,
    similar: resolved.similar,
    recommendations: resolved.recommendations,
    trailerKey: resolved.trailerKey,
    logoUrl: resolved.logoUrl,
    collection: resolved.collection,
    cachedAt: Date.now(),
  };
}

async function getDetailWithSource(
  id: string,
  forceRefresh = false,
  preferredType: MediaKind = "movie",
): Promise<{ payload: MovieDetailPayload; cached: boolean }> {
  if (!id || !/^\d{1,16}$/.test(id)) {
    throw new Error("Invalid movie ID");
  }
  const key = `movie:${id}`;

  if (!forceRefresh) {
    const cached = detailCache.get(key);
    if (cached) {
      const payload = cached.data as MovieDetailPayload;
      // Stale-while-revalidate: refresh quietly in background if stale and circuit isn't open
      if (Date.now() > cached.staleAt && tmdbCircuit.currentState !== "open") {
        void bgRefreshDetail(id, preferredType);
      }
      return { payload, cached: true };
    }
  }

  if (tmdbCircuit.isOpen && !forceRefresh) {
    // Return stale data if available (even expired)
    const stale = detailCache.getAllowExpired(key);
    if (stale) return { payload: stale.data as MovieDetailPayload, cached: true };
    throw new Error("Service temporarily unavailable");
  }

  const payload = await singleFlight(key, async () => {
    let result: MovieDetailPayload;
    try {
      result = await resolveDetailPayload(id, preferredType, forceRefresh);
      tmdbCircuit.success();
    } catch (err) {
      if (err instanceof TmdbNotFoundError) {
        tmdbCircuit.releaseHalfOpenProbe();
      } else {
        tmdbCircuit.failure();
        metrics.incError();
      }
      throw err;
    }

    detailCache.set(key, result);
    return result;
  });

  return { payload, cached: false };
}

export async function getDetail(id: string, forceRefresh = false): Promise<MovieDetailPayload> {
  const { payload } = await getDetailWithSource(id, forceRefresh);
  return payload;
}

async function bgRefreshDetail(id: string, preferredType: MediaKind = "movie"): Promise<void> {
  try {
    await singleFlight(`bg:movie:${id}`, async () => {
      const fresh = await resolveDetailPayload(id, preferredType, false);
      detailCache.set(`movie:${id}`, fresh);
      tmdbCircuit.success();
    });
  } catch {
    // Background refresh — swallow errors
  }
}

// ── Route ─────────────────────────────────────────────────────────────────────

export const Route = createFileRoute("/api/movie/$id")({
  server: {
    handlers: {
      GET: async ({ params, request }: { params: { id: string }; request: Request }) =>
        handleMovieDetail(params, request),
    },
  },
});

async function handleMovieDetail(params: { id: string }, request: Request): Promise<Response> {
  const { id } = params;
  const url = new URL(request.url);
  const refresh = url.searchParams.get("refresh") === "1" && isAdminOrWarmAuthorized(request);
  const typeParam = url.searchParams.get("type");
  const preferredType: MediaKind = typeParam === "tv" ? "tv" : "movie";

  if (!id || !/^\d{1,16}$/.test(id)) {
    return Response.json(
      { error: "Invalid movie ID" },
      { status: 400, headers: { "cache-control": "no-store" } },
    );
  }

  try {
    const { payload, cached } = await getDetailWithSource(id, refresh, preferredType);
    const source = cached ? "app-cache" : "tmdb";

    return jsonWithEtag(
      request,
      payload,
      {
        // 1-hour browser cache + 30-day CDN cache + 1-day stale-while-revalidate
        "cache-control": "public, max-age=3600, s-maxage=2592000, stale-while-revalidate=86400",
        vary: "accept-encoding",
        "x-cache-source": source,
        "x-cached-at": String(payload.cachedAt),
      },
      `movie:${id}:${payload.cachedAt}`,
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : "Not found";
    const isNotFound = err instanceof TmdbNotFoundError;
    const isRateLimit = message.includes("429");
    const status = isNotFound ? 404 : isRateLimit ? 429 : 502;
    const safeError = isNotFound
      ? "Title not found"
      : isRateLimit
        ? "Temporarily rate limited. Please retry shortly."
        : "Movie metadata temporarily unavailable";
    return Response.json(
      { error: safeError },
      {
        status,
        headers: { "cache-control": "no-store" },
      },
    );
  }
}
