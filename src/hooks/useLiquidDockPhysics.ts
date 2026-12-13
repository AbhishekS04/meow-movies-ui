import { useCallback, useEffect, useRef, useState } from "react";
import { animate, useMotionValue, useTransform, useVelocity, type MotionValue } from "motion/react";

export interface DockTabMetric {
  left: number;
  width: number;
}

export interface UseLiquidDockPhysicsOptions {
  /** Index of the currently active route tab (-1 if none match). */
  activeIndex: number;
  /** Number of tabs in the dock. */
  tabCount: number;
  /** Called when the user drags/releases onto a tab index. */
  onSelectIndex: (index: number) => void;
  /** Optional callback whenever the scrubbed preview index changes (e.g. mobile haptics). */
  onHoverTabChange?: (index: number) => void;
}

export interface LiquidDockPhysicsResult {
  trackRef: React.RefObject<HTMLDivElement | null>;
  setTabRef: (index: number) => (el: HTMLElement | null) => void;
  puckX: MotionValue<number>;
  puckWidth: MotionValue<number>;
  puckScaleX: MotionValue<number>;
  puckScaleY: MotionValue<number>;
  dockElasticX: MotionValue<number>;
  isPressed: boolean;
  isDragging: boolean;
  hoveredIndex: number | null;
  hasMeasured: boolean;
  handlers: {
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => void;
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => void;
    onPointerUp: (e: React.PointerEvent<HTMLElement>) => void;
    onPointerCancel: (e: React.PointerEvent<HTMLElement>) => void;
    onClickCapture: (e: React.MouseEvent<HTMLElement>) => void;
  };
}

const SPRING_SNAP = {
  type: "spring" as const,
  stiffness: 420,
  damping: 29,
  mass: 0.82,
};

const SPRING_WIDTH = {
  type: "spring" as const,
  stiffness: 380,
  damping: 30,
  mass: 0.8,
};

function rubberBand(overshoot: number, limit = 18): number {
  const sign = overshoot < 0 ? -1 : 1;
  const abs = Math.abs(overshoot);
  return sign * ((abs * limit) / (abs + limit * 1.8));
}

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * useLiquidDockPhysics — Interactive iOS-grade spring + 1:1 pointer-scrub physics
 * for floating Liquid Glass dock capsules.
 *
 * - Normal clicks trigger instant route changes while the glass pill springs smoothly
 *   from its current position & velocity (100% interruptible mid-flight).
 * - Pressing and dragging > 5px locks into 1:1 continuous scrubbing across tabs,
 *   dynamically morphing pill width, applying velocity-based liquid squash/stretch,
 *   rubber-banding past edges, and momentum-snapping onto the target tab on release.
 */
