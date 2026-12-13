/**
 * /api/search — Search API Gateway
 *
 * Architecture:
 *  Browser sessionStorage (24h) → CDN s-maxage (24h) → App LRU (24h) → TMDB fallback
 *
 * Features:
 *  - Min 3-char query guard (returns popular results for short queries)
 *  - 24h CDN + app cache for search results (never caches error responses)
 *  - Single-flight dedup: identical concurrent searches share one TMDB call
 *  - Token-bucket rate limiting: max 5 TMDB search calls/s
 *  - Stale-while-revalidate: serve old results instantly, refresh in background
 *  - Circuit breaker: stops hammering TMDB during outages
 */

import { createFileRoute } from "@tanstack/react-router";
import { getServerBackendUrl, proxyRequestToBackend } from "@/lib/backend";
import {
  searchCache,
  trendingCache,
  tmdbCircuit,
  singleFlight,
  acquireSearchToken,
  jsonWithEtag,
} from "@/lib/app-cache";
import { loadCatalogPage, type CatalogPage, type BrowseEndpoint } from "@/lib/catalog-loader";

const MIN_QUERY_LENGTH = 2;
const MAX_QUERY_LENGTH = 200;

export function parseSafePage(raw: string | null, maxPage = 500): number {
  const n = Number(raw ?? 1);
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(maxPage, Math.floor(n));
}

function makeCacheKey(q: string, type: string, page: number): string {
  return `search:${type}:${q.toLowerCase().trim()}:${page}`;
}

function makeTrendingKey(type: string): string {
  return `trending:popular:${type}`;
}

function raceWithAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) {
    return Promise.reject(new Error("Search request aborted"));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new Error("Search request aborted"));
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (v) => {
        signal.removeEventListener("abort", onAbort);
        resolve(v);
      },
      (err) => {
        signal.removeEventListener("abort", onAbort);
        reject(err);
      },
    );
  });
}

async function fetchPopular(type: "movie" | "tv", signal?: AbortSignal): Promise<CatalogPage> {
  const key = makeTrendingKey(type);
  const cached = trendingCache.get(key);
  if (cached) return cached.data as CatalogPage;

  if (tmdbCircuit.isOpen) {
    const stale = trendingCache.getAllowExpired(key);
    if (stale) return stale.data as CatalogPage;
    return {
      movies: [],
      totalPages: 0,
      totalResults: 0,
      page: 1,
      error: "Service temporarily unavailable",
    };
  }

  const result = await raceWithAbort(
    singleFlight(key, async () => {
      const again = trendingCache.get(key);
      if (again) return again.data as CatalogPage;
      await acquireSearchToken();
      return loadCatalogPage({
        endpoint: type === "tv" ? "tv/popular" : "movie/popular",
        page: 1,
      });
    }),
    signal,
  );
  if (!result.error && result.movies.length > 0) {
    trendingCache.set(key, result);
  }
  return result;
}

async function fetchSearch(
  q: string,
  type: "movie" | "tv",
  page: number,
  signal?: AbortSignal,
): Promise<{ data: CatalogPage; source: "app-cache" | "tmdb" | "circuit-open" }> {
  const key = makeCacheKey(q, type, page);

  // 1. App cache hit — instant
  const cached = searchCache.get(key);
  if (cached) {
    // Stale-while-revalidate: if entry is stale and circuit isn't open, refresh in background
    if (Date.now() > cached.staleAt && tmdbCircuit.currentState !== "open") {
      void bgRefreshSearch(key, q, type, page);
    }
    return { data: cached.data as CatalogPage, source: "app-cache" };
  }

  // 2. Circuit breaker check (try stale cache first)
  if (tmdbCircuit.isOpen) {
    const stale = searchCache.getAllowExpired(key);
    if (stale) {
      return { data: stale.data as CatalogPage, source: "app-cache" };
    }
    return {
      data: {
        movies: [],
        totalPages: 0,
        totalResults: 0,
        page,
        error: "Service temporarily unavailable",
      },
      source: "circuit-open",
    };
  }

  // 3. Single-flight: deduplicate identical concurrent requests (caller abort does not fail coalesced peers)
  const data = await raceWithAbort(
    singleFlight(key, async () => {
      const doubleCheck = searchCache.get(key);
      if (doubleCheck) return doubleCheck.data as CatalogPage;

      try {
        await acquireSearchToken();
      } catch (err) {
        tmdbCircuit.releaseHalfOpenProbe();
        throw err;
      }

      const endpoint: BrowseEndpoint = type === "tv" ? "search/tv" : "search/movie";
      const res = await loadCatalogPage({ endpoint, query: q, page });

      if (!res.error) {
        searchCache.set(key, res);
      }
      return res;
    }),
    signal,
  );

  return { data: data as CatalogPage, source: "tmdb" };
}

