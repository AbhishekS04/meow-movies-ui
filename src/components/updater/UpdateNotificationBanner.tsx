import { useState, useEffect } from "react";
import { Sparkles, Download, RefreshCw, X, ArrowUpCircle } from "lucide-react";
import { updateManager, type UpdateState } from "@/lib/updater/update-manager";
import { triggerHaptic } from "@/lib/mobile-bridge";

export function UpdateNotificationBanner() {
  const [state, setState] = useState<UpdateState>(() => updateManager.getState());
  const [dismissedOta, setDismissedOta] = useState(false);
  const [dismissedApk, setDismissedApk] = useState(false);
  const [dismissedError, setDismissedError] = useState(false);

  useEffect(() => {
    return updateManager.subscribe((newState) => {
      setState(newState);
      if (newState.status === "ota-ready") {
        setDismissedOta(false);
      }
      if (newState.status === "apk-available") {
        setDismissedApk(false);
      }
      if (newState.status === "error") {
        setDismissedError(false);
      }
    });
  }, []);

  const handleRestart = async () => {
    void triggerHaptic();
    await updateManager.applyOtaUpdate();
  };

  const handleInstallApk = async () => {
    void triggerHaptic();
    await updateManager.installApkUpdate();
  };

  if (state.status === "ota-ready" && !dismissedOta) {
    return (
      <aside
        aria-label="App update available"
        className="fixed bottom-24 left-4 right-4 z-50 mx-auto max-w-md animate-fade-in"
      >
        <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-2xl glass-liquid-strong text-white soft-shadow">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="h-8 w-8 rounded-xl bg-primary/20 grid place-items-center shrink-0 text-primary">
              <Sparkles className="h-4 w-4 animate-pulse" />
            </div>
            <div className="min-w-0">
              <p className="font-semibold text-xs leading-tight truncate">
                Update Ready (v{state.availableWebVersion || state.currentWebVersion})
              </p>
              <p className="text-[11px] text-white/60 leading-tight truncate">
                Restart app to activate latest features
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              onClick={handleRestart}
              className="px-3 py-1.5 rounded-full bg-primary hover:bg-primary/90 text-primary-foreground font-semibold text-xs shadow-md transition-all active:scale-95 cursor-pointer"
            >
              Restart
            </button>
            <button
              onClick={() => setDismissedOta(true)}
              aria-label="Dismiss update notification"
              className="h-7 w-7 grid place-items-center rounded-full hover:bg-white/10 text-white/50 hover:text-white cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>
    );
  }

  if (state.status === "ota-downloading") {
    return (
      <aside
        aria-label="Updating app in background"
        className="fixed left-1/2 -translate-x-1/2 z-50 pointer-events-none animate-fade-in"
        style={{ top: "calc(5rem + var(--safe-top))" }}
      >
        <div className="flex items-center gap-2 px-3.5 py-1.5 rounded-full glass-liquid text-white text-[11px] soft-shadow">
          <RefreshCw className="h-3 w-3 animate-spin text-primary" />
          <span>Updating MeowMovies in background…</span>
        </div>
      </aside>
    );
  }

  if ((state.status === "apk-available" || state.status === "apk-downloading") && !dismissedApk) {
    const isDownloading = state.status === "apk-downloading";

    return (
      <div className="fixed inset-0 z-50 grid place-items-center p-4 bg-black/75 backdrop-blur-md animate-fade-in">
        <div className="w-full max-w-sm rounded-3xl glass-liquid-strong p-6 text-white soft-shadow space-y-4">
          <div className="flex items-center gap-3">
            <div className="h-12 w-12 rounded-2xl bg-primary/20 text-primary grid place-items-center shrink-0">
              <ArrowUpCircle className="h-6 w-6" />
            </div>
            <div>
              <h3 className="font-bold text-base leading-snug">New Version Available</h3>
              <p className="text-xs text-white/60">
                MeowMovies v{state.availableApkVersion || "Latest"}
              </p>
            </div>
          </div>

          {state.releaseNotes && (
            <div className="rounded-xl bg-black/40 p-3 text-xs text-white/80 border border-white/10 max-h-32 overflow-y-auto">
              <p className="font-medium text-white mb-1">What&apos;s New:</p>
              <p className="leading-relaxed whitespace-pre-wrap">{state.releaseNotes}</p>
            </div>
          )}

          {isDownloading ? (
            <div className="space-y-2 py-2">
              <div className="flex justify-between text-xs text-white/70">
                <span>Downloading update...</span>
                <span>{state.downloadProgress}%</span>
              </div>
              <div className="h-2 w-full rounded-full bg-white/10 overflow-hidden">
                <div
                  className="h-full bg-primary transition-all duration-300"
                  style={{ width: `${state.downloadProgress}%` }}
                />
              </div>
            </div>
          ) : (
            <div className="flex gap-2 pt-2">
              {!state.mandatory && (
                <button
                  type="button"
                  onClick={() => setDismissedApk(true)}
                  className="flex-1 py-2.5 rounded-full border border-white/15 text-xs font-semibold hover:bg-white/5 active:scale-95 transition-all text-white/80 cursor-pointer"
                >
                  Later
                </button>
              )}
              <button
                type="button"
                onClick={handleInstallApk}
                className="flex-1 py-2.5 rounded-full bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-semibold shadow-lg shadow-primary/25 active:scale-95 transition-all flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Download className="h-4 w-4" />
                <span>Update Now</span>
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  if (state.status === "error" && state.error && !dismissedError) {
    return (
      <aside
        role="alert"
        aria-label="App update error"
        className="fixed bottom-24 left-4 right-4 z-50 mx-auto max-w-md animate-fade-in"
      >
        <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-2xl glass-liquid-strong border border-rose-500/30 text-white soft-shadow">
          <div className="min-w-0 flex-1">
            <p className="font-semibold text-xs text-rose-300 leading-tight">Update Error</p>
            <p className="text-[11px] text-white/75 leading-snug mt-0.5 break-words">
              {state.error}
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {state.availableApkUrl && (
              <button
                type="button"
                onClick={handleInstallApk}
                className="px-3 py-1.5 rounded-full bg-primary hover:bg-primary/90 text-primary-foreground font-semibold text-xs transition-all active:scale-95 cursor-pointer"
              >
                Retry
              </button>
            )}
            <button
              type="button"
              onClick={() => setDismissedError(true)}
              aria-label="Close"
              className="h-7 w-7 grid place-items-center rounded-full hover:bg-white/10 text-white/50 hover:text-white cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>
    );
  }

  return null;
}
