import { getMovie, fetchMovieDetails, fetchTvShowDetails, type Movie } from "@/data/movies";
import type { InProgressItem } from "@/lib/watchProgress";
import type { WatchlistItem } from "@/lib/watchlist";

export type InProgressMovie = Movie & {
  progress: number;
  lastSeason?: number;
  lastEpisode?: number;
};

/**
 * Concurrently resolves a list of in-progress movies/shows without sequential waterfalls.
 * Immediately uses synchronous in-memory cache when available, then executes any
 * necessary remote fetches in parallel batches.
 */
export async function resolveInProgressConcurrently(
  entries: InProgressItem[],
  signal?: { cancelled: boolean },
): Promise<InProgressMovie[]> {
  if (!entries.length) return [];

  // Helper to fetch a single entry
  async function resolveSingle(item: InProgressItem): Promise<InProgressMovie | null> {
    if (signal?.cancelled) return null;

    let m: Movie | null | undefined = getMovie(item.movieId, item.mediaType);

    if (!m) {
      m =
        item.mediaType === "tv"
          ? await fetchTvShowDetails(item.movieId)
          : await fetchMovieDetails(item.movieId);
    }

    if (!m || signal?.cancelled) return null;

    return {
      ...m,
      mediaType: m.mediaType || item.mediaType,
      progress: item.progress,
      lastSeason: item.lastSeason ?? m.lastSeason,
      lastEpisode: item.lastEpisode ?? m.lastEpisode,
    };
  }

  // Execute concurrently
  const settled = await Promise.allSettled(entries.map((item) => resolveSingle(item)));

  const results: InProgressMovie[] = [];
  for (const res of settled) {
    if (res.status === "fulfilled" && res.value) {
      results.push(res.value);
    }
  }

  return results;
}

/**
 * Concurrently resolves a list of watchlist items without sequential waterfalls.
 */
export async function resolveWatchlistConcurrently(
  items: WatchlistItem[],
  signal?: { cancelled: boolean },
): Promise<Movie[]> {
  if (!items.length) return [];

  async function resolveSingle(item: WatchlistItem): Promise<Movie | null> {
    if (signal?.cancelled) return null;

    let m: Movie | null | undefined = getMovie(item.id, item.mediaType);

    if (!m) {
      m =
        item.mediaType === "tv"
          ? await fetchTvShowDetails(item.id)
          : await fetchMovieDetails(item.id);
    }

    if (!m || signal?.cancelled) return null;

    return {
      ...m,
      mediaType: item.mediaType || m.mediaType,
    };
  }

  const settled = await Promise.allSettled(items.map((item) => resolveSingle(item)));

  const results: Movie[] = [];
  for (const res of settled) {
    if (res.status === "fulfilled" && res.value) {
      results.push(res.value);
    }
  }

  return results;
}
