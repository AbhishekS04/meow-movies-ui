/**
 * catalog-loader.ts
 *
 * Upgraded SSR TMDB fetcher with:
 *  - 24h TTL for search (was 60s), 1h for browse (was 5min)
 *  - 1000-entry LRU cache (was 200)
 *  - Single-flight dedup per cache key
 *  - Exponential backoff retry on 429/5xx (up to 5 retries)
 *  - Circuit breaker (from app-cache.ts) — opens after 3 errors, serves stale
 *  - Metrics tracking
 */
import type { Movie } from "@/data/movies";
import { tmdbCircuit, metrics, singleFlight, registerCacheClearer } from "@/lib/app-cache";
import { fetchBackendJson, getServerBackendUrl } from "@/lib/backend";
import { getTmdbApiBase } from "@/lib/tmdb-api-base";

// NOTE: getTmdbApiBase() is called at request time (not module-level) to avoid
// freezing the wrong base URL on warm Lambda re-use (window vs no-window SSR).
const IMG_BASE = "https://image.tmdb.org/t/p";

import {
  getTmdbHeaders as getHeaders,
  addTmdbApiKey as addApiKey,
  GENRE_ID_MAP,
  GENRE_NAME_MAP,
} from "@/lib/tmdb-config";

export { GENRE_ID_MAP, GENRE_NAME_MAP };

// ── Allowed endpoints ─────────────────────────────────────────────────────────

