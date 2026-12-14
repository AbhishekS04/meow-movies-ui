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

export class BackendHttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "BackendHttpError";
  }
}

export async function fetchBackendJson<T>(
  path: string,
  options?: { timeoutMs?: number; headers?: HeadersInit; signal?: AbortSignal },
): Promise<T> {
  const url = resolveApiUrl(path);
  if (!url) {
    throw new Error("Backend not configured");
  }
  const headers = new Headers(options?.headers);
  if (!headers.has("accept")) headers.set("accept", "application/json");
  const serviceHeaders = getBackendServiceHeaders();
  for (const [k, v] of Object.entries(serviceHeaders)) {
    if (!headers.has(k)) headers.set(k, v);
  }
  const timeoutMs = options?.timeoutMs ?? 12_000;
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const signal =
    options?.signal && typeof AbortSignal.any === "function"
      ? AbortSignal.any([options.signal, timeoutSignal])
      : (options?.signal ?? timeoutSignal);

  const res = await fetch(url, { headers, signal });
  if (!res.ok) {
    void res.body?.cancel().catch(() => {});
    throw new BackendHttpError(res.status, `Backend ${res.status} for ${path}`);
  }
  return res.json() as Promise<T>;
}

const FORWARD_REQ_HEADERS = [
  "accept",
  "content-type",
  "range",
  "if-none-match",
  "if-modified-since",
  "authorization",
  "x-admin-password",
  "x-request-id",
  "user-agent",
];

const FORWARD_RES_HEADERS = [
  "content-type",
  "cache-control",
  "etag",
  "vary",
  "x-cache-source",
  "x-cached-at",
  "x-proxy-cache",
  "x-request-id",
  "content-disposition",
  "content-security-policy",
  "access-control-allow-origin",
  "x-content-type-options",
  "retry-after",
];

const MAX_PROXY_BODY_BYTES = 2 * 1024 * 1024;

export async function proxyRequestToBackend(
  request: Request,
  pathWithSearch: string,
): Promise<Response> {
  const backendUrl = getServerBackendUrl();
  if (!backendUrl) {
    return Response.json(
      { error: "Backend not configured" },
      { status: 503, headers: { "cache-control": "no-store" } },
    );
  }

  const normalized = pathWithSearch.startsWith("/") ? pathWithSearch : `/${pathWithSearch}`;
  const target = `${backendUrl}${normalized}`;
  const headers = new Headers();

  for (const name of FORWARD_REQ_HEADERS) {
    const val = request.headers.get(name);
    if (val) headers.set(name, val);
  }
  const serviceHeaders = getBackendServiceHeaders();
  for (const [k, v] of Object.entries(serviceHeaders)) {
    headers.set(k, v);
  }

  const clientIp =
    request.headers.get("x-forwarded-for") || request.headers.get("cf-connecting-ip");
  if (clientIp) headers.set("x-forwarded-for", clientIp);

  const hasBody = request.method !== "GET" && request.method !== "HEAD";
  let bodyBuffer: ArrayBuffer | undefined;
  if (hasBody) {
    const declaredLen = Number(request.headers.get("content-length") ?? "0");
    if (Number.isFinite(declaredLen) && declaredLen > MAX_PROXY_BODY_BYTES) {
      return Response.json(
        { error: "Request payload too large" },
        { status: 413, headers: { "cache-control": "no-store" } },
      );
    }
    try {
      // Buffer request body so 307/308 failover redirects can replay POST/PUT/PATCH bodies cleanly
      bodyBuffer = await request.arrayBuffer();
      if (bodyBuffer.byteLength > MAX_PROXY_BODY_BYTES) {
        return Response.json(
          { error: "Request payload too large" },
          { status: 413, headers: { "cache-control": "no-store" } },
        );
      }
    } catch {
      return Response.json(
        { error: "Invalid request body" },
        { status: 400, headers: { "cache-control": "no-store" } },
      );
    }
  }

  try {
    const upstreamRes = await fetch(target, {
      method: request.method,
      headers,
      body: hasBody ? bodyBuffer : undefined,
      signal: request.signal,
    });

    const upstreamContentType = upstreamRes.headers.get("content-type") ?? "";
    if (
      normalized.startsWith("/api/") &&
      upstreamRes.status >= 400 &&
      upstreamContentType.includes("text/html")
    ) {
      void upstreamRes.body?.cancel().catch(() => {});
      return Response.json(
        {
          error: `Backend endpoint unavailable (HTTP ${upstreamRes.status})`,
          status: upstreamRes.status,
        },
        { status: upstreamRes.status, headers: { "cache-control": "no-store" } },
      );
    }

    const outHeaders = new Headers();
    for (const name of FORWARD_RES_HEADERS) {
      const val = upstreamRes.headers.get(name);
      if (val) outHeaders.set(name, val);
    }

    return new Response(request.method === "HEAD" ? null : upstreamRes.body, {
      status: upstreamRes.status,
      statusText: upstreamRes.statusText,
      headers: outHeaders,
    });
  } catch (err) {
    return Response.json(
      {
        error: "Backend unreachable",
        detail: err instanceof Error ? err.message : "Network error",
      },
      { status: 502, headers: { "cache-control": "no-store" } },
    );
  }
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
