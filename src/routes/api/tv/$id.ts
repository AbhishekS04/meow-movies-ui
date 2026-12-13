/**
 * /api/tv/$id — TV Show API Gateway (Details & Season Episodes)
 *
 * Architecture:
 *  Browser cache (30d) → CDN s-maxage (30d) → App LRU (30d) → TMDB fallback
 *
 * Usage:
 *  GET /api/tv/:id                 -> Returns TvShow details
 *  GET /api/tv/:id?season=:number  -> Returns TvEpisode[] for that season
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

// ── Types ───────────────────────────────────────────────────────────────────

export type TvCastMember = { id?: number; name: string; role: string; photo: string };

export type TvShow = {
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
  cast?: TvCastMember[];
  creator?: string;
  trailerKey?: string | null;
  logoUrl?: string | null;
  cachedAt: number;
};

export type TvSeason = { seasonNumber: number; name: string; episodeCount: number };

export type TvEpisode = {
  episodeNumber: number;
  name: string;
  overview: string;
  airDate: string;
  still: string;
  runtime: number;
  rating: number;
};

export type TvEpisodesPayload = {
  episodes: TvEpisode[];
  cachedAt: number;
};

import { isAdminOrWarmAuthorized } from "@/lib/auth.server";
import { BackendHttpError, fetchBackendJson, getServerBackendUrl } from "@/lib/backend";
import { tmdbServerGet as tmdbGet } from "@/lib/tmdb-server-fetch";

// ── TMDB helpers ─────────────────────────────────────────────────────────────

const IMG = "https://image.tmdb.org/t/p";

function imgUrl(path: string | null | undefined, size: string) {
  return path ? `${IMG}/${size}${path}` : "";
}

// ── Fetch Details ────────────────────────────────────────────────────────────

async function fetchShowDetails(id: string): Promise<TvShow> {
  metrics.incRequest();

  const show = await tmdbGet<{
    id: number;
    name: string;
    overview?: string;
    first_air_date?: string;
    vote_average?: number;
    poster_path?: string | null;
    backdrop_path?: string | null;
    genres?: { name: string }[];
    seasons?: { season_number: number; name: string; episode_count: number }[];
    created_by?: { name: string }[];
    external_ids?: { imdb_id?: string | null };
    credits?: {
      cast?: { id?: number; name: string; character?: string; profile_path?: string | null }[];
    };
    videos?: {
      results?: { key: string; site: string; type: string; official?: boolean }[];
    };
    images?: {
      logos?: { file_path?: string; iso_639_1?: string | null; vote_average?: number }[];
    };
  }>(`tv/${id}`, {
    append_to_response: "external_ids,credits,videos,images",
    include_image_language: "en,null",
  });

  const imdbRaw = String(show.external_ids?.imdb_id ?? "").trim();
  const imdbId = /^tt\d+$/.test(imdbRaw) ? imdbRaw : null;

  const seasons = (show.seasons ?? [])
    .filter((s) => s.season_number > 0)
    .map((s) => ({
      seasonNumber: s.season_number,
      name: s.name,
      episodeCount: s.episode_count,
    }));

  const cast: TvCastMember[] = (show.credits?.cast ?? []).slice(0, 12).map((c) => ({
    id: c.id,
    name: c.name,
    role: c.character || "—",
    photo: c.profile_path ? imgUrl(c.profile_path, "w185") : "",
  }));

  const videos = show.videos?.results ?? [];
  const trailerPick =
    videos.find((v) => v.site === "YouTube" && v.type === "Trailer" && v.official) ??
    videos.find((v) => v.site === "YouTube" && v.type === "Teaser" && v.official) ??
    videos.find((v) => v.site === "YouTube" && v.type === "Trailer") ??
    videos.find((v) => v.site === "YouTube");

  const logos = (show.images?.logos ?? []).filter(
    (l) => l.file_path && !l.file_path.endsWith(".svg"),
  );
  logos.sort((a, b) => {
    const aEn = a.iso_639_1 === "en" ? 1 : 0;
    const bEn = b.iso_639_1 === "en" ? 1 : 0;
    if (aEn !== bEn) return bEn - aEn;
    return (b.vote_average ?? 0) - (a.vote_average ?? 0);
  });

  return {
    id: String(show.id),
    name: show.name,
    overview: show.overview ?? "",
    poster: imgUrl(show.poster_path ?? show.backdrop_path, "w500"),
    backdrop: imgUrl(show.backdrop_path ?? show.poster_path, "w1280"),
    rating: Math.round((show.vote_average ?? 0) * 10) / 10,
    year: parseInt((show.first_air_date ?? "").slice(0, 4)) || 0,
    genres: (show.genres ?? []).map((g) => g.name),
    seasons,
    imdbId,
    cast,
    creator:
      (show.created_by ?? [])
        .map((c) => c.name)
        .slice(0, 2)
        .join(", ") || "—",
    trailerKey: trailerPick?.key ?? null,
    logoUrl: logos[0]?.file_path ? imgUrl(logos[0].file_path, "w500") : null,
    cachedAt: Date.now(),
  };
}

async function resolveShowDetails(id: string, forceRefresh = false): Promise<TvShow> {
  if (typeof window === "undefined" && getServerBackendUrl()) {
    try {
      const suffix = forceRefresh ? "?refresh=1" : "";
      return await fetchBackendJson<TvShow>(`/api/tv/${id}${suffix}`, { timeoutMs: 12_000 });
    } catch (err) {
      if (err instanceof BackendHttpError && err.status === 404) {
        throw new TmdbNotFoundError("Show not found");
      }
      throw err;
    }
  }
  return fetchShowDetails(id);
}

async function getShowDetailsWithSource(
  id: string,
  forceRefresh = false,
): Promise<{ payload: TvShow; cached: boolean }> {
  if (!id || !/^\d{1,16}$/.test(id)) {
    throw new Error("Invalid TV show ID");
  }
  const key = `tv:detail:${id}`;

  if (!forceRefresh) {
    const cached = detailCache.get(key);
    if (cached) {
      if (Date.now() > cached.staleAt && tmdbCircuit.currentState !== "open") {
        void singleFlight(`bg:${key}`, async () => {
          try {
            const fresh = await resolveShowDetails(id);
            detailCache.set(key, fresh);
            tmdbCircuit.success();
          } catch {
            /* background SWR */
          }
        });
      }
      return { payload: cached.data as TvShow, cached: true };
    }
  }

  if (tmdbCircuit.isOpen && !forceRefresh) {
    const stale = detailCache.getAllowExpired(key);
    if (stale) return { payload: stale.data as TvShow, cached: true };
    throw new Error("Service temporarily unavailable");
  }

  const payload = await singleFlight(key, async () => {
    try {
      const details = await resolveShowDetails(id, forceRefresh);
      detailCache.set(key, details);
      tmdbCircuit.success();
      return details;
    } catch (err) {
      if (err instanceof TmdbNotFoundError) {
        tmdbCircuit.releaseHalfOpenProbe();
      } else {
        tmdbCircuit.failure();
        metrics.incError();
      }
      throw err;
    }
  });

  return { payload, cached: false };
}

