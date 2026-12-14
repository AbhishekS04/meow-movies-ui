import { MOVIES, type Movie } from "@/data/movies";
import { detailCache, singleFlight } from "@/lib/app-cache";
import { tmdb } from "@/lib/tmdb";
import { isTmdbAvailable } from "@/lib/tmdb-health";
import { genreIdsToNames, genreNamesToIds, normalizeGenreName } from "@/lib/genres";
import { apiFetch, hasConfiguredBackend } from "@/lib/backend";
import { mergeCandidatePools, rankItemRecommendations, rankPersonalizedFeed } from "./engine";
import { normalizeLanguageCode } from "./taste-profile";
import type {
  MediaKind,
  RecommendationCandidate,
  RecommendationRow,
  RecommendationSource,
  ScoredRecommendation,
  UserTasteProfile,
} from "./types";

const IMG_BASE = "https://image.tmdb.org/t/p";
const imgUrl = (path: string | null | undefined, size: string): string =>
  path ? `${IMG_BASE}/${size}${path}` : "";

type TmdbListRaw = {
  id: number;
  title?: string;
  name?: string;
  overview?: string;
  release_date?: string;
  first_air_date?: string;
  vote_average?: number;
  vote_count?: number;
  popularity?: number;
  adult?: boolean;
  backdrop_path?: string | null;
  poster_path?: string | null;
  genre_ids?: number[];
  original_language?: string;
  media_type?: string;
};

type TmdbDetailRaw = {
  id: number;
  title?: string;
  name?: string;
  overview?: string;
  release_date?: string;
  first_air_date?: string;
  runtime?: number;
  episode_run_time?: number[];
  vote_average?: number;
  vote_count?: number;
  popularity?: number;
  adult?: boolean;
  backdrop_path?: string | null;
  poster_path?: string | null;
  genres?: { id: number; name: string }[];
  original_language?: string;
  belongs_to_collection?: { id: number; name: string } | null;
  created_by?: { id?: number; name: string }[];
  credits?: {
    cast?: { id?: number; name: string; character?: string; profile_path?: string | null }[];
    crew?: { name: string; job: string }[];
  };
  keywords?: {
    keywords?: { id: number; name: string }[];
    results?: { id: number; name: string }[];
  };
  recommendations?: { results?: TmdbListRaw[] };
  similar?: { results?: TmdbListRaw[] };
};

export type ItemRecommendationBundle = {
  seed: RecommendationCandidate;
  candidates: RecommendationCandidate[];
  collection?: { id: string; name: string; parts: ScoredRecommendation[] } | null;
};

export function mapTmdbListToCandidate(
  r: TmdbListRaw,
  fallbackType: MediaKind,
  source: RecommendationSource,
  rank = 0,
): RecommendationCandidate {
  const mediaType: MediaKind =
    r.media_type === "tv" ? "tv" : r.media_type === "movie" ? "movie" : fallbackType;
  const releaseDate = (r.release_date || r.first_air_date || "").slice(0, 10);
  const year = parseInt(releaseDate.slice(0, 4), 10) || 0;
  const genres = genreIdsToNames(r.genre_ids).map(normalizeGenreName);

  return {
    id: String(r.id),
    title: r.title || r.name || "Untitled",
    year,
    runtime: mediaType === "tv" ? "45m" : "—",
    rating: Math.round((r.vote_average ?? 0) * 10) / 10,
    maturity: r.adult ? "R" : mediaType === "tv" ? "TV-14" : "PG-13",
    genres,
    description: r.overview || "",
    backdrop: imgUrl(r.backdrop_path || r.poster_path, "w1280"),
    poster: imgUrl(r.poster_path || r.backdrop_path, "w500"),
    cast: [],
    director: "",
    language: normalizeLanguageCode(r.original_language || "en"),
    country: "",
    studio: "",
    mediaType,
    voteCount: r.vote_count,
    popularity: r.popularity,
    releaseDate,
    genreIds: r.genre_ids,
    sources: [source],
    sourceRanks: { [source]: rank },
  };
}

