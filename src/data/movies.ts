// Resilient TMDB-backed catalog with rate-limited batch queue fetcher.
// Uses a token-bucket to stay under TMDB's ~40 req/10 s limit, fetches
// multiple pages per endpoint, and deduplicates by movie ID.

import { getDemoMovieById, DEMO_BOLLYWOOD_IDS } from "@/data/demo-catalog";
import { tmdb, img } from "@/lib/tmdb";
import {
  ensureTmdbHealth,
  isTmdbAvailable,
  shouldLogTmdbError,
  TmdbUnavailableError,
} from "@/lib/tmdb-health";
import { detailCache, singleFlight } from "@/lib/app-cache";
import { GENRE_NAME_MAP } from "@/lib/tmdb-config";

export type Movie = {
  id: string;
  title: string;
  year: number;
  runtime: string;
  rating: number;
  maturity:
    | "PG"
    | "PG-13"
    | "R"
    | "TV-MA"
    | "TV-14"
    | "TV-PG"
    | "TV-G"
    | "G"
    | "NR"
    | (string & {});
  genres: string[];
  description: string;
  backdrop: string;
  poster: string;
  cast: { id?: number; name: string; role: string; photo: string }[];
  director: string;
  language: string;
  country: string;
  studio: string;
  progress?: number;
  lastSeason?: number;
  lastEpisode?: number;
  /** Distinguishes TV shows from movies. Undefined means movie (default). */
  mediaType?: "movie" | "tv";
};

const MAX_CATALOG_ENTRIES = 2_000;
const cache = new Map<string, Movie>();
export const MOVIES: Movie[] = [];
export const FEATURED_IDS: string[] = [];
export const GENRES: string[] = [];
export const ROWS: { title: string; ids: string[] }[] = [];

const genreMap = new Map<number, string>(
  Object.entries(GENRE_NAME_MAP).map(([id, name]) => [Number(id), name]),
);
const heroEligibilityMeta = new Map<
  string,
  { releaseDate: string; voteCount: number; hasBackdrop: boolean }
>();

function setHeroEligibilityMeta(
  key: string,
  val: { releaseDate: string; voteCount: number; hasBackdrop: boolean },
) {
  if (heroEligibilityMeta.size >= MAX_CATALOG_ENTRIES && !heroEligibilityMeta.has(key)) {
    const oldest = heroEligibilityMeta.keys().next().value;
    if (oldest !== undefined) heroEligibilityMeta.delete(oldest);
  }
  heroEligibilityMeta.set(key, val);
}

const runtimeFmt = (mins?: number | null) =>
  mins && mins > 0 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : "—";

const maturityOf = (adult?: boolean, certification?: string): Movie["maturity"] => {
  if (certification === "G" || certification === "PG") return "PG";
  if (certification === "R" || certification === "NC-17") return "R";
  if (adult) return "R";
  return "PG-13";
};

const languageDisplayNames =
  typeof Intl !== "undefined" && typeof Intl.DisplayNames === "function"
    ? new Intl.DisplayNames(["en"], { type: "language" })
    : null;

function langName(code: string) {
  try {
    return languageDisplayNames?.of(code) ?? code;
  } catch {
    return code;
  }
}

function mapListItem(
  r: {
    id: number;
    media_type?: string;
    title?: string;
    name?: string;
    overview?: string;
    release_date?: string;
    first_air_date?: string;
    vote_average?: number;
    vote_count?: number;
    adult?: boolean;
    backdrop_path?: string | null;
    poster_path?: string | null;
    genre_ids?: number[];
    original_language?: string;
  },
  mediaTypeOverride?: "movie" | "tv",
): Movie {
  const genres = (r.genre_ids ?? [])
    .map((id) => genreMap.get(id))
    .filter((x): x is string => Boolean(x));
  const inferredMediaType: "movie" | "tv" | undefined =
    mediaTypeOverride === "tv" ||
    r.media_type === "tv" ||
    (!r.title && Boolean(r.name)) ||
    (!r.release_date && Boolean(r.first_air_date))
      ? "tv"
      : undefined;
  const releaseDate = (r.release_date || r.first_air_date || "").slice(0, 10);
  const year = parseInt(releaseDate.slice(0, 4)) || 0;
  const itemKey = `${inferredMediaType ?? "movie"}:${r.id}`;
  setHeroEligibilityMeta(itemKey, {
    releaseDate,
    voteCount: r.vote_count ?? 0,
    hasBackdrop: Boolean(r.backdrop_path),
  });
  return {
    id: String(r.id),
    title: r.title || r.name || "Untitled",
    year,
    runtime: "—",
    rating: Math.round((r.vote_average || 0) * 10) / 10,
    maturity: maturityOf(r.adult),
    genres,
    description: r.overview || "",
    backdrop: img(r.backdrop_path || r.poster_path, "w1280"),
    poster: img(r.poster_path || r.backdrop_path, "w500"),
    cast: [],
    director: "",
    language: langName(r.original_language || "en"),
    country: "",
    studio: "",
    ...(inferredMediaType ? { mediaType: inferredMediaType } : {}),
  };
}

