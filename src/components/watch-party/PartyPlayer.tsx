import { useEffect, useMemo, useRef, useState } from "react";
import type HlsType from "hls.js";
import {
  Play,
  Pause,
  RotateCcw,
  RotateCw,
  RefreshCw,
  Film,
  Tv,
  Youtube,
  Link2,
  Users,
  Sparkles,
  Radio,
  Cast,
  StopCircle,
  Volume2,
} from "lucide-react";
import { BackendVideoPlayer } from "@/components/BackendVideoPlayer";
import { useAmeTheme } from "@/lib/ame-theme";
import SpecularButton from "@/components/SpecularButton";
import {
  computePlaybackAdjustment,
  formatTimestamp,
  parseYouTubeId,
} from "@/lib/watch-party/sync-math";
import { isTrustedYouTubeOrigin } from "@/lib/url-safety";
import type { PartyMedia, PlaybackState, ReactionBurst } from "@/lib/watch-party/types";

interface PartyPlayerProps {
  media: PartyMedia | null;
  playback: PlaybackState;
  canControl: boolean;
  isHost: boolean;
  reactions: ReactionBurst[];
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  isBroadcasting: boolean;
  getCurrentTargetTime: () => number;
  onPlay: (posSec?: number) => void;
  onPause: (posSec?: number) => void;
  onSeek: (posSec: number) => void;
  onOpenPicker: () => void;
  onStartBroadcast: () => void;
  onStopBroadcast: () => void;
}

