import { createFileRoute, Link } from "@tanstack/react-router";
import {
  Crown,
  Clock,
  Heart,
  Bell,
  ChevronRight,
  Download,
  CheckCircle2,
  RefreshCw,
  Sparkles,
  Smartphone,
  Sliders,
  RotateCcw,
  Activity,
  Pencil,
  Check,
  Dices,
} from "lucide-react";
import { ContentRow } from "@/components/ContentRow";
import { useState, useEffect, useMemo } from "react";
import { MOVIES, type Movie } from "@/data/movies";
import { useWatchlist } from "@/lib/watchlist";
import { useInProgress, useWatchTelemetry } from "@/lib/watchProgress";
import {
  PROFILE_ACCENT_SWATCHES,
  PROFILE_AVATAR_EMOJIS,
  getProfileInitials,
  saveUserProfile,
  useUserProfile,
} from "@/lib/user-profile";
import { formatCinemaHandle, generateCinemaName } from "@/lib/identity-names";
import { usePwaInstall } from "@/hooks/usePwaInstall";
import { updateManager, type UpdateState } from "@/lib/updater/update-manager";
import { isNativePlatform, triggerHaptic } from "@/lib/mobile-bridge";
import {
  resolveInProgressConcurrently,
  resolveWatchlistConcurrently,
  type InProgressMovie,
} from "@/lib/movie-resolver";
import { GLASS_PRESETS, type GlassPreset, useAmeTheme } from "@/lib/ame-theme";
import CountUp from "@/components/CountUp";
import ShinyText from "@/components/ShinyText";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { ProgressiveBlur } from "@/components/ui/progressive-blur";
import { LiquidGlassPanel } from "@/components/ui/LiquidGlassPanel";
import { DOCK_ICON_PACKS, DockIcon, type DockIconPack } from "@/components/layout/DockIcons";
import { toastManager } from "@/components/ui/toast";

export const Route = createFileRoute("/profile")({
  head: () => ({ meta: [{ title: "Profile — MeowMovies" }] }),
  component: ProfilePage,
});