export function upsert(m: Movie) {
  const type = m.mediaType ?? "movie";
  const namespacedKey = `${type}:${m.id}`;
  const existing = cache.get(namespacedKey) ?? cache.get(m.id);
  if (existing && (existing.mediaType ?? "movie") === type) {
    Object.assign(existing, m, {
      cast: existing.cast.length ? existing.cast : m.cast,
      director: existing.director || m.director,
      country: existing.country || m.country,
      studio: existing.studio || m.studio,
      runtime: existing.runtime !== "—" ? existing.runtime : m.runtime,
    });
    cache.set(namespacedKey, existing);
    return existing;
  }
  if (MOVIES.length >= MAX_CATALOG_ENTRIES) {
    const evicted = MOVIES.shift();
    if (evicted) {
      const evType = evicted.mediaType ?? "movie";
      cache.delete(`${evType}:${evicted.id}`);
      if (cache.get(evicted.id) === evicted) {
        cache.delete(evicted.id);
      }
    }
  }
  cache.set(namespacedKey, m);
  if (!cache.has(m.id) || (cache.get(m.id)?.mediaType ?? "movie") === type) {
    cache.set(m.id, m);
  }
  MOVIES.push(m);
  return m;
}

// ── Rate-limited batch queue ─────────────────────────────────────────────────
// TMDB free tier: ~40 requests per 10 seconds.
// We cap at MAX_RPS tokens per second with a token-bucket + concurrency limit.

const MAX_RPS = 18; // max requests per second leaving the queue
const QUEUE_CONCURRENCY = 12; // max in-flight at once
const MAX_RETRIES = 3; // retries on 429 / 5xx
const INTER_PAGE_MS = 50; // ms between pages of the same endpoint

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

// Token-bucket: drains at MAX_RPS tokens/sec, refills continuously.
let tokens = MAX_RPS;
let lastRefill = Date.now();
function refill() {
  const now = Date.now();
  const elapsed = (now - lastRefill) / 1000;
  tokens = Math.min(MAX_RPS, tokens + elapsed * MAX_RPS);
  lastRefill = now;
}
async function acquireToken() {
  while (true) {
    refill();
    if (tokens >= 1) {
      tokens -= 1;
      return;
    }
    const neededMs = Math.max(50, Math.ceil(((1 - tokens) / MAX_RPS) * 1000));
    await sleep(neededMs);
  }
}

let activeRequests = 0;
const requestQueue: Array<() => void> = [];
async function acquireSlot() {
  if (activeRequests < QUEUE_CONCURRENCY) {
    activeRequests++;
    return;
  }
  await new Promise<void>((resolve) => requestQueue.push(resolve));
  activeRequests++;
}
function releaseSlot() {
  activeRequests = Math.max(0, activeRequests - 1);
  requestQueue.shift()?.();
}

/** Single TMDB page with rate-limiting, backoff on 429, and iterative retry (never holds slot across sleep). */
async function fetchPage<T>(
  path: string,
  params: Record<string, string | number>,
): Promise<T> {
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    await acquireSlot();
    let retryBackoff: number | null = null;
    try {
      await acquireToken();
      return await tmdb<T>(path, params, { skipRetry: true });
    } catch (err: unknown) {
      const is429 =
        err instanceof Error && (err.message.includes("429") || err.message.includes("rate"));
      const is5xx = err instanceof Error && /5\d\d/.test(err.message);
      if ((is429 || is5xx) && attempt < MAX_RETRIES) {
        retryBackoff = is429 ? 2000 * Math.pow(2, attempt) : 500 * Math.pow(2, attempt);
        console.warn(`[meowmovies] rate-limited on ${path}, retry ${attempt + 1} in ${retryBackoff}ms`);
      } else {
        throw err;
      }
    } finally {
      releaseSlot();
    }
    if (retryBackoff !== null) {
      await sleep(retryBackoff);
    }
  }
  throw new Error(`TMDB fetchPage exhausted retries for ${path}`);
}

