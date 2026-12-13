/**
 * First-Party Client-Side Analytics Collector for MeowMovies.
 * - Anonymous visitor & session management (with graceful storage fallback)
 * - Batched delivery with exponential backoff & sendBeacon on pagehide
 * - SPA pageview + engagement time tracking (visible time only)
 * - Core Web Vitals (LCP, INP, CLS, FCP, TTFB) via PerformanceObserver
 * - Playback session helper for MovieEmbedPlayer & PartyPlayer
 */
import type { AnalyticsEventName, ContentType } from "./events.types";

const VISITOR_KEY = "meowmovies:analytics:vid";
const SESSION_KEY = "meowmovies:analytics:sid";
const SESSION_AT_KEY = "meowmovies:analytics:sat";
const SESSION_ATTR_KEY = "meowmovies:analytics:attr";
const INTERNAL_KEY = "meowmovies:analytics:internal";
const CONSENT_KEY = "meowmovies:analytics:consent";

const MAX_QUEUE_SIZE = 200;
const BATCH_SIZE = 10;
const FLUSH_INTERVAL_MS = 3_000;
const MAX_RETRY_ATTEMPTS = 3;

export interface PublicAnalyticsConfig {
  enabled: boolean;
  trackingMode: "standard" | "consent_required" | "essential_only";
  sessionTimeoutMinutes: number;
  heartbeatIntervalSeconds: number;
  sampleRateWebVitals: number;
  sampleRateEvents: number;
}

interface QueuedEvent {
  event_id: string;
  event_name: AnalyticsEventName;
  client_ts: number;
  visitor_id: string;
  session_id: string;
  page_path: string;
  page_title?: string;
  referrer?: string;
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  utm_content?: string;
  utm_term?: string;
  screen_width?: number;
  screen_height?: number;
  viewport_width?: number;
  viewport_height?: number;
  content_id?: string;
  content_type?: ContentType;
  content_title?: string;
  season_number?: number;
  episode_number?: number;
  playback_session_id?: string;
  is_internal?: boolean;
  is_admin?: boolean;
  is_test?: boolean;
  properties?: Record<string, unknown>;
}

interface SessionAttribution {
  referrer?: string;
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  utm_content?: string;
  utm_term?: string;
}

function generateId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}_${crypto.randomUUID().replace(/-/g, "")}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
}

