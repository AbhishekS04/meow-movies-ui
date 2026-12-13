/**
 * genres.ts — Static UI genre mapping & recommendation affinity constants.
 */

export const GENRE_ID_MAP: Record<string, number> = {
  action: 28,
  "action & adventure": 28,
  adventure: 12,
  animation: 16,
  comedy: 35,
  crime: 80,
  documentary: 99,
  drama: 18,
  family: 10751,
  fantasy: 14,
  history: 36,
  horror: 27,
  kids: 10762,
  music: 10402,
  mystery: 9648,
  news: 10763,
  reality: 10764,
  romance: 10749,
  "sci-fi": 878,
  "sci-fi & fantasy": 10765,
  "science fiction": 878,
  soap: 10766,
  talk: 10767,
  thriller: 53,
  "tv movie": 10770,
  war: 10752,
  "war & politics": 10768,
  western: 37,
};

export const GENRE_NAME_MAP: Record<number, string> = {
  28: "Action",
  12: "Adventure",
  16: "Animation",
  35: "Comedy",
  80: "Crime",
  99: "Documentary",
  18: "Drama",
  10751: "Family",
  14: "Fantasy",
  36: "History",
  27: "Horror",
  10402: "Music",
  9648: "Mystery",
  10749: "Romance",
  878: "Sci-Fi",
  10770: "TV Movie",
  53: "Thriller",
  10752: "War",
  37: "Western",
  10759: "Action",
  10762: "Kids",
  10763: "News",
  10764: "Reality",
  10765: "Sci-Fi",
  10766: "Soap",
  10767: "Talk",
  10768: "War",
};

const CANONICAL_GENRE_NAMES: Record<string, string> = {
  "action & adventure": "Action",
  "sci-fi & fantasy": "Sci-Fi",
  "science fiction": "Sci-Fi",
  "war & politics": "War",
};

export function normalizeGenreName(name: string): string {
  const trimmed = name.trim();
  return CANONICAL_GENRE_NAMES[trimmed.toLowerCase()] ?? trimmed;
}

export function genreIdsToNames(ids?: number[] | null): string[] {
  if (!ids?.length) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    const label = GENRE_NAME_MAP[id];
    if (label && !seen.has(label)) {
      seen.add(label);
      out.push(label);
    }
  }
  return out;
}

const TV_GENRE_OVERRIDES: Record<string, number> = {
  action: 10759,
  "action & adventure": 10759,
  adventure: 10759,
  "sci-fi": 10765,
  "science fiction": 10765,
  fantasy: 10765,
  war: 10768,
};

export function genreNamesToIds(
  names?: string[] | null,
  mediaType: "movie" | "tv" = "movie",
): number[] {
  if (!names?.length) return [];
  const out: number[] = [];
  const seen = new Set<number>();
  for (const name of names) {
    const key = name.trim().toLowerCase();
    const id =
      mediaType === "tv" ? (TV_GENRE_OVERRIDES[key] ?? GENRE_ID_MAP[key]) : GENRE_ID_MAP[key];
    if (id && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

export const CROSS_GENRE_AFFINITY: Record<string, Record<string, number>> = {
  Action: { Thriller: 0.72, Adventure: 0.7, Crime: 0.58, "Sci-Fi": 0.55 },
  Adventure: { Fantasy: 0.72, Action: 0.7, "Sci-Fi": 0.62, Family: 0.5 },
  Animation: { Family: 0.78, Fantasy: 0.64, Adventure: 0.6, Comedy: 0.52 },
  Comedy: { Romance: 0.64, Family: 0.55, Drama: 0.42 },
  Crime: { Thriller: 0.8, Mystery: 0.75, Drama: 0.6, Action: 0.56 },
  Documentary: { History: 0.65, News: 0.45 },
  Drama: { Romance: 0.62, Crime: 0.58, History: 0.55, Thriller: 0.48 },
  Family: { Animation: 0.78, Adventure: 0.58, Comedy: 0.56, Fantasy: 0.52 },
  Fantasy: { Adventure: 0.74, "Sci-Fi": 0.66, Animation: 0.58, Action: 0.52 },
  History: { Drama: 0.72, War: 0.7, Documentary: 0.58 },
  Horror: { Thriller: 0.78, Mystery: 0.68, "Sci-Fi": 0.46 },
  Music: { Drama: 0.55, Romance: 0.52, Documentary: 0.48 },
  Mystery: { Thriller: 0.82, Crime: 0.76, Horror: 0.64, Drama: 0.54 },
  Romance: { Drama: 0.68, Comedy: 0.64 },
  "Sci-Fi": { Thriller: 0.64, Action: 0.62, Fantasy: 0.6, Mystery: 0.54 },
  Thriller: { Crime: 0.8, Mystery: 0.8, Action: 0.68, Horror: 0.64 },
  War: { History: 0.76, Drama: 0.68, Action: 0.6 },
  Western: { Action: 0.64, Drama: 0.56, Adventure: 0.54 },
};

export const UNSCRIPTED_TV_GENRES = new Set(["News", "Reality", "Talk", "Soap"]);