export function PartyPlayer({
  media,
  playback,
  canControl,
  isHost,
  reactions,
  localStream,
  remoteStream,
  isBroadcasting,
  getCurrentTargetTime,
  onPlay,
  onPause,
  onSeek,
  onOpenPicker,
  onStartBroadcast,
  onStopBroadcast,
}: PartyPlayerProps) {
  const { palette } = useAmeTheme();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const broadcastVideoRef = useRef<HTMLVideoElement | null>(null);
  const ytIframeRef = useRef<HTMLIFrameElement | null>(null);
  const hlsRef = useRef<HlsType | null>(null);
  const suppressUntilRef = useRef(0);

  const [displayTimeSec, setDisplayTimeSec] = useState(0);
  const [durationSec, setDurationSec] = useState(0);
  const [driftMs, setDriftMs] = useState(0);
  const [needsUnmute, setNeedsUnmute] = useState(false);
  const [directNeedsUnmute, setDirectNeedsUnmute] = useState(false);
  const [canBroadcastScreen, setCanBroadcastScreen] = useState(false);

  useEffect(() => {
    setCanBroadcastScreen(
      typeof navigator !== "undefined" && Boolean(navigator.mediaDevices?.getDisplayMedia),
    );
  }, []);

  // Attach HLS or direct MP4 source to <video> with natural audio pitch preservation
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid || media?.kind !== "direct" || !media.url) return;

    vid.preservesPitch = true;

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    const mediaUrl = media.url;
    let cancelled = false;
    const isHls = mediaUrl.toLowerCase().includes(".m3u8");
    if (isHls) {
      void import("hls.js")
        .then(({ default: Hls }) => {
          if (cancelled) return;
          if (Hls.isSupported()) {
            const hls = new Hls({ enableWorker: true, lowLatencyMode: true });
            hlsRef.current = hls;
            hls.on(Hls.Events.ERROR, (_ev, data) => {
              if (!data.fatal) return;
              if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
                hls.startLoad();
              } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
                hls.recoverMediaError();
              } else {
                hls.destroy();
                if (hlsRef.current === hls) hlsRef.current = null;
              }
            });
            hls.loadSource(mediaUrl);
            hls.attachMedia(vid);
          } else {
            vid.src = mediaUrl;
          }
        })
        .catch(() => {
          if (!cancelled) vid.src = mediaUrl;
        });
    } else {
      vid.src = mediaUrl;
    }

    return () => {
      cancelled = true;
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      vid.pause();
      vid.removeAttribute("src");
      vid.load();
    };
  }, [media?.kind, media?.url]);

  // Attach WebRTC MediaStream for Live Broadcast mode with autoplay-unmute fallback
  useEffect(() => {
    const vid = broadcastVideoRef.current;
    if (!vid || media?.kind !== "broadcast") return;
    const activeStream = localStream ?? remoteStream;
    if (vid.srcObject !== activeStream) {
      vid.srcObject = activeStream ?? null;
    }
    if (!activeStream) return;

    if (localStream) {
      vid.muted = true;
      setNeedsUnmute(false);
      void vid.play().catch(() => {});
    } else {
      vid.muted = false;
      void vid
        .play()
        .then(() => setNeedsUnmute(false))
        .catch(() => {
          // Browser blocked unmuted autoplay -> start muted and show unmute pill
          vid.muted = true;
          setNeedsUnmute(true);
          void vid.play().catch(() => {});
        });
    }
  }, [media?.kind, localStream, remoteStream]);

  // High-frequency 100ms sub-20ms drift correction loop for direct/HLS streams
  useEffect(() => {
    const attemptPlayWithFallback = (vid: HTMLVideoElement) => {
      suppressUntilRef.current = Date.now() + 250;
      void vid.play().catch(() => {
        if (!vid.muted) {
          vid.muted = true;
          setDirectNeedsUnmute(true);
          suppressUntilRef.current = Date.now() + 250;
          void vid.play().catch(() => {});
        }
      });
    };

    const tick = () => {
      const target = getCurrentTargetTime();
      setDisplayTimeSec(target);

      if (media?.kind === "direct" && videoRef.current) {
        const vid = videoRef.current;
        if (playback.isPlaying && vid.paused) {
          attemptPlayWithFallback(vid);
        } else if (!playback.isPlaying && !vid.paused) {
          suppressUntilRef.current = Date.now() + 250;
          vid.pause();
        }

        if (playback.isPlaying && vid.readyState >= 2 && !vid.seeking) {
          const adj = computePlaybackAdjustment(vid.currentTime, target);
          if (adj.action === "seek") {
            setDriftMs(Math.round((vid.currentTime - target) * 1000));
            suppressUntilRef.current = Date.now() + 300;
            vid.playbackRate = 1;
            vid.currentTime = adj.targetSec;
          } else if (adj.action === "nudge") {
            setDriftMs(Math.round(adj.driftSec * 1000));
            if (vid.playbackRate !== adj.rate) vid.playbackRate = adj.rate;
          } else {
            setDriftMs(Math.round(adj.driftSec * 1000));
            if (vid.playbackRate !== 1) vid.playbackRate = 1;
          }
        } else if (!playback.isPlaying) {
          if (vid.playbackRate !== 1) vid.playbackRate = 1;
          setDriftMs(0);
        }
      }
    };

    tick();
    const timer = setInterval(tick, 100);
    return () => clearInterval(timer);
  }, [
    getCurrentTargetTime,
    media?.kind,
    playback.isPlaying,
    playback.basePositionSec,
    playback.updatedAtMs,
  ]);

  // Sync YouTube IFrame API via postMessage
  useEffect(() => {
    if (media?.kind !== "youtube" || !ytIframeRef.current) return;
    const win = ytIframeRef.current.contentWindow;
    if (!win) return;

    const target = getCurrentTargetTime();
    try {
      win.postMessage(JSON.stringify({ event: "listening" }), "*");
      win.postMessage(
        JSON.stringify({ event: "command", func: "seekTo", args: [target, true] }),
        "*",
      );
      win.postMessage(
        JSON.stringify({
          event: "command",
          func: playback.isPlaying ? "playVideo" : "pauseVideo",
          args: [],
        }),
        "*",
      );
    } catch {
      // ignore cross-origin postMessage errors
    }
  }, [
    media?.kind,
    media?.id,
    playback.isPlaying,
    playback.basePositionSec,
    playback.updatedAtMs,
    getCurrentTargetTime,
  ]);

  // Listen to YouTube IFrame player state changes when host clicks inside YouTube UI
  useEffect(() => {
    if (media?.kind !== "youtube" || !canControl) return;

    const handleYtMessage = (event: MessageEvent) => {
      if (typeof event.data !== "string") return;
      if (event.source !== ytIframeRef.current?.contentWindow) return;
      if (!isTrustedYouTubeOrigin(event.origin)) return;
      try {
        const parsed = JSON.parse(event.data) as {
          event?: string;
          info?: { playerState?: number; currentTime?: number };
        };
        if (parsed.event === "infoDelivery" && parsed.info) {
          const pos = parsed.info.currentTime;
          if (parsed.info.playerState === 1 && !playback.isPlaying) {
            onPlay(typeof pos === "number" ? pos : undefined);
          } else if (parsed.info.playerState === 2 && playback.isPlaying) {
            onPause(typeof pos === "number" ? pos : undefined);
          }
        }
      } catch {
        // ignore non-JSON
      }
    };

    window.addEventListener("message", handleYtMessage);
    return () => window.removeEventListener("message", handleYtMessage);
  }, [media?.kind, canControl, playback.isPlaying, onPlay, onPause]);

  const ytVideoId = useMemo(() => {
    if (!media || media.kind !== "youtube") return null;
    return media.id || (media.url ? parseYouTubeId(media.url) : null);
  }, [media]);

  const handleForceResync = () => {
    const target = getCurrentTargetTime();
    if (media?.kind === "direct" && videoRef.current) {
      videoRef.current.playbackRate = 1;
      videoRef.current.currentTime = target;
      if (playback.isPlaying) void videoRef.current.play().catch(() => {});
      else videoRef.current.pause();
    } else if (media?.kind === "youtube" && ytIframeRef.current?.contentWindow) {
      ytIframeRef.current.contentWindow.postMessage(
        JSON.stringify({ event: "command", func: "seekTo", args: [target, true] }),
        "*",
      );
      ytIframeRef.current.contentWindow.postMessage(
        JSON.stringify({
          event: "command",
          func: playback.isPlaying ? "playVideo" : "pauseVideo",
          args: [],
        }),
        "*",
      );
    }
    setDriftMs(0);
  };

  const handleUnmuteBroadcast = () => {
    const vid = broadcastVideoRef.current;
    if (!vid) return;
    vid.muted = false;
    void vid.play().catch(() => {});
    setNeedsUnmute(false);
  };

  if (!media) {
    return (
      <div className="relative aspect-video w-full rounded-3xl overflow-hidden glass-liquid border border-white/15 flex flex-col items-center justify-center p-6 text-center">
        <div
          className="h-14 w-14 sm:h-16 sm:w-16 rounded-2xl grid place-items-center mb-4 border border-white/15"
          style={{ backgroundColor: `color-mix(in srgb, ${palette.accent} 22%, transparent)` }}
        >
          <Sparkles className="h-7 w-7 sm:h-8 sm:w-8" style={{ color: palette.liftedHex }} />
        </div>
        <p className="ame-kicker mb-1">Personal Theater</p>
        <h2 className="text-lg sm:text-2xl font-bold ame-display text-white">
          Ready to Start Watching
        </h2>
        <p className="text-xs sm:text-sm text-white/60 max-w-md mt-2">
          {canControl
            ? "Pick a movie, paste a YouTube / MP4 / HLS link, or broadcast your screen/tab for exact frame-by-frame video & audio sync."
            : "Waiting for the host to pick a movie or start a live broadcast..."}
        </p>
        {canControl && (
          <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
            <SpecularButton onClick={onOpenPicker} className="rounded-full">
              <Film className="h-4 w-4" />
              Choose Movie or URL
            </SpecularButton>
            {canBroadcastScreen && (
              <button
                type="button"
                onClick={onStartBroadcast}
                className="h-10 px-5 rounded-full glass-pill text-xs sm:text-sm font-semibold text-white hover:bg-white/15 inline-flex items-center gap-2 transition cursor-pointer"
              >
                <Cast className="h-4 w-4 text-emerald-400" />
                Broadcast Screen / Tab
              </button>
            )}
          </div>
        )}
      </div>
    );
  }

  const isCatalogEmbed = (media.kind === "movie" || media.kind === "tv") && Boolean(media.id);
  const isCatalogEmbedPlaying = isCatalogEmbed && playback.isPlaying;

  return (
    <div className="flex flex-col gap-3">
      {/* ── Video Stage ── */}
      <div
        className={
          isCatalogEmbedPlaying
            ? "relative w-full"
            : "relative aspect-video w-full rounded-2xl sm:rounded-3xl overflow-hidden bg-black border border-white/15 shadow-2xl"
        }
      >
        {media.kind === "broadcast" && (
          <>
            {localStream || remoteStream ? (
              <video
                ref={broadcastVideoRef}
                autoPlay
                playsInline
                muted={Boolean(localStream)}
                controls={!localStream}
                className="w-full h-full object-contain bg-black"
              />
            ) : (
              <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center">
                <Radio className="h-10 w-10 text-emerald-400 animate-pulse mb-3" />
                <p className="text-sm font-semibold text-white">
                  Connecting to Host&apos;s Live Broadcast...
                </p>
                <p className="text-xs text-white/50 mt-1">
                  Establishing peer-to-peer WebRTC video &amp; audio stream
                </p>
              </div>
            )}

            {needsUnmute && !localStream && (
              <button
                type="button"
                onClick={handleUnmuteBroadcast}
                className="absolute bottom-5 left-1/2 -translate-x-1/2 z-30 h-10 px-5 rounded-full bg-emerald-500 hover:bg-emerald-400 text-black font-semibold text-xs inline-flex items-center gap-2 shadow-xl transition cursor-pointer animate-pulse"
              >
                <Volume2 className="h-4 w-4" />
                Tap to Unmute Theater Audio
              </button>
            )}
          </>
        )}

        {media.kind === "direct" && media.url && (
          <>
            <video
              ref={videoRef}
              controls={canControl}
              playsInline
              className="w-full h-full object-contain bg-black"
              onLoadedMetadata={(e) => {
                const vid = e.currentTarget;
                vid.preservesPitch = true;
                if (Number.isFinite(vid.duration)) setDurationSec(vid.duration);
                const target = getCurrentTargetTime();
                if (target > 0.5) {
                  suppressUntilRef.current = Date.now() + 250;
                  vid.currentTime = target;
                }
                if (playback.isPlaying) {
                  suppressUntilRef.current = Date.now() + 250;
                  void vid.play().catch(() => {
                    vid.muted = true;
                    setDirectNeedsUnmute(true);
                    void vid.play().catch(() => {});
                  });
                }
              }}
              onPlay={(e) => {
                if (Date.now() < suppressUntilRef.current || !canControl) return;
                onPlay(e.currentTarget.currentTime);
              }}
              onPause={(e) => {
                if (Date.now() < suppressUntilRef.current || !canControl) return;
                onPause(e.currentTarget.currentTime);
              }}
              onSeeked={(e) => {
                if (Date.now() < suppressUntilRef.current || !canControl) return;
                onSeek(e.currentTarget.currentTime);
              }}
            />
            {directNeedsUnmute && (
              <button
                type="button"
                onClick={() => {
                  const vid = videoRef.current;
                  if (!vid) return;
                  vid.muted = false;
                  void vid.play().catch(() => {});
                  setDirectNeedsUnmute(false);
                }}
                className="absolute bottom-5 left-1/2 -translate-x-1/2 z-30 h-10 px-5 rounded-full bg-emerald-500 hover:bg-emerald-400 text-black font-semibold text-xs inline-flex items-center gap-2 shadow-xl transition cursor-pointer animate-pulse"
              >
                <Volume2 className="h-4 w-4" />
                Tap to Unmute Video
              </button>
            )}
          </>
        )}

        {media.kind === "youtube" && ytVideoId && (
          <iframe
            ref={ytIframeRef}
            title={media.title}
            src={`https://www.youtube-nocookie.com/embed/${ytVideoId}?enablejsapi=1&autoplay=0&rel=0&modestbranding=1`}
            allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
            allowFullScreen
            onLoad={() => {
              const win = ytIframeRef.current?.contentWindow;
              if (!win) return;
              try {
                win.postMessage(JSON.stringify({ event: "listening" }), "*");
                const target = getCurrentTargetTime();
                win.postMessage(
                  JSON.stringify({ event: "command", func: "seekTo", args: [target, true] }),
                  "*",
                );
                if (playback.isPlaying) {
                  win.postMessage(
                    JSON.stringify({ event: "command", func: "playVideo", args: [] }),
                    "*",
                  );
                }
              } catch {
                /* ignore */
              }
            }}
            className="w-full h-full border-0"
          />
        )}

        {/* Catalog Embeds: Keep mounted across pause/resume so playback position isn't lost */}
        {isCatalogEmbed && media.id && (
          <div className={playback.isPlaying ? "w-full" : "invisible pointer-events-none"}>
            <BackendVideoPlayer
              mediaType={media.kind === "tv" ? "tv" : "movie"}
              id={media.id}
              title={media.title}
              season={media.season}
              episode={media.episode}
              poster={media.poster}
              partyMode
              onEmbedPause={(posSec) => {
                if (canControl && playback.isPlaying) {
                  onPause(posSec ?? displayTimeSec);
                }
              }}
              onEmbedPlay={(posSec) => {
                if (canControl && !playback.isPlaying) {
                  onPlay(posSec ?? displayTimeSec);
                }
              }}
            />
          </div>
        )}

        {/* Synced Pause Curtain when paused on catalog embed */}
        {isCatalogEmbed && !playback.isPlaying && (
          <div className="absolute inset-0 z-20 bg-black/85 backdrop-blur-xl flex flex-col items-center justify-center p-6 text-center">
            <div className="h-14 w-14 rounded-full glass-pill grid place-items-center mb-3">
              <Pause className="h-6 w-6 text-white" />
            </div>
            <p className="text-base font-semibold text-white">Theater Paused</p>
            <p className="text-xs text-white/60 mt-1 max-w-sm">
              {canControl
                ? "Resume playback to continue watching together."
                : "Waiting for the host to resume playback..."}
            </p>
            {canControl && (
              <div className="mt-4 flex flex-wrap justify-center gap-2.5">
                <SpecularButton
                  onClick={() => onPlay(playback.basePositionSec)}
                  className="rounded-full"
                >
                  <Play className="h-4 w-4 fill-current" />
                  Resume
                </SpecularButton>
              </div>
            )}
          </div>
        )}

        {/* Floating Emoji Reactions */}
        <div className="pointer-events-none absolute inset-0 overflow-hidden z-30">
          {reactions.map((r) => (
            <div
              key={r.id}
              style={{ left: `${r.xPercent}%` }}
              className="absolute bottom-6 flex flex-col items-center animate-bounce"
            >
              <span className="text-3xl drop-shadow-[0_2px_8px_rgba(0,0,0,0.85)]">{r.emoji}</span>
              <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-full bg-black/75 text-white/90 mt-0.5">
                {r.senderName}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* ── LiquidGlass Theater Control Bar ── */}
      <div className="rounded-2xl glass-liquid px-3.5 sm:px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div
            className="h-9 w-9 rounded-xl border border-white/15 grid place-items-center shrink-0"
            style={{
              backgroundColor: `color-mix(in srgb, ${palette.accent} 18%, transparent)`,
              color: palette.liftedHex,
            }}
          >
            {media.kind === "broadcast" ? (
              <Radio className="h-4 w-4 text-emerald-400" />
            ) : media.kind === "movie" ? (
              <Film className="h-4 w-4" />
            ) : media.kind === "tv" ? (
              <Tv className="h-4 w-4" />
            ) : media.kind === "youtube" ? (
              <Youtube className="h-4 w-4" />
            ) : (
              <Link2 className="h-4 w-4" />
            )}
          </div>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-white truncate">{media.title}</p>
            <div className="flex items-center gap-2 text-[11px] text-white/60">
              <span className="inline-flex items-center gap-1">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    media.kind === "broadcast" || playback.isPlaying
                      ? "bg-emerald-400 animate-pulse"
                      : "bg-amber-400"
                  }`}
                />
                {media.kind === "broadcast"
                  ? "Live Broadcast (Audio + Video Locked)"
                  : playback.isPlaying
                    ? "Playing"
                    : "Paused"}
              </span>
              {media.kind !== "broadcast" && (
                <>
                  <span>•</span>
                  <span className="font-mono text-white/85 tabular-nums">
                    {formatTimestamp(displayTimeSec)}
                    {durationSec > 0 ? ` / ${formatTimestamp(durationSec)}` : ""}
                  </span>
                </>
              )}
              {media.kind === "direct" && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/25 text-[10px] font-semibold text-emerald-300 font-mono">
                  Auto-Synced ({driftMs > 0 ? `+${driftMs}` : driftMs}ms)
                </span>
              )}
              {media.kind === "youtube" && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/25 text-[10px] font-semibold text-emerald-300">
                  Auto-Synced
                </span>
              )}
              {isCatalogEmbed && (
                <span
                  title="Third-party embeds are cross-origin so play/pause syncs via theater curtain; use Broadcast Screen for frame-accurate sync."
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-400/25 text-[10px] font-semibold text-amber-200"
                >
                  Host-Guided Embed
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Playback & Source Controls */}
        <div className="flex items-center gap-2 flex-wrap">
          {canControl ? (
            <>
              {media.kind !== "broadcast" && (
                <>
                  <button
                    type="button"
                    onClick={() => onSeek(Math.max(0, displayTimeSec - 10))}
                    title="Back 10s for everyone"
                    className="h-9 px-2.5 rounded-full glass-pill hover:bg-white/15 text-xs font-medium text-white inline-flex items-center gap-1 transition cursor-pointer"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    10s
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      playback.isPlaying ? onPause(displayTimeSec) : onPlay(displayTimeSec)
                    }
                    className="h-9 px-4 rounded-full text-xs font-semibold text-white inline-flex items-center gap-1.5 transition cursor-pointer shadow-lg"
                    style={{ backgroundColor: palette.accent }}
                  >
                    {playback.isPlaying ? (
                      <>
                        <Pause className="h-3.5 w-3.5 fill-current" />
                        Pause All
                      </>
                    ) : (
                      <>
                        <Play className="h-3.5 w-3.5 fill-current" />
                        Play All
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => onSeek(displayTimeSec + 10)}
                    title="Forward 10s for everyone"
                    className="h-9 px-2.5 rounded-full glass-pill hover:bg-white/15 text-xs font-medium text-white inline-flex items-center gap-1 transition cursor-pointer"
                  >
                    10s
                    <RotateCw className="h-3.5 w-3.5" />
                  </button>
                </>
              )}

              {isBroadcasting ? (
                <button
                  type="button"
                  onClick={onStopBroadcast}
                  className="h-9 px-3.5 rounded-full bg-rose-500/20 border border-rose-500/40 text-xs font-semibold text-rose-200 hover:bg-rose-500/30 inline-flex items-center gap-1.5 transition cursor-pointer"
                >
                  <StopCircle className="h-3.5 w-3.5" />
                  Stop Broadcast
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onStartBroadcast}
                  className={`h-9 px-3.5 rounded-full text-xs font-medium inline-flex items-center gap-1.5 transition cursor-pointer ${
                    isCatalogEmbed
                      ? "bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/35 text-emerald-200"
                      : "glass-pill hover:bg-white/15 text-white"
                  }`}
                  title="Stream a browser tab or screen with audio to everyone for frame-accurate zero-drift sync"
                >
                  <Cast className="h-3.5 w-3.5 text-emerald-400" />
                  <span className="hidden sm:inline">
                    {isCatalogEmbed ? "Share Tab (Perfect Sync)" : "Broadcast Screen"}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={onOpenPicker}
                className="h-9 px-3.5 rounded-full glass-pill hover:bg-white/15 text-xs font-medium text-white inline-flex items-center gap-1.5 transition cursor-pointer"
              >
                <Film className="h-3.5 w-3.5" />
                Switch Video
              </button>
            </>
          ) : (
            <div className="flex items-center gap-2">
              <span className="text-[11px] text-white/65 inline-flex items-center gap-1 px-2.5 py-1 rounded-full glass-pill">
                <Users className="h-3 w-3" />
                {isHost ? "Host" : "Host controls playback"}
              </span>
              {(media.kind === "direct" || media.kind === "youtube") && (
                <button
                  type="button"
                  onClick={handleForceResync}
                  className="h-8 px-3 rounded-full glass-pill hover:bg-white/15 text-xs font-medium text-white inline-flex items-center gap-1.5 transition cursor-pointer"
                >
                  <RefreshCw className="h-3 w-3" />
                  Re-sync
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Scrub bar for Direct / HLS streams */}
      {canControl && media.kind === "direct" && durationSec > 0 && (
        <input
          type="range"
          min={0}
          max={Math.floor(durationSec)}
          value={Math.min(Math.floor(displayTimeSec), Math.floor(durationSec))}
          onChange={(e) => onSeek(Number(e.target.value))}
          aria-label="Seek theater timeline"
          className="w-full accent-primary cursor-pointer h-1.5 bg-white/15 rounded-lg"
        />
      )}
    </div>
  );
}
