import { useCallback } from "react";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { m } from "motion/react";
import { Home, Compass, Search, Bookmark, Users } from "lucide-react";
import { triggerHaptic } from "@/lib/mobile-bridge";
import { useLiquidDockPhysics } from "@/hooks/useLiquidDockPhysics";

const ITEMS = [
  { to: "/", label: "Home", icon: Home },
  { to: "/browse", label: "Browse", icon: Compass },
  { to: "/party", label: "Party", icon: Users },
  { to: "/search", label: "Search", icon: Search },
  { to: "/my-list", label: "My List", icon: Bookmark },
] as const;

export function BottomNav() {
  const path = useRouterState({ select: (s) => s.location.pathname });
  const navigate = useNavigate();
  const isTheaterRoute = path.startsWith("/watch") || path.startsWith("/party/");

  const activeIndex = ITEMS.findIndex((item) => item.to === path);

  const handleSelectIndex = useCallback(
    (index: number) => {
      const item = ITEMS[index];
      if (!item) return;
      void triggerHaptic();
      void navigate({ to: item.to });
    },
    [navigate],
  );

  const handleHoverTabChange = useCallback(() => {
    void triggerHaptic();
  }, []);

  const {
    trackRef,
    setTabRef,
    puckX,
    puckWidth,
    puckScaleX,
    puckScaleY,
    dockElasticX,
    isPressed,
    isDragging,
    hoveredIndex,
    hasMeasured,
    handlers,
  } = useLiquidDockPhysics({
    activeIndex,
    tabCount: ITEMS.length,
    onSelectIndex: handleSelectIndex,
    onHoverTabChange: handleHoverTabChange,
  });

  if (isTheaterRoute) return null;

  const highlightedIndex = hoveredIndex ?? activeIndex;

  return (
    <nav
      className="lg:hidden fixed bottom-0 inset-x-0 z-40 flex justify-center pointer-events-none"
      style={{ paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 12px)", paddingTop: "8px" }}
    >
      {/* Floating frosted liquid glass pill with 1:1 touch scrub & spring physics */}
      <m.div
        ref={trackRef}
        {...handlers}
        style={{ x: dockElasticX }}
        className="pointer-events-auto relative flex items-center gap-1 px-2 py-1.5 rounded-full glass-liquid soft-shadow touch-none select-none"
      >
        {(activeIndex >= 0 || isDragging) && (
          <m.span
            aria-hidden="true"
            className="pointer-events-none absolute top-1.5 bottom-1.5 left-0 rounded-full transition-[background-color,border-color,box-shadow,opacity] duration-150"
            style={{
              x: puckX,
              width: puckWidth,
              scaleX: puckScaleX,
              scaleY: puckScaleY,
              opacity: hasMeasured ? 1 : 0,
              backgroundColor: isDragging
                ? "rgba(255, 255, 255, 0.2)"
                : isPressed
                  ? "rgba(255, 255, 255, 0.16)"
                  : "rgba(255, 255, 255, 0.13)",
              border: isDragging
                ? "1px solid rgba(255, 255, 255, 0.36)"
                : "1px solid rgba(255, 255, 255, 0.24)",
              boxShadow: isDragging
                ? "inset 0 1px 0 rgba(255, 255, 255, 0.52), 0 8px 22px rgba(0, 0, 0, 0.34)"
                : "inset 0 1px 0 rgba(255, 255, 255, 0.38), 0 4px 12px rgba(0, 0, 0, 0.22)",
            }}
          />
        )}

        {ITEMS.map(({ to, label, icon: Icon }, idx) => {
          const active = highlightedIndex === idx;
          return (
            <Link
              key={to}
              ref={setTabRef(idx)}
              to={to}
              draggable={false}
              onClick={() => void triggerHaptic()}
              className={`relative z-10 flex flex-col items-center justify-center gap-0.5 px-4 py-1.5 rounded-full min-w-[54px] transition-colors duration-150 ${
                active ? "text-white" : "text-white/65 hover:text-white/90"
              }`}
              aria-label={label}
            >
              <m.div
                animate={{
                  scale: active ? (isDragging ? 1.14 : 1.08) : 1,
                  y: active ? -1 : 0,
                }}
                transition={{ type: "spring", stiffness: 460, damping: 26 }}
                className="flex flex-col items-center gap-0.5"
              >
                <Icon className="h-5 w-5 text-white" />
                <span
                  className={`text-[9px] font-semibold tracking-wide transition-opacity duration-150 ${
                    active ? "text-white opacity-100" : "opacity-0"
                  }`}
                  aria-hidden={!active}
                >
                  {label}
                </span>
              </m.div>
            </Link>
          );
        })}
      </m.div>
    </nav>
  );
}
