/**
 * update-manager.ts — Complete & Bulletproof Mobile Update Manager
 *
 * Handles:
 * 1. OTA Live Updates (silent background web bundle downloads + atomic swap + automatic rollback).
 * 2. In-App APK Updates (native package installer invocation with progress tracking).
 * 3. Self-hosted update manifest fetching from `/api/app-update`.
 * 4. Safe offline/error fallbacks so update checks never block app startup or playback.
 */

import { CapacitorUpdater } from "@capgo/capacitor-updater";
import { App } from "@capacitor/app";
import { ApkInstaller, isNativePlatform, PROD_API_BASE } from "@/lib/mobile-bridge";
import { isValidPublicHttpUrl } from "@/lib/url-safety";

export interface AppUpdateManifest {
  webVersion: string;
  webBundleUrl: string;
  webBundleHash?: string;
  apkVersion: string;
  apkVersionCode: number;
  apkUrl: string;
  apkSha256?: string;
  releaseNotes?: string;
  publishedAt?: string;
  minApkVersionCode?: number;
  /** When true, holds/pauses rollout so clients stay on their current build. */
  hold?: boolean;
  /** When true, hides the "Later" button on native APK update prompts. */
  mandatory?: boolean;
}

export type UpdateStatus =
  | "idle"
  | "checking"
  | "up-to-date"
  | "ota-available"
  | "ota-downloading"
  | "ota-ready"
  | "apk-available"
  | "apk-downloading"
  | "error";

export interface UpdateState {
  status: UpdateStatus;
  currentWebVersion: string;
  currentApkVersion: string;
  currentApkVersionCode: number;
  availableWebVersion?: string;
  availableApkVersion?: string;
  availableApkVersionCode?: number;
  availableApkUrl?: string;
  availableApkSha256?: string;
  mandatory?: boolean;
  held?: boolean;
  releaseNotes?: string;
  downloadProgress: number; // 0 - 100
  error?: string;
}

/** Validate untrusted remote update manifest JSON before trusting its fields. */
export function parseAppUpdateManifest(raw: unknown): AppUpdateManifest | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.webVersion !== "string" || !obj.webVersion.trim()) return null;
  if (typeof obj.webBundleUrl !== "string" || !obj.webBundleUrl.trim()) return null;
  if (typeof obj.apkVersion !== "string" || !obj.apkVersion.trim()) return null;
  if (
    typeof obj.apkVersionCode !== "number" ||
    !Number.isFinite(obj.apkVersionCode) ||
    obj.apkVersionCode < 1
  ) {
    return null;
  }
  if (typeof obj.apkUrl !== "string" || !obj.apkUrl.trim()) return null;
  if (
    obj.minApkVersionCode !== undefined &&
    (typeof obj.minApkVersionCode !== "number" || !Number.isFinite(obj.minApkVersionCode))
  ) {
    return null;
  }
  if (obj.apkSha256 !== undefined) {
    if (typeof obj.apkSha256 !== "string") return null;
    const trimmedSha = obj.apkSha256.trim();
    if (trimmedSha && !/^[0-9a-fA-F]{64}$/.test(trimmedSha)) return null;
  }
  if (obj.webBundleHash !== undefined) {
    if (typeof obj.webBundleHash !== "string") return null;
    const trimmedHash = obj.webBundleHash.trim();
    if (trimmedHash && !/^[0-9a-fA-F]{64}$/.test(trimmedHash)) return null;
  }

  return {
    webVersion: obj.webVersion.trim(),
    webBundleUrl: obj.webBundleUrl.trim(),
    webBundleHash: typeof obj.webBundleHash === "string" ? obj.webBundleHash.trim() : undefined,
    apkVersion: obj.apkVersion.trim(),
    apkVersionCode: obj.apkVersionCode,
    apkUrl: obj.apkUrl.trim(),
    apkSha256: typeof obj.apkSha256 === "string" ? obj.apkSha256.trim() : undefined,
    releaseNotes: typeof obj.releaseNotes === "string" ? obj.releaseNotes : undefined,
    publishedAt: typeof obj.publishedAt === "string" ? obj.publishedAt : undefined,
    minApkVersionCode:
      typeof obj.minApkVersionCode === "number" ? obj.minApkVersionCode : undefined,
    hold: Boolean(obj.hold),
    mandatory: Boolean(obj.mandatory),
  };
}