export function movieToCandidate(
  m: Movie,
  source: RecommendationSource = "catalog",
  rank = 0,
): RecommendationCandidate {
  const mediaType: MediaKind = m.mediaType === "tv" ? "tv" : "movie";
  return {
    ...m,
    mediaType,
    genres: (m.genres ?? []).map(normalizeGenreName),
    language: normalizeLanguageCode(m.language),
    castIds: m.cast.map((c) => c.id).filter((id): id is number => typeof id === "number"),
    castNames: m.cast.map((c) => c.name).filter(Boolean),
    directorOrCreator: m.director && m.director !== "—" ? m.director : undefined,
    sources: [source],
    sourceRanks: { [source]: rank },
  };
}

function mapDetailToSeed(d: TmdbDetailRaw, mediaType: MediaKind): RecommendationCandidate {
  const releaseDate = (d.release_date || d.first_air_date || "").slice(0, 10);
  const year = parseInt(releaseDate.slice(0, 4), 10) || 0;
  const runtimeMins = mediaType === "tv" ? (d.episode_run_time?.[0] ?? 45) : (d.runtime ?? 0);
  const runtime = runtimeMins > 0 ? `${Math.floor(runtimeMins / 60)}h ${runtimeMins % 60}m` : "—";
  const genres = (d.genres ?? []).map((g) => normalizeGenreName(g.name));
  const kwList = d.keywords?.keywords ?? d.keywords?.results ?? [];
  const castRaw = (d.credits?.cast ?? []).slice(0, 10);
  const directorOrCreator =
    mediaType === "tv"
      ? (d.created_by ?? [])
          .map((c) => c.name)
          .slice(0, 2)
          .join(", ")
      : (d.credits?.crew ?? []).find((c) => c.job === "Director")?.name || "";

  return {
    id: String(d.id),
    title: d.title || d.name || "Untitled",
    year,
    runtime,
    rating: Math.round((d.vote_average ?? 0) * 10) / 10,
    maturity: d.adult ? "R" : mediaType === "tv" ? "TV-14" : "PG-13",
    genres,
    description: d.overview || "",
    backdrop: imgUrl(d.backdrop_path || d.poster_path, "w1280"),
    poster: imgUrl(d.poster_path || d.backdrop_path, "w500"),
    cast: castRaw.map((c) => ({
      id: c.id,
      name: c.name,
      role: c.character || "—",
      photo: c.profile_path ? imgUrl(c.profile_path, "w185") : "",
    })),
    director: directorOrCreator || "—",
    language: normalizeLanguageCode(d.original_language || "en"),
    country: "",
    studio: "",
    mediaType,
    voteCount: d.vote_count,
    popularity: d.popularity,
    releaseDate,
    keywords: kwList.map((k) => k.name).filter(Boolean),
    keywordIds: kwList.map((k) => k.id),
    castIds: castRaw.map((c) => c.id).filter((id): id is number => typeof id === "number"),
    castNames: castRaw.map((c) => c.name).filter(Boolean),
    directorOrCreator: directorOrCreator || undefined,
    collectionId: d.belongs_to_collection?.id ? String(d.belongs_to_collection.id) : undefined,
  };
}

/**
 * Fetches targeted TMDB /discover/{movie|tv} candidates when /recommendations & /similar
 * are sparse or for personalized taste-based discovery.
 */