export async function getShowDetails(id: string, forceRefresh = false): Promise<TvShow> {
  const { payload } = await getShowDetailsWithSource(id, forceRefresh);
  return payload;
}

// ── Fetch Season Episodes ────────────────────────────────────────────────────

async function fetchSeasonEpisodes(id: string, season: number): Promise<TvEpisode[]> {
  metrics.incRequest();
  const data = await tmdbGet<{
    episodes?: {
      episode_number: number;
      name: string;
      overview?: string;
      air_date?: string;
      still_path?: string | null;
      runtime?: number | null;
      vote_average?: number;
    }[];
  }>(`tv/${id}/season/${season}`);

  return (data.episodes ?? []).map((e) => ({
    episodeNumber: e.episode_number,
    name: e.name,
    overview: e.overview ?? "",
    airDate: e.air_date ?? "",
    still: e.still_path ? `${IMG}/w300${e.still_path}` : "",
    runtime: e.runtime ?? 0,
    rating: Math.round((e.vote_average ?? 0) * 10) / 10,
  }));
}

async function resolveSeasonEpisodes(
  id: string,
  season: number,
  forceRefresh = false,
): Promise<TvEpisode[]> {
  if (typeof window === "undefined" && getServerBackendUrl()) {
    try {
      const qs = new URLSearchParams({ season: String(season) });
      if (forceRefresh) qs.set("refresh", "1");
      return await fetchBackendJson<TvEpisode[]>(`/api/tv/${id}?${qs.toString()}`, {
        timeoutMs: 12_000,
      });
    } catch (err) {
      if (err instanceof BackendHttpError && err.status === 404) {
        throw new TmdbNotFoundError("Season not found");
      }
      throw err;
    }
  }
  return fetchSeasonEpisodes(id, season);
}

