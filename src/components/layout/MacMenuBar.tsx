import { Link, useRouterState } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import {
  Bell,
  Search,
  Sparkles,
  Users,
  SlidersHorizontal,
  User,
  Check,
  Bookmark,
  Popcorn,
  Play,
  Dices,
  Compass,
  Bell as BellIcon,
} from "lucide-react";
import { useAmeTheme, GLASS_PRESETS, type GlassPreset } from "@/lib/ame-theme";
import { useLiveUserCount } from "@/hooks/useLiveUserCount";
import { NumberTicker } from "@/components/ui/number-ticker";
import { LiquidGlassPanel } from "@/components/ui/LiquidGlassPanel";
import { Button } from "@/components/ui/button";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuLinkItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "@/components/ui/menu";
import { Popover, PopoverPopup, PopoverTrigger } from "@/components/ui/popover";
import { MOVIES, getMovie } from "@/data/movies";
import { useUserProfile, getProfileInitials, rerollUserProfile } from "@/lib/user-profile";
import { useInProgress } from "@/lib/watchProgress";
import { useWatchlist } from "@/lib/watchlist";
import { Kbd } from "@/components/ui/kbd";
import { toastManager } from "@/components/ui/toast";

/**
 * MacMenuBar — Compact floating corner badges (Brand Lockup + Essential Utilities).
 * Navigation lives in the persistent MacDock at the bottom, leaving the top canvas open.
 */