function ProfilePage() {
  const { canInstall, isInstalled, install } = usePwaInstall();
  const [updateState, setUpdateState] = useState<UpdateState>(() => updateManager.getState());
  const watchlistIds = useWatchlist();
  const [watchlist, setWatchlist] = useState<Movie[]>([]);
  const inProgress = useInProgress();
  const [continueWatching, setContinueWatching] = useState<InProgressMovie[]>([]);
  const recentlyRecommended = MOVIES.slice(0, 12);

  const profile = useUserProfile();
  const telemetry = useWatchTelemetry(168);
  const [editingProfile, setEditingProfile] = useState(false);
  const [draftName, setDraftName] = useState(profile.name);
  const [draftHandle, setDraftHandle] = useState(profile.handle);
  const [draftEmoji, setDraftEmoji] = useState(profile.avatarEmoji);
  const [draftColor, setDraftColor] = useState(profile.accentColor);

  useEffect(() => {
    setDraftName(profile.name);
    setDraftHandle(profile.handle);
    setDraftEmoji(profile.avatarEmoji);
    setDraftColor(profile.accentColor);
  }, [profile]);

  const {
    palette,
    setActiveArtwork,
    glassConfig,
    updateGlassConfig,
    applyGlassPreset,
    resetGlassConfig,
  } = useAmeTheme();

  const cover = MOVIES[0]?.backdrop;

  useEffect(() => {
    setActiveArtwork(cover);
    return () => setActiveArtwork(undefined);
  }, [cover, setActiveArtwork]);

  useEffect(() => {
    return updateManager.subscribe(setUpdateState);
  }, []);

  const handleManualCheck = async () => {
    void triggerHaptic();
    await updateManager.checkForUpdates({ silent: false });
  };

  useEffect(() => {
    const signal = { cancelled: false };
    void resolveInProgressConcurrently(inProgress, signal).then((resolved) => {
      if (!signal.cancelled) setContinueWatching(resolved);
    });
    return () => {
      signal.cancelled = true;
    };
  }, [inProgress]);

  useEffect(() => {
    const signal = { cancelled: false };
    void resolveWatchlistConcurrently(watchlistIds, signal).then((resolved) => {
      if (!signal.cancelled) setWatchlist(resolved);
    });
    return () => {
      signal.cancelled = true;
    };
  }, [watchlistIds]);

  const topGenres = useMemo(() => {
    const counts = new Map<string, number>();
    for (const m of [...continueWatching, ...watchlist]) {
      for (const g of m.genres) {
        counts.set(g, (counts.get(g) ?? 0) + 1);
      }
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([g]) => g);
  }, [continueWatching, watchlist]);

  const stats = [
    { label: "In List", value: watchlistIds.length },
    { label: "Continuing", value: inProgress.length },
    { label: "Min Watched", value: telemetry.totalMinutes },
    { label: "Day Streak", value: telemetry.currentStreakDays },
  ];

  return (
    <div className="page-enter">
      <div className="relative h-48 sm:h-60 md:h-72 -mt-20 overflow-hidden">
        {cover ? (
          <img
            src={cover}
            alt=""
            className="absolute inset-0 h-full w-full object-cover opacity-55"
          />
        ) : (
          <div className="absolute inset-0 bg-gradient-to-br from-[#F43F5E]/35 via-[#7C5CE6]/30 to-[#0A0A0C]" />
        )}
        <div
          className="absolute inset-0"
          style={{
            background:
              "linear-gradient(180deg, rgba(10,10,12,0.45) 0%, rgba(10,10,12,0.72) 60%, var(--bg-page) 100%)",
          }}
        />
        <ProgressiveBlur position="bottom" height="36%" />
      </div>

      <div className="px-4 md:px-12 -mt-20 relative z-10 max-w-6xl mx-auto">
        <div className="flex flex-col md:flex-row md:items-end gap-6">
          <div
            className="h-28 w-28 md:h-36 md:w-36 rounded-3xl grid place-items-center text-3xl md:text-5xl font-black text-white glass-liquid-strong ring-2 ring-white/25 shadow-2xl ame-display shrink-0"
            style={{
              background: `linear-gradient(135deg, ${profile.accentColor}cc 0%, ${palette.liftedHex}88 100%)`,
            }}
          >
            {profile.avatarEmoji || getProfileInitials(profile.name)}
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-3 flex-wrap">
              <h1 className="text-3xl md:text-4xl font-bold ame-display text-white">
                {profile.name}
              </h1>
              <span className="inline-flex items-center gap-1.5 px-3 h-7 rounded-full glass-pill text-xs font-bold text-amber-300">
                <Crown className="h-3.5 w-3.5 text-amber-300" />
                <ShinyText
                  text={profile.badge}
                  color="#fcd34d"
                  shineColor="#ffffff"
                  speed={3}
                  trigger="loop"
                />
              </span>
              <button
                type="button"
                onClick={() => setEditingProfile((v) => !v)}
                className="inline-flex items-center gap-1.5 h-7 px-3 rounded-full glass-pill text-xs font-semibold text-white/80 hover:text-white hover:bg-white/15 transition cursor-pointer"
              >
                <Pencil className="h-3 w-3" />
                {editingProfile ? "Close" : "Edit Profile"}
              </button>
            </div>
            <p className="text-white/60 mt-1 text-sm md:text-base">
              {profile.handle} · Synced with Watch Party
            </p>

            {topGenres.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 mt-3">
                <span className="ame-kicker mr-1">Top Taste:</span>
                {topGenres.map((g) => (
                  <span
                    key={g}
                    className="px-2.5 py-0.5 rounded-full glass-pill text-[11px] font-medium text-white/85"
                  >
                    {g}
                  </span>
                ))}
              </div>
            )}

            <div className="flex gap-6 sm:gap-8 mt-5 flex-wrap">
              {stats.map((s) => (
                <div key={s.label}>
                  <p className="text-2xl sm:text-3xl font-bold text-white tabular-nums">
                    <CountUp to={s.value} duration={0.8} trigger="load" />
                  </p>
                  <p className="ame-kicker mt-0.5">{s.label}</p>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Inline Profile Customizer */}
        {editingProfile && (
          <div className="mt-6 rounded-3xl glass-liquid-strong p-5 sm:p-6 space-y-4 border border-white/15 animate-fade-in">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="ame-kicker">Identity &amp; Party Sync</p>
                <h2 className="text-base font-bold ame-display text-white">Customize Profile</h2>
              </div>
              <button
                type="button"
                onClick={() => {
                  saveUserProfile({
                    name: draftName,
                    handle: draftHandle,
                    avatarEmoji: draftEmoji,
                    accentColor: draftColor,
                  });
                  setEditingProfile(false);
                  toastManager.add({
                    title: "Profile updated",
                    description: "Display name & avatar synced with Watch Party.",
                    type: "success",
                  });
                }}
                className="inline-flex items-center gap-1.5 h-9 px-4 rounded-full text-xs font-bold cursor-pointer transition"
                style={{ backgroundColor: palette.liftedHex, color: palette.onAccent }}
              >
                <Check className="h-3.5 w-3.5" /> Save Changes
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-white/75">Display Name</span>
                <div className="flex items-center gap-2">
                  <input
                    value={draftName}
                    onChange={(e) => setDraftName(e.target.value)}
                    maxLength={32}
                    className="flex-1 h-10 px-3.5 rounded-xl bg-white/[0.06] border border-white/15 text-sm text-white focus:outline-none focus:ring-2 focus:ring-white/25"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const nextName = generateCinemaName(draftName);
                      setDraftName(nextName);
                      if (draftHandle.endsWith("@meow.tv")) {
                        setDraftHandle(formatCinemaHandle(nextName));
                      }
                    }}
                    title="Shuffle cinema name"
                    aria-label="Shuffle cinema name"
                    className="h-10 px-3 rounded-xl glass-pill border border-white/15 text-xs font-medium text-white/85 hover:text-white hover:bg-white/15 inline-flex items-center gap-1.5 transition cursor-pointer shrink-0"
                  >
                    <Dices className="h-4 w-4 text-primary" />
                    <span>Reroll</span>
                  </button>
                </div>
              </label>
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-white/75">Handle</span>
                <input
                  value={draftHandle}
                  onChange={(e) => setDraftHandle(e.target.value)}
                  maxLength={40}
                  className="w-full h-10 px-3.5 rounded-xl bg-white/[0.06] border border-white/15 text-sm text-white focus:outline-none focus:ring-2 focus:ring-white/25"
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-6 pt-1">
              <div className="space-y-1.5">
                <span className="block text-xs font-medium text-white/75">Avatar Badge</span>
                <div className="flex flex-wrap gap-1.5">
                  {PROFILE_AVATAR_EMOJIS.map((em) => (
                    <button
                      type="button"
                      key={em || "initials"}
                      onClick={() => setDraftEmoji(em)}
                      className={`h-9 min-w-9 px-2 rounded-xl border text-sm font-bold transition cursor-pointer ${
                        draftEmoji === em
                          ? "bg-white text-black border-white"
                          : "bg-white/[0.06] border-white/15 text-white hover:bg-white/[0.12]"
                      }`}
                    >
                      {em || getProfileInitials(draftName)}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <span className="block text-xs font-medium text-white/75">Profile Color</span>
                <div className="flex flex-wrap gap-2">
                  {PROFILE_ACCENT_SWATCHES.map((sw) => (
                    <button
                      type="button"
                      key={sw.hex}
                      title={sw.label}
                      onClick={() => setDraftColor(sw.hex)}
                      className={`h-8 w-8 rounded-full border-2 transition cursor-pointer ${
                        draftColor === sw.hex ? "border-white scale-110" : "border-white/20"
                      }`}
                      style={{ backgroundColor: sw.hex }}
                    />
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Quick links */}
        <div className="mt-8 grid grid-cols-1 sm:grid-cols-3 gap-3">
          {[
            { label: "Continue Watching", icon: Clock, to: "/continue-watching" as const },
            { label: "My List", icon: Heart, to: "/my-list" as const },
            { label: "Notifications", icon: Bell, to: "/notifications" as const },
          ].map((it) => (
            <Link
              key={it.label}
              to={it.to}
              className="group flex items-center gap-3.5 p-4 rounded-2xl glass-liquid hover:bg-white/[0.11] transition"
            >
              <div
                className="h-10 w-10 grid place-items-center rounded-xl glass-pill"
                style={{ color: palette.liftedHex }}
              >
                <it.icon className="h-5 w-5" />
              </div>
              <span className="font-semibold text-white flex-1 truncate">{it.label}</span>
              <ChevronRight className="h-4 w-4 text-white/45 group-hover:translate-x-1 transition" />
            </Link>
          ))}
        </div>

        {/* Watch Activity Heatmap + Liquid Glass Tuner */}
        <div className="mt-6 grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Watch Heatmap */}
          <div className="lg:col-span-5 rounded-3xl glass-liquid p-5 sm:p-6 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between gap-2 mb-4">
                <div>
                  <p className="ame-kicker mb-0.5">Real Playback Telemetry</p>
                  <h2 className="text-lg font-bold ame-display text-white flex items-center gap-2">
                    <Activity className="h-4 w-4" style={{ color: palette.liftedHex }} />
                    Watch Activity
                  </h2>
                </div>
                <span className="rounded-full glass-pill px-2.5 py-1 text-[11px] font-medium text-white/70">
                  {telemetry.activeDays} active day{telemetry.activeDays === 1 ? "" : "s"}
                </span>
              </div>

              <div className="grid grid-flow-col grid-rows-7 gap-1.5 overflow-x-auto pb-2 scrollbar-hide">
                {telemetry.cells.map((cell) => (
                  <div
                    key={cell.date}
                    title={cell.label}
                    className="h-3 w-3 rounded-[4px] border border-white/[0.06] transition-transform hover:scale-125"
                    style={{
                      backgroundColor:
                        cell.level === 0
                          ? "rgba(255,255,255,0.05)"
                          : `rgba(${palette.liftedRgbTuple}, ${0.22 + cell.level * 0.19})`,
                      boxShadow:
                        cell.level >= 3
                          ? `0 0 8px rgba(${palette.liftedRgbTuple}, 0.45)`
                          : undefined,
                    }}
                  />
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between pt-4 mt-4 border-t border-white/[0.08] text-[11px] text-white/50">
              <span>Less</span>
              <div className="flex items-center gap-1">
                {[0, 1, 2, 3, 4].map((lvl) => (
                  <span
                    key={lvl}
                    className="h-2.5 w-2.5 rounded-[3px] border border-white/[0.08]"
                    style={{
                      backgroundColor:
                        lvl === 0
                          ? "rgba(255,255,255,0.06)"
                          : `rgba(${palette.liftedRgbTuple}, ${0.22 + lvl * 0.19})`,
                    }}
                  />
                ))}
              </div>
              <span>More</span>
            </div>
          </div>

          {/* Interactive macOS Liquid Glass Tuner */}
          <LiquidGlassPanel className="lg:col-span-7" borderRadius={24} largeSurface>
            <div className="p-5 sm:p-6 space-y-5">
              <div className="flex items-start justify-between gap-3 flex-wrap">
                <div>
                  <p className="ame-kicker mb-0.5">Appearance Studio</p>
                  <h2 className="text-lg font-bold ame-display text-white flex items-center gap-2">
                    <Sliders className="h-4 w-4" style={{ color: palette.liftedHex }} />
                    Liquid Glass Tuner
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    resetGlassConfig();
                    toastManager.add({
                      title: "Reset glass preset",
                      description: "Restored Liquid Prism defaults.",
                      type: "info",
                    });
                  }}
                  className="inline-flex items-center gap-1.5 rounded-full glass-pill px-3 py-1 text-xs font-medium text-white/75 hover:text-white cursor-pointer transition"
                >
                  <RotateCcw className="h-3 w-3" /> Reset
                </button>
              </div>

              {/* Presets */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {(Object.keys(GLASS_PRESETS) as GlassPreset[]).map((key) => {
                  const preset = GLASS_PRESETS[key];
                  const active = glassConfig.preset === key;
                  return (
                    <button
                      type="button"
                      key={key}
                      onClick={() => {
                        applyGlassPreset(key);
                        toastManager.add({
                          title: `${preset.label} applied`,
                          type: "success",
                        });
                      }}
                      className={`rounded-2xl px-3 py-2 text-left border transition cursor-pointer ${
                        active
                          ? "bg-white/[0.16] border-white/40 text-white shadow-sm"
                          : "bg-white/[0.04] border-white/10 text-white/70 hover:bg-white/[0.08] hover:text-white"
                      }`}
                    >
                      <p className="text-xs font-semibold truncate">{preset.label}</p>
                      <p className="text-[10px] text-white/45 truncate mt-0.5">
                        {preset.config.blurRadius}px blur
                      </p>
                    </button>
                  );
                })}
              </div>

              {/* Sliders */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4">
                <div className="space-y-2">
                  <div className="flex justify-between text-xs">
                    <span className="text-white/75 font-medium">Blur Radius</span>
                    <span className="text-white font-semibold tabular-nums">
                      {glassConfig.blurRadius}px
                    </span>
                  </div>
                  <Slider
                    min={4}
                    max={40}
                    step={1}
                    value={[glassConfig.blurRadius]}
                    getAriaLabel={() => "Glass blur radius"}
                    onValueChange={(val) =>
                      updateGlassConfig({
                        blurRadius: Array.isArray(val) ? val[0] : Number(val),
                      })
                    }
                  />
                </div>

                <div className="space-y-2">
                  <div className="flex justify-between text-xs">
                    <span className="text-white/75 font-medium">Vibrancy</span>
                    <span className="text-white font-semibold tabular-nums">
                      {glassConfig.vibrancy.toFixed(2)}×
                    </span>
                  </div>
                  <Slider
                    min={1}
                    max={2.4}
                    step={0.05}
                    value={[glassConfig.vibrancy]}
                    getAriaLabel={() => "Glass vibrancy"}
                    onValueChange={(val) =>
                      updateGlassConfig({
                        vibrancy: Array.isArray(val) ? val[0] : Number(val),
                      })
                    }
                  />
                </div>

                <div className="space-y-2">
                  <div className="flex justify-between text-xs">
                    <span className="text-white/75 font-medium">Artwork Tint</span>
                    <span className="text-white font-semibold tabular-nums">
                      {Math.round(glassConfig.tintStrength * 100)}%
                    </span>
                  </div>
                  <Slider
                    min={0}
                    max={0.45}
                    step={0.02}
                    value={[glassConfig.tintStrength]}
                    getAriaLabel={() => "Glass artwork tint"}
                    onValueChange={(val) =>
                      updateGlassConfig({
                        tintStrength: Array.isArray(val) ? val[0] : Number(val),
                      })
                    }
                  />
                </div>

                <div className="space-y-2">
                  <div className="flex justify-between text-xs">
                    <span className="text-white/75 font-medium">Specular Rim</span>
                    <span className="text-white font-semibold tabular-nums">
                      {Math.round(glassConfig.highlightOpacity * 100)}%
                    </span>
                  </div>
                  <Slider
                    min={0.05}
                    max={0.5}
                    step={0.02}
                    value={[glassConfig.highlightOpacity]}
                    getAriaLabel={() => "Specular rim highlight"}
                    onValueChange={(val) =>
                      updateGlassConfig({
                        highlightOpacity: Array.isArray(val) ? val[0] : Number(val),
                      })
                    }
                  />
                </div>

                <div className="space-y-2 sm:col-span-2">
                  <div className="flex justify-between text-xs">
                    <span className="text-white/75 font-medium">Refraction Depth</span>
                    <span className="text-white font-semibold tabular-nums">
                      {Math.round(glassConfig.refractionDepth * 100)}%
                    </span>
                  </div>
                  <Slider
                    min={0}
                    max={1}
                    step={0.05}
                    value={[glassConfig.refractionDepth]}
                    getAriaLabel={() => "Optical refraction depth"}
                    onValueChange={(val) =>
                      updateGlassConfig({
                        refractionDepth: Array.isArray(val) ? val[0] : Number(val),
                      })
                    }
                  />
                </div>
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-white/[0.08]">
                <div>
                  <p className="text-xs font-semibold text-white">Chromatic Edge Dispersion</p>
                  <p className="text-[11px] text-white/50">
                    Optical SVG edge prism on floating macOS glass panels
                  </p>
                </div>
                <Switch
                  checked={glassConfig.chromaticDispersion}
                  onCheckedChange={(checked) => updateGlassConfig({ chromaticDispersion: checked })}
                  aria-label="Toggle chromatic dispersion"
                />
              </div>

              {/* Dock Icon Style Selector */}
              <div className="pt-3 border-t border-white/[0.08] space-y-2.5">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold text-white">Dock Icon Style (White)</p>
                  <span className="text-[11px] text-white/50">Live dock preview</span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {(Object.keys(DOCK_ICON_PACKS) as DockIconPack[]).map((packKey) => {
                    const pack = DOCK_ICON_PACKS[packKey];
                    const active = (glassConfig.dockIconPack ?? "solar-duotone") === packKey;
                    return (
                      <button
                        type="button"
                        key={packKey}
                        onClick={() => {
                          updateGlassConfig({ dockIconPack: packKey });
                          toastManager.add({
                            title: `Dock icons: ${pack.label}`,
                            type: "success",
                          });
                        }}
                        className={`rounded-2xl px-3 py-2 text-left border transition cursor-pointer ${
                          active
                            ? "bg-white/[0.16] border-white/40 text-white shadow-sm"
                            : "bg-white/[0.04] border-white/10 text-white/75 hover:bg-white/[0.08] hover:text-white"
                        }`}
                      >
                        <div className="flex items-center gap-1.5 text-white mb-1">
                          <DockIcon pack={packKey} name="home" className="h-3.5 w-3.5" />
                          <DockIcon pack={packKey} name="movies" className="h-3.5 w-3.5" />
                          <DockIcon pack={packKey} name="party" className="h-3.5 w-3.5" />
                        </div>
                        <p className="text-xs font-semibold truncate">{pack.label}</p>
                        <p className="text-[10px] text-white/45 truncate">{pack.subtitle}</p>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </LiquidGlassPanel>
        </div>

        {/* PWA App status / Install card */}
        <div className="mt-4 p-4 rounded-2xl glass-liquid flex items-center justify-between gap-4 flex-wrap">
          <div className="flex items-center gap-3 min-w-0">
            <div className="h-10 w-10 grid place-items-center rounded-xl glass-pill shrink-0">
              {isInstalled ? (
                <CheckCircle2 className="h-5 w-5 text-emerald-400" />
              ) : (
                <Download className="h-5 w-5" style={{ color: palette.liftedHex }} />
              )}
            </div>
            <div>
              <p className="font-semibold text-sm text-white">
                {isInstalled ? "MeowMovies App Installed" : "Install MeowMovies App"}
              </p>
              <p className="text-xs text-white/55">
                {isInstalled
                  ? "Running in standalone mode with offline playback support."
                  : "Add to home screen for fullscreen streaming, quick access, and offline mode."}
              </p>
            </div>
          </div>
          {canInstall && !isInstalled && (
            <button
              type="button"
              onClick={() => void install()}
              className="px-4 py-2 rounded-full bg-white text-black font-bold text-xs tracking-tight transition-all active:scale-95 cursor-pointer"
            >
              Install App
            </button>
          )}
        </div>

        {/* Mobile & Web App Live Updater Card */}
        <div className="mt-3 p-4 rounded-2xl glass-liquid flex items-center justify-between gap-4 flex-wrap">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className="h-10 w-10 grid place-items-center rounded-xl glass-pill shrink-0"
              style={{ color: palette.liftedHex }}
            >
              {isNativePlatform() ? (
                <Smartphone className="h-5 w-5" />
              ) : (
                <Sparkles className="h-5 w-5" />
              )}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <p className="font-semibold text-sm text-white">
                  {isNativePlatform() ? "MeowMovies Android App" : "MeowMovies Web Edition"}
                </p>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-mono glass-pill text-white/80">
                  v{updateState.currentWebVersion}
                  {isNativePlatform() && ` (APK v${updateState.currentApkVersion})`}
                </span>
              </div>
              <p className="text-xs text-white/55 truncate">
                {updateState.status === "checking" && "Checking for new updates..."}
                {updateState.status === "ota-downloading" &&
                  `Downloading update in background (${updateState.downloadProgress}%)...`}
                {updateState.status === "ota-ready" && "Update downloaded! Restart to activate."}
                {updateState.status === "apk-available" &&
                  `New APK v${updateState.availableApkVersion} available.`}
                {updateState.status === "apk-downloading" &&
                  `Downloading APK (${updateState.downloadProgress}%)...`}
                {updateState.status === "up-to-date" && "You are using the latest version."}
                {updateState.status === "idle" &&
                  "OTA live updates active. Auto-updates in background."}
                {updateState.status === "error" && (updateState.error || "Update check failed.")}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {updateState.status === "ota-ready" ? (
              <button
                type="button"
                onClick={() => void updateManager.applyOtaUpdate()}
                className="px-4 py-2 rounded-full bg-white text-black font-bold text-xs tracking-tight transition-all active:scale-95 cursor-pointer shadow-md"
              >
                Restart Now
              </button>
            ) : updateState.status === "apk-available" ? (
              <button
                type="button"
                onClick={() => void updateManager.installApkUpdate()}
                className="px-4 py-2 rounded-full bg-white text-black font-bold text-xs tracking-tight transition-all active:scale-95 cursor-pointer flex items-center gap-1.5"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Update APK</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleManualCheck()}
                disabled={
                  updateState.status === "checking" ||
                  updateState.status === "ota-downloading" ||
                  updateState.status === "apk-downloading"
                }
                className="px-3.5 py-1.5 rounded-full glass-pill hover:bg-white/15 text-white font-medium text-xs tracking-tight transition-all active:scale-95 cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${updateState.status === "checking" ? "animate-spin" : ""}`}
                />
                <span>Check Updates</span>
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="mt-10">
        {continueWatching.length > 0 && (
          <ContentRow title="Continue Watching" movies={continueWatching} showProgress />
        )}
        {watchlist.length > 0 && <ContentRow title="My List" movies={watchlist} />}
        {recentlyRecommended.length > 0 && (
          <ContentRow title="Recommended for You" movies={recentlyRecommended} />
        )}
      </div>
    </div>
  );
}
