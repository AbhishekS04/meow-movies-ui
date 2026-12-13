import { useCallback, useEffect, useRef, useState } from "react";
import { generateCinemaName, isLegacyGenericName } from "@/lib/identity-names";
import {
  computeClockOffset,
  computeTargetPosition,
  getWatchPartyWorkerBaseUrl,
  selectBestClockOffset,
  toWebSocketUrl,
  type ClockSample,
} from "./sync-math";
import type {
  ChatMessage,
  ConnectionStatus,
  Participant,
  PartyMedia,
  PlaybackState,
  ReactionBurst,
  ServerEvent,
} from "./types";

const PROFILE_STORAGE_KEY = "meowparty_profile";
const AVATAR_COLORS = ["#e50914", "#8b5cf6", "#3b82f6", "#10b981", "#f59e0b", "#ec4899", "#06b6d4"];

export interface PartyUserProfile {
  id: string;
  name: string;
  color: string;
}

export function getStoredPartyProfile(): PartyUserProfile {
  if (typeof window === "undefined") {
    return { id: "ssr_user", name: "Guest", color: AVATAR_COLORS[0] };
  }
  try {
    const raw = localStorage.getItem(PROFILE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PartyUserProfile>;
      if (parsed.id && parsed.name) {
        const upgradedName = isLegacyGenericName(parsed.name)
          ? generateCinemaName()
          : parsed.name.trim();
        const result: PartyUserProfile = {
          id: parsed.id,
          name: upgradedName,
          color: parsed.color || AVATAR_COLORS[0],
        };
        if (upgradedName !== parsed.name) {
          savePartyProfile(result);
        }
        return result;
      }
    }
  } catch {
    // ignore
  }
  const fresh: PartyUserProfile = {
    id: `u_${Math.random().toString(36).slice(2, 10)}`,
    name: generateCinemaName(),
    color: AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)],
  };
  savePartyProfile(fresh);
  return fresh;
}

export function savePartyProfile(profile: PartyUserProfile): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profile));
  } catch {
    // ignore
  }
}

export interface UseWatchPartyResult {
  status: ConnectionStatus;
  usingLocalFallback: boolean;
  selfId: string;
  hostId: string | null;
  broadcastingHostId: string | null;
  isHost: boolean;
  canControl: boolean;
  allowGuestControl: boolean;
  media: PartyMedia | null;
  playback: PlaybackState;
  clockOffsetMs: number;
  participants: Participant[];
  messages: ChatMessage[];
  reactions: ReactionBurst[];
  errorMessage: string | null;
  getCurrentTargetTime: () => number;
  play: (positionSec?: number) => void;
  pause: (positionSec?: number) => void;
  seek: (positionSec: number) => void;
  changeMedia: (media: PartyMedia) => void;
  sendChat: (text: string) => void;
  sendReaction: (emoji: string) => void;
  setAllowGuestControl: (allow: boolean) => void;
  sendSignal: (payload: unknown) => boolean;
  subscribeSignal: (fn: (ev: ServerEvent) => void) => () => void;
}

const DEFAULT_PLAYBACK: PlaybackState = {
  isPlaying: false,
  basePositionSec: 0,
  updatedAtMs: 0,
  playbackRate: 1,
};

