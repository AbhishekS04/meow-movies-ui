import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import {
  Film,
  Tv,
  Compass,
  Flame,
  Bookmark,
  Play,
  User,
  SlidersHorizontal,
  Sparkles,
  Search,
  Star,
  ArrowRight,
  Loader2,
  X,
} from "lucide-react";
import {
  Command,
  CommandCollection,
  CommandDialog,
  CommandDialogPopup,
  CommandEmpty,
  CommandFooter,
  CommandGroup,
  CommandGroupLabel,
  CommandInput,
  CommandItem,
  CommandList,
  CommandPanel,
  CommandSeparator,
  CommandShortcut,
} from "@/components/ui/command";
import { Kbd } from "@/components/ui/kbd";
import { useAmeTheme } from "@/lib/ame-theme";
import { MOVIES, type Movie } from "@/data/movies";
import type { CatalogPage } from "@/lib/catalog-loader";

type SpotlightEntry =
  | {
      id: string;
      kind: "movie" | "tv";
      label: string;
      subtitle: string;
      poster?: string;
      rating?: number;
      movieId: string;
      mediaType: "movie" | "tv";
    }
  | {
      id: string;
      kind: "person";
      label: string;
      subtitle: string;
      photo?: string;
      personId: string;
    }
  | {
      id: string;
      kind: "action";
      label: string;
      subtitle: string;
      shortcut?: string;
      to: string;
      search?: Record<string, unknown>;
      iconName:
        | "home"
        | "browse"
        | "movies"
        | "tv"
        | "trending"
        | "list"
        | "continue"
        | "profile"
        | "search";
    };

const QUICK_ACTIONS: SpotlightEntry[] = [
  {
    id: "nav-full-search",
    kind: "action",
    label: "Full Catalog & Actor Search",
    subtitle: "Search across all movies, TV series, and cast",
    shortcut: "G S",
    to: "/search",
    iconName: "search",
  },
  {
    id: "nav-party",
    kind: "action",
    label: "Watch Party Theater",
    subtitle: "Create or join a synchronized room with friends",
    to: "/party",
    iconName: "continue",
  },
  {
    id: "nav-browse",
    kind: "action",
    label: "Browse Full Catalog",
    subtitle: "Filter movies & shows by genre, year & rating",
    shortcut: "G B",
    to: "/browse",
    search: { endpoint: "discover/movie" },
    iconName: "browse",
  },
  {
    id: "nav-movies",
    kind: "action",
    label: "Movies Library",
    subtitle: "Feature films updated daily",
    to: "/movies",
    iconName: "movies",
  },
  {
    id: "nav-tv",
    kind: "action",
    label: "TV Shows",
    subtitle: "Binge-worthy series & episodes",
    to: "/tv-shows",
    iconName: "tv",
  },
  {
    id: "nav-trending",
    kind: "action",
    label: "Trending This Week",
    subtitle: "Top watched titles right now",
    to: "/trending",
    iconName: "trending",
  },
  {
    id: "nav-list",
    kind: "action",
    label: "My List",
    subtitle: "Saved movies and series",
    to: "/my-list",
    iconName: "list",
  },
  {
    id: "nav-continue",
    kind: "action",
    label: "Continue Watching",
    subtitle: "Pick up where you left off",
    to: "/continue-watching",
    iconName: "continue",
  },
  {
    id: "nav-profile",
    kind: "action",
    label: "Profile & Liquid Glass Studio",
    subtitle: "Tune blur, vibrancy, refraction & streak heatmap",
    to: "/profile",
    iconName: "profile",
  },
];

function ActionIcon({ name }: { name: Extract<SpotlightEntry, { kind: "action" }>["iconName"] }) {
  switch (name) {
    case "browse":
      return <Compass className="h-4 w-4 text-white/75" />;
    case "movies":
      return <Film className="h-4 w-4 text-white/75" />;
    case "tv":
      return <Tv className="h-4 w-4 text-sky-400" />;
    case "trending":
      return <Flame className="h-4 w-4 text-amber-400" />;
    case "list":
      return <Bookmark className="h-4 w-4 text-rose-400" />;
    case "continue":
      return <Play className="h-4 w-4 text-emerald-400" />;
    case "profile":
      return <SlidersHorizontal className="h-4 w-4 text-violet-300" />;
    default:
      return <Sparkles className="h-4 w-4 text-white/75" />;
  }
}

