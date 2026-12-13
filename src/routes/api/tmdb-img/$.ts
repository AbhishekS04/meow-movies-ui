import { createFileRoute } from "@tanstack/react-router";
import { getServerBackendUrl, proxyRequestToBackend } from "@/lib/backend";
import { getTrustedClientIp } from "@/lib/auth.server";

const TMDB_IMAGE_ORIGIN = "https://image.tmdb.org/t/p";
const ALLOWED_IMAGE_PATH =
  /^(?:w45|w92|w154|w185|w300|w342|w500|w780|w1280|h185|h632|original)\/[A-Za-z0-9_.-]+\.(?:jpg|jpeg|png|webp)$/;

const IMG_RATE_LIMIT = 120;
const IMG_MAX_CONC = 32;
const IMG_MAX_BUCKETS = 5_000;
type ImgBucket = { tokens: number; lastRefill: number; concurrent: number };
const imgBuckets = new Map<string, ImgBucket>();

function acquireImgSlot(ip: string): Response | null {
  const now = Date.now();
  let b = imgBuckets.get(ip);
  if (!b) {
    if (imgBuckets.size >= IMG_MAX_BUCKETS) {
      const oldest = imgBuckets.keys().next().value;
      if (oldest !== undefined) imgBuckets.delete(oldest);
    }
    b = { tokens: IMG_RATE_LIMIT, lastRefill: now, concurrent: 0 };
    imgBuckets.set(ip, b);
  }
  const elapsed = now - b.lastRefill;
  if (elapsed > 0) {
    b.tokens = Math.min(IMG_RATE_LIMIT, b.tokens + (elapsed / 1_000) * IMG_RATE_LIMIT);
    b.lastRefill = now;
  }
  if (b.concurrent >= IMG_MAX_CONC || b.tokens < 1) {
    return Response.json(
      { error: "Too many image requests" },
      { status: 429, headers: { "retry-after": "1", "cache-control": "no-store" } },
    );
  }
  b.tokens -= 1;
  b.concurrent += 1;
  return null;
}

function releaseImgSlot(ip: string): void {
  const b = imgBuckets.get(ip);
  if (b) b.concurrent = Math.max(0, b.concurrent - 1);
}

/**
 * Validates and normalizes a `/api/tmdb-img/<size>/<file>` request path.
 * Rejects traversal, query injection, or non-image paths to prevent open-proxy / SSRF abuse.
 */
export function parseTmdbImagePath(pathname: string): string | null {
  const prefix = "/api/tmdb-img/";
  if (!pathname.startsWith(prefix)) return null;
  const subPath = pathname.slice(prefix.length);
  if (!ALLOWED_IMAGE_PATH.test(subPath)) return null;
  return subPath;
}

async function proxyTmdbImage(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const subPath = parseTmdbImagePath(url.pathname);
  if (!subPath) {
    return Response.json(
      { error: "Invalid TMDB image path" },
      { status: 400, headers: { "cache-control": "no-store" } },
    );
  }

  if (getServerBackendUrl()) {
    return proxyRequestToBackend(request, `/api/tmdb-img/${subPath}`);
  }

  const ip = getTrustedClientIp(request);
  const limited = acquireImgSlot(ip);
  if (limited) return limited;

  try {
    const reqHeaders: Record<string, string> = {
      accept: "image/avif,image/webp,image/*,*/*;q=0.8",
    };
    const ifNoneMatch = request.headers.get("if-none-match");
    if (ifNoneMatch) reqHeaders["if-none-match"] = ifNoneMatch;

    const res = await fetch(`${TMDB_IMAGE_ORIGIN}/${subPath}`, {
      method: request.method === "HEAD" ? "HEAD" : "GET",
      headers: reqHeaders,
      signal: AbortSignal.timeout(10_000),
    });

    if (res.status === 304) {
      void res.body?.cancel().catch(() => {});
      const etag = res.headers.get("etag");
      return new Response(null, {
        status: 304,
        headers: {
          "cache-control": "public, max-age=86400, s-maxage=2592000, stale-while-revalidate=86400",
          ...(etag ? { etag } : {}),
        },
      });
    }

    if (!res.ok) {
      void res.body?.cancel().catch(() => {});
      return new Response(null, {
        status: res.status,
        statusText: res.statusText,
        headers: {
          "cache-control": "no-store",
        },
      });
    }

    const contentType = res.headers.get("content-type") || "image/jpeg";
    if (!contentType.startsWith("image/")) {
      void res.body?.cancel().catch(() => {});
      return Response.json(
        { error: "Upstream did not return an image" },
        { status: 502, headers: { "cache-control": "no-store" } },
      );
    }

    const etag = res.headers.get("etag");
    return new Response(request.method === "HEAD" ? null : res.body, {
      status: 200,
      headers: {
        "content-type": contentType,
        "access-control-allow-origin": "*",
        "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'none'; sandbox",
        "cache-control": "public, max-age=86400, s-maxage=2592000, stale-while-revalidate=86400",
        ...(etag ? { etag } : {}),
      },
    });
  } catch (err) {
    console.error("[api/tmdb-img] fetch error:", err instanceof Error ? err.message : err);
    return Response.json(
      { error: "Image proxy fetch failed" },
      { status: 502, headers: { "cache-control": "no-store" } },
    );
  } finally {
    releaseImgSlot(ip);
  }
}

export const Route = createFileRoute("/api/tmdb-img/$")({
  server: {
    handlers: {
      GET: async ({ request }: { request: Request }) => proxyTmdbImage(request),
      HEAD: async ({ request }: { request: Request }) => proxyTmdbImage(request),
    },
  },
});
