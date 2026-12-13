"use client";

/**
 * HoverVideoPlayer Component (adapted from @cult-ui/hover-video-player)
 *
 * Plays video/trailers on hover/touch with:
 * - Lazy IntersectionObserver mounting & preloading
 * - Native MP4/WebM `<video>`, Vimeo SDK, and YouTube trailer embed support
 * - Mobile touch support, Picture-in-Picture, custom overlays, and mute/controls
 */
import React, {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Maximize, Minimize, Pause, Play, Volume2, VolumeX } from "lucide-react";
import { AnimatePresence, m, useReducedMotion } from "motion/react";

import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";

const hoverTransition = {
  duration: 0.18,
  ease: [0.2, 0, 0, 1],
} as const;

const hoverSpring = {
  type: "spring",
  duration: 0.3,
  bounce: 0,
} as const;

// Types
interface VideoPlayerState {
  isHovering: boolean;
  isPlaying: boolean;
  isLoading: boolean;
  progress: number;
  muted: boolean;
  volume: number;
  isPiP: boolean;
  isMobile: boolean;
  controlsVisible: boolean;
  showThumbnail: boolean;
  isInView: boolean;
}

export interface HoverVideoPlayerProps {
  videoSrc: string;
  thumbnailSrc?: string;
  hoverOverlay?: React.ReactNode;
  pausedOverlay?: React.ReactNode;
  loadingOverlay?: React.ReactNode;
  playbackStartDelay?: number;
  restartOnPaused?: boolean;
  unloadVideoOnPaused?: boolean;
  playbackRangeStart?: number;
  playbackRangeEnd?: number;
  muted?: boolean;
  loop?: boolean;
  preload?: "auto" | "metadata" | "none";
  className?: string;
  style?: React.CSSProperties;
  onHoverStart?: () => void;
  onHoverEnd?: () => void;
  onPlaybackChange?: (playing: boolean) => void;
  forceActive?: boolean;
  enableControls?: boolean;
  cropTop?: number;
  cropBottom?: number;
  isVimeo?: boolean;
}

interface HoverVideoPlayerContextType {
  isPlaying: boolean;
  isHovering: boolean;
  isLoading: boolean;
  progress: number;
  volume: number;
  muted: boolean;
  isPiP: boolean;
  isMobile: boolean;
  controlsVisible: boolean;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  togglePlay: () => void;
  toggleMute: () => void;
  togglePiP: () => void;
  setVolume: (value: number) => void;
  setProgress: (value: number) => void;
  seekProgress: (value: number) => void;
  setSeekProgressHandler: (handler: ((value: number) => void | Promise<void>) | null) => void;
  setVideoLoading: (isLoading: boolean) => void;
  setVideoPlaying: (isPlaying: boolean) => void;
  cropTop: number;
  cropBottom: number;
  thumbnailSrc?: string;
}

interface VimeoPlayer {
  destroy: () => void;
  ready: () => Promise<void>;
  setVolume: (volume: number) => Promise<void>;
  getDuration: () => Promise<number>;
  setCurrentTime: (seconds: number) => Promise<number>;
  play: () => Promise<void>;
  pause: () => Promise<void>;
  on: (event: string, callback: (...args: unknown[]) => void) => void;
  off: (event: string, callback: (...args: unknown[]) => void) => void;
}

interface VimeoConstructor {
  Player: new (element: HTMLElement, options: Record<string, unknown>) => VimeoPlayer;
}

const HoverVideoPlayerContext = createContext<HoverVideoPlayerContextType | null>(null);

const useHoverVideoPlayer = () => {
  const context = useContext(HoverVideoPlayerContext);
  if (!context) {
    throw new Error("useHoverVideoPlayer must be used within a HoverVideoPlayer");
  }
  return context;
};

function debounce<T extends (...args: unknown[]) => void>(
  func: T,
  wait: number,
): {
  (...args: Parameters<T>): void;
  cancel: () => void;
} {
  let timeoutId: ReturnType<typeof setTimeout> | null = null;

  const debouncedFn = (...args: Parameters<T>) => {
    if (timeoutId) clearTimeout(timeoutId);
    timeoutId = setTimeout(() => func(...args), wait);
  };

  debouncedFn.cancel = () => {
    if (timeoutId) {
      clearTimeout(timeoutId);
      timeoutId = null;
    }
  };

  return debouncedFn;
}

