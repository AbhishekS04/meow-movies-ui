import { CROSS_GENRE_AFFINITY, UNSCRIPTED_TV_GENRES, normalizeGenreName } from "@/lib/genres";
import { normalizeLanguageCode } from "./taste-profile";
import type {
  MediaKind,
  RecommendationCandidate,
  RecommendationSource,
  ScoredRecommendation,
  UserTasteProfile,
} from "./types";

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export function candidateKey(c: Pick<RecommendationCandidate, "id" | "mediaType">): string {
  return `${c.mediaType ?? "movie"}:${c.id}`;
}

/**
 * Bayesian IMDb-style weighted rating in [0, 1].
 * Prevents 2-vote 10.0-star obscure junk from outranking widely acclaimed titles.
 */
export function computeBayesianQuality(
  rating: number,
  voteCount: number | undefined,
  mediaType: MediaKind,
  popularity?: number,
): number {
  const r = Number.isFinite(rating) && rating > 0 ? rating : 6.0;
  const priorMean = mediaType === "tv" ? 6.9 : 6.6;
  const minVotes = mediaType === "tv" ? 60 : 120;

  let weighted: number;
  if (typeof voteCount === "number" && voteCount >= 0) {
    weighted =
      (voteCount / (voteCount + minVotes)) * r + (minVotes / (voteCount + minVotes)) * priorMean;
  } else {
    // Unknown voteCount (e.g. cached/local item): gently shrink toward priorMean
    weighted = 0.72 * r + 0.28 * priorMean;
  }

  const ratingNorm = Math.max(0, Math.min(1, (weighted - 4.2) / 4.8));
  const popBoost =
    typeof popularity === "number" && popularity > 0
      ? Math.min(0.12, Math.log10(popularity + 1) / 30)
      : 0;

  return Math.max(0, Math.min(1, ratingNorm * 0.88 + popBoost));
}

export interface EligibilityOptions {
  mediaTypeFilter?: MediaKind;
  profile?: UserTasteProfile | null;
  excludeCompleted?: boolean;
  excludeInProgress?: boolean;
  minVoteCount?: number;
  minRating?: number;
}

/**
 * Hard quality & relevance gate: removes unreleased titles, low-vote garbage,
 * missing artwork, self-references, disliked titles, and unscripted TV noise.
 */
export function isEligibleRecommendation(
  candidate: RecommendationCandidate,
  seed?: RecommendationCandidate | null,
  options: EligibilityOptions = {},
): boolean {
  if (!candidate.id) return false;
  if (!candidate.poster && !candidate.backdrop) return false;

  const cType: MediaKind = candidate.mediaType ?? "movie";
  const key = `${cType}:${candidate.id}`;

  if (seed && String(candidate.id) === String(seed.id) && cType === (seed.mediaType ?? "movie")) {
    return false;
  }

  if (options.mediaTypeFilter && cType !== options.mediaTypeFilter) {
    return false;
  }

  if (options.profile) {
    if (options.profile.dislikedKeys.has(key)) return false;
    if (options.excludeCompleted && options.profile.completedKeys.has(key)) return false;
    if (options.excludeInProgress && options.profile.inProgressKeys.has(key)) return false;
  }

  const isCollection = candidate.sources?.includes("collection") ?? false;
  const today = todayIso();
  const currentYear = Number(today.slice(0, 4));

  // Reject unreleased / future announcements
  if (candidate.releaseDate && candidate.releaseDate.length >= 10) {
    if (candidate.releaseDate > today) return false;
  } else if (candidate.year > currentYear) {
    return false;
  }

  if (!isCollection) {
    const minVotes = options.minVoteCount ?? (cType === "tv" ? 12 : 18);
    if (typeof candidate.voteCount === "number" && candidate.voteCount < minVotes) {
      return false;
    }
    const minRating = options.minRating ?? 4.6;
    if (candidate.rating > 0 && candidate.rating < minRating) {
      return false;
    }
  }

  // Keep scripted TV recommendations free of Talk/News/Reality/Soap unless the seed is unscripted
  if (cType === "tv" && seed?.mediaType === "tv") {
    const seedGenres = new Set((seed.genres ?? []).map(normalizeGenreName));
    const seedIsUnscripted = [...seedGenres].some((g) => UNSCRIPTED_TV_GENRES.has(g));
    if (!seedIsUnscripted && candidate.genres.length > 0) {
      const cGenres = candidate.genres.map(normalizeGenreName);
      const hasUnscripted = cGenres.some((g) => UNSCRIPTED_TV_GENRES.has(g));
      const hasScripted = cGenres.some((g) => !UNSCRIPTED_TV_GENRES.has(g));
      if (hasUnscripted && !hasScripted) return false;
      if (hasUnscripted && !cGenres.some((g) => seedGenres.has(g))) return false;
    }
  }

  return true;
}