type PagedResult = { results?: unknown[]; total_pages?: number };

/**
 * Fetches `maxPages` pages of a TMDB list endpoint via the queue.
 * Returns all upserted movie IDs.
 */
async function fetchListPaged(
  path: string,
  params: Record<string, string | number> = {},
  maxPages = 3,
  mediaTypeOverride?: "movie" | "tv",
): Promise<string[]> {
  if (!isTmdbAvailable()) return [];
  const ids: string[] = [];
  let page = 1;
  while (page <= maxPages) {
    try {
      const data = await fetchPage<PagedResult>(path, { ...params, page });
      const results = (data.results || []) as Parameters<typeof mapListItem>[0][];
      let added = 0;
      for (const r of results) {
        if (!r.backdrop_path && !r.poster_path) continue;
        const m = mapListItem(r, mediaTypeOverride);
        upsert(m);
        ids.push(m.mediaType === "tv" ? `tv:${m.id}` : m.id);
        added++;
      }
      const totalPages = data.total_pages ?? 1;
      if (page >= totalPages || page >= maxPages || added === 0) break;
      page++;
      await sleep(INTER_PAGE_MS); // small pause between pages of same endpoint
    } catch (e) {
      if (shouldLogTmdbError(e)) {
        console.warn("[meowmovies] fetchListPaged failed", path, `page ${page}`);
      }
      break;
    }
  }
  return ids;
}

/** Fetch a single-genre discover page (batched, rate-limited). */
async function fetchGenreRow(genreId: number, genreName: string, pages = 2): Promise<string[]> {
  return fetchListPaged(
    "/discover/movie",
    {
      with_genres: genreId,
      sort_by: "popularity.desc",
      "vote_count.gte": 100,
      include_adult: "false",
    },
    pages,
  );
}

// ── Catalog shape ─────────────────────────────────────────────────────────────

export type PreloadData = {
  movies: Movie[];
  featured: string[];
  genres: string[];
  rows: { title: string; ids: string[] }[];
};

function snapshot(): PreloadData {
  const featuredSet = new Set(FEATURED_IDS);
  const referencedSet = new Set<string>(FEATURED_IDS);
  for (const r of ROWS) {
    for (const id of r.ids) referencedSet.add(id);
  }
  // Ensure every genre keeps at least one poster sample in MOVIES for /genres tiles
  const coveredGenres = new Set<string>();
  const kept: Movie[] = [];
  for (const m of MOVIES) {
    const namespacedKey = `${m.mediaType ?? "movie"}:${m.id}`;
    const isFeatured = featuredSet.has(m.id) || featuredSet.has(namespacedKey);
    const isReferenced = isFeatured || referencedSet.has(m.id) || referencedSet.has(namespacedKey);
    const neededForGenre = !isReferenced && m.genres.some((g) => !coveredGenres.has(g));
    if (!isReferenced && !neededForGenre) continue;
    for (const g of m.genres) coveredGenres.add(g);
    if (isFeatured) {
      kept.push({ ...m });
    } else {
      kept.push({
        ...m,
        description: "",
        cast: [],
        director: "",
        country: "",
        studio: "",
      });
    }
  }
  return {
    movies: kept,
    featured: [...FEATURED_IDS],
    genres: [...GENRES],
    rows: ROWS.map((r) => ({ title: r.title, ids: [...r.ids] })),
  };
}

export function hydrateMovies(data?: PreloadData | null) {
  if (!data?.movies.length) return;
  cache.clear();
  MOVIES.length = 0;
  for (const m of data.movies) {
    const copy: Movie = { ...m, genres: [...m.genres], cast: m.cast.map((c) => ({ ...c })) };
    const type = copy.mediaType ?? "movie";
    cache.set(`${type}:${copy.id}`, copy);
    cache.set(copy.id, copy);
    MOVIES.push(copy);
  }
  FEATURED_IDS.length = 0;
  FEATURED_IDS.push(...data.featured);
  GENRES.length = 0;
  GENRES.push(...data.genres);
  ROWS.length = 0;
  ROWS.push(...data.rows.map((r) => ({ title: r.title, ids: [...r.ids] })));
}

