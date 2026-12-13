import { useEffect, useState } from "react";
import { getMovie, type Movie } from "@/data/movies";
import { getWatchlist } from "@/lib/watchlist";
import { getAllWatchProgress, getWatchedEpisodeCounts } from "@/lib/watchProgress";
import { normalizeGenreName } from "@/lib/genres";
import type {
  MediaKind,
  TasteFeedbackEntry,
  TasteMetadataSnapshot,
  TasteViewEntry,
  UserTasteProfile,
} from "./types";

const TASTE_KEY = "meowmovies:taste:v1";
const MAX_VIEWS = 40;
const MAX_METADATA = 120;
const HALF_LIFE_DAYS = 21;

type TasteStore = {
  feedback: Record<string, TasteFeedbackEntry>;
  views: TasteViewEntry[];
  metadata: Record<string, TasteMetadataSnapshot>;
};

let cachedStore: TasteStore | null = null;

function itemKey(id: string, mediaType: MediaKind): string {
  return `${mediaType}:${id}`;
}

function emptyStore(): TasteStore {
  return { feedback: {}, views: [], metadata: {} };
}

function invalidateTasteCache(): void {
  cachedStore = null;
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key === null || e.key === TASTE_KEY) invalidateTasteCache();
  });
}

function readTasteStore(): TasteStore {
  if (typeof window === "undefined") return emptyStore();
  if (cachedStore) return cachedStore;
  try {
    const raw = window.localStorage.getItem(TASTE_KEY);
    if (!raw) {
      cachedStore = emptyStore();
      return cachedStore;
    }
    const parsed = JSON.parse(raw) as Partial<TasteStore>;
    cachedStore = {
      feedback:
        parsed.feedback && typeof parsed.feedback === "object" && !Array.isArray(parsed.feedback)
          ? parsed.feedback
          : {},
      views: Array.isArray(parsed.views) ? parsed.views : [],
      metadata:
        parsed.metadata && typeof parsed.metadata === "object" && !Array.isArray(parsed.metadata)
          ? parsed.metadata
          : {},
    };
    return cachedStore;
  } catch {
    cachedStore = emptyStore();
    return cachedStore;
  }
}

function writeTasteStore(store: TasteStore): void {
  if (typeof window === "undefined") return;
  cachedStore = store;
  try {
    window.localStorage.setItem(TASTE_KEY, JSON.stringify(store));
    window.dispatchEvent(new CustomEvent("meow:taste"));
  } catch {
    /* ignore storage quota */
  }
}

export function resetTasteCacheForTests(): void {
  cachedStore = null;
}

export function toTasteSnapshot(
  item: Pick<
    Movie,
    | "id"
    | "title"
    | "genres"
    | "language"
    | "year"
    | "rating"
    | "poster"
    | "backdrop"
    | "cast"
    | "director"
  > & {
    mediaType?: MediaKind;
    keywords?: string[];
    directorOrCreator?: string;
  },
  fallbackMediaType: MediaKind = "movie",
): TasteMetadataSnapshot {
  const mediaType: MediaKind = item.mediaType ?? fallbackMediaType;
  return {
    id: String(item.id),
    mediaType,
    title: item.title || "Untitled",
    genres: (item.genres ?? []).map(normalizeGenreName).filter(Boolean),
    language: item.language ? normalizeLanguageCode(item.language) : undefined,
    year: item.year || undefined,
    rating: item.rating || undefined,
    poster: item.poster || undefined,
    backdrop: item.backdrop || undefined,
    keywords: item.keywords?.slice(0, 12),
    castIds: (item.cast ?? [])
      .map((c) => c.id)
      .filter((id): id is number => typeof id === "number" && id > 0)
      .slice(0, 6),
    castNames: (item.cast ?? [])
      .map((c) => c.name)
      .filter(Boolean)
      .slice(0, 6),
    director:
      item.directorOrCreator && item.directorOrCreator !== "—"
        ? item.directorOrCreator
        : item.director && item.director !== "—"
          ? item.director
          : undefined,
  };
}

