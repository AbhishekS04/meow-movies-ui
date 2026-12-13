/**
 * Fetches the official YouTube trailer key for a movie or TV show from TMDB.
 * Returns the YouTube video key (e.g. "dQw4w9WgXcQ") or null.
 * Results are cached in memory per mediaType:id.
 * SSR-safe: only runs fetch on the client.
 */

import { useState, useEffect } from "react";
import { tmdb } from "@/lib/tmdb";

const MAX_TRAILER_ENTRIES = 200;
const trailerCache = new Map<string, string | null>();
const inflight = new Map<string, Promise<string | null>>();

function setTrailerCache(key: string, val: string | null) {
  if (trailerCache.size >= MAX_TRAILER_ENTRIES && !trailerCache.has(key)) {
    const oldest = trailerCache.keys().next().value;
    if (oldest !== undefined) trailerCache.delete(oldest);
  }
  trailerCache.set(key, val);
}

async function fetchTrailerKey(
  tmdbId: string,
  mediaType: "movie" | "tv" = "movie",
  signal?: AbortSignal,
): Promise<string | null> {
  // Only run on client
  if (typeof window === "undefined") return null;

  const cacheKey = `${mediaType}:${tmdbId}`;
  if (trailerCache.has(cacheKey)) return trailerCache.get(cacheKey)!;
  if (!signal && inflight.has(cacheKey)) return inflight.get(cacheKey)!;

  const p = (async (): Promise<string | null> => {
    try {
      const endpoint = mediaType === "tv" ? `/tv/${tmdbId}/videos` : `/movie/${tmdbId}/videos`;
      const timeoutSig = AbortSignal.timeout(6000);
      const combinedSignal =
        signal && typeof AbortSignal.any === "function"
          ? AbortSignal.any([signal, timeoutSig])
          : (signal ?? timeoutSig);

      const data = await tmdb<{
        results?: { key: string; site: string; type: string; official: boolean }[];
      }>(endpoint, {}, { signal: combinedSignal });

      const videos = data.results ?? [];
      // Priority: official Trailer > official Teaser > any Trailer > any YouTube video
      const pick =
        videos.find((v) => v.site === "YouTube" && v.type === "Trailer" && v.official) ??
        videos.find((v) => v.site === "YouTube" && v.type === "Teaser" && v.official) ??
        videos.find((v) => v.site === "YouTube" && v.type === "Trailer") ??
        videos.find((v) => v.site === "YouTube");

      const key = pick?.key ?? null;
      setTrailerCache(cacheKey, key);
      return key;
    } catch {
      // Don't permanently cache errors — allow retry on next hover
      return null;
    } finally {
      inflight.delete(cacheKey);
    }
  })();

  if (!signal) inflight.set(cacheKey, p);
  return p;
}

export function useTrailerKey(
  tmdbId: string | undefined,
  mediaType: "movie" | "tv" = "movie",
): string | null {
  const [key, setKey] = useState<string | null>(null);

  useEffect(() => {
    if (!tmdbId) {
      setKey(null);
      return;
    }
    const ac = new AbortController();
    fetchTrailerKey(tmdbId, mediaType, ac.signal).then((k) => {
      if (!ac.signal.aborted) setKey(k);
    });
    return () => {
      ac.abort();
    };
  }, [tmdbId, mediaType]);

  return key;
}

export { fetchTrailerKey };
