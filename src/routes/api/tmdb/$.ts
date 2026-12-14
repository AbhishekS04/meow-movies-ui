import { createFileRoute } from "@tanstack/react-router";
import { getServerBackendUrl, proxyRequestToBackend } from "@/lib/backend";
import { getTmdbCredentials } from "@/lib/tmdb-config";
import { LruCache, registerCacheClearer, singleFlight } from "@/lib/app-cache";
import { getTrustedClientIp } from "@/lib/auth.server";

const TMDB_ORIGIN = "https://api.themoviedb.org/3";
const SAFE_TMDB_PATH_RE = /^[a-zA-Z0-9_/-]*$/;
const ALLOWED_TMDB_PREFIXES = new Set([
  "movie",
  "tv",
  "search",
  "discover",
  "trending",
  "genre",
  "person",
  "collection",
  "configuration",
  "find",
]);
const MAX_PROXY_CACHE_BYTES = 512 * 1024;
const MAX_PROXY_CACHE_TOTAL_BYTES = 24 * 1024 * 1024; // 24 MB hard heap cap (was 500 x 512KB = 250MB)
const proxyCache = new LruCache<{ body: string; contentType: string; expiresAt: number }>(
  500,
  30 * 60 * 1000,
);
const proxyCacheByteSizes = new Map<string, number>();
let proxyCacheTotalBytes = 0;

function setProxyCacheEntry(
  key: string,
  entry: { body: string; contentType: string; expiresAt: number },
): void {
  const bytes = entry.body.length * 2; // UTF-16 JS string footprint estimate
  const prevBytes = proxyCacheByteSizes.get(key) ?? 0;
  proxyCacheTotalBytes = Math.max(0, proxyCacheTotalBytes - prevBytes);

  while (
    proxyCacheTotalBytes + bytes > MAX_PROXY_CACHE_TOTAL_BYTES &&
    proxyCacheByteSizes.size > 0
  ) {
    const oldest = proxyCacheByteSizes.keys().next().value;
    if (oldest === undefined) break;
    const oldBytes = proxyCacheByteSizes.get(oldest) ?? 0;
    proxyCacheByteSizes.delete(oldest);
    proxyCache.delete(oldest);
    proxyCacheTotalBytes = Math.max(0, proxyCacheTotalBytes - oldBytes);
  }

  proxyCacheByteSizes.delete(key);
  proxyCacheByteSizes.set(key, bytes);
  proxyCacheTotalBytes += bytes;
  proxyCache.set(key, entry);
}

registerCacheClearer(() => {
  proxyCache.clear();
  proxyCacheByteSizes.clear();
  proxyCacheTotalBytes = 0;
});

// ── Per-IP Rate Limiter ───────────────────────────────────────────────────────
// Token-bucket: 50 tokens/s, burst = 50. Max 20 concurrent connections per IP.

const RATE_LIMIT = 50; // max requests per second per IP
const WINDOW_MS = 1_000; // refill window (1 s)
const MAX_CONC = 20; // max simultaneous in-flight requests per IP
const MAX_BUCKETS = 10_000; // hard memory cap on tracked IPs

type Bucket = { tokens: number; lastRefill: number; concurrent: number };
const buckets = new Map<string, Bucket>();

// Prune stale entries every 60 s to prevent unbounded memory growth
if (typeof setInterval !== "undefined") {
  const timer = setInterval(() => {
    const now = Date.now();
    for (const [ip, b] of buckets) {
      if (now - b.lastRefill > 60_000 && b.concurrent === 0) buckets.delete(ip);
    }
  }, 60_000);
  if (typeof timer === "object" && timer && "unref" in timer && typeof timer.unref === "function") {
    timer.unref();
  }
}

function getIp(request: Request): string {
  return getTrustedClientIp(request);
}

/**
 * Validates that a `/api/tmdb/...` suffix cannot traverse out of `/3/`,
 * inject a protocol/authority, or contain unsafe characters.
 */
export function sanitizeTmdbProxyPath(pathname: string): string | null {
  let rawSuffix = pathname.replace(/^\/api\/tmdb\/?/, "");
  try {
    rawSuffix = decodeURIComponent(rawSuffix);
  } catch {
    return null;
  }
  const suffix = rawSuffix.replace(/^\/+/, "");
  if (
    !suffix ||
    suffix.length > 256 ||
    suffix.includes("..") ||
    suffix.includes("\\") ||
    suffix.includes("@") ||
    suffix.includes("://") ||
    !SAFE_TMDB_PATH_RE.test(suffix)
  ) {
    return null;
  }
  const firstSegment = suffix.split("/")[0]?.toLowerCase() ?? "";
  if (!ALLOWED_TMDB_PREFIXES.has(firstSegment)) {
    return null;
  }
  return suffix;
}