export async function fetchDiscoverCandidates(opts: {
  mediaType: MediaKind;
  genres?: string[];
  genreIds?: number[];
  language?: string;
  sortBy?: string;
  minVotes?: number;
  page?: number;
}): Promise<RecommendationCandidate[]> {
  if (!isTmdbAvailable()) return [];
  const today = new Date().toISOString().slice(0, 10);
  const genreIds = opts.genreIds?.length
    ? opts.genreIds
    : opts.genres?.length
      ? genreNamesToIds(opts.genres, opts.mediaType)
      : [];

  const params: Record<string, string | number> = {
    sort_by: opts.sortBy || "vote_average.desc",
    "vote_count.gte": opts.minVotes ?? (opts.mediaType === "tv" ? 40 : 100),
    include_adult: "false",
    page: opts.page ?? 1,
  };
  if (opts.mediaType === "tv") {
    params["first_air_date.lte"] = today;
  } else {
    params["primary_release_date.lte"] = today;
  }
  if (genreIds.length > 0) {
    // Use OR (|) when 2+ genres so we get rich high-quality results rather than empty intersections
    params.with_genres = genreIds.slice(0, 2).join(genreIds.length > 1 ? "|" : ",");
  }
  if (opts.language && opts.language !== "en") {
    params.with_original_language = opts.language;
  }

  try {
    const res = await tmdb<{ results?: TmdbListRaw[] }>(`/discover/${opts.mediaType}`, params);
    return (res.results ?? [])
      .filter((r) => r.poster_path || r.backdrop_path)
      .map((r, idx) => mapTmdbListToCandidate(r, opts.mediaType, "discover", idx));
  } catch {
    return [];
  }
}

/**
 * Builds an enriched candidate pool for a specific Movie or TV Show from:
 * 1. TMDB detail (`recommendations`, `similar`, `keywords`, `credits`, `belongs_to_collection`)
 * 2. Targeted `/discover/{movie|tv}` by genre + language when pool is small or to enrich quality
 * 3. Matching-type local `MOVIES` catalog items
 */