async function bgRefreshSearch(
  key: string,
  q: string,
  type: "movie" | "tv",
  page: number,
): Promise<void> {
  try {
    await singleFlight(`bg:${key}`, async () => {
      await acquireSearchToken();
      const endpoint: BrowseEndpoint = type === "tv" ? "search/tv" : "search/movie";
      const fresh = await loadCatalogPage({ endpoint, query: q, page });
      if (!fresh.error) {
        searchCache.set(key, fresh);
      }
    });
  } catch {
    // Background refresh — swallow errors silently
  }
}

export const Route = createFileRoute("/api/search")({
  server: {
    handlers: {
      GET: async ({ request }: { request: Request }) => handleSearch(request),
    },
  },
});

export async function handleSearch(request: Request): Promise<Response> {
  const url = new URL(request.url);
  if (getServerBackendUrl()) {
    return proxyRequestToBackend(request, `/api/search${url.search}`);
  }
  const q = (url.searchParams.get("q") ?? "").trim().slice(0, MAX_QUERY_LENGTH);
  const type = url.searchParams.get("type") ?? "movie";
  const page = parseSafePage(url.searchParams.get("page"), 500);

  // Validate type
  if (type !== "movie" && type !== "tv") {
    return Response.json(
      { error: "type must be 'movie' or 'tv'" },
      { status: 400, headers: { "cache-control": "no-store" } },
    );
  }

  // Below minimum → return popular results (no TMDB search)
  if (q.length < MIN_QUERY_LENGTH) {
    try {
      const popular = await fetchPopular(type, request.signal);
      if (popular.error) {
        return Response.json(
          { ...popular, isPopular: true },
          {
            status: 503,
            headers: {
              "content-type": "application/json; charset=utf-8",
              "cache-control": "no-store",
              "x-cache-source": "error",
            },
          },
        );
      }
      return jsonWithEtag(
        request,
        { ...popular, isPopular: true },
        {
          "cache-control": "public, max-age=300, s-maxage=3600, stale-while-revalidate=7200",
          vary: "accept-encoding",
          "x-cache-source": "popular-fallback",
        },
      );
    } catch (err) {
      console.error(
        "[api/search] popular fallback error:",
        err instanceof Error ? err.message : err,
      );
      return Response.json(
        {
          movies: [],
          totalPages: 0,
          totalResults: 0,
          page: 1,
          error: "Failed to load popular titles",
          isPopular: true,
        },
        { status: 503, headers: { "cache-control": "no-store" } },
      );
    }
  }

  try {
    const { data: result, source } = await fetchSearch(q, type, page, request.signal);

    if (result.error) {
      return Response.json(result, {
        status: source === "circuit-open" ? 503 : 502,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
          "x-cache-source": source,
        },
      });
    }

    return jsonWithEtag(request, result, {
      // 2-min browser cache + 24h CDN cache + 48h stale-while-revalidate
      "cache-control": "public, max-age=120, s-maxage=86400, stale-while-revalidate=172800",
      vary: "accept-encoding",
      "x-cache-source": source,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Search failed";
    const isQueueFull = message.includes("rate-limit queue");
    return Response.json(
      {
        movies: [],
        totalPages: 0,
        totalResults: 0,
        page,
        error: isQueueFull
          ? "Search busy — please retry shortly"
          : "Search temporarily unavailable",
      },
      {
        status: isQueueFull ? 429 : 503,
        headers: {
          "cache-control": "no-store",
          ...(isQueueFull ? { "retry-after": "2" } : {}),
        },
      },
    );
  }
}