function pairGenreAffinity(a: string, b: string): number {
  const na = normalizeGenreName(a).toLowerCase();
  const nb = normalizeGenreName(b).toLowerCase();
  if (na === nb) return 1.0;
  return CROSS_GENRE_AFFINITY[na]?.[nb] ?? CROSS_GENRE_AFFINITY[nb]?.[na] ?? 0;
}

/**
 * Weighted soft-Jaccard genre similarity in [-0.2, 1.0].
 * Returns -0.2 when both titles have genres and share zero direct or cross-genre affinity.
 */
export function computeGenreSimilarity(genresA: string[], genresB: string[]): number {
  if (!genresA.length || !genresB.length) return 0.35; // Neutral prior when metadata missing

  let sumA = 0;
  let maxPair = 0;
  for (const ga of genresA) {
    let best = 0;
    for (const gb of genresB) {
      const sim = pairGenreAffinity(ga, gb);
      if (sim > best) best = sim;
    }
    sumA += best;
    if (best > maxPair) maxPair = best;
  }

  let sumB = 0;
  for (const gb of genresB) {
    let best = 0;
    for (const ga of genresA) {
      const sim = pairGenreAffinity(ga, gb);
      if (sim > best) best = sim;
    }
    sumB += best;
  }

  if (maxPair === 0) return -0.2;
  return (sumA / genresA.length + sumB / genresB.length) / 2;
}

function computeOverlapRatio(a: string[], b: string[]): number | null {
  if (!a.length || !b.length) return null;
  const setA = new Set(a.map((x) => x.toLowerCase().trim()).filter(Boolean));
  const setB = new Set(b.map((x) => x.toLowerCase().trim()).filter(Boolean));
  if (!setA.size || !setB.size) return null;
  let shared = 0;
  for (const item of setA) {
    if (setB.has(item)) shared++;
  }
  const denom = Math.min(setA.size, setB.size);
  return denom > 0 ? shared / denom : 0;
}

function computeCastDirectorScore(
  seed: RecommendationCandidate,
  candidate: RecommendationCandidate,
): { score: number; sharedDirector: string | null; sharedActors: string[] } {
  let score = 0;
  let sharedDirector: string | null = null;
  const sharedActors: string[] = [];

  const seedDir = (seed.directorOrCreator || seed.director || "").trim();
  const candDir = (candidate.directorOrCreator || candidate.director || "").trim();
  if (
    seedDir &&
    candDir &&
    seedDir !== "—" &&
    candDir !== "—" &&
    seedDir.toLowerCase() === candDir.toLowerCase()
  ) {
    score += 0.65;
    sharedDirector = candDir;
  }

  const seedCastNames = (seed.castNames?.length ? seed.castNames : seed.cast.map((c) => c.name))
    .map((n) => n.trim())
    .filter(Boolean);
  const candCastNames = (
    candidate.castNames?.length ? candidate.castNames : candidate.cast.map((c) => c.name)
  )
    .map((n) => n.trim())
    .filter(Boolean);

  if (seedCastNames.length && candCastNames.length) {
    const seedLower = new Set(seedCastNames.map((n) => n.toLowerCase()));
    for (const actor of candCastNames) {
      if (seedLower.has(actor.toLowerCase())) {
        sharedActors.push(actor);
      }
    }
    if (sharedActors.length > 0) {
      score += Math.min(0.75, sharedActors.length * 0.28);
    }
  }

  return { score: Math.min(1, score), sharedDirector, sharedActors };
}