export async function fetchItemRecommendationBundle(
  id: string,
  mediaType: MediaKind,
): Promise<ItemRecommendationBundle | null> {
  if (!id || !/^\d+$/.test(id)) return null;
  const cacheKey = `rec-bundle:v2:${mediaType}:${id}`;
  const cached = detailCache.get(cacheKey)?.data as ItemRecommendationBundle | undefined;
  if (cached) return cached;

  return singleFlight(cacheKey, async () => {
    const again = detailCache.get(cacheKey)?.data as ItemRecommendationBundle | undefined;
    if (again) return again;

    if (!isTmdbAvailable()) {
      const localSeed = MOVIES.find((m) => m.id === id && (m.mediaType ?? "movie") === mediaType);
      if (!localSeed) return null;
      const seed = movieToCandidate(localSeed, "catalog", 0);
      const rawLocalPool = MOVIES.filter(
        (m) => m.id !== id && (m.mediaType ?? "movie") === mediaType,
      ).map((m, idx) => movieToCandidate(m, "catalog", idx));
      const localPool = rankItemRecommendations({
        seed,
        candidates: rawLocalPool,
        limit: 40,
        mediaTypeFilter: mediaType,
      });
      return { seed, candidates: localPool, collection: null };
    }

    try {
      const d = await tmdb<TmdbDetailRaw>(`/${mediaType}/${id}`, {
        append_to_response: "credits,recommendations,similar,keywords",
      });
      const seed = mapDetailToSeed(d, mediaType);

      const recPool = (d.recommendations?.results ?? [])
        .filter((r) => r.poster_path || r.backdrop_path)
        .map((r, idx) => mapTmdbListToCandidate(r, mediaType, "tmdb_rec", idx));

      const simPool = (d.similar?.results ?? [])
        .filter((r) => r.poster_path || r.backdrop_path)
        .map((r, idx) => mapTmdbListToCandidate(r, mediaType, "tmdb_similar", idx));

      let collection: ItemRecommendationBundle["collection"] = null;
      let colPool: RecommendationCandidate[] = [];
      if (mediaType === "movie" && d.belongs_to_collection?.id) {
        try {
          const col = await tmdb<{
            id: number;
            name: string;
            parts?: TmdbListRaw[];
          }>(`/collection/${d.belongs_to_collection.id}`);
          colPool = (col.parts ?? [])
            .filter((p) => (p.poster_path || p.backdrop_path) && String(p.id) !== seed.id)
            .map((p, idx) => ({
              ...mapTmdbListToCandidate(p, "movie", "collection", idx),
              collectionId: String(col.id),
            }));
          if (colPool.length > 0) {
            const parts = rankItemRecommendations({
              seed,
              candidates: colPool,
              limit: 20,
              mediaTypeFilter: "movie",
            });
            collection = { id: String(col.id), name: col.name, parts };
          }
        } catch {
          // non-fatal
        }
      }

      // Enrich with targeted /discover if TMDB recs+similar are sparse or regional
      const mergedInitial = mergeCandidatePools(colPool, recPool, simPool);
      let discoverPool: RecommendationCandidate[] = [];
      if (mergedInitial.length < 18 || seed.language !== "en") {
        discoverPool = await fetchDiscoverCandidates({
          mediaType,
          genres: seed.genres.slice(0, 2),
          language: seed.language !== "en" ? seed.language : undefined,
          sortBy: "vote_average.desc",
          minVotes: mediaType === "tv" ? 25 : 60,
        });
      }

      const rawLocalPool = MOVIES.filter(
        (m) => m.id !== id && (m.mediaType ?? "movie") === mediaType,
      ).map((m, idx) => movieToCandidate(m, "catalog", idx));

      // Pre-rank & cap local catalog slice to top 40 relevant items so JSON response stays lean (<40 KB vs 500+ KB)
      const topLocalPool = rankItemRecommendations({
        seed,
        candidates: rawLocalPool,
        limit: 40,
        mediaTypeFilter: mediaType,
      });

      const candidates = mergeCandidatePools(colPool, recPool, simPool, discoverPool, topLocalPool);
      const bundle: ItemRecommendationBundle = { seed, candidates, collection };
      detailCache.set(cacheKey, bundle);
      return bundle;
    } catch {
      const localSeed = MOVIES.find((m) => m.id === id && (m.mediaType ?? "movie") === mediaType);
      if (!localSeed) return null;
      const seed = movieToCandidate(localSeed, "catalog", 0);
      const rawLocalPool = MOVIES.filter(
        (m) => m.id !== id && (m.mediaType ?? "movie") === mediaType,
      ).map((m, idx) => movieToCandidate(m, "catalog", idx));
      const localPool = rankItemRecommendations({
        seed,
        candidates: rawLocalPool,
        limit: 40,
        mediaTypeFilter: mediaType,
      });
      return { seed, candidates: localPool, collection: null };
    }
  });
}

/**
 * High-level API for pages & loaders: fetches multi-source candidates (via /api/recommendations
 * in browser or directly on server, falling back cleanly to TMDB/local catalog) and ranks them
 * using the hybrid engine + optional UserTasteProfile.
 */
export async function getItemRecommendations(opts: {
  id: string;
  mediaType: MediaKind;
  profile?: UserTasteProfile | null;
  limit?: number;
  strictMediaType?: boolean;
  excludeCompleted?: boolean;
}): Promise<{
  items: ScoredRecommendation[];
  collection: ItemRecommendationBundle["collection"];
}> {
  const {
    id,
    mediaType,
    profile = null,
    limit = 16,
    strictMediaType = true,
    excludeCompleted = false,
  } = opts;

  let bundle: ItemRecommendationBundle | null = null;
  if (typeof window !== "undefined" || hasConfiguredBackend()) {
    try {
      const path = `/api/recommendations?id=${encodeURIComponent(id)}&type=${mediaType}`;
      const res =
        typeof window !== "undefined"
          ? await fetch(path, {
              signal: AbortSignal.timeout(7_000),
              headers: { accept: "application/json" },
            })
          : await apiFetch(path, {
              signal: AbortSignal.timeout(7_000),
              headers: { accept: "application/json" },
            });
      if (res.ok) {
        const raw = (await res.json()) as Partial<ItemRecommendationBundle> | null;
        if (raw && raw.seed && Array.isArray(raw.candidates)) {
          bundle = raw as ItemRecommendationBundle;
        }
      }
    } catch {
      // Fallback to direct TMDB / local catalog below
    }
  }

  if (!bundle) {
    bundle = await fetchItemRecommendationBundle(id, mediaType);
  }
  if (!bundle) return { items: [], collection: null };

  const items = rankItemRecommendations({
    seed: bundle.seed,
    candidates: bundle.candidates,
    profile,
    limit,
    mediaTypeFilter: strictMediaType ? mediaType : undefined,
    excludeCompleted,
  });

  return { items, collection: bundle.collection ?? null };
}

