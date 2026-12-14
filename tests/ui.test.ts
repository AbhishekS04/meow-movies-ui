import { describe, it, expect, beforeEach } from "bun:test";
import fs from "fs";
import path from "path";

/* eslint-disable @typescript-eslint/no-explicit-any -- minimal browser mocks */
if (typeof globalThis.window === "undefined") {
  const store = new Map<string, string>();
  const mockLocalStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, String(v)),
    removeItem: (k: string) => store.delete(k),
    clear: () => store.clear(),
  };
  (globalThis as any).window = {
    localStorage: mockLocalStorage,
    fetch: globalThis.fetch.bind(globalThis),
    dispatchEvent: () => true,
    addEventListener: () => {},
    removeEventListener: () => {},
  };
}

import { getDemoCatalog, getDemoMovieById } from "../src/data/demo-catalog";
import {
  getPublicPlayerOrigin,
  getServerBackendUrl,
  resolveApiUrl,
  setRuntimePlayerOrigin,
} from "../src/lib/backend";
import { genreIdsToNames, genreNamesToIds, normalizeGenreName } from "../src/lib/genres";
import { parseItem, getWatchlist, toggleWatchlist } from "../src/lib/watchlist";
import {
  setWatchProgress,
  getWatchProgress,
  removeWatchProgress,
  clearWatchProgress,
} from "../src/lib/watchProgress";