/** Resolve relative or HTTPS update URLs; rejects cleartext HTTP, private hosts, and unsafe schemes. */
export function resolveSafeUpdateUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("https://")) {
    if (!isValidPublicHttpUrl(trimmed, { requireHttps: true, maxLength: 1024 })) return null;
    try {
      return new URL(trimmed).toString();
    } catch {
      return null;
    }
  }
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) {
    return `${PROD_API_BASE}${trimmed}`;
  }
  return null;
}

const STORAGE_KEY_WEB_VERSION = "meowmovies:installed_web_version";
const STORAGE_KEY_APK_CODE = "meowmovies:installed_apk_code";
export const BUILTIN_WEB_VERSION =
  (typeof import.meta !== "undefined" && import.meta.env?.VITE_APP_WEB_VERSION) || "1.0.0";
export const DEFAULT_WEB_VERSION = BUILTIN_WEB_VERSION;
export const DEFAULT_APK_VERSION = "1.0.0";
export const DEFAULT_APK_CODE = 1;

/** Returns true iff `remote` is strictly newer than `current` (major.minor.patch). */
export function isNewerVersion(current: string, remote: string): boolean {
  const cleanRemote = remote.trim();
  const cleanCurrent = current.trim();
  if (!cleanRemote || cleanRemote === cleanCurrent) return false;
  const parse = (v: string) =>
    v
      .replace(/^v/i, "")
      .split("-")[0]
      .split(".")
      .map((n) => {
        const parsed = Number.parseInt(n, 10);
        return Number.isFinite(parsed) ? parsed : 0;
      });
  const c = parse(cleanCurrent);
  const r = parse(cleanRemote);
  const len = Math.max(3, c.length, r.length);
  for (let i = 0; i < len; i++) {
    const cVal = c[i] ?? 0;
    const rVal = r[i] ?? 0;
    if (rVal > cVal) return true;
    if (rVal < cVal) return false;
  }
  return false;
}

/** Pure helper used by UpdateManager & unit tests to evaluate a remote manifest. */
export function evaluateManifest(
  manifest: AppUpdateManifest,
  currentWebVersion: string,
  currentApkVersionCode: number,
  isNative: boolean,
): "held" | "apk" | "ota" | "up-to-date" {
  if (manifest.hold) return "held";
  const requiresMinApk =
    typeof manifest.minApkVersionCode === "number" &&
    currentApkVersionCode < manifest.minApkVersionCode;
  const hasNewerApk =
    typeof manifest.apkVersionCode === "number" && manifest.apkVersionCode > currentApkVersionCode;
  if (requiresMinApk || hasNewerApk) return "apk";
  if (isNative && manifest.webVersion && isNewerVersion(currentWebVersion, manifest.webVersion)) {
    return "ota";
  }
  return "up-to-date";
}

class UpdateManager {
  private state: UpdateState = {
    status: "idle",
    currentWebVersion: DEFAULT_WEB_VERSION,
    currentApkVersion: DEFAULT_APK_VERSION,
    currentApkVersionCode: DEFAULT_APK_CODE,
    downloadProgress: 0,
  };

  private listeners = new Set<(state: UpdateState) => void>();
  private initialized = false;
  private checkPromise: Promise<UpdateState> | null = null;
  private lastCheckAt = 0;
  private otaDownloading = false;
  private apkDownloading = false;

  constructor() {
    if (typeof window !== "undefined") {
      try {
        const savedWebVer = localStorage.getItem(STORAGE_KEY_WEB_VERSION);
        if (savedWebVer && isNewerVersion(BUILTIN_WEB_VERSION, savedWebVer)) {
          this.state.currentWebVersion = savedWebVer;
        } else {
          this.state.currentWebVersion = BUILTIN_WEB_VERSION;
        }
      } catch {
        /* ignore private mode / storage error */
      }
    }
  }

  public getState(): UpdateState {
    return { ...this.state };
  }