/**
 * Returns 429 Response if the IP is rate-limited, otherwise null.
 * Caller must call `releaseSlot(ip)` when done.
 */
function acquireSlot(ip: string): Response | null {
  const now = Date.now();
  let b = buckets.get(ip);
  if (!b) {
    if (buckets.size >= MAX_BUCKETS) {
      // Evict stale idle buckets first before touching active ones
      for (const [k, v] of buckets) {
        if (v.concurrent === 0 && now - v.lastRefill > 5_000) {
          buckets.delete(k);
          if (buckets.size < MAX_BUCKETS) break;
        }
      }
      if (buckets.size >= MAX_BUCKETS) {
        for (const [k, v] of buckets) {
          if (v.concurrent === 0) {
            buckets.delete(k);
            break;
          }
        }
      }
      if (buckets.size >= MAX_BUCKETS) {
        const oldestKey = buckets.keys().next().value;
        if (oldestKey !== undefined) buckets.delete(oldestKey);
      }
    }
    b = { tokens: RATE_LIMIT, lastRefill: now, concurrent: 0 };
    buckets.set(ip, b);
  }

  // Refill tokens proportionally
  const elapsed = now - b.lastRefill;
  if (elapsed > 0) {
    b.tokens = Math.min(RATE_LIMIT, b.tokens + (elapsed / WINDOW_MS) * RATE_LIMIT);
    b.lastRefill = now;
  }

  if (b.tokens < 1) {
    return new Response(JSON.stringify({ error: "Too many requests — rate limit exceeded" }), {
      status: 429,
      headers: {
        "content-type": "application/json",
        "retry-after": "1",
        "x-ratelimit-limit": String(RATE_LIMIT),
        "x-ratelimit-remaining": "0",
        "cache-control": "no-store",
      },
    });
  }

  if (b.concurrent >= MAX_CONC) {
    return new Response(JSON.stringify({ error: "Too many concurrent connections" }), {
      status: 429,
      headers: {
        "content-type": "application/json",
        "retry-after": "2",
        "cache-control": "no-store",
      },
    });
  }

  b.tokens -= 1;
  b.concurrent += 1;
  return null;
}

function releaseSlot(ip: string): void {
  const b = buckets.get(ip);
  if (b && b.concurrent > 0) b.concurrent -= 1;
}

function getCacheTtl(pathname: string): number {
  if (pathname.includes("search")) return 60;
  if (pathname.includes("now_playing")) return 3600;
  if (pathname.includes("upcoming")) return 3600;
  if (pathname.includes("trending")) return 1800;
  if (pathname.includes("recommendations")) return 3600;
  if (pathname.includes("similar")) return 3600;
  return 900;
}

export const Route = createFileRoute("/api/tmdb/$")({
  server: {
    handlers: {
      GET: async ({ request }: { request: Request }) => proxyTmdb(request),
      HEAD: async ({ request }: { request: Request }) => proxyTmdb(request),
    },
  },
});

async function proxyTmdb(request: Request): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return Response.json(
      { error: "Method not allowed" },
      { status: 405, headers: { "cache-control": "no-store" } },
    );
  }

  const incoming = new URL(request.url);
  const suffix = sanitizeTmdbProxyPath(incoming.pathname);
  if (suffix === null) {
    return Response.json(
      { error: "Invalid TMDB path" },
      { status: 400, headers: { "cache-control": "no-store" } },
    );
  }

  if (getServerBackendUrl()) {
    const targetPath = suffix
      ? `/api/tmdb/${suffix}${incoming.search}`
      : `/api/tmdb${incoming.search}`;
    return proxyRequestToBackend(request, targetPath);
  }

  const ip = getIp(request);
  const limited = acquireSlot(ip);
  if (limited) return limited;

  try {
    return await _doProxy(request, incoming, suffix);
  } finally {
    releaseSlot(ip);
  }
}

