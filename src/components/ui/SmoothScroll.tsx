import { useEffect, useRef } from "react";
import { useRouterState } from "@tanstack/react-router";
import { useAmeTheme } from "@/lib/ame-theme";
import { isNativePlatform } from "@/lib/mobile-bridge";

type LenisInstance = import("lenis").default;

/**
 * SmoothScroll — Lazily loaded Lenis smooth scrolling.
 * Deferred off initial hydration bundle so main JS stays small; pauses card
 * hover popups during active scroll bursts.
 */
export function SmoothScroll() {
  const { isWebDesktopExperience } = useAmeTheme();
  const lenisRef = useRef<LenisInstance | null>(null);
  const pathname = useRouterState({ select: (s) => s.location.pathname });

  useEffect(() => {
    if (!isWebDesktopExperience || isNativePlatform() || typeof window === "undefined") return;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    if (reduced) return;

    let cancelled = false;
    let scrollIdleTimer: ReturnType<typeof setTimeout> | null = null;
    let instance: LenisInstance | null = null;
    let onLenisScroll: (() => void) | null = null;

    const init = async () => {
      const { default: Lenis } = await import("lenis");
      if (cancelled) return;

      const lenis = new Lenis({
        lerp: 0.14,
        smoothWheel: true,
        wheelMultiplier: 1,
        touchMultiplier: 1,
        autoRaf: true,
        prevent: (node) =>
          Boolean(
            node.closest(
              '[role="dialog"], [data-slot="dialog-popup"], [data-slot="command-list"], [data-slot="popover-popup"], [data-slot="select-popup"], [data-dock-menu], .scrollbar-thin, iframe',
            ),
          ),
      });

      instance = lenis;
      lenisRef.current = lenis;

      let scrollingActive = false;
      onLenisScroll = () => {
        if (!scrollingActive) {
          scrollingActive = true;
          document.documentElement.classList.add("is-scrolling");
        }
        if (scrollIdleTimer) clearTimeout(scrollIdleTimer);
        scrollIdleTimer = setTimeout(() => {
          scrollingActive = false;
          document.documentElement.classList.remove("is-scrolling");
        }, 140);
      };

      lenis.on("scroll", onLenisScroll);
    };

    const timer = setTimeout(() => {
      void init();
    }, 120);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      document.documentElement.classList.remove("is-scrolling");
      if (scrollIdleTimer) clearTimeout(scrollIdleTimer);
      if (instance && onLenisScroll) instance.off("scroll", onLenisScroll);
      instance?.destroy();
      lenisRef.current = null;
    };
  }, [isWebDesktopExperience]);

  // Reset scroll cleanly on route changes
  useEffect(() => {
    if (lenisRef.current) {
      lenisRef.current.scrollTo(0, { immediate: true });
    }
  }, [pathname]);

  return null;
}
