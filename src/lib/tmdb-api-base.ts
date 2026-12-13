/**
 * TMDB API base URL resolution.
 *
 * Your ISP may block api.themoviedb.org. Options:
 * 1. VITE_FORCE_DEMO_CATALOG=true — no TMDB calls (bundled demo movies).
 * 2. VITE_TMDB_API_BASE=https://YOUR-APP.vercel.app/api/tmdb — proxy via Vercel.
 * 3. Deploy to Vercel — production SSR uses TMDB directly; browser uses /api/tmdb proxy.
 */

import { getServerBackendUrl } from "@/lib/backend";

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

  if (typeof window !== "undefined" && window.location?.origin) {
    return `${window.location.origin}/api/tmdb`;
  }

  // SSR server: when BACKEND_URL is configured, route TMDB requests through the backend
  // so the UI never needs TMDB API keys or direct api.themoviedb.org access.
  const backendUrl = getServerBackendUrl();
  if (backendUrl) {
    return `${backendUrl}/api/tmdb`;
  }

  // Fallback direct TMDB for standalone UI dev with local TMDB keys.
  return "https://api.themoviedb.org/3";
}