function isVimeoUrl(url: string): boolean {
  return url.includes("player.vimeo.com/video/") || url.includes("vimeo.com/");
}

function extractYouTubeId(url: string): string | null {
  if (!url) return null;
  if (/^[a-zA-Z0-9_-]{11}$/.test(url)) return url;
  const embedMatch = url.match(/youtube(?:-nocookie)?\.com\/embed\/([a-zA-Z0-9_-]{11})/);
  if (embedMatch?.[1]) return embedMatch[1];
  const watchMatch = url.match(/[?&]v=([a-zA-Z0-9_-]{11})/);
  if (watchMatch?.[1]) return watchMatch[1];
  const shortMatch = url.match(/youtu\.be\/([a-zA-Z0-9_-]{11})/);
  if (shortMatch?.[1]) return shortMatch[1];
  return null;
}

function loadVimeoSDK(): Promise<VimeoConstructor> {
  return new Promise((resolve, reject) => {
    const win = window as unknown as { Vimeo?: VimeoConstructor };
    if (win.Vimeo) {
      resolve(win.Vimeo);
      return;
    }

    const script = document.createElement("script");
    script.src = "https://player.vimeo.com/api/player.js";
    script.async = true;
    script.onload = () => {
      if (win.Vimeo) resolve(win.Vimeo);
      else reject(new Error("Vimeo SDK failed to initialize"));
    };
    script.onerror = reject;
    document.body.appendChild(script);
  });
}

