import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Maximize2, Minimize2, Play, Pause, RefreshCw, Tv } from "lucide-react";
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
  onRetry,
  onEmbedPlay,
  onEmbedPause,
  onPlayerReady,
  onPlayerError,
}: BackendVideoPlayerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const demoVideoRef = useRef<HTMLVideoElement | null>(null);

  const playerOrigin = getPublicPlayerOrigin();
  const [iframeLoaded, setIframeLoaded] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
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
    if (reloadNonce > 0) params.set("_r", String(reloadNonce));
    const qs = params.toString();
    return qs ? `${base}?${qs}` : base;
  }, [playerOrigin, mediaType, id, title, season, episode, imdbId, partyMode, reloadNonce]);

  useEffect(() => {
    setIframeLoaded(false);
  }, [embedSrc]);

  useEffect(() => {
    if (!playerOrigin) return;
    let allowedOrigin = "";
    try {
      allowedOrigin = new URL(playerOrigin).origin;
    } catch {
      return;
    }

    const onMessage = (event: MessageEvent) => {
      if (event.origin !== allowedOrigin) return;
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
        onPlayerReady?.();
      } else if (data.type === "playing") {
        onEmbedPlay?.(data.currentTime, data.duration);
      } else if (data.type === "paused") {
        onEmbedPause?.(data.currentTime, data.duration);
      } else if (data.type === "error" && data.message) {
        onPlayerError?.(data.message);
      }
    };

    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [playerOrigin, onEmbedPlay, onEmbedPause, onPlayerReady, onPlayerError]);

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

  const handleReload = useCallback(() => {
    if (iframeRef.current?.contentWindow && playerOrigin) {
      try {
        iframeRef.current.contentWindow.postMessage(
          { target: "meow-player", type: "retry" },
          new URL(playerOrigin).origin,
        );
      } catch {
        /* fallback to iframe reload */
      }
    }
    setReloadNonce((n) => n + 1);
    onRetry?.();
  }, [playerOrigin, onRetry]);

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
  if (embedSrc) {
    return (
      <div
        ref={containerRef}
        className="relative w-full aspect-video bg-black rounded-xl overflow-hidden group"
      >
        {!iframeLoaded && (
          <div className="absolute inset-0 z-10 grid place-items-center bg-black/90">
            <div className="flex flex-col items-center gap-3 text-center px-4">
              <Loader2 className="h-8 w-8 animate-spin text-primary" />
              <p className="text-xs text-white/70">Connecting to playback engine…</p>
            </div>
          </div>
        )}

        <iframe
          ref={iframeRef}
          key={embedSrc}
          src={embedSrc}
          title={title}
          className="w-full h-full border-0"
          allow="autoplay; fullscreen; picture-in-picture; encrypted-media"
          allowFullScreen
          referrerPolicy="origin"
          onLoad={() => setIframeLoaded(true)}
        />

        <div className="absolute top-3 right-3 z-20 flex items-center gap-1.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
          <Button
            type="button"
            size="icon"
            variant="secondary"
            className="h-8 w-8 rounded-full bg-black/70 hover:bg-black/90 text-white border border-white/15"
            onClick={handleReload}
            title="Reload player"
          >
            <RefreshCw className="h-3.5 w-3.5" />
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

  // ── Contributor Demo Player (when BACKEND_URL is not configured) ──────────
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
