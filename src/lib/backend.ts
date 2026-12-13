/**
 * backend.ts — Native Serverless Backend Connector for MeowMovies UI
 *
 * Deployment modes:
 * 1. Serverless SSR (Vercel / Netlify):
 *    Set `BACKEND_URL=https://your-backend.example.com` in serverless environment variables.
 *    - SSR loaders call `BACKEND_URL` directly.
 *    - Browser calls same-origin `/api/*`, which `src/routes/api/$.ts` natively proxies to `BACKEND_URL`.
 *    - Hosted player embeds `${playerOrigin}/player/...` natively.
 *
 * 2. Native Mobile (Capacitor) / Static SPA:
 *    Set `VITE_BACKEND_URL=https://your-backend.example.com` at build time.
 *
 * 3. Contributor / Local Demo Mode (neither set):
 *    Automatically serves safe demo catalog & demo player so contributors can develop UI
 *    without access to backend source code, streaming resolvers, or API keys.
 */

function cleanUrl(raw: unknown): string {
  if (!raw || typeof raw !== "string") return "";
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed || trimmed === "undefined" || trimmed === "null") return "";
  try {
    const u = new URL(trimmed);
    if (u.protocol === "http:" || u.protocol === "https:") {
      return `${u.origin}${u.pathname.replace(/\/+$/, "")}`;
    }
  } catch {
    /* invalid URL */
  }
  return "";
}

let runtimePlayerOrigin = "";

export function setRuntimePlayerOrigin(origin: string): void {
  runtimePlayerOrigin = cleanUrl(origin);
}

/**
 * Server-only backend URL (used by SSR loaders and `/api/$` serverless proxy).
 * Never falls back to hardcoded production secrets in client code.
 */
export function getServerBackendUrl(): string {
  if (typeof process !== "undefined" && process.env) {
    const envUrl =
      cleanUrl(process.env.BACKEND_URL) ||
      cleanUrl(process.env.MEOW_BACKEND_URL) ||
      cleanUrl(process.env.VITE_BACKEND_URL);
    if (envUrl) return envUrl;
  }
  return cleanUrl(import.meta.env?.VITE_BACKEND_URL);
}

/**
 * Public origin where `/player/movie/:id` and `/player/tv/:id` are hosted.
 * Defaults to `BACKEND_URL` (via `PUBLIC_PLAYER_URL` override if desired) or `VITE_BACKEND_URL`.
 */
export function getPublicPlayerOrigin(): string {
  if (typeof window === "undefined") {
    if (typeof process !== "undefined" && process.env) {
      const serverVal =
        cleanUrl(process.env.PUBLIC_PLAYER_URL) ||
        cleanUrl(process.env.BACKEND_URL) ||
        cleanUrl(process.env.MEOW_BACKEND_URL) ||
        cleanUrl(process.env.VITE_BACKEND_URL);
      if (serverVal) return serverVal;
    }
  }
  if (runtimePlayerOrigin) return runtimePlayerOrigin;
  return cleanUrl(import.meta.env?.VITE_BACKEND_URL);
}

export function getClientBackendUrl(): string {
  return cleanUrl(import.meta.env?.VITE_BACKEND_URL) || runtimePlayerOrigin;
}

export function hasConfiguredBackend(): boolean {
  return Boolean(typeof window === "undefined" ? getServerBackendUrl() : getPublicPlayerOrigin());
}

/** Optional server-to-server key sent only from SSR / serverless proxy to `meow-movies-backend`. */
export function getBackendServiceHeaders(): HeadersInit {
  if (
    typeof window === "undefined" &&
    typeof process !== "undefined" &&
    process.env?.BACKEND_SERVICE_KEY
  ) {
    return { "x-meow-ui-key": process.env.BACKEND_SERVICE_KEY.trim() };
  }
  return {};
}

/**
 * Resolves an API path (`/api/...`) for the current execution environment:
 * - Browser (web): same-origin `/api/...` (handled natively by serverless `/api/$` proxy)
 * - Browser (Capacitor / static with VITE_BACKEND_URL): `${VITE_BACKEND_URL}/api/...`
 * - SSR Server: `${BACKEND_URL}/api/...` (or empty string if in demo mode)
 */
export function resolveApiUrl(path: string): string {
  const normalized = path.startsWith("/") ? path : `/${path}`;
  if (typeof window === "undefined") {
    const backend = getServerBackendUrl();
    if (backend) return `${backend}${normalized}`;
    if (typeof process !== "undefined" && process.env?.VITE_DEV_SERVER_URL) {
      return `${cleanUrl(process.env.VITE_DEV_SERVER_URL)}${normalized}`;
    }
    return "";
  }
  const viteBackend = cleanUrl(import.meta.env?.VITE_BACKEND_URL);
  if (viteBackend) {
    return `${viteBackend}${normalized}`;
  }
  return normalized;
}

export async function apiFetch(path: string, init?: RequestInit): Promise<Response> {
  const url = resolveApiUrl(path);
  if (!url) {
    throw new Error("Backend not configured (demo mode)");
  }
  const headers = new Headers(init?.headers);
  const serviceHeaders = getBackendServiceHeaders();
  for (const [k, v] of Object.entries(serviceHeaders)) {
    if (!headers.has(k)) headers.set(k, v);
  }
  return fetch(url, { ...init, headers });
}
