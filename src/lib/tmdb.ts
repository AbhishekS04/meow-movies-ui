/**
 * tmdb.ts — Thin UI TMDB client.
 * Routes all requests through `/api/tmdb/*` (serverless proxy to `meow-movies-backend`
 * or local contributor demo mode) with in-memory + localStorage caching.
 */
import { tmdbImageUrl, type TmdbImageSize } from "@/lib/tmdb-images";
import { registerCacheClearer } from "@/lib/app-cache";
import { getBackendServiceHeaders, hasConfiguredBackend, resolveApiUrl } from "@/lib/backend";

const MEM_TTL_MS = 1000 * 60 * 30;
const MAX_MEM_ENTRIES = 1_000;
const LS_TTL_MS = 1000 * 60 * 60 * 24;
const LS_PREFIX = "tmdb-cache:v1:";

type Entry = { at: number; data: unknown };
const memCache = new Map<string, Entry>();
const inflight = new Map<string, Promise<unknown>>();

function memCacheGet(key: string): Entry | null {
  const hit = memCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at >= MEM_TTL_MS) {
    memCache.delete(key);
    return null;
  }
  memCache.delete(key);
  memCache.set(key, hit);
  return hit;
}

function memCacheSet(key: string, entry: Entry): void {
  if (memCache.has(key)) {
    memCache.delete(key);
  } else if (memCache.size >= MAX_MEM_ENTRIES) {
    const oldest = memCache.keys().next().value;
    if (oldest !== undefined) memCache.delete(oldest);
  }
  memCache.set(key, entry);
}

function lsRead(key: string): Entry | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(LS_PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Entry;
    if (Date.now() - parsed.at > LS_TTL_MS) {
      window.localStorage.removeItem(LS_PREFIX + key);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function lsWrite(key: string, entry: Entry) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(LS_PREFIX + key, JSON.stringify(entry));
  } catch {
    /* quota */
  }
}

registerCacheClearer(() => {
  memCache.clear();
  inflight.clear();
});

export const img = (path: string | null | undefined, size: TmdbImageSize = "w500"): string =>
  tmdbImageUrl(path, size);

export async function tmdb<T = unknown>(
  path: string,
  params: Record<string, string | number> = {},
  options?: { signal?: AbortSignal; skipRetry?: boolean },
): Promise<T> {
  const cleanPath = path.startsWith("/") ? path : `/${path}`;
  const qs = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => qs.set(k, String(v)));
  const apiPath = `/api/tmdb${cleanPath}${qs.toString() ? `?${qs.toString()}` : ""}`;

  const mem = memCacheGet(apiPath);
  if (mem) return mem.data as T;

  const flying = inflight.get(apiPath);
  if (flying) return flying as Promise<T>;

  const disk = lsRead(apiPath);
  if (disk) {
    memCacheSet(apiPath, disk);
    return disk.data as T;
  }

  const targetUrl = resolveApiUrl(apiPath);
  if (!targetUrl && typeof window === "undefined" && !hasConfiguredBackend()) {
    throw new Error("Backend not configured (demo mode)");
  }

  const p = (async () => {
    const timeoutSig = AbortSignal.timeout(10_000);
    const signal =
      options?.signal && typeof AbortSignal.any === "function"
        ? AbortSignal.any([options.signal, timeoutSig])
        : (options?.signal ?? timeoutSig);

    const res = await fetch(targetUrl || apiPath, {
      signal,
      headers: {
        accept: "application/json",
        ...getBackendServiceHeaders(),
      },
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`API ${res.status} ${path}${body ? `: ${body.slice(0, 120)}` : ""}`);
    }
    const data = (await res.json()) as T;
    const entry: Entry = { at: Date.now(), data };
    memCacheSet(apiPath, entry);
    lsWrite(apiPath, entry);
    return data;
  })().finally(() => {
    inflight.delete(apiPath);
  });

  inflight.set(apiPath, p);
  return p;
}
