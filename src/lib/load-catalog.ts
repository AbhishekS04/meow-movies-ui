import { emptyCatalog, preloadMovies, type PreloadData } from "@/data/movies";
import { getDemoCatalog } from "@/data/demo-catalog";
import { catalogCache, singleFlight } from "@/lib/app-cache";
import { apiFetch, hasConfiguredBackend } from "@/lib/backend";

export type CatalogLoadResult = {
  catalog: PreloadData;
  catalogError: string | null;
  isDemo: boolean;
};

export async function loadCatalog(forceRefresh = false): Promise<CatalogLoadResult> {
  const cacheKey = "global:catalog:v2";

  if (!forceRefresh) {
    const cached = catalogCache.get(cacheKey);
    if (cached) {
      return cached.data as CatalogLoadResult;
    }
  }

  return singleFlight(cacheKey, async () => {
    // 1. SSR or connected backend: fetch preloaded catalog from meow-movies-backend
    if (typeof window !== "undefined" || hasConfiguredBackend()) {
      try {
        const res = await apiFetch(`/api/catalog/preload${forceRefresh ? "?force=1" : ""}`, {
          signal: AbortSignal.timeout(12_000),
          headers: { accept: "application/json" },
        });
        if (res.ok) {
          const payload = (await res.json()) as CatalogLoadResult;
          if (payload?.catalog?.movies?.length) {
            if (!payload.isDemo) {
              catalogCache.set(cacheKey, payload);
            }
            return payload;
          }
        }
      } catch {
        /* fallback below */
      }
    }

    // 2. Fallback: build via /api/tmdb when running on client with backend
    if (hasConfiguredBackend()) {
      const catalog = await preloadMovies(forceRefresh).catch(() => null);
      if (catalog && catalog.movies.length > 0) {
        const result: CatalogLoadResult = {
          catalog,
          catalogError: null,
          isDemo: false,
        };
        catalogCache.set(cacheKey, result);
        return result;
      }
    }

    // 3. Contributor / Offline Demo Mode
    return {
      catalog: getDemoCatalog(),
      catalogError: hasConfiguredBackend()
        ? "Could not reach backend catalog. Showing demo catalog."
        : "Demo mode: set BACKEND_URL to connect meow-movies-backend.",
      isDemo: true,
    };
  });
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

export function fallbackCatalogLoad(): CatalogLoadResult {
  return {
    catalog: getDemoCatalog(),
    catalogError: "Showing demo catalog.",
    isDemo: true,
  };
}

export { emptyCatalog };