describe("MeowMovies UI Suite", () => {
  beforeEach(() => {
    window.localStorage.clear();
    setRuntimePlayerOrigin("");
  });

  it("loads demo catalog cleanly without backend access", () => {
    const catalog = getDemoCatalog();
    expect(catalog.movies.length).toBeGreaterThan(5);
    const fightClub = getDemoMovieById("550");
    expect(fightClub).toBeDefined();
    expect(fightClub?.title).toBe("Fight Club");
  });

  it("maps genres accurately for movies and TV", () => {
    expect(genreIdsToNames([28, 878])).toEqual(["Action", "Sci-Fi"]);
    expect(genreNamesToIds(["Action", "Sci-Fi"], "tv")).toEqual([10759, 10765]);
    expect(normalizeGenreName("Science Fiction")).toBe("Sci-Fi");
  });

  it("supports watchlist and watch progress persistence", () => {
    toggleWatchlist("550", "movie");
    expect(getWatchlist().some((i) => i.id === "550")).toBe(true);
    expect(parseItem("tv:1399")).toEqual({ id: "1399", mediaType: "tv" });

    setWatchProgress("550", 0.5);
    expect(getWatchProgress("550")).toBe(0.5);
    removeWatchProgress("550");
    expect(getWatchProgress("550")).toBeNull();
    clearWatchProgress();
  });

  it("resolves backend URLs and runtime player origin cleanly", () => {
    setRuntimePlayerOrigin("https://backend.example.com/");
    expect(getPublicPlayerOrigin()).toBe("https://backend.example.com");
    expect(resolveApiUrl("/api/catalog/preload")).toBe("/api/catalog/preload");
    expect(typeof getServerBackendUrl()).toBe("string");
  });

  it("contains zero private streaming providers or backend internals in src/", () => {
    const forbidden = [
      "vidrift",
      "vidbolt",
      "viduki",
      "rivestream",
      "moviesnexus",
      "vidout.pages.dev",
      "gufin435siv",
      "micro-bot-gf8q",
      "bollyflix",
      "meowmovies.ooguy",
    ];
    const srcRoot = path.resolve(process.cwd(), "src");

    function walk(dir: string): string[] {
      const out: string[] = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) out.push(...walk(full));
        else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
      }
      return out;
    }

    const leaks: string[] = [];
    for (const file of walk(srcRoot)) {
      const content = fs.readFileSync(file, "utf-8").toLowerCase();
      for (const word of forbidden) {
        if (content.includes(word)) {
          leaks.push(`${path.relative(srcRoot, file)} -> ${word}`);
        }
      }
    }

    expect(leaks).toEqual([]);
  });

  it("uses unified MacMenuBar + MacDock shell for web and PWA without zoom lock", () => {
    const appShell = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/layout/AppShell.tsx"),
      "utf-8",
    );
    expect(appShell).toContain("MacMenuBar");
    expect(appShell).toContain("MacDock");
    expect(appShell).not.toContain("TopNav");
    expect(appShell).not.toContain("BottomNav");

    const rootRoute = fs.readFileSync(
      path.resolve(process.cwd(), "src/routes/__root.tsx"),
      "utf-8",
    );
    expect(rootRoute).toContain("viewport-fit=cover");
    expect(rootRoute).toContain("interactive-widget=resizes-content");
    expect(rootRoute).not.toContain("user-scalable=no");
  });

  it("loads catalog, browse, search, movie, and TV metadata from BACKEND_URL without TMDB keys", async () => {
    const server = Bun.serve({
      port: 0,
      fetch(req) {
        const url = new URL(req.url);
        if (url.pathname === "/api/catalog/preload") {
          return Response.json({
            catalog: {
              movies: [
                {
                  id: "999",
                  title: "Backend Supplied Movie",
                  year: 2025,
                  runtime: "2h 0m",
                  rating: 8.5,
                  maturity: "PG-13",
                  genres: ["Action"],
                  description: "Served from backend",
                  backdrop: "https://image.tmdb.org/t/p/w1280/abc.jpg",
                  poster: "https://image.tmdb.org/t/p/w500/abc.jpg",
                  cast: [],
                  director: "Test",
                  language: "en",
                  country: "US",
                  studio: "Studio",
                },
              ],
              featured: ["999"],
              genres: ["Action"],
              rows: [{ title: "Trending This Week", ids: ["999"] }],
            },
            catalogError: null,
            isDemo: false,
          });
        }
        if (url.pathname === "/api/catalog/browse") {
          return Response.json({
            results: [
              {
                id: 888,
                title: "Browse From Backend",
                release_date: "2025-02-01",
                poster_path: "/p.jpg",
                backdrop_path: "/b.jpg",
                genre_ids: [28],
                vote_average: 7.9,
              },
            ],
            total_pages: 3,
            total_results: 60,
          });
        }
        if (url.pathname === "/api/search") {
          return Response.json({
            movies: [
              {
                id: "777",
                title: "Search From Backend",
                year: 2024,
                runtime: "1h 45m",
                rating: 7.4,
                maturity: "PG-13",
                genres: ["Action"],
                description: "",
                backdrop: "",
                poster: "https://image.tmdb.org/t/p/w500/s.jpg",
                cast: [],
                director: "",
                language: "en",
                country: "",
                studio: "",
              },
            ],
            totalPages: 1,
            totalResults: 1,
            page: 1,
          });
        }
        if (url.pathname === "/api/movie/999") {
          return Response.json({
            movie: {
              id: "999",
              title: "Backend Supplied Movie",
              year: 2025,
              runtime: "2h 0m",
              rating: 8.5,
              maturity: "PG-13",
              genres: ["Action"],
              description: "Served from backend",
              backdrop: "",
              poster: "",
              cast: [],
              director: "Test",
              language: "en",
              country: "US",
              studio: "Studio",
            },
            similar: [],
            cachedAt: Date.now(),
          });
        }
        if (url.pathname === "/api/tv/456") {
          if (url.searchParams.get("season") === "1") {
            return Response.json([
              {
                episodeNumber: 1,
                name: "Backend Pilot",
                overview: "Ep 1",
                airDate: "2025-01-01",
                still: "",
                runtime: 42,
                rating: 8.1,
              },
            ]);
          }
          return Response.json({
            id: "456",
            name: "Backend Show",
            overview: "Show from backend",
            poster: "",
            backdrop: "",
            rating: 8.6,
            year: 2025,
            genres: ["Drama"],
            seasons: [{ seasonNumber: 1, name: "Season 1", episodeCount: 1 }],
            imdbId: "tt1234567",
            cachedAt: Date.now(),
          });
        }
        return Response.json({ ok: true });
      },
    });

    const savedWindow = (globalThis as any).window;
    const prevBackend = process.env.BACKEND_URL;
    const prevKey = process.env.VITE_TMDB_API_KEY;
    const prevTok = process.env.VITE_TMDB_ACCESS_TOKEN;

    try {
      (globalThis as any).window = undefined;
      process.env.BACKEND_URL = server.url.origin;
      delete process.env.VITE_TMDB_API_KEY;
      delete process.env.VITE_TMDB_ACCESS_TOKEN;

      const { clearAllAppCaches } = await import("../src/lib/app-cache");
      const { loadCatalog } = await import("../src/lib/load-catalog");
      const { loadCatalogPage } = await import("../src/lib/catalog-loader");
      const { getDetail } = await import("../src/routes/api/movie/$id");
      const { getShowDetails, getSeasonEpisodes } = await import("../src/routes/api/tv/$id");
      const { assertTmdbConfigured } = await import("../src/lib/tmdb-config");
      const { getTmdbApiBase } = await import("../src/lib/tmdb-api-base");
      const { handleBrowse } = await import("../src/routes/api/catalog/browse");
      const { handleSearch } = await import("../src/routes/api/search");

      clearAllAppCaches();

      expect(() => assertTmdbConfigured()).not.toThrow();
      expect(getTmdbApiBase()).toBe(`${server.url.origin}/api/tmdb`);

      const cat = await loadCatalog(true);
      expect(cat.isDemo).toBe(false);
      expect(cat.catalog.movies[0]?.title).toBe("Backend Supplied Movie");

      const browsePage = await loadCatalogPage({ endpoint: "movie/popular", page: 1 });
      expect(browsePage.movies[0]?.title).toBe("Browse From Backend");

      const searchPage = await loadCatalogPage({
        endpoint: "search/movie",
        query: "test",
        page: 1,
      });
      expect(searchPage.movies[0]?.title).toBe("Search From Backend");

      const movieDetail = await getDetail("999", true);
      expect(movieDetail.movie.title).toBe("Backend Supplied Movie");

      const tvShow = await getShowDetails("456", true);
      expect(tvShow.name).toBe("Backend Show");

      const eps = await getSeasonEpisodes("456", 1, true);
      expect(eps.episodes[0]?.name).toBe("Backend Pilot");

      const browseRes = await handleBrowse(
        new Request("http://localhost:8080/api/catalog/browse?endpoint=movie/popular&page=1"),
      );
      expect(browseRes.status).toBe(200);
      const browseJson = (await browseRes.json()) as { results: Array<{ title: string }> };
      expect(browseJson.results[0]?.title).toBe("Browse From Backend");

      const searchRes = await handleSearch(
        new Request("http://localhost:8080/api/search?q=test&type=movie&page=1"),
      );
      expect(searchRes.status).toBe(200);
      const searchJson = (await searchRes.json()) as { movies: Array<{ title: string }> };
      expect(searchJson.movies[0]?.title).toBe("Search From Backend");
    } finally {
      (globalThis as any).window = savedWindow;
      if (prevBackend === undefined) delete process.env.BACKEND_URL;
      else process.env.BACKEND_URL = prevBackend;
      if (prevKey === undefined) delete process.env.VITE_TMDB_API_KEY;
      else process.env.VITE_TMDB_API_KEY = prevKey;
      if (prevTok === undefined) delete process.env.VITE_TMDB_ACCESS_TOKEN;
      else process.env.VITE_TMDB_ACCESS_TOKEN = prevTok;
      server.stop(true);
    }
  });

  it("falls back to backend /api/tmdb when /api/catalog/preload returns 404 and handles POST 307 redirects", async () => {
    const sampleMovie = {
      id: 550,
      title: "Fight Club",
      overview: "Test movie",
      release_date: "1999-10-15",
      vote_average: 8.4,
      vote_count: 25000,
      backdrop_path: "/b.jpg",
      poster_path: "/p.jpg",
      genre_ids: [18],
      original_language: "en",
    };

    const targetServer = Bun.serve({
      port: 0,
      async fetch(req) {
        const url = new URL(req.url);
        if (url.pathname === "/api/analytics/ingest" && req.method === "POST") {
          const body = await req.json();
          return Response.json({ ok: true, echoed: body });
        }
        return Response.json({ ok: true });
      },
    });

    const redirectorServer = Bun.serve({
      port: 0,
      fetch(req) {
        const url = new URL(req.url);
        if (url.pathname === "/api/catalog/preload") {
          return new Response("<!DOCTYPE html><html>404</html>", {
            status: 404,
            headers: { "content-type": "text/html" },
          });
        }
        if (url.pathname === "/api/downloads/find") {
          return new Response("<!DOCTYPE html><html>404</html>", {
            status: 404,
            headers: { "content-type": "text/html" },
          });
        }
        if (url.pathname === "/api/analytics/ingest") {
          return new Response(null, {
            status: 307,
            headers: { Location: `${targetServer.url.origin}/api/analytics/ingest` },
          });
        }
        if (url.pathname === "/api/tmdb/configuration") {
          return Response.json({ images: { base_url: "https://image.tmdb.org/t/p/" } });
        }
        if (
          url.pathname === "/api/tmdb/genre/movie/list" ||
          url.pathname === "/api/tmdb/genre/tv/list"
        ) {
          return Response.json({ genres: [{ id: 18, name: "Drama" }] });
        }
        if (url.pathname.startsWith("/api/tmdb/trending/tv")) {
          return Response.json({
            page: 1,
            total_pages: 1,
            results: [
              {
                id: 1396,
                name: "Breaking Bad",
                overview: "Test show",
                first_air_date: "2008-01-20",
                vote_average: 8.9,
                vote_count: 10000,
                backdrop_path: "/tvb.jpg",
                poster_path: "/tvp.jpg",
                genre_ids: [18],
                original_language: "en",
              },
            ],
          });
        }
        if (url.pathname.startsWith("/api/tmdb/")) {
          return Response.json({ page: 1, total_pages: 1, results: [sampleMovie] });
        }
        return Response.json({ ok: true });
      },
    });

    const savedWindow = (globalThis as any).window;
    const prevBackend = process.env.BACKEND_URL;
    const prevKey = process.env.VITE_TMDB_API_KEY;
    const prevTok = process.env.VITE_TMDB_ACCESS_TOKEN;

    try {
      (globalThis as any).window = undefined;
      process.env.BACKEND_URL = redirectorServer.url.origin;
      delete process.env.VITE_TMDB_API_KEY;
      delete process.env.VITE_TMDB_ACCESS_TOKEN;

      const { clearAllAppCaches } = await import("../src/lib/app-cache");
      const { loadCatalog, resetCatalogLoaderState } = await import("../src/lib/load-catalog");
      const { resetPreloadMovies } = await import("../src/data/movies");
      const { resetTmdbHealthState } = await import("../src/lib/tmdb-health");
      const { proxyRequestToBackend } = await import("../src/lib/backend");

      clearAllAppCaches();
      resetPreloadMovies();
      resetTmdbHealthState();
      resetCatalogLoaderState();

      const cat = await loadCatalog(true);
      expect(cat.isDemo).toBe(false);
      expect(cat.catalogError).toBeNull();
      expect(cat.catalog.movies.some((m) => m.title === "Fight Club")).toBe(true);
      expect(cat.catalog.rows.length).toBeGreaterThan(0);

      const postRes = await proxyRequestToBackend(
        new Request("http://localhost:8080/api/analytics/ingest", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ events: [{ id: 1 }] }),
        }),
        "/api/analytics/ingest",
      );
      expect(postRes.status).toBe(200);
      const postJson = (await postRes.json()) as { ok: boolean; echoed: { events: unknown[] } };
      expect(postJson.ok).toBe(true);
      expect(postJson.echoed.events.length).toBe(1);

      const htmlErrRes = await proxyRequestToBackend(
        new Request("http://localhost:8080/api/downloads/find?title=Test"),
        "/api/downloads/find?title=Test",
      );
      expect(htmlErrRes.status).toBe(404);
      expect(htmlErrRes.headers.get("content-type")).toContain("application/json");
      const htmlErrJson = (await htmlErrRes.json()) as { error: string };
      expect(htmlErrJson.error).toContain("404");
    } finally {
      (globalThis as any).window = savedWindow;
      if (prevBackend === undefined) delete process.env.BACKEND_URL;
      else process.env.BACKEND_URL = prevBackend;
      if (prevKey === undefined) delete process.env.VITE_TMDB_API_KEY;
      else process.env.VITE_TMDB_API_KEY = prevKey;
      if (prevTok === undefined) delete process.env.VITE_TMDB_ACCESS_TOKEN;
      else process.env.VITE_TMDB_ACCESS_TOKEN = prevTok;
      redirectorServer.stop(true);
      targetServer.stop(true);
    }
  });
});
