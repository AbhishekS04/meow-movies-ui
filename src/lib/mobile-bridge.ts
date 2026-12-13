/**
 * mobile-bridge.ts — Native Capacitor Bridge & Global Network Interceptor
 *
 * Provides:
 * 1. Global API redirection: Rewrites relative `/api/*` requests to `VITE_BACKEND_URL`
 *    when running inside native mobile.
 * 2. Android hardware back-button listener.
 * 3. Native status bar configuration (AMOLED black theme).
 * 4. Native haptic feedback triggers.
 * 5. Native share sheet integration.
 * 6. Live network connectivity status tracking.
 */

import { Capacitor, registerPlugin } from "@capacitor/core";
import type { ImpactStyle } from "@capacitor/haptics";
import { getClientBackendUrl } from "@/lib/backend";
import { toShareUrl } from "@/lib/site-url";

export interface ApkInstallerPluginInterface {
  getAppVersion(): Promise<{ versionName: string; versionCode: number; packageName: string }>;
  getSafeAreaInsets(): Promise<{ top: number; bottom: number }>;
  canInstallPackages(): Promise<{ value: boolean }>;
  openInstallPermissionSettings(): Promise<void>;
  installApk(options: {
    url: string;
    sha256?: string;
  }): Promise<{ success: boolean; filePath: string }>;
  addListener(
    eventName: "downloadProgress",
    listener: (progress: { percent: number; bytes: number; total: number }) => void,
  ): Promise<{ remove: () => void }>;
}

export const ApkInstaller = registerPlugin<ApkInstallerPluginInterface>("ApkInstaller");

async function syncNativeSafeAreaInsets(): Promise<void> {
  if (typeof document === "undefined" || !Capacitor.isNativePlatform()) return;
  try {
    const insets = await ApkInstaller.getSafeAreaInsets();
    if (Number.isFinite(insets.top) && insets.top >= 0) {
      document.documentElement.style.setProperty("--android-safe-top", `${insets.top}px`);
    }
    if (Number.isFinite(insets.bottom) && insets.bottom >= 0) {
      document.documentElement.style.setProperty("--android-safe-bottom", `${insets.bottom}px`);
    }
  } catch {
    /* fallback to CSS env() */
  }
}

export const PROD_API_BASE = getClientBackendUrl();

/** Detect if running in native mobile shell (Android or iOS) */
export const isNativePlatform = (): boolean => {
  return Capacitor.isNativePlatform();
};

/**
 * Configure global fetch interceptor.
 * If running on native device or if the origin is capacitor:// or localhost without SSR,
 * rewrite `/api/*` to target the live production Netlify server.
 */
let nativeServicesInitialized = false;

export function setupMobileApiBridge(): void {
  if (typeof window === "undefined") return;
  const backendBase = getClientBackendUrl();
  if (!backendBase) return;

  const currentFetch = window.fetch as typeof window.fetch & { __meowBridged?: boolean };
  if (currentFetch.__meowBridged) return;

  const originalFetch = window.fetch.bind(window);

  const wrappedFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    let url =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;

    // 1. Relative API paths
    if (url.startsWith("/api/")) {
      url = `${backendBase}${url}`;
    } else if (url.startsWith("/_serverFn/")) {
      url = `${backendBase}${url}`;
    }
    // 2. Localhost or Capacitor origin paths (e.g. from window.location.origin in native shell)
    else if (
      /^(https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?|capacitor:\/\/localhost)\/(api|_serverFn)\//.test(
        url,
      )
    ) {
      url = url.replace(
        /^(https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?|capacitor:\/\/localhost)\/(api|_serverFn)\//,
        `${backendBase}/$4/`,
      );
    }
    // 3. Direct TMDB calls routed through backend proxy
    else if (url.startsWith("https://api.themoviedb.org/3/")) {
      url = url.replace("https://api.themoviedb.org/3/", `${backendBase}/api/tmdb/`);
    }

    try {
      const hasCallerSignal =
        Boolean(init?.signal) ||
        (typeof Request !== "undefined" && input instanceof Request && Boolean(input.signal));
      const effectiveInit: RequestInit | undefined =
        !hasCallerSignal &&
        typeof AbortSignal !== "undefined" &&
        typeof AbortSignal.timeout === "function"
          ? { ...init, signal: AbortSignal.timeout(30_000) }
          : init;

      if (typeof input === "string" || input instanceof URL) {
        return await originalFetch(url, effectiveInit);
      } else {
        // Clone Request safely if body wasn't already disturbed, preserving method/headers/signal
        const cloned = input.bodyUsed ? input : input.clone();
        const newReq = new Request(url, cloned);
        return await originalFetch(newReq, effectiveInit);
      }
    } catch (err) {
      // In offline scenario, propagate error for local catalog fallback
      console.warn(`[MobileBridge] Fetch failed for ${url}:`, err);
      throw err;
    }
  };

  (wrappedFetch as typeof wrappedFetch & { __meowBridged?: boolean }).__meowBridged = true;
  window.fetch = wrappedFetch;
  if (typeof globalThis !== "undefined") {
    globalThis.fetch = wrappedFetch;
  }
}

/**
 * Initialize native device capabilities (StatusBar, Back Button, Network).
 */
