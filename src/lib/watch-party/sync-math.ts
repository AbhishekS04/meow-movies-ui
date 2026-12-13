import type { PartyMedia, PlaybackState } from "./types";

export const DRIFT_THRESHOLD_SEC = 0.35;
export const MICRO_DRIFT_SEC = 0.02;

export interface ClockSample {
  offsetMs: number;
  rttMs: number;
}

/**
 * Select the most accurate clock offset from multiple NTP samples by taking
 * the median of the lowest-RTT half of samples (filters network jitter spikes).
 */
export function selectBestClockOffset(samples: ClockSample[]): number {
  if (samples.length === 0) return 0;
  const sortedByRtt = [...samples].sort((a, b) => a.rttMs - b.rttMs);
  const bestHalf = sortedByRtt.slice(0, Math.max(1, Math.ceil(sortedByRtt.length / 2)));
  const sortedOffsets = bestHalf.map((s) => s.offsetMs).sort((a, b) => a - b);
  return sortedOffsets[Math.floor(sortedOffsets.length / 2)] ?? 0;
}

export type PlaybackAdjustment =
  | { action: "seek"; targetSec: number; rate: 1 }
  | { action: "nudge"; rate: number; driftSec: number }
  | { action: "synced"; rate: 1; driftSec: number };

/**
 * Two-tier drift correction:
 * - |drift| > 0.35s -> hard seek to targetSec
 * - 0.02s < |drift| <= 0.35s -> smooth playbackRate nudge (0.97x or 1.03x)
 * - |drift| <= 0.02s -> locked in sync at 1.0x
 */
export function computePlaybackAdjustment(
  localPosSec: number,
  targetPosSec: number,
): PlaybackAdjustment {
  if (!Number.isFinite(localPosSec) || !Number.isFinite(targetPosSec)) {
    return { action: "synced", rate: 1, driftSec: 0 };
  }
  const driftSec = localPosSec - targetPosSec;
  const absDrift = Math.abs(driftSec);
  if (absDrift > DRIFT_THRESHOLD_SEC) {
    return { action: "seek", targetSec: Math.max(0, targetPosSec), rate: 1 };
  }
  if (absDrift > MICRO_DRIFT_SEC) {
    // If local is behind (drift < 0), speed up slightly; if ahead, slow down slightly
    return {
      action: "nudge",
      rate: driftSec < 0 ? 1.03 : 0.97,
      driftSec,
    };
  }
  return { action: "synced", rate: 1, driftSec };
}

/**
 * Compute server-calibrated target playback position in seconds.
 */
export function computeTargetPosition(
  playback: PlaybackState,
  localNowMs: number,
  clockOffsetMs: number,
): number {
  if (!playback.isPlaying) {
    return Math.max(0, playback.basePositionSec);
  }
  const serverNow = localNowMs + clockOffsetMs;
  const elapsedSec = Math.max(0, (serverNow - playback.updatedAtMs) / 1000);
  return Math.max(0, playback.basePositionSec + elapsedSec * (playback.playbackRate || 1));
}

/**
 * NTP-style single-sample clock offset: serverNow - midpoint(t0, t1).
 */
export function computeClockOffset(t0Ms: number, serverNowMs: number, t1Ms: number): number {
  const rtt = Math.max(0, t1Ms - t0Ms);
  const estimatedClientAtServer = t0Ms + rtt / 2;
  return serverNowMs - estimatedClientAtServer;
}

/**
 * Returns true if local player position has drifted beyond threshold from room timeline.
 */
export function shouldSeekForDrift(
  localPosSec: number,
  targetPosSec: number,
  thresholdSec = DRIFT_THRESHOLD_SEC,
): boolean {
  if (!Number.isFinite(localPosSec) || !Number.isFinite(targetPosSec)) return false;
  return Math.abs(localPosSec - targetPosSec) > thresholdSec;
}

/**
 * Format seconds into MM:SS or H:MM:SS.
 */
export function formatTimestamp(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
  }
  return `${mins}:${String(rem).padStart(2, "0")}`;
}

/**
 * Extract YouTube video ID from standard watch, short, embed, or youtu.be URLs.
 */