let preloadPromise: Promise<PreloadData> | null = null;
let preloadGeneration = 0;

export function resetPreloadMovies(): void {
  preloadGeneration++;
  preloadPromise = null;
  cache.clear();
  heroEligibilityMeta.clear();
  genreMap.clear();
  for (const [id, name] of Object.entries(GENRE_NAME_MAP)) {
    genreMap.set(Number(id), name);
  }
  MOVIES.length = 0;
  FEATURED_IDS.length = 0;
  GENRES.length = 0;
  ROWS.length = 0;
}

export function clearMoviesCatalogCaches(): void {
  resetPreloadMovies();
}

// TMDB genre IDs for the genre rows
const GENRE_ROWS: { id: number; name: string }[] = [
  { id: 28, name: "Action" },
  { id: 35, name: "Comedy" },
  { id: 27, name: "Horror" },
  { id: 18, name: "Drama" },
  { id: 878, name: "Sci-Fi" },
  { id: 10749, name: "Romance" },
  { id: 12, name: "Adventure" },
  { id: 53, name: "Thriller" },
];

function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

function isHeroReleased(id: string): boolean {
  const m = getMovie(id);
  if (!m) return false;
  const metaKey = `${m.mediaType ?? "movie"}:${m.id}`;
  const meta = heroEligibilityMeta.get(metaKey);
  const today = todayIsoDate();

  if (meta) {
    if (!meta.hasBackdrop) return false;
    if (!meta.releaseDate || meta.releaseDate.length < 10) return false;
    if (meta.releaseDate > today) return false;
    if (m.rating <= 0 || meta.voteCount < 10) return false;
    return true;
  }

  const currentYear = Number(today.slice(0, 4));
  return Boolean(m.backdrop) && m.year > 0 && m.year <= currentYear && m.rating > 0;
}

/**
 * Selects 5 hero featured titles (strictly released & rated, never unreleased announcements):
 * - Mixes latest released trending movies, latest released Bollywood movies, and latest released web series.
 * - Order: [Released Trending Movie, Latest Web Series, Latest Bollywood, Released Trending Movie, Latest Bollywood/Series]
 */
export function selectHeroFeaturedIds(
  trendingIds: string[],
  bollywoodIds: string[],
  fallbackBollywoodIds: string[] = [],
  seriesIds: string[] = [],
): string[] {
  for (const fid of fallbackBollywoodIds) {
    if (!cache.has(fid)) {
      const demo = getDemoMovieById(fid);
      if (demo) upsert(demo);
    }
  }

  const keyFor = (id: string) => {
    const m = getMovie(id);
    return m ? `${m.mediaType ?? "movie"}:${m.id}` : id;
  };

  const isBollywood = (id: string) => {
    if (bollywoodIds.includes(id) || fallbackBollywoodIds.includes(id)) return true;
    const m = getMovie(id);
    return (
      m?.language?.toLowerCase() === "hindi" || m?.country?.toLowerCase().includes("india") || false
    );
  };

  const releasedTrending = trendingIds.filter(isHeroReleased);
  const releasedBollywood = [
    ...bollywoodIds,
    ...trendingIds.filter(isBollywood),
    ...fallbackBollywoodIds,
  ].filter((id, i, arr) => arr.indexOf(id) === i && isHeroReleased(id));
  const releasedSeries = seriesIds.filter(
    (id, i, arr) => arr.indexOf(id) === i && isHeroReleased(id),
  );

  const pickedKeys = new Set<string>();
  const pickNext = (pool: string[]): string | undefined => {
    for (const id of pool) {
      const k = keyFor(id);
      if (!pickedKeys.has(k)) {
        pickedKeys.add(k);
        return id;
      }
    }
    return undefined;
  };

  const pickedFlexPool = releasedTrending.filter((id) => !isBollywood(id));
  const slotTypes = ["flex", "series", "bolly", "flex", "series"] as const;
  const heroIds: string[] = [];

  for (const slot of slotTypes) {
    let chosen: string | undefined;
    if (slot === "series") {
      chosen =
        pickNext(releasedSeries) ?? pickNext(releasedTrending) ?? pickNext(releasedBollywood);
    } else if (slot === "bolly") {
      chosen =
        pickNext(releasedBollywood) ?? pickNext(releasedTrending) ?? pickNext(releasedSeries);
    } else {
      chosen =
        pickNext(pickedFlexPool) ??
        pickNext(releasedTrending) ??
        pickNext(releasedSeries) ??
        pickNext(releasedBollywood);
    }
    if (chosen) heroIds.push(chosen);
  }

  // Fallback fill strictly from released titles (only if pools had < 5 unique released items)
  const fallbackPool = [
    ...releasedTrending,
    ...releasedSeries,
    ...releasedBollywood,
    ...fallbackBollywoodIds,
    ...MOVIES.map((m) => (m.mediaType === "tv" ? `tv:${m.id}` : m.id)),
  ].filter(isHeroReleased);

  while (heroIds.length < 5) {
    const next = pickNext(fallbackPool);
    if (!next) break;
    heroIds.push(next);
  }

  return heroIds.slice(0, 5);
}

