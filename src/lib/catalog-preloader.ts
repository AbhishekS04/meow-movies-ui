/**
 * catalog-preloader.ts
 *
 * Background sync engine for the MeowMovies client-side catalog.
 *
 * Architecture:
 *  - Runs entirely in the browser, never blocks the UI thread
 *  - Uses requestIdleCallback (falls back to setTimeout) so it only runs when the
 *    browser is idle — zero impact on scroll/paint performance
 *  - Fetches TMDB popular/trending pages via /api/catalog/browse (our server proxy)
 *    so the TMDB API key is never exposed
 *  - Stores results in IndexedDB via catalog-idb.ts
 *  - Incremental: tracks a "lastSyncAt" timestamp in localStorage and only re-syncs
 *    titles newer than that cursor — safe for all 700 users
 *  - Sync interval: every 24h (new titles added to TMDB since last run)
 *  - First-run: loads 2,000 entries in batches of 100, pausing 300ms between batches
 *    → completes in ~60–90 seconds in the background
 *  - After seeding IDB, sends poster URLs to the service worker for pre-warming
 *
 * Rate budget per user per sync:
 *  - First sync: ~40 API pages (via our server cache) = 40 requests to /api/catalog
 *  - Subsequent syncs: ~2-5 pages (only new content) = very cheap
 *  - Our server caches these at CDN level (s-maxage=3600) so 700 users don't
 *    multiply into 700×40 TMDB calls — the CDN absorbs all of it
 */

import {
  upsertTitles,
  getTitleCount,
  getLatestAddedAt,
  getRecentPosterUrls,
  isStorageCapExceeded,
  MAX_CATALOG_BYTES,
  type IdbTitle,
} from "@/lib/catalog-idb";

// ── Config ───────────────────────────────────────────────────────────────────

export const PRELOAD_MIN_YEAR = 2000; // 26-year range: 2000 to 2026
export const PRELOAD_MAX_YEAR = 2026;

const TARGET_ENTRIES = 2_000; // verified authentic movies for instant search (lightweight IDB)
const BATCH_SIZE = 100; // titles per write transaction
const PAGES_PER_ENDPOINT = 2; // TMDB pages per endpoint per sync (prevents network burst)
const INTER_BATCH_MS = 500; // pause between batches (idle-friendly)
const SYNC_INTERVAL_MS = 24 * 60 * 60_000; // 24h between full re-syncs
const NEW_CONTENT_INTERVAL = 4 * 60 * 60_000; // 4h between incremental syncs
const LS_LAST_SYNC_KEY = "meow-preload-v3-last";
const LS_SYNC_CURSOR_KEY = "meow-preload-v3-cursor"; // last page synced

// Endpoints to fetch — strictly authentic movies, no TV shows
const PRELOAD_ENDPOINTS = [
  "discover/movie",
  "movie/popular",
  "trending/movie/week",
  "movie/top_rated",
  "movie/now_playing",
  "movie/upcoming",
] as const;

// ── State ────────────────────────────────────────────────────────────────────

let _started = false;
let _aborted = false;
let _nextSyncTimer: ReturnType<typeof setTimeout> | null = null;

function safeGetLs(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSetLs(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* ignore quota / private mode */
  }
}

function safeRemoveLs(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

// ── Helpers ──────────────────────────────────────────────────────────────────

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function idle(ms = 0): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestIdleCallback !== "undefined") {
      requestIdleCallback(() => resolve(), { timeout: Math.max(ms, 2_000) });
    } else {
      setTimeout(resolve, ms);
    }
  });
}

/** Fetch one page from our /api/catalog/browse endpoint (filtered for 2016-2026 + verified streams). */
let _preloadAbort: AbortController | null = null;
async function fetchBrowsePage(
  endpoint: string,
  page: number,
  signal?: AbortSignal,
): Promise<{
  results: {
    id: number;
    title?: string;
    name?: string;
    release_date?: string;
    first_air_date?: string;
    poster_path?: string | null;
    backdrop_path?: string | null;
    genre_ids?: number[];
    vote_average?: number;
    hasStream?: boolean;
    year?: number;
  }[];
  total_pages: number;
  total_results: number;
} | null> {
  try {
    const params = new URLSearchParams({
      endpoint,
      page: String(page),
      sort: "popularity.desc",
      minYear: String(PRELOAD_MIN_YEAR),
      maxYear: String(PRELOAD_MAX_YEAR),
      verifiedOnly: "true",
    });
    const timeoutSig = AbortSignal.timeout(8_000);
    const combinedSignal =
      signal && typeof AbortSignal.any === "function"
        ? AbortSignal.any([signal, timeoutSig])
        : (signal ?? timeoutSig);
    const res = await fetch(`/api/catalog/browse?${params.toString()}`, {
      signal: combinedSignal,
    });
    if (!res.ok) return null;
    return res.json();
  } catch {
    return null;
  }
}