const LANGUAGE_NAME_TO_CODE: Record<string, string> = {
  english: "en",
  hindi: "hi",
  japanese: "ja",
  korean: "ko",
  spanish: "es",
  french: "fr",
  german: "de",
  italian: "it",
  tamil: "ta",
  telugu: "te",
  malayalam: "ml",
  kannada: "kn",
  bengali: "bn",
  chinese: "zh",
  mandarin: "zh",
  portuguese: "pt",
  russian: "ru",
  turkish: "tr",
};

export function normalizeLanguageCode(lang?: string): string {
  if (!lang) return "en";
  const clean = lang.trim().toLowerCase();
  if (!clean) return "en";
  if (clean.length === 2) return clean;
  return LANGUAGE_NAME_TO_CODE[clean] ?? clean;
}

function upsertMetadata(store: TasteStore, snap: TasteMetadataSnapshot): void {
  const key = itemKey(snap.id, snap.mediaType);
  const existing = store.metadata[key];
  if (existing) delete store.metadata[key]; // Refresh LRU insertion order
  store.metadata[key] = {
    ...existing,
    ...snap,
    genres: snap.genres.length > 0 ? snap.genres : (existing?.genres ?? []),
    keywords: snap.keywords?.length ? snap.keywords : existing?.keywords,
    castIds: snap.castIds?.length ? snap.castIds : existing?.castIds,
    castNames: snap.castNames?.length ? snap.castNames : existing?.castNames,
    director: snap.director || existing?.director,
  };
  const keys = Object.keys(store.metadata);
  if (keys.length > MAX_METADATA) {
    for (const oldKey of keys.slice(0, keys.length - MAX_METADATA)) {
      if (!store.feedback[oldKey]) {
        delete store.metadata[oldKey];
      }
    }
  }
}

export function recordTitleInteraction(
  snap: TasteMetadataSnapshot,
  kind: "view" | "watch" | "complete" | "watchlist" = "view",
): void {
  if (typeof window === "undefined" || !snap.id) return;
  const store = {
    feedback: { ...readTasteStore().feedback },
    views: [...readTasteStore().views],
    metadata: { ...readTasteStore().metadata },
  };
  upsertMetadata(store, snap);

  if (kind === "view" || kind === "watch") {
    const idx = store.views.findIndex((v) => v.id === snap.id && v.mediaType === snap.mediaType);
    const prevCount = idx >= 0 ? store.views[idx].viewCount : 0;
    if (idx >= 0) store.views.splice(idx, 1);
    store.views.unshift({
      ...snap,
      viewedAt: Date.now(),
      viewCount: prevCount + 1,
    });
    if (store.views.length > MAX_VIEWS) {
      store.views = store.views.slice(0, MAX_VIEWS);
    }
  }
  writeTasteStore(store);
}

export function getTitleFeedback(
  id: string,
  mediaType: MediaKind = "movie",
): "liked" | "disliked" | null {
  const store = readTasteStore();
  return store.feedback[itemKey(id, mediaType)]?.status ?? null;
}

export function isTitleLiked(id: string, mediaType: MediaKind = "movie"): boolean {
  return getTitleFeedback(id, mediaType) === "liked";
}

export function isTitleDisliked(id: string, mediaType: MediaKind = "movie"): boolean {
  return getTitleFeedback(id, mediaType) === "disliked";
}

export function toggleTitleLike(snap: TasteMetadataSnapshot): boolean {
  const store = {
    feedback: { ...readTasteStore().feedback },
    views: [...readTasteStore().views],
    metadata: { ...readTasteStore().metadata },
  };
  const key = itemKey(snap.id, snap.mediaType);
  const current = store.feedback[key]?.status;
  upsertMetadata(store, snap);
  if (current === "liked") {
    delete store.feedback[key];
    writeTasteStore(store);
    return false;
  }
  store.feedback[key] = {
    ...snap,
    status: "liked",
    updatedAt: Date.now(),
  };
  writeTasteStore(store);
  return true;
}

