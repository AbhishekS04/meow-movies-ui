import { Link } from "@tanstack/react-router";
import {
  Play,
  Plus,
  Star,
  Check,
  Tv,
  ChevronRight,
  Volume2,
  VolumeX,
  X,
  Info,
  SkipForward,
} from "lucide-react";
import { useRef, useState, useCallback, useEffect, memo } from "react";
import { m } from "motion/react";
import type { Movie } from "@/data/movies";
import { MovieImage } from "@/components/MovieImage";
import { toggleWatchlist, useIsInWatchlist } from "@/lib/watchlist";
import {
  markWatchStarted,
  markTvWatchStarted,
  removeWatchProgress,
  parseRuntimeMins,
} from "@/lib/watchProgress";
import { useTrailerKey } from "@/hooks/useTrailerKey";
import { toastManager } from "@/components/ui/toast";
import { useAmeActions } from "@/lib/ame-theme";
import { HoverVideoPlayer } from "@/components/ui/hover-video-player";
import { PreviewCard, PreviewCardPopup, PreviewCardTrigger } from "@/components/ui/preview-card";
import { Dialog, DialogPopup } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";

// ── Genre color map ───────────────────────────────────────────────────────────
const GENRE_COLORS: Record<string, string> = {
  Action: "bg-red-500/20 text-red-300 border-red-500/30",
  Adventure: "bg-orange-500/20 text-orange-300 border-orange-500/30",
  Animation: "bg-cyan-500/20 text-cyan-300 border-cyan-500/30",
  Comedy: "bg-yellow-500/20 text-yellow-300 border-yellow-500/30",
  Crime: "bg-slate-500/20 text-slate-300 border-slate-500/30",
  Documentary: "bg-green-500/20 text-green-300 border-green-500/30",
  Drama: "bg-blue-500/20 text-blue-300 border-blue-500/30",
  Family: "bg-emerald-500/20 text-emerald-300 border-emerald-500/30",
  Fantasy: "bg-violet-500/20 text-violet-300 border-violet-500/30",
  History: "bg-amber-500/20 text-amber-300 border-amber-500/30",
  Horror: "bg-purple-500/20 text-purple-300 border-purple-500/30",
  Music: "bg-pink-500/20 text-pink-300 border-pink-500/30",
  Mystery: "bg-indigo-500/20 text-indigo-300 border-indigo-500/30",
  Romance: "bg-rose-500/20 text-rose-300 border-rose-500/30",
  "Sci-Fi": "bg-sky-500/20 text-sky-300 border-sky-500/30",
  "Science Fiction": "bg-sky-500/20 text-sky-300 border-sky-500/30",
  Thriller: "bg-zinc-500/20 text-zinc-300 border-zinc-500/30",
  War: "bg-stone-500/20 text-stone-300 border-stone-500/30",
  Western: "bg-amber-900/30 text-orange-200 border-amber-700/30",
};

function GenreTag({ genre }: { genre: string }) {
  const cls = GENRE_COLORS[genre] ?? "bg-white/10 text-white/60 border-white/10";
  return (
    <span className={`text-[10px] px-1.5 py-0.5 rounded-full border ${cls} font-medium`}>
      {genre}
    </span>
  );
}

const HOVER_POPUP_DELAY_MS = 800;

function formatRemainingTime(runtimeStr: string, progress: number, isTV: boolean): string {
  const totalMins =
    runtimeStr && runtimeStr !== "—" ? parseRuntimeMins(runtimeStr) : isTV ? 45 : 110;
  const remaining = Math.max(
    1,
    Math.round(totalMins * (1 - Math.min(0.95, Math.max(0, progress)))),
  );
  if (remaining >= 60) {
    const h = Math.floor(remaining / 60);
    const m = remaining % 60;
    return m > 0 ? `${h}h ${m}m left` : `${h}h left`;
  }
  return `${remaining}m left`;
}

