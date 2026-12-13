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
});
