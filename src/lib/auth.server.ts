const textEncoder = new TextEncoder();

/**
 * Constant-time string comparison that handles differing lengths safely
 * without Node-only imports (safe across Node, Bun, Workers, and Vite client bundles).
 * Returns false if either input is empty.
 */
export function constantTimeEqual(a: string, b: string): boolean {
  if (!a || !b) return false;
  const bufA = textEncoder.encode(a);
  const bufB = textEncoder.encode(b);
  const len = Math.max(bufA.length, bufB.length);
  let diff = bufA.length ^ bufB.length;
  for (let i = 0; i < len; i++) {
    diff |= (bufA[i] ?? 0) ^ (bufB[i] ?? 0);
  }
  return diff === 0;
}

export function isDevMode(): boolean {
  return (
    Boolean(import.meta.env?.DEV) &&
    (typeof process === "undefined" || process.env?.NODE_ENV !== "production")
  );
}

export function extractBearerOrRawToken(request: Request): string {
  const auth = request.headers.get("authorization") ?? "";
  return auth.startsWith("Bearer ") ? auth.slice(7).trim() : auth.trim();
}

export function verifySecret(
  provided: string,
  configuredSecret: string | undefined,
  allowDevFallback = false,
): boolean {
  const secret = configuredSecret?.trim();
  if (!secret) {
    return allowDevFallback && isDevMode();
  }
  return constantTimeEqual(provided, secret);
}

export function isWarmTokenAuthorized(request: Request): boolean {
  const configured =
    (typeof process !== "undefined" && process.env?.WARM_SECRET?.trim()) ||
    import.meta.env?.WARM_SECRET?.trim() ||
    undefined;
  return verifySecret(extractBearerOrRawToken(request), configured, true);
}

export function isAdminOrWarmAuthorized(request: Request): boolean {
  return isAdminRequestAuthorized(request) || isWarmTokenAuthorized(request);
}

export function isAdminRequestAuthorized(request: Request): boolean {
  const configured =
    typeof process !== "undefined" ? process.env?.ADMIN_PASSWORD?.trim() : undefined;
  const password = configured || (isDevMode() ? "meowadmin" : "");
  if (!password) return false;
  const provided = request.headers.get("x-admin-password") || "";
  return constantTimeEqual(provided, password);
}

// ─────────────────────────────────────────────────────────────────────────────
//  Bounded in-memory brute-force protection for admin endpoints
//  (Zero Node-only imports — safe across Node, Bun, and Workers)
// ─────────────────────────────────────────────────────────────────────────────

const ADMIN_AUTH_WINDOW_MS = 5 * 60_000;
const ADMIN_AUTH_MAX_FAILURES = 15;
const ADMIN_AUTH_MAX_BUCKETS = 2_000;
const adminFailBuckets = new Map<string, { failures: number; resetAt: number }>();

const PROCESS_SALT = (() => {
  try {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  } catch {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  }
})();

function extractRightmostForwardedIp(headerValue: string | null): string | undefined {
  if (!headerValue) return undefined;
  const parts = headerValue
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : undefined;
}

const SANITIZED_IP_RE = /^[0-9a-fA-F.:]{3,45}$/;

function sanitizeClientIp(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim().replace(/^\[|\]$/g, "");
  return SANITIZED_IP_RE.test(trimmed) ? trimmed : undefined;
}

