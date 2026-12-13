import { ChevronLeft, ChevronRight, ArrowRight } from "lucide-react";
import { Link, useNavigate } from "@tanstack/react-router";
import { useRef, useEffect, useState, useCallback } from "react";
import type { Movie } from "@/data/movies";
import { MovieCard } from "./MovieCard";

// Rows that use large landscape cards (including Continue Watching for 16:9 progress + remaining time)
const LANDSCAPE_ROWS = new Set(["Continue Watching", "Now Playing in Theaters"]);
const RANKED_ROWS = new Set(["Trending This Week"]);

// Endpoint → browse page mapping for "See all →"
const ROW_LINKS: Record<string, { to: string; search?: Record<string, string> }> = {
  "Trending This Week": { to: "/browse", search: { endpoint: "trending/movie/week" } },
  "Popular Right Now": { to: "/browse", search: { endpoint: "movie/popular" } },
  "Top Rated of All Time": { to: "/browse", search: { endpoint: "movie/top_rated" } },
  "Now Playing in Theaters": { to: "/browse", search: { endpoint: "movie/now_playing" } },
  "Coming Soon": { to: "/browse", search: { endpoint: "movie/upcoming" } },
  "Continue Watching": { to: "/continue-watching" },
};

function genreLink(title: string) {
  const m = title.match(/^Best of (.+)$/i);
  if (m) return { to: "/genres/$slug", params: { slug: m[1].toLowerCase() } };
  return null;
}

const ROW_KICKERS: Record<string, string> = {
  "Continue Watching": "RESUME SESSION",
  "Recommended for You": "TAILORED TO YOUR TASTE",
  "Series Picked for You": "BINGE-WORTHY SERIES",
  "Recommended for you": "PERSONALIZED PICKS",
  "More series like this": "SIMILAR SERIES",
  "Trending This Week": "HIGHEST VELOCITY",
  "Popular Right Now": "AUDIENCE FAVORITES",
  "Top Rated of All Time": "CRITICAL ACCLAIM",
  "Now Playing in Theaters": "IN CINEMAS NOW",
  "Coming Soon": "UPCOMING PREMIERES",
};

function rowKickerForTitle(title: string): string {
  if (ROW_KICKERS[title]) return ROW_KICKERS[title];
  if (title.startsWith("Best of ")) return "GENRE SPOTLIGHT";
  if (title.startsWith("Because you watched ")) return "BASED ON YOUR HISTORY";
  return "CURATED COLLECTION";
}

