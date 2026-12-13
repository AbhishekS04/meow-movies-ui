import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouterState, useNavigate, Link } from "@tanstack/react-router";
import { m } from "motion/react";
import { useAmeGlass } from "@/lib/ame-theme";
import { LiquidGlassPanel } from "@/components/ui/LiquidGlassPanel";
import { DockIcon, type DockIconKey } from "@/components/layout/DockIcons";
import { useLiquidDockPhysics } from "@/hooks/useLiquidDockPhysics";

/**
 * MacDock — Floating frosted LiquidGlass navigation capsule with pure white icons,
 * 1:1 continuous drag-to-scrub, velocity squash/stretch, and spring snap physics.
 * Auto-hides in Theater routes (/watch/*, /party/*) and reveals on bottom-edge hover.
 */
export function MacDock() {
  const path = useRouterState({ select: (s) => s.location.pathname });
  const navigate = useNavigate();
  const glassConfig = useAmeGlass();
  const isTheaterRoute = path.startsWith("/watch") || path.startsWith("/party/");

  const [edgeHovered, setEdgeHovered] = useState(false);
  const [hiddenOnScroll, setHiddenOnScroll] = useState(false);

  useEffect(() => {
    setEdgeHovered(false);
    setHiddenOnScroll(false);
  }, [path]);

  useEffect(() => {
    if (typeof window === "undefined" || isTheaterRoute) return;
    let lastY = window.scrollY;
    let rafId = 0;
    const onScroll = () => {
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        const y = window.scrollY;
        const nearBottom = y + window.innerHeight >= document.documentElement.scrollHeight - 40;
        // Gently tuck dock only when actively scrolling down past hero; reveal on scroll up, top, or bottom
        if (nearBottom || y < lastY - 10 || y < 120) {
          setHiddenOnScroll(false);
        } else if (y > 260 && y > lastY + 18) {
          setHiddenOnScroll(true);
        }
        lastY = y;
      });
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      window.removeEventListener("scroll", onScroll);
    };
  }, [isTheaterRoute]);

  const isTucked = isTheaterRoute ? !edgeHovered : hiddenOnScroll && !edgeHovered;
  const iconPack = glassConfig.dockIconPack ?? "solar-duotone";

  const tabs = useMemo(
    () =>
      [
        {
          to: "/",
          label: "Home",
          iconKey: "home",
          active: path === "/",
        },
        {
          to: "/movies",
          label: "Movies",
          iconKey: "movies",
          active:
            path === "/movies" ||
            path === "/browse" ||
            path === "/trending" ||
            path.startsWith("/genres"),
        },
        {
          to: "/tv-shows",
          label: "TV Shows",
          iconKey: "tv",
          active: path === "/tv-shows" || path.startsWith("/tv/"),
        },
        {
          to: "/party",
          label: "Party",
          iconKey: "party",
          active: path === "/party" || path.startsWith("/party/"),
        },
        {
          to: "/my-list",
          label: "Library",
          iconKey: "library",
          active: path === "/my-list" || path === "/continue-watching",
        },
      ] as const,
    [path],
  );

  const activeIndex = tabs.findIndex((t) => t.active);

  const handleSelectIndex = useCallback(
    (index: number) => {
      const target = tabs[index];
      if (!target) return;
      void navigate({ to: target.to });
    },
    [navigate, tabs],
  );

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
    tabCount: tabs.length,
    onSelectIndex: handleSelectIndex,
  });

  const highlightedIndex = hoveredIndex ?? activeIndex;

  return (
    <>
      {/* Invisible bottom hover sensor (hover-capable pointer devices only) to reveal tucked dock */}
      {isTucked && (
        <div
          aria-hidden="true"
          onMouseEnter={() => setEdgeHovered(true)}
          className="hidden [@media(hover:hover)_and_(pointer:fine)]:block fixed bottom-0 inset-x-0 h-5 z-40 pointer-events-auto"
        />
      )}
      <nav
        aria-label="Primary dock navigation"
        aria-hidden={isTucked}
        onMouseEnter={() => setEdgeHovered(true)}
        onMouseLeave={() => setEdgeHovered(false)}
        className={`fixed bottom-0 inset-x-0 z-40 pointer-events-none flex items-center justify-center px-2 sm:px-4 transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          isTucked ? "translate-y-[115%] opacity-0" : "translate-y-0 opacity-100"
        }`}
        style={{
          paddingBottom: "calc(var(--safe-bottom) + 10px)",
          paddingTop: "6px",
        }}
      >
        <m.div
          style={{ x: dockElasticX }}
          className={`max-w-[calc(100vw-1rem)] ${isTucked ? "pointer-events-none" : "pointer-events-auto"}`}
        >
          <LiquidGlassPanel
            width="auto"
            borderRadius={999}
            bevelDepth={12}
            scale={14}
            aberration={0}
            frost={1.8}
            extraBlurPx={14}
            pauseDuringScroll
            className="soft-shadow"
            style={{ backgroundColor: "rgba(22, 23, 28, 0.42)" }}
          >
            <div
              ref={trackRef}
              {...handlers}
              className="relative flex items-center gap-0.5 sm:gap-1 p-1 sm:p-1.5 touch-none select-none cursor-grab active:cursor-grabbing"
            >
              {/* Continuous spring + velocity-stretched liquid glass selection pill */}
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
                        ? "rgba(255, 255, 255, 0.17)"
                        : "rgba(255, 255, 255, 0.13)",
                    border: isDragging
                      ? "1px solid rgba(255, 255, 255, 0.38)"
                      : "1px solid rgba(255, 255, 255, 0.26)",
                    boxShadow: isDragging
                      ? "inset 0 1px 0 rgba(255, 255, 255, 0.55), inset 0 -1px 0 rgba(255, 255, 255, 0.14), 0 8px 24px rgba(0, 0, 0, 0.35)"
                      : "inset 0 1px 0 rgba(255, 255, 255, 0.4), inset 0 -1px 0 rgba(255, 255, 255, 0.08), 0 4px 14px rgba(0, 0, 0, 0.24)",
                  }}
                />
              )}

              {tabs.map(({ to, label, iconKey }, idx) => {
                const isLit = highlightedIndex === idx;
                return (
                  <Link
                    key={to}
                    ref={setTabRef(idx)}
                    to={to}
                    preload="intent"
                    draggable={false}
                    aria-label={label}
                    className={`group relative z-10 flex flex-col items-center justify-center h-[46px] sm:h-[52px] min-w-[56px] sm:min-w-[70px] md:min-w-[76px] px-2 sm:px-3.5 md:px-4 rounded-full transition-colors duration-150 ${
                      isLit ? "text-white" : "text-white/85 hover:text-white"
                    }`}
                  >
                    <m.div
                      animate={{
                        scale: isLit ? (isDragging ? 1.12 : 1.06) : 1,
                        y: isLit ? -1 : 0,
                      }}
                      transition={{ type: "spring", stiffness: 460, damping: 26 }}
                      className="flex flex-col items-center"
                    >
                      <DockIcon
                        pack={iconPack}
                        name={iconKey}
                        className={`h-[19px] w-[19px] sm:h-[20px] sm:w-[20px] transition-all duration-150 ${
                          isLit
                            ? "text-white drop-shadow-[0_1px_10px_rgba(255,255,255,0.45)]"
                            : "text-white/90 group-hover:text-white"
                        }`}
                      />
                      <span className="text-[9px] sm:text-[10px] font-bold leading-[11px] sm:leading-[12px] mt-0.5 tracking-tight text-white whitespace-nowrap">
                        {label}
                      </span>
                    </m.div>
                  </Link>
                );
              })}
            </div>
          </LiquidGlassPanel>
        </m.div>
      </nav>
    </>
  );
}
