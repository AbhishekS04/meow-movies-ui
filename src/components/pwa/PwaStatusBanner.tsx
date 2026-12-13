import { useEffect, useState } from "react";
import { WifiOff, Wifi, Sparkles, RefreshCw, X, Download } from "lucide-react";
import { usePwaInstall } from "@/hooks/usePwaInstall";

declare global {
  interface Window {
    __meowUpdateSW?: () => void;
  }
}

export function PwaStatusBanner() {
  const [isOffline, setIsOffline] = useState(false);
  const [justCameOnline, setJustCameOnline] = useState(false);
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [showInstallBanner, setShowInstallBanner] = useState(false);
  const { canInstall, install } = usePwaInstall();

  useEffect(() => {
    if (typeof window === "undefined") return;

    setIsOffline(!navigator.onLine);

    const handleOnline = () => {
      setIsOffline(false);
      setJustCameOnline(true);
      if (onlineTimer) clearTimeout(onlineTimer);
      onlineTimer = setTimeout(() => {
        setJustCameOnline(false);
        onlineTimer = null;
      }, 3500);
    };

    let onlineTimer: ReturnType<typeof setTimeout> | null = null;

    const handleOffline = () => {
      if (onlineTimer) {
        clearTimeout(onlineTimer);
        onlineTimer = null;
      }
      setIsOffline(true);
      setJustCameOnline(false);
    };

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    return () => {
      if (onlineTimer) clearTimeout(onlineTimer);
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;

    const handleUpdate = () => {
      setUpdateAvailable(true);
    };

    window.addEventListener("sw-update-available", handleUpdate);
    return () => window.removeEventListener("sw-update-available", handleUpdate);
  }, []);

  useEffect(() => {
    if (canInstall) {
      const dismissed = sessionStorage.getItem("meow-install-dismissed");
      if (!dismissed) {
        setShowInstallBanner(true);
      }
    } else {
      setShowInstallBanner(false);
    }
  }, [canInstall]);

  const handleUpdateClick = () => {
    setUpdating(true);
    if (typeof window !== "undefined" && window.__meowUpdateSW) {
      window.__meowUpdateSW();
    } else {
      window.location.reload();
    }
  };

  const handleDismissInstall = () => {
    setShowInstallBanner(false);
    if (typeof sessionStorage !== "undefined") {
      sessionStorage.setItem("meow-install-dismissed", "1");
    }
  };

  const handleInstallClick = async () => {
    const success = await install();
    if (success) {
      setShowInstallBanner(false);
    }
  };

  return (
    <div
      className="fixed z-50 pointer-events-none inset-x-0 flex flex-col items-center gap-2 px-4 transition-all duration-300"
      style={{ top: "calc(4.75rem + var(--safe-top))" }}
    >
      {isOffline && (
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-auto flex items-center gap-2 px-4 py-2 rounded-full glass-liquid-strong border border-amber-500/35 text-amber-300 text-xs font-semibold soft-shadow animate-fade-in"
        >
          <WifiOff className="h-4 w-4 shrink-0 animate-pulse" />
          <span>You&apos;re offline — playing from cached catalog</span>
        </div>
      )}

      {!isOffline && justCameOnline && (
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-auto flex items-center gap-2 px-4 py-2 rounded-full glass-liquid-strong border border-emerald-500/35 text-emerald-300 text-xs font-semibold soft-shadow animate-fade-in"
        >
          <Wifi className="h-4 w-4 shrink-0" />
          <span>Back online — full library connected</span>
        </div>
      )}

      {updateAvailable && (
        <div
          role="alert"
          className="pointer-events-auto flex items-center gap-3 px-4 py-2 rounded-full glass-liquid-strong text-white text-xs font-medium soft-shadow animate-slide-up"
        >
          <div className="flex items-center gap-2 min-w-0">
            <span className="h-2 w-2 rounded-full bg-primary animate-ping shrink-0" />
            <Sparkles className="h-4 w-4 text-primary shrink-0" />
            <span className="font-semibold text-white/95 truncate">New version available</span>
          </div>
          <button
            onClick={handleUpdateClick}
            disabled={updating}
            className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-primary hover:bg-primary/90 text-primary-foreground font-bold text-xs tracking-tight shadow-md transition-all active:scale-95 disabled:opacity-60 cursor-pointer"
          >
            <RefreshCw className={`h-3 w-3 ${updating ? "animate-spin" : ""}`} />
            <span>{updating ? "Updating…" : "Update Now"}</span>
          </button>
        </div>
      )}

      {showInstallBanner && !updateAvailable && !isOffline && (
        <div
          role="region"
          aria-label="Install app"
          className="pointer-events-auto flex items-center justify-between gap-3 px-4 py-2.5 rounded-2xl glass-liquid-strong text-white text-xs soft-shadow max-w-sm w-full animate-fade-in"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src="/icon-192x192.png"
              alt=""
              width={28}
              height={28}
              className="h-7 w-7 rounded-lg object-cover shrink-0 ring-1 ring-white/15"
            />
            <div className="min-w-0">
              <p className="font-semibold text-white text-[11px] leading-tight truncate">
                Install MeowMovies
              </p>
              <p className="text-[10px] text-white/60 leading-tight truncate">
                Standalone macOS-style window & offline mode
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              onClick={handleInstallClick}
              className="flex items-center gap-1 px-3 py-1 rounded-full bg-white text-black font-bold text-[11px] hover:bg-white/90 transition-all active:scale-95 cursor-pointer"
            >
              <Download className="h-3 w-3" />
              <span>Install</span>
            </button>
            <button
              onClick={handleDismissInstall}
              aria-label="Dismiss install prompt"
              className="h-6 w-6 grid place-items-center rounded-full text-white/50 hover:text-white transition-colors cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
