"use client";

import { useEffect, useId, useRef, useState, type CSSProperties, type HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export type LiquidGlassProps = HTMLAttributes<HTMLDivElement> & {
  contentClassName?: string;
  /** Corner radius in px. Default 999 (pill). */
  radius?: number;
  /** Rim band that bends light, in px. */
  bevelDepth?: number;
  /** Displacement strength in px. */
  scale?: number;
  /** Chromatic aberration spread in px. */
  aberration?: number;
  /** Extra blur after refraction, in px. */
  frost?: number;
  /** White body tint 0–1. */
  tint?: number;
  /** Pause heavy SVG backdrop refraction while document is actively scrolling (120fps scroll lock). */
  pauseDuringScroll?: boolean;
  /** Optional frosted blur radius in px (for frosted dock capsules). Default 0.5 (clear Aceternity lens). */
  extraBlurPx?: number;
};

/**
 * Liquid glass surface. A Snell's-law displacement map bends whatever sits
 * behind the element through an SVG filter used as `backdrop-filter`, layered
 * with directional caustic specular highlights and inner meniscus depth.
 * Chromium refracts; Safari, Firefox and reduced-transparency fall back to
 * crisp frosted liquid glass with matching optical highlights.
 */
export function LiquidGlass({
  children,
  className,
  contentClassName,
  radius = 999,
  bevelDepth = 14,
  scale = 48,
  aberration = 4,
  frost = 0.4,
  tint = 0.08,
  pauseDuringScroll = false,
  extraBlurPx = 0.5,
  style,
  ...rest
}: LiquidGlassProps) {
  const reactId = useId().replace(/:/g, "");
  const rootRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [filter, setFilter] = useState<{ id: string; svg: string } | null>(null);
  const [mode, setMode] = useState<"pending" | "simple" | "opaque">("pending");
  const [scrolling, setScrolling] = useState(false);

  useEffect(() => {
    if (prefersReducedTransparency()) setMode("opaque");
    else if (isSafariLike() || !supportsUrlBackdropFilter()) setMode("simple");
  }, []);

  useEffect(() => {
    if (
      !pauseDuringScroll ||
      typeof window === "undefined" ||
      typeof MutationObserver === "undefined"
    ) {
      setScrolling(false);
      return;
    }
    const el = document.documentElement;
    const sync = () => setScrolling(el.classList.contains("is-scrolling"));
    sync();
    const mo = new MutationObserver(sync);
    mo.observe(el, { attributes: true, attributeFilter: ["class"] });
    return () => mo.disconnect();
  }, [pauseDuringScroll]);

  useEffect(() => {
    const el = rootRef.current;
    if (!el || mode !== "pending") return;
    const ro = new ResizeObserver(([entry]) => {
      if (!entry) return;
      // Border box, so the map matches the backdrop-filter layer.
      const box = entry.borderBoxSize?.[0];
      const width = box?.inlineSize ?? entry.contentRect.width;
      const height = box?.blockSize ?? entry.contentRect.height;
      const nextW = Math.max(1, Math.round(width));
      const nextH = Math.max(1, Math.round(height));
      setSize((prev) => (prev.w === nextW && prev.h === nextH ? prev : { w: nextW, h: nextH }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [mode]);

  // Keep Aceternity's lens refraction strong while clamping only on tiny (e.g. 48px) circles so edges don't tear
  const minDim = size.w > 0 && size.h > 0 ? Math.min(size.w, size.h) : 48;
  const effBevel = Math.min(bevelDepth, Math.max(8, Math.round(minDim * 0.36)));
  const effScale = Math.min(scale, Math.max(18, Math.round(minDim * 0.85)));
  const effAberration =
    aberration <= 0 ? 0 : Math.min(aberration, Math.max(1.5, Number((effScale * 0.14).toFixed(2))));
  const effFrost = Math.max(0, Math.min(1.5, frost));

  useEffect(() => {
    if (mode !== "pending" || size.w <= 1 || size.h <= 1) return;
    let cancelled = false;
    let idleHandle: number | null = null;
    let timeoutHandle: ReturnType<typeof setTimeout> | null = null;

    const run = async () => {
      // Keep 1:1 displacement precision up to 720px so docks/bars stay razor smooth
      const scaleFactor = Math.max(size.w, size.h) > 720 ? 0.75 : 1;
      const effW = Math.max(1, Math.round(size.w * scaleFactor));
      const effH = Math.max(1, Math.round(size.h * scaleFactor));
      const mapRadius = Math.min(radius * scaleFactor, effW / 2, effH / 2);
      const mapBevel = Math.min(effBevel * scaleFactor, Math.min(effW, effH) / 2);

      const mapUrl = await getCachedDisplacementBlobUrl({
        width: effW,
        height: effH,
        radius: mapRadius,
        bevelDepth: mapBevel,
        dpr: 1,
      });
      if (cancelled) return;

      // Deterministic id per geometry & optical params so browsers don't leak filter caches.
      const id = `lg-${reactId}-${size.w}x${size.h}-${Math.round(effScale)}-${Math.round(effAberration * 10)}-${Math.round(effFrost * 10)}`;
      setFilter({
        id,
        svg: buildFilterSvg({
          id,
          mapUrl,
          width: size.w,
          height: size.h,
          scale: effScale,
          aberration: effAberration,
          frost: effFrost,
        }),
      });
    };

    if (typeof window !== "undefined" && "requestIdleCallback" in window) {
      idleHandle = (
        window as unknown as {
          requestIdleCallback: (cb: () => void, opts?: { timeout: number }) => number;
        }
      ).requestIdleCallback(() => void run(), { timeout: 120 });
    } else {
      timeoutHandle = setTimeout(() => void run(), 16);
    }

    return () => {
      cancelled = true;
      if (idleHandle !== null && typeof window !== "undefined" && "cancelIdleCallback" in window) {
        (window as unknown as { cancelIdleCallback: (id: number) => void }).cancelIdleCallback(
          idleHandle,
        );
      }
      if (timeoutHandle !== null) clearTimeout(timeoutHandle);
    };
  }, [mode, size.w, size.h, radius, effBevel, effScale, effAberration, effFrost, reactId]);

  const backdrop =
    mode === "opaque"
      ? "none"
      : mode === "simple"
        ? "blur(20px) saturate(1.4)"
        : scrolling
          ? "blur(12px) saturate(1.5)"
          : filter
            ? `url(#${filter.id}) blur(${extraBlurPx}px) saturate(1.85) brightness(1.03)`
            : `blur(${Math.max(8, extraBlurPx)}px) saturate(1.6) brightness(1.03)`;

  const customBg = style?.backgroundColor ?? style?.background;

  return (
    <div
      ref={rootRef}
      data-refract={mode === "pending" && filter ? "true" : "false"}
      className={cn(
        "relative overflow-hidden",
        mode === "simple" && "bg-neutral-900/60",
        mode === "opaque" && "bg-neutral-900",
        className,
      )}
      style={{
        borderRadius: radius,
        ...(mode === "pending" && !customBg
          ? { backgroundColor: `rgb(255 255 255 / ${tint})` }
          : null),
        WebkitBackdropFilter: backdrop,
        backdropFilter: backdrop,
        ...style,
      }}
      {...rest}
    >
      {filter ? (
        <span
          key={filter.id}
          aria-hidden
          className="pointer-events-none absolute size-0 overflow-hidden"
          dangerouslySetInnerHTML={{ __html: filter.svg }}
        />
      ) : null}

      {contentClassName ? <div className={contentClassName}>{children}</div> : children}
    </div>
  );
}

function supportsUrlBackdropFilter() {
  if (typeof CSS === "undefined" || !CSS.supports) return false;
  return (
    CSS.supports("backdrop-filter", "url(#x)") || CSS.supports("-webkit-backdrop-filter", "url(#x)")
  );
}

function prefersReducedTransparency() {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia("(prefers-reduced-transparency: reduce)").matches;
}

function isSafariLike() {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent;
  return /Safari/.test(ua) && !/Chrome|Chromium|Edg|OPR/.test(ua);
}

/* ---------------------------------------------------------------------------
 * Displacement map
 * R = horizontal bend, G = vertical bend, B = rim specular, A = shape mask.
 * Neutral grey (128) means zero displacement.
 * ------------------------------------------------------------------------- */

type DisplacementOptions = {
  width: number;
  height: number;
  radius: number;
  bevelDepth: number;
  gain?: number;
  light?: { x: number; y: number };
  dpr?: number;
};

/** Signed distance to a rounded box centred at the origin. <0 inside. */
function sdRoundedBox(px: number, py: number, halfW: number, halfH: number, r: number) {
  const qx = Math.abs(px) - halfW + r;
  const qy = Math.abs(py) - halfH + r;
  const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  const inside = Math.min(Math.max(qx, qy), 0);
  return inside + outside - r;
}

/** Squircle-dome slope → Snell's-law bend. `x` = 0 at the rim, 1 at centre. */
function bendFromDepth(x: number) {
  const u = 1 - Math.min(1, Math.max(0, x));
  const denom = (1 - u ** 4) ** 0.75;
  if (denom < 1e-6) return 0;
  const thetaI = Math.atan(Math.min(u ** 3 / denom, 8));
  const sinT = Math.sin(thetaI) / 1.5;
  if (sinT >= 1) return Math.sin(thetaI);
  return Math.sin(thetaI - Math.asin(sinT));
}

/** φ(d) = ∫ bend along the distance from the rim. */
function buildPhiTable(bevelPx: number) {
  const n = Math.max(1, Math.ceil(bevelPx));
  const phi = new Float32Array(n + 1);
  for (let d = 1; d <= n; d++) phi[d] = phi[d - 1] + bendFromDepth(d / n);
  return phi;
}

function samplePhi(phi: Float32Array, depth: number) {
  const max = phi.length - 1;
  if (depth <= 0) return phi[0];
  if (depth >= max) return phi[max];
  const i = Math.floor(depth);
  const f = depth - i;
  return phi[i] * (1 - f) + phi[i + 1] * f;
}

function computeDisplacementData(opts: DisplacementOptions) {
  const dpr = opts.dpr ?? 1;
  const gain = opts.gain ?? 1.35;
  const light = opts.light ?? { x: -0.55, y: -0.85 };
  const lightLen = Math.hypot(light.x, light.y) || 1;
  const lx = light.x / lightLen;
  const ly = light.y / lightLen;

  const W = Math.max(1, Math.round(opts.width * dpr));
  const H = Math.max(1, Math.round(opts.height * dpr));
  const halfW = W / 2;
  const halfH = H / 2;
  const r = Math.min(opts.radius * dpr, halfW, halfH);
  const bevel = Math.max(1, opts.bevelDepth * dpr);
  const phi = buildPhiTable(bevel);

  // Height field over the shape, then displace along its gradient.
  const field = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    const py = y - halfH + 0.5;
    for (let x = 0; x < W; x++) {
      const d = sdRoundedBox(x - halfW + 0.5, py, halfW, halfH, r);
      field[y * W + x] = d > 0 ? 0 : samplePhi(phi, Math.min(bevel, -d));
    }
  }

  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    const py = y - halfH + 0.5;
    for (let x = 0; x < W; x++) {
      const px = x - halfW + 0.5;
      const i = (y * W + x) << 2;
      const d = sdRoundedBox(px, py, halfW, halfH, r);

      if (d > 0) {
        data[i] = data[i + 1] = data[i + 2] = 128;
        data[i + 3] = 0;
        continue;
      }

      const x0 = Math.max(0, x - 1);
      const x1 = Math.min(W - 1, x + 1);
      const y0 = Math.max(0, y - 1);
      const y1 = Math.min(H - 1, y + 1);
      const dPhiX = (field[y * W + x1] - field[y * W + x0]) / (x1 - x0 || 1);
      const dPhiY = (field[y1 * W + x] - field[y0 * W + x]) / (y1 - y0 || 1);

      // Cap so the rim compresses but never folds over itself.
      const dx = Math.max(-1, Math.min(1, dPhiX * gain));
      const dy = Math.max(-1, Math.min(1, dPhiY * gain));

      let specular = 0;
      if (d >= -bevel) {
        const gx =
          sdRoundedBox(px + 1, py, halfW, halfH, r) - sdRoundedBox(px - 1, py, halfW, halfH, r);
        const gy =
          sdRoundedBox(px, py + 1, halfW, halfH, r) - sdRoundedBox(px, py - 1, halfW, halfH, r);
        const len = Math.hypot(gx, gy) || 1;
        const dot = (gx / len) * lx + (gy / len) * ly;
        const rim = 1 - Math.min(1, -d / bevel);
        specular = (Math.max(0, dot) + Math.max(0, -dot) * 0.35) * rim;
      }

      data[i] = 128 + dx * 127;
      data[i + 1] = 128 + dy * 127;
      data[i + 2] = Math.round(specular * 255);
      data[i + 3] = 255;
    }
  }

  return { data, width: W, height: H };
}

const MAX_DISPLACEMENT_CACHE = 48;
const displacementMapCache = new Map<string, Promise<string>>();

function getCachedDisplacementBlobUrl(opts: DisplacementOptions): Promise<string> {
  const key = `${opts.width}x${opts.height}:${Math.round(opts.radius)}:${Math.round(opts.bevelDepth)}`;
  const hit = displacementMapCache.get(key);
  if (hit) {
    displacementMapCache.delete(key);
    displacementMapCache.set(key, hit);
    return hit;
  }
  const p = generateDisplacementBlobUrl(opts).catch((err) => {
    displacementMapCache.delete(key);
    throw err;
  });
  if (displacementMapCache.size >= MAX_DISPLACEMENT_CACHE) {
    const oldest = displacementMapCache.keys().next().value;
    if (oldest !== undefined) {
      const evicted = displacementMapCache.get(oldest);
      displacementMapCache.delete(oldest);
      if (evicted) {
        void evicted.then((url) => URL.revokeObjectURL(url)).catch(() => {});
      }
    }
  }
  displacementMapCache.set(key, p);
  return p;
}

/** PNG blob URL for feImage (WebKit rejects data: URIs inside feImage). */
async function generateDisplacementBlobUrl(opts: DisplacementOptions) {
  const { data, width, height } = computeDisplacementData(opts);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2d context unavailable");
  ctx.putImageData(new ImageData(data, width, height), 0, 0);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("Failed to encode displacement map");
  const url = URL.createObjectURL(blob);
  await new Promise<void>((resolve) => {
    const img = new Image();
    img.onload = img.onerror = () => resolve();
    img.src = url;
  });
  return url;
}

/* ---------------------------------------------------------------------------
 * SVG filter
 * ------------------------------------------------------------------------- */

type FilterOptions = {
  id: string;
  mapUrl: string;
  width: number;
  height: number;
  scale: number;
  aberration: number;
  frost: number;
};

function buildFilterSvg({ id, mapUrl, width, height, scale, aberration, frost }: FilterOptions) {
  const pad = Math.ceil(scale + aberration + 4);
  const px = (pad / Math.max(1, width)) * 100;
  const py = (pad / Math.max(1, height)) * 100;
  const region = `x="-${px.toFixed(3)}%" y="-${py.toFixed(3)}%" width="${(100 + 2 * px).toFixed(3)}%" height="${(100 + 2 * py).toFixed(3)}%"`;

  // Pixel-sized map matched to the lens; % units wash out the rim bend.
  const map = `<feImage href="${mapUrl}" xlink:href="${mapUrl}" x="0" y="0" width="${width}" height="${height}" result="map" preserveAspectRatio="none"/>`;
  const displace = (s: number, result: string) =>
    `<feDisplacementMap in="SourceGraphic" in2="map" scale="${s.toFixed(2)}" xChannelSelector="R" yChannelSelector="G" result="${result}"/>`;

  const body =
    aberration <= 0.1
      ? `${displace(scale, "rgb")}`
      : `${displace(scale + aberration, "dispR")}
  <feColorMatrix in="dispR" type="matrix" values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="red"/>
  ${displace(scale, "dispG")}
  <feColorMatrix in="dispG" type="matrix" values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0" result="green"/>
  ${displace(Math.max(0, scale - aberration), "dispB")}
  <feColorMatrix in="dispB" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0" result="blue"/>
  <feBlend in="red" in2="green" mode="screen" result="rg"/>
  <feBlend in="rg" in2="blue" mode="screen" result="rgb"/>`;

  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="0" height="0" aria-hidden="true" style="position:absolute;width:0;height:0;overflow:hidden"><filter id="${id}" color-interpolation-filters="sRGB" ${region}>
  ${map}
  ${body}
  <feGaussianBlur in="rgb" stdDeviation="${frost.toFixed(2)}" edgeMode="duplicate"/>
</filter></svg>`;
}