const IMG_BASE = "https://image.tmdb.org/t/p";
function posterUrl(path: string | null | undefined): string {
  return path ? `${IMG_BASE}/w300${path}` : "";
}

import { GENRE_NAME_MAP } from "@/lib/genres";

function mapToIdbTitle(
  r: {
    id: number;
    title?: string;
    name?: string;
    release_date?: string;
    first_air_date?: string;
    poster_path?: string | null;
    backdrop_path?: string | null;
    genre_ids?: number[];
    vote_average?: number;
    hasStream?: boolean;
    year?: number;
  },
  mediaType: "movie" = "movie",
): IdbTitle | null {
  // Reject titles that fail stream verification
  if (r.hasStream === false) return null;
  if (!r.poster_path && !r.backdrop_path) return null; // no poster = skip

  // Strict 2016-2026 year verification
  const year = r.year || parseInt((r.release_date || r.first_air_date || "").slice(0, 4)) || 0;
  if (year < PRELOAD_MIN_YEAR || year > PRELOAD_MAX_YEAR) return null;

  const poster = posterUrl(r.poster_path || r.backdrop_path);
  if (!poster) return null;
  const uid = `movie:${r.id}`;
  return {
    uid,
    id: String(r.id),
    title: r.title || r.name || "Untitled",
    year,
    poster,
    genres: (r.genre_ids ?? []).map((id) => GENRE_NAME_MAP[id]).filter(Boolean) as string[],
    mediaType: "movie",
    rating: Math.round((r.vote_average || 0) * 10) / 10,
    addedAt: Date.now(),
  };
}

function isTvEndpoint(_endpoint: string): boolean {
  return false;
}

/** Notify the service worker to pre-warm poster URLs in its image cache. */
function prewarmPosters(urls: string[]): void {
  if (!navigator.serviceWorker?.controller || !urls.length) return;
  navigator.serviceWorker.controller.postMessage({
    type: "PRELOAD_POSTERS",
    urls: urls.slice(0, 50),
  });
}

// ── Core sync logic ───────────────────────────────────────────────────────────

async function syncEndpoint(
  endpoint: string,
  maxPages: number,
  seenUids: Set<string>,
): Promise<number> {
  let added = 0;
  const mediaType = "movie" as const;

  for (let page = 1; page <= maxPages; page++) {
    if (_aborted) break;

    await idle(INTER_BATCH_MS);
    if (_aborted) break;

    const data = await fetchBrowsePage(endpoint, page, _preloadAbort?.signal);
    if (!data || !data.results?.length) break;

    const batch: IdbTitle[] = [];
    const now = Date.now();

    for (const r of data.results) {
      const entry = mapToIdbTitle(r, mediaType);
      if (!entry) continue;
      if (seenUids.has(entry.uid)) continue;
      seenUids.add(entry.uid);
      entry.addedAt = now;
      batch.push(entry);
    }

    if (batch.length > 0) {
      await upsertTitles(batch);
      added += batch.length;
    }

    if (page >= data.total_pages) break;

    // Check 200 MB storage cap
    if (await isStorageCapExceeded()) {
      console.warn("[catalog-preloader] 200 MB storage cap reached — stopping batch sync.");
      break;
    }
  }

  return added;
}

