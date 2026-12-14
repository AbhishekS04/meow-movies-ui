/**
 * search.tsx — Unified Multi-Media & Actor Search
 *
 * Tabs: All | Movies | TV Shows | Cast & Crew
 * Uses unified MovieCard (fluid) + Hover PreviewCard + Recent Searches + PersonFilmographyDialog.
 */
import { createFileRoute, useNavigate, type SearchSchemaInput } from "@tanstack/react-router";
import { useState, useEffect, useRef, useId, useCallback } from "react";
import {
  Search as SearchIcon,
  X,
  Film,
  Tv,
  Loader2,
  TrendingUp,
  Zap,
  Users,
  Clock,
  Sparkles,
} from "lucide-react";
import { loadCatalogPage, type CatalogPage } from "@/lib/catalog-loader";
import { MOVIES, type Movie } from "@/data/movies";
import { getAllTitles } from "@/lib/catalog-idb";
import { analytics } from "@/lib/analytics/client";
import { MovieCard } from "@/components/MovieCard";
import { MovieImage } from "@/components/MovieImage";
import {
  PersonFilmographyDialog,
  type PersonSelection,
} from "@/components/PersonFilmographyDialog";

const DEBOUNCE_MS = 280;
const MIN_QUERY_LEN = 2;
const FETCH_TIMEOUT_MS = 7_000;
const LS_PREFIX = "meow-srch-v4:";
const LS_TTL_MS = 24 * 60 * 60_000;
const RECENT_KEY = "meowmovies:recent-searches:v1";

type SearchTab = "all" | "movie" | "tv" | "person";

interface PersonSearchResult {
  id: number;
  name: string;
  department: string;
  photo: string;
  knownFor: string;
}

const POPULAR_QUERIES = [
  "dune",
  "batman",
  "avengers",
  "spider-man",
  "interstellar",
  "harry potter",
  "star wars",
  "stranger things",
];

type CachedResult = { data: CatalogPage; at: number };

function bsKey(q: string, type: string) {
  return `${LS_PREFIX}${type}:${q.toLowerCase().trim()}`;
}

function bsGet(q: string, type: string): CatalogPage | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(bsKey(q, type));
    if (!raw) return null;
    const p = JSON.parse(raw) as CachedResult;
    if (Date.now() - p.at > LS_TTL_MS) {
      window.sessionStorage.removeItem(bsKey(q, type));
      return null;
    }
    return p.data;
  } catch {
    return null;
  }
}

function bsSet(q: string, type: string, data: CatalogPage) {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(bsKey(q, type), JSON.stringify({ data, at: Date.now() }));
  } catch {
    /* quota */
  }
}

function readRecentSearches(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(RECENT_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === "string" && x.trim().length > 0).slice(0, 8)
      : [];
  } catch {
    return [];
  }
}

function saveRecentSearch(q: string): string[] {
  if (typeof window === "undefined") return [];
  const trimmed = q.trim();
  if (trimmed.length < MIN_QUERY_LEN) return readRecentSearches();
  const next = [
    trimmed,
    ...readRecentSearches().filter((x) => x.toLowerCase() !== trimmed.toLowerCase()),
  ].slice(0, 8);
  try {
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

function localSearch(raw: string, movies: Movie[], type: SearchTab): Movie[] {
  if (type === "person") return [];
  const terms = raw.toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  type Scored = { m: Movie; s: number };
  const out: Scored[] = [];
  for (const m of movies) {
    const itemType: "movie" | "tv" = m.mediaType ?? "movie";
    if (type !== "all" && itemType !== type) continue;
    const t = m.title.toLowerCase();
    let s = 0;
    for (const term of terms) {
      if (t === term) s += 20;
      else if (t.startsWith(term)) s += 12;
      else if (t.includes(` ${term}`)) s += 8;
      else if (t.includes(term)) s += 4;
      if (m.genres.some((g) => g.toLowerCase().includes(term))) s += 1;
    }
    if (s > 0) out.push({ m, s });
  }
  return out.sort((a, b) => b.s - a.s).map((x) => x.m);
}

const VALID_SEARCH_TABS = new Set<SearchTab>(["all", "movie", "tv", "person"]);

function validateSearchParams(
  raw: { q?: string; type?: SearchTab; page?: number } & Record<string, unknown> &
    SearchSchemaInput,
): {
  q: string;
  type: SearchTab;
  page: number;
} {
  const q = typeof raw.q === "string" ? raw.q : "";
  const type =
    typeof raw.type === "string" && VALID_SEARCH_TABS.has(raw.type as SearchTab)
      ? (raw.type as SearchTab)
      : "all";
  const rawPage = Number(raw.page);
  const page = Number.isInteger(rawPage) && rawPage >= 1 ? rawPage : 1;
  return { q, type, page };
}

export const Route = createFileRoute("/search")({
  head: () => ({
    meta: [
      { title: "Search — MeowMovies" },
      { name: "description", content: "Search movies, TV shows, and cast on MeowMovies." },
    ],
  }),
  validateSearch: validateSearchParams,
  loaderDeps: ({ search }) => ({ type: search.type }),
  loader: async ({ deps }): Promise<CatalogPage> => {
    const endpoint = deps.type === "tv" ? "tv/popular" : "movie/popular";
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        loadCatalogPage({ endpoint, page: 1 }),
        new Promise<CatalogPage>((r) => {
          timer = setTimeout(
            () => r({ movies: [], totalPages: 0, totalResults: 0, page: 1 }),
            6_000,
          );
        }),
      ]);
    } catch {
      return { movies: [], totalPages: 0, totalResults: 0, page: 1 };
    } finally {
      if (timer) clearTimeout(timer);
    }
  },
  component: SearchPage,
});

