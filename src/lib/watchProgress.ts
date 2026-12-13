/**
 * watchProgress.ts — localStorage-based watch progress tracker.
 * Tracks per-movie/show progress as a fraction 0.0–1.0.
 * Tracks TV show active season and episode.
 * Used by Continue Watching and the watch page.
 */
import { useEffect, useRef, useState } from "react";

const KEY = "meowmovies:progress:v1";
const LEGACY_KEY = "meow-stream:progress:v1";
const ACTIVITY_KEY = "meowmovies:daily-activity:v1";
const WATCHED_EPS_KEY = "meowmovies:watched-episodes:v1";
const TTL_MS = 90 * 24 * 60 * 60 * 1000; // 90 days
const MAX_PROGRESS_ENTRIES = 300;
const MAX_WATCHED_SHOWS = 200;

export type ProgressEntry = {
  progress: number;
  updatedAt: number;
  lastSeason?: number;
  lastEpisode?: number;
  mediaType?: "movie" | "tv";
};
type ProgressStore = Record<string, ProgressEntry>;

export type InProgressItem = {
  movieId: string;
  progress: number;
  mediaType: "movie" | "tv";
  lastSeason?: number;
  lastEpisode?: number;
  updatedAt: number;
};

let cachedProgressStore: ProgressStore | null = null;
let cachedStorageRef: Storage | null = null;

function invalidateProgressCache() {
  cachedProgressStore = null;
  cachedStorageRef = null;
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key === null || e.key === KEY || e.key === LEGACY_KEY) invalidateProgressCache();
  });
}

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype", "toString", "valueOf"]);

function isSafeId(id: string): boolean {
  return (
    Boolean(id) && !FORBIDDEN_KEYS.has(id) && Object.prototype[id as keyof object] === undefined
  );
}

function makeProgressKey(id: string, mediaType: "movie" | "tv"): string {
  if (id.startsWith("movie:") || id.startsWith("tv:")) return id;
  return `${mediaType}:${id}`;
}

function parseProgressKey(
  key: string,
  entry?: ProgressEntry,
): {
  id: string;
  mediaType: "movie" | "tv";
} {
  if (key.startsWith("tv:")) return { id: key.slice(3), mediaType: "tv" };
  if (key.startsWith("movie:")) return { id: key.slice(6), mediaType: "movie" };
  return {
    id: key,
    mediaType: entry?.mediaType || (entry?.lastSeason !== undefined ? "tv" : "movie"),
  };
}

function sanitizeStore(parsed: unknown): ProgressStore {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return {};
  }
  const clean: ProgressStore = {};
  const now = Date.now();
  for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
    if (!isSafeId(k) || !v || typeof v !== "object" || Array.isArray(v)) continue;
    const entry = v as Record<string, unknown>;
    const progress = Number(entry.progress);
    const updatedAt = Number(entry.updatedAt);
    if (!Number.isFinite(progress) || !Number.isFinite(updatedAt)) continue;
    if (now - updatedAt > TTL_MS) continue;
    const sanitizedEntry: ProgressEntry = {
      progress: Math.min(1, Math.max(0, progress)),
      updatedAt,
      ...(typeof entry.lastSeason === "number" && Number.isFinite(entry.lastSeason)
        ? { lastSeason: entry.lastSeason }
        : {}),
      ...(typeof entry.lastEpisode === "number" && Number.isFinite(entry.lastEpisode)
        ? { lastEpisode: entry.lastEpisode }
        : {}),
      ...(entry.mediaType === "movie" || entry.mediaType === "tv"
        ? { mediaType: entry.mediaType }
        : {}),
    };
    const { id, mediaType } = parseProgressKey(k, sanitizedEntry);
    if (!isSafeId(id)) continue;
    const compositeKey = makeProgressKey(id, mediaType);
    const prev = Object.hasOwn(clean, compositeKey) ? clean[compositeKey] : undefined;
    if (!prev || sanitizedEntry.updatedAt >= prev.updatedAt) {
      clean[compositeKey] = { ...sanitizedEntry, mediaType };
    }
  }
  return clean;
}

