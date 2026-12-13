import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { LazyMotion, domAnimation } from "motion/react";
import { MacMenuBar } from "./MacMenuBar";
import { MacDock } from "./MacDock";
import { PwaStatusBanner } from "@/components/pwa/PwaStatusBanner";
import { SmoothScroll } from "@/components/ui/SmoothScroll";
import { useAmeTheme } from "@/lib/ame-theme";

const SpotlightCommand = lazy(() =>
  import("./SpotlightCommand").then((m) => ({ default: m.SpotlightCommand })),
);
const SoftAurora = lazy(() => import("@/components/SoftAurora"));

export function AppShell({ children }: { children: ReactNode }) {
  const [spotlightMounted, setSpotlightMounted] = useState(false);
  const { palette, glassConfig, isTrailerPlaying, spotlightOpen } = useAmeTheme();

  useEffect(() => {
    if (spotlightOpen && !spotlightMounted) setSpotlightMounted(true);
  }, [spotlightOpen, spotlightMounted]);

  return (
    <LazyMotion features={domAnimation}>
      <div className="relative min-h-dvh text-foreground selection:bg-primary/30 selection:text-white">
        {/* ── True Black Cinema Floor + Subtle Dynamic Artwork Ambient Glow ────── */}
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 -z-10 overflow-hidden transition-colors duration-700"
          style={{ backgroundColor: palette.pageHex }}
        >
          {/* Soft dynamic artwork aura blended over deep obsidian black (no blue/cyan wash) */}
          <div
            className="absolute inset-0 transition-all duration-700"
            style={{
              background: isTrailerPlaying
                ? `radial-gradient(ellipse 75% 48% at 24% 8%, rgba(${palette.liftedRgbTuple}, 0.18) 0%, transparent 62%), radial-gradient(ellipse 65% 48% at 85% 92%, rgba(${palette.liftedRgbTuple}, 0.12) 0%, transparent 64%)`
                : `radial-gradient(ellipse 70% 45% at 24% 6%, rgba(${palette.liftedRgbTuple}, 0.10) 0%, transparent 60%)`,
            }}
          />
          {/* Ultra-subtle WebGL SoftAurora shimmer strictly in active movie tone while trailers play */}
          {glassConfig.preset !== "performance" && isTrailerPlaying && (
            <div className="absolute inset-x-0 top-0 h-[48svh] mix-blend-screen transition-opacity duration-700 opacity-20">
              <Suspense fallback={null}>
                <SoftAurora
                  speed={0.42}
                  scale={1.4}
                  brightness={0.65}
                  color1={palette.liftedHex}
                  color2="#141418"
                  opacity={0.35}
                  enableMouseInteraction={false}
                  clickPulse={false}
                />
              </Suspense>
            </div>
          )}
        </div>

        <SmoothScroll />
        <PwaStatusBanner />
        <MacMenuBar />
        {spotlightMounted && (
          <Suspense fallback={null}>
            <SpotlightCommand />
          </Suspense>
        )}

        <main
          className="relative min-h-dvh"
          style={{
            paddingTop: "calc(4.5rem + var(--safe-top))",
            paddingBottom: "calc(5.75rem + var(--safe-bottom))",
          }}
        >
          {children}
        </main>

        <MacDock />
      </div>
    </LazyMotion>
  );
}