export function computeContentSimilarity(
  seed: RecommendationCandidate,
  candidate: RecommendationCandidate,
): {
  score: number;
  genreSim: number;
  sharedDirector: string | null;
  sharedActors: string[];
  sharedKeywords: number;
} {
  const genreSim = computeGenreSimilarity(seed.genres ?? [], candidate.genres ?? []);

  const kwOverlap = computeOverlapRatio(seed.keywords ?? [], candidate.keywords ?? []);
  const {
    score: peopleScore,
    sharedDirector,
    sharedActors,
  } = computeCastDirectorScore(seed, candidate);

  const seedLang = normalizeLanguageCode(seed.language);
  const candLang = normalizeLanguageCode(candidate.language);
  let langScore = 0.2;
  if (seedLang === candLang) {
    langScore = 1.0;
  } else if (seedLang !== "en" && candLang === "en") {
    langScore = 0.25;
  } else if (seedLang === "en" && candLang !== "en") {
    langScore = 0.1;
  }

  let eraScore = 0.5;
  if (seed.year > 1900 && candidate.year > 1900) {
    const diff = Math.abs(seed.year - candidate.year);
    eraScore = Math.exp(-diff / 18);
  }
  const mediaMatch = (seed.mediaType ?? "movie") === (candidate.mediaType ?? "movie") ? 1.0 : 0.72;

  // Dynamic normalization over available signals
  let weightedSum = genreSim * 0.42 + langScore * 0.14 + eraScore * mediaMatch * 0.12;
  let totalWeight = 0.42 + 0.14 + 0.12;

  if (kwOverlap !== null) {
    weightedSum += kwOverlap * 0.22;
    totalWeight += 0.22;
  }
  if (
    (seed.castNames?.length || seed.cast.length || seed.directorOrCreator || seed.director) &&
    (candidate.castNames?.length ||
      candidate.cast.length ||
      candidate.directorOrCreator ||
      candidate.director)
  ) {
    weightedSum += peopleScore * 0.18;
    totalWeight += 0.18;
  } else if (peopleScore > 0) {
    weightedSum += peopleScore * 0.18;
    totalWeight += 0.18;
  }

  let sharedKeywords = 0;
  if (kwOverlap !== null && seed.keywords && candidate.keywords) {
    const s = new Set(seed.keywords.map((k) => k.toLowerCase()));
    sharedKeywords = candidate.keywords.filter((k) => s.has(k.toLowerCase())).length;
  }

  const normalized = Math.max(-0.2, Math.min(1, weightedSum / totalWeight));
  return { score: normalized, genreSim, sharedDirector, sharedActors, sharedKeywords };
}

export function computeSourceConsensusScore(candidate: RecommendationCandidate): number {
  const sources = candidate.sources ?? [];
  const ranks = candidate.sourceRanks ?? {};
  if (!sources.length) return 0.25;

  let best = 0;
  for (const s of sources) {
    const rank = ranks[s] ?? 10;
    let val = 0.25;
    if (s === "collection") val = 0.96;
    else if (s === "tmdb_rec") val = 0.72 / (1 + 0.045 * rank);
    else if (s === "discover") val = 0.56 / (1 + 0.045 * rank);
    else if (s === "tmdb_similar") val = 0.46 / (1 + 0.06 * rank);
    else if (s === "catalog") val = 0.28;
    if (val > best) best = val;
  }

  const distinctTmdb = sources.filter(
    (s) => s === "tmdb_rec" || s === "tmdb_similar" || s === "discover",
  ).length;
  const consensusBonus = distinctTmdb >= 3 ? 0.24 : distinctTmdb === 2 ? 0.16 : 0;

  return Math.min(1.0, best + consensusBonus);
}

