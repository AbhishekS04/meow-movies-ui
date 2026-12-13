/**
 * /api/$ — Native Serverless Backend Proxy + Contributor Demo Mode
 *
 * - When `BACKEND_URL` is configured (production / staging serverless deploy),
 *   all `/api/*` requests are transparently proxied to `meow-movies-backend`.
 * - When `BACKEND_URL` is NOT configured (local contributor workflow),
 *   returns safe, self-contained demo responses powered by `demo-catalog.ts`
 *   so contributors can run and test the entire UI without backend access.
 */

import { createFileRoute } from "@tanstack/react-router";
import { getBackendServiceHeaders, getServerBackendUrl } from "@/lib/backend";
import { getDemoCatalog, getDemoMovieById } from "@/data/demo-catalog";

const FORWARD_REQ_HEADERS = [
  "accept",
  "content-type",
  "range",
  "if-none-match",
  "if-modified-since",
  "authorization",
  "x-admin-password",
  "x-request-id",
  "user-agent",
];

const FORWARD_RES_HEADERS = [
  "content-type",
  "cache-control",
  "etag",
  "vary",
  "x-cache-source",
  "x-cached-at",
  "x-request-id",
  "content-disposition",
  "retry-after",
];

function handleDemoFallback(splat: string, url: URL, method: string): Response {
  const clean = splat.replace(/^\/+/, "");
  const catalog = getDemoCatalog();

  if (clean === "ping") {
    return Response.json(
      { ok: true, mode: "demo", ts: Date.now() },
      { headers: { "cache-control": "no-store" } },
    );
  }

  if (clean === "catalog/preload") {
    return Response.json(
      {
        catalog,
        catalogError: "Demo mode: set BACKEND_URL to connect meow-movies-backend.",
        isDemo: true,
      },
      { headers: { "cache-control": "no-store" } },
    );
  }

  if (clean === "catalog/browse") {
    const typeFilter = url.searchParams.get("type") || "all";
    const genreFilter = (url.searchParams.get("genre") || "").toLowerCase();
    const queryFilter = (url.searchParams.get("q") || "").toLowerCase();
    const items = catalog.movies.filter((m) => {
      if (typeFilter === "movie" && m.mediaType === "tv") return false;
      if (typeFilter === "tv" && m.mediaType !== "tv") return false;
      if (genreFilter && !m.genres.some((g) => g.toLowerCase() === genreFilter)) return false;
      if (queryFilter && !m.title.toLowerCase().includes(queryFilter)) return false;
      return true;
    });
    return Response.json({
      items,
      page: 1,
      totalPages: 1,
      totalResults: items.length,
      hasMore: false,
      isDemo: true,
    });
  }

  if (clean === "search") {
    const q = (url.searchParams.get("q") || "").trim().toLowerCase();
    const items = q
      ? catalog.movies.filter(
          (m) =>
            m.title.toLowerCase().includes(q) ||
            m.description.toLowerCase().includes(q) ||
            m.genres.some((g) => g.toLowerCase().includes(q)),
        )
      : catalog.movies.slice(0, 12);
    return Response.json({ items, total: items.length, page: 1, totalPages: 1, isDemo: true });
  }

  if (clean.startsWith("movie/")) {
    const id = clean.slice("movie/".length).split("/")[0];
    const movie = getDemoMovieById(id) ?? catalog.movies[0];
    return Response.json({
      ...movie,
      recommendations: catalog.movies.filter((m) => m.id !== movie.id).slice(0, 10),
    });
  }

  if (clean.startsWith("tv/")) {
    const id = clean.slice("tv/".length).split("/")[0];
    const seasonParam = url.searchParams.get("season");
    if (seasonParam) {
      return Response.json([
        {
          episodeNumber: 1,
          name: "Pilot (Demo Episode)",
          overview: "Demo episode preview while running without a live backend.",
          airDate: "2024-01-01",
          still: "",
          runtime: 45,
          rating: 8.2,
        },
        {
          episodeNumber: 2,
          name: "Episode 2 (Demo)",
          overview: "Second demo episode for UI layout testing.",
          airDate: "2024-01-08",
          still: "",
          runtime: 44,
          rating: 8.4,
        },
      ]);
    }
    const base = getDemoMovieById(id) ?? catalog.movies[0];
    return Response.json({
      id,
      name: base.title,
      overview: base.description,
      poster: base.poster,
      backdrop: base.backdrop,
      rating: base.rating,
      year: base.year,
      genres: base.genres,
      seasons: [{ seasonNumber: 1, name: "Season 1", episodeCount: 2 }],
      imdbId: null,
      cast: base.cast,
      creator: base.director,
    });
  }

  if (clean === "recommendations") {
    return Response.json({ items: catalog.movies.slice(0, 12), isDemo: true });
  }

  if (clean === "analytics/config") {
    return Response.json({ enabled: false, sampleRate: 0, mode: "demo" });
  }

  if (clean === "analytics/ingest" && method === "POST") {
    return Response.json({ ok: true, demo: true });
  }

  if (clean === "downloads/find") {
    return Response.json({ found: false, match: null, qualities: [], alternatives: [] });
  }

  if (clean.startsWith("tmdb/")) {
    return Response.json({ results: [], genres: [], logos: [], combined_credits: { cast: [] } });
  }

  return Response.json(
    { error: "Demo mode: endpoint requires BACKEND_URL", mode: "demo", endpoint: clean },
    { status: 503, headers: { "cache-control": "no-store" } },
  );
}