export function toggleTitleDislike(snap: TasteMetadataSnapshot): boolean {
  const store = {
    feedback: { ...readTasteStore().feedback },
    views: [...readTasteStore().views],
    metadata: { ...readTasteStore().metadata },
  };
  const key = itemKey(snap.id, snap.mediaType);
  const current = store.feedback[key]?.status;
  upsertMetadata(store, snap);
  if (current === "disliked") {
    delete store.feedback[key];
    writeTasteStore(store);
    return false;
  }
  store.feedback[key] = {
    ...snap,
    status: "disliked",
    updatedAt: Date.now(),
  };
  writeTasteStore(store);
  return true;
}

export function clearTasteHistory(): void {
  writeTasteStore(emptyStore());
}

export function useTitleFeedback(
  id: string,
  mediaType: MediaKind = "movie",
): "liked" | "disliked" | null {
  const [status, setStatus] = useState<"liked" | "disliked" | null>(null);
  useEffect(() => {
    if (typeof window === "undefined") return;
    setStatus(getTitleFeedback(id, mediaType));
    const sync = () => setStatus(getTitleFeedback(id, mediaType));
    window.addEventListener("meow:taste", sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener("meow:taste", sync);
      window.removeEventListener("storage", sync);
    };
  }, [id, mediaType]);
  return status;
}

function recencyDecay(timestampMs: number, nowMs: number): number {
  if (!timestampMs || timestampMs <= 0) return 0.7;
  const ageDays = Math.max(0, (nowMs - timestampMs) / 86_400_000);
  return Math.pow(0.5, ageDays / HALF_LIFE_DAYS);
}

function eraBucket(year?: number): string | null {
  if (!year || year < 1900) return null;
  if (year >= 2020) return "2020s";
  if (year >= 2010) return "2010s";
  if (year >= 2000) return "2000s";
  if (year >= 1990) return "1990s";
  return "classic";
}

function addWeight(map: Record<string, number>, key: string, delta: number): void {
  if (!key) return;
  map[key] = (map[key] ?? 0) + delta;
}

function normalizePositiveMap(map: Record<string, number>): Record<string, number> {
  const entries = Object.entries(map).filter(([, v]) => v > 0.05);
  if (!entries.length) return {};
  const max = Math.max(...entries.map(([, v]) => v));
  if (max <= 0) return {};
  const out: Record<string, number> = {};
  for (const [k, v] of entries) {
    out[k] = Number((v / max).toFixed(4));
  }
  return out;
}

/**
 * Builds a complete UserTasteProfile from:
 * - explicit likes/dislikes
 * - watch progress + completion + TV episode binge depth
 * - watchlist
 * - recent title views/clicks
 */
