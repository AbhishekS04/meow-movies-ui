// ─────────────────────────────────────────────────────────────────────────────
// MeowMovies Service Worker — Production Grade
// Version: 3.0.0
//
// Architecture:
//   STATIC_SHELL_v3  ← app shell (HTML, manifest, icons) — Cache First
//   RUNTIME_v3       ← dynamic JS/CSS chunks — Network First (w/ cache fallback)
//   IMAGE_v3         ← TMDB poster images — Stale While Revalidate (max 50)
//
// IMPORTANT SAFETY RULES (do not violate in future edits):
//   1. Never cache opaque or redirect responses (type !== "basic" or status !== 200).
//   2. Never cache /api/* routes — all server data goes through SSR or TanStack Query.
//   3. Never auto-reload clients — only activate new SW on explicit user action.
//   4. Never create infinite reload loops.
//   5. Increment SW_VERSION when changing cache strategy or precache list.
//   6. Run `npm run build` after every SW change to verify the build still works.
// ─────────────────────────────────────────────────────────────────────────────

const SW_VERSION = "9";

const FETCH_TIMEOUT_MS = 8000;

function fetchWithTimeout(request) {
  if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
    return fetch(request, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  }
  return fetch(request);
}

const CACHE_NAMES = {
  shell: `STATIC_SHELL_v${SW_VERSION}`,
  runtime: `RUNTIME_v${SW_VERSION}`,
  images: `IMAGE_v${SW_VERSION}`,
};

// ── Legacy Vercel domain guard ────────────────────────────────────────────────
// If this SW runs on the legacy Vercel origin (old PWA install), it must self-destruct
// so the browser can follow the 307 redirect to Netlify or custom domains.
function isBlockedLegacyOrigin() {
  var hostname = self.location.hostname;
  return hostname.endsWith(".vercel.app") || hostname === "meowmovies.vercel.app";
}

// ── Static shell assets — only tiny, stable, origin-local files ───────────────
// NOTE: Do NOT add meowmovies.png (1.1 MB) or *.svg (456 KB each) — use crisp small PNGs.
// NOTE: Do NOT add JS chunk files — their hashes change every build.
const PRECACHE_SHELL = [
  "/",
  "/offline.html",
  "/manifest.json",
  "/favicon.ico",
  "/favicon-32x32.png",
  "/apple-touch-icon.png",
  "/icon-192x192.png",
];

// ── Cache size limits ─────────────────────────────────────────────────────────
const MAX_RUNTIME_ENTRIES = 60;
const MAX_IMAGE_ENTRIES = 60;

// ─────────────────────────────────────────────────────────────────────────────
// HELPERS
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Determine if an image response (e.g. from TMDB) is safe to cache.
 * Accepts: 200 responses from image.tmdb.org or opaque cross-origin image loads.
 */
function isImageCacheable(response, requestUrl) {
  if (!response) return false;
  if (response.type === "opaque") return true;
  if (response.status === 200) return true;
  return false;
}

/**
 * Determine if a Response is safe to cache for same-origin resources.
 * Only cache fresh, same-origin (basic) 200 responses.
 * Reject: opaque, redirect, error, non-200.
 */
function isCacheable(response, requestUrl) {
  if (!response) return false;
  if (response.status !== 200) return false;
  if (response.type !== "basic") return false;
  // Paranoia check: make sure response URL matches origin
  try {
    const resUrl = new URL(response.url);
    const reqUrl = new URL(requestUrl, self.location.origin);
    if (resUrl.origin !== reqUrl.origin) return false;
  } catch {
    return false;
  }
  return true;
}

/**
 * Trim a cache to a maximum number of entries, evicting oldest (LRU-style).
 */
async function trimCache(cacheName, maxEntries) {
  try {
    const cache = await caches.open(cacheName);
    const keys = await cache.keys();
    if (keys.length > maxEntries) {
      const toDelete = keys.slice(0, keys.length - maxEntries);
      await Promise.all(toDelete.map((k) => cache.delete(k)));
    }
  } catch {
    // Storage failure — non-fatal
  }
}

/**
 * Safe cache.put() — catches quota errors silently.
 */
async function safePut(cacheName, request, response) {
  try {
    const cache = await caches.open(cacheName);
    await cache.put(request, response);
  } catch {
    // QuotaExceededError or other storage failure — non-fatal
  }
}

/**
 * Delete all caches that belong to this SW (any version).
 */
