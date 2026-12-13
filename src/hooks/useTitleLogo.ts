import { useEffect, useState } from "react";
import { tmdb } from "@/lib/tmdb";
import { Capacitor } from "@capacitor/core";
import { resolveApiUrl } from "@/lib/backend";

const MAX_LOGO_ENTRIES = 120;
const logoCache = new Map<string, string | null>();
const inflight = new Map<string, Promise<string | null>>();

function setLogoCache(key: string, val: string | null) {
  if (logoCache.size >= MAX_LOGO_ENTRIES && !logoCache.has(key)) {
    const oldest = logoCache.keys().next().value;
    if (oldest !== undefined) logoCache.delete(oldest);
  }
  logoCache.set(key, val);
}

function toLogoUrl(filePath: string): string {
  const path = filePath.startsWith("/") ? filePath : `/${filePath}`;
  if (typeof window !== "undefined") {
    if (Capacitor.isNativePlatform()) {
      return resolveApiUrl(`/api/tmdb-img/w500${path}`) || `https://image.tmdb.org/t/p/w500${path}`;
    }
    if (import.meta.env.DEV) {
      return `/api/tmdb-img/w500${path}`;
    }
  }
  return `https://image.tmdb.org/t/p/w500${path}`;
}

export async function fetchTitleLogo(
  tmdbId: string,
  mediaType: "movie" | "tv" = "movie",
  signal?: AbortSignal,
): Promise<string | null> {
  if (typeof window === "undefined") return null;
  const cacheKey = `${mediaType}:${tmdbId}`;
  if (logoCache.has(cacheKey)) return logoCache.get(cacheKey)!;
  if (!signal && inflight.has(cacheKey)) return inflight.get(cacheKey)!;

  const p = (async (): Promise<string | null> => {
    try {
      const endpoint = mediaType === "tv" ? `/tv/${tmdbId}/images` : `/movie/${tmdbId}/images`;
      const timeoutSig = AbortSignal.timeout(5_000);
      const combinedSignal =
        signal && typeof AbortSignal.any === "function"
          ? AbortSignal.any([signal, timeoutSig])
          : (signal ?? timeoutSig);

      const data = await tmdb<{
        logos?: Array<{
          file_path?: string;
          iso_639_1?: string | null;
          aspect_ratio?: number;
          vote_average?: number;
          width?: number;
        }>;
      }>(endpoint, { include_image_language: "en,null" }, { signal: combinedSignal });

      const logos = (data.logos ?? []).filter((l) => l.file_path && !l.file_path.endsWith(".svg"));
      // Prefer English wide transparent PNG logos
      const sorted = logos.sort((a, b) => {
        const aEn = a.iso_639_1 === "en" ? 1 : 0;
        const bEn = b.iso_639_1 === "en" ? 1 : 0;
        if (aEn !== bEn) return bEn - aEn;
        return (b.vote_average ?? 0) - (a.vote_average ?? 0);
      });

      const best = sorted[0]?.file_path ? toLogoUrl(sorted[0].file_path) : null;
      setLogoCache(cacheKey, best);
      return best;
    } catch {
      return null;
    } finally {
      inflight.delete(cacheKey);
    }
  })();

  if (!signal) inflight.set(cacheKey, p);
  return p;
}

export function useTitleLogo(
  tmdbId: string | undefined,
  mediaType: "movie" | "tv" = "movie",
): string | null {
  const [logoUrl, setLogoUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!tmdbId) {
      setLogoUrl(null);
      return;
    }
    const cacheKey = `${mediaType}:${tmdbId}`;
    if (logoCache.has(cacheKey)) {
      setLogoUrl(logoCache.get(cacheKey)!);
      return;
    }
    setLogoUrl(null);
    const ac = new AbortController();
    void fetchTitleLogo(tmdbId, mediaType, ac.signal).then((url) => {
      if (!ac.signal.aborted) setLogoUrl(url);
    });
    return () => {
      ac.abort();
    };
  }, [tmdbId, mediaType]);

  return logoUrl;
}