export function preloadMovies(forceFresh = false): Promise<PreloadData> {
  if (forceFresh) {
    preloadPromise = null;
  } else if (preloadPromise) {
    return preloadPromise;
  }
  const generation = preloadGeneration;
  preloadPromise = (async (): Promise<PreloadData> => {
    const stale = () => generation !== preloadGeneration;

    if (!isTmdbAvailable() || stale()) return emptyCatalog();

    // ── 1 & 2. Fetch genre lists IN PARALLEL with core + secondary + genre rows ──
    const today = todayIsoDate();
    const genresToFetch = GENRE_ROWS.slice(0, 4);
    const genreFetchPromise = Promise.all([
      tmdb<{ genres: { id: number; name: string }[] }>("/genre/movie/list"),
      tmdb<{ genres: { id: number; name: string }[] }>("/genre/tv/list").catch(() => ({
        genres: [],
      })),
    ])
      .then(([movieGenres, tvGenres]) => {
        if (stale()) return;
        movieGenres.genres.forEach((x) => genreMap.set(x.id, x.name));
        tvGenres.genres.forEach((x) => {
          if (!genreMap.has(x.id)) genreMap.set(x.id, x.name);
        });
        GENRES.length = 0;
        GENRES.push(...new Set(movieGenres.genres.map((x) => x.name)));
      })
      .catch((e) => {
        if (shouldLogTmdbError(e)) console.warn("[meowmovies] genres unavailable");
      });

    const [
      trending,
      popular,
      bollywood,
      latestSeries,
      topRated,
      nowPlaying,
      upcoming,
      ...genreResults
    ] = await Promise.all([
      fetchListPaged("/trending/movie/week", {}, 1),
      fetchListPaged("/movie/popular", {}, 1),
      fetchListPaged(
        "/discover/movie",
        {
          with_original_language: "hi",
          region: "IN",
          sort_by: "popularity.desc",
          "primary_release_date.lte": today,
          "vote_count.gte": 10,
          include_adult: "false",
        },
        1,
      ),
      fetchListPaged("/trending/tv/week", {}, 1, "tv"),
      fetchListPaged("/movie/top_rated", {}, 1),
      fetchListPaged("/movie/now_playing", {}, 1),
      fetchListPaged("/movie/upcoming", {}, 1),
      ...genresToFetch.map(({ id, name }) =>
        fetchGenreRow(id, name, 1).catch(() => [] as string[]),
      ),
    ]);
    await genreFetchPromise;
    if (stale()) return emptyCatalog();

    // If every live TMDB fetch failed, fail cleanly instead of poisoning the
    // live catalog cache with only the 4 fallback Bollywood demo titles.
    const hasLiveResults =
      trending.length > 0 ||
      popular.length > 0 ||
      bollywood.length > 0 ||
      latestSeries.length > 0 ||
      topRated.length > 0 ||
      nowPlaying.length > 0 ||
      upcoming.length > 0;
    if (!hasLiveResults) {
      return emptyCatalog();
    }

    // Ensure fallback Bollywood demo movies are registered in cache
    for (const bid of DEMO_BOLLYWOOD_IDS) {
      if (!cache.has(bid)) {
        const d = getDemoMovieById(bid);
        if (d) upsert(d);
      }
    }

    // Featured = 5 released titles mixing trending movies, Bollywood, and latest web series
    FEATURED_IDS.length = 0;
    FEATURED_IDS.push(
      ...selectHeroFeaturedIds(trending, bollywood, DEMO_BOLLYWOOD_IDS, latestSeries),
    );

    const bollywoodRowIds = bollywood.length > 0 ? bollywood : DEMO_BOLLYWOOD_IDS;

    // IDs per row: 12 for SSR — cuts HTML payload & DOM node count significantly.
    // Client-side IDB preloader fills in the rest after hydration.
    const ROW_LIMIT = 12;
    ROWS.length = 0;
    if (trending.length)
      ROWS.push({ title: "Trending This Week", ids: [...new Set(trending)].slice(0, ROW_LIMIT) });
    if (latestSeries.length)
      ROWS.push({
        title: "Trending Web Series",
        ids: [...new Set(latestSeries.filter(isHeroReleased))].slice(0, ROW_LIMIT),
      });
    if (bollywoodRowIds.length)
      ROWS.push({
        title: "Latest in Bollywood",
        ids: [...new Set(bollywoodRowIds)].slice(0, ROW_LIMIT),
      });
    if (popular.length)
      ROWS.push({ title: "Popular Right Now", ids: [...new Set(popular)].slice(0, ROW_LIMIT) });
    if (topRated.length)
      ROWS.push({
        title: "Top Rated of All Time",
        ids: [...new Set(topRated)].slice(0, ROW_LIMIT),
      });
    if (nowPlaying.length)
      ROWS.push({
        title: "Now Playing in Theaters",
        ids: [...new Set(nowPlaying)].slice(0, ROW_LIMIT),
      });
    if (upcoming.length)
      ROWS.push({ title: "Coming Soon", ids: [...new Set(upcoming)].slice(0, ROW_LIMIT) });

    genreResults.forEach((ids, j) => {
      if (ids.length > 0) {
        ROWS.push({
          title: `Best of ${genresToFetch[j].name}`,
          ids: [...new Set(ids)].slice(0, ROW_LIMIT),
        });
      }
    });

    return snapshot();
  })();
  return preloadPromise;
}

