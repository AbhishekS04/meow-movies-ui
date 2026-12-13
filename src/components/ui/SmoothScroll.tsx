import { useEffect, useRef } from "react";
import { useRouterState } from "@tanstack/react-router";

type LenisInstance = import("lenis").default;

/**
 * SmoothScroll — Lazily loaded Lenis smooth scrolling for fine-pointer web desktops.
 * Skipped on coarse-pointer touch screens and reduced-motion environments
 * where native touch/momentum scrolling is faster and prevents gesture interference.
 */
export function SmoothScroll() {
  const lenisRef = useRef<LenisInstance | null>(null);
  const pathname = useRouterState({ select: (s) => s.location.pathname });

  useEffect(() => {
    if (typeof window === "undefined") return;
    const coarse = window.matchMedia?.("(pointer: coarse)")?.matches;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    if (coarse || reduced) return;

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
  }, []);

  // Reset scroll cleanly on route changes
  useEffect(() => {
    if (lenisRef.current) {
      lenisRef.current.scrollTo(0, { immediate: true });
    }
  }, [pathname]);

  return null;
}