async function clearAllMeowCaches() {
  const keys = await caches.keys();
  const ours = keys.filter(
    (k) =>
      k.startsWith("STATIC_SHELL_") ||
      k.startsWith("RUNTIME_") ||
      k.startsWith("IMAGE_") ||
      k.startsWith("meowstream-"), // legacy v1 cache name
  );
  await Promise.all(ours.map((k) => caches.delete(k)));
}

// ─────────────────────────────────────────────────────────────────────────────
// INSTALL
// ─────────────────────────────────────────────────────────────────────────────

self.addEventListener("install", (event) => {
  // If we're somehow running on the legacy Vercel origin, skip all caching.
  // The registration script in __root.tsx should prevent this, but belt-and-suspenders.
  if (isBlockedLegacyOrigin()) {
    // On wrong origin: do NOT precache, do NOT skipWaiting.
    return;
  }

  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAMES.shell);
      // addAll fails atomically — if any asset 404s the install fails safely.
      await cache.addAll(PRECACHE_SHELL);
      // Take control immediately on first install.
      // On updates, we wait for explicit SKIP_WAITING message from the page.
      // However: if this is literally the first SW (no previous controller), skip immediately.
      if (!self.registration.active) {
        await self.skipWaiting();
      }
    })(),
  );
});

// ─────────────────────────────────────────────────────────────────────────────
// ACTIVATE
// ─────────────────────────────────────────────────────────────────────────────

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      // ── Domain enforcement ───────────────────────────────────────────────
      // If this SW is somehow activated on the legacy Vercel origin (old PWA install),
      // destroy all its caches and unregister it so the 307 redirect takes over.
      if (isBlockedLegacyOrigin()) {
        await clearAllMeowCaches();
        await self.registration.unregister();
        // Tell all clients to reload so they follow the redirect.
        const allClients = await self.clients.matchAll({ type: "window" });
        for (const client of allClients) {
          client.navigate(client.url);
        }
        return;
      }

      // ── Clean up old caches ──────────────────────────────────────────────
      const knownCaches = new Set(Object.values(CACHE_NAMES));
      const existingCaches = await caches.keys();
      await Promise.all(
        existingCaches
          .filter(
            (key) =>
              // Delete old meowstream-v1, old versioned caches, etc.
              (key.startsWith("STATIC_SHELL_") ||
                key.startsWith("RUNTIME_") ||
                key.startsWith("IMAGE_") ||
                key.startsWith("meowstream-")) &&
              !knownCaches.has(key),
          )
          .map((key) => caches.delete(key)),
      );

      // ── Claim clients so this SW controls all open tabs ──────────────────
      await self.clients.claim();

      // ── Notify all clients that the SW has updated ───────────────────────
      const allClients = await self.clients.matchAll({ type: "window" });
      for (const client of allClients) {
        client.postMessage({ type: "SW_ACTIVATED", version: SW_VERSION });
      }
    })(),
  );
});

// ─────────────────────────────────────────────────────────────────────────────
// MESSAGE HANDLER
// ─────────────────────────────────────────────────────────────────────────────