export function useLiquidDockPhysics({
  activeIndex,
  tabCount,
  onSelectIndex,
  onHoverTabChange,
}: UseLiquidDockPhysicsOptions): LiquidDockPhysicsResult {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const tabElsRef = useRef<Array<HTMLElement | null>>([]);
  const metricsRef = useRef<DockTabMetric[]>([]);

  const puckX = useMotionValue(0);
  const puckWidth = useMotionValue(60);
  const dockElasticX = useMotionValue(0);
  const pressScale = useMotionValue(1);

  const puckVelocity = useVelocity(puckX);

  // Velocity-coupled liquid squash & stretch (clamped subtly so text/icons stay crisp)
  const puckScaleX = useTransform(() => {
    const v = Math.min(1800, Math.abs(puckVelocity.get()));
    const stretch = (v / 1800) * 0.13;
    return pressScale.get() * (1 + stretch);
  });

  const puckScaleY = useTransform(() => {
    const v = Math.min(1800, Math.abs(puckVelocity.get()));
    const squash = (v / 1800) * 0.06;
    return pressScale.get() * (1 - squash);
  });

  const [hasMeasured, setHasMeasured] = useState(false);
  const hasMeasuredRef = useRef(false);
  const [isPressed, setIsPressed] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);

  const dragStateRef = useRef<{
    active: boolean;
    pointerId: number;
    startClientX: number;
    startPuckX: number;
    didDrag: boolean;
    lastHoverIdx: number | null;
    suppressNextClick: boolean;
  }>({
    active: false,
    pointerId: -1,
    startClientX: 0,
    startPuckX: 0,
    didDrag: false,
    lastHoverIdx: null,
    suppressNextClick: false,
  });

  const setTabRef = useCallback(
    (index: number) => (el: HTMLElement | null) => {
      tabElsRef.current[index] = el;
    },
    [],
  );

  const measureTabs = useCallback((): DockTabMetric[] => {
    const track = trackRef.current;
    if (!track) return [];
    const trackRect = track.getBoundingClientRect();
    const list: DockTabMetric[] = [];
    for (let i = 0; i < tabCount; i++) {
      const el = tabElsRef.current[i];
      if (!el) continue;
      const r = el.getBoundingClientRect();
      list[i] = {
        left: r.left - trackRect.left,
        width: r.width,
      };
    }
    metricsRef.current = list;
    return list;
  }, [tabCount]);

  // Keep tab measurements synced on resize / font load
  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;

    const sync = () => {
      const list = measureTabs();
      const target = activeIndex >= 0 ? list[activeIndex] : undefined;
      if (target && !dragStateRef.current.active) {
        if (!hasMeasuredRef.current || prefersReducedMotion()) {
          puckX.set(target.left);
          puckWidth.set(target.width);
        } else {
          void animate(puckX, target.left, SPRING_SNAP);
          void animate(puckWidth, target.width, SPRING_WIDTH);
        }
        hasMeasuredRef.current = true;
        setHasMeasured(true);
      }
    };

    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(track);
    for (let i = 0; i < tabCount; i++) {
      const el = tabElsRef.current[i];
      if (el) ro.observe(el);
    }
    return () => ro.disconnect();
  }, [activeIndex, tabCount, measureTabs, puckX, puckWidth]);

  // Spring to activeIndex whenever route changes (interruptible mid-flight)
  useEffect(() => {
    const list = measureTabs();
    const target = activeIndex >= 0 ? list[activeIndex] : undefined;
    if (!target || dragStateRef.current.active) return;

    if (!hasMeasuredRef.current || prefersReducedMotion()) {
      puckX.set(target.left);
      puckWidth.set(target.width);
      hasMeasuredRef.current = true;
      setHasMeasured(true);
      return;
    }

    void animate(puckX, target.left, SPRING_SNAP);
    void animate(puckWidth, target.width, SPRING_WIDTH);
  }, [activeIndex, measureTabs, puckX, puckWidth]);

  const findNearestTab = useCallback((centerX: number, list: DockTabMetric[]): number => {
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < list.length; i++) {
      const m = list[i];
      if (!m) continue;
      const c = m.left + m.width / 2;
      const d = Math.abs(centerX - c);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    return bestIdx;
  }, []);

  const onPointerDown = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      if (e.button !== 0 && e.pointerType === "mouse") return;
      const list = measureTabs();
      if (list.length === 0) return;

      const track = trackRef.current;
      if (!track) return;

      const trackRect = track.getBoundingClientRect();
      const pointerLocalX = e.clientX - trackRect.left;
      const touchedIdx = findNearestTab(pointerLocalX, list);

      dragStateRef.current = {
        active: true,
        pointerId: e.pointerId,
        startClientX: e.clientX,
        startPuckX: puckX.get(),
        didDrag: false,
        lastHoverIdx: touchedIdx,
        suppressNextClick: false,
      };

      setIsPressed(true);
      if (!prefersReducedMotion()) {
        void animate(pressScale, 1.05, { type: "spring", stiffness: 520, damping: 28 });
      }
    },
    [measureTabs, findNearestTab, puckX, pressScale],
  );

  const onPointerMove = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      const ds = dragStateRef.current;
      if (!ds.active || e.pointerId !== ds.pointerId) return;

      const deltaX = e.clientX - ds.startClientX;
      const threshold = e.pointerType === "touch" ? 8 : 5;
      if (!ds.didDrag && Math.abs(deltaX) < threshold) return;

      const track = trackRef.current;
      if (!track) return;

      if (!ds.didDrag) {
        ds.didDrag = true;
        setIsDragging(true);
        try {
          track.setPointerCapture(e.pointerId);
        } catch {
          // ignore capture failure
        }
        // Jump smoothly onto pointer if user started dragging from an inactive tab
        const list = metricsRef.current;
        const trackRect = track.getBoundingClientRect();
        const localX = e.clientX - trackRect.left;
        const curWidth = puckWidth.get();
        const targetStart = localX - curWidth / 2;
        const first = list[0];
        const last = list[list.length - 1];
        if (first && last) {
          ds.startPuckX = Math.max(first.left, Math.min(last.left, targetStart)) - deltaX;
        }
      }

      const list = metricsRef.current.length ? metricsRef.current : measureTabs();
      const first = list[0];
      const last = list[list.length - 1];
      if (!first || !last) return;

      const rawX = ds.startPuckX + deltaX;
      const minX = first.left;
      const maxX = last.left + last.width - puckWidth.get();

      let clampedX = rawX;
      let elasticX = 0;
      if (rawX < minX) {
        const over = rawX - minX;
        clampedX = minX + rubberBand(over, 14);
        elasticX = rubberBand(over, 8);
      } else if (rawX > maxX) {
        const over = rawX - maxX;
        clampedX = maxX + rubberBand(over, 14);
        elasticX = rubberBand(over, 8);
      }

      puckX.set(clampedX);
      dockElasticX.set(elasticX);

      const center = clampedX + puckWidth.get() / 2;
      const nearest = findNearestTab(center, list);

      if (ds.lastHoverIdx !== nearest) {
        ds.lastHoverIdx = nearest;
        const nearestMetric = list[nearest];
        if (nearestMetric) {
          void animate(puckWidth, nearestMetric.width, {
            type: "spring",
            stiffness: 460,
            damping: 32,
          });
        }
        setHoveredIndex(nearest);
        onHoverTabChange?.(nearest);
      }
    },
    [measureTabs, findNearestTab, puckX, puckWidth, dockElasticX, onHoverTabChange],
  );

  const finishInteraction = useCallback(
    (e: React.PointerEvent<HTMLElement>, cancelled: boolean) => {
      const ds = dragStateRef.current;
      if (!ds.active || e.pointerId !== ds.pointerId) return;

      const wasDrag = ds.didDrag;
      ds.active = false;
      ds.didDrag = false;
      setIsPressed(false);
      setIsDragging(false);
      setHoveredIndex(null);

      try {
        if (trackRef.current?.hasPointerCapture(e.pointerId)) {
          trackRef.current.releasePointerCapture(e.pointerId);
        }
      } catch {
        // ignore
      }

      void animate(pressScale, 1, { type: "spring", stiffness: 450, damping: 26 });
      void animate(dockElasticX, 0, { type: "spring", stiffness: 460, damping: 26 });

      const list = metricsRef.current.length ? metricsRef.current : measureTabs();
      if (wasDrag && !cancelled && list.length > 0) {
        ds.suppressNextClick = true;
        // Project momentum slightly for natural flick-to-tab selection
        const vel = puckVelocity.get();
        const projectedCenter = puckX.get() + puckWidth.get() / 2 + vel * 0.065;
        const targetIdx = findNearestTab(projectedCenter, list);
        const target = list[targetIdx];
        if (target) {
          void animate(puckX, target.left, { ...SPRING_SNAP, velocity: vel });
          void animate(puckWidth, target.width, SPRING_WIDTH);
        }
        if (targetIdx !== activeIndex) {
          onSelectIndex(targetIdx);
        }
      } else if (!wasDrag) {
        // Released without dragging — keep puck resting on active tab
        const target = activeIndex >= 0 ? list[activeIndex] : undefined;
        if (target) {
          void animate(puckX, target.left, SPRING_SNAP);
          void animate(puckWidth, target.width, SPRING_WIDTH);
        }
      }
    },
    [
      activeIndex,
      dockElasticX,
      findNearestTab,
      measureTabs,
      onSelectIndex,
      pressScale,
      puckVelocity,
      puckWidth,
      puckX,
    ],
  );

  const onPointerUp = useCallback(
    (e: React.PointerEvent<HTMLElement>) => finishInteraction(e, false),
    [finishInteraction],
  );

  const onPointerCancel = useCallback(
    (e: React.PointerEvent<HTMLElement>) => finishInteraction(e, true),
    [finishInteraction],
  );

  const onClickCapture = useCallback((e: React.MouseEvent<HTMLElement>) => {
    if (dragStateRef.current.suppressNextClick) {
      dragStateRef.current.suppressNextClick = false;
      e.preventDefault();
      e.stopPropagation();
    }
  }, []);

  return {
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
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel,
      onClickCapture,
    },
  };
}
