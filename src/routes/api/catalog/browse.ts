import { createFileRoute } from "@tanstack/react-router";
import { getServerBackendUrl, proxyRequestToBackend } from "@/lib/backend";
import { getTmdbCredentials, GENRE_ID_MAP, GENRE_NAME_MAP as GENRE_MAP } from "@/lib/tmdb-config";
import { getTmdbApiBase, isForceDemoCatalog } from "@/lib/tmdb-api-base";
import {
  LruCache,
  jsonWithEtag,
  metrics,
  registerCacheClearer,
  singleFlight,
  tmdbCircuit,
} from "@/lib/app-cache";

const TMDB_ORIGIN = "https://api.themoviedb.org/3";
const TMDB_PAGE_CAP = 500; // TMDB hard limit per sort order
const MAX_VIRTUAL_PAGE = 5_000;
const MAX_QUERY_LENGTH = 200;

const browseCache = new LruCache<unknown>(300, 15 * 60_000, 5 * 60_000);
registerCacheClearer(() => browseCache.clear());

/**
 * Sort-order rotation for discover endpoints.
 * Each slot gives access to a fresh 10,000-title slice.
 * 6 movie + 4 TV rounds = ~60,000 movie + ~40,000 TV unique titles reachable.
 */
const DISCOVER_MOVIE_SORTS = [
  { sort: "popularity.desc", extras: {} },
  { sort: "vote_count.desc", extras: {} },
  { sort: "primary_release_date.desc", extras: {} },
  { sort: "revenue.desc", extras: {} },
  { sort: "vote_average.desc", extras: { "vote_count.gte": "100" } },
  { sort: "primary_release_date.asc", extras: { "vote_count.gte": "10" } },
] as const;

const DISCOVER_TV_SORTS = [
  { sort: "popularity.desc", extras: {} },
  { sort: "vote_count.desc", extras: {} },
  { sort: "first_air_date.desc", extras: {} },
  { sort: "vote_average.desc", extras: { "vote_count.gte": "50" } },
] as const;

const ALLOWED_SORTS = new Set([
  "popularity.desc",
  "popularity.asc",
  "vote_average.desc",
  "vote_average.asc",
  "vote_count.desc",
  "primary_release_date.desc",
  "primary_release_date.asc",
  "release_date.desc",
  "release_date.asc",
  "first_air_date.desc",
  "first_air_date.asc",
  "revenue.desc",
]);

const TV_GENRE_ID_MAP: Record<string, number> = {
  ...GENRE_ID_MAP,
  action: 10759,
  adventure: 10759,
  "sci-fi": 10765,
  "science fiction": 10765,
  fantasy: 10765,
  war: 10768,
};

const INDIAN_INDUSTRIES = new Set([
  "bollywood",
  "tollywood",
  "kollywood",
  "mollywood",
  "sandalwood",
]);

const INDUSTRY_FILTER_MAP: Record<string, { lang: string; country?: string }> = {
  hollywood: { lang: "en", country: "US|GB|CA|AU" },
  bollywood: { lang: "hi", country: "IN" },
  tollywood: { lang: "te", country: "IN" },
  kollywood: { lang: "ta", country: "IN" },
  mollywood: { lang: "ml", country: "IN" },
  sandalwood: { lang: "kn", country: "IN" },
  korean: { lang: "ko" },
  anime: { lang: "ja" },
  spanish: { lang: "es" },
  european: { lang: "fr|de|it" },
};

function resolvePlatformFilter(
  platform: string,
  industry?: string,
): { providers: string; region: string } | null {
  const isIndian = Boolean(industry && INDIAN_INDUSTRIES.has(industry));
  switch (platform) {
    case "netflix":
      return { providers: "8", region: isIndian ? "IN" : "US" };
    case "prime":
      return { providers: isIndian ? "119" : "9|119", region: isIndian ? "IN" : "US" };
    case "disney":
      return { providers: isIndian ? "122" : "337", region: isIndian ? "IN" : "US" };
    case "jiohotstar":
      return { providers: "122", region: "IN" };
    case "apple":
      return { providers: "350", region: isIndian ? "IN" : "US" };
    case "max":
      return { providers: "1899", region: "US" };
    case "hulu":
      return { providers: "15", region: "US" };
    case "paramount":
      return { providers: "531", region: "US" };
    case "crunchyroll":
      return { providers: "283", region: "US" };
    case "sonyliv":
      return { providers: "237", region: "IN" };
    case "zee5":
      return { providers: "232", region: "IN" };
    default:
      return null;
  }
}

