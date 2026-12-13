import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Capacitor } from "@capacitor/core";
import {
  DEFAULT_ARTWORK_PALETTE,
  useArtworkPalette,
  type ArtworkPalette,
} from "@/hooks/useDominantColor";
import type { DockIconPack } from "@/components/layout/DockIcons";

export type GlassPreset = "liquid-prism" | "frosted-obsidian" | "crystal-aura" | "performance";

export interface GlassConfig {
  preset: GlassPreset;
  vibrancy: number;
  blurRadius: number;
  surfaceOpacity: number;
  highlightOpacity: number;
  tintStrength: number;
  refractionDepth: number;
  chromaticDispersion: boolean;
  dockIconPack?: DockIconPack;
}

export const GLASS_PRESETS: Record<
  GlassPreset,
  { label: string; description: string; config: GlassConfig }
> = {
  "liquid-prism": {
    label: "Liquid Prism",
    description: "Refractive macOS glass with caustic specular rim & subtle prism dispersion.",
    config: {
      preset: "liquid-prism",
      vibrancy: 1.75,
      blurRadius: 20,
      surfaceOpacity: 0.09,
      highlightOpacity: 0.26,
      tintStrength: 0.18,
      refractionDepth: 0.5,
      chromaticDispersion: true,
    },
  },
  "frosted-obsidian": {
    label: "Frosted Obsidian",
    description: "Deep nocturnal studio glass with velvety frost & crisp rim contrast.",
    config: {
      preset: "frosted-obsidian",
      vibrancy: 1.45,
      blurRadius: 26,
      surfaceOpacity: 0.14,
      highlightOpacity: 0.2,
      tintStrength: 0.1,
      refractionDepth: 0.3,
      chromaticDispersion: false,
    },
  },
  "crystal-aura": {
    label: "Crystal Aura",
    description: "Ultra-clear luminous glass with bold vibrancy & artwork prism glow.",
    config: {
      preset: "crystal-aura",
      vibrancy: 2.05,
      blurRadius: 16,
      surfaceOpacity: 0.06,
      highlightOpacity: 0.34,
      tintStrength: 0.28,
      refractionDepth: 0.72,
      chromaticDispersion: true,
    },
  },
  performance: {
    label: "Fast Translucent",
    description: "Lightweight CSS liquid glass without SVG refraction for older GPUs.",
    config: {
      preset: "performance",
      vibrancy: 1.4,
      blurRadius: 14,
      surfaceOpacity: 0.12,
      highlightOpacity: 0.22,
      tintStrength: 0.12,
      refractionDepth: 0,
      chromaticDispersion: false,
    },
  },
};

const STORAGE_KEY = "meow-ame-glass-v1";

function getDefaultGlassConfig(): GlassConfig {
  if (typeof window === "undefined") {
    return GLASS_PRESETS["liquid-prism"].config;
  }
  // On native Android WebView, reduced-motion/transparency, or very low-core devices,
  // SVG feDisplacementMap + heavy backdrop-filter degrades scroll fps. Default to Fast Translucent.
  const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false;
  const reducedTransparency =
    window.matchMedia?.("(prefers-reduced-transparency: reduce)")?.matches ?? false;
  const lowCores =
    typeof navigator !== "undefined" &&
    typeof navigator.hardwareConcurrency === "number" &&
    navigator.hardwareConcurrency <= 2;

  if (Capacitor.isNativePlatform() || reducedMotion || reducedTransparency || lowCores) {
    return GLASS_PRESETS.performance.config;
  }
  return GLASS_PRESETS["liquid-prism"].config;
}

function loadInitialGlassConfig(): GlassConfig {
  const fallback = getDefaultGlassConfig();
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<GlassConfig>;
    return { ...fallback, ...parsed };
  } catch {
    return fallback;
  }
}

interface AmeActionsContextValue {
  setActiveArtwork: (src: string | undefined) => void;
  setPreviewArtwork: (src: string | undefined) => void;
  setTrailerPlaying: (playing: boolean) => void;
  updateGlassConfig: (patch: Partial<GlassConfig>) => void;
  applyGlassPreset: (preset: GlassPreset) => void;
  resetGlassConfig: () => void;
  setSpotlightOpen: (open: boolean | ((prev: boolean) => boolean)) => void;
  isWebDesktopExperience: boolean;
}

