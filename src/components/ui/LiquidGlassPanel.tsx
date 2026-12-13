import type { CSSProperties, ReactNode } from "react";
import { LiquidGlass } from "@/components/ui/liquid-glass";
import { useAmeTheme } from "@/lib/ame-theme";
import { cn } from "@/lib/utils";

interface LiquidGlassPanelProps {
  children: ReactNode;
  className?: string;
  contentClassName?: string;
  style?: CSSProperties;
  borderRadius?: number;
  width?: number | string;
  height?: number | string;
  /** Disable SVG refraction on very large containers or performance preset */
  largeSurface?: boolean;
  bevelDepth?: number;
  scale?: number;
  aberration?: number;
  frost?: number;
  tint?: number;
  pauseDuringScroll?: boolean;
  extraBlurPx?: number;
}

/**
 * LiquidGlassPanel — Optical Liquid Glass surface with Snell's-law rim refraction,
 * directional caustic highlights, and live Glass Tuner integration.
 * Automatically uses pure CSS Liquid Glass on oversized containers, performance
 * preset, Safari/Firefox, and reduced-transparency environments.
 */
export function LiquidGlassPanel({
  children,
  className,
  contentClassName,
  style,
  borderRadius = 22,
  width = "100%",
  height = "auto",
  largeSurface = false,
  bevelDepth,
  scale,
  aberration,
  frost,
  tint,
  pauseDuringScroll = false,
  extraBlurPx,
}: LiquidGlassPanelProps) {
  const { glassConfig } = useAmeTheme();
  const useRefraction =
    !largeSurface && glassConfig.preset !== "performance" && glassConfig.refractionDepth > 0;

  if (!useRefraction) {
    return (
      <div
        className={cn("glass-liquid relative overflow-hidden", className)}
        style={{ borderRadius: `${borderRadius}px`, width, height, ...style }}
      >
        {contentClassName ? <div className={contentClassName}>{children}</div> : children}
      </div>
    );
  }

  // Match Aceternity's crystal-clear water/lens refraction (no fog, no diagonal corner glare)
  const computedBevel = bevelDepth ?? Math.round(12 + glassConfig.refractionDepth * 10);
  const computedScale = scale ?? Math.round(24 + glassConfig.refractionDepth * 36);
  const computedAberration = glassConfig.chromaticDispersion
    ? (aberration ?? Number((2 + glassConfig.refractionDepth * 4).toFixed(2)))
    : 0;
  const computedFrost = frost ?? 0.4;
  const computedTint = tint ?? Math.min(0.12, Math.max(0.04, glassConfig.surfaceOpacity * 0.75));

  return (
    <LiquidGlass
      radius={borderRadius}
      scale={computedScale}
      bevelDepth={computedBevel}
      aberration={computedAberration}
      frost={computedFrost}
      tint={computedTint}
      pauseDuringScroll={pauseDuringScroll}
      extraBlurPx={extraBlurPx}
      contentClassName={contentClassName}
      className={cn(
        "border border-white/20 shadow-[inset_0_1px_0_rgba(255,255,255,0.28),0_20px_48px_rgba(0,0,0,0.45)]",
        className,
      )}
      style={{
        width,
        height,
        ...style,
      }}
    >
      {children}
    </LiquidGlass>
  );
}