async function getSeasonEpisodesWithSource(
  id: string,
  season: number,
  forceRefresh = false,
): Promise<{ payload: TvEpisodesPayload; cached: boolean }> {
  if (!id || !/^\d{1,16}$/.test(id) || !Number.isInteger(season) || season < 1 || season > 500) {
    throw new Error("Invalid TV show or season parameter");
  }
  const key = `tv:season:${id}:${season}`;

  if (!forceRefresh) {
    const cached = detailCache.get(key);
    if (cached) {
      if (Date.now() > cached.staleAt && tmdbCircuit.currentState !== "open") {
        void singleFlight(`bg:${key}`, async () => {
          try {
            const episodes = await resolveSeasonEpisodes(id, season);
            detailCache.set(key, { episodes, cachedAt: Date.now() });
            tmdbCircuit.success();
          } catch {
            /* background SWR */
          }
        });
      }
      return { payload: cached.data as TvEpisodesPayload, cached: true };
    }
  }

  if (tmdbCircuit.isOpen && !forceRefresh) {
    const stale = detailCache.getAllowExpired(key);
    if (stale) return { payload: stale.data as TvEpisodesPayload, cached: true };
    throw new Error("Service temporarily unavailable");
  }

  const payload = await singleFlight(key, async () => {
    try {
      const episodes = await resolveSeasonEpisodes(id, season, forceRefresh);
      const result: TvEpisodesPayload = { episodes, cachedAt: Date.now() };
      detailCache.set(key, result);
      tmdbCircuit.success();
      return result;
    } catch (err) {
      if (err instanceof TmdbNotFoundError) {
        tmdbCircuit.releaseHalfOpenProbe();
      } else {
        tmdbCircuit.failure();
        metrics.incError();
      }
      throw err;
    }
  });

  return { payload, cached: false };
}

export async function getSeasonEpisodes(
  id: string,
  season: number,
  forceRefresh = false,
): Promise<TvEpisodesPayload> {
  const { payload } = await getSeasonEpisodesWithSource(id, season, forceRefresh);
  return payload;
}

// ── Route ────────────────────────────────────────────────────────────────────

export const Route = createFileRoute("/api/tv/$id")({
  server: {
    handlers: {
      GET: async ({ params, request }: { params: { id: string }; request: Request }) =>
        handleTvRequest(params, request),
    },
  },
});

async function handleTvRequest(params: { id: string }, request: Request): Promise<Response> {
  const { id } = params;
  const url = new URL(request.url);
  const seasonParam = url.searchParams.get("season");
  const refresh = url.searchParams.get("refresh") === "1" && isAdminOrWarmAuthorized(request);

  if (!id || !/^\d{1,16}$/.test(id)) {
    return Response.json(
      { error: "Invalid TV show ID" },
      { status: 400, headers: { "cache-control": "no-store" } },
    );
  }

  try {
    if (seasonParam !== null) {
      const cleanSeason = seasonParam.trim();
      if (!/^\d{1,4}$/.test(cleanSeason)) {
        return Response.json(
          { error: "Invalid season number" },
          { status: 400, headers: { "cache-control": "no-store" } },
        );
      }
      const seasonNum = Number(cleanSeason);
      if (seasonNum < 1 || seasonNum > 500) {
        return Response.json(
          { error: "Invalid season number" },
          { status: 400, headers: { "cache-control": "no-store" } },
        );
      }
      const { payload, cached } = await getSeasonEpisodesWithSource(id, seasonNum, refresh);
      const source = cached ? "app-cache" : "tmdb";

      return jsonWithEtag(
        request,
        payload.episodes,
        {
          // 1-hour browser cache + 30-day CDN cache + 1-day stale-while-revalidate
          "cache-control": "public, max-age=3600, s-maxage=2592000, stale-while-revalidate=86400",
          vary: "accept-encoding",
          "x-cache-source": source,
          "x-cached-at": String(payload.cachedAt),
        },
        `tv-season:${id}:${seasonNum}:${payload.cachedAt}`,
      );
    } else {
      // Fetch show details
      const { payload, cached } = await getShowDetailsWithSource(id, refresh);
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
        `tv:${id}:${payload.cachedAt}`,
      );
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : "Not found";
    const isNotFound = err instanceof TmdbNotFoundError;
    const isRateLimit = message.includes("429");
    const status = isNotFound ? 404 : isRateLimit ? 429 : 502;
    const safeError = isNotFound
      ? "Show not found"
      : isRateLimit
        ? "Temporarily rate limited. Please retry shortly."
        : "Show metadata temporarily unavailable";
    return Response.json(
      { error: safeError },
      {
        status,
        headers: { "cache-control": "no-store" },
      },
    );
  }
}