export async function initNativeMobileServices(router?: {
  history: { back: () => void; location: { pathname: string } };
}): Promise<void> {
  if (!isNativePlatform() || nativeServicesInitialized) return;
  nativeServicesInitialized = true;

  try {
    // 1. Status Bar Setup — light icons over dark hero backdrop + exact WindowInsets sync
    const { StatusBar, Style } = await import("@capacitor/status-bar");
    await StatusBar.setStyle({ style: Style.Dark });
    await StatusBar.setBackgroundColor({ color: "#00000000" });
    await StatusBar.setOverlaysWebView({ overlay: true });
  } catch (err) {
    console.warn("[MobileBridge] StatusBar setup skipped:", err);
  }

  void syncNativeSafeAreaInsets();
  let resizeTimer: ReturnType<typeof setTimeout> | null = null;
  window.addEventListener("resize", () => {
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      void syncNativeSafeAreaInsets();
    }, 100);
  });

  try {
    // 2. Hardware Back Button Handling
    const { App } = await import("@capacitor/app");
    await App.addListener("backButton", ({ canGoBack }) => {
      // Check if any modal or video player fullscreen is active
      const fsElement =
        document.fullscreenElement ||
        (document as unknown as { webkitFullscreenElement?: Element }).webkitFullscreenElement;
      if (fsElement) {
        if (document.exitFullscreen) {
          void document.exitFullscreen();
        } else if (
          (document as unknown as { webkitExitFullscreen?: () => Promise<void> })
            .webkitExitFullscreen
        ) {
          void (
            document as unknown as { webkitExitFullscreen: () => Promise<void> }
          ).webkitExitFullscreen();
        }
        return;
      }

      // Helper to verify an element is actually visible on screen
      const isOnScreen = (el: Element | null): el is HTMLElement => {
        if (!el) return false;
        const r = el.getBoundingClientRect();
        return (
          r.width > 0 &&
          r.height > 0 &&
          r.right > 0 &&
          r.left < window.innerWidth &&
          r.bottom > 0 &&
          r.top < window.innerHeight
        );
      };

      // Check if download modal/dialog is open
      const closeDownloadBtn = document.querySelector("button[aria-label='Close download panel']");
      if (isOnScreen(closeDownloadBtn)) {
        closeDownloadBtn.click();
        return;
      }

      // Check if server dropdown backdrop in player is open
      const serverBackdrop = document.querySelector("[data-player-backdrop='true']");
      if (serverBackdrop) {
        (serverBackdrop as HTMLElement).click();
        return;
      }

      // Check if any generic modal or dialog is open
      const genericCloseBtn = document.querySelector(
        "[data-dialog-close], [role='dialog'] button[aria-label='Close']",
      );
      if (isOnScreen(genericCloseBtn)) {
        genericCloseBtn.click();
        return;
      }

      // Check if sidebar mobile drawer is open. Off-canvas panels keep a
      // non-null offsetParent, so verify the close button is actually on screen.
      const closeBtn = document.querySelector("aside button[aria-label='Close menu']");
      if (isOnScreen(closeBtn)) {
        closeBtn.click();
        return;
      }

      // Check if search bar on mobile is expanded
      const closeSearchBtn = document.querySelector("button[aria-label='Close search']");
      if (isOnScreen(closeSearchBtn)) {
        closeSearchBtn.click();
        return;
      }

      // Navigate back in history if possible
      if (router && router.history.location.pathname !== "/") {
        if (canGoBack) {
          router.history.back();
        } else {
          window.location.hash = "#/";
        }
      } else if (canGoBack) {
        if (router) {
          router.history.back();
        } else {
          window.history.back();
        }
      } else {
        void App.exitApp();
      }
    });
  } catch (err) {
    console.warn("[MobileBridge] Back button listener skipped:", err);
  }

  try {
    // 3. Network listener
    const { Network } = await import("@capacitor/network");
    await Network.addListener("networkStatusChange", (status) => {
      console.log("[MobileBridge] Network connection:", status.connected, status.connectionType);
      window.dispatchEvent(new CustomEvent("meow:network-status", { detail: status }));
    });
  } catch (err) {
    console.warn("[MobileBridge] Network listener skipped:", err);
  }
}

/**
 * Trigger subtle tactile haptic vibration.
 */
export async function triggerHaptic(style: ImpactStyle = "LIGHT" as ImpactStyle): Promise<void> {
  if (!isNativePlatform()) return;
  try {
    const { Haptics } = await import("@capacitor/haptics");
    await Haptics.impact({ style });
  } catch {
    /* haptics unavailable */
  }
}

/**
 * Native Share Sheet helper.
 */
export async function shareMovie(title: string, overview: string, url: string): Promise<boolean> {
  const shareUrl = toShareUrl(url);
  try {
    if (isNativePlatform()) {
      const { Share } = await import("@capacitor/share");
      const can = await Share.canShare();
      if (can.value) {
        await Share.share({
          title,
          text: `Check out ${title} on MeowMovies! ${overview.slice(0, 100)}...`,
          url: shareUrl,
          dialogTitle: `Share ${title}`,
        });
        return true;
      }
    }

    if (navigator.share) {
      await navigator.share({
        title,
        text: `Check out ${title} on MeowMovies!`,
        url: shareUrl,
      });
      return true;
    }
  } catch (err) {
    // User cancelled share
  }
  return false;
}
