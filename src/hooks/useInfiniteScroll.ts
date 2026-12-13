/**
 * useInfiniteScroll — fetches pages from /api/catalog/browse as user scrolls.
 *
 * Respects rate limits: on 429, waits `retryAfter` seconds and then resumes.
 * Uses an IntersectionObserver on a sentinel div instead of scroll events.
 */

import { useState, useEffect, useRef, useCallback } from "react";
import type { Movie } from "@/data/movies";

export type BrowseEndpoint =
  | "discover/movie"
  | "trending/movie/week"
  | "movie/popular"
  | "movie/top_rated"
  | "movie/now_playing"
  | "movie/upcoming"
  | "search/movie"
  | "tv/popular"
  | "tv/top_rated"
  | "tv/on_the_air"
  | "tv/airing_today"
  | "trending/tv/week"
  | "discover/tv";

export type BrowseOptions = {
  endpoint?: BrowseEndpoint;
  genre?: string;
  platform?: string;
  industry?: string;
  sort?: string;
  year?: string;
  query?: string;
  enabled?: boolean;
};

type TmdbListItem = {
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

type ApiPage = {
  results?: TmdbListItem[];
  total_pages?: number;
  total_results?: number;
  error?: string;
  retryAfter?: number;
};

const IMG_BASE = "https://image.tmdb.org/t/p";
const img = (path: string | null | undefined, size: string) =>
  path ? `${IMG_BASE}/${size}${path}` : "";

/** Returns true for any TV-related TMDB endpoint */
function isTvEndpoint(endpoint?: string): boolean {
  if (!endpoint) return false;
  return (
    endpoint.startsWith("tv/") ||
    endpoint.startsWith("search/tv") ||
    endpoint.includes("/tv/") ||
    endpoint === "discover/tv" ||
    endpoint === "trending/tv/week"
  );
}

function mapItem(r: TmdbListItem, mediaType?: "movie" | "tv"): Movie {
  const year = parseInt((r.release_date || r.first_air_date || "").slice(0, 4)) || 0;
  return {
    id: String(r.id),
    title: r.title || r.name || "Untitled",
    year,
    runtime: "—",
    rating: Math.round((r.vote_average || 0) * 10) / 10,
    maturity: r.adult ? "R" : "PG-13",
    genres: [], // genre_ids require a separate genreMap; resolved at detail time
    description: r.overview || "",
    backdrop: img(r.backdrop_path || r.poster_path, "w1280"),
    poster: img(r.poster_path || r.backdrop_path, "w500"),
    cast: [],
    director: "",
    language: r.original_language || "en",
    country: "",
    studio: "",
    mediaType, // ← stamped so MovieCard routes to correct watch page
  };
}

function buildUrl(page: number, opts: BrowseOptions): string {
  const params = new URLSearchParams({
    endpoint: opts.endpoint || "discover/movie",
    page: String(page),
    sort: opts.sort || "popularity.desc",
  });
  if (opts.genre) params.set("genre", opts.genre);
  if (opts.platform) params.set("platform", opts.platform);
  if (opts.industry) params.set("industry", opts.industry);
  if (opts.year) params.set("year", opts.year);
  if (opts.query) params.set("query", opts.query);
  return `/api/catalog/browse?${params.toString()}`;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export type InfiniteScrollState = {
  movies: Movie[];
  loading: boolean;
  error: string | null;
  hasMore: boolean;
  totalResults: number;
  /** Attach to a sentinel div at the bottom of your list */
  sentinelRef: React.RefCallback<HTMLDivElement>;
  /** Manually trigger a load (e.g. "Load More" button fallback) */
  loadMore: () => void;
};

export function useInfiniteScroll(opts: BrowseOptions): InfiniteScrollState {
  const [movies, setMovies] = useState<Movie[]>([]);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(true);
  const [totalResults, setTotalResults] = useState(0);
  const seenIds = useRef(new Set<string>());
  const loadingRef = useRef(false);
  const requestIdRef = useRef(0);
  const optKey = JSON.stringify(opts);

  // Reset when opts change
  useEffect(() => {
    requestIdRef.current++;
    abortRef.current?.abort();
    setMovies([]);
    setPage(1);
    setHasMore(true);
    setError(null);
    setTotalResults(0);
    seenIds.current.clear();
    loadingRef.current = false;
  }, [optKey]);

  const abortRef = useRef<AbortController | null>(null);

  const fetchPage = useCallback(
    async (p: number, attempt = 0) => {
      if (loadingRef.current || opts.enabled === false) return;
      if (opts.endpoint?.startsWith("search/") && !opts.query?.trim()) return;

      const reqId = ++requestIdRef.current;
      loadingRef.current = true;
      setLoading(true);
      setError(null);

      // Cancel any previous in-flight request for this hook instance
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      const signal =
        typeof AbortSignal.any === "function"
          ? AbortSignal.any([ctrl.signal, AbortSignal.timeout(8_000)])
          : ctrl.signal;

      try {
        const url = buildUrl(p, opts);
        const res = await fetch(url, { signal });
        if (ctrl.signal.aborted || requestIdRef.current !== reqId) return;

        if (res.status === 429) {
          if (attempt >= 3) {
            setError("Rate limited — please tap Retry in a moment.");
            return;
          }
          const rawRetry = Number(res.headers.get("retry-after") || 5);
          const retrySeconds = Number.isFinite(rawRetry) ? Math.max(1, Math.min(15, rawRetry)) : 5;
          setError(`Rate limited — retrying in ${retrySeconds}s…`);
          await sleep(retrySeconds * 1000 + Math.floor(Math.random() * 250));
          if (ctrl.signal.aborted || requestIdRef.current !== reqId) return;
          loadingRef.current = false;
          return fetchPage(p, attempt + 1);
        }

        if (!res.ok) {
          setError(`Failed to load (${res.status})`);
          setHasMore(false);
          return;
        }

        const data: ApiPage = await res.json();
        if (ctrl.signal.aborted || requestIdRef.current !== reqId) return;

        if (data.error) {
          setError(data.error);
          setHasMore(false);
          return;
        }

        const totalPages = Math.min(data.total_pages ?? 1, 500);
        if (data.total_results) setTotalResults(data.total_results);

        // Detect media type from the endpoint so MovieCard routes correctly
        const mediaType: "movie" | "tv" = isTvEndpoint(opts.endpoint) ? "tv" : "movie";

        const newMovies: Movie[] = [];
        for (const r of data.results || []) {
          if (!r.backdrop_path && !r.poster_path) continue;
          const m = mapItem(r, mediaType);
          const dedupKey = `${mediaType}:${m.id}`;
          if (seenIds.current.has(dedupKey)) continue;
          seenIds.current.add(dedupKey);
          newMovies.push(m);
        }

        setMovies((prev) => [...prev, ...newMovies]);
        setHasMore(p < totalPages);
        setPage(p + 1);
      } catch (e) {
        if (ctrl.signal.aborted || requestIdRef.current !== reqId) return;
        if (e instanceof Error && (e.name === "AbortError" || e.name === "TimeoutError")) {
          if (attempt < 2) {
            await sleep(800 * Math.pow(2, attempt));
            if (ctrl.signal.aborted || requestIdRef.current !== reqId) return;
            loadingRef.current = false;
            return fetchPage(p, attempt + 1);
          }
          setError("Request timed out. Tap Retry to try again.");
          return;
        }
        if (attempt < 2) {
          await sleep(800 * Math.pow(2, attempt));
          if (ctrl.signal.aborted || requestIdRef.current !== reqId) return;
          loadingRef.current = false;
          return fetchPage(p, attempt + 1);
        }
        setError(e instanceof Error ? e.message : "Network error");
        setHasMore(false);
      } finally {
        if (requestIdRef.current === reqId) {
          loadingRef.current = false;
          setLoading(false);
        }
      }
    },
    [optKey], // eslint-disable-line react-hooks/exhaustive-deps
  );

  // IntersectionObserver sentinel
  const observerRef = useRef<IntersectionObserver | null>(null);
  const sentinelRef: React.RefCallback<HTMLDivElement> = useCallback(
    (el) => {
      if (observerRef.current) observerRef.current.disconnect();
      if (!el) return;
      observerRef.current = new IntersectionObserver(
        ([entry]) => {
          if (entry.isIntersecting && hasMore && !loadingRef.current) {
            void fetchPage(page);
          }
        },
        { rootMargin: "400px" },
      );
      observerRef.current.observe(el);
    },
    [hasMore, page, fetchPage],
  );

  // Initial load
  useEffect(() => {
    if (opts.enabled !== false) void fetchPage(1);
    return () => {
      observerRef.current?.disconnect();
      abortRef.current?.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [optKey]);

  const loadMore = useCallback(() => {
    if (!loadingRef.current && hasMore) void fetchPage(page);
  }, [page, hasMore, fetchPage]);

  return { movies, loading, error, hasMore, totalResults, sentinelRef, loadMore };
}