const HoverVideoPlayer: React.FC<HoverVideoPlayerProps> = ({
  videoSrc,
  thumbnailSrc,
  hoverOverlay,
  pausedOverlay,
  loadingOverlay,
  playbackStartDelay = 0,
  restartOnPaused = false,
  unloadVideoOnPaused = false,
  playbackRangeStart,
  playbackRangeEnd,
  muted: initialMuted = true,
  loop = true,
  preload = "metadata",
  className,
  style,
  onHoverStart,
  onHoverEnd,
  onPlaybackChange,
  forceActive = false,
  enableControls = false,
  cropTop = 0,
  cropBottom = 0,
  isVimeo = false,
}) => {
  const youtubeId = useMemo(() => extractYouTubeId(videoSrc), [videoSrc]);
  const isVimeoVideo = isVimeo || isVimeoUrl(videoSrc);
  const isEmbedVideo = isVimeoVideo || Boolean(youtubeId);

  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const delayTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seekProgressHandlerRef = useRef<((value: number) => void | Promise<void>) | null>(null);

  const [youtubeArmed, setYoutubeArmed] = useState(false);

  const [state, setState] = useState<VideoPlayerState>({
    isHovering: false,
    isPlaying: false,
    isLoading: false,
    progress: 0,
    muted: initialMuted,
    volume: 1,
    isPiP: false,
    isMobile: false,
    controlsVisible: false,
    showThumbnail: true,
    isInView: false,
  });

  const checkMobile = useMemo(
    () =>
      debounce(() => {
        setState((prev) => ({
          ...prev,
          isMobile: typeof window !== "undefined" ? window.innerWidth <= 768 : false,
        }));
      }, 200),
    [],
  );

  useEffect(() => {
    onPlaybackChange?.(state.isPlaying);
  }, [state.isPlaying, onPlaybackChange]);

  const handleTouchStart = useCallback(() => {
    if (state.isMobile) {
      setState((prev) => ({ ...prev, controlsVisible: !prev.controlsVisible }));
    }
  }, [state.isMobile]);

  const handleHoverStart = useCallback(() => {
    if (!state.isMobile) {
      setState((prev) => ({ ...prev, isHovering: true }));
      onHoverStart?.();
    }
  }, [state.isMobile, onHoverStart]);

  const handleHoverEnd = useCallback(() => {
    if (!state.isMobile) {
      setState((prev) => ({ ...prev, isHovering: false, isPlaying: false, showThumbnail: true }));
      setYoutubeArmed(false);
      onHoverEnd?.();
    }
  }, [state.isMobile, onHoverEnd]);

  const playVideo = useCallback(() => {
    if (!videoRef.current || !state.isInView) return;
    const video = videoRef.current;
    setState((prev) => ({ ...prev, isLoading: true }));

    const attemptPlay = () => {
      video
        .play()
        .then(() => {
          setState((prev) => ({
            ...prev,
            isLoading: false,
            isPlaying: true,
            showThumbnail: false,
          }));
        })
        .catch((error: { name?: string }) => {
          if (error?.name !== "AbortError") {
            setState((prev) => ({
              ...prev,
              isLoading: false,
              showThumbnail: true,
            }));
          }
        });
    };

    if (video.readyState >= 3) {
      attemptPlay();
    } else {
      const handleCanPlay = () => {
        video.removeEventListener("canplay", handleCanPlay);
        attemptPlay();
      };
      video.addEventListener("canplay", handleCanPlay);
    }
  }, [state.isInView]);

  const pauseVideo = useCallback(() => {
    if (youtubeId) {
      setYoutubeArmed(false);
      setState((prev) => ({ ...prev, isPlaying: false, isLoading: false, showThumbnail: true }));
      return;
    }
    if (!videoRef.current) return;
    videoRef.current.pause();
    setState((prev) => ({
      ...prev,
      isPlaying: false,
      showThumbnail: true,
    }));
    if (restartOnPaused) {
      videoRef.current.currentTime = playbackRangeStart || 0;
    }
  }, [youtubeId, restartOnPaused, playbackRangeStart]);

  // Mobile detection
  useEffect(() => {
    checkMobile();
    window.addEventListener("resize", checkMobile);
    return () => {
      window.removeEventListener("resize", checkMobile);
      checkMobile.cancel();
    };
  }, [checkMobile]);

  // Intersection Observer
  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          const isNowInView = entry.isIntersecting;
          setState((prev) => ({ ...prev, isInView: isNowInView }));
          if (!isNowInView) pauseVideo();
        });
      },
      { root: null, rootMargin: "50px", threshold: 0.1 },
    );

    if (containerRef.current) observer.observe(containerRef.current);
    return () => observer.disconnect();
  }, [pauseVideo]);

  // HTML5 <video> events
  useEffect(() => {
    if (isEmbedVideo) return;
    const video = videoRef.current;
    if (!video || !state.isInView || !videoSrc) return;

    const handlers = {
      loadstart: () => setState((prev) => ({ ...prev, isLoading: true })),
      loadeddata: () => {
        setState((prev) => ({ ...prev, isLoading: false }));
        if (state.isHovering || state.controlsVisible) playVideo();
      },
      timeupdate: () => {
        if (!Number.isFinite(video.duration) || video.duration <= 0) return;
        const cap =
          playbackRangeEnd && playbackRangeEnd < video.duration ? playbackRangeEnd : video.duration;
        if (playbackRangeEnd && video.currentTime >= playbackRangeEnd) {
          video.currentTime = playbackRangeStart || 0;
        }
        setState((prev) => ({ ...prev, progress: (video.currentTime / cap) * 100 }));
      },
      playing: () =>
        setState((prev) => ({
          ...prev,
          isLoading: false,
          isPlaying: true,
          showThumbnail: false,
        })),
      pause: () =>
        setState((prev) => ({
          ...prev,
          isPlaying: false,
          showThumbnail: true,
        })),
      error: () =>
        setState((prev) => ({
          ...prev,
          isLoading: false,
          showThumbnail: true,
        })),
    };

    Object.entries(handlers).forEach(([event, handler]) => {
      video.addEventListener(event, handler);
    });

    if (!video.src) {
      video.src = videoSrc;
      video.load();
    }

    return () => {
      Object.entries(handlers).forEach(([event, handler]) => {
        video.removeEventListener(event, handler);
      });
    };
  }, [
    isEmbedVideo,
    state.isInView,
    state.isHovering,
    state.controlsVisible,
    playVideo,
    videoSrc,
    playbackRangeStart,
    playbackRangeEnd,
  ]);

  // Hover / touch playback scheduler (supports playbackStartDelay e.g. 2000ms)
  useEffect(() => {
    if (delayTimeoutRef.current) {
      clearTimeout(delayTimeoutRef.current);
      delayTimeoutRef.current = null;
    }

    if (!state.isInView || isVimeoVideo) return;

    const active = forceActive || (state.isMobile ? state.controlsVisible : state.isHovering);

    if (!active) {
      if (youtubeId) {
        setYoutubeArmed(false);
        setState((prev) => ({ ...prev, isPlaying: false, isLoading: false, showThumbnail: true }));
      } else {
        pauseVideo();
      }
      return;
    }

    if (!videoSrc) return;

    if (playbackStartDelay > 0) {
      delayTimeoutRef.current = setTimeout(() => {
        if (youtubeId) {
          setState((prev) => ({ ...prev, isLoading: true }));
          setYoutubeArmed(true);
        } else {
          playVideo();
        }
      }, playbackStartDelay);
    } else if (youtubeId) {
      setState((prev) => ({ ...prev, isLoading: true }));
      setYoutubeArmed(true);
    } else {
      playVideo();
    }

    return () => {
      if (delayTimeoutRef.current) {
        clearTimeout(delayTimeoutRef.current);
        delayTimeoutRef.current = null;
      }
    };
  }, [
    state.isInView,
    state.isMobile,
    state.controlsVisible,
    state.isHovering,
    playVideo,
    pauseVideo,
    playbackStartDelay,
    forceActive,
    isVimeoVideo,
    youtubeId,
    videoSrc,
  ]);

  // Keep muted state synchronized with prop changes (e.g. external mute orb)
  useEffect(() => {
    setState((prev) => (prev.muted === initialMuted ? prev : { ...prev, muted: initialMuted }));
  }, [initialMuted]);

  // Volume effect for HTML5 video
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = state.muted;
    video.volume = state.volume;
  }, [state.muted, state.volume]);

  const togglePlayPause = useCallback(() => {
    if (youtubeId) {
      setYoutubeArmed((v) => !v);
      setState((prev) => ({ ...prev, isPlaying: !prev.isPlaying, showThumbnail: prev.isPlaying }));
      return;
    }
    if (state.isPlaying) pauseVideo();
    else playVideo();
  }, [youtubeId, state.isPlaying, pauseVideo, playVideo]);

  const toggleMute = useCallback(() => {
    setState((prev) => ({ ...prev, muted: !prev.muted }));
  }, []);

  const togglePiP = useCallback(async () => {
    if (typeof document === "undefined" || !document.pictureInPictureEnabled) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
        setState((prev) => ({ ...prev, isPiP: false }));
      } else if (videoRef.current) {
        await videoRef.current.requestPictureInPicture();
        setState((prev) => ({ ...prev, isPiP: true }));
      }
    } catch (error) {
      console.error("PiP error:", error);
    }
  }, []);

  const setSeekProgressHandler = useCallback(
    (handler: ((value: number) => void | Promise<void>) | null) => {
      seekProgressHandlerRef.current = handler;
    },
    [],
  );

  const seekProgress = useCallback((value: number) => {
    const nextProgress = Math.min(100, Math.max(0, value));
    setState((prev) => ({ ...prev, progress: nextProgress }));
    if (seekProgressHandlerRef.current) {
      void seekProgressHandlerRef.current(nextProgress);
      return;
    }
    const video = videoRef.current;
    if (!video || !Number.isFinite(video.duration) || video.duration <= 0) return;
    video.currentTime = (nextProgress / 100) * video.duration;
  }, []);

  const setProgress = useCallback((value: number) => {
    setState((prev) => ({ ...prev, progress: value }));
  }, []);

  const setVolume = useCallback((value: number) => {
    setState((prev) => ({ ...prev, volume: value }));
  }, []);

  const setVideoLoading = useCallback((isLoading: boolean) => {
    setState((prev) => ({ ...prev, isLoading }));
  }, []);

  const setVideoPlaying = useCallback((isPlaying: boolean) => {
    setState((prev) => ({
      ...prev,
      isPlaying,
      showThumbnail: !isPlaying,
    }));
  }, []);

  const contextValue = useMemo<HoverVideoPlayerContextType>(
    () => ({
      isPlaying: state.isPlaying,
      isHovering: state.isHovering,
      isLoading: state.isLoading,
      progress: state.progress,
      volume: state.volume,
      muted: state.muted,
      isPiP: state.isPiP,
      isMobile: state.isMobile,
      controlsVisible: state.controlsVisible,
      videoRef,
      togglePlay: togglePlayPause,
      toggleMute,
      togglePiP,
      setVolume,
      setProgress,
      seekProgress,
      setSeekProgressHandler,
      setVideoLoading,
      setVideoPlaying,
      cropTop,
      cropBottom,
      thumbnailSrc,
    }),
    [
      state,
      togglePlayPause,
      toggleMute,
      togglePiP,
      setVolume,
      setProgress,
      seekProgress,
      setSeekProgressHandler,
      setVideoLoading,
      setVideoPlaying,
      cropTop,
      cropBottom,
      thumbnailSrc,
    ],
  );

  return (
    <HoverVideoPlayerContext.Provider value={contextValue}>
      <m.div
        ref={containerRef}
        className={cn("group relative overflow-hidden", className)}
        style={{
          ...style,
          paddingTop: `${cropTop}%`,
          paddingBottom: `${cropBottom}%`,
        }}
        onHoverStart={handleHoverStart}
        onHoverEnd={handleHoverEnd}
        onTouchStart={handleTouchStart}
      >
        {/* Video / Embed Layer */}
        {state.isInView && videoSrc && (
          <HoverVideoPlayerVideo
            src={videoSrc}
            youtubeArmed={youtubeArmed}
            unloadVideoOnPaused={unloadVideoOnPaused}
            loop={loop}
            preload={preload}
          />
        )}

        {/* Thumbnail */}
        {thumbnailSrc && <HoverVideoPlayerThumbnail src={thumbnailSrc} />}

        {/* Overlays */}
        {pausedOverlay && (
          <HoverVideoPlayerPausedOverlay>{pausedOverlay}</HoverVideoPlayerPausedOverlay>
        )}
        {loadingOverlay && (
          <HoverVideoPlayerLoadingOverlay>{loadingOverlay}</HoverVideoPlayerLoadingOverlay>
        )}
        {hoverOverlay && !state.isMobile && (
          <HoverVideoPlayerHoverOverlay>{hoverOverlay}</HoverVideoPlayerHoverOverlay>
        )}

        {/* Controls */}
        {enableControls && (
          <HoverVideoPlayerControls>
            <div className="flex items-center space-x-2">
              <HoverVideoPlayerPlayPauseButton />
              <HoverVideoPlayerVolumeControl />
              {!isEmbedVideo && <HoverVideoPlayerPiPButton />}
            </div>
            {!youtubeId && <HoverVideoPlayerProgressBar />}
          </HoverVideoPlayerControls>
        )}
      </m.div>
    </HoverVideoPlayerContext.Provider>
  );
};