function isTouchOnlyDevice(): boolean {
  if (typeof window === "undefined") return false;
  return !(window.matchMedia?.("(hover: hover) and (pointer: fine)")?.matches ?? true);
}

// ── Main MovieCard ────────────────────────────────────────────────────────────

export const MovieCard = memo(function MovieCard({
  movie,
  showProgress,
  variant = "poster",
  fluid = false,
  imageLoading = "lazy",
  rank,
}: {
  movie: Movie;
  showProgress?: boolean;
  variant?: "poster" | "landscape";
  /** Expand to fill parent CSS grid cell width (used on catalog grids instead of horizontal rows). */
  fluid?: boolean;
  imageLoading?: "lazy" | "eager";
  /** Optional 1-based Top 10 rank badge rendered beside poster cards. */
  rank?: number;
}) {
  const mediaType = movie.mediaType ?? "movie";
  const inList = useIsInWatchlist(movie.id, mediaType);
  const isTV = mediaType === "tv";
  const tvSearchParams =
    isTV && movie.lastSeason ? { s: movie.lastSeason, e: movie.lastEpisode || 1 } : undefined;

  const { setPreviewArtwork, setTrailerPlaying } = useAmeActions();
  const [touchOnly, setTouchOnly] = useState(false);
  useEffect(() => {
    const sync = () => setTouchOnly(isTouchOnlyDevice());
    sync();
    const mq = window.matchMedia?.("(hover: hover) and (pointer: fine)");
    mq?.addEventListener("change", sync);
    return () => mq?.removeEventListener("change", sync);
  }, []);
  const [hovered, setHovered] = useState(false);
  const [popupOpen, setPopupOpen] = useState(false);
  const [quickViewOpen, setQuickViewOpen] = useState(false);
  const [trailerMuted, setTrailerMuted] = useState(true);
  const previewActiveRef = useRef(false);

  // Pre-fetch trailer key during the hover dwell or when Quick View opens
  const trailerKey = useTrailerKey(
    (!touchOnly && (hovered || popupOpen)) || quickViewOpen ? movie.id : undefined,
    mediaType,
  );

  const syncTrailerPreviewState = useCallback(
    (active: boolean) => {
      if (active) {
        previewActiveRef.current = true;
        setPreviewArtwork(movie.backdrop || movie.poster);
        setTrailerPlaying(true);
        window.dispatchEvent(
          new CustomEvent("meow:trailer-playing", { detail: { playing: true } }),
        );
      } else {
        setTrailerMuted(true);
        if (previewActiveRef.current) {
          previewActiveRef.current = false;
          setPreviewArtwork(undefined);
          setTrailerPlaying(false);
        }
        window.dispatchEvent(
          new CustomEvent("meow:trailer-playing", { detail: { playing: false } }),
        );
      }
    },
    [movie.backdrop, movie.poster, setPreviewArtwork, setTrailerPlaying],
  );

  const handlePopupOpenChange = useCallback(
    (nextOpen: boolean) => {
      setPopupOpen(nextOpen);
      if (!nextOpen) setHovered(false);
      syncTrailerPreviewState(nextOpen);
    },
    [syncTrailerPreviewState],
  );

  // Close expanded preview cleanly on page scroll so it never drifts from its row
  useEffect(() => {
    if (!popupOpen) return;
    const closeOnScroll = () => handlePopupOpenChange(false);
    window.addEventListener("scroll", closeOnScroll, { passive: true, capture: true });
    return () => window.removeEventListener("scroll", closeOnScroll, { capture: true });
  }, [popupOpen, handlePopupOpenChange]);

  // Cleanup on unmount — only broadcast trailer end if this card actually started a preview
  useEffect(() => {
    return () => {
      if (previewActiveRef.current) {
        previewActiveRef.current = false;
        setPreviewArtwork(undefined);
        setTrailerPlaying(false);
        window.dispatchEvent(
          new CustomEvent("meow:trailer-playing", { detail: { playing: false } }),
        );
      }
    };
  }, [setPreviewArtwork, setTrailerPlaying]);

  const isPoster = variant === "poster";

  const watchLink = isTV
    ? { to: "/watch/tv/$id" as const, params: { id: movie.id }, search: tvSearchParams }
    : { to: "/watch/$id" as const, params: { id: movie.id } };

  const handlePlayClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    handlePopupOpenChange(false);
    if (isTV) markTvWatchStarted(movie.id, movie.lastSeason || 1, movie.lastEpisode || 1);
    else markWatchStarted(movie.id);
  };

  const handleToggleWatchlist = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const next = !inList;
    toggleWatchlist(movie.id, mediaType);
    toastManager.add({
      title: next ? "Added to My List" : "Removed from My List",
      description: movie.title,
      type: next ? "success" : "info",
    });
  };

  const detailsLink = isTV
    ? { to: "/tv/$id" as const, params: { id: movie.id } }
    : { to: "/movie/$id" as const, params: { id: movie.id } };

  const nextEpisodeSearch = isTV
    ? { s: movie.lastSeason || 1, e: (movie.lastEpisode || 1) + 1 }
    : undefined;

  const remainingLabel =
    showProgress && movie.progress != null
      ? formatRemainingTime(movie.runtime, movie.progress, isTV)
      : null;

  const baseCardContent = (
    <div
      className={`group ${rank != null ? "group/ranked flex items-end" : "relative"} rounded-2xl overflow-visible ${
        fluid
          ? "w-full"
          : rank != null
            ? "shrink-0 w-[184px] sm:w-[222px] md:w-[248px]"
            : isPoster
              ? "shrink-0 w-[140px] sm:w-[170px] md:w-[190px]"
              : "shrink-0 w-[240px] sm:w-[300px] md:w-[340px]"
      }`}
      onMouseEnter={touchOnly ? undefined : () => setHovered(true)}
      onMouseLeave={touchOnly ? undefined : () => setHovered(false)}
    >
      {rank != null && (
        <span
          aria-hidden="true"
          className="top10-rank-num select-none shrink-0 -mr-4 sm:-mr-5 pb-1 text-[86px] sm:text-[108px] md:text-[124px] z-0"
        >
          {rank}
        </span>
      )}
      {/* ── Resting / Quick-hover Card Face ── */}
      <div
        className={`relative flex-1 rounded-2xl overflow-hidden bg-surface ring-1 ring-white/[0.08]
          transition-[transform,box-shadow] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] origin-center
          ${
            hovered
              ? "glass-rim-animated ring-white/25 shadow-[0_24px_48px_-12px_rgba(0,0,0,0.85)] scale-[1.05] z-30"
              : "z-10"
          }`}
        style={{ aspectRatio: isPoster ? "2/3" : "16/9" }}
      >
        <MovieImage
          src={isPoster ? movie.poster : movie.backdrop}
          alt={movie.title}
          kind={isPoster ? "poster" : "backdrop"}
          loading={imageLoading}
          placeholderSeed={Number(movie.id) || 0}
          className={`h-full w-full object-cover transition-transform duration-500 ${hovered ? "scale-108" : "scale-100"}`}
        />

        {/* Primary clickable overlay link (no nested <a> tags inside) */}
        <Link
          to={watchLink.to}
          params={watchLink.params}
          search={watchLink.search as Record<string, unknown>}
          onClick={handlePlayClick}
          className="absolute inset-0 z-10"
          aria-label={`Watch ${movie.title}`}
        />

        {/* Subtle specular top rim + gradient scrim */}
        <div
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              "linear-gradient(180deg, rgba(255,255,255,0.08) 0%, transparent 18%, rgba(10,10,12,0.22) 55%, rgba(10,10,12,0.92) 100%)",
          }}
        />

        {/* TV badge */}
        {isTV && (
          <div className="pointer-events-none absolute top-2.5 left-2.5 z-10 flex items-center gap-1 px-2 py-0.5 rounded-full glass-pill text-[10px] font-bold text-white">
            <Tv className="h-2.5 w-2.5 text-sky-300" /> TV
          </div>
        )}

        {/* Progress bar, remaining time, next-episode & remove button (Continue Watching row) */}
        {showProgress && movie.progress != null && (
          <>
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                handlePopupOpenChange(false);
                removeWatchProgress(movie.id, mediaType);
                toastManager.add({
                  title: "Removed from Continue Watching",
                  description: movie.title,
                  type: "info",
                });
              }}
              aria-label={`Remove ${movie.title} from Continue Watching`}
              title="Remove from Continue Watching"
              className="touch-hit-expand absolute top-2.5 right-2.5 z-30 h-7 w-7 grid place-items-center rounded-full bg-black/75 border border-white/20 text-white/85 hover:text-white hover:bg-black/90 hover:scale-105 opacity-95 sm:opacity-0 sm:group-hover:opacity-100 focus-visible:opacity-100 transition cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
            {remainingLabel && (
              <div className="pointer-events-none absolute top-2.5 left-2.5 z-20 flex items-center gap-1.5">
                {isTV && (
                  <span className="px-2 py-0.5 rounded-full glass-pill text-[10px] font-bold text-sky-300">
                    S{movie.lastSeason || 1}·E{movie.lastEpisode || 1}
                  </span>
                )}
                <span className="px-2 py-0.5 rounded-full bg-black/75 border border-white/15 text-[10px] font-semibold text-white/90 tabular-nums">
                  {remainingLabel}
                </span>
              </div>
            )}
            <div className="pointer-events-none absolute bottom-0 inset-x-0 z-20 h-[3px] bg-white/15">
              <div
                className="h-full ame-buffered-bar rounded-full transition-all"
                style={{ width: `${movie.progress * 100}%` }}
              />
            </div>
          </>
        )}

        {/* Touch Quick-View trigger (replaces hover preview on mobile/tablet) */}
        {touchOnly && (
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setQuickViewOpen(true);
            }}
            aria-label={`Quick preview ${movie.title}`}
            className={`touch-hit-expand absolute z-30 h-7 w-7 grid place-items-center rounded-full bg-black/65 border border-white/20 text-white/90 active:scale-95 transition cursor-pointer ${
              showProgress ? "bottom-3 right-2.5" : "top-2.5 right-2.5"
            }`}
          >
            <Info className="h-3.5 w-3.5" />
          </button>
        )}

        {/* Bottom resting state */}
        <div
          className={`pointer-events-none absolute bottom-0 inset-x-0 z-10 p-3 transition-opacity duration-200 ${hovered ? "opacity-0" : "opacity-100"}`}
        >
          <p className="text-sm font-semibold text-white truncate leading-tight">{movie.title}</p>
          <p className="text-[11px] text-white/55 truncate mt-0.5">
            {isTV && movie.lastSeason ? `S${movie.lastSeason}·E${movie.lastEpisode || 1} · ` : ""}
            {movie.genres.slice(0, 2).join(" · ") || movie.year}
          </p>
        </div>

        {/* Quick hover summary + actions (mount only when hovered to keep resting DOM & SSR light) */}
        {hovered && (
          <div className="pointer-events-none absolute inset-0 z-20 p-3 flex flex-col justify-end gap-2 animate-fade-in">
            <div className="flex items-center gap-1.5 text-[11px] text-white/75">
              <span className="flex items-center gap-0.5 text-amber-300 font-semibold">
                <Star className="h-2.5 w-2.5 fill-current" /> {movie.rating}
              </span>
              <span>·</span>
              <span>{movie.year}</span>
              {movie.runtime !== "—" && (
                <>
                  <span>·</span>
                  <span>{movie.runtime}</span>
                </>
              )}
            </div>

            <div className="flex flex-wrap gap-1">
              {movie.genres.slice(0, 2).map((g) => (
                <GenreTag key={g} genre={g} />
              ))}
            </div>

            <p className="font-bold text-sm text-white leading-tight line-clamp-2">{movie.title}</p>

            <div className="pointer-events-auto flex items-center gap-1.5">
              <Link
                to={watchLink.to}
                params={watchLink.params}
                search={watchLink.search as Record<string, number>}
                onClick={handlePlayClick}
                className="h-8 w-8 grid place-items-center rounded-full bg-white text-black hover:scale-110 transition-transform shadow-md"
                aria-label="Play"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
              </Link>
              <button
                type="button"
                onClick={handleToggleWatchlist}
                className={`h-8 w-8 grid place-items-center rounded-full border transition-all duration-200 hover:scale-110 cursor-pointer ${
                  inList
                    ? "border-transparent shadow-sm"
                    : "glass-pill border-white/25 text-white hover:bg-white/20"
                }`}
                style={
                  inList
                    ? { backgroundColor: "var(--ame-accent)", color: "var(--ame-on-accent)" }
                    : undefined
                }
                aria-label={inList ? "Remove from list" : "Add to list"}
              >
                {inList ? <Check className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
              </button>
              {showProgress && isTV && nextEpisodeSearch && (
                <Link
                  to="/watch/tv/$id"
                  params={{ id: movie.id }}
                  search={nextEpisodeSearch}
                  onClick={(e) => {
                    e.stopPropagation();
                    markTvWatchStarted(movie.id, nextEpisodeSearch.s, nextEpisodeSearch.e);
                  }}
                  title={`Next: S${nextEpisodeSearch.s}·E${nextEpisodeSearch.e}`}
                  className="h-8 px-2.5 inline-flex items-center gap-1 rounded-full glass-pill hover:bg-white/20 text-[11px] font-semibold text-white transition"
                >
                  <SkipForward className="h-3 w-3" />
                  <span>Next Ep</span>
                </Link>
              )}
              <Link
                to={detailsLink.to}
                params={detailsLink.params}
                onClick={(e) => e.stopPropagation()}
                className="ml-auto h-8 w-8 grid place-items-center rounded-full glass-pill hover:bg-white/20 transition-all duration-200 hover:scale-110 text-white"
                aria-label="More info"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          </div>
        )}
      </div>
    </div>
  );

  const quickViewModal = touchOnly ? (
    <Dialog open={quickViewOpen} onOpenChange={setQuickViewOpen}>
      <DialogPopup className="max-w-lg rounded-3xl glass-liquid-strong border-white/15 p-0 text-white overflow-hidden">
        <div className="relative aspect-video w-full bg-black overflow-hidden">
          <MovieImage
            src={movie.backdrop || movie.poster}
            posterPath={movie.poster}
            backdropPath={movie.backdrop}
            alt={movie.title}
            kind="backdrop"
            className="h-full w-full object-cover"
          />
          {trailerKey && quickViewOpen && (
            <div className="absolute inset-0">
              <HoverVideoPlayer
                videoSrc={trailerKey}
                muted={trailerMuted}
                loop={true}
                forceActive={true}
                playbackStartDelay={0}
                loadingOverlay={<Spinner className="h-5 w-5 text-white/80" />}
                className="h-full w-full"
              />
            </div>
          )}
          <div
            className="pointer-events-none absolute inset-x-0 bottom-0 h-16"
            style={{ background: "linear-gradient(180deg, transparent 0%, #0b0c10 100%)" }}
          />
          {trailerKey && (
            <button
              type="button"
              onClick={() => setTrailerMuted((m) => !m)}
              className="absolute bottom-3 right-3 z-20 h-8 w-8 grid place-items-center rounded-full glass-puck border border-white/20 text-white"
              aria-label={trailerMuted ? "Unmute trailer" : "Mute trailer"}
            >
              {trailerMuted ? (
                <VolumeX className="h-3.5 w-3.5" />
              ) : (
                <Volume2 className="h-3.5 w-3.5" />
              )}
            </button>
          )}
        </div>
        <div className="p-5 pt-2 space-y-3">
          <div className="flex items-start justify-between gap-3">
            <h3 className="text-lg font-bold ame-display text-white">{movie.title}</h3>
            <span className="inline-flex items-center gap-1 rounded-full glass-pill px-2.5 py-0.5 text-amber-300 text-xs font-semibold shrink-0">
              <Star className="h-3 w-3 fill-current" /> {movie.rating}
            </span>
          </div>
          <p className="text-xs text-white/60">
            {[
              movie.year || null,
              movie.runtime !== "—" ? movie.runtime : null,
              ...movie.genres.slice(0, 2),
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          {movie.description && (
            <p className="text-sm text-white/75 leading-relaxed line-clamp-3">
              {movie.description}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Link
              to={watchLink.to}
              params={watchLink.params}
              search={watchLink.search as Record<string, number>}
              onClick={() => {
                setQuickViewOpen(false);
                if (isTV)
                  markTvWatchStarted(movie.id, movie.lastSeason || 1, movie.lastEpisode || 1);
                else markWatchStarted(movie.id);
              }}
              className="inline-flex items-center gap-1.5 h-10 px-5 rounded-full bg-white text-black font-bold text-xs shadow-md"
            >
              <Play className="h-3.5 w-3.5 fill-current" /> Watch Now
            </Link>
            <button
              type="button"
              onClick={handleToggleWatchlist}
              className="inline-flex items-center gap-1.5 h-10 px-4 rounded-full glass-pill text-xs font-semibold text-white"
            >
              {inList ? <Check className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
              {inList ? "In List" : "My List"}
            </button>
            <Link
              to={detailsLink.to}
              params={detailsLink.params}
              onClick={() => setQuickViewOpen(false)}
              className="ml-auto inline-flex items-center gap-1 h-10 px-4 rounded-full glass-pill text-xs font-semibold text-white/90"
            >
              Details <ChevronRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>
      </DialogPopup>
    </Dialog>
  ) : null;

  // Keep touch devices lean — use Quick View modal instead of PreviewCard hover popup
  if (touchOnly) {
    return (
      <>
        {baseCardContent}
        {quickViewModal}
      </>
    );
  }

  return (
    <PreviewCard open={popupOpen} onOpenChange={handlePopupOpenChange}>
      <PreviewCardTrigger delay={HOVER_POPUP_DELAY_MS} closeDelay={160} render={baseCardContent} />
      <PreviewCardPopup
        side="bottom"
        align="center"
        positionMethod="fixed"
        sideOffset={({ anchor, positioner }) =>
          -Math.round((anchor.height + positioner.height) / 2)
        }
        collisionAvoidance={{ side: "shift", align: "shift", fallbackAxisSide: "none" }}
        collisionPadding={{ top: 82, right: 20, bottom: 20, left: 20 }}
        className="w-[min(94vw,590px)] rounded-[22px] border border-white/15 bg-[#09090c]/95 p-0 text-white shadow-[0_36px_96px_-12px_rgba(0,0,0,0.98),0_0_50px_rgba(255,255,255,0.06)] backdrop-blur-2xl overflow-hidden"
      >
        <m.div
          initial={{ opacity: 0, scale: 0.84 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ type: "spring", stiffness: 360, damping: 28 }}
          className="w-full flex flex-col"
        >
          {/* ── Wide 16:9 Clean Trailer Stage (Zero obstructing overlays) ── */}
          <div className="relative w-full aspect-video bg-black overflow-hidden">
            <MovieImage
              src={movie.backdrop || movie.poster}
              posterPath={movie.poster}
              backdropPath={movie.backdrop}
              alt={movie.title}
              kind="backdrop"
              loading="eager"
              placeholderSeed={Number(movie.id) || 0}
              className="absolute inset-0 h-full w-full object-cover"
            />

            {trailerKey && (
              <div className="absolute inset-0 pointer-events-none">
                <HoverVideoPlayer
                  videoSrc={trailerKey}
                  muted={trailerMuted}
                  loop={true}
                  forceActive={popupOpen}
                  playbackStartDelay={0}
                  loadingOverlay={<Spinner className="h-5 w-5 text-white/80" />}
                  className="h-full w-full"
                />
              </div>
            )}

            {/* Minimal bottom edge blend so the stage melts cleanly into the info tray */}
            <div
              className="pointer-events-none absolute inset-x-0 bottom-0 h-10"
              style={{
                background: "linear-gradient(180deg, transparent 0%, rgba(9,9,12,0.92) 100%)",
              }}
            />

            {trailerKey && (
              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setTrailerMuted((m) => !m);
                }}
                aria-label={trailerMuted ? "Unmute trailer" : "Mute trailer"}
                className="absolute bottom-3 right-3 z-20 h-8 w-8 grid place-items-center rounded-full glass-puck border border-white/20 text-white hover:scale-110 transition cursor-pointer"
              >
                {trailerMuted ? (
                  <VolumeX className="h-3.5 w-3.5" />
                ) : (
                  <Volume2 className="h-3.5 w-3.5" />
                )}
              </button>
            )}
          </div>

          {/* ── Info & Actions Tray Cleanly Below Video ── */}
          <div className="p-4 pt-3 flex flex-col gap-2.5 bg-[#09090c]/95">
            <div className="flex items-center gap-2">
              <Link
                to={watchLink.to}
                params={watchLink.params}
                search={watchLink.search as Record<string, number>}
                onClick={handlePlayClick}
                className="inline-flex items-center gap-1.5 h-9 px-4 rounded-full bg-white text-black font-semibold text-xs hover:scale-[1.03] transition-transform shadow-md"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                Watch Now
              </Link>

              <button
                type="button"
                onClick={handleToggleWatchlist}
                className={`h-9 w-9 grid place-items-center rounded-full border transition-all duration-200 hover:scale-105 cursor-pointer ${
                  inList
                    ? "bg-white text-black border-white"
                    : "glass-pill border-white/20 text-white hover:bg-white/15"
                }`}
                aria-label={inList ? "Remove from list" : "Add to list"}
              >
                {inList ? <Check className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
              </button>

              <Link
                to={detailsLink.to}
                params={detailsLink.params}
                onClick={() => handlePopupOpenChange(false)}
                className="ml-auto inline-flex items-center gap-1 h-9 px-3.5 rounded-full glass-pill border border-white/15 text-xs font-medium text-white/90 hover:bg-white/15 transition"
              >
                Details
                <ChevronRight className="h-3.5 w-3.5" />
              </Link>
            </div>

            <div className="flex items-center justify-between gap-2">
              <h3 className="font-bold text-base text-white tracking-tight truncate">
                {movie.title}
              </h3>
              <div className="flex items-center gap-1.5 text-xs text-white/75 shrink-0">
                <span className="flex items-center gap-0.5 text-amber-300 font-semibold">
                  <Star className="h-3 w-3 fill-current" /> {movie.rating}
                </span>
                <span>·</span>
                <span>{movie.year}</span>
                {movie.runtime !== "—" && (
                  <>
                    <span>·</span>
                    <span>{movie.runtime}</span>
                  </>
                )}
              </div>
            </div>

            {movie.genres.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                {isTV && (
                  <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded-full border border-sky-400/30 bg-sky-500/15 text-sky-300 font-semibold">
                    <Tv className="h-2.5 w-2.5" /> TV Series
                  </span>
                )}
                {movie.genres.slice(0, 3).map((g) => (
                  <GenreTag key={g} genre={g} />
                ))}
              </div>
            )}

            {movie.description && (
              <p className="text-xs text-white/60 line-clamp-2 leading-relaxed">
                {movie.description}
              </p>
            )}
          </div>
        </m.div>
      </PreviewCardPopup>
    </PreviewCard>
  );
});
