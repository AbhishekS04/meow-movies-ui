import { Link, useNavigate } from "@tanstack/react-router";
import {
  Play,
  Pause,
  Plus,
  Info,
  Star,
  Check,
  Volume2,
  VolumeX,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
} from "lucide-react";
import { useEffect, useState, useRef, useCallback } from "react";
import { MovieImage } from "@/components/MovieImage";
import { FEATURED_IDS, getMovie } from "@/data/movies";
import { toggleWatchlist, useIsInWatchlist } from "@/lib/watchlist";
import { markWatchStarted, markTvWatchStarted } from "@/lib/watchProgress";
import { useTrailerKey } from "@/hooks/useTrailerKey";
import { useTitleLogo } from "@/hooks/useTitleLogo";
import { useAmeTheme } from "@/lib/ame-theme";
import BlurText from "@/components/BlurText";
import ShinyText from "@/components/ShinyText";
import CountUp from "@/components/CountUp";
import SpecularButton from "@/components/SpecularButton";
import { LiquidGlassPanel } from "@/components/ui/LiquidGlassPanel";
import { toastManager } from "@/components/ui/toast";
import { isTrustedYouTubeOrigin } from "@/lib/url-safety";

const SLIDE_DURATION = 10_000; // ms before auto-advancing
const TRAILER_DELAY = 2_000; // ms after slide settles before trailer loads

function shouldAutoplayHeroTrailer(): boolean {
  if (typeof window === "undefined") return false;
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) return false;
  const conn = (
    navigator as Navigator & {
      connection?: { saveData?: boolean; effectiveType?: string };
    }
  ).connection;
  if (conn?.saveData) return false;
  if (conn?.effectiveType === "slow-2g" || conn?.effectiveType === "2g") return false;
  return true;
}

type TrailerState = "image" | "loading" | "playing" | "ended";

// ── Single slide ──────────────────────────────────────────────────────────────