function read(): ProgressStore {
  if (typeof window === "undefined") return {};
  if (cachedProgressStore && cachedStorageRef === window.localStorage) {
    return { ...cachedProgressStore };
  }
  try {
    let raw = window.localStorage.getItem(KEY);
    if (!raw) {
      raw = window.localStorage.getItem(LEGACY_KEY);
      if (raw) {
        try {
          window.localStorage.setItem(KEY, raw);
        } catch {
          /* migrate best-effort */
        }
      }
    }
    cachedProgressStore = raw ? sanitizeStore(JSON.parse(raw)) : {};
    cachedStorageRef = window.localStorage;
    return { ...cachedProgressStore };
  } catch {
    cachedProgressStore = {};
    cachedStorageRef = window.localStorage;
    return {};
  }
}

function pruneStore(store: ProgressStore): ProgressStore {
  const now = Date.now();
  const entries = Object.entries(store)
    .filter(([k, e]) => isSafeId(k) && now - e.updatedAt <= TTL_MS)
    .sort(([, a], [, b]) => b.updatedAt - a.updatedAt)
    .slice(0, MAX_PROGRESS_ENTRIES);
  const pruned: ProgressStore = {};
  for (const [k, v] of entries) {
    pruned[k] = v;
  }
  return pruned;
}

function write(store: ProgressStore) {
  if (typeof window === "undefined") return;
  const pruned = pruneStore(store);
  cachedProgressStore = pruned;
  cachedStorageRef = window.localStorage;
  try {
    const serialized = JSON.stringify(pruned);
    window.localStorage.setItem(KEY, serialized);
    window.dispatchEvent(new CustomEvent("meow:progress"));
  } catch {
    /* quota */
  }
}

/** Set progress for a movie (0.0–1.0). Marks as started immediately on play. */
export function setWatchProgress(movieId: string, progress: number) {
  if (!isSafeId(movieId) || !Number.isFinite(progress)) return;
  const store = read();
  const key = makeProgressKey(movieId, "movie");
  const existing = Object.hasOwn(store, key) ? store[key] : undefined;
  store[key] = {
    ...existing,
    progress: Math.min(1, Math.max(0, progress)),
    updatedAt: Date.now(),
    mediaType: "movie",
  };
  write(store);
}

/** Set progress for a TV show, specifying season and episode. */
export function setTvWatchProgress(
  showId: string,
  season: number,
  episode: number,
  progress: number,
) {
  if (!isSafeId(showId) || !Number.isFinite(progress)) return;
  const store = read();
  const key = makeProgressKey(showId, "tv");
  store[key] = {
    progress: Math.min(1, Math.max(0, progress)),
    updatedAt: Date.now(),
    lastSeason: season,
    lastEpisode: episode,
    mediaType: "tv",
  };
  write(store);
}

/** Mark a movie as started (progress=0.05) when the user clicks Play. */
export function markWatchStarted(movieId: string, mediaType: "movie" | "tv" = "movie") {
  if (!isSafeId(movieId)) return;
  if (mediaType === "tv") {
    markTvWatchStarted(movieId, 1, 1);
    return;
  }
  const store = read();
  const key = makeProgressKey(movieId, "movie");
  const existing = Object.hasOwn(store, key) ? store[key] : undefined;
  // Don't overwrite higher progress
  if (!existing || existing.progress < 0.05) {
    store[key] = {
      progress: 0.05,
      updatedAt: Date.now(),
      mediaType: "movie",
    };
    write(store);
  }
}

/** Mark a TV show as started, saving the active season and episode. */
export function markTvWatchStarted(showId: string, season = 1, episode = 1) {
  if (!isSafeId(showId)) return;
  const store = read();
  const key = makeProgressKey(showId, "tv");
  const existing = Object.hasOwn(store, key) ? store[key] : undefined;
  if (
    !existing ||
    existing.progress < 0.05 ||
    existing.lastSeason !== season ||
    existing.lastEpisode !== episode
  ) {
    store[key] = {
      progress:
        existing?.lastSeason === season && existing?.lastEpisode === episode
          ? existing.progress
          : 0.05,
      updatedAt: Date.now(),
      lastSeason: season,
      lastEpisode: episode,
      mediaType: "tv",
    };
    write(store);
  }
}

