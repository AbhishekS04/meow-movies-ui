import type { Movie } from "@/data/movies";

export type MediaKind = "movie" | "tv";

export type RecommendationSource =
  | "collection"
  | "tmdb_rec"
  | "tmdb_similar"
  | "discover"
  | "catalog";

export interface RecommendationCandidate extends Movie {
  mediaType: MediaKind;
  voteCount?: number;
  popularity?: number;
  releaseDate?: string;
  genreIds?: number[];
  keywords?: string[];
  keywordIds?: number[];
  castIds?: number[];
  castNames?: string[];
  directorOrCreator?: string;
  collectionId?: string;
  sources?: RecommendationSource[];
  sourceRanks?: Partial<Record<RecommendationSource, number>>;
}

export interface ScoredRecommendation extends RecommendationCandidate {
  score: number;
  reason: string;
}

export interface TasteMetadataSnapshot {
  id: string;
  mediaType: MediaKind;
  title: string;
  genres: string[];
  language?: string;
  year?: number;
  rating?: number;
  poster?: string;
  backdrop?: string;
  keywords?: string[];
  castIds?: number[];
  castNames?: string[];
  director?: string;
}

export interface TasteFeedbackEntry extends TasteMetadataSnapshot {
  status: "liked" | "disliked";
  updatedAt: number;
}

export interface TasteViewEntry extends TasteMetadataSnapshot {
  viewedAt: number;
  viewCount: number;
}

export interface UserTasteProfile {
  genreWeights: Record<string, number>;
  movieGenreWeights: Record<string, number>;
  tvGenreWeights: Record<string, number>;
  languageWeights: Record<string, number>;
  eraWeights: Record<string, number>;
  keywordWeights: Record<string, number>;
  personWeights: Record<string, number>;
  movieRatio: number;
  tvRatio: number;
  seenKeys: Set<string>;
  completedKeys: Set<string>;
  inProgressKeys: Set<string>;
  dislikedKeys: Set<string>;
  likedKeys: Set<string>;
  topGenres: string[];
  topMovieGenres: string[];
  topTvGenres: string[];
  topLanguages: string[];
  topSeeds: {
    id: string;
    mediaType: MediaKind;
    title: string;
    genres: string[];
    language?: string;
    year?: number;
    weight: number;
  }[];
  signalCount: number;
}

export interface RecommendationRow {
  id: string;
  title: string;
  kicker: string;
  mediaType: MediaKind | "mixed";
  items: ScoredRecommendation[];
}