export function MacMenuBar() {
  const liveCount = useLiveUserCount();
  const { setSpotlightOpen, glassConfig, applyGlassPreset, palette } = useAmeTheme();
  const profile = useUserProfile();
  const inProgress = useInProgress();
  const watchlist = useWatchlist();
  const path = useRouterState({ select: (s) => s.location.pathname });
  const isTheaterRoute = path.startsWith("/watch") || path.startsWith("/party/");
  const [scrolledDown, setScrolledDown] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    let lastY = window.scrollY;
    let rafId = 0;
    const onScroll = () => {
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        const y = window.scrollY;
        if (y > 160 && y > lastY + 8) setScrolledDown(true);
        else if (y < lastY - 8 || y < 80) setScrolledDown(false);
        lastY = y;
      });
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      window.removeEventListener("scroll", onScroll);
    };
  }, []);

  const radarAlerts = useMemo(() => {
    const out: Array<{
      id: string;
      title: string;
      poster: string;
      subtitle: string;
      mediaType: "movie" | "tv";
      badge: string;
    }> = [];
    const seen = new Set<string>();

    for (const item of inProgress.slice(0, 2)) {
      const m = getMovie(item.movieId, item.mediaType);
      if (m && !seen.has(`${item.mediaType}:${m.id}`)) {
        seen.add(`${item.mediaType}:${m.id}`);
        out.push({
          id: m.id,
          title: m.title,
          poster: m.poster,
          subtitle:
            item.mediaType === "tv" && item.lastSeason
              ? `Resume S${item.lastSeason}·E${item.lastEpisode || 1} · ${Math.round(item.progress * 100)}%`
              : `Resume · ${Math.round(item.progress * 100)}% watched`,
          mediaType: item.mediaType,
          badge: "Resume",
        });
      }
    }

    for (const item of watchlist.slice(0, 2)) {
      const m = getMovie(item.id, item.mediaType);
      if (m && !seen.has(`${item.mediaType}:${m.id}`)) {
        seen.add(`${item.mediaType}:${m.id}`);
        out.push({
          id: m.id,
          title: m.title,
          poster: m.poster,
          subtitle: `In your list · ★ ${m.rating}`,
          mediaType: item.mediaType,
          badge: "My List",
        });
      }
    }

    for (const m of MOVIES) {
      if (out.length >= 4) break;
      const mt = m.mediaType ?? "movie";
      if (seen.has(`${mt}:${m.id}`)) continue;
      seen.add(`${mt}:${m.id}`);
      out.push({
        id: m.id,
        title: m.title,
        poster: m.poster,
        subtitle: `Now streaming · ★ ${m.rating}`,
        mediaType: mt,
        badge: "New",
      });
    }

    return out.slice(0, 4);
  }, [inProgress, watchlist]);

  return (
    <header
      className={`fixed top-0 inset-x-0 z-50 pointer-events-none transform-gpu transition-all duration-300 ${
        isTheaterRoute && scrolledDown ? "-translate-y-full opacity-0" : "translate-y-0 opacity-100"
      }`}
      style={{ paddingTop: "var(--safe-top)" }}
    >
      {/* Subtle top edge vignette for legibility without boxing the viewport */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-0 inset-x-0"
        style={{
          height: "calc(5.25rem + var(--safe-top))",
          background:
            "linear-gradient(180deg, rgba(6,6,8,0.72) 0%, rgba(6,6,8,0.28) 55%, transparent 100%)",
        }}
      />

      <div className="relative z-10 mx-auto max-w-[1600px] px-3 sm:px-6 pt-2.5 sm:pt-3 flex items-center justify-between gap-2 sm:gap-3">
        {/* Left: Brand Lockup Pill (logo + project name) */}
        <LiquidGlassPanel
          width="auto"
          borderRadius={999}
          bevelDepth={14}
          scale={36}
          frost={0.4}
          pauseDuringScroll
          className="pointer-events-auto soft-shadow shrink-0"
          contentClassName="flex items-center h-10 sm:h-11 pl-1.5 sm:pl-2 pr-3 sm:pr-3.5"
        >
          <Link
            to="/"
            preload="intent"
            className="flex items-center gap-2 sm:gap-2.5 group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-full"
          >
            <div className="relative h-7 w-7 rounded-full overflow-hidden ring-1 ring-white/20 shadow-md transition-transform duration-200 group-hover:scale-105 shrink-0">
              <img
                src="/icon-192x192.png"
                alt="MeowMovies"
                width={28}
                height={28}
                className="h-full w-full object-cover"
              />
            </div>
            <span className="text-[13px] sm:text-sm font-bold tracking-tight text-[#F7F8FA] whitespace-nowrap">
              MeowMovies
            </span>
          </Link>
        </LiquidGlassPanel>

        {/* Right: Essential Utility Cluster (Spotlight, Live Counter, Alerts, Profile) */}
        <LiquidGlassPanel
          width="auto"
          borderRadius={999}
          bevelDepth={14}
          scale={36}
          frost={0.4}
          pauseDuringScroll
          className="pointer-events-auto soft-shadow shrink-0"
          contentClassName="flex items-center gap-1 sm:gap-1.5 h-10 sm:h-11 px-1.5 sm:px-2.5"
        >
          <button
            type="button"
            onClick={() => setSpotlightOpen(true)}
            aria-label="Open Spotlight Search (⌘K)"
            className="group inline-flex items-center justify-center gap-1.5 h-8 w-8 sm:w-auto sm:px-3 rounded-full bg-white/[0.06] hover:bg-white/[0.14] border border-white/[0.14] text-white/90 hover:text-white font-medium text-xs transition-all duration-200 active:scale-[0.97] cursor-pointer"
          >
            <Search className="h-3.5 w-3.5 shrink-0 text-white/75 group-hover:text-white transition-colors" />
            <span className="hidden sm:inline">Search</span>
            <Kbd className="hidden lg:inline-flex bg-white/10 text-white/65 text-[10px] px-1.5 py-0 border border-white/10">
              ⌘K
            </Kbd>
          </button>

          {liveCount > 1 && (
            <div
              id="live-user-count"
              suppressHydrationWarning
              className="hidden md:flex items-center gap-1.5 px-2.5 h-8 rounded-full border border-emerald-500/20 bg-emerald-500/[0.08] shrink-0"
              title={`${liveCount.toLocaleString()} people watching right now`}
            >
              <span className="relative flex h-1.5 w-1.5">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-emerald-500" />
              </span>
              <span
                className="text-[11px] font-semibold text-emerald-400 tabular-nums"
                suppressHydrationWarning
              >
                <NumberTicker value={liveCount} className="text-emerald-400" />
              </span>
              <Users className="h-3 w-3 text-emerald-400/70" />
            </div>
          )}

          {path.startsWith("/party/") && (
            <Link
              to="/party"
              preload="intent"
              aria-label="Active Watch Party"
              className="inline-flex items-center gap-1.5 h-8 px-2.5 sm:px-3 rounded-full bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/30 text-xs font-medium text-emerald-200 transition-all duration-200 active:scale-[0.97]"
            >
              <Popcorn className="h-3.5 w-3.5 text-emerald-300" />
              <span className="hidden sm:inline">In Party</span>
            </Link>
          )}

          <Popover>
            <PopoverTrigger
              aria-label="Notifications"
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="relative rounded-full bg-white/[0.05] hover:bg-white/[0.12] border border-white/10 text-white/80 hover:text-white"
                />
              }
            >
              <Bell className="h-3.5 w-3.5" />
              <span
                className="absolute top-1.5 right-1.5 h-1.5 w-1.5 rounded-full"
                style={{ backgroundColor: palette.liftedHex }}
              />
            </PopoverTrigger>
            <PopoverPopup
              align="end"
              sideOffset={8}
              className="w-[min(calc(100vw-1.5rem),20rem)] rounded-2xl glass-liquid-strong p-0"
            >
              <div className="flex items-center justify-between px-3 py-2.5 border-b border-white/10">
                <span className="ame-kicker text-white/70">Release Radar</span>
                <Link
                  to="/notifications"
                  className="text-[11px] font-semibold hover:underline"
                  style={{ color: palette.liftedHex }}
                >
                  View all
                </Link>
              </div>
              <div className="space-y-1.5 p-2">
                {radarAlerts.map((m) => (
                  <Link
                    key={`${m.mediaType}-${m.id}`}
                    to={m.mediaType === "tv" ? "/watch/tv/$id" : "/movie/$id"}
                    params={{ id: m.id }}
                    className="flex items-center gap-2.5 p-2 rounded-xl hover:bg-white/[0.08] transition-colors"
                  >
                    <img
                      src={m.poster}
                      alt={m.title}
                      className="h-11 w-8 rounded-lg object-cover shrink-0 ring-1 ring-white/10"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <p className="text-xs font-semibold text-white truncate">{m.title}</p>
                        <span className="shrink-0 rounded-full bg-white/10 px-1.5 py-0.5 text-[9px] font-semibold text-white/75">
                          {m.badge}
                        </span>
                      </div>
                      <p className="text-[11px] text-white/55 truncate">{m.subtitle}</p>
                    </div>
                    <Play className="h-3.5 w-3.5 text-white/40 shrink-0" />
                  </Link>
                ))}
              </div>
            </PopoverPopup>
          </Popover>

          <Menu>
            <MenuTrigger
              aria-label="Control Center & Profile"
              render={
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-8 gap-2 rounded-full bg-white/[0.05] hover:bg-white/[0.12] border border-white/10 px-1.5 sm:pl-1.5 sm:pr-2.5 text-xs text-white"
                />
              }
            >
              <span
                className="h-5 w-5 rounded-full grid place-items-center text-[10px] font-bold shrink-0"
                style={{
                  backgroundColor: palette.liftedHex,
                  color: palette.onAccent,
                }}
              >
                {profile.avatarEmoji || getProfileInitials(profile.name)}
              </span>
              <span className="hidden sm:inline font-medium text-white/85 max-w-[96px] truncate">
                {profile.name}
              </span>
            </MenuTrigger>
            <MenuPopup
              align="end"
              sideOffset={8}
              className="w-[min(calc(100vw-1.5rem),16rem)] rounded-2xl glass-liquid-strong"
            >
              <MenuGroup>
                <MenuGroupLabel>Account</MenuGroupLabel>
                <MenuLinkItem render={<Link to="/profile" />}>
                  <User className="h-4 w-4" />
                  <span>Profile &amp; Glass Studio</span>
                </MenuLinkItem>
                <MenuItem
                  onClick={() => {
                    const updated = rerollUserProfile();
                    toastManager.add({
                      title: "New theater identity",
                      description: `Now appearing as ${updated.name}`,
                      type: "success",
                    });
                  }}
                >
                  <Dices className="h-4 w-4" />
                  <span>Shuffle Cinema Name</span>
                </MenuItem>
                <MenuLinkItem render={<Link to="/browse" />}>
                  <Compass className="h-4 w-4" />
                  <span>Browse &amp; Genres</span>
                </MenuLinkItem>
                <MenuLinkItem render={<Link to="/my-list" />}>
                  <Bookmark className="h-4 w-4" />
                  <span>My List</span>
                </MenuLinkItem>
                <MenuLinkItem render={<Link to="/continue-watching" />}>
                  <Sparkles className="h-4 w-4" />
                  <span>Continue Watching</span>
                </MenuLinkItem>
                <MenuLinkItem render={<Link to="/notifications" />}>
                  <BellIcon className="h-4 w-4" />
                  <span>Release Radar</span>
                </MenuLinkItem>
              </MenuGroup>
              <MenuSeparator />
              <MenuGroup>
                <MenuGroupLabel className="flex items-center gap-1.5">
                  <SlidersHorizontal className="h-3 w-3" />
                  Liquid Glass Material
                </MenuGroupLabel>
                <MenuRadioGroup
                  value={glassConfig.preset}
                  onValueChange={(val) => applyGlassPreset(val as GlassPreset)}
                >
                  {(Object.keys(GLASS_PRESETS) as GlassPreset[]).map((key) => (
                    <MenuRadioItem key={key} value={key}>
                      <span className="flex items-center justify-between w-full">
                        <span>{GLASS_PRESETS[key].label}</span>
                        {glassConfig.preset === key && <Check className="h-3.5 w-3.5 opacity-80" />}
                      </span>
                    </MenuRadioItem>
                  ))}
                </MenuRadioGroup>
              </MenuGroup>
              <MenuSeparator />
              <MenuItem onClick={() => setSpotlightOpen(true)}>
                <Search className="h-4 w-4" />
                <span>Spotlight Search</span>
                <span className="ms-auto text-[10px] text-white/45">⌘K</span>
              </MenuItem>
            </MenuPopup>
          </Menu>
        </LiquidGlassPanel>
      </div>
    </header>
  );
}