export function parseYouTubeId(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl.trim());
    const host = u.hostname.replace(/^www\./, "").toLowerCase();
    if (host === "youtu.be") {
      const id = u.pathname.replace(/^\/+/, "").split("/")[0];
      return id && /^[A-Za-z0-9_-]{6,20}$/.test(id) ? id : null;
    }
    if (host === "youtube.com" || host === "m.youtube.com" || host === "youtube-nocookie.com") {
      const v = u.searchParams.get("v");
      if (v && /^[A-Za-z0-9_-]{6,20}$/.test(v)) return v;
      const parts = u.pathname.split("/").filter(Boolean);
      if ((parts[0] === "embed" || parts[0] === "shorts" || parts[0] === "live") && parts[1]) {
        return /^[A-Za-z0-9_-]{6,20}$/.test(parts[1]) ? parts[1] : null;
      }
    }
  } catch {
    // not a URL
  }
  return null;
}

/**
 * Detect whether a user-pasted URL is a YouTube video or direct video stream.
 */
export function detectMediaFromUrl(rawUrl: string, customTitle?: string): PartyMedia | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  const ytId = parseYouTubeId(trimmed);
  if (ytId) {
    return {
      kind: "youtube",
      id: ytId,
      url: `https://www.youtube.com/watch?v=${ytId}`,
      title: customTitle?.trim() || "YouTube Video",
    };
  }

  try {
    const u = new URL(trimmed);
    if (u.protocol === "https:" || u.protocol === "http:") {
      return {
        kind: "direct",
        url: u.toString(),
        title: customTitle?.trim() || u.pathname.split("/").pop() || "Direct Stream",
      };
    }
  } catch {
    return null;
  }

  return null;
}

/**
 * Generate a 6-character uppercase room code without ambiguous characters (0/O, 1/I).
 */
export function generateClientRoomCode(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = new Uint8Array(6);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 6; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  let out = "";
  for (let i = 0; i < 6; i++) {
    out += chars[bytes[i]! % chars.length];
  }
  return out;
}

/**
 * Resolve the Cloudflare Worker HTTP base URL from env.
 */
export function getWatchPartyWorkerBaseUrl(): string | null {
  const raw =
    (import.meta.env.VITE_WATCH_PARTY_WORKER_URL as string | undefined) ||
    (import.meta.env.VITE_PRESENCE_WORKER_URL as string | undefined);
  if (!raw || !raw.trim()) return null;
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
    return trimmed;
  }
  return `https://${trimmed}`;
}

export function toWebSocketUrl(httpBaseUrl: string): string {
  if (httpBaseUrl.startsWith("https://")) {
    return `wss://${httpBaseUrl.slice("https://".length)}`;
  }
  if (httpBaseUrl.startsWith("http://")) {
    return `ws://${httpBaseUrl.slice("http://".length)}`;
  }
  return `wss://${httpBaseUrl}`;
}

/**
 * Create a room on the serverless worker (or generate a local fallback code if no worker is configured).
 */
export async function createPartyRoom(options?: {
  media?: PartyMedia;
  allowGuestControl?: boolean;
}): Promise<string> {
  const baseUrl = getWatchPartyWorkerBaseUrl();
  if (!baseUrl) {
    const code = generateClientRoomCode();
    if (typeof window !== "undefined" && options?.media) {
      try {
        sessionStorage.setItem(`meowparty_seed_${code}`, JSON.stringify(options.media));
      } catch {
        // ignore storage errors
      }
    }
    return code;
  }

  try {
    const res = await fetch(`${baseUrl}/room/create`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(options ?? {}),
    });
    if (res.ok) {
      const data = (await res.json()) as { roomCode?: string };
      if (data.roomCode) return data.roomCode;
    }
  } catch {
    // Fallback to deterministic client code — DO will initialize on first WS connect
  }

  const fallbackCode = generateClientRoomCode();
  if (typeof window !== "undefined" && options?.media) {
    try {
      sessionStorage.setItem(`meowparty_seed_${fallbackCode}`, JSON.stringify(options.media));
    } catch {
      // ignore
    }
  }
  return fallbackCode;
}