const HoverVideoPlayerVideo: React.FC<{
  src: string;
  youtubeArmed: boolean;
  unloadVideoOnPaused: boolean;
  loop: boolean;
  preload: string;
}> = ({ src, youtubeArmed, loop, preload }) => {
  const {
    videoRef,
    muted,
    cropTop,
    cropBottom,
    isHovering,
    isMobile,
    controlsVisible,
    setProgress,
    setSeekProgressHandler,
    setVideoLoading,
    setVideoPlaying,
  } = useHoverVideoPlayer();

  const youtubeId = extractYouTubeId(src);
  const isVimeoVideo = isVimeoUrl(src);
  const containerRef = useRef<HTMLDivElement>(null);
  const ytIframeRef = useRef<HTMLIFrameElement>(null);
  const playerRef = useRef<VimeoPlayer | null>(null);
  const revealTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [ytReadyToReveal, setYtReadyToReveal] = useState(false);
  const shouldPlayVimeo = isMobile ? controlsVisible : isHovering;
  const shouldPlayVimeoRef = useRef(shouldPlayVimeo);

  useEffect(() => {
    setYtReadyToReveal(false);
    return () => {
      if (revealTimeoutRef.current) {
        clearTimeout(revealTimeoutRef.current);
        revealTimeoutRef.current = null;
      }
    };
  }, [youtubeArmed, src]);

  useEffect(() => {
    shouldPlayVimeoRef.current = shouldPlayVimeo;
  }, [shouldPlayVimeo]);

  // YouTube mute/unmute postMessage without reloading iframe
  useEffect(() => {
    if (!youtubeId || !youtubeArmed) return;
    try {
      ytIframeRef.current?.contentWindow?.postMessage(
        JSON.stringify({
          event: "command",
          func: muted ? "mute" : "unMute",
          args: [],
        }),
        "*",
      );
    } catch {
      // ignore cross-origin postMessage errors
    }
  }, [youtubeId, youtubeArmed, muted]);

  // Vimeo SDK integration
  useEffect(() => {
    if (!isVimeoVideo || !containerRef.current) return;

    const videoId = src.split("/").pop() || "";
    let player: VimeoPlayer | null = null;
    setVideoLoading(true);

    loadVimeoSDK()
      .then((Vimeo) => {
        if (!containerRef.current) return;

        player = new Vimeo.Player(containerRef.current, {
          id: videoId,
          autopause: false,
          muted,
          loop,
          responsive: true,
          controls: false,
          autoplay: false,
          volume: 1,
        });

        playerRef.current = player;
        setSeekProgressHandler(async (value) => {
          const duration = await player?.getDuration();
          if (!duration || !Number.isFinite(duration)) return;
          await player?.setCurrentTime((value / 100) * duration);
        });

        void player.ready().then(() => {
          setVideoLoading(false);
          if (shouldPlayVimeoRef.current) {
            player
              ?.play()
              .then(() => setVideoPlaying(true))
              .catch(() => setVideoPlaying(false));
          }
        });

        player.on("play", () => {
          setVideoLoading(false);
          setVideoPlaying(true);
        });
        player.on("pause", () => setVideoPlaying(false));
        player.on("timeupdate", (raw) => {
          const data = raw as { duration?: number; seconds?: number };
          if (!data.duration || !Number.isFinite(data.duration) || !data.seconds) return;
          setProgress((data.seconds / data.duration) * 100);
        });
        player.on("error", () => {
          setVideoLoading(false);
          setVideoPlaying(false);
        });
      })
      .catch(() => setVideoLoading(false));

    return () => {
      if (player) {
        player.destroy();
        playerRef.current = null;
      }
      setSeekProgressHandler(null);
    };
  }, [
    isVimeoVideo,
    src,
    muted,
    loop,
    setProgress,
    setSeekProgressHandler,
    setVideoLoading,
    setVideoPlaying,
  ]);

  useEffect(() => {
    if (!isVimeoVideo) return;
    const player = playerRef.current;
    if (!player) return;

    if (shouldPlayVimeo) {
      setVideoLoading(true);
      player
        .play()
        .then(() => {
          setVideoLoading(false);
          setVideoPlaying(true);
        })
        .catch(() => {
          setVideoLoading(false);
          setVideoPlaying(false);
        });
    } else {
      player
        .pause()
        .then(() => setVideoPlaying(false))
        .catch(() => {});
    }
  }, [isVimeoVideo, shouldPlayVimeo, setVideoLoading, setVideoPlaying]);

  if (youtubeId) {
    if (!youtubeArmed) return null;
    const params = new URLSearchParams({
      autoplay: "1",
      mute: muted ? "1" : "0",
      controls: "0",
      loop: loop ? "1" : "0",
      playlist: loop ? youtubeId : "",
      rel: "0",
      modestbranding: "1",
      playsinline: "1",
      iv_load_policy: "3",
      disablekb: "1",
      fs: "0",
      enablejsapi: "1",
      origin: typeof window !== "undefined" ? window.location.origin : "",
    });

    return (
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <iframe
          ref={ytIframeRef}
          src={`https://www.youtube-nocookie.com/embed/${youtubeId}?${params.toString()}`}
          allow="autoplay; encrypted-media"
          className={cn(
            "absolute border-none transition-opacity duration-500",
            ytReadyToReveal ? "opacity-100" : "opacity-0",
          )}
          style={{
            top: "50%",
            left: "50%",
            width: "calc(100% + 256px)",
            height: "calc(100% + 144px)",
            transform: "translate(-50%, -50%)",
            pointerEvents: "none",
          }}
          onLoad={() => {
            if (revealTimeoutRef.current) clearTimeout(revealTimeoutRef.current);
            revealTimeoutRef.current = setTimeout(() => {
              setYtReadyToReveal(true);
              setVideoLoading(false);
              setVideoPlaying(true);
            }, 350);
          }}
          title="Trailer preview"
        />
      </div>
    );
  }

  if (isVimeoVideo) {
    return <div ref={containerRef} className="absolute inset-0" />;
  }

  return (
    <video
      ref={videoRef}
      className="absolute inset-0 h-full w-full object-cover"
      style={{
        top: `-${cropTop}%`,
        bottom: `-${cropBottom}%`,
        height: `calc(100% + ${cropTop + cropBottom}%)`,
      }}
      muted={muted}
      loop={loop}
      preload={preload}
      playsInline
      crossOrigin="anonymous"
      aria-label="Video player"
    />
  );
};

