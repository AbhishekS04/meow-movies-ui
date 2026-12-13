// Tiny localStorage watchlist store with in-memory caching and mediaType support.
import { useEffect, useState } from "react";
import { analytics } from "@/lib/analytics/client";

const KEY = "meowmovies:watchlist:v2";
const LEGACY_KEY_V2 = "meow-stream:watchlist:v2";
const LEGACY_KEY = "meow-stream:watchlist:v1";

export type MediaType = "movie" | "tv";

export type WatchlistItem = {
  id: string;
  mediaType: MediaType;
};

function serializeItem(id: string, mediaType: MediaType = "movie"): string {
  return `${mediaType}:${id}`;
}

export function parseItem(raw: string): WatchlistItem {
  if (raw.startsWith("tv:")) {
    return { id: raw.slice(3), mediaType: "tv" };
  }
  if (raw.startsWith("movie:")) {
    return { id: raw.slice(6), mediaType: "movie" };
  }
  return { id: raw, mediaType: "movie" };
}

// In-memory cache to prevent redundant localStorage queries and JSON.parse on every card render
let cachedItems: WatchlistItem[] | null = null;
let cachedNamespacedSet: Set<string> | null = null;
let cachedIdSet: Set<string> | null = null;

function rebuildCache(items: WatchlistItem[]) {
  cachedItems = items;
  cachedNamespacedSet = new Set(items.map((i) => serializeItem(i.id, i.mediaType)));
  cachedIdSet = new Set(items.map((i) => i.id));
}

function invalidateCache() {
  cachedItems = null;
  cachedNamespacedSet = null;
  cachedIdSet = null;
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key === null || e.key === KEY || e.key === LEGACY_KEY_V2 || e.key === LEGACY_KEY) {
      invalidateCache();
    }
  });
}

function read(): WatchlistItem[] {
  if (typeof window === "undefined") return [];
  if (cachedItems) return cachedItems;

  try {
    const rawV2 = window.localStorage.getItem(KEY) ?? window.localStorage.getItem(LEGACY_KEY_V2);
    if (rawV2) {
      const parsed = JSON.parse(rawV2);
      if (Array.isArray(parsed)) {
        const items = parsed.filter((x): x is string => typeof x === "string").map(parseItem);
        rebuildCache(items);
        return items;
      }
    }

    // Migration from v1
    const rawV1 = window.localStorage.getItem(LEGACY_KEY);
    if (rawV1) {
      const parsedV1 = JSON.parse(rawV1);
      if (Array.isArray(parsedV1)) {
        const items = parsedV1.filter((x): x is string => typeof x === "string").map(parseItem);
        write(items);
        return items;
      }
    }
    rebuildCache([]);
    return [];
  } catch {
    rebuildCache([]);
    return [];
  }
}

function write(items: WatchlistItem[]) {
  if (typeof window === "undefined") return;
  rebuildCache(items);
  try {
    const serialized = items.map((i) => serializeItem(i.id, i.mediaType));
    window.localStorage.setItem(KEY, JSON.stringify(serialized));
    window.dispatchEvent(new CustomEvent("meow:watchlist"));
  } catch {
    // ignore quota
  }
}

export function getWatchlist(): WatchlistItem[] {
  return read();
}

export function toggleWatchlist(id: string, mediaType: MediaType = "movie"): WatchlistItem[] {
  const items = read();
  const exists = items.some((x) => x.id === id && x.mediaType === mediaType);
  const next = exists
    ? items.filter((x) => !(x.id === id && x.mediaType === mediaType))
    : [...items, { id, mediaType }];
  write(next);
  analytics.track(exists ? "watchlist_removed" : "watchlist_added", {
    content_id: id,
    content_type: mediaType,
  });
  return next;
}

export function isInWatchlist(id: string, mediaType?: MediaType): boolean {
  if (typeof window === "undefined") return false;
  if (!cachedNamespacedSet || !cachedIdSet) {
    read();
  }
  if (mediaType && cachedNamespacedSet) {
    return cachedNamespacedSet.has(serializeItem(id, mediaType));
  }
  if (cachedIdSet) {
    return cachedIdSet.has(id);
  }
  return false;
}

export function useWatchlist(): WatchlistItem[] {
  const [items, setItems] = useState<WatchlistItem[]>([]);
  useEffect(() => {
    if (typeof window === "undefined") return;
    setItems(read());
    const sync = () => {
      invalidateCache();
      setItems(read());
    };
    window.addEventListener("meow:watchlist", sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener("meow:watchlist", sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  return items;
}

/**
 * Selective per-item subscription: only triggers a re-render if THIS item's
 * membership boolean actually changes, avoiding O(N) card re-renders.
 */
export function useIsInWatchlist(id: string, mediaType: MediaType = "movie"): boolean {
  const [inList, setInList] = useState<boolean>(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    setInList(isInWatchlist(id, mediaType));
    const sync = () => {
      invalidateCache();
      const next = isInWatchlist(id, mediaType);
      setInList((prev) => (prev === next ? prev : next));
    };
    window.addEventListener("meow:watchlist", sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener("meow:watchlist", sync);
      window.removeEventListener("storage", sync);
    };
  }, [id, mediaType]);

  return inList;
}
