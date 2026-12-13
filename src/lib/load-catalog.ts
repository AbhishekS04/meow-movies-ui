import { emptyCatalog, preloadMovies, resetPreloadMovies, type PreloadData } from "@/data/movies";
import { getDemoCatalog } from "@/data/demo-catalog";
import { fetchBackendJson, getServerBackendUrl, hasConfiguredBackend } from "@/lib/backend";
import { isForceDemoCatalog } from "@/lib/tmdb-api-base";
import { getTmdbCredentials } from "@/lib/tmdb-config";
import { ensureTmdbHealth, isTmdbAvailable } from "@/lib/tmdb-health";

// 12s budget: with 2 pages per endpoint (instead of 3), this is sufficient.
// The demo catalog shows instantly on timeout — never block users for 45s.
const CATALOG_BUDGET_MS = 12_000;
const CATALOG_CACHE_KEY = "global:catalog:v2";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export type CatalogLoadResult = {
  catalog: PreloadData;
  catalogError: string | null;
  isDemo: boolean;
};

import { catalogCache, singleFlight } from "@/lib/app-cache";

export async function loadCatalog(forceRefresh = false): Promise<CatalogLoadResult> {
  const cacheKey = CATALOG_CACHE_KEY;

  if (!forceRefresh) {
    const cached = catalogCache.get(cacheKey);
    if (cached) {
      const payload = cached.data as CatalogLoadResult;
      // Stale-while-revalidate: background refresh if past staleAt (uses fresh preload without wiping live cache)
      if (Date.now() > cached.staleAt) {
        void singleFlight("bg:catalog", () =>
          fetchCatalogRaw(true, true).then((res) => {
            if (!res.isDemo && res.catalog.movies.length > 0) {
              catalogCache.set(cacheKey, res);
            }
            return res;
          }),
        );
      }
      return payload;
    }

    const expired = catalogCache.getAllowExpired(cacheKey);
    if (expired) {
      const payload = expired.data as CatalogLoadResult;
      if (!payload.isDemo && payload.catalog.movies.length > 0) {
        void singleFlight("bg:catalog", () =>
          fetchCatalogRaw(true, true).then((res) => {
            if (!res.isDemo && res.catalog.movies.length > 0) {
              catalogCache.set(cacheKey, res);
            }
            return res;
          }),
        );
        return payload;
      }
    }
  }

  return singleFlight(cacheKey, async () => {
    const res = await fetchCatalogRaw(forceRefresh);
    if (!res.isDemo && res.catalog.movies.length > 0) {
      catalogCache.set(cacheKey, res);
      return res;
    }
    const prev = catalogCache.getAllowExpired(cacheKey)?.data as CatalogLoadResult | undefined;
    if (prev && !prev.isDemo && prev.catalog.movies.length > 0) {
      return prev;
    }
    return res;
  });
}

async function fetchCatalogFromBackend(force = false): Promise<CatalogLoadResult | null> {
  try {
    const path = force ? "/api/catalog/preload?force=1" : "/api/catalog/preload";
    const data = await fetchBackendJson<CatalogLoadResult>(path, { timeoutMs: CATALOG_BUDGET_MS });
    if (data && data.catalog && Array.isArray(data.catalog.movies) && data.catalog.movies.length > 0) {
      return data;
    }
    return null;
  } catch {
    return null;
  }
}

async function fetchCatalogRaw(force = false, background = false): Promise<CatalogLoadResult> {
  if (isForceDemoCatalog()) {
    return {
      catalog: getDemoCatalog(),
      catalogError:
        "Offline mode: TMDB disabled (VITE_FORCE_DEMO_CATALOG). Browse the demo catalog or deploy to Vercel for live data.",
      isDemo: true,
    };
  }

  // Prefer backend-supplied catalog whenever BACKEND_URL (server) or backend proxy (browser) is active,
  // or when local UI has no TMDB keys configured.
  const useBackend =
    typeof window === "undefined"
      ? Boolean(getServerBackendUrl())
      : hasConfiguredBackend() || !getTmdbCredentials().configured;

  if (useBackend) {
    const backendData = await fetchCatalogFromBackend(force);
    if (backendData && !backendData.isDemo && backendData.catalog.movies.length > 0) {
      return backendData;
    }
    if (typeof window === "undefined" && getServerBackendUrl()) {
      return (
        backendData ?? {
          catalog: getDemoCatalog(),
          catalogError: "Backend catalog temporarily unavailable — showing demo catalog.",
          isDemo: true,
        }
      );
    }
  }

  if (!getTmdbCredentials().configured) {
    return {
      catalog: getDemoCatalog(),
      catalogError:
        "Backend/TMDB not configured — showing demo catalog. Set BACKEND_URL in .env to load live catalog.",
      isDemo: true,
    };
  }

  const tmdbOk = force && !background ? await ensureTmdbHealth(true) : isTmdbAvailable();
  if (!tmdbOk) {
    return {
      catalog: getDemoCatalog(),
      catalogError:
        "Cannot reach api.themoviedb.org from this network. Showing demo catalog (posters still work).",
      isDemo: true,
    };
  }

  if (force && !background) {
    resetPreloadMovies();
  }

  let timedOut = false;
  const catalog = await Promise.race([
    preloadMovies(force).catch(() => null),
    sleep(CATALOG_BUDGET_MS).then(() => {
      timedOut = true;
      return null;
    }),
  ]);

  if (
    (timedOut && !catalog?.movies.length && !background) ||
    (!catalog?.movies.length && !background)
  ) {
    resetPreloadMovies();
  }

  if (catalog && catalog.movies.length > 0) {
    return {
      catalog,
      catalogError: timedOut
        ? "TMDB was slow; showing partial catalog. Retry for full rows."
        : null,
      isDemo: false,
    };
  }

  return {
    catalog: getDemoCatalog(),
    catalogError: timedOut
      ? "Cannot reach api.themoviedb.org (timed out). Showing demo catalog — watch/stream still works for titles with sources."
      : "Could not load movies from TMDB. Showing demo catalog instead.",
    isDemo: true,
  };
}

export function mergeCatalogResult(live: PreloadData | null | undefined): CatalogLoadResult {
  if (live && live.movies.length > 0) {
    return { catalog: live, catalogError: null, isDemo: false };
  }
  return {
    catalog: getDemoCatalog(),
    catalogError: "Showing demo catalog.",
    isDemo: true,
  };
}

/** Safe empty shape when loader data is missing. */
export function fallbackCatalogLoad(): CatalogLoadResult {
  const empty = emptyCatalog();
  if (empty.movies.length > 0) {
    return { catalog: empty, catalogError: null, isDemo: false };
  }
  return mergeCatalogResult(null);
}