const HoverVideoPlayerThumbnail: React.FC<{ src: string }> = ({ src }) => {
  const { cropTop, cropBottom, isLoading, isPlaying } = useHoverVideoPlayer();
  const shouldReduceMotion = useReducedMotion();
  const shouldShowThumbnail = !isPlaying || isLoading;

  return (
    <m.div
      className="pointer-events-none absolute inset-0 z-1 h-full w-full transform-gpu"
      style={{
        top: `-${cropTop}%`,
        bottom: `-${cropBottom}%`,
        height: `calc(100% + ${cropTop + cropBottom}%)`,
      }}
      animate={{
        opacity: shouldShowThumbnail ? 1 : 0,
        scale: shouldShowThumbnail ? 1 : 1.01,
      }}
      initial={false}
      transition={shouldReduceMotion ? { duration: 0 } : hoverTransition}
    >
      <img src={src} alt="Video thumbnail" className="h-full w-full object-cover" />
    </m.div>
  );
};

const HoverVideoPlayerControls: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { isHovering, isMobile, controlsVisible } = useHoverVideoPlayer();
  const shouldReduceMotion = useReducedMotion();
  const shouldShowControls = isMobile ? controlsVisible : isHovering;

  return (
    <AnimatePresence initial={false}>
      {shouldShowControls && (
        <m.div
          className="absolute right-0 bottom-0 left-0 z-40 bg-linear-to-t from-black/90 to-transparent p-3"
          initial={shouldReduceMotion ? { opacity: 1, y: 0 } : { opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={shouldReduceMotion ? { opacity: 0, y: 0 } : { opacity: 0, y: 8 }}
          transition={shouldReduceMotion ? { duration: 0 } : hoverSpring}
        >
          {children}
        </m.div>
      )}
    </AnimatePresence>
  );
};

const HoverVideoPlayerHoverOverlay: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { isHovering, isLoading } = useHoverVideoPlayer();
  const shouldReduceMotion = useReducedMotion();

  return (
    <AnimatePresence initial={false}>
      {isHovering && !isLoading && (
        <m.div
          className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center"
          initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={shouldReduceMotion ? { duration: 0 } : hoverTransition}
        >
          {children}
        </m.div>
      )}
    </AnimatePresence>
  );
};

