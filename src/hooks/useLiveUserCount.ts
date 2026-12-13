/**
 * useLiveUserCount
 *
 * Tracks concurrent active sessions via the presence worker (when configured)
 * or localStorage + BroadcastChannel heartbeats across open tabs.
 * Always reports real observed presence counts without artificial inflation.
 */

import { useEffect, useState } from "react";

const STORAGE_KEY = "meowmovies_presence";
const HEARTBEAT_MS = 15_000; // write heartbeat every 15 s
const STALE_MS = 45_000; // entries older than 45 s are dead
const CHANNEL_NAME = "meowmovies_presence_bc";

// ── Browser-only helpers — NEVER called at module init time ─────────────────

function isBrowser(): boolean {
  return typeof window !== "undefined";
}

function getSessionId(): string {
  // Only called inside useEffect — browser guaranteed
  try {
    let id = sessionStorage.getItem("meowmovies_sid");
    if (!id) {
      id = Math.random().toString(36).slice(2, 10);
      sessionStorage.setItem("meowmovies_sid", id);
    }
    return id;
  } catch {
    return Math.random().toString(36).slice(2, 10);
  }
}

type PresenceMap = Record<string, number>; // sessionId → timestamp

function readPresence(): PresenceMap {
  try {
    return JSON.parse(
      localStorage.getItem(STORAGE_KEY) ?? localStorage.getItem("meowstream_presence") ?? "{}",
    ) as PresenceMap;
  } catch {
    return {};
  }
}

function writePresence(map: PresenceMap): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    /* quota */
  }
}

function pruneAndCount(): number {
  const now = Date.now();
  const map = readPresence();
  let changed = false;

  for (const [id, ts] of Object.entries(map)) {
    if (now - ts > STALE_MS) {
      delete map[id];
      changed = true;
    }
  }

  if (changed) writePresence(map);
  return Object.keys(map).length;
}

function heartbeat(sessionId: string): number {
  const map = readPresence();
  map[sessionId] = Date.now();
  writePresence(map);
  return pruneAndCount();
}

// ── Shared Module-Level Presence Store (prevents duplicate timers across TopNav + MacMenuBar) ──
let _sharedCount = 0;
const _subscribers = new Set<(count: number) => void>();
let _cleanupShared: (() => void) | null = null;

function broadcastCount(next: number): void {
  if (_sharedCount === next) return;
  _sharedCount = next;
  for (const fn of _subscribers) fn(next);
}

function resolveWorkerUrl(): string | undefined {
  const rawWorkerUrl = import.meta.env.VITE_PRESENCE_WORKER_URL as string | undefined;
  if (!rawWorkerUrl?.trim()) return undefined;
  const trimmed = rawWorkerUrl.trim().replace(/\/+$/, "");
  return trimmed.startsWith("http://") || trimmed.startsWith("https://")
    ? trimmed
    : `https://${trimmed}`;
}

function startSharedPresence(): () => void {
  const workerUrl = resolveWorkerUrl();
  const sessionId = getSessionId();
  let timer: ReturnType<typeof setInterval>;
  let bc: BroadcastChannel | null = null;

  if (workerUrl) {
    const pingWorker = async () => {
      if (document.hidden) return;
      try {
        const res = await fetch(`${workerUrl}/heartbeat`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sessionId }),
        });
        if (res.ok) {
          const data = (await res.json()) as { count: number };
          broadcastCount(data.count);
        }
      } catch {
        /* network fallback */
      }
    };

    void pingWorker();
    timer = setInterval(() => void pingWorker(), 20_000);

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void pingWorker();
      }
    };

    const handleUnload = () => {
      const payload = JSON.stringify({ sessionId });
      if (navigator.sendBeacon) {
        navigator.sendBeacon(
          `${workerUrl}/leave`,
          new Blob([payload], { type: "application/json" }),
        );
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("beforeunload", handleUnload);
    window.addEventListener("pagehide", handleUnload);

    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("beforeunload", handleUnload);
      window.removeEventListener("pagehide", handleUnload);
    };
  }

  const refreshLocal = () => {
    if (document.hidden) return;
    broadcastCount(heartbeat(sessionId));
  };

  broadcastCount(heartbeat(sessionId));
  timer = setInterval(refreshLocal, HEARTBEAT_MS);

  try {
    bc = new BroadcastChannel(CHANNEL_NAME);
    bc.onmessage = () => {
      broadcastCount(pruneAndCount());
    };
  } catch {
    /* unsupported */
  }

  const notifyTimer = setInterval(() => {
    if (document.hidden) return;
    try {
      bc?.postMessage("heartbeat");
    } catch {
      /**/
    }
  }, HEARTBEAT_MS);

  const handleVisibility = () => {
    if (!document.hidden) refreshLocal();
  };

  const handleUnload = () => {
    const map = readPresence();
    delete map[sessionId];
    writePresence(map);
    try {
      bc?.postMessage("left");
    } catch {
      /**/
    }
  };

  document.addEventListener("visibilitychange", handleVisibility);
  window.addEventListener("beforeunload", handleUnload);
  window.addEventListener("pagehide", handleUnload);

  return () => {
    clearInterval(timer);
    clearInterval(notifyTimer);
    document.removeEventListener("visibilitychange", handleVisibility);
    window.removeEventListener("beforeunload", handleUnload);
    window.removeEventListener("pagehide", handleUnload);
    bc?.close();
  };
}

// ── Hook ────────────────────────────────────────────────────────────────────

export function useLiveUserCount(): number {
  const [realCount, setRealCount] = useState<number>(_sharedCount);

  useEffect(() => {
    if (!isBrowser()) return;
    // Badge is `hidden md:flex` (<768px): skip background polling on phones
    if (window.innerWidth < 768) return;

    _subscribers.add(setRealCount);
    if (_subscribers.size === 1 && !_cleanupShared) {
      _cleanupShared = startSharedPresence();
    } else if (_sharedCount > 0) {
      setRealCount(_sharedCount);
    }

    return () => {
      _subscribers.delete(setRealCount);
      if (_subscribers.size === 0 && _cleanupShared) {
        _cleanupShared();
        _cleanupShared = null;
      }
    };
  }, []);

  return realCount;
}