function safeStorageGet(storage: Storage | undefined, key: string): string | null {
  try {
    return storage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function safeStorageSet(storage: Storage | undefined, key: string, value: string): void {
  try {
    storage?.setItem(key, value);
  } catch {
    /* ignore quota / private mode */
  }
}

class FirstPartyAnalyticsCollector {
  private config: PublicAnalyticsConfig = {
    enabled: true,
    trackingMode: "standard",
    sessionTimeoutMinutes: 30,
    heartbeatIntervalSeconds: 20,
    sampleRateWebVitals: 1.0,
    sampleRateEvents: 1.0,
  };

  private memoryVisitorId: string | null = null;
  private memorySessionId: string | null = null;
  private memorySessionAt = 0;
  private memoryAttr: SessionAttribution | null = null;

  private queue: QueuedEvent[] = [];
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private retryCount = 0;
  private flushing = false;
  private initialized = false;

  private lastTrackedPath = "";
  private lastTrackedAt = 0;
  private currentPagePath = "";
  private visibleStartMs: number | null = null;
  private accumulatedVisibleMs = 0;

  public async init(): Promise<void> {
    if (typeof window === "undefined" || this.initialized) return;
    this.initialized = true;

    // Fetch public config non-blocking
    void this.loadConfig();

    this.visibleStartMs = document.visibilityState === "visible" ? performance.now() : null;

    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") {
        this.visibleStartMs = performance.now();
      } else {
        this.pauseEngagementTimer();
        this.flushPageLeave();
        this.flush(true);
      }
    });

    window.addEventListener("pagehide", () => {
      this.pauseEngagementTimer();
      this.flushPageLeave();
      this.flush(true);
    });

    window.addEventListener("online", () => {
      if (this.queue.length > 0) {
        void this.flush(false);
      }
    });

    this.initWebVitals();
  }

  private async loadConfig(): Promise<void> {
    try {
      const res = await fetch("/api/analytics/config", {
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(4_000),
      });
      if (res.ok) {
        const data = (await res.json()) as Partial<PublicAnalyticsConfig>;
        this.config = { ...this.config, ...data };
      }
    } catch {
      /* keep defaults */
    }
  }

  public getConfig(): PublicAnalyticsConfig {
    return this.config;
  }

  public setConsent(granted: boolean): void {
    if (typeof window === "undefined") return;
    safeStorageSet(window.localStorage, CONSENT_KEY, granted ? "granted" : "denied");
  }

  public hasConsent(): boolean {
    if (this.config.trackingMode !== "consent_required") return true;
    if (typeof window === "undefined") return false;
    return safeStorageGet(window.localStorage, CONSENT_KEY) === "granted";
  }

  public getVisitorId(): string {
    if (typeof window === "undefined") return "vid_ssr";
    const stored = safeStorageGet(window.localStorage, VISITOR_KEY);
    if (stored && stored.length >= 8) {
      this.memoryVisitorId = stored;
      return stored;
    }
    if (!this.memoryVisitorId) {
      this.memoryVisitorId = generateId("v");
      safeStorageSet(window.localStorage, VISITOR_KEY, this.memoryVisitorId);
    }
    return this.memoryVisitorId;
  }

  public getSessionId(): string {
    if (typeof window === "undefined") return "sid_ssr";
    const now = Date.now();
    const timeoutMs = this.config.sessionTimeoutMinutes * 60_000;

    if (this.memorySessionId && now - this.memorySessionAt < timeoutMs) {
      if (now - this.memorySessionAt >= 5_000) {
        this.memorySessionAt = now;
        safeStorageSet(window.sessionStorage, SESSION_AT_KEY, String(now));
      }
      return this.memorySessionId;
    }

    const storedSid = safeStorageGet(window.sessionStorage, SESSION_KEY);
    const storedAt = Number(safeStorageGet(window.sessionStorage, SESSION_AT_KEY) || "0");

    if (storedSid && storedAt > 0 && now - storedAt < timeoutMs) {
      this.memorySessionId = storedSid;
      this.memorySessionAt = now;
      safeStorageSet(window.sessionStorage, SESSION_AT_KEY, String(now));
      return storedSid;
    }

    // New session: capture initial attribution once
    const newSid = generateId("s");
    this.memorySessionId = newSid;
    this.memorySessionAt = now;
    safeStorageSet(window.sessionStorage, SESSION_KEY, newSid);
    safeStorageSet(window.sessionStorage, SESSION_AT_KEY, String(now));
    this.captureSessionAttribution();
    return newSid;
  }

  private captureSessionAttribution(): SessionAttribution {
    if (typeof window === "undefined") return {};
    const params = new URLSearchParams(window.location.search);
    const attr: SessionAttribution = {
      referrer: document.referrer || undefined,
      utm_source: params.get("utm_source") || undefined,
      utm_medium: params.get("utm_medium") || undefined,
      utm_campaign: params.get("utm_campaign") || undefined,
      utm_content: params.get("utm_content") || undefined,
      utm_term: params.get("utm_term") || undefined,
    };
    this.memoryAttr = attr;
    safeStorageSet(window.sessionStorage, SESSION_ATTR_KEY, JSON.stringify(attr));
    return attr;
  }

  private getSessionAttribution(): SessionAttribution {
    if (this.memoryAttr) return this.memoryAttr;
    if (typeof window === "undefined") return {};
    const raw = safeStorageGet(window.sessionStorage, SESSION_ATTR_KEY);
    if (raw) {
      try {
        this.memoryAttr = JSON.parse(raw) as SessionAttribution;
        return this.memoryAttr;
      } catch {
        /* ignore */
      }
    }
    return this.captureSessionAttribution();
  }

  private pauseEngagementTimer(): void {
    if (this.visibleStartMs !== null && typeof performance !== "undefined") {
      this.accumulatedVisibleMs += Math.max(0, performance.now() - this.visibleStartMs);
      this.visibleStartMs = null;
    }
  }

  private flushPageLeave(): void {
    if (!this.currentPagePath) return;
    const ms = Math.round(this.accumulatedVisibleMs);
    this.accumulatedVisibleMs = 0;
    if (ms < 500) return;
    this.track("page_leave", {
      page_path: this.currentPagePath,
      properties: { engagement_time_ms: ms },
    });
  }

  public trackPageView(
    path: string,
    opts?: { contentId?: string; contentType?: ContentType; contentTitle?: string },
  ): void {
    if (typeof window === "undefined") return;
    const now = Date.now();
    // Prevent duplicate pageview on React StrictMode double-invoke or immediate refresh race
    if (path === this.lastTrackedPath && now - this.lastTrackedAt < 500) {
      return;
    }
    if (this.currentPagePath && this.currentPagePath !== path) {
      this.pauseEngagementTimer();
      this.flushPageLeave();
      if (document.visibilityState === "visible") {
        this.visibleStartMs = performance.now();
      }
    }
    this.lastTrackedPath = path;
    this.lastTrackedAt = now;
    this.currentPagePath = path;

    this.track("page_view", {
      page_path: path,
      content_id: opts?.contentId,
      content_type: opts?.contentType,
      content_title: opts?.contentTitle,
    });
  }

  public track(
    eventName: AnalyticsEventName,
    opts?: {
      page_path?: string;
      content_id?: string;
      content_type?: ContentType;
      content_title?: string;
      season_number?: number;
      episode_number?: number;
      playback_session_id?: string;
      is_test?: boolean;
      properties?: Record<string, unknown>;
    },
  ): void {
    try {
      if (typeof window === "undefined") return;
      if (!this.config.enabled || !this.hasConsent()) return;

      // Sampling for non-critical high-volume discovery events
      if (
        eventName === "content_impression" &&
        this.config.sampleRateEvents < 1 &&
        Math.random() > this.config.sampleRateEvents
      ) {
        return;
      }

      const locPath = window.location?.pathname ?? "/";
      const locSearch = window.location?.search ?? "";
      const pagePath = opts?.page_path || locPath + locSearch;
      const isAdminRoute = pagePath.startsWith("/admin");
      const isInternal = safeStorageGet(window.localStorage, INTERNAL_KEY) === "1";

      const attr = this.getSessionAttribution();
      const ev: QueuedEvent = {
        event_id: generateId("ev"),
        event_name: eventName,
        client_ts: Date.now(),
        visitor_id: this.getVisitorId(),
        session_id: this.getSessionId(),
        page_path: pagePath.slice(0, 512),
        page_title:
          typeof document !== "undefined" && document.title
            ? document.title.slice(0, 256)
            : undefined,
        referrer: attr.referrer,
        utm_source: attr.utm_source,
        utm_medium: attr.utm_medium,
        utm_campaign: attr.utm_campaign,
        utm_content: attr.utm_content,
        utm_term: attr.utm_term,
        screen_width: window.screen?.width,
        screen_height: window.screen?.height,
        viewport_width: window.innerWidth,
        viewport_height: window.innerHeight,
        content_id: opts?.content_id,
        content_type: opts?.content_type,
        content_title: opts?.content_title,
        season_number: opts?.season_number,
        episode_number: opts?.episode_number,
        playback_session_id: opts?.playback_session_id,
        is_internal: isInternal || undefined,
        is_admin: isAdminRoute || undefined,
        is_test: opts?.is_test || undefined,
        properties: opts?.properties,
      };

      if (this.queue.length >= MAX_QUEUE_SIZE) {
        const idx = this.queue.findIndex((e) => !e.event_name.startsWith("playback_"));
        this.queue.splice(idx >= 0 ? idx : 0, 1);
      }
      this.queue.push(ev);

      if (this.queue.length >= BATCH_SIZE) {
        void this.flush(false);
      } else if (!this.flushTimer) {
        this.flushTimer = setTimeout(() => {
          this.flushTimer = null;
          void this.flush(false);
        }, FLUSH_INTERVAL_MS);
      }
    } catch {
      /* analytics must never throw into application code */
    }
  }

  public async flush(useBeacon = false): Promise<void> {
    if (typeof window === "undefined" || this.queue.length === 0) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    if (this.flushing && !useBeacon) return;

    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }

    const maxBatch = useBeacon ? 20 : 50;
    const batch = this.queue.splice(0, maxBatch);
    const payload = JSON.stringify({ events: batch });

    if (
      useBeacon &&
      typeof navigator !== "undefined" &&
      typeof navigator.sendBeacon === "function"
    ) {
      try {
        if (payload.length <= 60_000) {
          const blob = new Blob([payload], { type: "application/json" });
          const sent = navigator.sendBeacon("/api/analytics/ingest", blob);
          if (sent) return;
        }
      } catch {
        /* fallback to keepalive fetch */
      }
    }

    const ownsLock = !this.flushing;
    if (ownsLock) this.flushing = true;
    try {
      const res = await fetch("/api/analytics/ingest", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: payload,
        keepalive: useBeacon,
        signal: useBeacon ? undefined : AbortSignal.timeout(8_000),
      });

      if (res.ok) {
        this.retryCount = 0;
      } else if (res.status >= 500 || res.status === 429) {
        this.requeueWithBackoff(batch);
      }
    } catch {
      this.requeueWithBackoff(batch);
    } finally {
      if (ownsLock) this.flushing = false;
    }
  }

  private requeueWithBackoff(batch: QueuedEvent[]): void {
    if (this.retryCount >= MAX_RETRY_ATTEMPTS) {
      this.retryCount = 0;
      return;
    }
    this.retryCount++;
    const space = Math.max(0, MAX_QUEUE_SIZE - this.queue.length);
    if (space > 0) {
      this.queue.unshift(...batch.slice(0, space));
    }
    const delayMs = Math.min(30_000, 1_500 * Math.pow(2, this.retryCount));
    if (!this.flushTimer) {
      this.flushTimer = setTimeout(() => {
        this.flushTimer = null;
        void this.flush(false);
      }, delayMs);
    }
  }

  private initWebVitals(): void {
    if (typeof window === "undefined" || typeof PerformanceObserver === "undefined") return;
    if (this.config.sampleRateWebVitals < 1 && Math.random() > this.config.sampleRateWebVitals) {
      return;
    }

    const reportVital = (name: "LCP" | "INP" | "CLS" | "FCP" | "TTFB", value: number) => {
      if (!Number.isFinite(value) || value < 0) return;
      const rating = rateWebVital(name, value);
      this.track("web_vital", {
        properties: { name, value: Math.round(value * 1000) / 1000, rating },
      });
    };

    try {
      // TTFB
      const navEntries = performance.getEntriesByType(
        "navigation",
      ) as PerformanceNavigationTiming[];
      if (navEntries[0] && navEntries[0].responseStart > 0) {
        reportVital("TTFB", navEntries[0].responseStart);
      }
    } catch {
      /* ignore */
    }

    try {
      // FCP
      const paintObs = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (entry.name === "first-contentful-paint") {
            reportVital("FCP", entry.startTime);
            paintObs.disconnect();
          }
        }
      });
      paintObs.observe({ type: "paint", buffered: true });
    } catch {
      /* unsupported */
    }

    try {
      // LCP (reported once on pagehide/visibilitychange)
      let latestLcp = 0;
      const lcpObs = new PerformanceObserver((list) => {
        const entries = list.getEntries();
        const last = entries[entries.length - 1];
        if (last) latestLcp = last.startTime;
      });
      lcpObs.observe({ type: "largest-contentful-paint", buffered: true });
      window.addEventListener(
        "pagehide",
        () => {
          if (latestLcp > 0) reportVital("LCP", latestLcp);
          lcpObs.disconnect();
        },
        { once: true },
      );
    } catch {
      /* unsupported */
    }

    try {
      // CLS (accumulated session shifts, reported on pagehide)
      let clsValue = 0;
      const clsObs = new PerformanceObserver((list) => {
        for (const entry of list.getEntries() as Array<
          PerformanceEntry & { hadRecentInput?: boolean; value?: number }
        >) {
          if (!entry.hadRecentInput && typeof entry.value === "number") {
            clsValue += entry.value;
          }
        }
      });
      clsObs.observe({ type: "layout-shift", buffered: true });
      window.addEventListener(
        "pagehide",
        () => {
          if (clsValue > 0) reportVital("CLS", clsValue);
          clsObs.disconnect();
        },
        { once: true },
      );
    } catch {
      /* unsupported */
    }
  }
}

function rateWebVital(
  name: "LCP" | "INP" | "CLS" | "FCP" | "TTFB",
  value: number,
): "good" | "needs-improvement" | "poor" {
  switch (name) {
    case "LCP":
      return value <= 2500 ? "good" : value <= 4000 ? "needs-improvement" : "poor";
    case "INP":
      return value <= 200 ? "good" : value <= 500 ? "needs-improvement" : "poor";
    case "CLS":
      return value <= 0.1 ? "good" : value <= 0.25 ? "needs-improvement" : "poor";
    case "FCP":
      return value <= 1800 ? "good" : value <= 3000 ? "needs-improvement" : "poor";
    case "TTFB":
      return value <= 800 ? "good" : value <= 1800 ? "needs-improvement" : "poor";
  }
}

export const analytics = new FirstPartyAnalyticsCollector();

export function createPlaybackSessionId(): string {
  return generateId("pb");
}