/** Remove a single title from Continue Watching progress. */
export function removeWatchProgress(movieId: string, mediaType?: "movie" | "tv") {
  if (!isSafeId(movieId)) return;
  const store = read();
  const keys = mediaType
    ? [makeProgressKey(movieId, mediaType)]
    : [movieId, `movie:${movieId}`, `tv:${movieId}`];
  let changed = false;
  for (const key of keys) {
    if (Object.hasOwn(store, key)) {
      delete store[key];
      changed = true;
    }
  }
  if (changed) write(store);
}

/** Clear all Continue Watching entries. */
export function clearWatchProgress() {
  write({});
}

/** Mark a movie/show as fully watched. */
export function markWatchCompleted(movieId: string, mediaType?: "movie" | "tv") {
  if (!isSafeId(movieId)) return;
  const store = read();
  const movieKey = makeProgressKey(movieId, "movie");
  const tvKey = makeProgressKey(movieId, "tv");
  const targetKey = mediaType
    ? makeProgressKey(movieId, mediaType)
    : Object.hasOwn(store, tvKey) && !Object.hasOwn(store, movieKey)
      ? tvKey
      : movieKey;
  const existing = Object.hasOwn(store, targetKey) ? store[targetKey] : undefined;
  const resolvedType =
    mediaType ?? existing?.mediaType ?? (targetKey.startsWith("tv:") ? "tv" : "movie");
  store[targetKey] = {
    ...existing,
    progress: 1.0,
    updatedAt: Date.now(),
    mediaType: resolvedType,
  };
  write(store);
}

function resolveStoreEntry(
  store: ProgressStore,
  movieId: string,
  mediaType?: "movie" | "tv",
): ProgressEntry | undefined {
  if (mediaType) {
    const k = makeProgressKey(movieId, mediaType);
    return Object.hasOwn(store, k) ? store[k] : undefined;
  }
  const mk = makeProgressKey(movieId, "movie");
  if (Object.hasOwn(store, mk)) return store[mk];
  const tk = makeProgressKey(movieId, "tv");
  if (Object.hasOwn(store, tk)) return store[tk];
  return Object.hasOwn(store, movieId) ? store[movieId] : undefined;
}

export function getWatchProgress(movieId: string, mediaType?: "movie" | "tv"): number | null {
  if (!isSafeId(movieId)) return null;
  const store = read();
  const entry = resolveStoreEntry(store, movieId, mediaType);
  if (!entry) return null;
  if (Date.now() - entry.updatedAt > TTL_MS) return null;
  return entry.progress;
}

/** Get last season/episode for a TV show. */
export function getTvLastPosition(showId: string): { season: number; episode: number } | null {
  if (!isSafeId(showId)) return null;
  const store = read();
  const entry = resolveStoreEntry(store, showId, "tv");
  if (entry && entry.lastSeason && entry.lastEpisode) {
    return { season: entry.lastSeason, episode: entry.lastEpisode };
  }
  return null;
}

/** Returns all non-expired watch progress entries (both in-progress and completed). */
export function getAllWatchProgress(): InProgressItem[] {
  const store = read();
  const now = Date.now();
  return Object.entries(store)
    .filter(([, e]) => e.progress > 0.01 && now - e.updatedAt < TTL_MS)
    .sort(([, a], [, b]) => b.updatedAt - a.updatedAt)
    .map(([rawKey, e]) => {
      const { id, mediaType } = parseProgressKey(rawKey, e);
      return {
        movieId: id,
        progress: e.progress,
        mediaType,
        lastSeason: e.lastSeason,
        lastEpisode: e.lastEpisode,
        updatedAt: e.updatedAt,
      };
    });
}

/** Returns all in-progress movies/shows sorted by most-recently watched, excluding completed (>=0.92). */
export function getInProgressMovies(): InProgressItem[] {
  const store = read();
  const now = Date.now();
  return Object.entries(store)
    .filter(([, e]) => e.progress > 0.01 && e.progress < 0.92 && now - e.updatedAt < TTL_MS)
    .sort(([, a], [, b]) => b.updatedAt - a.updatedAt)
    .map(([rawKey, e]) => {
      const { id, mediaType } = parseProgressKey(rawKey, e);
      return {
        movieId: id,
        progress: e.progress,
        mediaType,
        lastSeason: e.lastSeason,
        lastEpisode: e.lastEpisode,
        updatedAt: e.updatedAt,
      };
    });
}