export function useWatchParty(
  roomCode: string,
  profile: PartyUserProfile | null,
): UseWatchPartyResult {
  const cleanCode = roomCode.trim().toUpperCase();
  const workerBaseUrl = getWatchPartyWorkerBaseUrl();
  const usingLocalFallback = !workerBaseUrl;

  const [status, setStatus] = useState<ConnectionStatus>("connecting");
  const [selfId, setSelfId] = useState<string>(profile?.id ?? "");
  const [hostId, setHostId] = useState<string | null>(null);
  const [broadcastingHostId, setBroadcastingHostId] = useState<string | null>(null);
  const [allowGuestControl, setAllowGuestControlState] = useState(false);
  const [media, setMedia] = useState<PartyMedia | null>(null);
  const [playback, setPlayback] = useState<PlaybackState>(DEFAULT_PLAYBACK);
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const [participants, setParticipants] = useState<Participant[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [reactions, setReactions] = useState<ReactionBurst[]>([]);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const bcRef = useRef<BroadcastChannel | null>(null);
  const playbackRef = useRef<PlaybackState>(DEFAULT_PLAYBACK);
  const offsetRef = useRef<number>(0);
  const clockSamplesRef = useRef<ClockSample[]>([]);
  const signalListenersRef = useRef<Set<(ev: ServerEvent) => void>>(new Set());
  const reactionTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  const mediaRef = useRef<PartyMedia | null>(null);
  const allowGuestControlRef = useRef(false);

  playbackRef.current = playback;
  offsetRef.current = clockOffsetMs;
  mediaRef.current = media;
  allowGuestControlRef.current = allowGuestControl;

  useEffect(() => {
    const timers = reactionTimersRef.current;
    return () => {
      for (const t of timers) clearTimeout(t);
      timers.clear();
    };
  }, []);

  const pushReaction = useCallback((id: string, emoji: string, senderName: string) => {
    const burst: ReactionBurst = {
      id,
      emoji,
      senderName,
      xPercent: 12 + Math.random() * 76,
    };
    setReactions((prev) => [...prev.slice(-18), burst]);
    const timer = setTimeout(() => {
      reactionTimersRef.current.delete(timer);
      setReactions((prev) => prev.filter((r) => r.id !== id));
    }, 2400);
    reactionTimersRef.current.add(timer);
  }, []);

  const getCurrentTargetTime = useCallback(() => {
    return computeTargetPosition(playbackRef.current, Date.now(), offsetRef.current);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined" || !cleanCode || !profile) return;

    setSelfId(profile.id);

    // Check if there is a locally seeded media item from createPartyRoom()
    let seededMedia: PartyMedia | null = null;
    try {
      const rawSeed = sessionStorage.getItem(`meowparty_seed_${cleanCode}`);
      if (rawSeed) {
        seededMedia = JSON.parse(rawSeed) as PartyMedia;
      }
    } catch {
      // ignore
    }

    // ── Mode A: Local BroadcastChannel Fallback (when worker URL is not configured) ──
    if (!workerBaseUrl) {
      setStatus("connected");
      const channel = new BroadcastChannel(`meowparty_local_${cleanCode}`);
      bcRef.current = channel;

      const localParticipant: Participant = {
        id: profile.id,
        name: profile.name,
        color: profile.color,
        isHost: true,
        joinedAt: Date.now(),
      };
      setHostId(profile.id);
      setParticipants([localParticipant]);
      if (seededMedia) setMedia(seededMedia);

      channel.onmessage = (ev) => {
        const data = ev.data as
          | ServerEvent
          | { type: "local:state-req" }
          | {
              type: "local:state-res";
              media: PartyMedia | null;
              playback: PlaybackState;
              allowGuestControl: boolean;
            };
        if (!data || typeof data !== "object") return;
        if (data.type === "local:state-req") {
          if (mediaRef.current) {
            channel.postMessage({
              type: "local:state-res",
              media: mediaRef.current,
              playback: playbackRef.current,
              allowGuestControl: allowGuestControlRef.current,
            });
          }
          return;
        }
        if (data.type === "local:state-res") {
          if (data.media && !mediaRef.current) setMedia(data.media);
          setPlayback(data.playback);
          setAllowGuestControlState(data.allowGuestControl);
          return;
        }
        if (data.type === "playback:sync") setPlayback(data.playback);
        if (data.type === "media:sync") {
          setMedia(data.media);
          setPlayback(data.playback);
        }
        if (data.type === "chat:new") {
          setMessages((prev) => [...prev.slice(-99), data.message]);
        }
        if (data.type === "reaction:new") {
          pushReaction(data.id, data.emoji, data.senderName);
        }
        if (data.type === "settings:sync") {
          setAllowGuestControlState(data.allowGuestControl);
        }
      };

      channel.postMessage({ type: "local:state-req" });

      return () => {
        channel.close();
        bcRef.current = null;
      };
    }

    // ── Mode B: Serverless Cloudflare Durable Object WebSocket ──
    let cancelled = false;
    let reconnectAttempt = 0;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let pingTimer: ReturnType<typeof setInterval> | null = null;
    const burstTimers: Array<ReturnType<typeof setTimeout>> = [];

    const clearPingTimers = () => {
      if (pingTimer) {
        clearInterval(pingTimer);
        pingTimer = null;
      }
      while (burstTimers.length > 0) {
        const t = burstTimers.pop();
        if (t) clearTimeout(t);
      }
    };

    const connect = () => {
      if (cancelled) return;
      setStatus(reconnectAttempt === 0 ? "connecting" : "reconnecting");

      const wsBase = toWebSocketUrl(workerBaseUrl);
      const wsUrl = new URL(`${wsBase}/room/${cleanCode}/ws`);
      wsUrl.searchParams.set("pid", profile.id);
      wsUrl.searchParams.set("name", profile.name);
      wsUrl.searchParams.set("color", profile.color);
      try {
        const storedTok = sessionStorage.getItem(`meowparty_tok_${cleanCode}`);
        if (storedTok) wsUrl.searchParams.set("token", storedTok);
      } catch {
        /* ignore */
      }

      const ws = new WebSocket(wsUrl.toString());
      wsRef.current = ws;

      ws.onopen = () => {
        if (cancelled) {
          ws.close();
          return;
        }
        reconnectAttempt = 0;
        setStatus("connected");
        setErrorMessage(null);
        clearPingTimers();

        // Run 5-sample rapid NTP clock calibration burst + periodic 15s re-sync
        clockSamplesRef.current = [];
        for (let i = 0; i < 5; i++) {
          const t = setTimeout(() => {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ type: "ping", t0: Date.now() }));
            }
          }, i * 150);
          burstTimers.push(t);
        }
        pingTimer = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: "ping", t0: Date.now() }));
          }
        }, 15_000);
      };

      ws.onmessage = (event) => {
        if (typeof event.data !== "string" || event.data.length > 128_000) return;
        let msg: ServerEvent;
        try {
          const parsed = JSON.parse(event.data) as unknown;
          if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return;
          msg = parsed as ServerEvent;
        } catch {
          return;
        }

        switch (msg.type) {
          case "room:snapshot": {
            setSelfId(msg.selfId);
            if (msg.selfToken) {
              try {
                sessionStorage.setItem(`meowparty_tok_${cleanCode}`, msg.selfToken);
              } catch {
                /* ignore */
              }
            }
            setHostId(msg.hostId);
            setBroadcastingHostId(msg.broadcastingHostId ?? null);
            setAllowGuestControlState(msg.allowGuestControl);
            setPlayback(msg.playback);
            setParticipants(msg.participants);
            setMessages(msg.messages);
            setClockOffsetMs(msg.serverNow - Date.now());
            if (msg.media) {
              setMedia(msg.media);
            } else if (seededMedia && msg.hostId === msg.selfId) {
              // Push seeded media to DO if room was created without pre-seeding
              ws.send(JSON.stringify({ type: "media:set", media: seededMedia }));
              sessionStorage.removeItem(`meowparty_seed_${cleanCode}`);
            }
            break;
          }
          case "pong": {
            const t1 = Date.now();
            const rttMs = Math.max(0, t1 - msg.t0);
            const offsetMs = computeClockOffset(msg.t0, msg.serverNow, t1);
            clockSamplesRef.current = [...clockSamplesRef.current.slice(-7), { offsetMs, rttMs }];
            setClockOffsetMs(selectBestClockOffset(clockSamplesRef.current));
            break;
          }
          case "rtc:broadcast-state":
            setBroadcastingHostId(msg.broadcastingHostId);
            break;
          case "rtc:request-offer":
          case "rtc:offer":
          case "rtc:answer":
          case "rtc:ice":
            for (const listener of signalListenersRef.current) {
              listener(msg);
            }
            break;
          case "playback:sync":
            setPlayback(msg.playback);
            break;
          case "media:sync":
            setMedia(msg.media);
            setPlayback(msg.playback);
            break;
          case "settings:sync":
            setAllowGuestControlState(msg.allowGuestControl);
            break;
          case "participants:update":
            setHostId(msg.hostId);
            setParticipants(msg.participants);
            break;
          case "chat:new":
            setMessages((prev) => [...prev.slice(-99), msg.message]);
            break;
          case "reaction:new":
            pushReaction(msg.id, msg.emoji, msg.senderName);
            break;
          case "error":
            setErrorMessage(msg.message);
            break;
        }
      };

      ws.onclose = () => {
        clearPingTimers();
        if (cancelled) return;
        wsRef.current = null;
        reconnectAttempt += 1;
        if (reconnectAttempt > 25) {
          setStatus("error");
          setErrorMessage("Disconnected from watch party room. Refresh to reconnect.");
          return;
        }
        const baseDelay = Math.min(15_000, 800 * Math.pow(1.6, reconnectAttempt));
        const jitter = Math.floor(Math.random() * 400);
        setStatus("reconnecting");
        reconnectTimer = setTimeout(connect, baseDelay + jitter);
      };

      ws.onerror = () => {
        setStatus("error");
      };
    };

    connect();

    return () => {
      cancelled = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      clearPingTimers();
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [cleanCode, profile, workerBaseUrl, pushReaction]);

  const sendWs = useCallback((payload: unknown) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
      return true;
    }
    return false;
  }, []);

  const isHost = Boolean(selfId && hostId && selfId === hostId);
  const canControl = isHost || allowGuestControl;

  const play = useCallback(
    (positionSec?: number) => {
      const pos = positionSec ?? getCurrentTargetTime();
      if (usingLocalFallback) {
        const next: PlaybackState = {
          isPlaying: true,
          basePositionSec: pos,
          updatedAtMs: Date.now(),
          playbackRate: playbackRef.current.playbackRate,
        };
        setPlayback(next);
        bcRef.current?.postMessage({
          type: "playback:sync",
          serverNow: Date.now(),
          playback: next,
          actorId: selfId,
          actorName: profile?.name ?? "Host",
        } satisfies ServerEvent);
        return;
      }
      sendWs({ type: "playback:set", isPlaying: true, positionSec: pos, reason: "play" });
    },
    [getCurrentTargetTime, profile?.name, selfId, sendWs, usingLocalFallback],
  );

  const pause = useCallback(
    (positionSec?: number) => {
      const pos = positionSec ?? getCurrentTargetTime();
      if (usingLocalFallback) {
        const next: PlaybackState = {
          isPlaying: false,
          basePositionSec: pos,
          updatedAtMs: Date.now(),
          playbackRate: playbackRef.current.playbackRate,
        };
        setPlayback(next);
        bcRef.current?.postMessage({
          type: "playback:sync",
          serverNow: Date.now(),
          playback: next,
          actorId: selfId,
          actorName: profile?.name ?? "Host",
        } satisfies ServerEvent);
        return;
      }
      sendWs({ type: "playback:set", isPlaying: false, positionSec: pos, reason: "pause" });
    },
    [getCurrentTargetTime, profile?.name, selfId, sendWs, usingLocalFallback],
  );

  const seek = useCallback(
    (positionSec: number) => {
      const clamped = Math.max(0, positionSec);
      if (usingLocalFallback) {
        const next: PlaybackState = {
          isPlaying: playbackRef.current.isPlaying,
          basePositionSec: clamped,
          updatedAtMs: Date.now(),
          playbackRate: playbackRef.current.playbackRate,
        };
        setPlayback(next);
        bcRef.current?.postMessage({
          type: "playback:sync",
          serverNow: Date.now(),
          playback: next,
          actorId: selfId,
          actorName: profile?.name ?? "Host",
        } satisfies ServerEvent);
        return;
      }
      sendWs({
        type: "playback:set",
        isPlaying: playbackRef.current.isPlaying,
        positionSec: clamped,
        reason: "seek",
      });
    },
    [profile?.name, selfId, sendWs, usingLocalFallback],
  );

  const changeMedia = useCallback(
    (nextMedia: PartyMedia) => {
      if (usingLocalFallback) {
        const nextPlayback: PlaybackState = {
          isPlaying: true,
          basePositionSec: 0,
          updatedAtMs: Date.now(),
          playbackRate: 1,
        };
        setMedia(nextMedia);
        setPlayback(nextPlayback);
        bcRef.current?.postMessage({
          type: "media:sync",
          serverNow: Date.now(),
          media: nextMedia,
          playback: nextPlayback,
        } satisfies ServerEvent);
        return;
      }
      sendWs({ type: "media:set", media: nextMedia });
    },
    [sendWs, usingLocalFallback],
  );

  const sendChat = useCallback(
    (text: string) => {
      const clean = text.trim();
      if (!clean || !profile) return;
      if (usingLocalFallback) {
        const msg: ChatMessage = {
          id: `m_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          senderId: profile.id,
          senderName: profile.name,
          senderColor: profile.color,
          text: clean,
          type: "chat",
          createdAt: Date.now(),
        };
        setMessages((prev) => [...prev.slice(-99), msg]);
        bcRef.current?.postMessage({ type: "chat:new", message: msg } satisfies ServerEvent);
        return;
      }
      sendWs({ type: "chat:send", text: clean });
    },
    [profile, sendWs, usingLocalFallback],
  );

  const sendReaction = useCallback(
    (emoji: string) => {
      if (!profile) return;
      if (usingLocalFallback) {
        const id = `r_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        pushReaction(id, emoji, profile.name);
        bcRef.current?.postMessage({
          type: "reaction:new",
          id,
          emoji,
          senderName: profile.name,
        } satisfies ServerEvent);
        return;
      }
      sendWs({ type: "reaction:send", emoji });
    },
    [profile, pushReaction, sendWs, usingLocalFallback],
  );

  const setAllowGuestControl = useCallback(
    (allow: boolean) => {
      if (usingLocalFallback) {
        setAllowGuestControlState(allow);
        bcRef.current?.postMessage({
          type: "settings:sync",
          allowGuestControl: allow,
        } satisfies ServerEvent);
        return;
      }
      sendWs({ type: "settings:set", allowGuestControl: allow });
    },
    [sendWs, usingLocalFallback],
  );

  const subscribeSignal = useCallback((fn: (ev: ServerEvent) => void) => {
    signalListenersRef.current.add(fn);
    return () => {
      signalListenersRef.current.delete(fn);
    };
  }, []);

  return {
    status,
    usingLocalFallback,
    selfId,
    hostId,
    broadcastingHostId,
    isHost,
    canControl,
    allowGuestControl,
    media,
    playback,
    clockOffsetMs,
    participants,
    messages,
    reactions,
    errorMessage,
    getCurrentTargetTime,
    play,
    pause,
    seek,
    changeMedia,
    sendChat,
    sendReaction,
    setAllowGuestControl,
    sendSignal: sendWs,
    subscribeSignal,
  };
}