async function _doProxy(request: Request, incoming: URL, suffix: string): Promise<Response> {
  const target = new URL(suffix ? `${TMDB_ORIGIN}/${suffix}` : TMDB_ORIGIN);
  if (target.origin !== "https://api.themoviedb.org" || !target.pathname.startsWith("/3")) {
    return Response.json(
      { error: "Invalid TMDB target" },
      { status: 400, headers: { "cache-control": "no-store" } },
    );
  }

  incoming.searchParams.forEach((value, key) => {
    if (key.toLowerCase() !== "api_key" && value.length <= 512) {
      target.searchParams.set(key, value);
    }
  });

  const isCacheableGet = request.method === "GET";
  const cacheKey = `${target.pathname}${target.search}`;
  const ttl = getCacheTtl(incoming.pathname);
  const swr = ttl * 4;

  if (isCacheableGet) {
    const cached = proxyCache.get(cacheKey);
    if (cached && Date.now() < cached.data.expiresAt) {
      return new Response(cached.data.body, {
        status: 200,
        headers: {
          "content-type": cached.data.contentType,
          "cache-control": `public, s-maxage=${ttl}, stale-while-revalidate=${swr}`,
          vary: "accept-encoding",
          "x-proxy-cache": "HIT",
          "x-content-type-options": "nosniff",
        },
      });
    }
  }

  const { accessToken, apiKey } = getTmdbCredentials();
  const headers = new Headers({ accept: "application/json" });
  if (accessToken) {
    headers.set("Authorization", `Bearer ${accessToken}`);
  } else if (apiKey) {
    target.searchParams.set("api_key", apiKey);
  } else {
    return Response.json(
      { error: "TMDB credentials not configured" },
      { status: 503, headers: { "cache-control": "no-store" } },
    );
  }

  try {
    if (isCacheableGet) {
      type ProxyPayload = {
        status: number;
        statusText?: string;
        body: string;
        headers: Record<string, string>;
      };

      const payload = await singleFlight<ProxyPayload>(`tmdb-proxy:${cacheKey}`, async () => {
        const res = await fetch(target.toString(), {
          method: "GET",
          headers,
          signal: AbortSignal.timeout(12_000),
        });

        if (res.status === 429) {
          const retryAfterNum = Number(res.headers.get("retry-after") || "10");
          const retryAfter = String(
            Number.isFinite(retryAfterNum)
              ? Math.max(1, Math.min(60, Math.ceil(retryAfterNum)))
              : 10,
          );
          const errBody = await res.text().catch(() => "");
          const errHeaders: Record<string, string> = {
            "content-type": "application/json",
            "retry-after": retryAfter,
            "cache-control": "no-store",
            "x-content-type-options": "nosniff",
          };
          return {
            status: 429,
            body: errBody.slice(0, 64 * 1024),
            headers: errHeaders,
          };
        }

        if (!res.ok) {
          const errBody = await res.text().catch(() => "");
          const errHeaders: Record<string, string> = {
            "content-type": "application/json",
            "cache-control": "no-store",
            "x-content-type-options": "nosniff",
          };
          return {
            status: res.status,
            statusText: res.statusText,
            body: errBody.slice(0, 64 * 1024),
            headers: errHeaders,
          };
        }

        const contentType = res.headers.get("content-type") || "application/json";
        const body = await res.text();
        if (body.length <= MAX_PROXY_CACHE_BYTES) {
          setProxyCacheEntry(cacheKey, {
            body,
            contentType,
            expiresAt: Date.now() + Math.min(ttl, 1800) * 1000,
          });
        }

        const okHeaders: Record<string, string> = {
          "content-type": contentType,
          "cache-control": `public, s-maxage=${ttl}, stale-while-revalidate=${swr}`,
          vary: "accept-encoding",
          "x-proxy-cache": "MISS",
          "x-content-type-options": "nosniff",
        };
        return {
          status: res.status,
          statusText: res.statusText,
          body,
          headers: okHeaders,
        };
      });

      return new Response(payload.body, {
        status: payload.status,
        statusText: payload.statusText,
        headers: payload.headers,
      });
    }

    const res = await fetch(target.toString(), {
      method: request.method,
      headers,
      signal: AbortSignal.timeout(12_000),
    });

    if (res.status === 429) {
      void res.body?.cancel().catch(() => {});
      const retryAfterNum = Number(res.headers.get("retry-after") || "10");
      const retryAfter = String(
        Number.isFinite(retryAfterNum) ? Math.max(1, Math.min(60, Math.ceil(retryAfterNum))) : 10,
      );
      return Response.json(
        { error: "Rate limited by upstream" },
        {
          status: 429,
          headers: {
            "retry-after": retryAfter,
            "cache-control": "no-store",
            "x-content-type-options": "nosniff",
          },
        },
      );
    }

    if (!res.ok) {
      void res.body?.cancel().catch(() => {});
      return new Response(
        request.method === "HEAD"
          ? null
          : JSON.stringify({ error: `Upstream error ${res.status}` }),
        {
          status: res.status,
          statusText: res.statusText,
          headers: {
            "content-type": "application/json",
            "cache-control": "no-store",
            "x-content-type-options": "nosniff",
          },
        },
      );
    }

    return new Response(request.method === "HEAD" ? null : res.body, {
      status: res.status,
      statusText: res.statusText,
      headers: {
        "content-type": res.headers.get("content-type") || "application/json",
        "cache-control": `public, s-maxage=${ttl}, stale-while-revalidate=${swr}`,
        vary: "accept-encoding",
        "x-content-type-options": "nosniff",
      },
    });
  } catch (err) {
    console.error("[api/tmdb] proxy error:", err instanceof Error ? err.message : err);
    return Response.json(
      { error: "Upstream fetch failed" },
      {
        status: 502,
        headers: { "cache-control": "no-store" },
      },
    );
  }
}
