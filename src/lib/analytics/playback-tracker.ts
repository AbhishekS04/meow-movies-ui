/**
 * Dedicated Playback Analytics Tracker.
 * Manages a single playback session lifecycle with:
 * - Accurate active watch-time heartbeat (never counts paused time or hidden tabs)
 * - Startup time & first-frame timing
 * - Buffering start/end duration tracking
 * - Sanitized error reporting (never includes stream URLs or tokens)
 * - Clean abandonment vs completion on unmount/pagehide
 */
import { analytics, createPlaybackSessionId } from "./client";
import type { ContentType } from "./events.types";

export interface PlaybackTrackerOptions {
  contentId: string;
  contentType: ContentType;
  contentTitle?: string;
  seasonNumber?: number;
  episodeNumber?: number;
  durationSec?: number;
  playbackMethod?: "embed_iframe" | "hls" | "html5_video";
}

export class PlaybackSessionTracker {
  public readonly playbackSessionId: string;
  private opts: PlaybackTrackerOptions;
  private started = false;
  private firstFrameRecorded = false;
  private playing = false;
  private ended = false;
  private bufferingStartMs: number | null = null;
  private lastPositionSec = 0;
  private durationSec: number | undefined;
  private resolution: string | undefined;
  private bitrateKbps: number | undefined;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private lastHeartbeatAtMs = 0;

  constructor(opts: PlaybackTrackerOptions) {
    this.opts = opts;
    this.durationSec = opts.durationSec;
    this.playbackSessionId = createPlaybackSessionId();
  }

  public request(): void {
    if (this.ended) return;
    this.emit("playback_requested", {
      playback_method: this.opts.playbackMethod ?? "embed_iframe",
      duration_sec: this.durationSec,
    });
  }

  public markStarted(positionSec?: number): void {
    if (this.ended) return;
    if (typeof positionSec === "number" && Number.isFinite(positionSec) && positionSec >= 0) {
      this.lastPositionSec = positionSec;
    }

    if (!this.started) {
      this.started = true;
      this.playing = true;
      this.lastHeartbeatAtMs = Date.now();
      this.emit("playback_started", {
        position_sec: this.lastPositionSec,
        duration_sec: this.durationSec,
        playback_method: this.opts.playbackMethod ?? "embed_iframe",
        resolution: this.resolution,
        bitrate_kbps: this.bitrateKbps,
      });
      if (!this.firstFrameRecorded) {
        this.firstFrameRecorded = true;
        this.emit("first_frame_rendered", {
          position_sec: this.lastPositionSec,
          playback_method: this.opts.playbackMethod ?? "embed_iframe",
        });
      }
      this.startHeartbeatLoop();
    } else if (!this.playing) {
      this.resume(positionSec);
    }
  }

  public pause(positionSec?: number): void {
    if (this.ended || !this.playing) return;
    this.sendHeartbeatDelta();
    this.playing = false;
    if (typeof positionSec === "number" && Number.isFinite(positionSec) && positionSec >= 0) {
      this.lastPositionSec = positionSec;
    }
    this.emit("playback_paused", {
      position_sec: this.lastPositionSec,
      duration_sec: this.durationSec,
    });
  }

  public resume(positionSec?: number): void {
    if (this.ended || this.playing) return;
    this.playing = true;
    this.lastHeartbeatAtMs = Date.now();
    if (typeof positionSec === "number" && Number.isFinite(positionSec) && positionSec >= 0) {
      this.lastPositionSec = positionSec;
    }
    this.emit("playback_resumed", {
      position_sec: this.lastPositionSec,
      duration_sec: this.durationSec,
    });
  }

  public seeked(positionSec: number): void {
    if (this.ended || !Number.isFinite(positionSec)) return;
    this.lastPositionSec = Math.max(0, positionSec);
    this.emit("playback_seeked", {
      position_sec: this.lastPositionSec,
      duration_sec: this.durationSec,
    });
  }

  public updatePosition(positionSec: number, durationSec?: number): void {
    if (Number.isFinite(positionSec) && positionSec >= 0) {
      this.lastPositionSec = positionSec;
    }
    if (typeof durationSec === "number" && Number.isFinite(durationSec) && durationSec > 0) {
      this.durationSec = durationSec;
    }
  }

