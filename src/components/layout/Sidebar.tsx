import { Link, useRouterState } from "@tanstack/react-router";
import {
  Home,
  Film,
  Tv,
  Flame,
  Sparkles,
  Layers,
  Heart,
  Play,
  Settings,
  X,
  Search,
  Compass,
  Users,
} from "lucide-react";

const ITEMS = [
  { to: "/", label: "Home", icon: Home },
  { to: "/search", label: "Search", icon: Search },
  { to: "/browse", label: "Browse", icon: Compass },
  { to: "/party", label: "Watch Party", icon: Users },
  { to: "/movies", label: "Movies", icon: Film },
  { to: "/tv-shows", label: "TV Shows", icon: Tv },
  { to: "/trending", label: "Trending", icon: Flame },
  { to: "/new-releases", label: "New Releases", icon: Sparkles },
  { to: "/genres", label: "Genres", icon: Layers },
  { to: "/my-list", label: "My List", icon: Heart },
  { to: "/continue-watching", label: "Continue", icon: Play },
  { to: "/profile", label: "Settings", icon: Settings },
] as const;

export function Sidebar({
  open,
  onClose,
  expanded,
  onToggle,
}: {
  open: boolean;
  onClose: () => void;
  expanded: boolean;
  onToggle: () => void;
}) {
  const path = useRouterState({ select: (s) => s.location.pathname });

  return (
    <>
      {/* Mobile backdrop */}
      <div
        onClick={onClose}
        className={`lg:hidden fixed inset-0 z-40 bg-black/70 backdrop-blur-sm transition-opacity duration-300 ${
          open ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none"
        }`}
      />
      <aside
        className={`fixed z-50 lg:z-30 top-0 lg:top-[calc(3.5rem+env(safe-area-inset-top,0px))] bottom-0 left-0
          glass-liquid-strong rounded-none border-y-0 border-l-0 border-r border-white/[0.12]
          transition-[width,transform] duration-300 ease-in-out
          ${open ? "translate-x-0" : "-translate-x-full lg:translate-x-0"}
          ${expanded ? "w-64" : "w-64 lg:w-[76px]"}`}
        /* Desktop only: hover to expand */
        onMouseEnter={() => {
          if (typeof window !== "undefined" && window.matchMedia("(min-width: 1024px)").matches) {
            if (!expanded) onToggle();
          }
        }}
        onMouseLeave={() => {
          if (typeof window !== "undefined" && window.matchMedia("(min-width: 1024px)").matches) {
            if (expanded) onToggle();
          }
        }}
      >
        {/* Mobile header with logo + close */}
        <div className="lg:hidden flex items-center justify-between px-4 h-16 border-b border-border/60 shrink-0">
          <div className="flex items-center gap-2.5">
            <img
              src="/icon-192x192.png"
              alt="MeowMovies logo"
              width={32}
              height={32}
              className="h-8 w-8 rounded-xl object-cover shadow-lg shadow-primary/30"
            />
            <span className="text-sm font-bold tracking-tight">
              Meow<span className="text-primary">Movies</span>
            </span>
          </div>
          <button
            onClick={onClose}
            aria-label="Close menu"
            className="h-9 w-9 grid place-items-center rounded-full hover:bg-white/10 active:bg-white/20 transition-colors"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Nav items */}
        <nav
          className="p-3 space-y-0.5 mt-2 overflow-y-auto scrollbar-hide"
          style={{ maxHeight: "calc(100dvh - 4rem)" }}
        >
          {ITEMS.map(({ to, label, icon: Icon }) => {
            const active = path === to;
            return (
              <Link
                key={to}
                to={to}
                preload="intent"
                onClick={onClose}
                className={`flex items-center gap-3 h-11 px-3 rounded-xl group transition-all duration-150 relative
                  ${
                    active
                      ? "bg-primary/15 text-white"
                      : "text-muted-foreground hover:text-white hover:bg-white/5 active:bg-white/10"
                  }`}
              >
                {active && (
                  <span className="absolute left-0 top-2 bottom-2 w-[3px] rounded-r bg-primary" />
                )}
                <Icon
                  className={`h-5 w-5 shrink-0 transition-colors ${active ? "text-primary" : ""}`}
                />
                {/* Labels: always visible on mobile (when drawer is open),
                    hidden on collapsed desktop, visible on expanded desktop */}
                <span
                  className={`text-sm font-medium whitespace-nowrap overflow-hidden transition-[opacity,max-width] duration-200
                    lg:opacity-0 lg:max-w-0 ${expanded ? "lg:opacity-100 lg:max-w-[160px]" : ""}`}
                  aria-hidden={!open && !expanded}
                >
                  {label}
                </span>
              </Link>
            );
          })}
        </nav>
      </aside>
    </>
  );
}