/** React hook — re-renders when progress changes. */
export function useWatchProgress(movieId: string, mediaType?: "movie" | "tv"): number | null {
  const [progress, setProgress] = useState<number | null>(null);
  useEffect(() => {
    // 1.1 / 1.2 SSR guard: never touch window on the server
    if (typeof window === "undefined") return;
    setProgress(getWatchProgress(movieId, mediaType));
    const sync = () => setProgress(getWatchProgress(movieId, mediaType));
    window.addEventListener("meow:progress", sync);
    window.addEventListener("storage", sync);
    // 1.3 Leak-proof: always clean up listeners on unmount
    return () => {
      window.removeEventListener("meow:progress", sync);
      window.removeEventListener("storage", sync);
    };
  }, [movieId, mediaType]);
  return progress;
}

/** React hook — returns list of in-progress movie/show IDs, updates reactively. */
export function useInProgress(): InProgressItem[] {
  const [list, setList] = useState<InProgressItem[]>([]);
  useEffect(() => {
    // 1.1 / 1.2 SSR guard: never touch window on the server
    if (typeof window === "undefined") return;
    setList(getInProgressMovies());
    const sync = () => setList(getInProgressMovies());
    window.addEventListener("meow:progress", sync);
    window.addEventListener("storage", sync);
    // 1.3 Leak-proof: always clean up both listeners on unmount
    return () => {
      window.removeEventListener("meow:progress", sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  return list;
}

/** Parses runtime string or number into minutes. */
export function parseRuntimeMins(runtimeStr: string | number | undefined | null): number {
  if (!runtimeStr) return 120; // Default to 2 hours
  if (typeof runtimeStr === "number") return runtimeStr > 0 ? runtimeStr : 45;
  const str = String(runtimeStr).toLowerCase().trim();
  if (str === "—" || str === "") return 120;

  const minMatch = str.match(/^(\d+)\s*(?:min|m)/);
  if (minMatch) return parseInt(minMatch[1], 10);

  const hrMinMatch = str.match(/(?:(\d+)\s*h)?\s*(?:(\d+)\s*m)?/);
  if (hrMinMatch) {
    const hours = parseInt(hrMinMatch[1] || "0", 10);
    const mins = parseInt(hrMinMatch[2] || "0", 10);
    if (hours > 0 || mins > 0) {
      return hours * 60 + mins;
    }
  }

  const num = parseInt(str, 10);
  return isNaN(num) || num <= 0 ? 120 : num;
}

export function reportPlaybackPosition({
  id,
  mediaType,
  season,
  episode,
  positionSec,
  durationSec,
}: {
  id: string;
  mediaType: "movie" | "tv";
  season?: number;
  episode?: number;
  positionSec: number;
  durationSec: number;
}) {
  if (!isSafeId(id) || !Number.isFinite(positionSec) || !Number.isFinite(durationSec)) return;
  if (positionSec <= 0 || durationSec < 60) return;

  const progress = Math.min(0.95, Math.max(0.05, positionSec / durationSec));
  if (mediaType === "tv" && season !== undefined && episode !== undefined) {
    setTvWatchProgress(id, season, episode, progress);
  } else {
    setWatchProgress(id, progress);
  }
}

/** React hook — Periodically tracks watch progress when watch page is active. */
export function useWatchTimeTracker({
  id,
  mediaType,
  season,
  episode,
  runtimeMins,
  enabled = true,
  paused = false,
}: {
  id: string;
  mediaType: "movie" | "tv";
  season?: number;
  episode?: number;
  runtimeMins: number;
  enabled?: boolean;
  paused?: boolean;
}) {
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  useEffect(() => {
    if (typeof window === "undefined" || !enabled || !isSafeId(id)) return;

    const store = read();
    const key = makeProgressKey(id, mediaType);
    const existing = Object.hasOwn(store, key) ? store[key] : undefined;
    let startProgress = 0.05;

    if (existing && Date.now() - existing.updatedAt <= TTL_MS) {
      if (mediaType === "tv") {
        if (existing.lastSeason === season && existing.lastEpisode === episode) {
          startProgress = existing.progress;
        }
      } else {
        startProgress = existing.progress;
      }
    }

    if (mediaType === "tv" && season !== undefined && episode !== undefined) {
      setTvWatchProgress(id, season, episode, startProgress);
    } else {
      setWatchProgress(id, startProgress);
    }

    const durationSec = Math.max(60, runtimeMins * 60);
    let currentSeconds = Math.round(startProgress * durationSec);

    const interval = setInterval(() => {
      if (document.hidden || pausedRef.current) return; // Pause tracking when hidden or embed paused

      // Sync with any newer real-timestamp progress reported by embed postMessage
      const latestStore = read();
      const latest = Object.hasOwn(latestStore, key) ? latestStore[key] : undefined;
      if (
        latest &&
        (mediaType === "movie" || (latest.lastSeason === season && latest.lastEpisode === episode))
      ) {
        const latestSec = Math.round(latest.progress * durationSec);
        if (latestSec > currentSeconds) {
          currentSeconds = latestSec;
        }
      }

      currentSeconds += 5;
      const newProgress = Math.min(0.92, currentSeconds / durationSec); // Cap at 92% to preserve continue watching

      if (mediaType === "tv" && season !== undefined && episode !== undefined) {
        setTvWatchProgress(id, season, episode, newProgress);
      } else {
        setWatchProgress(id, newProgress);
      }
      recordDailyWatchSeconds(5);
    }, 5000);

    return () => {
      clearInterval(interval);
    };
  }, [id, mediaType, season, episode, runtimeMins, enabled]);
}

// ── Daily Watch Activity (for real Profile telemetry heatmap) ───────────────

type DailyActivityStore = Record<string, number>; // YYYY-MM-DD -> seconds watched

function dayKey(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function readDailyActivity(): DailyActivityStore {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(ACTIVITY_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: DailyActivityStore = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(k) && typeof v === "number" && Number.isFinite(v) && v >= 0) {
        out[k] = v;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function recordDailyWatchSeconds(seconds: number): void {
  if (typeof window === "undefined" || !Number.isFinite(seconds) || seconds <= 0) return;
  try {
    const store = readDailyActivity();
    const today = dayKey();
    store[today] = (store[today] ?? 0) + seconds;
    // Prune entries older than 200 days
    const keys = Object.keys(store).sort();
    if (keys.length > 200) {
      for (const old of keys.slice(0, keys.length - 200)) {
        delete store[old];
      }
    }
    window.localStorage.setItem(ACTIVITY_KEY, JSON.stringify(store));
    window.dispatchEvent(new CustomEvent("meow:activity"));
  } catch {
    // ignore quota
  }
}

export interface WatchHeatmapCell {
  date: string;
  minutes: number;
  level: 0 | 1 | 2 | 3 | 4;
  label: string;
}

export interface WatchTelemetrySummary {
  cells: WatchHeatmapCell[];
  totalMinutes: number;
  activeDays: number;
  completedCount: number;
  currentStreakDays: number;
}

export function computeWatchTelemetry(days = 168): WatchTelemetrySummary {
  const activity = readDailyActivity();
  const progressStore = read();
  const cells: WatchHeatmapCell[] = [];
  const today = new Date();
  let totalSeconds = 0;
  let activeDays = 0;

  // Backfill days without recorded daily activity by summing inferred watch minutes
  const inferredDaySeconds: Record<string, number> = { ...activity };
  for (const entry of Object.values(progressStore)) {
    const d = dayKey(new Date(entry.updatedAt));
    if (!Object.hasOwn(activity, d) && entry.progress > 0.01) {
      inferredDaySeconds[d] = (inferredDaySeconds[d] ?? 0) + Math.round(entry.progress * 45 * 60);
    }
  }

  for (let i = days - 1; i >= 0; i--) {
    const dt = new Date(today);
    dt.setDate(today.getDate() - i);
    const key = dayKey(dt);
    const secs = inferredDaySeconds[key] ?? 0;
    const minutes = Math.round(secs / 60);
    if (minutes > 0) {
      totalSeconds += secs;
      activeDays++;
    }
    const level: 0 | 1 | 2 | 3 | 4 =
      minutes <= 0 ? 0 : minutes < 20 ? 1 : minutes < 50 ? 2 : minutes < 100 ? 3 : 4;
    cells.push({
      date: key,
      minutes,
      level,
      label: minutes > 0 ? `${key}: ${minutes} min watched` : `${key}: No playback`,
    });
  }

  let currentStreakDays = 0;
  for (let i = cells.length - 1; i >= 0; i--) {
    if (cells[i].minutes > 0) currentStreakDays++;
    else if (i < cells.length - 1) break;
  }

  const completedCount = Object.values(progressStore).filter((e) => e.progress >= 0.9).length;

  return {
    cells,
    totalMinutes: Math.round(totalSeconds / 60),
    activeDays,
    completedCount,
    currentStreakDays,
  };
}

const EMPTY_TELEMETRY: WatchTelemetrySummary = {
  cells: [],
  totalMinutes: 0,
  activeDays: 0,
  completedCount: 0,
  currentStreakDays: 0,
};

export function useWatchTelemetry(days = 168): WatchTelemetrySummary {
  const [summary, setSummary] = useState<WatchTelemetrySummary>(EMPTY_TELEMETRY);

  useEffect(() => {
    if (typeof window === "undefined") return;
    setSummary(computeWatchTelemetry(days));
    const sync = () => setSummary(computeWatchTelemetry(days));
    window.addEventListener("meow:activity", sync);
    window.addEventListener("meow:progress", sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener("meow:activity", sync);
      window.removeEventListener("meow:progress", sync);
      window.removeEventListener("storage", sync);
    };
  }, [days]);

  return summary;
}

// ── TV Episode Watched Tracker ──────────────────────────────────────────────

type WatchedEpisodesStore = Record<string, string[]>; // showId -> ["S1E1", "S1E2"]

function episodeToken(season: number, episode: number): string {
  return `S${season}E${episode}`;
}

function readWatchedEpisodes(): WatchedEpisodesStore {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(WATCHED_EPS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: WatchedEpisodesStore = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (isSafeId(k) && Array.isArray(v)) {
        out[k] = v.filter((item): item is string => typeof item === "string");
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function markEpisodeWatched(showId: string, season: number, episode: number): void {
  if (typeof window === "undefined" || !isSafeId(showId)) return;
  const store = readWatchedEpisodes();
  const tok = episodeToken(season, episode);
  const existing = Object.hasOwn(store, showId) ? store[showId] : [];
  if (existing.includes(tok)) return;
  store[showId] = [...existing, tok];
  const keys = Object.keys(store);
  if (keys.length > MAX_WATCHED_SHOWS) {
    for (const oldKey of keys.slice(0, keys.length - MAX_WATCHED_SHOWS)) {
      if (oldKey !== showId) delete store[oldKey];
    }
  }
  try {
    window.localStorage.setItem(WATCHED_EPS_KEY, JSON.stringify(store));
    window.dispatchEvent(new CustomEvent("meow:watched-episodes"));
  } catch {
    // ignore
  }
}

export function toggleEpisodeWatched(showId: string, season: number, episode: number): boolean {
  if (typeof window === "undefined" || !isSafeId(showId)) return false;
  const store = readWatchedEpisodes();
  const tok = episodeToken(season, episode);
  const existing = store[showId] ?? [];
  const nextHas = !existing.includes(tok);
  store[showId] = nextHas ? [...existing, tok] : existing.filter((t) => t !== tok);
  try {
    window.localStorage.setItem(WATCHED_EPS_KEY, JSON.stringify(store));
    window.dispatchEvent(new CustomEvent("meow:watched-episodes"));
  } catch {
    // ignore
  }
  return nextHas;
}

export function getWatchedEpisodeCounts(): Record<string, number> {
  const store = readWatchedEpisodes();
  const out: Record<string, number> = {};
  for (const [id, eps] of Object.entries(store)) {
    if (eps.length > 0) out[id] = eps.length;
  }
  return out;
}

export function useWatchedEpisodes(showId: string): Set<string> {
  const [watched, setWatched] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    if (typeof window === "undefined") return;
    const sync = () => {
      const store = readWatchedEpisodes();
      setWatched(new Set(store[showId] ?? []));
    };
    sync();
    window.addEventListener("meow:watched-episodes", sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener("meow:watched-episodes", sync);
      window.removeEventListener("storage", sync);
    };
  }, [showId]);

  return watched;
}
