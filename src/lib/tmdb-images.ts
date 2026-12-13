/** TMDB image CDN helpers + resilient URL fallbacks. */

import { Capacitor } from "@capacitor/core";
import { SITE_URL } from "@/lib/site-url";

export const TMDB_IMG_HOST = "https://image.tmdb.org/t/p";

export type TmdbImageSize =
  | "w92"
  | "w154"
  | "w185"
  | "w300"
  | "w500"
  | "w780"
  | "w1280"
  | "original";

const SIZE_FALLBACKS: Record<TmdbImageSize, TmdbImageSize[]> = {
  original: ["w1280", "w780", "w500"],
  w1280: ["w780", "w500", "w300"],
  w780: ["w500", "w300"],
  w500: ["w300", "w185"],
  w300: ["w185", "w154"],
  w185: ["w154", "w92"],
  w154: ["w92"],
  w92: [],
};

export function normalizeTmdbPath(path: string | null | undefined): string | null {
  if (!path?.trim()) return null;
  const trimmed = path.trim();
  if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
    try {
      const url = new URL(trimmed);
      if (url.hostname.includes("image.tmdb.org")) {
        const match = url.pathname.match(/\/t\/p\/[^/]+(\/.+)$/);
        return match?.[1] ?? null;
      }
    } catch {
      return null;
    }
    return null;
  }
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}

/** Build a TMDB CDN URL from a file_path (e.g. `/abc.jpg`). */
export function tmdbImageUrl(
  path: string | null | undefined,
  size: TmdbImageSize = "w500",
): string {
  const normalized = normalizeTmdbPath(path);
  if (!normalized) return "";
  return `${TMDB_IMG_HOST}/${size}${normalized}`;
}

/** Ordered URLs to try when the primary image fails (size downgrade). */
export function tmdbImageCandidates(
  path: string | null | undefined,
  preferredSize: TmdbImageSize = "w500",
  extraPaths: Array<string | null | undefined> = [],
): string[] {
  const urls: string[] = [];
  const seen = new Set<string>();

  const add = (p: string | null | undefined, size: TmdbImageSize) => {
    const url = tmdbImageUrl(p, size);
    if (!url || seen.has(url)) return;
    if (typeof window !== "undefined") {
      if (Capacitor.isNativePlatform()) {
        const proxied = url.replace(`${TMDB_IMG_HOST}/`, `${SITE_URL}/api/tmdb-img/`);
        if (!seen.has(proxied)) {
          seen.add(proxied);
          urls.push(proxied);
        }
      } else if (import.meta.env.DEV) {
        const proxied = url.replace(`${TMDB_IMG_HOST}/`, "/api/tmdb-img/");
        if (!seen.has(proxied)) {
          seen.add(proxied);
          urls.push(proxied);
        }
      }
    }
    seen.add(url);
    urls.push(url);
  };

  const primary = normalizeTmdbPath(path);
  if (primary) {
    add(primary, preferredSize);
    for (const alt of SIZE_FALLBACKS[preferredSize]) {
      add(primary, alt);
    }
  }

  for (const extra of extraPaths) {
    const normalized = normalizeTmdbPath(extra);
    if (!normalized) continue;
    add(normalized, preferredSize);
    add(normalized, "w500");
  }

  return urls;
}

/** Deterministic gradient placeholder when TMDB images are unavailable. */
export function moviePlaceholderDataUrl(title: string, seed = 0): string {
  const hash = [...(title || "Movie")].reduce((a, c) => a + c.charCodeAt(0), seed * 17);
  const hue1 = hash % 360;
  const hue2 = (hue1 + 40) % 360;
  const label = (title || "Movie").slice(0, 32).replace(/[<>&"]/g, "");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360">
    <defs>
      <linearGradient id="g" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" style="stop-color:hsl(${hue1},45%,18%)"/>
        <stop offset="100%" style="stop-color:hsl(${hue2},50%,10%)"/>
      </linearGradient>
    </defs>
    <rect width="640" height="360" fill="url(#g)"/>
    <text x="50%" y="50%" dominant-baseline="middle" text-anchor="middle"
      fill="rgba(255,255,255,0.75)" font-family="system-ui,sans-serif" font-size="22" font-weight="600">${label}</text>
  </svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

export const posterCandidates = (posterPath?: string | null, backdropPath?: string | null) =>
  tmdbImageCandidates(posterPath, "w500", [backdropPath]);

export const backdropCandidates = (backdropPath?: string | null, posterPath?: string | null) =>
  tmdbImageCandidates(backdropPath, "w1280", [posterPath]);