export function ContentRow({
  title,
  movies,
  showProgress,
  priority = false,
}: {
  title: string;
  movies: Movie[];
  showProgress?: boolean;
  priority?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(true);
  const isLandscape = LANDSCAPE_ROWS.has(title);
  const isRanked = RANKED_ROWS.has(title);

  // Track scroll edges to show/hide gradient overlays and arrow buttons
  const updateScrollState = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 10);
    setCanScrollRight(el.scrollLeft < el.scrollWidth - el.clientWidth - 10);
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let rafId = 0;
    const scheduleUpdate = () => {
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        updateScrollState();
      });
    };
    el.addEventListener("scroll", scheduleUpdate, { passive: true });
    updateScrollState(); // initial check
    // Re-check when container is resized (e.g. window resize, panel open)
    const ro = new ResizeObserver(scheduleUpdate);
    ro.observe(el);
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      el.removeEventListener("scroll", scheduleUpdate);
      ro.disconnect();
    };
  }, [updateScrollState]);

  const scroll = (dir: 1 | -1) => {
    if (!ref.current) return;
    ref.current.scrollBy({ left: dir * ref.current.clientWidth * 0.8, behavior: "smooth" });
  };

  const seeAllLink = ROW_LINKS[title];
  const seeAllGenre = genreLink(title);

  const handleSeeAll = useCallback(() => {
    if (seeAllGenre) void navigate({ to: seeAllGenre.to, params: seeAllGenre.params });
    else if (seeAllLink)
      void navigate({ to: seeAllLink.to, search: seeAllLink.search as Record<string, string> });
    else void navigate({ to: "/browse" });
  }, [navigate, seeAllGenre, seeAllLink]);

  return (
    <section className="relative group/row py-3 sm:py-4">
      {/* Row header */}
      <div className="flex items-end justify-between px-4 md:px-10 mb-3.5 sm:mb-4 gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <div
            className="w-1 h-7 rounded-full shrink-0 transition-colors duration-500"
            style={{
              background: "linear-gradient(180deg, var(--accent) 0%, rgba(255,255,255,0.2) 100%)",
              boxShadow: "0 0 12px var(--accent)",
            }}
          />
          <div className="min-w-0">
            <p className="ame-kicker mb-0.5 truncate">{rowKickerForTitle(title)}</p>
            <h2 className="text-lg md:text-xl font-bold ame-display text-white truncate">
              {title}
            </h2>
          </div>
        </div>
        <button
          type="button"
          onClick={handleSeeAll}
          className="inline-flex items-center gap-1.5 rounded-full glass-pill px-3 py-1.5 text-xs font-semibold text-white/75 hover:text-white transition-all duration-200 group/seeall cursor-pointer shrink-0"
        >
          See all
          <ArrowRight className="h-3.5 w-3.5 transition-transform duration-200 group-hover/seeall:translate-x-0.5" />
        </button>
      </div>

      {/* Scrollable row */}
      <div className="relative">
        {/* Left edge gradient + arrow */}
        <div
          className={`absolute left-0 top-0 bottom-0 w-16 md:w-28 z-20 pointer-events-none transition-opacity duration-300 ${canScrollLeft ? "opacity-100" : "opacity-0"}`}
          style={{ background: "linear-gradient(to right, var(--bg-page) 10%, transparent 100%)" }}
        />
        <button
          type="button"
          onClick={() => scroll(-1)}
          aria-label="Scroll left"
          className={`hidden md:grid absolute left-3 top-1/2 -translate-y-1/2 z-30 h-10 w-10 place-items-center rounded-full glass-puck text-white transition-all duration-200 hover:scale-110 cursor-pointer ${canScrollLeft ? "opacity-100" : "opacity-0 pointer-events-none"}`}
        >
          <ChevronLeft className="h-5 w-5" />
        </button>

        {/* Cards */}
        <div
          ref={ref}
          data-lenis-prevent-horizontal=""
          className="flex gap-3 md:gap-3.5 overflow-x-auto scrollbar-hide row-scroll px-4 md:px-10 py-4 -my-4"
        >
          {movies.map((m, idx) => (
            <div key={`${m.mediaType ?? "movie"}:${m.id}`} className="shrink-0">
              <MovieCard
                movie={m}
                showProgress={showProgress}
                variant={isLandscape ? "landscape" : "poster"}
                rank={isRanked && idx < 10 ? idx + 1 : undefined}
                imageLoading={priority && idx < 8 ? "eager" : "lazy"}
              />
            </div>
          ))}
        </div>

        {/* Right edge gradient + arrow */}
        <div
          className={`absolute right-0 top-0 bottom-0 w-16 md:w-28 z-20 pointer-events-none transition-opacity duration-300 ${canScrollRight ? "opacity-100" : "opacity-0"}`}
          style={{ background: "linear-gradient(to left, var(--bg-page) 10%, transparent 100%)" }}
        />
        <button
          type="button"
          onClick={() => scroll(1)}
          aria-label="Scroll right"
          className={`hidden md:grid absolute right-3 top-1/2 -translate-y-1/2 z-30 h-10 w-10 place-items-center rounded-full glass-puck text-white transition-all duration-200 hover:scale-110 cursor-pointer ${canScrollRight ? "opacity-100" : "opacity-0 pointer-events-none"}`}
        >
          <ChevronRight className="h-5 w-5" />
        </button>
      </div>
    </section>
  );
}