export function getTrustedClientIp(request: Request): string {
  const env = typeof process !== "undefined" ? process.env : undefined;
  if (env?.TRUSTED_PROXY === "0") {
    return "direct";
  }

  const platform = env?.TRUSTED_PROXY_PLATFORM?.toLowerCase();
  if (platform === "cloudflare" || env?.CF_PAGES || env?.CF_WORKER) {
    const cf = sanitizeClientIp(request.headers.get("cf-connecting-ip") ?? undefined);
    if (cf) return cf;
  }
  if (platform === "vercel" || env?.VERCEL) {
    const vf = sanitizeClientIp(
      extractRightmostForwardedIp(request.headers.get("x-vercel-forwarded-for")),
    );
    if (vf) return vf;
  }
  if (platform === "netlify" || env?.NETLIFY) {
    const nf = sanitizeClientIp(request.headers.get("x-nf-client-connection-ip") ?? undefined);
    if (nf) return nf;
  }

  // In production without a detected edge platform, only trust generic reverse-proxy
  // headers when TRUSTED_PROXY=1 is explicitly set (prevents header spoofing bypasses).
  const isProd = env?.NODE_ENV === "production";
  const allowGenericProxy = env?.TRUSTED_PROXY === "1" || env?.TRUSTED_PROXY === "true" || !isProd;
  if (allowGenericProxy) {
    const realIp = sanitizeClientIp(request.headers.get("x-real-ip") ?? undefined);
    if (realIp) return realIp;
    const xff = sanitizeClientIp(
      extractRightmostForwardedIp(request.headers.get("x-forwarded-for")),
    );
    if (xff) return xff;
  }

  return "unknown";
}

function hashIpForAuthLimit(request: Request): string {
  const rawIp = getTrustedClientIp(request);
  // FNV-1a 32-bit x2 with process salt so raw IPs are never retained in memory
  const input = `${PROCESS_SALT}:${rawIp}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16)}_${(h2 >>> 0).toString(16)}`;
}

export type AdminAuthResult =
  | { authorized: true }
  | { authorized: false; status: 401 | 429 | 503; retryAfter?: number };

function isAdminPasswordConfigured(): boolean {
  const configured =
    typeof process !== "undefined" ? process.env?.ADMIN_PASSWORD?.trim() : undefined;
  return Boolean(configured || isDevMode());
}

export function authorizeAdminRequest(request: Request): AdminAuthResult {
  if (!isAdminPasswordConfigured()) {
    return { authorized: false, status: 503 };
  }

  const key = hashIpForAuthLimit(request);
  const now = Date.now();
  const bucket = adminFailBuckets.get(key);

  if (bucket && now < bucket.resetAt && bucket.failures >= ADMIN_AUTH_MAX_FAILURES) {
    return {
      authorized: false,
      status: 429,
      retryAfter: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)),
    };
  }

  if (isAdminRequestAuthorized(request)) {
    if (bucket) adminFailBuckets.delete(key);
    return { authorized: true };
  }

  if (adminFailBuckets.size >= ADMIN_AUTH_MAX_BUCKETS && !adminFailBuckets.has(key)) {
    // Prefer evicting expired buckets first so active lockouts are not evicted by floods
    for (const [bKey, bVal] of adminFailBuckets) {
      if (now >= bVal.resetAt) adminFailBuckets.delete(bKey);
    }
    if (adminFailBuckets.size >= ADMIN_AUTH_MAX_BUCKETS) {
      const oldest = adminFailBuckets.keys().next().value;
      if (oldest) adminFailBuckets.delete(oldest);
    }
  }

  if (!bucket || now >= bucket.resetAt) {
    adminFailBuckets.set(key, { failures: 1, resetAt: now + ADMIN_AUTH_WINDOW_MS });
  } else {
    bucket.failures += 1;
  }

  return { authorized: false, status: 401 };
}

export function adminUnauthorizedResponse(
  result: Extract<AdminAuthResult, { authorized: false }>,
): Response {
  if (result.status === 503) {
    return Response.json(
      { error: "Admin authentication is not configured on this server." },
      { status: 503, headers: { "cache-control": "no-store" } },
    );
  }
  if (result.status === 429) {
    return Response.json(
      { error: "Too many failed admin attempts. Please try again later." },
      {
        status: 429,
        headers: {
          "cache-control": "no-store",
          "retry-after": String(result.retryAfter ?? 300),
        },
      },
    );
  }
  return Response.json(
    { error: "Unauthorized" },
    { status: 401, headers: { "cache-control": "no-store" } },
  );
}

export function resetAdminAuthRateLimiterForTests(): void {
  adminFailBuckets.clear();
}