function normalizeSortForEndpoint(sort: string, isTv: boolean): string {
  if (isTv) {
    if (sort === "release_date.desc" || sort === "primary_release_date.desc") {
      return "first_air_date.desc";
    }
    if (sort === "release_date.asc" || sort === "primary_release_date.asc") {
      return "first_air_date.asc";
    }
    if (sort === "revenue.desc") return "popularity.desc";
    return sort;
  }
  if (sort === "release_date.desc") return "primary_release_date.desc";
  if (sort === "release_date.asc") return "primary_release_date.asc";
  return sort;
}

export function parseBoundedInt(
  raw: string | null,
  fallback: number,
  min: number,
  max: number,
): number {
  if (!raw) return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  const i = Math.floor(n);
  if (i < min) return min;
  if (i > max) return max;
  return i;
}

export function parseSafeYear(raw: string | null): number | undefined {
  if (!raw) return undefined;
  if (!/^\d{4}$/.test(raw.trim())) return undefined;
  const y = Number(raw.trim());
  if (y < 1888 || y > 2100) return undefined;
  return y;
}

/** Map a virtual (unbounded) page to { realPage, sortSlot }. */
function resolveVirtualPage(
  virtualPage: number,
  sortCount: number,
): { realPage: number; sortSlot: number } {
  const clamped = Math.max(1, virtualPage);
  const sortSlot = Math.min(Math.floor((clamped - 1) / TMDB_PAGE_CAP), sortCount - 1);
  const realPage = ((clamped - 1) % TMDB_PAGE_CAP) + 1;
  return { realPage, sortSlot };
}

export { GENRE_MAP };

const ALLOWED_ENDPOINTS = new Set([
  "discover/movie",
  "trending/movie/week",
  "movie/popular",
  "movie/top_rated",
  "movie/now_playing",
  "movie/upcoming",
  "search/movie",
  "search/tv",
  "tv/popular",
  "tv/top_rated",
  "tv/on_the_air",
  "tv/airing_today",
  "trending/tv/week",
  "discover/tv",
]);

function getCacheTtl(endpoint: string, hasQuery: boolean): { ttl: number; swr: number } {
  // Search results: 24h CDN cache + 48h stale-while-revalidate
  if (hasQuery) return { ttl: 86_400, swr: 172_800 };
  // Now playing / upcoming: refresh hourly
  if (endpoint === "movie/now_playing") return { ttl: 3_600, swr: 14_400 };
  if (endpoint === "movie/upcoming") return { ttl: 3_600, swr: 14_400 };
  // Trending: 30min CDN, 2h SWR
  if (endpoint.includes("trending")) return { ttl: 1_800, swr: 7_200 };
  // Default browse: 15min CDN, 1h SWR
  return { ttl: 900, swr: 3_600 };
}

export const Route = createFileRoute("/api/catalog/browse")({
  server: {
    handlers: {
      GET: async ({ request }: { request: Request }) => handleBrowse(request),
    },
  },
});