function HeroSlide({
  movieId,
  active,
  muted,
  replayNonce,
  onMuteToggle,
  onTrailerReady,
  onTrailerEnded,
}: {
  movieId: string;
  active: boolean;
  muted: boolean;
  replayNonce: number;
  onMuteToggle: () => void;
  onTrailerReady: () => void;
  onTrailerEnded: () => void;
}) {
  const movie = getMovie(movieId);
  const mediaType = movie?.mediaType ?? "movie";
  const rawTrailerKey = useTrailerKey(active && movie ? movie.id : undefined, mediaType);
  const trailerKey =
    rawTrailerKey && /^[A-Za-z0-9_-]{6,32}$/.test(rawTrailerKey) ? rawTrailerKey : null;
  const [trailerState, setTrailerState] = useState<TrailerState>("image");
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loadRevealTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  // Single effect managing the full trailer lifecycle for this slide
  useEffect(() => {
    // When slide becomes inactive — immediately reset everything
    if (!active) {
      if (timerRef.current) clearTimeout(timerRef.current);
      if (loadRevealTimerRef.current) {
        clearTimeout(loadRevealTimerRef.current);
        loadRevealTimerRef.current = null;
      }
      setTrailerState("image");
      return;
    }
    // When active but no trailer key yet — wait
    if (!trailerKey || !shouldAutoplayHeroTrailer()) return;
    // Schedule trailer start after TRAILER_DELAY
    setTrailerState("image");
    timerRef.current = setTimeout(() => {
      setTrailerState("loading");
    }, TRAILER_DELAY);
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      if (loadRevealTimerRef.current) {
        clearTimeout(loadRevealTimerRef.current);
        loadRevealTimerRef.current = null;
      }
    };
  }, [active, trailerKey, replayNonce]);

  // Notify parent when trailer transitions to playing
  useEffect(() => {
    if (trailerState === "playing") onTrailerReady();
  }, [trailerState, onTrailerReady]);

  // Listen for YouTube trailer ended event via postMessage
  useEffect(() => {
    if (!active) return;

    const handleMessage = (e: MessageEvent) => {
      if (!isTrustedYouTubeOrigin(e.origin)) return;
      if (iframeRef.current?.contentWindow && e.source !== iframeRef.current.contentWindow) {
        return;
      }

      try {
        const data = typeof e.data === "string" ? JSON.parse(e.data) : e.data;
        const playerState =
          data?.info?.playerState ?? (data?.event === "onStateChange" ? data?.info : undefined);

        if (playerState === 0) {
          setTrailerState("ended");
          onTrailerEnded();
        }
      } catch {
        // ignore non-json messages
      }
    };

    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [active, onTrailerEnded]);

  // Prompt iframe to send state change events
  useEffect(() => {
    if (!active || trailerState !== "playing") return;
    const sendListening = () => {
      try {
        iframeRef.current?.contentWindow?.postMessage(JSON.stringify({ event: "listening" }), "*");
      } catch {
        // ignore
      }
    };
    sendListening();
    const t = setTimeout(sendListening, 1500);
    return () => clearTimeout(t);
  }, [active, trailerState]);

  // Send volume commands to playing trailer without reloading iframe
  useEffect(() => {
    if (!active || trailerState !== "playing") return;
    try {
      iframeRef.current?.contentWindow?.postMessage(
        JSON.stringify({
          event: "command",
          func: muted ? "mute" : "unMute",
          args: [],
        }),
        "*",
      );
    } catch {
      // ignore
    }
  }, [muted, active, trailerState]);

  if (!movie) return null;

  const youtubeParams = new URLSearchParams({
    autoplay: "1",
    mute: muted ? "1" : "0",
    controls: "0",
    loop: "0",
    rel: "0",
    modestbranding: "1",
    playsinline: "1",
    iv_load_policy: "3",
    disablekb: "1",
    fs: "0",
    enablejsapi: "1",
    origin: typeof window !== "undefined" ? window.location.origin : "",
  });

  const showTrailer = trailerState === "loading" || trailerState === "playing";

  return (
    <>
      {/* Backdrop image */}
      <div
        className={`absolute inset-0 transition-opacity duration-[1500ms] ${active ? "opacity-100" : "opacity-0"}`}
        style={{
          filter: showTrailer ? "brightness(0.4)" : "brightness(0.7)",
          transition: "filter 1.5s ease",
        }}
      >
        <MovieImage
          src={movie.backdrop || movie.poster}
          posterPath={movie.poster}
          backdropPath={movie.backdrop}
          alt=""
          kind="backdrop"
          loading="eager"
          fetchPriority={active ? "high" : "auto"}
          placeholderSeed={Number(movieId) || 0}
          className={`h-full w-full object-cover ${
            active && trailerState !== "playing" ? "animate-ken-burns" : ""
          }`}
        />
      </div>

      {/* YouTube trailer iframe */}
      {active && trailerKey && showTrailer && (
        <div
          key={`yt-${movieId}-${replayNonce}`}
          className={`absolute inset-0 transition-opacity duration-[1500ms] ${trailerState === "playing" ? "opacity-100" : "opacity-0"}`}
          style={{ pointerEvents: "none" }}
        >
          <iframe
            ref={iframeRef}
            src={`https://www.youtube-nocookie.com/embed/${trailerKey}?${youtubeParams.toString()}`}
            allow="autoplay; encrypted-media"
            className="absolute w-[100%] h-[100%] object-cover"
            style={{
              top: "50%",
              left: "50%",
              transform: "translate(-50%, -50%) scale(1.18)",
              border: "none",
              pointerEvents: "none",
            }}
            onLoad={() => {
              // Give iframe a moment to start playing before we fade in
              if (loadRevealTimerRef.current) clearTimeout(loadRevealTimerRef.current);
              loadRevealTimerRef.current = setTimeout(() => setTrailerState("playing"), 800);
              try {
                iframeRef.current?.contentWindow?.postMessage(
                  JSON.stringify({ event: "listening" }),
                  "*",
                );
              } catch {
                // ignore
              }
            }}
            title="Trailer"
          />
        </div>
      )}

      {/* Mute/unmute button — only when trailer is playing */}
      {active && trailerState === "playing" && (
        <button
          type="button"
          onClick={onMuteToggle}
          className="absolute bottom-24 right-4 sm:bottom-28 sm:right-10 z-30 h-10 w-10 grid place-items-center rounded-full glass-puck text-white transition-all duration-200 hover:scale-110 cursor-pointer"
          aria-label={muted ? "Unmute trailer" : "Mute trailer"}
        >
          {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
        </button>
      )}
    </>
  );
}

// ── Main HeroBanner ───────────────────────────────────────────────────────────

export function HeroBanner({ compactTop = false }: { compactTop?: boolean } = {}) {
  const navigate = useNavigate();
  const { palette, setActiveArtwork, setTrailerPlaying: setAmeTrailerPlaying } = useAmeTheme();
  const [idx, setIdx] = useState(0);
  const [muted, setMuted] = useState(true);
  const [pausedByUser, setPausedByUser] = useState(false);
  const [trailerEnded, setTrailerEnded] = useState(false);
  const [replayNonce, setReplayNonce] = useState(0);
  const [trailerPlaying, setTrailerPlaying] = useState(false);
  const [isHovered, setIsHovered] = useState(false);
  const [cursorExitedWhilePlaying, setCursorExitedWhilePlaying] = useState(false);
  const [cardTrailerPlaying, setCardTrailerPlaying] = useState(false);
  const [progressKey, setProgressKey] = useState(0); // resets CSS animation
  const [heroInView, setHeroInView] = useState(true);
  const [docHidden, setDocHidden] = useState(false);
  const sectionRef = useRef<HTMLElement | null>(null);
  const count = FEATURED_IDS.length;

  const idxRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const slideStartRef = useRef<number>(Date.now());
  const remainingMsRef = useRef<number>(SLIDE_DURATION);

  useEffect(() => {
    const el = sectionRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([entry]) => setHeroInView(entry.isIntersecting), {
      threshold: 0.05,
    });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    setDocHidden(document.hidden);
    const onVis = () => setDocHidden(document.hidden);
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  // Keep ref in sync with state
  useEffect(() => {
    idxRef.current = idx;
  }, [idx]);

  // Listen for MovieCard preview trailers playing/ending
  useEffect(() => {
    const handleTrailerEvent = (e: Event) => {
      const customEvent = e as CustomEvent<{ playing: boolean }>;
      setCardTrailerPlaying(Boolean(customEvent.detail?.playing));
    };
    window.addEventListener("meow:trailer-playing", handleTrailerEvent);
    return () => window.removeEventListener("meow:trailer-playing", handleTrailerEvent);
  }, []);

  const movie = getMovie(FEATURED_IDS[idx]);
  const mediaType = movie?.mediaType ?? "movie";
  const inList = useIsInWatchlist(movie?.id ?? "", mediaType);
  const rawTitleLogo = useTitleLogo(movie?.id, mediaType);
  const [logoBrokenFor, setLogoBrokenFor] = useState<string | null>(null);
  const titleLogo = rawTitleLogo && rawTitleLogo !== logoBrokenFor ? rawTitleLogo : null;

  // Drive whole-page Ame artwork palette from the active hero slide
  useEffect(() => {
    setActiveArtwork(movie?.backdrop);
  }, [movie?.backdrop, setActiveArtwork]);

  // Sync trailer playback mood across ambient SoftAurora + backdrop
  useEffect(() => {
    setAmeTrailerPlaying(trailerPlaying);
  }, [trailerPlaying, setAmeTrailerPlaying]);

  useEffect(() => {
    return () => {
      setActiveArtwork(undefined);
      setAmeTrailerPlaying(false);
    };
  }, [setActiveArtwork, setAmeTrailerPlaying]);

  const numericRating = movie ? Number.parseFloat(String(movie.rating)) || 0 : 0;
  const isBollywood = Boolean(
    movie && (movie.language === "Hindi" || movie.country?.toLowerCase().includes("india")),
  );

  const goTo = useCallback((i: number) => {
    setIdx(i);
    setTrailerPlaying(false);
    setTrailerEnded(false);
    setCursorExitedWhilePlaying(false);
    setProgressKey((k) => k + 1);
    remainingMsRef.current = SLIDE_DURATION;
    slideStartRef.current = Date.now();
  }, []);

  // Stable callbacks passed to HeroSlide children
  const handleMuteToggle = useCallback(() => setMuted((m) => !m), []);
  const handleTrailerReady = useCallback(() => {
    setTrailerEnded(false);
    setTrailerPlaying(true);
  }, []);
  const handleTrailerEnded = useCallback(() => {
    setTrailerPlaying(false);
    setTrailerEnded(true);
    setCursorExitedWhilePlaying(false);
    if (!pausedByUser) {
      // Smoothly rotate to next slide when trailer ends
      goTo((idxRef.current + 1) % count);
    }
  }, [count, goTo, pausedByUser]);

  const isHeroVisible = heroInView && !docHidden;

  // When the trailer starts to play, stop catalog rotation unless user takes cursor out of the trailer.
  // Rotation also pauses while offscreen/backgrounded, hovering, user-paused, or if another trailer is playing.
  const isRotationStopped =
    !isHeroVisible ||
    pausedByUser ||
    isHovered ||
    (trailerPlaying && !cursorExitedWhilePlaying) ||
    cardTrailerPlaying;

  // Compact the overlay typography/chrome only while user is actively hovering & watching the playing trailer
  const isCinemaWatching = trailerPlaying && isHovered;

  // Auto-advance — pauses when rotation is stopped, resumes when rotation continues
  useEffect(() => {
    if (count < 2) return;

    if (isRotationStopped) {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
        const elapsed = Date.now() - slideStartRef.current;
        remainingMsRef.current = Math.max(1500, remainingMsRef.current - elapsed);
      }
      return;
    }

    slideStartRef.current = Date.now();
    const delay = remainingMsRef.current;

    timerRef.current = setTimeout(() => {
      goTo((idxRef.current + 1) % count);
    }, delay);

    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
        const elapsed = Date.now() - slideStartRef.current;
        remainingMsRef.current = Math.max(1500, remainingMsRef.current - elapsed);
      }
    };
  }, [count, goTo, isRotationStopped, idx]);

  // Keyboard navigation — also uses idxRef to avoid stale closure
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key === "ArrowLeft") goTo((idxRef.current - 1 + count) % count);
      if (e.key === "ArrowRight") goTo((idxRef.current + 1) % count);
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [count, goTo]); // idxRef avoids stale closure

  const touchStartXRef = useRef<number | null>(null);
  const touchStartYRef = useRef<number | null>(null);

  const handleTouchStart = (e: React.TouchEvent) => {
    touchStartXRef.current = e.touches[0].clientX;
    touchStartYRef.current = e.touches[0].clientY;
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (touchStartXRef.current === null || touchStartYRef.current === null) return;
    const deltaX = e.changedTouches[0].clientX - touchStartXRef.current;
    const deltaY = e.changedTouches[0].clientY - touchStartYRef.current;
    if (Math.abs(deltaX) > Math.abs(deltaY) && Math.abs(deltaX) > 40) {
      if (deltaX < 0) {
        goTo((idxRef.current + 1) % count);
      } else {
        goTo((idxRef.current - 1 + count) % count);
      }
    }
    touchStartXRef.current = null;
    touchStartYRef.current = null;
  };

  if (count === 0 || !movie) return null;

  return (
    <section
      ref={sectionRef}
      className={`relative w-full overflow-hidden touch-pan-y ${
        compactTop
          ? "h-[64svh] sm:h-[74svh] min-h-[360px]"
          : "h-[calc(100svh-5.25rem)] sm:h-[88svh] lg:h-[92dvh] min-h-[460px]"
      }`}
      style={{
        marginTop: compactTop ? "0px" : "calc(-4.5rem - var(--safe-top))",
      }}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      onMouseEnter={() => {
        setIsHovered(true);
        setCursorExitedWhilePlaying(false);
      }}
      onMouseLeave={() => {
        setIsHovered(false);
        if (trailerPlaying) {
          setCursorExitedWhilePlaying(true);
        }
      }}
    >
      {/* ── Ambient glow layer subtly synced with active artwork ── */}
      <div
        className="absolute inset-0 pointer-events-none z-0 transition-all duration-[1800ms]"
        style={{
          background: `radial-gradient(ellipse 70% 50% at 22% 96%, ${palette.glowBg} 0%, transparent 65%)`,
        }}
      />

      {/* ── Slides (only mount active slide to avoid eager-loading all 5 hero backdrops on SSR) ── */}
      {FEATURED_IDS[idx] && (
        <HeroSlide
          key={FEATURED_IDS[idx]}
          movieId={FEATURED_IDS[idx]}
          active={isHeroVisible}
          muted={muted}
          replayNonce={replayNonce}
          onMuteToggle={handleMuteToggle}
          onTrailerReady={handleTrailerReady}
          onTrailerEnded={handleTrailerEnded}
        />
      )}

      {/* ── Cinematic scrim: full backdrop contrast at rest, original trailer brightness when playing ── */}
      <div
        className={`absolute inset-0 pointer-events-none z-10 transition-opacity duration-700 ${
          trailerPlaying ? "opacity-0" : "opacity-100"
        }`}
        style={{
          background: [
            "linear-gradient(180deg, rgba(6,6,8,0.5) 0%, transparent 24%, rgba(6,6,8,0.45) 62%, var(--bg-page) 100%)",
            "linear-gradient(90deg, rgba(6,6,8,0.72) 0%, rgba(6,6,8,0.35) 38%, transparent 65%)",
          ].join(", "),
        }}
      />
      <div
        className={`absolute inset-0 pointer-events-none z-10 transition-opacity duration-700 ${
          trailerPlaying ? "opacity-100" : "opacity-0"
        }`}
        style={{
          background: [
            "linear-gradient(180deg, transparent 0%, transparent 74%, rgba(6,6,8,0.55) 89%, var(--bg-page) 100%)",
            "radial-gradient(ellipse 42% 34% at 14% 84%, rgba(6,6,8,0.46) 0%, transparent 72%)",
          ].join(", "),
        }}
      />

      {/* ── Content panel (compacts cleanly when hovering & watching trailer) ── */}
      <div
        className={`relative z-20 h-full flex flex-col justify-end px-5 md:px-12 transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          isCinemaWatching
            ? "pb-10 sm:pb-12 md:pb-14 max-w-2xl"
            : compactTop
              ? "pb-14 sm:pb-20 md:pb-24 max-w-4xl"
              : "pb-24 sm:pb-24 md:pb-28 max-w-4xl"
        }`}
        style={{
          paddingTop: compactTop ? "1.5rem" : "calc(5rem + var(--safe-top) + 1rem)",
        }}
      >
        <div key={`${mediaType}:${movie.id}`} className="animate-slide-up">
          {/* Badge */}
          <div
            className={`flex items-center gap-2.5 transition-all duration-500 ${
              isCinemaWatching ? "mb-2" : "mb-4"
            }`}
          >
            <span
              className={`inline-flex items-center gap-2 rounded-full glass-pill transition-all duration-500 ${
                isCinemaWatching ? "px-2.5 py-1" : "px-3.5 py-1.5"
              }`}
              style={{
                borderColor: palette.accentBorder,
                backgroundColor: `color-mix(in srgb, ${palette.accent} 16%, rgba(10,10,12,0.45))`,
              }}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${trailerPlaying ? "animate-ping" : ""}`}
                style={{
                  backgroundColor: palette.accent,
                  boxShadow: `0 0 8px ${palette.accent}`,
                }}
              />
              <ShinyText
                text={
                  trailerPlaying
                    ? "Now Playing Trailer"
                    : mediaType === "tv"
                      ? "Trending Web Series"
                      : isBollywood
                        ? "Bollywood Spotlight"
                        : "Featured Cinema"
                }
                color={palette.accentSoft}
                shineColor="#ffffff"
                speed={trailerPlaying ? 2.2 : 3.2}
                trigger="loop"
                className="text-[10px] sm:text-xs font-bold tracking-[0.2em] uppercase"
              />
            </span>
          </div>

          {/* Official Title Logo (TMDB) or BlurText Fallback */}
          {titleLogo ? (
            <div
              className={`transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                isCinemaWatching ? "mb-2" : "mb-4"
              }`}
            >
              <img
                src={titleLogo}
                alt={movie.title}
                onError={() => setLogoBrokenFor(titleLogo)}
                className={`w-auto object-contain object-left drop-shadow-[0_12px_32px_rgba(0,0,0,0.85)] transition-all duration-500 ${
                  isCinemaWatching
                    ? "max-h-14 sm:max-h-16 md:max-h-20 max-w-[240px] sm:max-w-[320px]"
                    : "max-h-20 sm:max-h-28 md:max-h-36 max-w-[260px] sm:max-w-[420px] md:max-w-[520px]"
                }`}
              />
            </div>
          ) : (
            <BlurText
              key={`title-${mediaType}:${movie.id}`}
              text={movie.title}
              animateBy="words"
              effect="blur"
              direction="bottom"
              distance={14}
              trigger="load"
              delay={45}
              blur={6}
              className={`font-black text-white leading-[1.05] ame-display drop-shadow-2xl transition-[font-size,margin] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                isCinemaWatching
                  ? "text-xl sm:text-2xl md:text-4xl mb-2"
                  : "text-3xl sm:text-5xl md:text-7xl mb-3 sm:mb-4"
              }`}
            />
          )}

          {/* Meta row */}
          <div
            className={`flex flex-wrap items-center gap-2 transition-all duration-500 ${
              isCinemaWatching ? "text-xs mb-2.5 opacity-85" : "text-sm sm:gap-2.5 mb-3 sm:mb-4"
            }`}
          >
            <span className="inline-flex items-center gap-1 rounded-full glass-pill px-2.5 py-0.5 text-amber-300 font-semibold text-xs">
              <Star className="h-3 w-3 fill-current" />
              <CountUp to={numericRating} decimals={1} duration={0.85} trigger="load" />
            </span>
            <span className="text-white/75 font-medium">{movie.year}</span>
            {movie.runtime !== "—" && <span className="text-white/60">{movie.runtime}</span>}
            <span className="px-2 py-0.5 rounded-md glass-pill text-[11px] font-semibold text-white/80">
              {movie.maturity}
            </span>
            {movie.genres.slice(0, isCinemaWatching ? 2 : 3).map((g) => (
              <span
                key={g}
                className="hidden sm:inline-block px-2.5 py-0.5 rounded-full glass-pill text-xs text-white/85"
              >
                {g}
              </span>
            ))}
          </div>

          {/* Description (collapses out of the way while hovering & watching trailer) */}
          <p
            className={`text-white/80 max-w-xl leading-relaxed transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] overflow-hidden ${
              isCinemaWatching
                ? "max-h-0 opacity-0 mb-0 text-xs sm:text-sm"
                : "max-h-28 opacity-100 mb-6 sm:mb-8 text-sm sm:text-base md:text-lg line-clamp-2 sm:line-clamp-3"
            }`}
          >
            {movie.description}
          </p>

          {/* Action buttons */}
          <div
            className={`flex flex-wrap items-center gap-2.5 sm:gap-3 origin-bottom-left transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
              isCinemaWatching ? "scale-90 opacity-90 hover:opacity-100" : "scale-100 opacity-100"
            }`}
          >
            <SpecularButton
              size="md"
              radius={999}
              tint="#ffffff"
              tintOpacity={0.94}
              textColor="#0A0A0C"
              lineColor="rgba(255,255,255,0.95)"
              baseColor="rgba(255,255,255,0.35)"
              blur={12}
              onClick={() => {
                if (mediaType === "tv") {
                  markTvWatchStarted(movie.id, 1, 1);
                  void navigate({ to: "/watch/tv/$id", params: { id: movie.id } });
                } else {
                  markWatchStarted(movie.id);
                  void navigate({ to: "/watch/$id", params: { id: movie.id } });
                }
              }}
              className="h-11 sm:h-12 px-6 sm:px-8 font-bold text-sm sm:text-base shadow-[0_14px_32px_rgba(0,0,0,0.45)]"
            >
              <Play className="h-4 w-4 sm:h-5 sm:w-5 fill-current" />
              Watch Now
            </SpecularButton>

            {mediaType === "tv" ? (
              <>
                <LiquidGlassPanel
                  width="auto"
                  borderRadius={999}
                  bevelDepth={14}
                  scale={36}
                  frost={0.4}
                  className="hidden sm:inline-flex"
                >
                  <Link
                    to="/tv/$id"
                    params={{ id: movie.id }}
                    className="inline-flex items-center gap-2 h-11 sm:h-12 px-6 sm:px-7 text-white font-semibold text-sm sm:text-base hover:bg-white/10 transition-all duration-200"
                  >
                    <Info className="h-4 w-4 sm:h-5 sm:w-5" /> Episodes &amp; Info
                  </Link>
                </LiquidGlassPanel>
                <Link
                  to="/tv/$id"
                  params={{ id: movie.id }}
                  aria-label="Show details & episodes"
                  className="sm:hidden h-11 w-11 grid place-items-center rounded-full glass-pill text-white hover:bg-white/15 transition"
                >
                  <Info className="h-4 w-4" />
                </Link>
              </>
            ) : (
              <>
                <LiquidGlassPanel
                  width="auto"
                  borderRadius={999}
                  bevelDepth={14}
                  scale={36}
                  frost={0.4}
                  className="hidden sm:inline-flex"
                >
                  <Link
                    to="/movie/$id"
                    params={{ id: movie.id }}
                    className="inline-flex items-center gap-2 h-11 sm:h-12 px-6 sm:px-7 text-white font-semibold text-sm sm:text-base hover:bg-white/10 transition-all duration-200"
                  >
                    <Info className="h-4 w-4 sm:h-5 sm:w-5" /> More Info
                  </Link>
                </LiquidGlassPanel>
                <Link
                  to="/movie/$id"
                  params={{ id: movie.id }}
                  aria-label="More Info"
                  className="sm:hidden h-11 w-11 grid place-items-center rounded-full glass-pill text-white hover:bg-white/15 transition"
                >
                  <Info className="h-4 w-4" />
                </Link>
              </>
            )}

            <LiquidGlassPanel
              width={48}
              height={48}
              borderRadius={999}
              bevelDepth={12}
              scale={28}
              frost={0.35}
              className="shrink-0"
            >
              <button
                type="button"
                aria-label={inList ? "Remove from list" : "Add to list"}
                onClick={() => {
                  const next = !inList;
                  toggleWatchlist(movie.id, mediaType);
                  toastManager.add({
                    title: next ? "Added to My List" : "Removed from My List",
                    description: movie.title,
                    type: next ? "success" : "info",
                  });
                }}
                className="h-full w-full grid place-items-center rounded-full transition-all duration-200 active:scale-95 hover:scale-110 cursor-pointer text-white"
                style={
                  inList
                    ? {
                        backgroundColor: `color-mix(in srgb, ${palette.accent} 65%, transparent)`,
                        boxShadow: `0 0 24px ${palette.glowBg}`,
                      }
                    : undefined
                }
              >
                {inList ? (
                  <Check className="h-4 w-4 sm:h-5 sm:w-5" />
                ) : (
                  <Plus className="h-4 w-4 sm:h-5 sm:w-5" />
                )}
              </button>
            </LiquidGlassPanel>
          </div>
        </div>

        {/* ── Progress bar indicators + arrows ── */}
        <div className="flex items-center gap-3 mt-7 sm:mt-9">
          {count > 1 && (
            <button
              type="button"
              onClick={() => goTo((idx - 1 + count) % count)}
              aria-label="Previous"
              className="hidden sm:grid h-8 w-8 place-items-center rounded-full glass-pill hover:bg-white/20 transition cursor-pointer shrink-0 text-white"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
          )}

          <div className="flex gap-1.5 sm:gap-2">
            {FEATURED_IDS.map((_, i) => (
              <button
                key={i}
                type="button"
                onClick={() => goTo(i)}
                aria-label={`Slide ${i + 1}`}
                className="touch-hit-expand relative flex h-5 min-w-4 items-center justify-center transition-all duration-300 cursor-pointer"
              >
                <span
                  className="relative h-1 rounded-full overflow-hidden transition-all duration-300"
                  style={{
                    width: i === idx ? "44px" : "18px",
                    background: "rgba(255,255,255,0.22)",
                  }}
                >
                  {i === idx && (
                    <span
                      key={progressKey}
                      className="absolute inset-0 rounded-full origin-left"
                      style={{
                        background: palette.accent,
                        animation: `heroProgress ${SLIDE_DURATION}ms linear forwards`,
                        animationPlayState: isRotationStopped ? "paused" : "running",
                      }}
                    />
                  )}
                </span>
              </button>
            ))}
          </div>

          {count > 1 && (
            <button
              type="button"
              onClick={() => goTo((idx + 1) % count)}
              aria-label="Next"
              className="hidden sm:grid h-8 w-8 place-items-center rounded-full glass-pill hover:bg-white/20 transition cursor-pointer shrink-0 text-white"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          )}

          {/* Pause / Resume rotation + Replay trailer controls */}
          {count > 1 && (
            <button
              type="button"
              onClick={() => setPausedByUser((p) => !p)}
              aria-label={pausedByUser ? "Resume hero rotation" : "Pause hero rotation"}
              title={pausedByUser ? "Resume rotation" : "Pause rotation"}
              className="h-8 w-8 grid place-items-center rounded-full glass-pill hover:bg-white/20 transition cursor-pointer shrink-0 text-white/85 hover:text-white"
            >
              {pausedByUser ? (
                <Play className="h-3.5 w-3.5 fill-current" />
              ) : (
                <Pause className="h-3.5 w-3.5" />
              )}
            </button>
          )}

          {trailerEnded && (
            <button
              type="button"
              onClick={() => {
                setTrailerEnded(false);
                setReplayNonce((n) => n + 1);
              }}
              aria-label="Replay trailer"
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full glass-pill text-xs font-semibold text-white hover:bg-white/20 transition cursor-pointer shrink-0"
            >
              <RotateCcw className="h-3 w-3" />
              <span>Replay Trailer</span>
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