export function computeTasteAlignment(
  candidate: RecommendationCandidate,
  profile?: UserTasteProfile | null,
): number {
  if (!profile || profile.signalCount === 0) return 0.5;

  const cType = candidate.mediaType ?? "movie";
  const typeGenreMap =
    cType === "tv" && Object.keys(profile.tvGenreWeights).length > 0
      ? profile.tvGenreWeights
      : cType === "movie" && Object.keys(profile.movieGenreWeights).length > 0
        ? profile.movieGenreWeights
        : profile.genreWeights;

  // Genre alignment using cross-genre affinity
  let genreAlign = 0;
  if (candidate.genres.length > 0 && Object.keys(typeGenreMap).length > 0) {
    const scores = candidate.genres.map((cg) => {
      let best = 0;
      for (const [ug, uw] of Object.entries(typeGenreMap)) {
        const aff = pairGenreAffinity(cg, ug) * uw;
        if (aff > best) best = aff;
      }
      return best;
    });
    const topTwo = scores.sort((a, b) => b - a).slice(0, 2);
    genreAlign = topTwo.reduce((acc, x) => acc + x, 0) / topTwo.length;
  }

  // Language alignment
  const lang = normalizeLanguageCode(candidate.language);
  const langAlign =
    Object.keys(profile.languageWeights).length > 0
      ? (profile.languageWeights[lang] ?? (lang === "en" ? 0.28 : 0.05))
      : 0.5;

  // Keyword & person alignment
  let kwAlign = 0;
  if (candidate.keywords?.length && Object.keys(profile.keywordWeights).length > 0) {
    const matches = candidate.keywords.map((k) => profile.keywordWeights[k.toLowerCase()] ?? 0);
    kwAlign = Math.min(1, matches.reduce((a, b) => a + b, 0) / 2);
  }

  let personAlign = 0;
  if (Object.keys(profile.personWeights).length > 0) {
    const dir = (candidate.directorOrCreator || candidate.director || "").toLowerCase();
    if (dir && profile.personWeights[dir]) {
      personAlign = Math.max(personAlign, profile.personWeights[dir]);
    }
    const actors = candidate.castNames?.length
      ? candidate.castNames
      : candidate.cast.map((c) => c.name);
    for (const actor of actors) {
      const w = profile.personWeights[actor.toLowerCase()];
      if (w) personAlign = Math.max(personAlign, w * 0.8);
    }
  }

  const mediaAffinity = cType === "tv" ? profile.tvRatio : profile.movieRatio;

  const score =
    genreAlign * 0.52 +
    langAlign * 0.22 +
    kwAlign * 0.1 +
    personAlign * 0.08 +
    mediaAffinity * 0.08;

  return Math.max(0, Math.min(1, score));
}

function titleRoot(title: string): string {
  return title
    .toLowerCase()
    .replace(/[:\-–—].*$/, "")
    .replace(/\b(part|vol|volume|chapter|season|ii|iii|iv|v|\d+)\b/g, "")
    .replace(/[^a-z0-9\s]/g, "")
    .trim();
}

function pairDiversitySimilarity(a: RecommendationCandidate, b: RecommendationCandidate): number {
  if (a.collectionId && b.collectionId && a.collectionId === b.collectionId) {
    return 0.85;
  }
  const rootA = titleRoot(a.title);
  const rootB = titleRoot(b.title);
  const sameRoot = rootA.length >= 4 && rootA === rootB ? 0.65 : 0;
  const gSim = Math.max(0, computeGenreSimilarity(a.genres, b.genres));
  const sameLang =
    normalizeLanguageCode(a.language) === normalizeLanguageCode(b.language) ? 0.2 : 0;
  const sameType = a.mediaType === b.mediaType ? 0.15 : 0;
  return Math.min(1, Math.max(sameRoot, gSim * 0.65 + sameLang + sameType));
}