  public bufferingStart(): void {
    if (this.ended || this.bufferingStartMs !== null) return;
    this.bufferingStartMs = Date.now();
    this.emit("buffering_started", {
      position_sec: this.lastPositionSec,
    });
  }

  public bufferingEnd(): void {
    if (this.ended || this.bufferingStartMs === null) return;
    const bufferingMs = Math.max(0, Date.now() - this.bufferingStartMs);
    this.bufferingStartMs = null;
    this.emit("buffering_ended", {
      position_sec: this.lastPositionSec,
      buffering_ms: bufferingMs,
    });
  }

  public qualityChanged(resolution?: string, bitrateKbps?: number): void {
    if (this.ended) return;
    if (resolution) this.resolution = resolution;
    if (typeof bitrateKbps === "number" && Number.isFinite(bitrateKbps)) {
      this.bitrateKbps = bitrateKbps;
    }
    this.emit("quality_changed", {
      resolution: this.resolution,
      bitrate_kbps: this.bitrateKbps,
    });
  }

  public error(
    category: string,
    code: string,
    stage: "startup" | "playback" | "network" | "unknown" = "unknown",
  ): void {
    if (this.ended) return;
    this.playing = false;
    this.emit("playback_error", {
      error_category: category,
      error_code: code,
      error_stage: stage,
      position_sec: this.lastPositionSec,
      playback_method: this.opts.playbackMethod ?? "embed_iframe",
    });
  }

  public recovered(method?: string): void {
    if (this.ended) return;
    this.emit("playback_recovered", {
      playback_method: method ?? this.opts.playbackMethod ?? "embed_iframe",
    });
  }

  public complete(): void {
    if (this.ended) return;
    this.sendHeartbeatDelta();
    this.ended = true;
    this.playing = false;
    this.stopHeartbeatLoop();
    this.emit("playback_completed", {
      position_sec: this.lastPositionSec,
      duration_sec: this.durationSec,
    });
  }

  public destroy(): void {
    if (this.ended) return;
    this.sendHeartbeatDelta();
    this.ended = true;
    this.playing = false;
    this.stopHeartbeatLoop();
    if (this.started) {
      const pct =
        this.durationSec && this.durationSec > 0
          ? (this.lastPositionSec / this.durationSec) * 100
          : 0;
      this.emit(pct >= 90 ? "playback_completed" : "playback_abandoned", {
        position_sec: this.lastPositionSec,
        duration_sec: this.durationSec,
      });
    } else {
      this.emit("playback_abandoned", {
        position_sec: 0,
        duration_sec: this.durationSec,
      });
    }
  }

  private startHeartbeatLoop(): void {
    if (this.heartbeatTimer) return;
    const intervalSec = Math.max(
      5,
      Math.min(60, analytics.getConfig().heartbeatIntervalSeconds || 20),
    );
    this.heartbeatTimer = setInterval(() => {
      this.sendHeartbeatDelta();
    }, intervalSec * 1000);
  }

  private stopHeartbeatLoop(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private sendHeartbeatDelta(): void {
    if (this.ended || !this.playing) return;
    const tabVisible =
      typeof document === "undefined" ? true : document.visibilityState === "visible";
    const now = Date.now();
    const deltaSec = Math.max(0, (now - (this.lastHeartbeatAtMs || now)) / 1000);
    this.lastHeartbeatAtMs = now;

    if (!tabVisible || deltaSec < 1) return;

    this.emit("playback_heartbeat", {
      is_playing: true,
      tab_visible: tabVisible,
      delta_watched_sec: Math.round(deltaSec * 100) / 100,
      position_sec: this.lastPositionSec,
      duration_sec: this.durationSec,
      resolution: this.resolution,
      bitrate_kbps: this.bitrateKbps,
    });
  }

  private emit(
    eventName: Parameters<typeof analytics.track>[0],
    properties?: Record<string, unknown>,
  ): void {
    analytics.track(eventName, {
      content_id: this.opts.contentId,
      content_type: this.opts.contentType,
      content_title: this.opts.contentTitle,
      season_number: this.opts.seasonNumber,
      episode_number: this.opts.episodeNumber,
      playback_session_id: this.playbackSessionId,
      properties,
    });
  }
}