function SkeletonGrid() {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7 gap-4 md:gap-5">
      {Array.from({ length: 18 }).map((_, i) => (
        <div key={i} className="rounded-2xl border border-white/[0.06] aspect-[2/3] skeleton" />
      ))}
    </div>
  );
}

function mergeMoviesAndTv(movies: Movie[], tv: Movie[]): Movie[] {
  const out: Movie[] = [];
  const seen = new Set<string>();
  const max = Math.max(movies.length, tv.length);
  for (let i = 0; i < max; i++) {
    const m = movies[i];
    if (m) {
      const k = `movie:${m.id}`;
      if (!seen.has(k)) {
        seen.add(k);
        out.push({ ...m, mediaType: "movie" });
      }
    }
    const t = tv[i];
    if (t) {
      const k = `tv:${t.id}`;
      if (!seen.has(k)) {
        seen.add(k);
        out.push({ ...t, mediaType: "tv" });
      }
    }
  }
  return out;
}

function SearchPage() {
  const { q: urlQ, type: urlType } = Route.useSearch();
  const popular = Route.useLoaderData();
  const navigate = useNavigate();
  const inputId = useId();

  const [inputQ, setInputQ] = useState(urlQ);
  const [results, setResults] = useState<Movie[]>(popular?.movies ?? []);
  const [people, setPeople] = useState<PersonSearchResult[]>([]);
  const [selectedPerson, setSelectedPerson] = useState<PersonSelection | null>(null);
  const [recentSearches, setRecentSearches] = useState<string[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [resultSource, setSource] = useState<"popular" | "local" | "remote">("popular");
  const [totalResults, setTotal] = useState<number | null>(null);
  const [timedOut, setTimedOut] = useState(false);

  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const idbMoviesRef = useRef<Movie[]>([]);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setRecentSearches(readRecentSearches());
    getAllTitles()
      .then((titles) => {
        if (titles?.length) {
          idbMoviesRef.current = titles.map(
            (t) =>
              ({
                id: t.id,
                title: t.title,
                year: t.year,
                poster: t.poster,
                genres: t.genres,
                mediaType: t.mediaType,
                rating: t.rating,
                runtime: "—",
                maturity: "PG-13",
                description: "",
                backdrop: "",
                cast: [],
                director: "",
                language: "en",
                country: "",
                studio: "",
              }) as Movie,
          );
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    setInputQ(urlQ);
  }, [urlQ]);

  useEffect(() => {
    if (!urlQ.trim() && popular?.movies?.length && urlType !== "person") {
      setResults(popular.movies);
      setSource("popular");
      setTotal(null);
      setTotalPages(1);
      setCurrentPage(1);
    }
  }, [urlQ, urlType, popular]);

  useEffect(
    () => () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      abortRef.current?.abort();
    },
    [],
  );

  const runSearch = useCallback(
    async (q: string, type: SearchTab) => {
      const t = q.trim();
      if (!t || t.length < MIN_QUERY_LEN) {
        setPeople([]);
        setResults(type === "person" ? [] : (popular?.movies ?? []));
        setSource("popular");
        setTotal(null);
        setTotalPages(1);
        setCurrentPage(1);
        setIsSearching(false);
        return;
      }

      setTimedOut(false);
      setRecentSearches(saveRecentSearch(t));

      if (type === "person") {
        abortRef.current?.abort();
        const ctrl = new AbortController();
        abortRef.current = ctrl;
        setIsSearching(true);
        setResults([]);
        try {
          const res = await fetch(`/api/tmdb/search/person?query=${encodeURIComponent(t)}&page=1`, {
            signal: ctrl.signal,
          });
          if (ctrl.signal.aborted) return;
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const data = (await res.json()) as {
            results?: Array<{
              id: number;
              name: string;
              known_for_department?: string;
              profile_path?: string | null;
              known_for?: Array<{ title?: string; name?: string }>;
            }>;
            total_results?: number;
          };
          if (ctrl.signal.aborted) return;
          const list = (data.results ?? []).map((p) => ({
            id: p.id,
            name: p.name,
            department: p.known_for_department || "Acting",
            photo: p.profile_path ? `https://image.tmdb.org/t/p/w300${p.profile_path}` : "",
            knownFor:
              p.known_for
                ?.map((k) => k.title || k.name)
                .filter(Boolean)
                .slice(0, 3)
                .join(" · ") || "",
          }));
          setPeople(list);
          setTotal(data.total_results ?? list.length);
          setTotalPages(1);
          setCurrentPage(1);
          setSource("remote");
        } catch (err) {
          if (ctrl.signal.aborted || (err instanceof Error && err.name === "AbortError")) return;
          setTimedOut(true);
        } finally {
          if (abortRef.current === ctrl) setIsSearching(false);
        }
        return;
      }

      setPeople([]);

      // Tier 0 — local fuzzy
      const localPool =
        idbMoviesRef.current.length > 0 ? [...MOVIES, ...idbMoviesRef.current] : MOVIES;
      const local = localSearch(t, localPool, type);
      if (local.length) {
        setResults(local.slice(0, 24));
        setSource("local");
      }

      // Tier 1 — sessionStorage cache
      const cached = bsGet(t, type);
      if (cached?.movies?.length) {
        setResults(cached.movies);
        setTotal(cached.totalResults ?? null);
        setTotalPages(cached.totalPages ?? 1);
        setCurrentPage(1);
        setSource("remote");
        setIsSearching(false);
        return;
      }

      // Tier 2 — remote
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      setIsSearching(true);

      try {
        const signal =
          typeof AbortSignal.any === "function"
            ? AbortSignal.any([ctrl.signal, AbortSignal.timeout(FETCH_TIMEOUT_MS)])
            : ctrl.signal;

        let data: CatalogPage;
        if (type === "all") {
          const [mRes, tvRes] = await Promise.all([
            fetch(`/api/search?q=${encodeURIComponent(t)}&type=movie&page=1`, { signal })
              .then((r) => (r.ok ? (r.json() as Promise<CatalogPage>) : null))
              .catch(() => null),
            fetch(`/api/search?q=${encodeURIComponent(t)}&type=tv&page=1`, { signal })
              .then((r) => (r.ok ? (r.json() as Promise<CatalogPage>) : null))
              .catch(() => null),
          ]);
          const merged = mergeMoviesAndTv(mRes?.movies ?? [], tvRes?.movies ?? []);
          data = {
            movies: merged,
            page: 1,
            totalPages: Math.max(mRes?.totalPages ?? 1, tvRes?.totalPages ?? 1),
            totalResults: (mRes?.totalResults ?? 0) + (tvRes?.totalResults ?? 0),
          };
        } else {
          const res = await fetch(
            `/api/search?q=${encodeURIComponent(t)}&type=${encodeURIComponent(type)}&page=1`,
            { signal },
          );
          if (ctrl.signal.aborted) return;
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          data = (await res.json()) as CatalogPage;
        }

        if (ctrl.signal.aborted) return;
        const isPopularFallback = Boolean(
          (data as CatalogPage & { isPopular?: boolean }).isPopular,
        );
        if (data.movies?.length && !isPopularFallback) {
          setResults(data.movies);
          setTotal(data.totalResults ?? null);
          setTotalPages(data.totalPages ?? 1);
          setCurrentPage(1);
          setSource("remote");
          bsSet(t, type, data);
          analytics.track("search_query", {
            properties: {
              query: t,
              media_type: type === "all" ? "movie" : type,
              result_count: data.totalResults ?? data.movies.length,
            },
          });
        } else if (!local.length) {
          setResults([]);
          setTotal(0);
          setTotalPages(1);
          setCurrentPage(1);
        }
      } catch (err: unknown) {
        if (ctrl.signal.aborted || (err instanceof Error && err.name === "AbortError")) return;
        setTimedOut(true);
      } finally {
        if (abortRef.current === ctrl) {
          setIsSearching(false);
        }
      }
    },
    [popular],
  );

  // Load popular people when on Person tab with empty query
  useEffect(() => {
    if (urlQ.trim()) return;
    if (urlType === "person") {
      const ac = new AbortController();
      setIsSearching(true);
      setResults([]);
      void fetch("/api/tmdb/person/popular?page=1", { signal: ac.signal })
        .then((r) => (r.ok ? r.json() : null))
        .then(
          (
            d: {
              results?: Array<{
                id: number;
                name: string;
                known_for_department?: string;
                profile_path?: string | null;
                known_for?: Array<{ title?: string; name?: string }>;
              }>;
            } | null,
          ) => {
            if (ac.signal.aborted || !d?.results) return;
            setPeople(
              d.results.map((p) => ({
                id: p.id,
                name: p.name,
                department: p.known_for_department || "Acting",
                photo: p.profile_path ? `https://image.tmdb.org/t/p/w300${p.profile_path}` : "",
                knownFor:
                  p.known_for
                    ?.map((k) => k.title || k.name)
                    .filter(Boolean)
                    .slice(0, 3)
                    .join(" · ") || "",
              })),
            );
            setSource("popular");
          },
        )
        .catch(() => {})
        .finally(() => {
          if (!ac.signal.aborted) setIsSearching(false);
        });
      return () => ac.abort();
    }

    // Loader already fetches tv/popular when type === "tv" and movie/popular for "movie"/"all"
    return;
  }, [urlQ, urlType]);

  useEffect(() => {
    if (urlQ.trim().length >= MIN_QUERY_LEN) void runSearch(urlQ, urlType);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlQ, urlType]);

  const nav = useCallback(
    (q: string, type: SearchTab = urlType, pg = 1) => {
      if (debounceRef.current) {
        clearTimeout(debounceRef.current);
        debounceRef.current = null;
      }
      void navigate({ to: "/search", search: { q: q.trim(), type, page: pg }, replace: true });
    },
    [navigate, urlType],
  );

  const handleInput = useCallback(
    (val: string) => {
      setInputQ(val);
      if (debounceRef.current) clearTimeout(debounceRef.current);
      const t = val.trim();

      if (!t) {
        abortRef.current?.abort();
        setPeople([]);
        setResults(urlType === "person" ? [] : (popular?.movies ?? []));
        setSource("popular");
        setTotal(null);
        setTotalPages(1);
        setCurrentPage(1);
        setIsSearching(false);
        nav("");
        return;
      }
      if (t.length < MIN_QUERY_LEN) return;

      if (urlType !== "person") {
        const localPool =
          idbMoviesRef.current.length > 0 ? [...MOVIES, ...idbMoviesRef.current] : MOVIES;
        const local = localSearch(t, localPool, urlType);
        if (local.length) {
          setResults(local.slice(0, 24));
          setSource("local");
        }
        const cached = bsGet(t, urlType);
        if (cached?.movies?.length) {
          setResults(cached.movies);
          setTotal(cached.totalResults ?? null);
          setTotalPages(cached.totalPages ?? 1);
          setCurrentPage(1);
          setSource("remote");
          nav(val);
          return;
        }
      }

      debounceRef.current = setTimeout(() => {
        nav(val);
      }, DEBOUNCE_MS);
    },
    [urlType, popular, nav],
  );

  const isSearch = inputQ.trim().length >= MIN_QUERY_LEN;
  const isTooShort = inputQ.trim().length > 0 && inputQ.trim().length < MIN_QUERY_LEN;
  const showSkeleton =
    isSearching && (urlType === "person" ? people.length === 0 : results.length === 0);
  const hasMore =
    isSearch &&
    urlType !== "person" &&
    currentPage < totalPages &&
    (totalResults == null || results.length < totalResults);

  const loadMore = useCallback(async () => {
    if (isLoadingMore || isSearching || !hasMore) return;
    const t = urlQ.trim();
    if (!t || t.length < MIN_QUERY_LEN) return;

    const nextPage = currentPage + 1;
    const ac = new AbortController();
    const prevAbort = abortRef.current;
    abortRef.current = ac;
    setIsLoadingMore(true);

    try {
      let fresh: Movie[] = [];
      let nextTotalPages = totalPages;
      let nextTotalResults = totalResults;

      if (urlType === "all") {
        const [mRes, tvRes] = await Promise.all([
          fetch(`/api/search?q=${encodeURIComponent(t)}&type=movie&page=${nextPage}`, {
            signal: ac.signal,
          })
            .then((r) => (r.ok ? (r.json() as Promise<CatalogPage>) : null))
            .catch(() => null),
          fetch(`/api/search?q=${encodeURIComponent(t)}&type=tv&page=${nextPage}`, {
            signal: ac.signal,
          })
            .then((r) => (r.ok ? (r.json() as Promise<CatalogPage>) : null))
            .catch(() => null),
        ]);
        if (ac.signal.aborted) return;
        fresh = mergeMoviesAndTv(mRes?.movies ?? [], tvRes?.movies ?? []);
        nextTotalPages = Math.max(
          mRes?.totalPages ?? currentPage,
          tvRes?.totalPages ?? currentPage,
        );
      } else {
        const res = await fetch(
          `/api/search?q=${encodeURIComponent(t)}&type=${encodeURIComponent(urlType)}&page=${nextPage}`,
          { signal: ac.signal },
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as CatalogPage;
        if (ac.signal.aborted) return;
        fresh = data.movies ?? [];
        if (data.totalPages) nextTotalPages = data.totalPages;
        if (data.totalResults != null) nextTotalResults = data.totalResults;
      }

      if (ac.signal.aborted) return;
      if (fresh.length) {
        setResults((prev) => {
          const existingKeys = new Set(prev.map((m) => `${m.mediaType || "movie"}:${m.id}`));
          const deduped = fresh.filter(
            (m) => !existingKeys.has(`${m.mediaType || "movie"}:${m.id}`),
          );
          return [...prev, ...deduped];
        });
        setCurrentPage(nextPage);
        setTotalPages(nextTotalPages);
        if (nextTotalResults != null) setTotal(nextTotalResults);
      } else {
        setTotalPages(currentPage);
      }
    } catch (err) {
      if ((err as { name?: string })?.name === "AbortError") return;
      console.error("[search] loadMore error:", err);
    } finally {
      if (abortRef.current === ac) abortRef.current = prevAbort;
      setIsLoadingMore(false);
    }
  }, [currentPage, hasMore, isLoadingMore, isSearching, totalPages, totalResults, urlQ, urlType]);

  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !hasMore || isLoadingMore || isSearching) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) void loadMore();
      },
      { rootMargin: "600px 0px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasMore, isLoadingMore, isSearching, loadMore]);

  const TABS: Array<{ id: SearchTab; label: string; icon: typeof Sparkles }> = [
    { id: "all", label: "All", icon: Sparkles },
    { id: "movie", label: "Movies", icon: Film },
    { id: "tv", label: "TV Shows", icon: Tv },
    { id: "person", label: "Cast & Crew", icon: Users },
  ];

  return (
    <div className="page-enter min-h-dvh pt-8 pb-24 px-4 md:px-10 max-w-[1600px] mx-auto">
      <div className="mb-6">
        <p className="ame-kicker mb-1">Spotlight Search</p>
        <h1 className="text-3xl md:text-5xl font-bold ame-display text-white">
          {isSearch ? "Search results" : "Search"}
        </h1>
      </div>

      {/* Type toggle */}
      <div
        className="inline-flex max-w-full overflow-x-auto scrollbar-hide gap-1 mb-5 rounded-full glass-liquid p-1"
        role="group"
        aria-label="Search scope"
      >
        {TABS.map(({ id, label, icon: Icon }) => (
          <button
            type="button"
            key={id}
            id={`type-toggle-${id}`}
            onClick={() => {
              nav(urlQ, id);
            }}
            aria-pressed={urlType === id}
            className={`inline-flex shrink-0 items-center gap-2 h-8 px-4 rounded-full text-xs sm:text-sm font-semibold transition-all duration-150 cursor-pointer ${
              urlType === id ? "bg-white text-black shadow-sm" : "text-white/65 hover:text-white"
            }`}
          >
            <Icon className="h-3.5 w-3.5" aria-hidden />
            {label}
          </button>
        ))}
      </div>

      {/* Search input */}
      <div className="relative max-w-2xl mb-4">
        <label htmlFor={inputId} className="sr-only">
          Search movies, TV shows, or cast
        </label>
        <SearchIcon
          className="absolute left-4 top-1/2 -translate-y-1/2 h-5 w-5 text-white/55 pointer-events-none z-10"
          aria-hidden
        />
        <input
          id={inputId}
          autoFocus
          autoComplete="off"
          spellCheck={false}
          value={inputQ}
          onChange={(e) => handleInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              if (debounceRef.current) clearTimeout(debounceRef.current);
              nav(inputQ);
              void runSearch(inputQ.trim(), urlType);
            }
            if (e.key === "Escape") {
              setInputQ("");
              abortRef.current?.abort();
              nav("");
              setPeople([]);
              setResults(popular?.movies ?? []);
              setSource("popular");
            }
          }}
          placeholder={
            urlType === "person"
              ? "Search actors, directors, creators…"
              : urlType === "tv"
                ? "Search TV shows, series…"
                : "Search movies, series, or cast…"
          }
          className="w-full h-14 pl-12 pr-12 rounded-2xl glass-liquid-strong text-base text-white placeholder:text-white/40 focus:outline-none focus:ring-2 focus:ring-white/25 transition-all duration-150"
        />
        {isSearching && (
          <Loader2
            className="absolute right-4 top-1/2 -translate-y-1/2 h-5 w-5 text-primary animate-spin"
            aria-label="Searching…"
          />
        )}
        {inputQ && !isSearching && (
          <button
            type="button"
            onClick={() => {
              setInputQ("");
              abortRef.current?.abort();
              nav("");
              setPeople([]);
              setResults(popular?.movies ?? []);
              setSource("popular");
            }}
            className="absolute right-3 top-1/2 -translate-y-1/2 h-8 w-8 grid place-items-center rounded-full glass-pill text-white/65 hover:text-white transition cursor-pointer"
            aria-label="Clear search"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        )}
      </div>

      {isTooShort && (
        <p className="text-xs text-white/50 mb-5 pl-1">
          Type at least {MIN_QUERY_LEN} characters to search…
        </p>
      )}

      {/* Recent Searches & Popular Chips */}
      {!isSearch && !isTooShort && (
        <div className="space-y-3 mb-6">
          {recentSearches.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="flex items-center gap-1.5 text-xs text-white/55 font-medium mr-1">
                <Clock className="h-3.5 w-3.5" /> Recent
              </span>
              {recentSearches.map((q) => (
                <button
                  type="button"
                  key={q}
                  onClick={() => {
                    setInputQ(q);
                    nav(q);
                    void runSearch(q, urlType);
                  }}
                  className="px-3 h-7 rounded-full glass-pill text-xs text-white/85 hover:text-white hover:bg-white/15 transition cursor-pointer"
                >
                  {q}
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  try {
                    window.localStorage.removeItem(RECENT_KEY);
                  } catch {
                    // ignore
                  }
                  setRecentSearches([]);
                }}
                className="text-[11px] text-white/45 hover:text-white/80 ml-1 cursor-pointer"
              >
                Clear
              </button>
            </div>
          )}

          {urlType !== "person" && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="flex items-center gap-1.5 text-xs text-muted-foreground font-medium mr-1">
                <TrendingUp className="h-3.5 w-3.5" /> Popular
              </span>
              {POPULAR_QUERIES.map((q) => (
                <button
                  type="button"
                  key={q}
                  onClick={() => {
                    setInputQ(q);
                    nav(q);
                    void runSearch(q, urlType);
                  }}
                  className="px-3 h-7 rounded-full bg-white/[0.06] border border-white/10 text-xs hover:bg-white/[0.12] hover:border-white/20 transition capitalize cursor-pointer"
                >
                  {q}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Result metadata */}
      {isSearch && !isSearching && (results.length > 0 || people.length > 0) && (
        <div className="flex items-center gap-2 mb-4">
          {resultSource === "local" && (
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full glass-pill text-amber-300 text-xs font-medium">
              <Zap className="h-3 w-3" /> Instant local match — loading from TMDB…
            </span>
          )}
          {resultSource === "remote" && totalResults != null && (
            <span className="text-sm text-white/60">
              Showing{" "}
              <span className="text-white font-semibold">
                {(urlType === "person" ? people.length : results.length).toLocaleString()}
              </span>{" "}
              of <span className="text-white font-semibold">{totalResults.toLocaleString()}</span>{" "}
              results for <span className="text-white font-semibold">&quot;{urlQ}&quot;</span>
            </span>
          )}
          {timedOut && (
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full glass-pill text-rose-300 text-xs font-medium">
              TMDB timed out — showing local matches
            </span>
          )}
        </div>
      )}

      {!isSearch && !isTooShort && (
        <p className="ame-kicker mb-4">
          {urlType === "person"
            ? "Trending Actors & Creators"
            : urlType === "tv"
              ? "Popular TV Shows"
              : "Popular Titles"}
        </p>
      )}

      {/* Results Grid */}
      {showSkeleton ? (
        <SkeletonGrid />
      ) : urlType === "person" ? (
        people.length === 0 && isSearch ? (
          <div className="py-16">
            <div className="mx-auto max-w-md rounded-3xl glass-liquid py-16 px-6 text-center">
              <Users className="h-8 w-8 text-white/40 mx-auto mb-3" />
              <p className="text-xl font-bold ame-display text-white">
                No people for &quot;{urlQ}&quot;
              </p>
              <p className="text-sm text-white/55 mt-1">
                Try checking the spelling of the actor or director.
              </p>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4 md:gap-5">
            {people.map((p) => (
              <button
                type="button"
                key={p.id}
                onClick={() => setSelectedPerson({ id: p.id, name: p.name, photo: p.photo })}
                className="group text-left rounded-2xl glass-liquid p-3 hover:bg-white/[0.1] transition cursor-pointer"
              >
                <div className="aspect-[2/3] rounded-xl overflow-hidden bg-surface ring-1 ring-white/10">
                  {p.photo ? (
                    <MovieImage
                      src={p.photo}
                      alt={p.name}
                      kind="profile"
                      className="h-full w-full object-cover group-hover:scale-105 transition-transform duration-300"
                    />
                  ) : (
                    <div className="h-full w-full grid place-items-center text-2xl font-bold text-white/50">
                      {p.name.slice(0, 2).toUpperCase()}
                    </div>
                  )}
                </div>
                <p className="text-sm font-semibold text-white truncate mt-2.5">{p.name}</p>
                <p className="text-[11px] text-white/55 truncate">{p.department}</p>
                {p.knownFor && (
                  <p className="text-[11px] text-white/45 line-clamp-1 mt-0.5">{p.knownFor}</p>
                )}
              </button>
            ))}
          </div>
        )
      ) : results.length === 0 && isSearch ? (
        <div className="py-16">
          <div className="mx-auto max-w-md rounded-3xl glass-liquid py-16 px-6 text-center">
            <SearchIcon className="h-8 w-8 text-white/40 mx-auto mb-3" />
            <p className="text-xl font-bold ame-display text-white">
              No results for &quot;{urlQ}&quot;
            </p>
            <p className="text-sm text-white/55 mt-1">
              Try a different title, switch to Cast &amp; Crew, or use ⌘K Spotlight.
            </p>
          </div>
        </div>
      ) : isTooShort ? null : (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7 gap-4 md:gap-5">
          {results.map((m) => (
            <MovieCard key={`${m.mediaType ?? "movie"}:${m.id}`} movie={m} fluid />
          ))}
        </div>
      )}

      {/* Infinite Scroll */}
      {isSearch && urlType !== "person" && results.length > 0 && (
        <div className="mt-8 flex flex-col items-center justify-center min-h-[56px]">
          {hasMore && (
            <div ref={sentinelRef} className="h-10 w-full flex items-center justify-center">
              {isLoadingMore && (
                <div className="flex items-center gap-2.5 text-sm text-muted-foreground py-4">
                  <Loader2 className="h-4 w-4 animate-spin text-primary" />
                  <span>Loading more titles…</span>
                </div>
              )}
            </div>
          )}
          {!hasMore && totalResults != null && results.length >= totalResults && (
            <p className="text-xs text-muted-foreground/60 py-4 font-medium">
              All {results.length.toLocaleString()} matches loaded
            </p>
          )}
        </div>
      )}

      <PersonFilmographyDialog person={selectedPerson} onClose={() => setSelectedPerson(null)} />
    </div>
  );
}