/**
 * Maximal Marginal Relevance (MMR) reranking: balances relevance score against
 * diversity so recommendations aren't 10 monotonous sequels or single-genre clones.
 */
export function selectDiverseWithMMR<T extends RecommendationCandidate & { score: number }>(
  ranked: T[],
  limit: number,
  lambda = 0.8,
): T[] {
  if (limit <= 0) return [];
  if (ranked.length <= 2) return ranked.slice(0, limit);

  const selected: T[] = [];
  const remaining = [...ranked];

  // Always pick highest-scoring #1
  const first = remaining.shift();
  if (first) selected.push(first);

  while (selected.length < limit && remaining.length > 0) {
    let bestIdx = 0;
    let bestMmr = -Infinity;

    for (let i = 0; i < remaining.length; i++) {
      const cand = remaining[i];
      let maxSim = 0;
      for (const s of selected) {
        const sim = pairDiversitySimilarity(cand, s);
        if (sim > maxSim) maxSim = sim;
      }
      // Keep collection items lightly grouped at top (cap penalty for first 2 collection entries)
      const mmr = lambda * cand.score - (1 - lambda) * maxSim;
      if (mmr > bestMmr) {
        bestMmr = mmr;
        bestIdx = i;
      }
    }

    const [picked] = remaining.splice(bestIdx, 1);
    if (picked) selected.push(picked);
  }

  return selected;
}

/**
 * Merges candidate lists from multiple retrieval channels (collection, TMDB recs,
 * TMDB similar, discover, local catalog) into a deduplicated pool with combined signals.
 */
export function mergeCandidatePools(
  ...pools: RecommendationCandidate[][]
): RecommendationCandidate[] {
  const map = new Map<string, RecommendationCandidate>();

  for (const pool of pools) {
    for (const item of pool) {
      const mediaType: MediaKind = item.mediaType ?? "movie";
      const key = `${mediaType}:${item.id}`;
      const existing = map.get(key);
      if (!existing) {
        map.set(key, {
          ...item,
          mediaType,
          genres: [...(item.genres ?? [])],
          sources: [...(item.sources ?? [])],
          sourceRanks: { ...(item.sourceRanks ?? {}) },
        });
        continue;
      }

      const mergedSources = new Set<RecommendationSource>([
        ...(existing.sources ?? []),
        ...(item.sources ?? []),
      ]);
      const mergedRanks: Partial<Record<RecommendationSource, number>> = {
        ...existing.sourceRanks,
      };
      for (const [s, rank] of Object.entries(item.sourceRanks ?? {}) as [
        RecommendationSource,
        number,
      ][]) {
        const prev = mergedRanks[s];
        if (prev === undefined || rank < prev) mergedRanks[s] = rank;
      }

      map.set(key, {
        ...existing,
        title: existing.title !== "Untitled" ? existing.title : item.title,
        description: existing.description || item.description,
        backdrop: existing.backdrop || item.backdrop,
        poster: existing.poster || item.poster,
        runtime: existing.runtime && existing.runtime !== "—" ? existing.runtime : item.runtime,
        rating: Math.max(existing.rating, item.rating),
        voteCount: existing.voteCount ?? item.voteCount,
        popularity: existing.popularity ?? item.popularity,
        releaseDate: existing.releaseDate || item.releaseDate,
        genres: existing.genres.length >= item.genres.length ? existing.genres : item.genres,
        keywords: existing.keywords?.length ? existing.keywords : item.keywords,
        castNames: existing.castNames?.length ? existing.castNames : item.castNames,
        castIds: existing.castIds?.length ? existing.castIds : item.castIds,
        cast: existing.cast.length ? existing.cast : item.cast,
        director: existing.director || item.director,
        directorOrCreator: existing.directorOrCreator || item.directorOrCreator,
        collectionId: existing.collectionId || item.collectionId,
        sources: [...mergedSources],
        sourceRanks: mergedRanks,
      });
    }
  }

  return [...map.values()];
}

