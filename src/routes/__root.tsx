import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  HeadContent,
  Scripts,
} from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";
import { Capacitor } from "@capacitor/core";

import appCss from "../styles.css?url";
import { reportLovableError } from "../lib/lovable-error-reporting";
import { AppShell } from "@/components/layout/AppShell";
import { CatalogHydrator } from "@/components/CatalogHydrator";
import { CatalogReloader } from "@/lib/catalog-reloader";
import { AmeThemeProvider } from "@/lib/ame-theme";
import { AnalyticsTracker } from "@/components/AnalyticsTracker";
import { ToastProvider, AnchoredToastProvider } from "@/components/ui/toast";
import {
  getPublicPlayerOrigin,
  getServerBackendUrl,
  resolveApiUrl,
  setRuntimePlayerOrigin,
} from "@/lib/backend";
import type { PreloadData } from "@/data/movies";
import { fallbackCatalogLoad, loadCatalog } from "@/lib/load-catalog";

function NotFoundComponent() {
  return (
    <div className="flex min-h-[75dvh] items-center justify-center px-4">
      <div className="max-w-md w-full rounded-3xl glass-liquid p-8 text-center">
        <p className="ame-kicker mb-2">Error 404</p>
        <h1 className="text-7xl font-bold text-gradient ame-display">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-white">Lost in the credits</h2>
        <p className="mt-2 text-sm text-white/65">
          We couldn&apos;t find that scene. Let&apos;s get you back to the cinema lobby.
        </p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-full bg-white px-6 py-2.5 text-sm font-semibold text-black hover:bg-white/90 transition active:scale-95"
          >
            Back to Home
          </Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: { error: Error; reset: () => void }) {
  console.error(error);
  const router = useRouter();
  useEffect(() => {
    reportLovableError(error, { boundary: "tanstack_root_error_component" });
  }, [error]);

  return (
    <div className="flex min-h-[75dvh] items-center justify-center px-4">
      <div className="max-w-md w-full rounded-3xl glass-liquid p-8 text-center">
        <p className="ame-kicker mb-2 text-rose-300">Playback Interrupted</p>
        <h1 className="text-xl font-semibold tracking-tight text-white">
          This page didn&apos;t load
        </h1>
        <p className="mt-2 text-sm text-white/65">
          Something went wrong on our end. You can try refreshing or head back home.
        </p>
        {error.message ? (
          <p className="mt-3 text-xs text-white/50 font-mono break-all max-w-sm mx-auto">
            {error.message}
          </p>
        ) : null}
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="inline-flex items-center justify-center rounded-full bg-primary px-5 py-2 text-sm font-semibold text-primary-foreground cursor-pointer"
          >
            Try again
          </button>
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-full glass-pill px-5 py-2 text-sm font-medium text-white"
          >
            Go home
          </Link>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  loader: async (): Promise<{
    catalog: PreloadData;
    catalogError: string | null;
    isDemo: boolean;
    playerOrigin: string;
  }> => {
    const playerOrigin = getPublicPlayerOrigin() || getServerBackendUrl();
    try {
      const data = await loadCatalog();
      return { ...data, playerOrigin };
    } catch (err) {
      console.error("[meowmovies] catalog loader failed", err);
      return { ...fallbackCatalogLoad(), playerOrigin };
    }
  },
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover" },
      { name: "theme-color", content: "#000000" },
      { title: "MeowMovies — Premium Movie Streaming" },
      {
        name: "description",
        content: "Stream cinematic stories. Movies, originals and shows curated for the night.",
      },
      // PWA / Add to Home Screen
      { name: "application-name", content: "MeowMovies" },
      { name: "apple-mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-status-bar-style", content: "black-translucent" },
      { name: "apple-mobile-web-app-title", content: "MeowMovies" },
      { name: "mobile-web-app-capable", content: "yes" },
      { name: "msapplication-TileColor", content: "#000000" },
      { name: "msapplication-TileImage", content: "/icon-192x192.png" },
      // OG / Twitter
      { property: "og:title", content: "MeowMovies — Premium Movie Streaming" },
      {
        property: "og:description",
        content: "Stream cinematic stories. Movies, originals and shows curated for the night.",
      },
      { property: "og:type", content: "website" },
      { property: "og:image", content: "/og-image.png" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: "MeowMovies — Premium Movie Streaming" },
      {
        name: "twitter:description",
        content: "Stream cinematic stories. Movies, originals and shows curated for the night.",
      },
      { name: "twitter:image", content: "/og-image.png" },
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "manifest", href: "/manifest.json" },
      { rel: "icon", type: "image/x-icon", href: "/favicon.ico" },
      { rel: "icon", type: "image/png", sizes: "32x32", href: "/favicon-32x32.png" },
      { rel: "icon", type: "image/png", sizes: "16x16", href: "/favicon-16x16.png" },
      { rel: "apple-touch-icon", sizes: "180x180", href: "/apple-touch-icon.png" },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  // In the static mobile SPA (index.mobile.html + main.mobile.tsx), React mounts
  // into #root inside an existing <html>/<body> document. Rendering <html>/<body>
  // inside #root attaches React 19 HostSingleton fibers to documentElement/body
  // outside #root, causing an infinite loop in React's event ancestor walk.
  if (typeof document !== "undefined" && document.getElementById("root")) {
    return <>{children}</>;
  }

  return (
    <html lang="en" className="dark" suppressHydrationWarning>
      <head>
        <HeadContent />
        {/* Preconnect to critical image CDN only */}
        <link rel="preconnect" href="https://image.tmdb.org" crossOrigin="" />
        <link rel="dns-prefetch" href="https://image.tmdb.org" />
        {/* React 19 rejects string event handlers (error #231), so load the
            font stylesheet normally instead of the media="print" onload trick. */}
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=Plus+Jakarta+Sans:wght@600;700;800&display=swap"
        />
      </head>
      <body className="bg-background text-foreground" suppressHydrationWarning>
        {children}
        <Scripts />
        {/* PWA Service Worker — hardened registration */}
        <script
          dangerouslySetInnerHTML={{
            __html: `
(function() {
  'use strict';

  if (!('serviceWorker' in navigator)) return;

  // Native Capacitor shells serve the bundle from localhost and update through
  // the app store; a service worker there only risks stale assets.
  if (window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform()) return;

  // ── CRITICAL: Do NOT register a SW on the Vercel origin. ──────────────────
  // meowmovies.vercel.app now serves only a 307 redirect to Netlify.
  // Registering a SW here would intercept the redirect and trap users.
  var hostname = window.location.hostname;
  if (
    hostname.endsWith('.vercel.app') ||
    hostname === 'meowmovies.vercel.app'
  ) {
    // On Vercel origin: unregister any existing SW and clear its caches
    // so the redirect can take full effect.
    navigator.serviceWorker.getRegistrations().then(function(regs) {
      regs.forEach(function(reg) { reg.unregister(); });
    });
    if (window.caches) {
      caches.keys().then(function(keys) {
        keys.forEach(function(k) { caches.delete(k); });
      });
    }
    return;
  }

  // ── Clean up any stale caches left over from an old Vercel SW install ─────
  // When a user first arrives on Netlify after having the old Vercel PWA,
  // old caches with wrong chunk hashes may linger. Delete legacy cache names.
  if (window.caches) {
    caches.keys().then(function(keys) {
      keys.forEach(function(k) {
        if (k === 'meowstream-v1' || k === 'meowstream-v2') {
          caches.delete(k);
        }
      });
    });
  }

  // ── Auto-reload on Vite chunk fetch failures (new deployment) ────────────
  window.addEventListener('vite:preloadError', function(event) {
    console.warn('[MeowMovies] Dynamic chunk preload failed, reloading for new deployment...', event);
    window.location.reload();
  });

  // ── Register the service worker ───────────────────────────────────────────
  window.addEventListener('load', function() {
    navigator.serviceWorker.register('/sw.js', { scope: '/' })
      .then(function(reg) {

        function notifyUpdate() {
          window.dispatchEvent(new CustomEvent('sw-update-available', {
            detail: { registration: reg }
          }));
        }

        // ── Handle updates: already waiting or currently installing ────────
        if (reg.waiting && navigator.serviceWorker.controller) {
          notifyUpdate();
        }

        reg.addEventListener('updatefound', function() {
          var newWorker = reg.installing;
          if (!newWorker) return;

          newWorker.addEventListener('statechange', function() {
            if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
              notifyUpdate();
            }
          });
        });

        // ── Reload only when an updated SW activates over an existing controller ──
        var hadController = Boolean(navigator.serviceWorker.controller);
        navigator.serviceWorker.addEventListener('message', function(event) {
          if (event.data && event.data.type === 'SW_ACTIVATED' && hadController) {
            if (!sessionStorage.getItem('sw-reload-done')) {
              sessionStorage.setItem('sw-reload-done', '1');
              window.location.reload();
            }
          }
        });

        navigator.serviceWorker.addEventListener('controllerchange', function() {
          if (hadController && !sessionStorage.getItem('sw-reload-done')) {
            sessionStorage.setItem('sw-reload-done', '1');
          }
        });

      })
      .catch(function(err) {
        if (typeof console !== 'undefined' && console.warn) {
          console.warn('[MeowMovies] SW registration failed:', err);
        }
      });
  });

  // ── Utility: expose helper for app code to trigger SW update ──────────────
  window.__meowUpdateSW = function() {
    navigator.serviceWorker.ready.then(function(reg) {
      if (reg.waiting) {
        reg.waiting.postMessage({ type: 'SKIP_WAITING' });
      } else {
        window.location.reload();
      }
    });
  };
})();
            `,
          }}
        />
      </body>
    </html>
  );
}

function LambdaKeepAlive() {
  useEffect(() => {
    // Skip background keep-alive pings on native mobile to save battery & radio
    if (Capacitor.isNativePlatform()) return;

    const ping = () => {
      if (typeof document !== "undefined" && document.visibilityState === "visible") {
        const pingUrl = resolveApiUrl("/api/ping") || "/api/ping";
        fetch(pingUrl, { cache: "no-store", priority: "low" } as RequestInit).catch(() => {});
      }
    };

    // First ping at 2 minutes (not 45s) — enough time for the lambda to warm
    const initialTimer = setTimeout(ping, 2 * 60_000);
    // Subsequent pings every 5 minutes (not 4min) to reduce server load
    const interval = setInterval(ping, 5 * 60_000);

    return () => {
      clearTimeout(initialTimer);
      clearInterval(interval);
    };
  }, []);

  return null;
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  const { catalog, isDemo, playerOrigin } = Route.useLoaderData();

  if (playerOrigin) {
    setRuntimePlayerOrigin(playerOrigin);
  }
  useEffect(() => {
    if (playerOrigin) setRuntimePlayerOrigin(playerOrigin);
  }, [playerOrigin]);

  return (
    <QueryClientProvider client={queryClient}>
      <AmeThemeProvider>
        <ToastProvider position="bottom-right">
          <AnchoredToastProvider>
            <CatalogHydrator catalog={catalog} />
            <CatalogReloader isDemo={isDemo} />
            <LambdaKeepAlive />
            <AnalyticsTracker />
            <AppShell>
              <Outlet />
            </AppShell>
          </AnchoredToastProvider>
        </ToastProvider>
      </AmeThemeProvider>
    </QueryClientProvider>
  );
}
