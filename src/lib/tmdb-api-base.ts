/**
 * TMDB API base URL resolution.
 *
 * Your ISP may block api.themoviedb.org. Options:
 * 1. VITE_FORCE_DEMO_CATALOG=true — no TMDB calls (bundled demo movies).
 * 2. VITE_TMDB_API_BASE=https://YOUR-APP.vercel.app/api/tmdb — proxy via Vercel.
 * 3. Deploy to Vercel — production SSR uses TMDB directly; browser uses /api/tmdb proxy.
 */

export function isForceDemoCatalog(): boolean {
  const v = import.meta.env.VITE_FORCE_DEMO_CATALOG;
  return v === "true" || v === "1";
}

/** Optional remote proxy (e.g. your Vercel deployment). No trailing slash. */
export function getCustomTmdbApiBase(): string | undefined {
  const raw = import.meta.env.VITE_TMDB_API_BASE?.trim();
  if (!raw) return undefined;
  return raw.replace(/\/$/, "");
}

export function getTmdbApiBase(): string {
  const custom = getCustomTmdbApiBase();
  if (custom) return custom;

  if (import.meta.env.DEV) {
    if (typeof window !== "undefined" && window.location?.origin) {
      // Browser in dev: use the local Vite proxy route
      return `${window.location.origin}/api/tmdb`;
    }
    // SSR in dev: Vite bootstraps bulletproof DNS (1.1.1.1 / 8.8.8.8), so call TMDB directly
    // instead of assuming a hardcoded dev port.
    return "https://api.themoviedb.org/3";
  }

  // Production (Vercel / any host):
  // - SSR server: call TMDB directly — no network restrictions, avoids circular proxy loop.
  // - Browser client: use same-origin /api/tmdb proxy (browser may be on a restricted ISP).
  if (typeof window !== "undefined" && window.location?.origin) {
    return `${window.location.origin}/api/tmdb`;
  }

  // SSR — always go direct, never proxy through ourselves.
  return "https://api.themoviedb.org/3";
}