interface AmePaletteContextValue {
  palette: ArtworkPalette;
  isTrailerPlaying: boolean;
}

interface AmeThemeContextValue extends AmeActionsContextValue, AmePaletteContextValue {
  glassConfig: GlassConfig;
  spotlightOpen: boolean;
}

const AmeActionsContext = createContext<AmeActionsContextValue | null>(null);
const AmePaletteContext = createContext<AmePaletteContextValue | null>(null);
const AmeGlassContext = createContext<GlassConfig | null>(null);
const AmeSpotlightContext = createContext<boolean>(false);

export function AmeThemeProvider({ children }: { children: ReactNode }) {
  const [artworkSrc, setArtworkSrc] = useState<string | undefined>(undefined);
  const [previewArtworkSrc, setPreviewArtworkSrc] = useState<string | undefined>(undefined);
  const [isTrailerPlaying, setIsTrailerPlaying] = useState(false);
  const [glassConfig, setGlassConfig] = useState<GlassConfig>(GLASS_PRESETS["liquid-prism"].config);
  const [spotlightOpen, setSpotlightOpen] = useState(false);

  useEffect(() => {
    setGlassConfig(loadInitialGlassConfig());
  }, []);

  const palette = useArtworkPalette(previewArtworkSrc || artworkSrc);
  const [isDesktopViewport, setIsDesktopViewport] = useState(true);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(min-width: 768px)");
    const sync = () => setIsDesktopViewport(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  const isWebDesktopExperience = !Capacitor.isNativePlatform() && isDesktopViewport;

  const setActiveArtwork = useCallback((src: string | undefined) => {
    setArtworkSrc(src);
  }, []);

  const setPreviewArtwork = useCallback((src: string | undefined) => {
    setPreviewArtworkSrc(src);
  }, []);

  const setTrailerPlaying = useCallback((playing: boolean) => {
    setIsTrailerPlaying(playing);
  }, []);

  const updateGlassConfig = useCallback((patch: Partial<GlassConfig>) => {
    setGlassConfig((prev) => {
      const next = { ...prev, ...patch };
      if (typeof window !== "undefined") {
        try {
          window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
        } catch {
          // ignore quota
        }
      }
      return next;
    });
  }, []);

  const applyGlassPreset = useCallback((preset: GlassPreset) => {
    setGlassConfig((prev) => {
      const next: GlassConfig = {
        ...GLASS_PRESETS[preset].config,
        dockIconPack: prev.dockIconPack ?? "solar-duotone",
      };
      if (typeof window !== "undefined") {
        try {
          window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
        } catch {
          // ignore quota
        }
      }
      return next;
    });
  }, []);

  const resetGlassConfig = useCallback(() => {
    applyGlassPreset("liquid-prism");
  }, [applyGlassPreset]);

  const lastPaletteRef = useRef<string>("");
  useEffect(() => {
    if (typeof document === "undefined") return;
    const sig = `${palette.liftedHex}|${palette.onAccent}|${palette.liftedRgbTuple}|${palette.pageHex}`;
    if (lastPaletteRef.current === sig) return;
    lastPaletteRef.current = sig;
    const root = document.documentElement.style;
    root.setProperty("--ame-accent", palette.liftedHex);
    root.setProperty("--ame-on-accent", palette.onAccent);
    root.setProperty("--ame-accent-rgb", palette.liftedRgbTuple);
    root.setProperty("--ame-page-bg", palette.pageHex);
    root.setProperty("--primary", palette.liftedHex);
    root.setProperty("--primary-foreground", palette.onAccent);
    root.setProperty("--ring", palette.liftedHex);
  }, [palette]);

  const lastGlassRef = useRef<string>("");
  useEffect(() => {
    if (typeof document === "undefined") return;
    const sig = `${glassConfig.blurRadius}|${glassConfig.vibrancy}|${glassConfig.surfaceOpacity}|${glassConfig.highlightOpacity}|${glassConfig.tintStrength}|${glassConfig.refractionDepth}`;
    if (lastGlassRef.current === sig) return;
    lastGlassRef.current = sig;
    const root = document.documentElement.style;
    root.setProperty("--glass-blur", `${glassConfig.blurRadius}px`);
    root.setProperty("--glass-vibrancy", String(glassConfig.vibrancy));
    root.setProperty("--glass-surface-opacity", String(glassConfig.surfaceOpacity));
    root.setProperty(
      "--glass-surface-strong",
      String(Math.min(0.35, glassConfig.surfaceOpacity + 0.06)),
    );
    root.setProperty("--glass-rim-opacity", String(glassConfig.highlightOpacity));
    root.setProperty("--glass-tint-strength", String(glassConfig.tintStrength));
    root.setProperty("--glass-lens-depth", String(glassConfig.refractionDepth));
  }, [glassConfig]);

  // Global Spotlight Cmd+K / Ctrl+K shortcut
  useEffect(() => {
    if (!isWebDesktopExperience) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSpotlightOpen((prev) => !prev);
      } else if (
        e.key === "/" &&
        document.activeElement?.tagName !== "INPUT" &&
        document.activeElement?.tagName !== "TEXTAREA" &&
        !(document.activeElement as HTMLElement | null)?.isContentEditable
      ) {
        e.preventDefault();
        setSpotlightOpen(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isWebDesktopExperience]);

  const actionsValue = useMemo<AmeActionsContextValue>(
    () => ({
      setActiveArtwork,
      setPreviewArtwork,
      setTrailerPlaying,
      updateGlassConfig,
      applyGlassPreset,
      resetGlassConfig,
      setSpotlightOpen,
      isWebDesktopExperience,
    }),
    [
      setActiveArtwork,
      setPreviewArtwork,
      setTrailerPlaying,
      updateGlassConfig,
      applyGlassPreset,
      resetGlassConfig,
      isWebDesktopExperience,
    ],
  );

  const paletteValue = useMemo<AmePaletteContextValue>(
    () => ({ palette, isTrailerPlaying }),
    [palette, isTrailerPlaying],
  );

  return (
    <AmeActionsContext.Provider value={actionsValue}>
      <AmeGlassContext.Provider value={glassConfig}>
        <AmeSpotlightContext.Provider value={spotlightOpen}>
          <AmePaletteContext.Provider value={paletteValue}>{children}</AmePaletteContext.Provider>
        </AmeSpotlightContext.Provider>
      </AmeGlassContext.Provider>
    </AmeActionsContext.Provider>
  );
}

const NOOP_ACTIONS: AmeActionsContextValue = {
  setActiveArtwork: () => {},
  setPreviewArtwork: () => {},
  setTrailerPlaying: () => {},
  updateGlassConfig: () => {},
  applyGlassPreset: () => {},
  resetGlassConfig: () => {},
  setSpotlightOpen: () => {},
  isWebDesktopExperience: true,
};

export function useAmeActions(): AmeActionsContextValue {
  return useContext(AmeActionsContext) ?? NOOP_ACTIONS;
}

export function useAmePalette(): AmePaletteContextValue {
  return (
    useContext(AmePaletteContext) ?? {
      palette: DEFAULT_ARTWORK_PALETTE,
      isTrailerPlaying: false,
    }
  );
}

export function useAmeGlass(): GlassConfig {
  return useContext(AmeGlassContext) ?? GLASS_PRESETS["liquid-prism"].config;
}

export function useAmeSpotlight(): boolean {
  return useContext(AmeSpotlightContext);
}

export function useAmeTheme(): AmeThemeContextValue {
  const actions = useAmeActions();
  const { palette, isTrailerPlaying } = useAmePalette();
  const glassConfig = useAmeGlass();
  const spotlightOpen = useAmeSpotlight();

  return useMemo<AmeThemeContextValue>(
    () => ({
      ...actions,
      palette,
      isTrailerPlaying,
      glassConfig,
      spotlightOpen,
    }),
    [actions, palette, isTrailerPlaying, glassConfig, spotlightOpen],
  );
}