const HoverVideoPlayerPausedOverlay: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { isPlaying, isLoading, isHovering } = useHoverVideoPlayer();
  const shouldReduceMotion = useReducedMotion();

  return (
    <AnimatePresence initial={false}>
      {!isPlaying && !isLoading && !isHovering && (
        <m.div
          className="absolute inset-0 z-10 flex items-center justify-center bg-black/50"
          initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={shouldReduceMotion ? { duration: 0 } : hoverTransition}
        >
          {children}
        </m.div>
      )}
    </AnimatePresence>
  );
};

const HoverVideoPlayerLoadingOverlay: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { isLoading } = useHoverVideoPlayer();
  const shouldReduceMotion = useReducedMotion();

  return (
    <AnimatePresence initial={false} mode="wait">
      {isLoading && (
        <m.div
          className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-black/45"
          initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={shouldReduceMotion ? { duration: 0 } : hoverTransition}
        >
          {children}
        </m.div>
      )}
    </AnimatePresence>
  );
};

const HoverVideoPlayerPlayPauseButton: React.FC = () => {
  const { isPlaying, togglePlay } = useHoverVideoPlayer();

  return (
    <Button
      size="icon"
      variant="ghost"
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        togglePlay();
      }}
      className="text-white hover:bg-white/15"
      aria-label={isPlaying ? "Pause video" : "Play video"}
    >
      {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
    </Button>
  );
};