  public subscribe(listener: (state: UpdateState) => void): () => void {
    this.listeners.add(listener);
    listener(this.getState());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private updateState(partial: Partial<UpdateState>): void {
    this.state = { ...this.state, ...partial };
    for (const listener of this.listeners) {
      listener(this.getState());
    }
  }

  /**
   * Initialize native update subsystems on app start.
   * Call `notifyAppReady()` to confirm this bundle loaded cleanly.
   */
  public async initialize(): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;

    if (isNativePlatform()) {
      try {
        // Retrieve real native APK version info
        const nativeInfo = await ApkInstaller.getAppVersion();
        const nativeCode = Number(nativeInfo.versionCode) || DEFAULT_APK_CODE;
        let currentWeb = this.state.currentWebVersion;

        if (typeof window !== "undefined") {
          try {
            const savedApkCode = localStorage.getItem(STORAGE_KEY_APK_CODE);
            if (savedApkCode !== String(nativeCode)) {
              // APK was freshly installed or upgraded — sync web version to this APK's builtin bundle
              currentWeb = BUILTIN_WEB_VERSION;
              localStorage.setItem(STORAGE_KEY_APK_CODE, String(nativeCode));
              localStorage.setItem(STORAGE_KEY_WEB_VERSION, BUILTIN_WEB_VERSION);
            }
          } catch {
            /* ignore storage errors */
          }
        }

        this.updateState({
          currentApkVersion: nativeInfo.versionName || DEFAULT_APK_VERSION,
          currentApkVersionCode: nativeCode,
          currentWebVersion: currentWeb,
        });
      } catch (err) {
        console.warn("[UpdateManager] Failed to read native APK version:", err);
      }

      try {
        // Notify Capgo updater that this bundle is healthy
        // If an update crashes before this call, Capgo will automatically roll back!
        await CapacitorUpdater.notifyAppReady();
        const active = await CapacitorUpdater.current().catch(() => null);
        const activeVer = active?.bundle?.version;
        if (
          activeVer &&
          activeVer !== "builtin" &&
          isNewerVersion(BUILTIN_WEB_VERSION, activeVer)
        ) {
          this.updateState({ currentWebVersion: activeVer });
          try {
            localStorage.setItem(STORAGE_KEY_WEB_VERSION, activeVer);
          } catch {
            /* ignore */
          }
        }
        console.log("[UpdateManager] Capgo notifyAppReady signaled (healthy boot verified).");
      } catch (err) {
        console.warn("[UpdateManager] Capgo notifyAppReady notice:", err);
      }

      try {
        await App.addListener("appStateChange", ({ isActive }) => {
          if (isActive && Date.now() - this.lastCheckAt > 15 * 60 * 1000) {
            void this.checkForUpdates({ silent: true });
          }
        });
      } catch {
        /* ignore */
      }
    }

    // Run initial silent update check after app startup
    setTimeout(() => {
      void this.checkForUpdates({ silent: true });
    }, 2500);
  }

  /**
   * Fetch update manifest from backend and determine if an OTA or APK update is available.
   */
  public async checkForUpdates(options: { silent?: boolean } = {}): Promise<UpdateState> {
    if (this.checkPromise) return this.checkPromise;

    this.checkPromise = (async () => {
      this.lastCheckAt = Date.now();
      this.updateState({ status: "checking", error: undefined, held: false });

      try {
        let res = await fetch(`${PROD_API_BASE}/api/app-update.json?_t=${Date.now()}`, {
          cache: "no-store",
          signal: AbortSignal.timeout(10_000),
        });
        if (!res.ok) {
          res = await fetch(`${PROD_API_BASE}/api/app-update?_t=${Date.now()}`, {
            cache: "no-store",
            signal: AbortSignal.timeout(10_000),
          });
        }

        if (!res.ok) {
          throw new Error(`Server returned HTTP ${res.status}`);
        }

        const rawJson: unknown = await res.json();
        const manifest = parseAppUpdateManifest(rawJson);
        if (!manifest) {
          throw new Error("Malformed update manifest received from server");
        }
        const decision = evaluateManifest(
          manifest,
          this.state.currentWebVersion,
          this.state.currentApkVersionCode,
          isNativePlatform(),
        );

        if (decision === "held") {
          this.updateState({
            status: "up-to-date",
            held: true,
            releaseNotes: manifest.releaseNotes,
          });
          return this.getState();
        }

        // 1. Check for Native APK Update first (or minApkVersionCode requirement)
        if (decision === "apk") {
          this.updateState({
            status: "apk-available",
            availableApkVersion: manifest.apkVersion,
            availableApkVersionCode: manifest.apkVersionCode,
            availableApkUrl: manifest.apkUrl,
            availableApkSha256: manifest.apkSha256,
            mandatory: Boolean(manifest.mandatory),
            releaseNotes: manifest.releaseNotes,
          });
          return this.getState();
        }

        // 2. Check for Live OTA Web Update
        if (decision === "ota") {
          this.updateState({
            status: "ota-available",
            availableWebVersion: manifest.webVersion,
            releaseNotes: manifest.releaseNotes,
          });

          // Automatically start silent background OTA download
          void this.downloadOtaUpdate(manifest);
          return this.getState();
        }

        this.updateState({ status: "up-to-date" });
        return this.getState();
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        if (!options.silent) {
          console.warn("[UpdateManager] Check failed:", msg);
        }
        this.updateState({ status: "error", error: msg });
        return this.getState();
      } finally {
        this.checkPromise = null;
      }
    })();

    return this.checkPromise;
  }