function buildItemReason(
  seed: RecommendationCandidate,
  cand: RecommendationCandidate,
  details: {
    genreSim: number;
    sharedDirector: string | null;
    sharedActors: string[];
    sharedKeywords: number;
  },
): string {
  if (cand.sources?.includes("collection")) return "In this collection";
  if (details.sharedDirector) {
    return seed.mediaType === "tv"
      ? `Creator · ${details.sharedDirector}`
      : `Director · ${details.sharedDirector}`;
  }
  if (details.sharedActors.length > 0) {
    return `With ${details.sharedActors[0]}`;
  }

  const seedGenres = new Set(seed.genres.map((g) => normalizeGenreName(g).toLowerCase()));
  const overlapping = cand.genres.filter((g) =>
    seedGenres.has(normalizeGenreName(g).toLowerCase()),
  );
  if (overlapping.length >= 2) {
    return `${overlapping[0]} & ${overlapping[1]}`;
  }
  if (cand.sources?.includes("tmdb_rec") && (cand.sourceRanks?.tmdb_rec ?? 99) < 6) {
    return "Fans also loved";
  }
  if (overlapping.length === 1) {
    return `More ${overlapping[0]}`;
  }
  if (details.sharedKeywords > 0) return "Similar themes";
  return cand.mediaType === "tv" ? "Recommended series" : "Recommended film";
}

function buildTasteReason(cand: RecommendationCandidate, profile: UserTasteProfile): string {
  const cType = cand.mediaType ?? "movie";
  const genreMap = cType === "tv" ? profile.tvGenreWeights : profile.movieGenreWeights;
  const matchedGenres = cand.genres
    .filter(
      (g) =>
        (genreMap[normalizeGenreName(g)] ?? profile.genreWeights[normalizeGenreName(g)] ?? 0) >
        0.35,
    )
    .slice(0, 2);

  const dir = (cand.directorOrCreator || cand.director || "").trim();
  if (dir && dir !== "—" && (profile.personWeights[dir.toLowerCase()] ?? 0) > 0.3) {
    return `${cType === "tv" ? "From" : "Dir."} ${dir}`;
  }
  if (matchedGenres.length >= 2) return `Your ${matchedGenres[0]} & ${matchedGenres[1]} pick`;
  if (matchedGenres.length === 1) return `Matches your ${matchedGenres[0]} taste`;
  if (cand.rating >= 8.0) return "Critically acclaimed";
  return cType === "tv" ? "Binge-worthy pick" : "Picked for you";
}

export interface RankItemOptions {
  seed: RecommendationCandidate;
  candidates: RecommendationCandidate[];
  profile?: UserTasteProfile | null;
  limit?: number;
  mediaTypeFilter?: MediaKind;
  excludeCompleted?: boolean;
  excludeInProgress?: boolean;
  diversityLambda?: number;
}

/**
 * Ranks item-to-item recommendations for a Movie or TV Show using:
 * - Collection / franchise priority
 * - Multi-source TMDB consensus (recommendations + similar + discover)
 * - Content similarity (cross-genre affinity, keywords, cast/director, language, era)
 * - Bayesian quality weighting
 * - Optional user taste personalization
 * - MMR diversity reranking
 */