export function SpotlightCommand() {
  const { spotlightOpen, setSpotlightOpen, palette } = useAmeTheme();
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [remoteMovies, setRemoteMovies] = useState<Movie[]>([]);
  const [remotePeople, setRemotePeople] = useState<
    { id: string; name: string; knownFor: string; photo: string }[]
  >([]);
  const [searching, setSearching] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  // Reset query when closed
  useEffect(() => {
    if (!spotlightOpen) {
      setQuery("");
      setRemoteMovies([]);
      setRemotePeople([]);
      setSearching(false);
      abortRef.current?.abort();
    }
  }, [spotlightOpen]);

  // Debounced remote search when user types 2+ chars
  useEffect(() => {
    const trimmed = query.trim();
    if (!spotlightOpen || trimmed.length < 2) {
      abortRef.current?.abort();
      setRemoteMovies([]);
      setRemotePeople([]);
      setSearching(false);
      return;
    }

    const timer = setTimeout(async () => {
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      setSearching(true);
      try {
        const [movieRes, tvRes, personRes] = await Promise.all([
          fetch(`/api/search?q=${encodeURIComponent(trimmed)}&type=movie&page=1`, {
            signal: ctrl.signal,
          })
            .then((r) => (r.ok ? (r.json() as Promise<CatalogPage>) : null))
            .catch(() => null),
          fetch(`/api/search?q=${encodeURIComponent(trimmed)}&type=tv&page=1`, {
            signal: ctrl.signal,
          })
            .then((r) => (r.ok ? (r.json() as Promise<CatalogPage>) : null))
            .catch(() => null),
          fetch(`/api/tmdb/search/person?query=${encodeURIComponent(trimmed)}&page=1`, {
            signal: ctrl.signal,
          })
            .then((r) =>
              r.ok
                ? (r.json() as Promise<{
                    results?: Array<{
                      id: number;
                      name: string;
                      known_for_department?: string;
                      profile_path?: string | null;
                      known_for?: Array<{ title?: string; name?: string }>;
                    }>;
                  }>)
                : null,
            )
            .catch(() => null),
        ]);
        if (ctrl.signal.aborted) return;
        const combined = [
          ...(movieRes?.movies.slice(0, 5) ?? []),
          ...(tvRes?.movies.slice(0, 4).map((m) => ({ ...m, mediaType: "tv" as const })) ?? []),
        ];
        setRemoteMovies(combined);
        const people = (personRes?.results ?? []).slice(0, 3).map((p) => ({
          id: String(p.id),
          name: p.name,
          knownFor:
            p.known_for
              ?.map((k) => k.title || k.name)
              .filter(Boolean)
              .slice(0, 2)
              .join(" · ") ||
            p.known_for_department ||
            "Actor / Creator",
          photo: p.profile_path ? `https://image.tmdb.org/t/p/w185${p.profile_path}` : "",
        }));
        setRemotePeople(people);
      } finally {
        if (!ctrl.signal.aborted) setSearching(false);
      }
    }, 220);

    return () => {
      clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [query, spotlightOpen]);

  const titleResults = useMemo<SpotlightEntry[]>(() => {
    const q = query.trim().toLowerCase();
    const localMatches = q
      ? MOVIES.filter(
          (m) =>
            m.title.toLowerCase().includes(q) || m.genres.some((g) => g.toLowerCase().includes(q)),
        ).slice(0, 6)
      : MOVIES.slice(0, 6);

    const seen = new Set<string>();
    const pool = [...remoteMovies, ...localMatches].filter((m) => {
      const key = `${m.mediaType ?? "movie"}:${m.id}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    return pool.slice(0, 8).map((m) => {
      const mediaType = m.mediaType === "tv" ? "tv" : "movie";
      return {
        id: `${mediaType}-${m.id}`,
        kind: mediaType,
        label: m.title,
        subtitle: [m.year || null, m.genres.slice(0, 2).join(" · ") || null]
          .filter(Boolean)
          .join(" · "),
        poster: m.poster,
        rating: m.rating,
        movieId: m.id,
        mediaType,
      };
    });
  }, [query, remoteMovies]);

  const actionResults = useMemo<SpotlightEntry[]>(() => {
    const q = query.trim().toLowerCase();
    if (!q) return QUICK_ACTIONS;
    return QUICK_ACTIONS.filter(
      (a) => a.label.toLowerCase().includes(q) || a.subtitle.toLowerCase().includes(q),
    );
  }, [query]);

  const peopleResults = useMemo<SpotlightEntry[]>(() => {
    if (query.trim().length < 2) return [];
    return remotePeople.map((p) => ({
      id: `person-${p.id}`,
      kind: "person",
      label: p.name,
      subtitle: p.knownFor,
      photo: p.photo,
      personId: p.id,
    }));
  }, [query, remotePeople]);

  const groups = useMemo(() => {
    const out: { value: string; items: SpotlightEntry[] }[] = [];
    if (titleResults.length > 0) {
      out.push({
        value: query.trim().length >= 2 ? "Matching Titles" : "Spotlight Picks",
        items: titleResults,
      });
    }
    if (peopleResults.length > 0) {
      out.push({
        value: "Cast & Creators",
        items: peopleResults,
      });
    }
    if (actionResults.length > 0) {
      out.push({ value: "Quick Navigation", items: actionResults });
    }
    return out;
  }, [titleResults, peopleResults, actionResults, query]);

  const handleSelect = (item: SpotlightEntry) => {
    setSpotlightOpen(false);
    if (item.kind === "action") {
      void navigate({ to: item.to as "/", search: item.search as Record<string, string> });
    } else if (item.kind === "person") {
      void navigate({
        to: "/search",
        search: { q: item.label, type: "person", page: 1 } as Record<string, unknown>,
      });
    } else if (item.mediaType === "tv") {
      void navigate({ to: "/tv/$id", params: { id: item.movieId } });
    } else {
      void navigate({ to: "/movie/$id", params: { id: item.movieId } });
    }
  };

  return (
    <CommandDialog open={spotlightOpen} onOpenChange={setSpotlightOpen}>
      <CommandDialogPopup className="max-w-2xl rounded-3xl glass-liquid-strong border border-white/20 shadow-[0_32px_90px_rgba(0,0,0,0.75)] overflow-hidden">
        <Command
          items={groups}
          value={query}
          onValueChange={setQuery}
          filter={null}
          itemToStringValue={(item) => (item as SpotlightEntry).label}
        >
          <div className="relative flex items-center">
            <CommandInput
              placeholder="Spotlight Search — movies, series, genres, or actions…"
              className="flex-1 text-white placeholder:text-white/45"
            />
            {searching && (
              <Loader2
                className="mr-2 sm:mr-4 h-4 w-4 animate-spin shrink-0"
                style={{ color: palette.liftedHex }}
              />
            )}
            <button
              type="button"
              onClick={() => setSpotlightOpen(false)}
              aria-label="Close"
              className="sm:hidden mr-2.5 h-8 w-8 grid place-items-center rounded-full bg-white/[0.08] text-white/75 hover:text-white active:scale-95 transition shrink-0"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <CommandPanel className="bg-transparent border-white/10">
            <CommandEmpty className="text-white/55 text-sm">
              <div className="flex flex-col items-center gap-2 py-6">
                <Search className="h-6 w-6 text-white/30" />
                <p>No quick matches for "{query}"</p>
                {query.trim() && (
                  <button
                    type="button"
                    onClick={() => {
                      const q = query.trim();
                      setSpotlightOpen(false);
                      void navigate({
                        to: "/search",
                        search: { q, type: "all", page: 1 } as Record<string, unknown>,
                      });
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-xs font-semibold cursor-pointer"
                    style={{ backgroundColor: palette.liftedHex, color: palette.onAccent }}
                  >
                    Search full catalog <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </CommandEmpty>
            <CommandList className="max-h-[380px]">
              {(group: { value: string; items: SpotlightEntry[] }, idx: number) => (
                <div key={group.value}>
                  {idx > 0 && <CommandSeparator className="bg-white/10" />}
                  <CommandGroup items={group.items}>
                    <CommandGroupLabel className="ame-kicker px-3 py-1.5 text-white/50">
                      {group.value}
                    </CommandGroupLabel>
                    <CommandCollection>
                      {(item: SpotlightEntry) => (
                        <CommandItem
                          key={item.id}
                          value={item}
                          onClick={() => handleSelect(item)}
                          className="rounded-xl px-2.5 py-2 cursor-pointer data-highlighted:bg-white/[0.12] data-highlighted:text-white"
                        >
                          {item.kind === "action" ? (
                            <div className="flex items-center gap-3 w-full">
                              <div className="h-9 w-9 rounded-xl bg-white/[0.08] border border-white/10 grid place-items-center shrink-0">
                                <ActionIcon name={item.iconName} />
                              </div>
                              <div className="min-w-0 flex-1">
                                <p className="text-sm font-semibold text-white truncate">
                                  {item.label}
                                </p>
                                <p className="text-xs text-white/55 truncate">{item.subtitle}</p>
                              </div>
                              {item.shortcut && <CommandShortcut>{item.shortcut}</CommandShortcut>}
                            </div>
                          ) : item.kind === "person" ? (
                            <div className="flex items-center gap-3 w-full">
                              {item.photo ? (
                                <img
                                  src={item.photo}
                                  alt={item.label}
                                  className="h-10 w-10 rounded-full object-cover shrink-0 ring-1 ring-white/15"
                                />
                              ) : (
                                <div className="h-10 w-10 rounded-full bg-white/10 grid place-items-center shrink-0">
                                  <User className="h-4 w-4 text-white/60" />
                                </div>
                              )}
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2">
                                  <p className="text-sm font-semibold text-white truncate">
                                    {item.label}
                                  </p>
                                  <span className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded-full bg-amber-500/20 text-amber-300">
                                    Person
                                  </span>
                                </div>
                                <p className="text-xs text-white/55 truncate">{item.subtitle}</p>
                              </div>
                            </div>
                          ) : (
                            <div className="flex items-center gap-3 w-full">
                              {item.poster ? (
                                <img
                                  src={item.poster}
                                  alt={item.label}
                                  className="h-11 w-8 rounded-lg object-cover shrink-0 ring-1 ring-white/15"
                                />
                              ) : (
                                <div className="h-11 w-8 rounded-lg bg-white/10 grid place-items-center shrink-0">
                                  {item.mediaType === "tv" ? (
                                    <Tv className="h-4 w-4 text-sky-400" />
                                  ) : (
                                    <Film className="h-4 w-4 text-white/60" />
                                  )}
                                </div>
                              )}
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2">
                                  <p className="text-sm font-semibold text-white truncate">
                                    {item.label}
                                  </p>
                                  <span
                                    className={`text-[9px] font-bold uppercase px-1.5 py-0.5 rounded-full ${
                                      item.mediaType === "tv"
                                        ? "bg-sky-500/20 text-sky-300"
                                        : "bg-white/10 text-white/70"
                                    }`}
                                  >
                                    {item.mediaType === "tv" ? "TV" : "Film"}
                                  </span>
                                </div>
                                <p className="text-xs text-white/55 truncate">{item.subtitle}</p>
                              </div>
                              {item.rating ? (
                                <span className="flex items-center gap-1 text-xs font-semibold text-amber-400 shrink-0">
                                  <Star className="h-3 w-3 fill-current" />
                                  {item.rating.toFixed(1)}
                                </span>
                              ) : null}
                            </div>
                          )}
                        </CommandItem>
                      )}
                    </CommandCollection>
                  </CommandGroup>
                </div>
              )}
            </CommandList>
          </CommandPanel>
          <CommandFooter className="border-white/10 bg-black/30 text-white/55">
            <div className="hidden sm:flex items-center gap-3">
              <span className="inline-flex items-center gap-1">
                <Kbd className="bg-white/10 text-white/80">↑↓</Kbd> Navigate
              </span>
              <span className="inline-flex items-center gap-1">
                <Kbd className="bg-white/10 text-white/80">↵</Kbd> Open
              </span>
              <span className="inline-flex items-center gap-1">
                <Kbd className="bg-white/10 text-white/80">Esc</Kbd> Close
              </span>
            </div>
            {query.trim().length >= 2 && (
              <button
                type="button"
                onClick={() => {
                  const q = query.trim();
                  setSpotlightOpen(false);
                  void navigate({
                    to: "/search",
                    search: { q, type: "all", page: 1 } as Record<string, unknown>,
                  });
                }}
                className="inline-flex items-center gap-1 font-semibold hover:underline cursor-pointer"
                style={{ color: palette.liftedHex }}
              >
                All results for "{query.trim()}" <ArrowRight className="h-3 w-3" />
              </button>
            )}
          </CommandFooter>
        </Command>
      </CommandDialogPopup>
    </CommandDialog>
  );
}