export function emptyCatalog(): PreloadData {
  return { movies: [], featured: [], genres: [], rows: [] };
}

export const getMovie = (id: string, mediaType?: "movie" | "tv") => {
  if (id.startsWith("tv:") || id.startsWith("movie:")) {
    return cache.get(id);
  }
  if (mediaType) {
    return (
      cache.get(`${mediaType}:${id}`) ??
      (cache.get(id)?.mediaType === mediaType ? cache.get(id) : undefined)
    );
  }
  return cache.get(`movie:${id}`) ?? cache.get(id) ?? cache.get(`tv:${id}`);
};
export const moviesByIds = (ids: string[]) =>
  ids.map((id) => getMovie(id)).filter((m): m is Movie => Boolean(m));
export const moviesByGenre = (g: string) => MOVIES.filter((m) => m.genres.includes(g));

function isFullDetailMovie(m: Movie | undefined): boolean {
  if (!m) return false;
  return Boolean(m.description || m.cast.length > 0 || m.director || m.studio);
}

// ── On-demand detail fetch ────────────────────────────────────────────────────
export async function fetchMovieDetails(id: string): Promise<Movie | null> {
  const cleanId = id.trim();
  const cached = getMovie(cleanId, "movie");
  if (cached && isFullDetailMovie(cached)) return cached;

  const demo = getDemoMovieById(cleanId);
  if (demo) {
    upsert(demo);
    return cache.get(`movie:${cleanId}`) ?? cache.get(cleanId) ?? demo;
  }

  const summaryCached = detailCache.get(`summary:movie:${cleanId}`)?.data as Movie | undefined;
  if (summaryCached && isFullDetailMovie(summaryCached)) {
    upsert(summaryCached);
    return summaryCached;
  }
  const lru = detailCache.get(`movie:${cleanId}`)?.data as (Movie | { movie: Movie }) | undefined;
  if (lru) {
    const m = lru && "movie" in lru ? lru.movie : lru;
    if (m && isFullDetailMovie(m)) {
      upsert(m);
      return m;
    }
  }

  if (!isTmdbAvailable()) return cached ?? null;

  return singleFlight(`movie-details:${cleanId}`, async () => {
    const existing = getMovie(cleanId, "movie");
    if (existing && isFullDetailMovie(existing)) return existing;

    try {
      const d = await tmdb<{
        id: number;
        title?: string;
        original_title?: string;
        overview?: string;
        release_date?: string;
        runtime?: number;
        vote_average?: number;
        adult?: boolean;
        backdrop_path?: string | null;
        poster_path?: string | null;
        genres?: { id: number; name: string }[];
        original_language?: string;
        production_countries?: { name: string }[];
        production_companies?: { name: string }[];
        external_ids?: { imdb_id?: string | null };
        release_dates?: {
          results: { iso_3166_1: string; release_dates: { certification: string }[] }[];
        };
        credits?: {
          cast?: { name: string; character?: string; profile_path?: string | null }[];
          crew?: { name: string; job: string }[];
        };
      }>(`/movie/${cleanId}`, { append_to_response: "release_dates,credits,external_ids" });

      const credits = d.credits ?? { cast: [], crew: [] };

      let certification = "";
      const usRel = (d.release_dates?.results || []).find((r) => r.iso_3166_1 === "US");
      if (usRel) {
        const cert = usRel.release_dates.find((x) => x.certification);
        certification = cert?.certification || "";
      }

      const director = (credits.crew || []).find((c) => c.job === "Director")?.name || "—";
      const cast = (credits.cast || []).slice(0, 12).map((c) => ({
        name: c.name,
        role: c.character || "—",
        photo: c.profile_path ? img(c.profile_path, "w300") : "",
      }));

      const movie: Movie = {
        id: String(d.id),
        title: d.title || d.original_title || "Untitled",
        year: parseInt((d.release_date || "").slice(0, 4)) || 0,
        runtime: runtimeFmt(d.runtime),
        rating: Math.round((d.vote_average || 0) * 10) / 10,
        maturity: maturityOf(d.adult, certification),
        genres: (d.genres || []).map((g) => g.name),
        description: d.overview || "",
        backdrop: img(d.backdrop_path || d.poster_path, "w1280"),
        poster: img(d.poster_path || d.backdrop_path, "w500"),
        cast,
        director,
        language: langName(d.original_language || "en"),
        country: (d.production_countries || []).map((c) => c.name).join(", ") || "—",
        studio:
          (d.production_companies || [])
            .map((c) => c.name)
            .slice(0, 2)
            .join(", ") || "—",
      };

      upsert(movie);
      detailCache.set(`summary:movie:${movie.id}`, movie);
      return getMovie(movie.id, "movie") || movie;
    } catch (e) {
      if (shouldLogTmdbError(e)) console.warn("[meowmovies] fetchMovieDetails failed", cleanId);
      return getMovie(cleanId, "movie") ?? getDemoMovieById(cleanId) ?? null;
    }
  });
}