export function rankItemRecommendations({
  seed,
  candidates,
  profile = null,
  limit = 16,
  mediaTypeFilter,
  excludeCompleted = false,
  excludeInProgress = false,
  diversityLambda = 0.82,
}: RankItemOptions): ScoredRecommendation[] {
  const merged = mergeCandidatePools(candidates);
  const scored: ScoredRecommendation[] = [];

  for (const cand of merged) {
    if (
      !isEligibleRecommendation(cand, seed, {
        mediaTypeFilter,
        profile,
        excludeCompleted,
        excludeInProgress,
      })
    ) {
      continue;
    }

    const isCollection = cand.sources?.includes("collection") ?? false;
    const sourceScore = computeSourceConsensusScore(cand);
    const content = computeContentSimilarity(seed, cand);
    const qualityScore = computeBayesianQuality(
      cand.rating,
      cand.voteCount,
      cand.mediaType,
      cand.popularity,
    );
    const tasteScore = computeTasteAlignment(cand, profile);

    const hasPersonalTaste = Boolean(profile && profile.signalCount > 0);
    const composite = isCollection
      ? 0.92 + qualityScore * 0.08
      : hasPersonalTaste
        ? sourceScore * 0.34 +
          Math.max(0, content.score) * 0.32 +
          qualityScore * 0.18 +
          tasteScore * 0.16 +
          (content.genreSim < 0 ? -0.18 : 0)
        : sourceScore * 0.4 +
          Math.max(0, content.score) * 0.38 +
          qualityScore * 0.22 +
          (content.genreSim < 0 ? -0.18 : 0);

    scored.push({
      ...cand,
      score: Number(composite.toFixed(4)),
      reason: buildItemReason(seed, cand, content),
    });
  }

  scored.sort((a, b) => b.score - a.score);

  // Keep collection sequels/prequels cleanly ordered at the top, then apply MMR to the rest
  const collectionItems = scored
    .filter((s) => s.sources?.includes("collection"))
    .sort((a, b) => (a.year || 9999) - (b.year || 9999));
  const nonCollection = scored.filter((s) => !s.sources?.includes("collection"));

  const remainingSlots = Math.max(0, limit - collectionItems.length);
  const diversifiedRest = selectDiverseWithMMR(nonCollection, remainingSlots, diversityLambda);

  return [...collectionItems.slice(0, limit), ...diversifiedRest].slice(0, limit);
}

export interface RankPersonalizedOptions {
  candidates: RecommendationCandidate[];
  profile: UserTasteProfile;
  limit?: number;
  mediaTypeFilter?: MediaKind;
  excludeSeen?: boolean;
  diversityLambda?: number;
}

/**
 * Ranks personalized "For You" recommendations across a candidate pool
 * using the user's weighted taste profile, Bayesian quality, and MMR diversity.
 */
export function rankPersonalizedFeed({
  candidates,
  profile,
  limit = 16,
  mediaTypeFilter,
  excludeSeen = true,
  diversityLambda = 0.74,
}: RankPersonalizedOptions): ScoredRecommendation[] {
  const merged = mergeCandidatePools(candidates);
  const scored: ScoredRecommendation[] = [];

  for (const cand of merged) {
    if (
      !isEligibleRecommendation(cand, null, {
        mediaTypeFilter,
        profile,
        excludeCompleted: excludeSeen,
        excludeInProgress: excludeSeen,
      })
    ) {
      continue;
    }

    const tasteScore = computeTasteAlignment(cand, profile);
    const qualityScore = computeBayesianQuality(
      cand.rating,
      cand.voteCount,
      cand.mediaType,
      cand.popularity,
    );
    const sourceScore = computeSourceConsensusScore(cand);

    // Cold-start gracefully emphasizes Bayesian quality & broad discovery
    const hasTaste = profile.signalCount > 0;
    const composite = hasTaste
      ? tasteScore * 0.56 + qualityScore * 0.3 + sourceScore * 0.14
      : qualityScore * 0.65 + sourceScore * 0.35;

    scored.push({
      ...cand,
      score: Number(composite.toFixed(4)),
      reason: hasTaste
        ? buildTasteReason(cand, profile)
        : cand.mediaType === "tv"
          ? "Top-rated series"
          : "Critically acclaimed",
    });
  }

  scored.sort((a, b) => b.score - a.score);
  return selectDiverseWithMMR(scored, limit, diversityLambda);
}