export async function handleBrowse(request: Request): Promise<Response> {
  const url = new URL(request.url);

  const rawEndpoint = url.searchParams.get("endpoint") || "discover/movie";
  if (!ALLOWED_ENDPOINTS.has(rawEndpoint)) {
    return Response.json(
      { error: "Invalid endpoint" },
      { status: 400, headers: { "cache-control": "no-store" } },
    );
  }

  if (getServerBackendUrl()) {
    return proxyRequestToBackend(request, `/api/catalog/browse${url.search}`);
  }

  // Virtual page — clamped safely to [1, MAX_VIRTUAL_PAGE]
  const virtualPage = parseBoundedInt(url.searchParams.get("page"), 1, 1, MAX_VIRTUAL_PAGE);
  const genre = url.searchParams.get("genre")?.trim().slice(0, 64) || undefined;
  const rawPlatform =
    url.searchParams.get("platform")?.trim().toLowerCase().slice(0, 32) || undefined;
  const rawIndustry =
    url.searchParams.get("industry")?.trim().toLowerCase().slice(0, 32) || undefined;
  const industrySpec = rawIndustry ? INDUSTRY_FILTER_MAP[rawIndustry] : undefined;
  const industry = industrySpec ? rawIndustry : undefined;
  const platformSpec = rawPlatform ? resolvePlatformFilter(rawPlatform, industry) : null;
  const platform = platformSpec ? rawPlatform : undefined;
  const rawSort = url.searchParams.get("sort") || "popularity.desc";
  const isTvReq = rawEndpoint.includes("tv");
  const sort = normalizeSortForEndpoint(
    ALLOWED_SORTS.has(rawSort) ? rawSort : "popularity.desc",
    isTvReq,
  );
  const yearNum = parseSafeYear(url.searchParams.get("year"));
  const year = yearNum !== undefined ? String(yearNum) : undefined;
  const query = url.searchParams.get("query")?.trim().slice(0, MAX_QUERY_LENGTH) || undefined;
  const minYear = parseSafeYear(url.searchParams.get("minYear"));
  const maxYear = parseSafeYear(url.searchParams.get("maxYear"));
  const verifiedOnly = url.searchParams.get("verifiedOnly") === "true";

  if ((rawEndpoint === "search/movie" || rawEndpoint === "search/tv") && !query) {
    return Response.json({ results: [], total_pages: 0, total_results: 0 });
  }

  if (isForceDemoCatalog()) {
    return Response.json(
      { error: "Demo catalog mode active" },
      { status: 503, headers: { "cache-control": "no-store" } },
    );
  }

  const { accessToken, apiKey, configured } = getTmdbCredentials();
  if (!configured) {
    return Response.json(
      { error: "TMDB credentials not configured" },
      { status: 503, headers: { "cache-control": "no-store" } },
    );
  }

  const cacheKey = JSON.stringify({
    e: rawEndpoint,
    p: virtualPage,
    g: genre,
    pl: platform,
    ind: industry,
    s: sort,
    y: year,
    q: query,
    minY: minYear,
    maxY: maxYear,
    v: verifiedOnly,
  });

  const { ttl, swr } = getCacheTtl(rawEndpoint, Boolean(query));
  const browserMaxAge = Math.min(300, Math.max(60, Math.floor(ttl / 6)));

  const authHeaders = new Headers({ accept: "application/json" });
  if (accessToken) authHeaders.set("Authorization", `Bearer ${accessToken}`);

  const base = getTmdbApiBase();
  const origin = base.startsWith("http") ? base.replace(/\/$/, "") : TMDB_ORIGIN;
  const endpoint = rawEndpoint.startsWith("/") ? rawEndpoint : `/${rawEndpoint}`;
  const tmdbUrl = new URL(`${origin}${endpoint}`);
  tmdbUrl.searchParams.set("include_adult", "false");
  if (!accessToken && apiKey) tmdbUrl.searchParams.set("api_key", apiKey);

  // ── Resolve sort-order rotation for discover endpoints ───────────────────────
  let effectiveRealPage = virtualPage;
  let virtualTotalPages: number | null = null;

  if (
    rawEndpoint === "discover/movie" &&
    !genre &&
    !platform &&
    !industry &&
    !year &&
    !query &&
    sort === "popularity.desc"
  ) {
    const { realPage, sortSlot } = resolveVirtualPage(virtualPage, DISCOVER_MOVIE_SORTS.length);
    const slot = DISCOVER_MOVIE_SORTS[sortSlot];
    effectiveRealPage = realPage;
    tmdbUrl.searchParams.set("sort_by", slot.sort);
    tmdbUrl.searchParams.set("vote_count.gte", "30");
    for (const [k, v] of Object.entries(slot.extras)) tmdbUrl.searchParams.set(k, v);
    if (minYear) tmdbUrl.searchParams.set("primary_release_date.gte", `${minYear}-01-01`);
    if (maxYear) tmdbUrl.searchParams.set("primary_release_date.lte", `${maxYear}-12-31`);
    virtualTotalPages = DISCOVER_MOVIE_SORTS.length * TMDB_PAGE_CAP;
  } else if (
    rawEndpoint === "discover/tv" &&
    !genre &&
    !platform &&
    !industry &&
    !year &&
    !query &&
    sort === "popularity.desc"
  ) {
    const { realPage, sortSlot } = resolveVirtualPage(virtualPage, DISCOVER_TV_SORTS.length);
    const slot = DISCOVER_TV_SORTS[sortSlot];
    effectiveRealPage = realPage;
    tmdbUrl.searchParams.set("sort_by", slot.sort);
    tmdbUrl.searchParams.set("vote_count.gte", "20");
    for (const [k, v] of Object.entries(slot.extras)) tmdbUrl.searchParams.set(k, v);
    if (minYear) tmdbUrl.searchParams.set("first_air_date.gte", `${minYear}-01-01`);
    if (maxYear) tmdbUrl.searchParams.set("first_air_date.lte", `${maxYear}-12-31`);
    virtualTotalPages = DISCOVER_TV_SORTS.length * TMDB_PAGE_CAP;
  } else if (rawEndpoint.includes("discover")) {
    effectiveRealPage = Math.min(virtualPage, TMDB_PAGE_CAP);
    tmdbUrl.searchParams.set("sort_by", sort);
    const hasNarrowFilter = Boolean(platform || industry);
    tmdbUrl.searchParams.set(
      "vote_count.gte",
      sort === "vote_average.desc"
        ? hasNarrowFilter
          ? "25"
          : "100"
        : hasNarrowFilter
          ? "5"
          : "20",
    );
    if (genre) {
      const map = isTvReq ? TV_GENRE_ID_MAP : GENRE_ID_MAP;
      const genreId = map[genre.toLowerCase()];
      if (genreId) tmdbUrl.searchParams.set("with_genres", String(genreId));
    }
    if (platformSpec) {
      tmdbUrl.searchParams.set("with_watch_providers", platformSpec.providers);
      tmdbUrl.searchParams.set("watch_region", platformSpec.region);
    }
    if (industrySpec) {
      tmdbUrl.searchParams.set("with_original_language", industrySpec.lang);
      if (industrySpec.country) {
        tmdbUrl.searchParams.set("with_origin_country", industrySpec.country);
      }
    }
    if (year) {
      tmdbUrl.searchParams.set(
        rawEndpoint.includes("tv") ? "first_air_date_year" : "primary_release_year",
        year,
      );
    }
    if (minYear) {
      tmdbUrl.searchParams.set(
        rawEndpoint.includes("tv") ? "first_air_date.gte" : "primary_release_date.gte",
        `${minYear}-01-01`,
      );
    }
    if (maxYear) {
      tmdbUrl.searchParams.set(
        rawEndpoint.includes("tv") ? "first_air_date.lte" : "primary_release_date.lte",
        `${maxYear}-12-31`,
      );
    }
  } else {
    effectiveRealPage = Math.min(virtualPage, TMDB_PAGE_CAP);
  }

  tmdbUrl.searchParams.set("page", String(effectiveRealPage));

  if ((rawEndpoint === "search/movie" || rawEndpoint === "search/tv") && query) {
    tmdbUrl.searchParams.set("query", query);
  }

  type TmdbBrowseRaw = {
    results?: Array<{
      id: number;
      title?: string;
      name?: string;
      release_date?: string;
      first_air_date?: string;
      poster_path?: string | null;
      backdrop_path?: string | null;
      genre_ids?: number[];
      vote_average?: number;
    }>;
    total_pages?: number;
    total_results?: number;
  };

  const buildEnrichedBrowsePayload = (data: TmdbBrowseRaw) => {
    const rawResults = data.results ?? [];
    const enrichedResults = rawResults
      .map((r) => {
        const itemYear = parseInt((r.release_date || r.first_air_date || "").slice(0, 4)) || 0;
        return { ...r, hasStream: true, year: itemYear };
      })
      .filter((r) => {
        if (minYear && r.year && r.year < minYear) return false;
        if (maxYear && r.year && r.year > maxYear) return false;
        return true;
      });

    const totalPages = virtualTotalPages ?? data.total_pages;
    const totalResults =
      virtualTotalPages != null
        ? virtualTotalPages * 20
        : minYear || maxYear || verifiedOnly
          ? Math.min(
              data.total_results ?? enrichedResults.length,
              Math.max(enrichedResults.length, (data.total_pages ?? 1) * enrichedResults.length),
            )
          : data.total_results;

    return {
      ...data,
      results: enrichedResults,
      genreMap: GENRE_MAP,
      total_pages: totalPages,
      total_results: totalResults,
    };
  };

  const cached = browseCache.get(cacheKey);
  if (cached) {
    if (Date.now() > cached.staleAt && tmdbCircuit.currentState !== "open") {
      void singleFlight(`bg:browse:${cacheKey}`, async () => {
        try {
          metrics.incRequest();
          const freshRes = await fetch(tmdbUrl.toString(), {
            headers: authHeaders,
            signal: AbortSignal.timeout(10_000),
          });
          if (!freshRes.ok) {
            void freshRes.body?.cancel().catch(() => {});
            return;
          }
          const freshData = (await freshRes.json()) as TmdbBrowseRaw;
          browseCache.set(cacheKey, buildEnrichedBrowsePayload(freshData));
          tmdbCircuit.success();
        } catch {
          /* background SWR */
        }
      });
    }
    return jsonWithEtag(request, cached.data, {
      "cache-control": `public, max-age=${browserMaxAge}, s-maxage=${ttl}, stale-while-revalidate=${swr}`,
      vary: "accept-encoding",
      "x-cache-source": "app-cache",
    });
  }

  if (tmdbCircuit.isOpen) {
    const stale = browseCache.getAllowExpired(cacheKey);
    if (stale) {
      return Response.json(stale.data, {
        headers: {
          "cache-control": "no-store",
          "content-type": "application/json; charset=utf-8",
          "x-cache-source": "stale-circuit-fallback",
        },
      });
    }
    return Response.json(
      { error: "TMDB temporarily unavailable — circuit open" },
      { status: 503, headers: { "cache-control": "no-store" } },
    );
  }

  try {
    type BrowseOutcome =
      | { ok: true; payload: Record<string, unknown> }
      | {
          ok: false;
          status: number;
          body: Record<string, unknown>;
          headers?: Record<string, string>;
        };

    const outcome = await singleFlight<BrowseOutcome>(`browse:${cacheKey}`, async () => {
      let settled = false;
      try {
        metrics.incRequest();
        const res = await fetch(tmdbUrl.toString(), {
          headers: authHeaders,
          signal: AbortSignal.timeout(10_000),
        });

        if (res.status === 429) {
          metrics.inc429();
          void res.body?.cancel().catch(() => {});
          tmdbCircuit.releaseHalfOpenProbe();
          settled = true;
          const retryAfterNum = Number(res.headers.get("retry-after") || "10");
          const retryAfter = Number.isFinite(retryAfterNum)
            ? Math.max(1, Math.min(60, Math.ceil(retryAfterNum)))
            : 10;
          return {
            ok: false,
            status: 429,
            body: { error: "Rate limited by TMDB. Please wait.", retryAfter },
            headers: { "retry-after": String(retryAfter) },
          };
        }

        if (!res.ok) {
          metrics.incError();
          void res.body?.cancel().catch(() => {});
          if (res.status >= 500) {
            tmdbCircuit.failure();
          } else {
            tmdbCircuit.releaseHalfOpenProbe();
          }
          settled = true;
          return {
            ok: false,
            status: res.status,
            body: { error: `Upstream catalog error (${res.status})` },
          };
        }

        const data = (await res.json()) as TmdbBrowseRaw;
        const enriched = buildEnrichedBrowsePayload(data);

        tmdbCircuit.success();
        settled = true;
        browseCache.set(cacheKey, enriched);
        return { ok: true, payload: enriched };
      } catch (err) {
        tmdbCircuit.failure();
        settled = true;
        throw err;
      } finally {
        if (!settled) {
          tmdbCircuit.releaseHalfOpenProbe();
        }
      }
    });

    if (!outcome.ok) {
      return Response.json(outcome.body, {
        status: outcome.status,
        headers: { "cache-control": "no-store", ...(outcome.headers ?? {}) },
      });
    }

    return jsonWithEtag(request, outcome.payload, {
      "cache-control": `public, max-age=${browserMaxAge}, s-maxage=${ttl}, stale-while-revalidate=${swr}`,
      vary: "accept-encoding",
      "x-cache-source": "tmdb",
    });
  } catch (err) {
    metrics.incError();
    console.error("[api/catalog/browse] error:", err instanceof Error ? err.message : err);
    return Response.json(
      { error: "Catalog temporarily unavailable" },
      { status: 502, headers: { "cache-control": "no-store" } },
    );
  }
}
