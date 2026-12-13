/**
 * tmdb-config.ts
 * Unified TMDB credentials and genre mapping configuration.
 * Supports both Vite build-time (import.meta.env) and Node.js SSR runtime (process.env).
 */

import { getServerBackendUrl } from "@/lib/backend";

export function cleanEnvValue(val: unknown): string | undefined {
  if (!val) return undefined;
  const s = String(val).trim();
  if (s === "" || s === "undefined" || s === "null") return undefined;
  return s;
}

export function getTmdbToken(): string | undefined {
  const isServer = typeof window === "undefined";
  const serverToken =
    isServer && typeof process !== "undefined"
      ? cleanEnvValue(process.env?.TMDB_ACCESS_TOKEN)
      : undefined;
  return (
    serverToken ||
    cleanEnvValue(
      typeof process !== "undefined" ? process.env?.VITE_TMDB_ACCESS_TOKEN : undefined,
    ) ||
    cleanEnvValue(import.meta.env.VITE_TMDB_ACCESS_TOKEN)
  );
}

export function getTmdbApiKey(): string | undefined {
  const isServer = typeof window === "undefined";
  const serverKey =
    isServer && typeof process !== "undefined"
      ? cleanEnvValue(process.env?.TMDB_API_KEY)
      : undefined;
  return (
    serverKey ||
    cleanEnvValue(typeof process !== "undefined" ? process.env?.VITE_TMDB_API_KEY : undefined) ||
    cleanEnvValue(import.meta.env.VITE_TMDB_API_KEY)
  );
}

export function getTmdbCredentials(): {
  apiKey: string | undefined;
  accessToken: string | undefined;
  configured: boolean;
} {
  const apiKey = getTmdbApiKey();
  const accessToken = getTmdbToken();
  return {
    apiKey,
    accessToken,
    configured: Boolean(apiKey || accessToken),
  };
}

export function getTmdbHeaders(): HeadersInit {
  const token = getTmdbToken();
  const key = getTmdbApiKey();
  if (token) return { accept: "application/json", Authorization: `Bearer ${token}` };
  if (key) return { accept: "application/json" };
  return { accept: "application/json" };
}

export function addTmdbApiKey(url: URL): void {
  const token = getTmdbToken();
  const key = getTmdbApiKey();
  if (!token && key) url.searchParams.set("api_key", key);
}

export function assertTmdbConfigured(): void {
  // In browser contexts using same-origin /api/tmdb proxy (or on SSR backed by BACKEND_URL),
  // backend/server-side TMDB credentials handle authentication.
  if (typeof window !== "undefined") return;
  if (getServerBackendUrl()) return;
  if (!getTmdbCredentials().configured) {
    throw new Error(
      "TMDB is not configured. Add TMDB_API_KEY/TMDB_ACCESS_TOKEN (or BACKEND_URL) to .env and restart the server.",
    );
  }
}

// ── Shared Genre maps ─────────────────────────────────────────────────────────

export const GENRE_ID_MAP: Record<string, number> = {
  action: 28,
  "action & adventure": 28,
  adventure: 12,
  animation: 16,
  comedy: 35,
  crime: 80,
  documentary: 99,
  drama: 18,
  family: 10751,
  fantasy: 14,
  history: 36,
  horror: 27,
  music: 10402,
  mystery: 9648,
  romance: 10749,
  "science fiction": 878,
  "sci-fi": 878,
  "sci-fi & fantasy": 878,
  "tv movie": 10770,
  thriller: 53,
  war: 10752,
  "war & politics": 10752,
  western: 37,
};

export const TV_GENRE_ID_MAP: Record<string, number> = {
  "action & adventure": 10759,
  action: 10759,
  adventure: 10759,
  animation: 16,
  comedy: 35,
  crime: 80,
  documentary: 99,
  drama: 18,
  family: 10751,
  kids: 10762,
  mystery: 9648,
  news: 10763,
  reality: 10764,
  "sci-fi & fantasy": 10765,
  "sci-fi": 10765,
  "science fiction": 10765,
  fantasy: 10765,
  soap: 10766,
  talk: 10767,
  "war & politics": 10768,
  war: 10768,
  western: 37,
  romance: 18,
  thriller: 80,
  horror: 9648,
};

