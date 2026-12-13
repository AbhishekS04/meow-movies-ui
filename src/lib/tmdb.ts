// TMDB v3 read-only client with caching, dedupe, concurrency, retry.
import { tmdbImageUrl, type TmdbImageSize } from "@/lib/tmdb-images";
import { getTmdbApiBase, isForceDemoCatalog } from "@/lib/tmdb-api-base";
import { assertTmdbConfigured, getTmdbCredentials } from "@/lib/tmdb-config";
import { getBackendServiceHeaders, getServerBackendUrl } from "@/lib/backend";
import { registerCacheClearer } from "@/lib/app-cache";
import {
  isTmdbAvailable,
  isTimeoutError,
  markTmdbAvailable,
  markTmdbUnavailable,
  TmdbUnavailableError,
} from "@/lib/tmdb-health";

// BASE is intentionally NOT a module-level constant — getTmdbApiBase()
// reads typeof window at call time, and freezing it at import causes the wrong
// base to be used when the same module is shared across SSR requests on a warm Lambda.

const MEM_TTL_MS = 1000 * 60 * 30;
const MAX_MEM_ENTRIES = 1_000;
const LS_TTL_MS = 1000 * 60 * 60 * 24;
const LS_PREFIX = "tmdb-cache:v1:";
const MAX_CONCURRENCY = 12;
const MAX_WAIT_QUEUE = 100;
const FETCH_TIMEOUT_MS = 10_000;
const MAX_NETWORK_RETRIES = 3;
const MAX_RETRY_AFTER_MS = 10_000;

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

let active = 0;
const waitQueue: Array<() => void> = [];
const MAX_CONCURRENCY_WAIT_MS = 10_000;
function acquire(signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
  }
  if (active < MAX_CONCURRENCY) {
    active++;
    return Promise.resolve();
  }
  if (waitQueue.length >= MAX_WAIT_QUEUE) {
    return Promise.reject(new Error("TMDB concurrency queue full"));
  }
  return new Promise((resolve, reject) => {
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const idx = waitQueue.indexOf(waiter);
      if (idx !== -1) waitQueue.splice(idx, 1);
      reject(signal?.reason ?? new DOMException("Aborted", "AbortError"));
    };
    const waiter = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      active++;
      resolve();
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener("abort", onAbort);
      const idx = waitQueue.indexOf(waiter);
      if (idx !== -1) waitQueue.splice(idx, 1);
      reject(new Error("TMDB concurrency queue timeout"));
    }, MAX_CONCURRENCY_WAIT_MS);
    if (
      typeof timer === "object" &&
      timer &&
      "unref" in timer &&
      typeof timer.unref === "function"
    ) {
      timer.unref();
    }
    signal?.addEventListener("abort", onAbort, { once: true });
    waitQueue.push(waiter);
  });
}
function release() {
  active = Math.max(0, active - 1);
  waitQueue.shift()?.();
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new DOMException("Aborted", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });

export function clearTmdbMemCache(): void {
  memCache.clear();
}
registerCacheClearer(clearTmdbMemCache);

function authHeaders(url: URL): HeadersInit {
  const headers: Record<string, string> = { accept: "application/json" };
  if (typeof window === "undefined" && getServerBackendUrl()) {
    Object.assign(headers, getBackendServiceHeaders());
    return headers;
  }

  const { accessToken, apiKey } = getTmdbCredentials();
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
    return headers;
  }
  if (apiKey) {
    url.searchParams.set("api_key", apiKey);
    return headers;
  }

  return headers;
}

async function fetchWithRetry(
  url: string,
  attempt = 0,
  options?: { signal?: AbortSignal; skipRetry?: boolean },
): Promise<Response> {
  const target = new URL(url);
  const headers = authHeaders(target);
  const maxRetries = options?.skipRetry ? 0 : MAX_NETWORK_RETRIES;
  const timeoutSignal = AbortSignal.timeout(FETCH_TIMEOUT_MS);
  const signal =
    options?.signal && typeof AbortSignal.any === "function"
      ? AbortSignal.any([options.signal, timeoutSignal])
      : (options?.signal ?? timeoutSignal);

  try {
    const res = await fetch(target.toString(), {
      headers,
      signal,
    });
    if (res.status === 429 || (res.status >= 500 && res.status < 600)) {
      if (attempt < maxRetries) {
        void res.body?.cancel().catch(() => {});
        const retryAfter = Number(res.headers.get("retry-after"));
        const rawBackoff =
          Number.isFinite(retryAfter) && retryAfter > 0
            ? retryAfter * 1000
            : 400 * Math.pow(2, attempt);
        const jitter = Math.floor(Math.random() * 150);
        const backoff = Math.min(MAX_RETRY_AFTER_MS, rawBackoff) + jitter;
        await sleep(backoff, options?.signal);
        return fetchWithRetry(url, attempt + 1, options);
      }
    }
    return res;
  } catch (err) {
    if (options?.signal?.aborted) throw err;
    if (isTimeoutError(err)) {
      markTmdbUnavailable(err);
    }
    if (attempt < maxRetries) {
      const jitter = Math.floor(Math.random() * 150);
      await sleep(250 * Math.pow(2, attempt) + jitter, options?.signal);
      return fetchWithRetry(url, attempt + 1, options);
    }
    throw err;
  }
}

export async function tmdb<T = unknown>(
  path: string,
  params: Record<string, string | number> = {},
  options?: { signal?: AbortSignal; skipRetry?: boolean },
): Promise<T> {
  if (isForceDemoCatalog()) {
    throw new TmdbUnavailableError("demo catalog mode");
  }

  assertTmdbConfigured();

  if (!isTmdbAvailable()) {
    throw new TmdbUnavailableError();
  }

  const base = getTmdbApiBase();
  const fullPath = base.replace(/\/$/, "") + (path.startsWith("/") ? path : `/${path}`);
  const url =
    fullPath.startsWith("http://") || fullPath.startsWith("https://")
      ? new URL(fullPath)
      : new URL(
          fullPath,
          typeof window !== "undefined" && window.location?.origin
            ? window.location.origin
            : "http://localhost:3000",
        );
  Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, String(v)));
  const key = url.pathname + url.search;

  const mem = memCacheGet(key);
  if (mem) return mem.data as T;

  const flying = inflight.get(key);
  if (flying) return flying as Promise<T>;

  const disk = lsRead(key);
  if (disk) {
    memCacheSet(key, disk);
    return disk.data as T;
  }

  const callerSignal = options?.signal;
  const p = (async () => {
    await acquire(callerSignal);
    try {
      if (!isTmdbAvailable()) {
        throw new TmdbUnavailableError();
      }
      const res = await fetchWithRetry(url.toString(), 0, options);
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new Error(`TMDB ${res.status} ${path}${body ? `: ${body.slice(0, 120)}` : ""}`);
      }
      const data = (await res.json()) as T;
      markTmdbAvailable();
      const entry: Entry = { at: Date.now(), data };
      memCacheSet(key, entry);
      lsWrite(key, entry);
      return data;
    } finally {
      release();
      inflight.delete(key);
    }
  })();
  // Only coalesce un-signalled calls so a single caller's abort cannot fail unrelated shared callers
  if (!callerSignal) {
    inflight.set(key, p as Promise<unknown>);
  }
  return p;
}

export type ImageSize = TmdbImageSize;

/** @deprecated Use tmdbImageUrl from @/lib/tmdb-images */
export const img = tmdbImageUrl;