self.addEventListener("message", (event) => {
  const data = event.data;
  if (!data || typeof data.type !== "string") return;

  switch (data.type) {
    // Page explicitly requests SW activation (user clicked "Update" button)
    case "SKIP_WAITING":
      event.waitUntil(self.skipWaiting());
      break;

    // Debug: return version info
    case "GET_VERSION":
      if (event.source) {
        event.source.postMessage({
          type: "VERSION_INFO",
          version: SW_VERSION,
          cacheNames: CACHE_NAMES,
        });
      }
      break;

    // Emergency: clear all caches (e.g. user triggered from settings)
    case "CLEAR_ALL_CACHES":
      clearAllMeowCaches().then(() => {
        if (event.source) {
          event.source.postMessage({ type: "CACHES_CLEARED" });
        }
      });
      break;

    // Pre-warm TMDB poster images into IMAGE cache (capped at 60 URLs)
    case "PRELOAD_POSTERS": {
      const urls = Array.isArray(data.urls)
        ? data.urls
            .filter((u) => {
              if (typeof u !== "string") return false;
              try {
                const parsed = new URL(u);
                return parsed.protocol === "https:" && parsed.hostname === "image.tmdb.org";
              } catch {
                return false;
              }
            })
            .slice(0, 60)
        : [];
      if (urls.length > 0) {
        (async () => {
          try {
            const cache = await caches.open(CACHE_NAMES.images);
            for (let i = 0; i < urls.length; i += 6) {
              const chunk = urls.slice(i, i + 6);
              await Promise.allSettled(
                chunk.map(async (url) => {
                  try {
                    const req = new Request(url, { mode: "no-cors" });
                    const match = await cache.match(req);
                    if (!match) {
                      const res = await fetch(req);
                      if (isImageCacheable(res, url)) {
                        await safePut(CACHE_NAMES.images, req, res);
                      }
                    }
                  } catch {
                    // Ignore individual image failure
                  }
                }),
              );
              await new Promise((r) => setTimeout(r, 80));
            }
            await trimCache(CACHE_NAMES.images, MAX_IMAGE_ENTRIES);
          } catch {
            // Non-fatal
          }
        })();
      }
      break;
    }

    default:
      // Unknown message — ignore safely
      break;
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// FETCH HANDLER
// ─────────────────────────────────────────────────────────────────────────────

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // ── Skip non-GET requests ────────────────────────────────────────────────
  if (request.method !== "GET") return;

  // ── Skip cross-origin requests (except TMDB images which get IMAGE strategy)
  const isSameOrigin = url.origin === self.location.origin;
  const isTmdbImage = url.hostname === "image.tmdb.org" || url.hostname.endsWith(".tmdb.org");

  // ── Skip API/server/admin routes — always network-only ───────────────────
  // Never cache: /api/*, server functions, admin pages, build internals
  if (
    isSameOrigin &&
    (url.pathname.startsWith("/api/") ||
      url.pathname.startsWith("/_serverFn/") ||
      url.pathname === "/admin" ||
      url.pathname.startsWith("/admin/") ||
      url.pathname.startsWith("/_nitro/") ||
      url.pathname.startsWith("/__nitro") ||
      url.pathname.startsWith("/_build/"))
  ) {
    return; // Let browser handle natively (network only)
  }

  // ── Skip analytics scripts & endpoints (always direct network) ───────────
  if (
    url.hostname.includes("analytics.8.234.117.34.sslip.io") ||
    url.hostname.includes("meow-analytics-api.onrender.com") ||
    url.hostname.includes("vercel-insights.com") ||
    url.hostname.includes("va.vercel-scripts.com")
  ) {
    return;
  }

  // ── TMDB images: Cache First (paths are content-immutable on TMDB CDN) ────
  if (isTmdbImage) {
    event.respondWith(cacheFirst(request, CACHE_NAMES.images, MAX_IMAGE_ENTRIES));
    return;
  }

  // ── Only handle same-origin from here on ─────────────────────────────────
  if (!isSameOrigin) return;

  // ── Static shell assets (icons, manifest, offline page) ──────────────────
  if (url.pathname === "/manifest.json") {
    event.respondWith(staleWhileRevalidate(request, CACHE_NAMES.shell, 16));
    return;
  }
  if (isShellAsset(url.pathname)) {
    event.respondWith(cacheFirst(request, CACHE_NAMES.shell));
    return;
  }

  // ── Navigation requests (HTML pages, SPA routes): Network First ───────────
  // Falls back to cached "/" shell so deep links work offline.
  if (request.mode === "navigate") {
    event.respondWith(navigationHandler(request));
    return;
  }

  // ── JS/CSS chunks (hashed Vite assets): Cache First (immutable content hashes) ──
  if (
    url.pathname.startsWith("/assets/") ||
    url.pathname.endsWith(".js") ||
    url.pathname.endsWith(".css")
  ) {
    event.respondWith(cacheFirst(request, CACHE_NAMES.runtime, MAX_RUNTIME_ENTRIES));
    return;
  }

  // ── All other same-origin requests: Network First ────────────────────────
  event.respondWith(networkFirst(request, CACHE_NAMES.runtime, MAX_RUNTIME_ENTRIES));
});

// ─────────────────────────────────────────────────────────────────────────────
// STRATEGY IMPLEMENTATIONS
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Cache First: serve from cache, fall back to network.
 * Used for: precached shell assets (icons, manifest).
 */
async function cacheFirst(request, cacheName, maxEntries) {
  try {
    const cache = await caches.open(cacheName);
    const cached = await cache.match(request);
    if (cached) return cached;

    const response = await fetch(request);
    const okToStore =
      cacheName === CACHE_NAMES.images
        ? isImageCacheable(response, request.url)
        : isCacheable(response, request.url);
    if (okToStore) {
      await safePut(cacheName, request, response.clone());
      if (maxEntries) trimCache(cacheName, maxEntries);
    }
    return response;
  } catch {
    // Network failed and no cache — return generic error
    return new Response("Resource unavailable offline", {
      status: 503,
      headers: { "Content-Type": "text/plain" },
    });
  }
}

/**
 * Network First: try network, fall back to cache.
 * Used for: JS/CSS chunks (hashed but may change).
 */
async function networkFirst(request, cacheName, maxEntries) {
  try {
    const response = await fetchWithTimeout(request);
    if (isCacheable(response, request.url)) {
      await safePut(cacheName, request, response.clone());
      // Trim cache size in the background
      trimCache(cacheName, maxEntries);
    }
    return response;
  } catch {
    // Network failed — try cache
    try {
      const cache = await caches.open(cacheName);
      const cached = await cache.match(request);
      if (cached) return cached;
    } catch {
      // Cache also failed
    }
    return new Response("Resource unavailable offline", {
      status: 503,
      headers: { "Content-Type": "text/plain" },
    });
  }
}

/**
 * Stale While Revalidate: return cached, update in background.
 * Used for: TMDB poster images.
 */
async function staleWhileRevalidate(request, cacheName, maxEntries) {
  const cache = await caches.open(cacheName).catch(() => null);
  const cached = cache ? await cache.match(request).catch(() => null) : null;

  const networkPromise = fetch(request)
    .then(async (response) => {
      if (cache && (cacheName !== CACHE_NAMES.images || isImageCacheable(response, request.url))) {
        await safePut(cacheName, request, response.clone());
        await trimCache(cacheName, maxEntries);
      }
      return response;
    })
    .catch(() => null);

  // Return cached immediately if we have it; otherwise await network before 503 fallback.
  return (
    cached ||
    (await networkPromise) ||
    new Response("Resource unavailable", {
      status: 503,
      headers: { "Content-Type": "text/plain" },
    })
  );
}

/**
 * Navigation handler: Network First for HTML navigation.
 * Falls back to cached "/" (app shell) so the SPA can boot.
 * Falls back to offline.html if shell also unavailable.
 *
 * CRITICAL: Never return a redirect response for navigations —
 * that would cause the browser to navigate away from the PWA scope.
 */
async function navigationHandler(request) {
  try {
    const response = await fetchWithTimeout(request);
    // Only cache successful, same-origin HTML responses (never cache /admin)
    const reqPath = new URL(request.url).pathname;
    if (
      isCacheable(response, request.url) &&
      reqPath !== "/admin" &&
      !reqPath.startsWith("/admin/")
    ) {
      await safePut(CACHE_NAMES.shell, request, response.clone());
      trimCache(CACHE_NAMES.shell, 40);
    }
    return response;
  } catch {
    // Network failed — try to serve cached page for this exact URL
    const shellCache = await caches.open(CACHE_NAMES.shell).catch(() => null);
    if (shellCache) {
      const exact = await shellCache.match(request).catch(() => null);
      if (exact) return exact;

      // Fall back to the root shell so the SPA router can handle the route
      const rootShell = await shellCache.match(new Request("/")).catch(() => null);
      if (rootShell) return rootShell;
    }

    // Last resort: return the offline fallback page
    const offlineCache = await caches.open(CACHE_NAMES.shell).catch(() => null);
    if (offlineCache) {
      const offlinePage = await offlineCache.match(new Request("/offline.html")).catch(() => null);
      if (offlinePage) return offlinePage;
    }

    // Absolute last resort: inline minimal offline page
    return new Response(
      `<!doctype html><html lang="en"><head><meta charset="utf-8">
       <title>Offline — MeowMovies</title>
       <meta name="viewport" content="width=device-width,initial-scale=1">
       <style>
         body{font-family:system-ui,sans-serif;background:#0a0a0a;color:#fff;
              display:grid;place-items:center;min-height:100vh;margin:0;padding:1rem}
         .card{text-align:center;max-width:24rem}
         h1{font-size:1.25rem;margin:0 0 .5rem}
         p{color:#9ca3af;margin:0 0 1.5rem;font-size:.9rem}
         .btn{display:inline-block;padding:.5rem 1.5rem;background:#e50914;color:#fff;
              border-radius:9999px;text-decoration:none;font-size:.875rem;cursor:pointer;border:0;font-weight:600}
         .btn:hover{background:#b80710}
       </style></head>
       <body><div class="card">
         <h1>You're offline</h1>
         <p>Check your connection and try again.</p>
         <button class="btn" onclick="location.reload()">Try again</button>
       </div></body></html>`,
      {
        status: 200,
        headers: { "Content-Type": "text/html; charset=utf-8" },
      },
    );
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// UTILITIES
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Returns true for assets that are part of the static app shell.
 * These are cached with Cache First strategy.
 */
function isShellAsset(pathname) {
  const shellPaths = new Set([
    "/manifest.json",
    "/favicon.ico",
    "/favicon-32x32.png",
    "/apple-touch-icon.png",
    "/icon-192x192.png",
    "/offline.html",
  ]);
  return shellPaths.has(pathname);
}