export const GENRE_NAME_MAP: Record<number, string> = {
  28: "Action",
  12: "Adventure",
  16: "Animation",
  35: "Comedy",
  80: "Crime",
  99: "Documentary",
  18: "Drama",
  10751: "Family",
  14: "Fantasy",
  36: "History",
  27: "Horror",
  10402: "Music",
  9648: "Mystery",
  10749: "Romance",
  878: "Sci-Fi",
  10770: "TV Movie",
  53: "Thriller",
  10752: "War",
  37: "Western",
  // TV-specific TMDB genre IDs
  10759: "Action & Adventure",
  10762: "Kids",
  10763: "News",
  10764: "Reality",
  10765: "Sci-Fi & Fantasy",
  10766: "Soap",
  10767: "Talk",
  10768: "War & Politics",
};

/**
 * Cross-genre similarity weights so Movie genres (e.g. "Sci-Fi", "Action")
 * and TV compound genres (e.g. "Sci-Fi & Fantasy", "Action & Adventure")
 * match cleanly, and adjacent tones (Crime <-> Mystery <-> Thriller) share affinity.
 */
export const CROSS_GENRE_AFFINITY: Record<string, Record<string, number>> = {
  action: { "action & adventure": 0.9, adventure: 0.65, thriller: 0.45, crime: 0.35, war: 0.35 },
  adventure: {
    "action & adventure": 0.9,
    action: 0.65,
    fantasy: 0.5,
    "sci-fi & fantasy": 0.45,
    family: 0.35,
  },
  "action & adventure": {
    action: 0.9,
    adventure: 0.9,
    thriller: 0.4,
    "sci-fi & fantasy": 0.35,
    war: 0.35,
  },
  "sci-fi": {
    "sci-fi & fantasy": 0.9,
    "science fiction": 1.0,
    fantasy: 0.45,
    mystery: 0.35,
    thriller: 0.3,
  },
  "science fiction": { "sci-fi": 1.0, "sci-fi & fantasy": 0.9, fantasy: 0.45, mystery: 0.35 },
  fantasy: { "sci-fi & fantasy": 0.9, adventure: 0.5, "sci-fi": 0.45, animation: 0.3 },
  "sci-fi & fantasy": {
    "sci-fi": 0.9,
    "science fiction": 0.9,
    fantasy: 0.9,
    mystery: 0.35,
    "action & adventure": 0.35,
  },
  crime: { thriller: 0.6, mystery: 0.6, drama: 0.35, "war & politics": 0.25 },
  mystery: { thriller: 0.65, crime: 0.6, horror: 0.4, "sci-fi & fantasy": 0.3, drama: 0.25 },
  thriller: { mystery: 0.65, crime: 0.6, horror: 0.45, action: 0.4, drama: 0.25 },
  horror: { thriller: 0.5, mystery: 0.45, "sci-fi": 0.25 },
  drama: { crime: 0.35, history: 0.4, romance: 0.35, "war & politics": 0.45, mystery: 0.25 },
  romance: { drama: 0.4, comedy: 0.35 },
  comedy: { romance: 0.35, family: 0.35, animation: 0.3 },
  animation: { family: 0.45, kids: 0.4, fantasy: 0.35, "sci-fi & fantasy": 0.3, comedy: 0.25 },
  family: { animation: 0.45, kids: 0.75, adventure: 0.35, comedy: 0.3 },
  kids: { family: 0.75, animation: 0.55 },
  war: { "war & politics": 0.9, history: 0.6, action: 0.35, drama: 0.35 },
  "war & politics": { war: 0.9, history: 0.55, drama: 0.45, crime: 0.25 },
  history: { war: 0.6, "war & politics": 0.55, drama: 0.4, documentary: 0.35 },
  documentary: { history: 0.35 },
};

/**
 * Unscripted / daytime TV formats that pollute scripted TV recommendations
 * unless the seed show itself belongs to one of these genres.
 */
export const UNSCRIPTED_TV_GENRES = new Set(["Talk", "News", "Soap", "Reality"]);

export function normalizeGenreName(genre: string): string {
  const g = genre.trim();
  if (!g) return g;
  const lower = g.toLowerCase();
  if (lower === "science fiction") return "Sci-Fi";
  return g;
}

export function genreIdsToNames(ids: number[] | undefined | null): string[] {
  if (!ids || !ids.length) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of ids) {
    const name = GENRE_NAME_MAP[id];
    if (name && !seen.has(name)) {
      seen.add(name);
      out.push(name);
    }
  }
  return out;
}

export function genreNamesToIds(genres: string[], mediaType: "movie" | "tv"): number[] {
  const table = mediaType === "tv" ? TV_GENRE_ID_MAP : GENRE_ID_MAP;
  const out: number[] = [];
  const seen = new Set<number>();
  for (const g of genres) {
    const id = table[g.toLowerCase().trim()];
    if (id && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}