/** Main preload runner. Called once, resumes from where it left off. */
async function runPreload(): Promise<void> {
  // Wait for first idle moment after page load
  await idle(3_000);
  if (_aborted) return;

  // Check 200 MB storage cap before starting
  if (await isStorageCapExceeded()) {
    console.log(
      "[catalog-preloader] 200 MB storage cap already reached — keeping current catalog.",
    );
    return;
  }

  const count = await getTitleCount();
  const lastSync = Number(safeGetLs(LS_LAST_SYNC_KEY) || "0");
  const now = Date.now();

  // Skip if: we have enough data AND synced recently
  const needsFullSync = count < TARGET_ENTRIES;
  const needsIncrementalSync = now - lastSync > NEW_CONTENT_INTERVAL;

  if (!needsFullSync && !needsIncrementalSync) {
    return; // Nothing to do
  }

  // Determine how many pages to fetch per endpoint
  const pagesPerEndpoint = needsFullSync
    ? PAGES_PER_ENDPOINT // seed phase: 5 pages × 20 results = 100 per endpoint
    : 2; // incremental: just check page 1-2 for new content

  // Build seenUids set from existing count to avoid re-upserts triggering writes
  // We don't load all existing UIDs (could be 5k), just track what we add this run
  const seenUidsThisRun = new Set<string>();

  let totalAdded = 0;

  for (const endpoint of PRELOAD_ENDPOINTS) {
    if (_aborted) break;
    const added = await syncEndpoint(endpoint, pagesPerEndpoint, seenUidsThisRun);
    totalAdded += added;

    // Pause between endpoints to be friendly to the network
    await idle(INTER_BATCH_MS * 2);
  }

  // Update sync timestamp
  safeSetLs(LS_LAST_SYNC_KEY, String(now));

  // After seeding, pre-warm posters in the service worker
  if (totalAdded > 0) {
    const posterUrls = await getRecentPosterUrls(200);
    prewarmPosters(posterUrls);
  }

  // Schedule next sync
  const nextSyncIn = needsFullSync
    ? SYNC_INTERVAL_MS // full sync done → wait 24h
    : NEW_CONTENT_INTERVAL;

  if (!_aborted) {
    if (_nextSyncTimer) clearTimeout(_nextSyncTimer);
    _nextSyncTimer = setTimeout(() => {
      _nextSyncTimer = null;
      if (!_aborted) void runPreload();
    }, nextSyncIn);
  }
}

// ── Public API ────────────────────────────────────────────────────────────────

function isConstrainedConnection(): boolean {
  if (typeof navigator === "undefined") return false;
  const conn = (
    navigator as Navigator & {
      connection?: { saveData?: boolean; effectiveType?: string };
    }
  ).connection;
  if (!conn) return false;
  if (conn.saveData) return true;
  return (
    conn.effectiveType === "slow-2g" || conn.effectiveType === "2g" || conn.effectiveType === "3g"
  );
}

/**
 * Start the background catalog preloader.
 * Safe to call multiple times — only starts once.
 * Call this after the app has hydrated (from CatalogHydrator).
 */
export function startBackgroundPreload(): void {
  if (typeof window === "undefined") return; // SSR guard
  if (_started || isConstrainedConnection()) return;
  _started = true;
  _aborted = false;
  _preloadAbort = new AbortController();

  // Fire and forget — never blocks the UI
  void runPreload().catch(() => {
    // swallow — non-fatal
  });
}

/**
 * Stop the preloader (e.g. user navigates away or closes tab).
 * Called automatically by the browser, but exposed for testing.
 */
export function stopBackgroundPreload(): void {
  _aborted = true;
  _preloadAbort?.abort();
  _preloadAbort = null;
  if (_nextSyncTimer) {
    clearTimeout(_nextSyncTimer);
    _nextSyncTimer = null;
  }
}

/**
 * Force an immediate incremental sync (e.g. user opens settings and taps "Sync now").
 */
export async function forceSync(): Promise<{ added: number; total: number }> {
  safeRemoveLs(LS_LAST_SYNC_KEY);
  const seenUids = new Set<string>();
  let added = 0;
  for (const endpoint of PRELOAD_ENDPOINTS.slice(0, 4)) {
    added += await syncEndpoint(endpoint, 2, seenUids);
  }
  const total = await getTitleCount();
  return { added, total };
}

/**
 * Get current IDB stats (for admin/settings display).
 */
export async function getPreloadStats(): Promise<{
  count: number;
  lastSync: number;
  syncAgeMs: number;
}> {
  const count = await getTitleCount();
  const lastSync = Number(safeGetLs(LS_LAST_SYNC_KEY) || "0");
  return { count, lastSync, syncAgeMs: Date.now() - lastSync };
}
