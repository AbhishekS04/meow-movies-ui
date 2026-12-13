import { getCustomTmdbApiBase, getTmdbApiBase, isForceDemoCatalog } from "@/lib/tmdb-api-base";
import { getBackendServiceHeaders, getServerBackendUrl } from "@/lib/backend";
import { getTmdbCredentials } from "@/lib/tmdb-config";

const HEALTHY_COOLDOWN_MS = 5 * 60 * 1000;
const OFFLINE_COOLDOWN_MS = 5_000;
const PING_TIMEOUT_MS = 2_500;

type HealthState = "unknown" | "up" | "down";

let state: HealthState = "unknown";
let checkedAt = 0;
let pingPromise: Promise<boolean> | null = null;
let loggedDown = false;

function resolvePingUrl(): string {
  const { apiKey } = getTmdbCredentials();
  const base = getTmdbApiBase();
  const fullPath = `${base.replace(/\/$/, "")}/configuration`;
  const url =
    fullPath.startsWith("http://") || fullPath.startsWith("https://")
      ? new URL(fullPath)
      : new URL(
          fullPath,
          typeof window !== "undefined" && window.location?.origin
            ? window.location.origin
            : "http://localhost:3000",
        );
  if (apiKey && !getCustomTmdbApiBase()) {
    url.searchParams.set("api_key", apiKey);
  }
  return url.toString();
}

function pingHeaders(): HeadersInit {
  const { accessToken } = getTmdbCredentials();
  const headers: Record<string, string> = { accept: "application/json" };
  if (typeof window === "undefined" && getServerBackendUrl()) {
    Object.assign(headers, getBackendServiceHeaders());
  } else if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }
  return headers;
}

function isTimeoutError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const name = "name" in err ? String(err.name) : "";
  const message = "message" in err ? String(err.message) : "";
  return (
    name === "TimeoutError" || name === "AbortError" || /timeout|timed out|aborted/i.test(message)
  );
}

export class TmdbUnavailableError extends Error {
  constructor(message = "TMDB API is unreachable") {
    super(message);
    this.name = "TmdbUnavailableError";
  }
}

function isClientProxyMode(): boolean {
  if (typeof window !== "undefined" && !getCustomTmdbApiBase()) return true;
  return typeof window === "undefined" && Boolean(getServerBackendUrl());
}

/** True when we should skip TMDB calls (cached down state). */
export function isTmdbAvailable(): boolean {
  if (!isClientProxyMode() && !getTmdbCredentials().configured) return false;
  if (state === "up") return true;
  if (state === "down" && Date.now() - checkedAt < OFFLINE_COOLDOWN_MS) return false;
  return true;
}

export function markTmdbUnavailable(reason?: unknown): void {
  state = "down";
  checkedAt = Date.now();
  if (!loggedDown) {
    loggedDown = true;
    const detail =
      reason instanceof Error ? reason.message : reason ? String(reason) : "network error";
    console.warn(`[meowmovies] TMDB unreachable (${detail}). Retrying every 5s when offline.`);
  }
}

export function markTmdbAvailable(): void {
  state = "up";
  checkedAt = Date.now();
  loggedDown = false;
}

export function resetTmdbHealthState(): void {
  state = "unknown";
  checkedAt = 0;
  loggedDown = false;
  pingPromise = null;
}

/** Quick connectivity probe; result cached to avoid request storms. */
export async function ensureTmdbHealth(force = false): Promise<boolean> {
  if (isForceDemoCatalog()) {
    markTmdbUnavailable("offline demo mode");
    return false;
  }

  if (!isClientProxyMode() && !getTmdbCredentials().configured) {
    markTmdbUnavailable("not configured");
    return false;
  }

  if (force) {
    state = "unknown";
    checkedAt = 0;
    pingPromise = null;
  } else {
    if (state === "up" && Date.now() - checkedAt < HEALTHY_COOLDOWN_MS) {
      return true;
    }
    if (state === "down" && Date.now() - checkedAt < OFFLINE_COOLDOWN_MS) {
      return false;
    }
  }

  if (pingPromise) return pingPromise;

  pingPromise = (async () => {
    try {
      const res = await fetch(resolvePingUrl(), {
        headers: pingHeaders(),
        signal: AbortSignal.timeout(PING_TIMEOUT_MS),
      });
      if (!res.ok) {
        markTmdbUnavailable(`HTTP ${res.status}`);
        return false;
      }
      markTmdbAvailable();
      return true;
    } catch (err) {
      markTmdbUnavailable(err);
      return false;
    } finally {
      pingPromise = null;
    }
  })();

  return pingPromise;
}

export function shouldLogTmdbError(err: unknown): boolean {
  if (err instanceof TmdbUnavailableError) return false;
  if (!isTmdbAvailable()) return false;
  return true;
}

export { isTimeoutError };