export async function fetchTvShowDetails(id: string): Promise<Movie | null> {
  const cleanId = id.trim();
  const cached = getMovie(cleanId, "tv");
  if (cached) return cached;

  const summaryCached = detailCache.get(`summary:tv:${cleanId}`)?.data as Movie | undefined;
  if (summaryCached) {
    upsert(summaryCached);
    return summaryCached;
  }
  const lru = detailCache.get(`tv:${cleanId}`)?.data as (Movie | { movie: Movie }) | undefined;
  if (lru) {
    const m = lru && "movie" in lru ? lru.movie : lru;
    if (m) {
      upsert(m);
      return m;
    }
  }

  return singleFlight(`tv-details:${cleanId}`, async () => {
    const existing = getMovie(cleanId, "tv");
    if (existing) return existing;

    if (isTmdbAvailable()) {
      try {
        const d = await tmdb<{
          id: number;
          name?: string;
          original_name?: string;
          overview?: string;
          first_air_date?: string;
          episode_run_time?: number[];
          vote_average?: number;
          backdrop_path?: string | null;
          poster_path?: string | null;
          genres?: { id: number; name: string }[];
          original_language?: string;
          origin_country?: string[];
          production_companies?: { name: string }[];
          content_ratings?: { results: { iso_3166_1: string; rating: string }[] };
          credits?: {
            cast?: { name: string; character?: string; profile_path?: string | null }[];
            crew?: { name: string; job: string }[];
          };
        }>(`/tv/${cleanId}`, { append_to_response: "content_ratings,credits" });

        const credits = d.credits ?? { cast: [], crew: [] };

        let rating = "TV-14";
        const usRating = (d.content_ratings?.results || []).find((r) => r.iso_3166_1 === "US");
        if (usRating) {
          rating = usRating.rating || "TV-14";
        }

        const cast = (credits.cast || []).slice(0, 12).map((c) => ({
          name: c.name,
          role: c.character || "—",
          photo: c.profile_path ? img(c.profile_path, "w300") : "",
        }));

        const runtimeVal =
          d.episode_run_time && d.episode_run_time.length > 0 ? d.episode_run_time[0] : 45;

        const movie: Movie = {
          id: String(d.id),
          title: d.name || d.original_name || "Untitled TV Show",
          year: parseInt((d.first_air_date || "").slice(0, 4)) || 0,
          runtime: `${runtimeVal} min`,
          rating: Math.round((d.vote_average || 0) * 10) / 10,
          maturity: rating as Movie["maturity"],
          genres: (d.genres || []).map((g) => g.name),
          description: d.overview || "",
          backdrop: img(d.backdrop_path || d.poster_path, "w1280"),
          poster: img(d.poster_path || d.backdrop_path, "w500"),
          cast,
          director: "—",
          language: langName(d.original_language || "en"),
          country: d.origin_country?.join(", ") || "—",
          studio:
            (d.production_companies || [])
              .map((c) => c.name)
              .slice(0, 2)
              .join(", ") || "—",
          mediaType: "tv",
        };

        upsert(movie);
        detailCache.set(`summary:tv:${movie.id}`, movie);
        return getMovie(movie.id, "tv") || movie;
      } catch (e) {
        if (shouldLogTmdbError(e)) console.warn("[meowmovies] fetchTvShowDetails failed", cleanId);
      }
    }

    // Browser fallback to /api/tv/:id endpoint
    if (typeof window !== "undefined") {
      try {
        const res = await fetch(`/api/tv/${cleanId}`, {
          signal: AbortSignal.timeout(8000),
          headers: { accept: "application/json" },
        });
        if (res.ok) {
          const d = (await res.json()) as {
            id: string;
            name: string;
            overview: string;
            poster: string;
            backdrop: string;
            rating: number;
            year: number;
            genres: string[];
          };
          const movie: Movie = {
            id: String(d.id),
            title: d.name || "Untitled TV Show",
            year: d.year || 0,
            runtime: "45 min",
            rating: d.rating || 0,
            maturity: "TV-14",
            genres: d.genres || [],
            description: d.overview || "",
            backdrop: d.backdrop || "",
            poster: d.poster || "",
            cast: [],
            director: "—",
            language: "en",
            country: "—",
            studio: "—",
            mediaType: "tv",
          };
          upsert(movie);
          detailCache.set(`summary:tv:${movie.id}`, movie);
          return getMovie(movie.id, "tv") || movie;
        }
      } catch {
        // ignore
      }
    }

    return getMovie(cleanId, "tv") ?? null;
  });
}

// ── Search ────────────────────────────────────────────────────────────────────
export async function searchMovies(query: string): Promise<Movie[]> {
  if (!query.trim()) return [];
  if (!(await ensureTmdbHealth())) {
    const q = query.toLowerCase();
    return MOVIES.filter((m) => m.title.toLowerCase().includes(q));
  }
  try {
    const data = await fetchPage<{ results?: Parameters<typeof mapListItem>[0][] }>(
      "/search/movie",
      { query, include_adult: "false", page: 1 },
    );
    const out: Movie[] = [];
    for (const r of data.results || []) {
      if (!r.backdrop_path && !r.poster_path) continue;
      const m = mapListItem(r);
      upsert(m);
      const stored = cache.get(m.id);
      if (stored) out.push(stored);
    }
    return out;
  } catch (e) {
    if (shouldLogTmdbError(e)) console.warn("[meowmovies] search failed");
    const q = query.toLowerCase();
    return MOVIES.filter((m) => m.title.toLowerCase().includes(q));
  }
}