/**
 * Generates personalized Home & Profile recommendation rows for both Movies and TV Shows
 * based on the user's real taste profile (watch history, TV binge depth, watchlist, likes/dislikes).
 */
const personalizedRowsCache = new Map<string, { at: number; rows: RecommendationRow[] }>();

export async function loadPersonalizedRows(
  profile: UserTasteProfile,
): Promise<RecommendationRow[]> {
  const cacheSig = `${profile.signalCount}|${profile.topMovieGenres.slice(0, 3).join(",")}|${profile.topTvGenres.slice(0, 3).join(",")}|${profile.topLanguages[0] ?? ""}|${profile.topSeeds
    .slice(0, 2)
    .map((s) => `${s.mediaType}:${s.id}`)
    .join(",")}`;
  const cached = personalizedRowsCache.get(cacheSig);
  if (cached && Date.now() - cached.at < 30_000) {
    return cached.rows;
  }

  return singleFlight(`rec-rows:${cacheSig}`, async () => {
    const rows: RecommendationRow[] = [];

    // 1. Gather candidate pools concurrently from /api/recommendations (with direct TMDB fallback)
    const movieGenres = profile.topMovieGenres.length ? profile.topMovieGenres : profile.topGenres;
    const tvGenres = profile.topTvGenres.length ? profile.topTvGenres : profile.topGenres;
    const primaryLang = profile.topLanguages[0];

    const fetchDiscoverViaApiOrTmdb = async (
      mediaType: MediaKind,
      genres: string[],
      language?: string,
    ): Promise<RecommendationCandidate[]> => {
      const genreIds = genreNamesToIds(genres, mediaType);
      if (typeof window !== "undefined" || hasConfiguredBackend()) {
        try {
          const sp = new URLSearchParams({
            mode: "discover",
            type: mediaType,
          });
          if (genreIds.length) sp.set("genres", genreIds.slice(0, 2).join(","));
          if (language && language !== "en") sp.set("lang", language);
          const path = `/api/recommendations?${sp.toString()}`;
          const res =
            typeof window !== "undefined"
              ? await fetch(path, {
                  signal: AbortSignal.timeout(7_000),
                  headers: { accept: "application/json" },
                })
              : await apiFetch(path, {
                  signal: AbortSignal.timeout(7_000),
                  headers: { accept: "application/json" },
                });
          if (res.ok) {
            const data = (await res.json()) as { candidates?: RecommendationCandidate[] };
            if (data.candidates?.length) return data.candidates;
          }
        } catch {
          // fallback below
        }
      }
      return fetchDiscoverCandidates({
        mediaType,
        genreIds,
        language,
        sortBy: "vote_average.desc",
        minVotes: mediaType === "tv" ? 40 : 120,
      });
    };

    // Pick up to 1 top Movie seed and 1 top TV seed for "Because you watched X"
    const topMovieSeed = profile.topSeeds.find((s) => s.mediaType === "movie");
    const topTvSeed = profile.topSeeds.find((s) => s.mediaType === "tv");

    const [movieDiscover, tvDiscover, popularTvFallback, movieSeedRecs, tvSeedRecs] =
      await Promise.all([
        fetchDiscoverViaApiOrTmdb("movie", movieGenres, primaryLang),
        fetchDiscoverViaApiOrTmdb("tv", tvGenres, primaryLang),
        tvGenres.length === 0 && !primaryLang
          ? Promise.resolve([] as RecommendationCandidate[])
          : fetchDiscoverViaApiOrTmdb("tv", [], undefined),
        topMovieSeed
          ? getItemRecommendations({
              id: topMovieSeed.id,
              mediaType: "movie",
              profile,
              limit: 12,
              excludeCompleted: true,
            })
          : Promise.resolve({ items: [], collection: null }),
        topTvSeed
          ? getItemRecommendations({
              id: topTvSeed.id,
              mediaType: "tv",
              profile,
              limit: 12,
              excludeCompleted: true,
            })
          : Promise.resolve({ items: [], collection: null }),
      ]);

    const catalogCandidates = MOVIES.map((m, idx) => movieToCandidate(m, "catalog", idx));

    // Row 1: Unified "Recommended for You" (balanced across Movies + TV + seed picks)
    const unifiedPool = mergeCandidatePools(
      movieDiscover,
      tvDiscover,
      popularTvFallback,
      movieSeedRecs.items,
      tvSeedRecs.items,
      catalogCandidates,
    );
    const forYou = rankPersonalizedFeed({
      candidates: unifiedPool,
      profile,
      limit: 14,
      excludeSeen: true,
    });

    if (forYou.length > 0) {
      rows.push({
        id: "for-you",
        title: "Recommended for You",
        kicker: profile.signalCount > 0 ? "TAILORED TO YOUR TASTE" : "CRITICALLY ACCLAIMED",
        mediaType: "mixed",
        items: forYou,
      });
    }

    // Row 2: Dedicated TV Show Recommendations ("Series Picked for You")
    const tvPool = mergeCandidatePools(
      tvDiscover,
      popularTvFallback,
      tvSeedRecs.items,
      catalogCandidates.filter((c) => c.mediaType === "tv"),
    );
    const tvForYou = rankPersonalizedFeed({
      candidates: tvPool,
      profile,
      limit: 14,
      mediaTypeFilter: "tv",
      excludeSeen: true,
    });

    if (tvForYou.length > 0) {
      rows.push({
        id: "tv-for-you",
        title: "Series Picked for You",
        kicker:
          tvGenres.length > 0
            ? `BINGE · ${tvGenres.slice(0, 2).join(" & ").toUpperCase()}`
            : "BINGE-WORTHY SERIES",
        mediaType: "tv",
        items: tvForYou,
      });
    }

    // Row 3: Contextual "Because you watched <Top Seed>" (prefer whichever seed is stronger)
    const primarySeed =
      topTvSeed && (!topMovieSeed || topTvSeed.weight >= topMovieSeed.weight)
        ? { seed: topTvSeed, recs: tvSeedRecs.items, mediaType: "tv" as const }
        : topMovieSeed
          ? { seed: topMovieSeed, recs: movieSeedRecs.items, mediaType: "movie" as const }
          : null;

    if (primarySeed && primarySeed.recs.length >= 4) {
      rows.push({
        id: `because-${primarySeed.mediaType}-${primarySeed.seed.id}`,
        title: `Because you watched ${primarySeed.seed.title}`,
        kicker: primarySeed.mediaType === "tv" ? "SIMILAR SERIES" : "SIMILAR FILMS",
        mediaType: primarySeed.mediaType,
        items: primarySeed.recs.slice(0, 12),
      });
    }

    if (personalizedRowsCache.size >= 16) {
      const oldest = personalizedRowsCache.keys().next().value;
      if (oldest !== undefined) personalizedRowsCache.delete(oldest);
    }
    personalizedRowsCache.set(cacheSig, { at: Date.now(), rows });
    return rows;
  });
}
