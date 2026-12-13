import { useEffect, useRef, useState, useCallback } from "react";
import { useRouter } from "@tanstack/react-router";
import { Capacitor } from "@capacitor/core";
import { loadCatalog } from "@/lib/load-catalog";

/** Helper to check if the device currently has network connectivity. */
export async function isInternetConnected(): Promise<boolean> {
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return false;
  }
  if (Capacitor.isNativePlatform()) {
    try {
      const { Network } = await import("@capacitor/network");
      const status = await Network.getStatus();
      return status.connected;
    } catch {
      // Fallback to navigator.onLine if Capacitor plugin call fails
      return typeof navigator !== "undefined" ? navigator.onLine : true;
    }
  }
  return typeof navigator !== "undefined" ? navigator.onLine : true;
}

let activeReloadPromise: Promise<boolean> | null = null;

/**
 * Attempts to force-reload the catalog from live online sources (TMDB / backend).
 * If successful, invalidates router loaders to convert the UI to the online catalog.
 */
export async function reloadCatalogToOnline(router?: {
  invalidate: () => Promise<void> | void;
}): Promise<boolean> {
  if (activeReloadPromise) return activeReloadPromise;

  activeReloadPromise = (async () => {
    try {
      const result = await loadCatalog(true);

      if (!result.isDemo && result.catalog.movies.length > 0) {
        if (router) {
          await router.invalidate();
        }
        return true;
      }
      return false;
    } catch (err) {
      console.warn("[CatalogReloader] Online catalog fetch failed:", err);
      return false;
    } finally {
      activeReloadPromise = null;
    }
  })();

  return activeReloadPromise;
}

export type CatalogReloaderOptions = {
  isDemo: boolean;
  router?: { invalidate: () => Promise<void> | void };
  intervalMs?: number;
};

/**
 * Hook that keeps checking for internet when in offline catalog mode (`isDemo: true`),
 * reloading every 5 seconds until the online catalog is successfully retrieved.
 */
export function useCatalogReloader({ isDemo, router, intervalMs = 5000 }: CatalogReloaderOptions) {
  const [isReloading, setIsReloading] = useState(false);
  const routerRef = useRef(router);
  routerRef.current = router;

  const triggerReload = useCallback(async (): Promise<boolean> => {
    setIsReloading(true);
    try {
      const online = await isInternetConnected();
      if (!online) {
        return false;
      }
      return await reloadCatalogToOnline(routerRef.current);
    } finally {
      setIsReloading(false);
    }
  }, []);

  useEffect(() => {
    // If we're already on the online catalog, no need to poll
    if (!isDemo) return;

    let inFlight = false;
    let timerId: ReturnType<typeof setTimeout> | null = null;
    let cancelled = false;

    const runCheck = async () => {
      // Prevent any overlapping executions or background battery drain
      if (cancelled || inFlight) return;
      if (typeof document !== "undefined" && document.hidden) return;
      inFlight = true;

      let completed = false;
      try {
        const online = await isInternetConnected();
        if (online && !cancelled) {
          setIsReloading(true);
          const success = await reloadCatalogToOnline(routerRef.current);
          if (cancelled) return;
          if (success) {
            completed = true;
            // Successfully converted to online catalog! Loop completes.
            return;
          }
        }
      } catch (err) {
        console.warn("[CatalogReloader] Online check failed:", err);
      } finally {
        inFlight = false;
        if (!cancelled) {
          setIsReloading(false);
          if (!completed) {
            // Strictly non-overlapping: schedule next check 5s after previous completes
            timerId = setTimeout(() => void runCheck(), intervalMs);
          }
        }
      }
    };

    // 1. Start checking constantly every 5 seconds until online
    timerId = setTimeout(() => void runCheck(), intervalMs);

    // 2. Immediate check when network connection comes back online or app returns to foreground
    const handleNetworkConnected = () => {
      if (inFlight || cancelled) return;
      if (typeof document !== "undefined" && document.hidden) return;
      if (timerId) clearTimeout(timerId);
      void runCheck();
    };

    const handleVisibilityChange = () => {
      if (!document.hidden) {
        handleNetworkConnected();
      }
    };

    window.addEventListener("online", handleNetworkConnected);
    window.addEventListener("meow:network-status", handleNetworkConnected);
    document.addEventListener("visibilitychange", handleVisibilityChange);

    let networkListenerHandle: { remove: () => void } | null = null;
    if (Capacitor.isNativePlatform()) {
      void import("@capacitor/network")
        .then(({ Network }) =>
          Network.addListener("networkStatusChange", (status) => {
            if (status.connected) {
              handleNetworkConnected();
            }
          }),
        )
        .then((handle) => {
          if (cancelled) {
            void handle.remove();
          } else {
            networkListenerHandle = handle;
          }
        })
        .catch(() => {});
    }

    return () => {
      cancelled = true;
      if (timerId) clearTimeout(timerId);
      window.removeEventListener("online", handleNetworkConnected);
      window.removeEventListener("meow:network-status", handleNetworkConnected);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      if (networkListenerHandle) {
        networkListenerHandle.remove();
      }
    };
  }, [isDemo, intervalMs]);

  return { isReloading, triggerReload };
}

/**
 * Headless component mounted in root to keep the offline catalog reloader running app-wide.
 */
export function CatalogReloader({ isDemo }: { isDemo: boolean }) {
  const router = useRouter();
  useCatalogReloader({ isDemo, router });
  return null;
}