  /**
   * Download and stage an OTA update in the background using Capgo updater.
   */
  public async downloadOtaUpdate(manifest: AppUpdateManifest): Promise<boolean> {
    if (!isNativePlatform() || this.otaDownloading) return false;
    this.otaDownloading = true;

    try {
      const bundleUrl = resolveSafeUpdateUrl(manifest.webBundleUrl);
      if (!bundleUrl) {
        throw new Error("Invalid OTA bundle URL");
      }

      this.updateState({ status: "ota-downloading", downloadProgress: 10 });

      console.log(`[UpdateManager] Downloading OTA bundle: ${bundleUrl} (v${manifest.webVersion})`);

      // Download bundle through CapacitorUpdater
      const bundle = await CapacitorUpdater.download({
        url: bundleUrl,
        version: manifest.webVersion,
        checksum: manifest.webBundleHash,
      });

      this.updateState({ downloadProgress: 90 });

      // Stage bundle as active for next reload. Do NOT overwrite currentWebVersion
      // until the new bundle actually boots and calls notifyAppReady()!
      await CapacitorUpdater.set({ id: bundle.id });

      this.updateState({
        status: "ota-ready",
        downloadProgress: 100,
        availableWebVersion: manifest.webVersion,
      });

      console.log(
        `[UpdateManager] OTA bundle staged and ready for activation: v${manifest.webVersion}`,
      );
      return true;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error("[UpdateManager] OTA download failed:", msg);
      this.updateState({ status: "idle", downloadProgress: 0 });
      return false;
    } finally {
      this.otaDownloading = false;
    }
  }

  /**
   * Apply a staged OTA update immediately by reloading the WebView.
   */
  public async applyOtaUpdate(): Promise<void> {
    if (!isNativePlatform()) {
      window.location.reload();
      return;
    }

    try {
      await CapacitorUpdater.reload();
    } catch (err) {
      console.warn("[UpdateManager] Native reload fallback:", err);
      window.location.reload();
    }
  }

  /**
   * Trigger native APK download and installation via ApkInstallerPlugin.
   */
  public async installApkUpdate(apkUrl?: string): Promise<boolean> {
    const candidateUrl = apkUrl ?? this.state.availableApkUrl;
    if (!isNativePlatform()) {
      const safeWebUrl = candidateUrl
        ? resolveSafeUpdateUrl(candidateUrl)
        : `${PROD_API_BASE}/MeowMovies.apk`;
      if (safeWebUrl) window.open(safeWebUrl, "_blank", "noopener,noreferrer");
      return Boolean(safeWebUrl);
    }

    if (this.apkDownloading) return false;
    this.apkDownloading = true;

    let progressSub: { remove: () => void } | null = null;
    try {
      try {
        const perm = await ApkInstaller.canInstallPackages();
        if (!perm.value) {
          await ApkInstaller.openInstallPermissionSettings();
          this.updateState({
            status: "error",
            error:
              "Enable 'Install unknown apps' for MeowMovies in Settings, then tap Update again.",
          });
          return false;
        }
      } catch {
        // Proceed to installer if permission probe isn't supported
      }

      this.updateState({ status: "apk-downloading", downloadProgress: 0 });

      // Listen to native download progress events
      try {
        progressSub = await ApkInstaller.addListener("downloadProgress", (info) => {
          this.updateState({ downloadProgress: info.percent });
        });
      } catch {
        // progress listener optional
      }

      const resolvedUrl = candidateUrl
        ? resolveSafeUpdateUrl(candidateUrl)
        : `${PROD_API_BASE}/MeowMovies.apk`;
      if (!resolvedUrl) {
        throw new Error("Invalid APK update URL");
      }
      if (!this.state.availableApkUrl) {
        this.updateState({ availableApkUrl: resolvedUrl });
      }

      const res = await ApkInstaller.installApk({
        url: resolvedUrl,
        sha256: this.state.availableApkSha256,
      });

      this.updateState({ status: "idle", downloadProgress: 100 });
      return res.success;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this.updateState({ status: "error", error: `APK installation failed: ${msg}` });
      return false;
    } finally {
      this.apkDownloading = false;
      if (progressSub) {
        progressSub.remove();
      }
    }
  }
}

export const updateManager = new UpdateManager();