export function buildUserTasteProfile(nowMs = Date.now()): UserTasteProfile {
  const store = readTasteStore();
  const progressEntries = getAllWatchProgress();
  const watchlistEntries = getWatchlist();
  const episodeCounts = getWatchedEpisodeCounts();

  const genreRaw: Record<string, number> = {};
  const movieGenreRaw: Record<string, number> = {};
  const tvGenreRaw: Record<string, number> = {};
  const languageRaw: Record<string, number> = {};
  const eraRaw: Record<string, number> = {};
  const keywordRaw: Record<string, number> = {};
  const personRaw: Record<string, number> = {};

  const seenKeys = new Set<string>();
  const completedKeys = new Set<string>();
  const inProgressKeys = new Set<string>();
  const dislikedKeys = new Set<string>();
  const likedKeys = new Set<string>();

  const seedMap = new Map<
    string,
    {
      id: string;
      mediaType: MediaKind;
      title: string;
      genres: string[];
      language?: string;
      year?: number;
      weight: number;
    }
  >();

  let movieWeightSum = 0;
  let tvWeightSum = 0;
  let signalCount = 0;

  const resolveMeta = (id: string, mediaType: MediaKind): TasteMetadataSnapshot | null => {
    const key = itemKey(id, mediaType);
    const snap = store.metadata[key] ?? store.feedback[key];
    const catalog = getMovie(id, mediaType);
    if (snap && catalog) {
      return {
        ...snap,
        title: snap.title || catalog.title,
        genres: snap.genres.length ? snap.genres : catalog.genres.map(normalizeGenreName),
        language: snap.language || normalizeLanguageCode(catalog.language),
        year: snap.year || catalog.year,
        rating: snap.rating || catalog.rating,
        director: snap.director || (catalog.director !== "—" ? catalog.director : undefined),
      };
    }
    if (snap) return snap;
    if (catalog) return toTasteSnapshot(catalog, mediaType);
    return null;
  };

  const applySignal = (meta: TasteMetadataSnapshot, weight: number, registerSeed = true) => {
    const key = itemKey(meta.id, meta.mediaType);
    if (weight > 0) {
      signalCount++;
      if (meta.mediaType === "tv") tvWeightSum += weight;
      else movieWeightSum += weight;
    }
    for (const g of meta.genres) {
      const norm = normalizeGenreName(g);
      addWeight(genreRaw, norm, weight);
      if (meta.mediaType === "tv") addWeight(tvGenreRaw, norm, weight);
      else addWeight(movieGenreRaw, norm, weight);
    }
    if (meta.language) {
      addWeight(languageRaw, normalizeLanguageCode(meta.language), weight);
    }
    const era = eraBucket(meta.year);
    if (era) addWeight(eraRaw, era, weight * 0.7);
    for (const kw of meta.keywords ?? []) {
      addWeight(keywordRaw, kw.toLowerCase(), weight * 0.85);
    }
    if (meta.director) {
      addWeight(personRaw, meta.director.toLowerCase(), weight * 1.1);
    }
    for (const actor of meta.castNames ?? []) {
      addWeight(personRaw, actor.toLowerCase(), weight * 0.65);
    }
    if (registerSeed && weight > 0 && meta.title) {
      const prev = seedMap.get(key);
      seedMap.set(key, {
        id: meta.id,
        mediaType: meta.mediaType,
        title: meta.title,
        genres: meta.genres,
        language: meta.language,
        year: meta.year,
        weight: (prev?.weight ?? 0) + weight,
      });
    }
  };

  // 1. Watch progress (completion + TV binge depth + recency decay)
  for (const p of progressEntries) {
    const key = itemKey(p.movieId, p.mediaType);
    seenKeys.add(key);
    if (p.progress >= 0.85) completedKeys.add(key);
    else if (p.progress > 0.01) inProgressKeys.add(key);

    const meta = resolveMeta(p.movieId, p.mediaType);
    if (!meta) continue;

    const progressStrength = p.progress >= 0.85 ? 2.6 : p.progress >= 0.35 ? 1.8 : 0.9;
    const epCount = p.mediaType === "tv" ? (episodeCounts[p.movieId] ?? 0) : 0;
    const bingeBoost = p.mediaType === "tv" ? 1 + Math.min(1.5, epCount * 0.15) : 1;
    const w = progressStrength * bingeBoost * recencyDecay(p.updatedAt, nowMs);
    applySignal(meta, w);
  }

  // 2. Watchlist intent
  for (const wl of watchlistEntries) {
    const key = itemKey(wl.id, wl.mediaType);
    seenKeys.add(key);
    const meta = resolveMeta(wl.id, wl.mediaType);
    if (!meta) continue;
    applySignal(meta, 2.0);
  }

  // 3. Explicit Likes & Dislikes
  for (const fb of Object.values(store.feedback)) {
    const key = itemKey(fb.id, fb.mediaType);
    seenKeys.add(key);
    const decay = recencyDecay(fb.updatedAt, nowMs);
    if (fb.status === "liked") {
      likedKeys.add(key);
      applySignal(fb, 3.2 * decay);
    } else if (fb.status === "disliked") {
      dislikedKeys.add(key);
      // Downweight features of disliked titles without creating a positive seed
      applySignal(fb, -1.4 * decay, false);
    }
  }

  // 4. Recent clicks / detail views
  for (const view of store.views) {
    const meta = resolveMeta(view.id, view.mediaType) ?? view;
    const decay = recencyDecay(view.viewedAt, nowMs);
    const repeatBoost = 1 + Math.min(0.6, (view.viewCount - 1) * 0.2);
    applySignal(meta, 0.75 * repeatBoost * decay);
  }

  const genreWeights = normalizePositiveMap(genreRaw);
  const movieGenreWeights = normalizePositiveMap(movieGenreRaw);
  const tvGenreWeights = normalizePositiveMap(tvGenreRaw);
  const languageWeights = normalizePositiveMap(languageRaw);
  const eraWeights = normalizePositiveMap(eraRaw);
  const keywordWeights = normalizePositiveMap(keywordRaw);
  const personWeights = normalizePositiveMap(personRaw);

  const totalMedia = movieWeightSum + tvWeightSum;
  const movieRatio = totalMedia > 0 ? movieWeightSum / totalMedia : 0.55;
  const tvRatio = totalMedia > 0 ? tvWeightSum / totalMedia : 0.45;

  const topGenres = Object.entries(genreWeights)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([g]) => g);

  const topMovieGenres = Object.entries(movieGenreWeights)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([g]) => g);

  const topTvGenres = Object.entries(tvGenreWeights)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([g]) => g);

  const topLanguages = Object.entries(languageWeights)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([l]) => l);

  const topSeeds = [...seedMap.values()]
    .filter((s) => !dislikedKeys.has(itemKey(s.id, s.mediaType)))
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 6);

  return {
    genreWeights,
    movieGenreWeights,
    tvGenreWeights,
    languageWeights,
    eraWeights,
    keywordWeights,
    personWeights,
    movieRatio,
    tvRatio,
    seenKeys,
    completedKeys,
    inProgressKeys,
    dislikedKeys,
    likedKeys,
    topGenres,
    topMovieGenres,
    topTvGenres,
    topLanguages,
    topSeeds,
    signalCount,
  };
}