const HoverVideoPlayerVolumeControl: React.FC = () => {
  const { muted, toggleMute, volume, setVolume } = useHoverVideoPlayer();

  return (
    <div className="flex items-center space-x-2">
      <Button
        size="icon"
        variant="ghost"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          toggleMute();
        }}
        className="text-white hover:bg-white/15"
        aria-label={muted ? "Unmute" : "Mute"}
      >
        {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
      </Button>
      <Slider
        className="w-20"
        value={[muted ? 0 : volume * 100]}
        min={0}
        max={100}
        step={1}
        getAriaLabel={() => "Volume"}
        onValueChange={(value) => {
          const v = Array.isArray(value) ? value[0] : value;
          setVolume((v ?? 0) / 100);
        }}
      />
    </div>
  );
};

const HoverVideoPlayerProgressBar: React.FC = () => {
  const { progress, seekProgress } = useHoverVideoPlayer();

  return (
    <Slider
      className="mt-2"
      value={[progress]}
      min={0}
      max={100}
      step={0.1}
      getAriaLabel={() => "Video progress"}
      onValueChange={(value) => {
        const v = Array.isArray(value) ? value[0] : value;
        seekProgress(v ?? 0);
      }}
    />
  );
};

const HoverVideoPlayerPiPButton: React.FC = () => {
  const { isPiP, togglePiP } = useHoverVideoPlayer();

  return (
    <Button
      size="icon"
      variant="ghost"
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        void togglePiP();
      }}
      className="text-white hover:bg-white/15"
      aria-label={isPiP ? "Exit picture in picture" : "Enter picture in picture"}
    >
      {isPiP ? <Minimize className="h-4 w-4" /> : <Maximize className="h-4 w-4" />}
    </Button>
  );
};

