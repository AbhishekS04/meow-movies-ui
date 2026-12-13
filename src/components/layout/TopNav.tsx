import { Link, useNavigate, useRouter, useRouterState } from "@tanstack/react-router";
import { Bell, Search, Menu, X, Users } from "lucide-react";
import { useState, useRef, useEffect, type FormEvent } from "react";
import { useLiveUserCount } from "@/hooks/useLiveUserCount";
import { useIsScrolled } from "@/hooks/useScrollPosition";

export function TopNav({ onMenu }: { onMenu?: () => void }) {
  const navigate = useNavigate();
  const router = useRouter();
  const path = useRouterState({ select: (s) => s.location.pathname });
  const [searchQ, setSearchQ] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const liveCount = useLiveUserCount();
  const isScrolled = useIsScrolled(80);

  // Nav is transparent when at top of the hero page, solid otherwise
  const isHeroPage = path === "/";
  const isTransparent = isHeroPage && !isScrolled;

  // Focus input when search bar opens on mobile
  useEffect(() => {
    if (searchOpen && inputRef.current) {
      inputRef.current.focus();
    }
  }, [searchOpen]);

  // Open search with "/" key — no searchOpen dep, uses state setter callback instead
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (
        e.key === "/" &&
        document.activeElement?.tagName !== "INPUT" &&
        document.activeElement?.tagName !== "TEXTAREA"
      ) {
        e.preventDefault();
        setSearchOpen((prev) => {
          if (!prev) {
            return true;
          }
          return prev;
        });
      }
      if (e.key === "Escape") {
        setSearchOpen(false);
        setSearchQ("");
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []); // stable — uses setter callbacks, no closure over searchOpen

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void navigate({ to: "/search", search: { q: searchQ } });
    setSearchOpen(false);
  };

  // Nav link active detection
  const navLinks = [
    { to: "/", label: "Home" },
    { to: "/movies", label: "Movies" },
    { to: "/tv-shows", label: "TV Shows" },
    { to: "/trending", label: "Trending" },
    { to: "/my-list", label: "My List" },
    { to: "/party", label: "Watch Party" },
  ] as const;

  return (
    <>
      {/* ── Main nav bar ── */}
      <header
        className={`fixed top-0 left-0 right-0 z-50 transition-all duration-500 ${
          isTransparent
            ? "bg-transparent border-transparent"
            : "glass-liquid-strong rounded-none border-x-0 border-t-0 border-b border-white/[0.12]"
        }`}
        style={{
          height: "calc(3.5rem + env(safe-area-inset-top, 0px))",
          paddingTop: "env(safe-area-inset-top, 0px)",
          ...(isTransparent
            ? {
                background:
                  "linear-gradient(to bottom, rgba(0,0,0,0.75) 0%, rgba(0,0,0,0.3) 60%, transparent 100%)",
              }
            : {}),
        }}
      >
        <div className="h-14 flex items-center gap-2 px-3 sm:px-5 md:px-8 max-w-full overflow-hidden">
          {/* Hamburger — mobile only */}
          <button
            onClick={onMenu}
            aria-label="Open menu"
            className={`lg:hidden h-9 w-9 grid place-items-center rounded-full hover:bg-white/10 active:bg-white/20 shrink-0 transition-colors ${
              searchOpen ? "hidden" : "grid"
            }`}
          >
            <Menu className="h-5 w-5" />
          </button>

          {/* Logo — icon always visible, wordmark hidden on mobile */}
          <Link
            to="/"
            preload="intent"
            className={`flex items-center gap-2 group shrink-0 transition-all duration-200 ${
              searchOpen ? "hidden sm:flex" : "flex"
            }`}
          >
            <img
              src="/icon-192x192.png"
              alt="MeowMovies logo"
              width={32}
              height={32}
              className="h-8 w-8 rounded-xl object-cover shadow-lg shadow-primary/30 group-hover:scale-105 transition-transform"
            />
            <span className="hidden sm:block text-sm font-bold tracking-tight whitespace-nowrap font-display">
              Meow<span className="text-primary">Movies</span>
            </span>
          </Link>

          {/* Desktop nav links */}
          <nav className="hidden lg:flex items-center gap-0.5 ml-4">
            {navLinks.map(({ to, label }) => {
              const active = path === to;
              return (
                <Link
                  key={to}
                  to={to}
                  preload="intent"
                  className={`relative px-3 py-1.5 text-sm font-medium rounded-full transition-all duration-200 ${
                    active ? "text-white" : "text-white/55 hover:text-white hover:bg-white/[0.08]"
                  }`}
                >
                  {label}
                  {active && (
                    <span className="absolute bottom-0 left-1/2 -translate-x-1/2 w-4 h-0.5 rounded-full bg-primary" />
                  )}
                </Link>
              );
            })}
          </nav>

          {/* Search bar — desktop always visible, mobile expands when open */}
          <form
            onSubmit={handleSubmit}
            className={`transition-all duration-200 ${
              searchOpen
                ? "flex-1 flex"
                : "hidden sm:block w-[200px] md:w-[300px] lg:w-[340px] ml-auto"
            }`}
          >
            <label className="relative flex items-center w-full">
              <Search className="absolute left-3 h-4 w-4 text-white/40 pointer-events-none" />
              <input
                ref={inputRef}
                type="search"
                value={searchQ}
                onChange={(e) => setSearchQ(e.target.value)}
                placeholder='Search movies, shows… ("/" to focus)'
                onFocus={() => {
                  void router.preloadRoute({ to: "/search", search: { q: "" } });
                }}
                className="w-full h-9 pl-9 pr-10 rounded-full bg-white/[0.07] border border-white/10 text-sm placeholder:text-white/30 focus:outline-none focus:border-primary/50 focus:bg-white/10 transition"
              />
              {searchQ && (
                <button
                  type="button"
                  onClick={() => setSearchQ("")}
                  aria-label="Clear search"
                  className="absolute right-1 h-7 w-7 grid place-items-center rounded-full bg-white/10 hover:bg-white/20 transition"
                >
                  <X className="h-3.5 w-3.5 text-white/70" />
                </button>
              )}
            </label>
          </form>

          {/* Spacer (only needed when search form is not flex-1) */}
          {!searchOpen && <div className="flex-1 lg:hidden" />}

          {/* Live user count — shown only when multiple real sessions are active */}
          {!searchOpen && liveCount > 1 && (
            <div
              id="live-user-count"
              suppressHydrationWarning
              className="hidden xs:flex items-center gap-1.5 px-2.5 h-7 rounded-full border border-emerald-500/25 bg-emerald-500/[0.08] shrink-0"
              title={`${liveCount.toLocaleString()} people watching right now`}
            >
              <span className="relative flex h-1.5 w-1.5">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-emerald-500" />
              </span>
              <span
                className="text-[11px] font-semibold text-emerald-400 tabular-nums"
                suppressHydrationWarning
              >
                {liveCount.toLocaleString()}
              </span>
              <Users className="h-3 w-3 text-emerald-400/70" />
            </div>
          )}

          {/* Mobile search toggle */}
          {!searchOpen && (
            <button
              onClick={() => setSearchOpen(true)}
              aria-label="Search"
              className="sm:hidden h-9 w-9 grid place-items-center rounded-full hover:bg-white/10 active:bg-white/20 transition-colors shrink-0"
            >
              <Search className="h-[18px] w-[18px]" />
            </button>
          )}

          {/* Mobile search close */}
          {searchOpen && (
            <button
              onClick={() => {
                setSearchOpen(false);
                setSearchQ("");
              }}
              aria-label="Close search"
              className="sm:hidden h-9 w-9 grid place-items-center rounded-full hover:bg-white/10 active:bg-white/20 transition-colors shrink-0"
            >
              <X className="h-[18px] w-[18px]" />
            </button>
          )}

          {/* Notification bell */}
          <Link
            to="/notifications"
            preload="intent"
            aria-label="Notifications"
            className={`relative h-9 w-9 grid place-items-center rounded-full hover:bg-white/10 transition-colors shrink-0 ${
              searchOpen ? "hidden sm:grid" : "grid"
            }`}
          >
            <Bell className="h-[18px] w-[18px]" />
            <span className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-primary" />
          </Link>
        </div>
      </header>
    </>
  );
}