async function proxyToBackend(request: Request, splat: string): Promise<Response> {
  const url = new URL(request.url);
  const backendUrl = getServerBackendUrl();

  if (!backendUrl) {
    return handleDemoFallback(splat, url, request.method);
  }

  const target = `${backendUrl}/api/${splat.replace(/^\/+/, "")}${url.search}`;
  const headers = new Headers();

  for (const name of FORWARD_REQ_HEADERS) {
    const val = request.headers.get(name);
    if (val) headers.set(name, val);
  }
  const serviceHeaders = getBackendServiceHeaders();
  for (const [k, v] of Object.entries(serviceHeaders)) {
    headers.set(k, v);
  }

  const clientIp =
    request.headers.get("x-forwarded-for") || request.headers.get("cf-connecting-ip");
  if (clientIp) headers.set("x-forwarded-for", clientIp);

  const hasBody = request.method !== "GET" && request.method !== "HEAD";
  try {
    const upstreamRes = await fetch(target, {
      method: request.method,
      headers,
      body: hasBody ? request.body : undefined,
      // @ts-expect-error Node/Undici duplex option when forwarding ReadableStream bodies
      duplex: hasBody ? "half" : undefined,
      signal: request.signal,
    });

    const outHeaders = new Headers();
    for (const name of FORWARD_RES_HEADERS) {
      const val = upstreamRes.headers.get(name);
      if (val) outHeaders.set(name, val);
    }

    return new Response(upstreamRes.body, {
      status: upstreamRes.status,
      statusText: upstreamRes.statusText,
      headers: outHeaders,
    });
  } catch (err) {
    return Response.json(
      {
        error: "Backend unreachable",
        detail: err instanceof Error ? err.message : "Network error",
      },
      { status: 502, headers: { "cache-control": "no-store" } },
    );
  }
}

export const Route = createFileRoute("/api/$")({
  server: {
    handlers: {
      GET: ({ request, params }) => proxyToBackend(request, params._splat ?? ""),
      POST: ({ request, params }) => proxyToBackend(request, params._splat ?? ""),
      PUT: ({ request, params }) => proxyToBackend(request, params._splat ?? ""),
      PATCH: ({ request, params }) => proxyToBackend(request, params._splat ?? ""),
      DELETE: ({ request, params }) => proxyToBackend(request, params._splat ?? ""),
      OPTIONS: () =>
        new Response(null, {
          status: 204,
          headers: {
            "access-control-allow-methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
            "access-control-allow-headers": "Content-Type, Authorization",
          },
        }),
    },
  },
});