const HoverVideoPaddingWrapper: React.FC<{
  width: number;
  height: number;
  className?: string;
  children?: ReactNode;
}> = ({ width, height, className, children }) => {
  return (
    <div
      style={{ "--width": width, "--height": height } as React.CSSProperties}
      className={cn(
        className,
        "relative aspect-[var(--width)/var(--height)] [--radius:theme(borderRadius.xl)]",
      )}
    >
      <div className="absolute -inset-[var(--padding)] rounded-[calc(var(--radius)+var(--padding))] shadow-sm ring-1 ring-black/5 [--padding:theme(spacing.2)]" />
      {children}
    </div>
  );
};

HoverVideoPlayerControls.displayName = "HoverVideoPlayerControls";
HoverVideoPaddingWrapper.displayName = "HoverVideoPaddingWrapper";
HoverVideoPlayerHoverOverlay.displayName = "HoverVideoPlayerHoverOverlay";
HoverVideoPlayerPausedOverlay.displayName = "HoverVideoPlayerPausedOverlay";
HoverVideoPlayerLoadingOverlay.displayName = "HoverVideoPlayerLoadingOverlay";
HoverVideoPlayerPlayPauseButton.displayName = "HoverVideoPlayerPlayPauseButton";
HoverVideoPlayerVolumeControl.displayName = "HoverVideoPlayerVolumeControl";
HoverVideoPlayerProgressBar.displayName = "HoverVideoPlayerProgressBar";
HoverVideoPlayerPiPButton.displayName = "HoverVideoPlayerPiPButton";

export {
  HoverVideoPlayer,
  HoverVideoPlayerControls,
  HoverVideoPlayerHoverOverlay,
  HoverVideoPlayerPausedOverlay,
  HoverVideoPlayerLoadingOverlay,
  HoverVideoPlayerPlayPauseButton,
  HoverVideoPlayerVolumeControl,
  HoverVideoPlayerProgressBar,
  HoverVideoPlayerPiPButton,
  HoverVideoPaddingWrapper,
};

export default HoverVideoPlayer;
