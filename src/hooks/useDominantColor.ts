/**
 * Dominant artwork color extraction & Ame Design System color derivation.
 *
 * Implements Ame's `liftFor` (lifted dark-mode accent) and `pageColorFor`
 * (70% mix toward #0A0A0C PageFloor) with an LRU cache (64 entries) and
 * graceful fallback to Ame default lilac (#7C5CE6).
 */

import { useState, useEffect } from "react";
import { Capacitor } from "@capacitor/core";
import { SITE_URL } from "@/lib/site-url";

export type RgbColor = { r: number; g: number; b: number };

export interface ArtworkPalette {
  raw: RgbColor;
  lifted: RgbColor;
  liftedHex: string;
  liftedRgbTuple: string;
  ambientRgba: string;
  pageHex: string;
  accent: string;
  onAccent: string;
  accentSoft: string;
  accentBorder: string;
  glowBg: string;
}

const MAX_COLOR_ENTRIES = 64;
const DEFAULT_ACCENT: RgbColor = { r: 161, g: 161, b: 170 }; // neutral silver-zinc default
const PAGE_FLOOR: RgbColor = { r: 6, g: 6, b: 8 }; // #060608 deep cinema black

const colorCache = new Map<string, ArtworkPalette>();

function clamp255(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function rgbToHex({ r, g, b }: RgbColor): string {
  return "#" + [r, g, b].map((v) => clamp255(v).toString(16).padStart(2, "0")).join("");
}

function relativeLuminance({ r, g, b }: RgbColor): number {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function lerpRgb(a: RgbColor, b: RgbColor, t: number): RgbColor {
  return {
    r: clamp255(a.r + (b.r - a.r) * t),
    g: clamp255(a.g + (b.g - a.g) * t),
    b: clamp255(a.b + (b.b - a.b) * t),
  };
}

/** Ame `liftFor`: ensures dark-mode accent has sufficient luminance above #0D0E11 */
export function liftAccentForDark(base: RgbColor): RgbColor {
  const bgLum = 0.004;
  const floor = bgLum + 0.16;
  const lum = relativeLuminance(base);
  if (lum < floor) {
    const mix = Math.max(0, Math.min(1, (floor - lum) * 2));
    return lerpRgb(base, { r: 255, g: 255, b: 255 }, mix);
  }
  return base;
}

/** Ame `pageColorFor(accent)`: subtle 93% mix toward #060608 deep black */
export function pageColorForAccent(accent: RgbColor): RgbColor {
  return lerpRgb(accent, PAGE_FLOOR, 0.93);
}

export function onAccentForColor(color: RgbColor): string {
  // WCAG relative luminance threshold (~0.34 gives crisp contrast for both white & black text)
  return relativeLuminance(color) > 0.34 ? "#060608" : "#ffffff";
}

export function buildPalette(raw: RgbColor): ArtworkPalette {
  const lifted = liftAccentForDark(raw);
  const soft = lerpRgb(lifted, { r: 255, g: 255, b: 255 }, 0.35);
  const page = pageColorForAccent(lifted);
  const hex = rgbToHex(lifted);
  const tuple = `${lifted.r}, ${lifted.g}, ${lifted.b}`;
  return {
    raw,
    lifted,
    liftedHex: hex,
    liftedRgbTuple: tuple,
    ambientRgba: `rgba(${tuple}, 0.28)`,
    pageHex: rgbToHex(page),
    accent: hex,
    onAccent: onAccentForColor(lifted),
    accentSoft: rgbToHex(soft),
    accentBorder: `rgba(${tuple}, 0.35)`,
    glowBg: `rgba(${tuple}, 0.16)`,
  };
}

export const DEFAULT_ARTWORK_PALETTE: ArtworkPalette = {
  raw: PAGE_FLOOR,
  lifted: DEFAULT_ACCENT,
  liftedHex: "#a1a1aa",
  liftedRgbTuple: "161, 161, 170",
  ambientRgba: "rgba(255, 255, 255, 0.08)",
  pageHex: "#060608",
  accent: "#e4e4e7",
  onAccent: "#060608",
  accentSoft: "#ffffff",
  accentBorder: "rgba(255, 255, 255, 0.22)",
  glowBg: "rgba(255, 255, 255, 0.06)",
};

function setColorCache(key: string, val: ArtworkPalette) {
  if (colorCache.size >= MAX_COLOR_ENTRIES && !colorCache.has(key)) {
    const oldest = colorCache.keys().next().value;
    if (oldest !== undefined) colorCache.delete(oldest);
  }
  colorCache.set(key, val);
}

function toCorsFriendlySrc(src: string): string {
  // Always downsample TMDB artwork to w92 for 48x48 palette extraction (~95% less egress),
  // and route through our CORS-safe proxy so Canvas getImageData never taints.
  if (typeof window === "undefined") return src;
  const downsized = src
    .replace(/(\/t\/p\/)(?:w\d+|h\d+|original)(\/)/, "$1w92$2")
    .replace(/(\/api\/tmdb-img\/)(?:w\d+|h\d+|original)(\/)/, "$1w92$2");
  if (downsized.startsWith("https://image.tmdb.org/t/p/")) {
    const prefix = Capacitor.isNativePlatform() ? `${SITE_URL}/api/tmdb-img/` : "/api/tmdb-img/";
    return downsized.replace("https://image.tmdb.org/t/p/", prefix);
  }
  return downsized;
}

export function extractArtworkPalette(src: string, signal?: AbortSignal): Promise<ArtworkPalette> {
  if (colorCache.has(src)) return Promise.resolve(colorCache.get(src)!);

  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve(DEFAULT_ARTWORK_PALETTE);
      return;
    }
    const img = new Image();
    img.crossOrigin = "anonymous";
    const onAbort = () => {
      img.onload = null;
      img.onerror = null;
      img.src = "";
      resolve(DEFAULT_ARTWORK_PALETTE);
    };
    signal?.addEventListener("abort", onAbort, { once: true });

    img.onload = () => {
      signal?.removeEventListener("abort", onAbort);
      try {
        const canvas = document.createElement("canvas");
        const SIZE = 48;
        canvas.width = SIZE;
        canvas.height = SIZE;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx) {
          resolve(DEFAULT_ARTWORK_PALETTE);
          return;
        }

        ctx.drawImage(img, 0, 0, SIZE, SIZE);

        let data: ImageData;
        try {
          data = ctx.getImageData(0, 0, SIZE, SIZE);
        } catch {
          setColorCache(src, DEFAULT_ARTWORK_PALETTE);
          resolve(DEFAULT_ARTWORK_PALETTE);
          return;
        }

        const pixels = data.data;
        let maxScore = -1;
        let rSum = 0,
          gSum = 0,
          bSum = 0,
          count = 0;
        let bestR = DEFAULT_ACCENT.r,
          bestG = DEFAULT_ACCENT.g,
          bestB = DEFAULT_ACCENT.b;

        for (let i = 0; i < pixels.length; i += 4) {
          const r = pixels[i],
            g = pixels[i + 1],
            b = pixels[i + 2],
            a = pixels[i + 3];
          if (a < 100) continue;

          count++;
          rSum += r;
          gSum += g;
          bSum += b;

          const max = Math.max(r, g, b);
          const min = Math.min(r, g, b);
          const sat = max === 0 ? 0 : (max - min) / max;
          const lum = (r * 0.299 + g * 0.587 + b * 0.114) / 255;

          // Avoid Spotify-like harsh neon greens per Ame comment; prefer rich cinematic tones
          const hueScore = sat * (1 - Math.abs(lum - 0.5) * 0.7);
          if (sat > 0.22 && lum > 0.14 && lum < 0.86 && hueScore > maxScore) {
            maxScore = hueScore;
            bestR = r;
            bestG = g;
            bestB = b;
          }
        }

        if (maxScore < 0 && count > 0) {
          bestR = Math.round(rSum / count);
          bestG = Math.round(gSum / count);
          bestB = Math.round(bSum / count);
        }

        const palette = buildPalette({ r: bestR, g: bestG, b: bestB });
        setColorCache(src, palette);
        resolve(palette);
      } catch {
        resolve(DEFAULT_ARTWORK_PALETTE);
      }
    };

    img.onerror = () => {
      signal?.removeEventListener("abort", onAbort);
      setColorCache(src, DEFAULT_ARTWORK_PALETTE);
      resolve(DEFAULT_ARTWORK_PALETTE);
    };

    img.src = toCorsFriendlySrc(src);
  });
}

export function useArtworkPalette(src: string | undefined): ArtworkPalette {
  const [palette, setPalette] = useState<ArtworkPalette>(() =>
    src && colorCache.has(src) ? colorCache.get(src)! : DEFAULT_ARTWORK_PALETTE,
  );

  useEffect(() => {
    if (!src || typeof window === "undefined") {
      setPalette(DEFAULT_ARTWORK_PALETTE);
      return;
    }
    const ac = new AbortController();
    void extractArtworkPalette(src, ac.signal).then((p) => {
      if (!ac.signal.aborted) setPalette(p);
    });
    return () => {
      ac.abort();
    };
  }, [src]);

  return palette;
}

export function useDominantColor(src: string | undefined): string {
  return useArtworkPalette(src).ambientRgba;
}
