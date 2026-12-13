/**
 * Scroll position hook.
 * Provides both threshold-based boolean tracking (to prevent 60fps re-render thrashing)
 * and continuous scroll tracking.
 */
import { useState, useEffect } from "react";

/**
 * Returns true if the scroll position is at or past the given threshold.
 * Only triggers a React state update when crossing the boundary, eliminating
 * continuous re-renders during scrolling.
 */
export function useIsScrolled(threshold = 80): boolean {
  const [scrolled, setScrolled] = useState(() =>
    typeof window !== "undefined" ? window.scrollY >= threshold : false,
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    let rafId: number;

    const handler = () => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        const isPast = window.scrollY >= threshold;
        setScrolled((prev) => (prev !== isPast ? isPast : prev));
      });
    };

    window.addEventListener("scroll", handler, { passive: true });
    return () => {
      window.removeEventListener("scroll", handler);
      cancelAnimationFrame(rafId);
    };
  }, [threshold]);

  return scrolled;
}

/**
 * Continuous scroll position hook.
 * Throttled to ~60fps via requestAnimationFrame.
 */
export function useScrollPosition(): number {
  const [y, setY] = useState(0);

  useEffect(() => {
    if (typeof window === "undefined") return;
    let rafId: number;

    const handler = () => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => setY(window.scrollY));
    };

    window.addEventListener("scroll", handler, { passive: true });
    return () => {
      window.removeEventListener("scroll", handler);
      cancelAnimationFrame(rafId);
    };
  }, []);

  return y;
}
