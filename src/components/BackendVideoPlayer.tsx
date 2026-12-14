import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ExternalLink,
  Loader2,
  Maximize2,
  Minimize2,
  Play,
  Pause,
  RotateCcw,
  Tv,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { getPublicPlayerOrigin } from "@/lib/backend";

export interface BackendVideoPlayerProps {
  mediaType: "movie" | "tv";
  id: string;
  title: string;
  season?: number;
  episode?: number;
  imdbId?: string | null;
  backdrop?: string;
  poster?: string;
  partyMode?: boolean;
  onRetry?: () => void;
  onEmbedPlay?: (posSec?: number, durSec?: number) => void;
  onEmbedPause?: (posSec?: number, durSec?: number) => void;
  onEmbedEnded?: () => void;
  onPlayerReady?: () => void;
  onPlayerError?: (message: string) => void;
}

const DEMO_SAMPLE_VIDEO =
  "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4";

export function BackendVideoPlayer({
  mediaType,
  id,
  title,
  season,
  episode,
  imdbId,
  backdrop,
  poster,
  partyMode = false,
  onEmbedPlay,
  onEmbedPause,
  onEmbedEnded,
  onPlayerReady,
  onPlayerError,
}: BackendVideoPlayerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const demoVideoRef = useRef<HTMLVideoElement | null>(null);

  const playerOrigin = getPublicPlayerOrigin();
  const [iframeLoaded, setIframeLoaded] = useState(false);
  const [playerReady, setPlayerReady] = useState(false);
  const [embedStalled, setEmbedStalled] = useState(false);
  const [useDemoFallback, setUseDemoFallback] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [demoPlaying, setDemoPlaying] = useState(false);

  const embedSrc = useMemo(() => {
    if (!playerOrigin) return "";
    const base =
      mediaType === "tv"
        ? `${playerOrigin}/player/tv/${encodeURIComponent(id)}`
        : `${playerOrigin}/player/movie/${encodeURIComponent(id)}`;
    const params = new URLSearchParams();
    if (title) params.set("title", title);
    if (mediaType === "tv") {
      if (season) params.set("season", String(season));
      if (episode) params.set("episode", String(episode));
    }
    if (imdbId) params.set("imdbId", imdbId);
    if (partyMode) params.set("party", "1");
    const qs = params.toString();
    return qs ? `${base}?${qs}` : base;
  }, [playerOrigin, mediaType, id, title, season, episode, imdbId, partyMode]);

  const directWatchUrl = useMemo(() => {
    if (!playerOrigin) return "";
    if (mediaType === "tv") {
      const qs = new URLSearchParams();
      if (season) qs.set("season", String(season));
      if (episode) qs.set("episode", String(episode));
      const s = qs.toString();
      return `${playerOrigin}/watch/tv/${encodeURIComponent(id)}${s ? `?${s}` : ""}`;
    }
    return `${playerOrigin}/watch/${encodeURIComponent(id)}`;
  }, [playerOrigin, mediaType, id, season, episode]);

  useEffect(() => {
    setIframeLoaded(false);
    setPlayerReady(false);
    setEmbedStalled(false);
    setUseDemoFallback(false);
  }, [embedSrc]);

  // If the iframe finishes loading (or stalls) without emitting meow-player ready
  // (e.g. an older failover backend where /player/* returns 404 or blocks framing),
  // surface direct-watch & demo fallback controls instead of a silent black frame.
  useEffect(() => {
    if (!embedSrc || useDemoFallback || playerReady) return;
    const waitMs = iframeLoaded ? 3_500 : 8_000;
    const timer = setTimeout(() => {
      setEmbedStalled(true);
    }, waitMs);
    return () => clearTimeout(timer);
  }, [embedSrc, useDemoFallback, playerReady, iframeLoaded]);

  useEffect(() => {
    if (!playerOrigin) return;
    let allowedOrigin = "";
    try {
      allowedOrigin = new URL(playerOrigin).origin;
    } catch {
      return;
    }

    const onMessage = (event: MessageEvent) => {
      const isExpectedWindow =
        Boolean(iframeRef.current?.contentWindow) &&
        event.source === iframeRef.current?.contentWindow;
      const isHttpOrigin =
        event.origin.startsWith("https://") || event.origin.startsWith("http://");
      // Allow both exact playerOrigin and 307-redirected target window (e.g. Vercel -> Coolify/Netlify)
      if (event.origin !== allowedOrigin && !(isExpectedWindow && isHttpOrigin)) {
        return;
      }
      const data = event.data as {
        source?: string;
        type?: string;
        currentTime?: number;
        duration?: number;
        message?: string;
      } | null;
      if (!data || data.source !== "meow-player") return;

      if (data.type === "ready") {
        setIframeLoaded(true);
        setPlayerReady(true);
        setEmbedStalled(false);
        onPlayerReady?.();
      } else if (data.type === "playing") {
        onEmbedPlay?.(data.currentTime, data.duration);
      } else if (data.type === "paused") {
        onEmbedPause?.(data.currentTime, data.duration);
      } else if (data.type === "ended") {
        onEmbedEnded?.();
      } else if (data.type === "error" && data.message) {
        onPlayerError?.(data.message);
      }
    };

    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [playerOrigin, onEmbedPlay, onEmbedPause, onEmbedEnded, onPlayerReady, onPlayerError]);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  const toggleFullscreen = useCallback(async () => {
    const el = containerRef.current;
    if (!el) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await el.requestFullscreen();
      }
    } catch {
      /* ignore fullscreen restrictions */
    }
  }, []);

  // Keyboard shortcut: F for fullscreen
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key === "f" || e.key === "F") {
        e.preventDefault();
        void toggleFullscreen();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [toggleFullscreen]);

  // ── Live Hosted Player (served by meow-movies-backend) ──────────────────────
  if (embedSrc && !useDemoFallback) {
    return (
      <div ref={containerRef} className="relative w-full overflow-visible">
        {/* Deterministic 46px header + exact 16:9 video frame height without JS resize loops */}
        <div className="w-full pointer-events-none" aria-hidden="true">
          <div className="h-[46px]" />
          <div className="w-full aspect-video" />
        </div>

        {!iframeLoaded && (
          <div className="absolute inset-x-0 top-[46px] bottom-0 z-10 grid place-items-center bg-black/90 rounded-2xl border border-white/15">
            <div className="flex flex-col items-center gap-3 text-center px-4">
              <Loader2 className="h-8 w-8 animate-spin text-primary" />
              <p className="text-xs text-white/70">Connecting to playback engine…</p>
            </div>
          </div>
        )}

        {embedStalled && !playerReady && (
          <div className="absolute inset-x-3 bottom-3 z-20 rounded-2xl bg-black/85 backdrop-blur-xl border border-amber-400/25 px-4 py-3 flex flex-wrap items-center justify-between gap-3 shadow-2xl">
            <div className="flex items-center gap-2.5 min-w-0">
              <AlertTriangle className="h-4 w-4 text-amber-300 shrink-0" />
              <p className="text-xs text-white/85">
                Embedded player did not respond. You can open the stream directly or preview demo
                playback.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {directWatchUrl && (
                <a
                  href={directWatchUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full bg-white text-black text-xs font-semibold hover:bg-white/90 transition"
                >
                  <span>Open Stream</span>
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}
              <Button
                type="button"
                size="sm"
                variant="secondary"
                className="h-8 rounded-full bg-white/10 hover:bg-white/20 text-white border border-white/15 text-xs"
                onClick={() => setUseDemoFallback(true)}
              >
                Demo Preview
              </Button>
            </div>
          </div>
        )}

        <iframe
          ref={iframeRef}
          key={embedSrc}
          src={embedSrc}
          title={title}
          className="absolute inset-0 w-full h-full border-0 block bg-transparent overflow-hidden"
          allow="autoplay; fullscreen; picture-in-picture; encrypted-media"
          allowFullScreen
          referrerPolicy="origin"
          onLoad={() => setIframeLoaded(true)}
        />
      </div>
    );
  }

  // ── Contributor Demo Player (when BACKEND_URL is not configured or fallback active) ──
  return (
    <div
      ref={containerRef}
      className="relative w-full aspect-video bg-black rounded-xl overflow-hidden group"
    >
      <video
        ref={demoVideoRef}
        src={DEMO_SAMPLE_VIDEO}
        poster={backdrop || poster}
        controls
        playsInline
        className="w-full h-full object-cover"
        onPlay={() => {
          setDemoPlaying(true);
          onEmbedPlay?.(demoVideoRef.current?.currentTime, demoVideoRef.current?.duration);
        }}
        onPause={() => {
          setDemoPlaying(false);
          onEmbedPause?.(demoVideoRef.current?.currentTime, demoVideoRef.current?.duration);
        }}
      />

      <div className="pointer-events-none absolute top-3 left-3 z-20 flex items-center gap-2 rounded-full bg-black/75 backdrop-blur-md border border-white/15 px-3 py-1.5 text-[11px] text-white/85">
        <Tv className="h-3.5 w-3.5 text-primary" />
        <span>
          Demo Player Mode
          {mediaType === "tv" && season && episode ? ` · S${season}E${episode}` : ""}
        </span>
      </div>

      <div className="absolute top-3 right-3 z-20 flex items-center gap-1.5">
        {embedSrc && (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="h-8 rounded-full bg-black/70 hover:bg-black/90 text-white border border-white/15 text-xs gap-1.5"
            onClick={() => {
              setUseDemoFallback(false);
              setEmbedStalled(false);
              setIframeLoaded(false);
            }}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Retry Player
          </Button>
        )}
        <Button
          type="button"
          size="sm"
          variant="secondary"
          className="h-8 rounded-full bg-black/70 hover:bg-black/90 text-white border border-white/15 text-xs gap-1.5"
          onClick={() => {
            const v = demoVideoRef.current;
            if (!v) return;
            if (v.paused) {
              void v.play().catch(() => {});
            } else {
              v.pause();
            }
          }}
        >
          {demoPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
          {demoPlaying ? "Pause" : "Preview"}
        </Button>
        <Button
          type="button"
          size="icon"
          variant="secondary"
          className="h-8 w-8 rounded-full bg-black/70 hover:bg-black/90 text-white border border-white/15"
          onClick={toggleFullscreen}
          title={isFullscreen ? "Exit fullscreen" : "Fullscreen (F)"}
        >
          {isFullscreen ? (
            <Minimize2 className="h-3.5 w-3.5" />
          ) : (
            <Maximize2 className="h-3.5 w-3.5" />
          )}
        </Button>
      </div>
    </div>
  );
}