export const ALLOWED_ENDPOINTS = new Set([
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

export type BrowseEndpoint =
  | "discover/movie"
  | "trending/movie/week"
  | "movie/popular"
  | "movie/top_rated"
  | "movie/now_playing"
  | "movie/upcoming"
  | "search/movie"
  | "search/tv"
  | "tv/popular"
  | "tv/top_rated"
  | "tv/on_the_air"
  | "tv/airing_today"
  | "trending/tv/week"
  | "discover/tv";

// ── TMDB raw types ────────────────────────────────────────────────────────────

type TmdbRawItem = {
  id: number;
  title?: string;
  name?: string;
  overview?: string;
  release_date?: string;
  first_air_date?: string;
  vote_average?: number;
  adult?: boolean;
  backdrop_path?: string | null;
  poster_path?: string | null;
  genre_ids?: number[];
  original_language?: string;
};

type TmdbPageResult = {
  results: TmdbRawItem[];
  total_pages: number;
  total_results: number;
};

// ── Mapper ────────────────────────────────────────────────────────────────────

function imgUrl(path: string | null | undefined, size: string): string {
  return path ? `${IMG_BASE}/${size}${path}` : "";
}

export function mapTmdbItem(r: TmdbRawItem, mediaType?: "movie" | "tv"): Movie {
  const year = parseInt((r.release_date || r.first_air_date || "").slice(0, 4)) || 0;
  const genres = (r.genre_ids ?? []).map((id) => GENRE_NAME_MAP[id]).filter(Boolean) as string[];
  return {
    id: String(r.id),
    title: r.title || r.name || "Untitled",
    year,
    genres,
    runtime: "—",
    rating: Math.round((r.vote_average || 0) * 10) / 10,
    maturity: r.adult ? "R" : "PG-13",
    description: r.overview || "",
    backdrop: imgUrl(r.backdrop_path || r.poster_path, "w1280"),
    poster: imgUrl(r.poster_path || r.backdrop_path, "w500"),
    cast: [],
    director: "",
    language: r.original_language || "en",
    country: "",
    studio: "",
    mediaType,
  };
}

// ── Output type ───────────────────────────────────────────────────────────────

export type CatalogPage = {
  movies: Movie[];
  totalPages: number;
  totalResults: number;
  page: number;
  error?: string;
};

// ── In-memory LRU cache ───────────────────────────────────────────────────────

const PAGE_CACHE_MAX = 1_000; // upgraded: was 200
const SEARCH_TTL_MS = 24 * 60 * 60_000; // 24 h (was 60 s)
const CATALOG_TTL_MS = 60 * 60_000; // 1 h  (was 5 min)

type PageEntry = { data: CatalogPage; at: number };
const pageCache = new Map<string, PageEntry>();
registerCacheClearer(() => pageCache.clear());

function pageCacheGet(key: string, ttl: number): CatalogPage | null {
  const hit = pageCache.get(key);
  if (hit && Date.now() - hit.at < ttl) {
    // LRU: refresh position
    pageCache.delete(key);
    pageCache.set(key, hit);
    return hit.data;
  }
  if (hit) pageCache.delete(key);
  return null;
}

function pageCacheSet(key: string, data: CatalogPage): void {
  if (pageCache.size >= PAGE_CACHE_MAX) {
    const oldest = pageCache.keys().next().value;
    if (oldest !== undefined) pageCache.delete(oldest);
  }
  pageCache.set(key, { data, at: Date.now() });
}

// ── Retry with exponential backoff ────────────────────────────────────────────

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function fetchWithRetry(
  url: URL,
  attempt = 0,
  maxRetries = 2, // was 5 — old backoff could take 31 s (1+2+4+8+16)
): Promise<TmdbPageResult> {
  const backoffMs = [500, 1_500]; // fast retries only

  try {
    const res = await fetch(url.toString(), {
      headers: getHeaders(),
      signal: AbortSignal.timeout(6_000), // was 12 s
    });

    if (res.status === 429) {
      metrics.inc429();
      void res.body?.cancel().catch(() => {});
      if (attempt < maxRetries) {
        const parsedRetry = Number(res.headers.get("retry-after") ?? 1);
        const retryAfterSec =
          Number.isFinite(parsedRetry) && parsedRetry > 0 ? Math.min(5, parsedRetry) : 1;
        const jitter = Math.floor(Math.random() * 200);
        await sleep(Math.max(retryAfterSec * 1_000, backoffMs[attempt] ?? 1_500) + jitter);
        return fetchWithRetry(url, attempt + 1, maxRetries);
      }
      throw new Error(`TMDB 429: rate limited`);
    }

    if (res.status >= 500 && res.status < 600) {
      metrics.incError();
      void res.body?.cancel().catch(() => {});
      if (attempt < maxRetries) {
        const jitter = Math.floor(Math.random() * 200);
        await sleep((backoffMs[attempt] ?? 1_500) + jitter);
        return fetchWithRetry(url, attempt + 1, maxRetries);
      }
      throw new Error(`TMDB ${res.status}: ${res.statusText}`);
    }

    if (!res.ok) {
      void res.body?.cancel().catch(() => {});
      throw new Error(`TMDB ${res.status}: ${res.statusText}`);
    }

    return res.json() as Promise<TmdbPageResult>;
  } catch (err) {
    if (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")) {
      metrics.incError();
      if (attempt < maxRetries) {
        const jitter = Math.floor(Math.random() * 200);
        await sleep((backoffMs[attempt] ?? 1_500) + jitter);
        return fetchWithRetry(url, attempt + 1, maxRetries);
      }
    }
    throw err;
  }
}

/**
 * Fetch one page from TMDB.
 * Called server-side only — TMDB token never exposed to browser.
 * Includes LRU cache, single-flight dedup, retry, and circuit breaker.
 */
export async function loadCatalogPage(opts: {
  endpoint: BrowseEndpoint;
  page?: number;
  sort?: string;
  genre?: string;
  year?: string;
  query?: string;
}): Promise<CatalogPage> {
  const page = Math.max(1, Math.min(500, opts.page ?? 1));
  const endpoint = ALLOWED_ENDPOINTS.has(opts.endpoint) ? opts.endpoint : "discover/movie";
  const isTv = endpoint.startsWith("tv/") || endpoint.includes("/tv/") || endpoint.includes("tv");
  const isSearch = endpoint.startsWith("search/");

  // Empty guard for search with no query
  if (isSearch && !opts.query?.trim()) {
    return { movies: [], totalPages: 0, totalResults: 0, page };
  }

  const cacheKey = JSON.stringify({
    endpoint,
    page,
    sort: opts.sort,
    genre: opts.genre,
    year: opts.year,
    query: opts.query?.trim(),
  });
  const ttl = isSearch ? SEARCH_TTL_MS : CATALOG_TTL_MS;

  // 1. In-memory LRU hit
  const cached = pageCacheGet(cacheKey, ttl);
  if (cached) return cached;

  // 2. Circuit breaker check
  if (tmdbCircuit.isOpen) {
    return {
      movies: [],
      totalPages: 0,
      totalResults: 0,
      page,
      error: "TMDB temporarily unavailable — circuit open",
    };
  }

  // 3. Single-flight: deduplicate identical concurrent requests
  return singleFlight(cacheKey, async () => {
    // Check cache again inside the lock (another caller may have just filled it)
    const hit = pageCacheGet(cacheKey, ttl);
    if (hit) return hit;

    // When BACKEND_URL is configured on server, delegate browse/search to backend so UI needs no TMDB keys
    if (typeof window === "undefined" && getServerBackendUrl()) {
      try {
        if (isSearch) {
          const sp = new URLSearchParams({
            q: (opts.query ?? "").trim(),
            type: isTv ? "tv" : "movie",
            page: String(page),
          });
          const data = await fetchBackendJson<CatalogPage>(`/api/search?${sp.toString()}`, {
            timeoutMs: 10_000,
          });
          if (!data.error) pageCacheSet(cacheKey, data);
          return data;
        }
        const sp = new URLSearchParams({ endpoint, page: String(page) });
        if (opts.sort) sp.set("sort", opts.sort);
        if (opts.genre) sp.set("genre", opts.genre);
        if (opts.year) sp.set("year", opts.year);
        const data = await fetchBackendJson<TmdbPageResult>(
          `/api/catalog/browse?${sp.toString()}`,
          {
            timeoutMs: 10_000,
          },
        );
        const movies = (data.results ?? [])
          .filter((r) => r.poster_path || r.backdrop_path)
          .map((r) => mapTmdbItem(r, isTv ? "tv" : "movie"));
        const result: CatalogPage = {
          movies,
          totalPages: Math.min(data.total_pages ?? 1, 500),
          totalResults: data.total_results ?? 0,
          page,
        };
        pageCacheSet(cacheKey, result);
        return result;
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Failed to load catalog from backend";
        return { movies: [], totalPages: 0, totalResults: 0, page, error: msg };
      }
    }

    const url = new URL(`${getTmdbApiBase()}/${endpoint}`);
    url.searchParams.set("page", String(page));
    url.searchParams.set("include_adult", "false");
    addApiKey(url);

    if (endpoint.includes("discover")) {
      url.searchParams.set("sort_by", opts.sort || "popularity.desc");
      url.searchParams.set("vote_count.gte", "10");
      if (opts.genre) {
        const id = GENRE_ID_MAP[opts.genre.toLowerCase()];
        if (id) url.searchParams.set("with_genres", String(id));
      }
      if (opts.year) {
        url.searchParams.set(isTv ? "first_air_date_year" : "primary_release_year", opts.year);
      }
    }

    if (isSearch && opts.query) {
      url.searchParams.set("query", opts.query.trim());
    }

    try {
      metrics.incRequest();
      const data = await fetchWithRetry(url);
      const movies = (data.results ?? [])
        .filter((r) => r.poster_path || r.backdrop_path)
        .map((r) => mapTmdbItem(r, isTv ? "tv" : "movie"));

      const result: CatalogPage = {
        movies,
        totalPages: Math.min(data.total_pages ?? 1, 500),
        totalResults: data.total_results ?? 0,
        page,
      };
      pageCacheSet(cacheKey, result);
      tmdbCircuit.success();
      return result;
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to load from TMDB";
      if (msg.includes("TMDB 4")) {
        tmdbCircuit.releaseHalfOpenProbe();
      } else {
        tmdbCircuit.failure();
      }
      return { movies: [], totalPages: 0, totalResults: 0, page, error: msg };
    }
  }) as Promise<CatalogPage>;
}