const EMPTY_TASTE_PROFILE: UserTasteProfile = {
  genreWeights: {},
  movieGenreWeights: {},
  tvGenreWeights: {},
  languageWeights: {},
  eraWeights: {},
  keywordWeights: {},
  personWeights: {},
  movieRatio: 0.5,
  tvRatio: 0.5,
  seenKeys: new Set(),
  completedKeys: new Set(),
  inProgressKeys: new Set(),
  dislikedKeys: new Set(),
  likedKeys: new Set(),
  topGenres: [],
  topMovieGenres: [],
  topTvGenres: [],
  topLanguages: [],
  topSeeds: [],
  signalCount: 0,
};

export function useUserTasteProfile(): UserTasteProfile {
  const [profile, setProfile] = useState<UserTasteProfile>(EMPTY_TASTE_PROFILE);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const sync = () => setProfile(buildUserTasteProfile());
    sync();
    window.addEventListener("meow:taste", sync);
    window.addEventListener("meow:progress", sync);
    window.addEventListener("meow:watchlist", sync);
    window.addEventListener("meow:watched-episodes", sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener("meow:taste", sync);
      window.removeEventListener("meow:progress", sync);
      window.removeEventListener("meow:watchlist", sync);
      window.removeEventListener("meow:watched-episodes", sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  return profile;
}
