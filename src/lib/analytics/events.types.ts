import { z } from "zod";

/**
 * Central First-Party Analytics Event Registry & Validation Schemas.
 * Shared between client collector, ingestion API, and tests.
 */

export const ANALYTICS_EVENT_NAMES = [
  // Navigation & Page Lifecycle
  "page_view",
  "page_leave",
  // Content Discovery & Engagement
  "content_impression",
  "content_click",
  "category_opened",
  "filter_used",
  "watchlist_added",
  "watchlist_removed",
  "content_shared",
  "download_clicked",
  // Search Analytics
  "search_query",
  "search_result_click",
  // Streaming & Playback Lifecycle
  "playback_requested",
  "playback_started",
  "first_frame_rendered",
  "playback_heartbeat",
  "playback_paused",
  "playback_resumed",
  "playback_seeked",
  "playback_completed",
  "playback_abandoned",
  "playback_stopped",
  "playback_error",
  "buffering_started",
  "buffering_ended",
  "quality_changed",
  "playback_recovered",
  "fullscreen_changed",
  "subtitles_changed",
  "pip_changed",
  // Web Performance
  "web_vital",
] as const;

export type AnalyticsEventName = (typeof ANALYTICS_EVENT_NAMES)[number];

export const EVENT_REGISTRY: Record<
  AnalyticsEventName,
  {
    category: "navigation" | "discovery" | "search" | "playback" | "performance";
    description: string;
  }
> = {
  page_view: { category: "navigation", description: "Valid page or SPA route visit" },
  page_leave: { category: "navigation", description: "Page hide/unload with engagement duration" },
  content_impression: {
    category: "discovery",
    description: "Verified viewport impression of a title card",
  },
  content_click: { category: "discovery", description: "Click on a movie or show card" },
  category_opened: { category: "discovery", description: "Genre or category view opened" },
  filter_used: { category: "discovery", description: "Catalog filter or sort applied" },
  watchlist_added: { category: "discovery", description: "Title added to user watchlist" },
  watchlist_removed: { category: "discovery", description: "Title removed from user watchlist" },
  content_shared: { category: "discovery", description: "Share action triggered on a title" },
  download_clicked: { category: "discovery", description: "Download action initiated" },
  search_query: { category: "search", description: "Search executed with result count" },
  search_result_click: {
    category: "search",
    description: "Search result clicked to open details/watch",
  },
  playback_requested: {
    category: "playback",
    description: "User or player initiated playback attempt",
  },
  playback_started: { category: "playback", description: "Player reported active playback start" },
  first_frame_rendered: { category: "playback", description: "First video frame rendered" },
  playback_heartbeat: {
    category: "playback",
    description: "Periodic verified playback progress pulse",
  },
  playback_paused: { category: "playback", description: "Playback paused by user or player" },
  playback_resumed: { category: "playback", description: "Playback resumed from pause" },
  playback_seeked: { category: "playback", description: "Playback position seeked" },
  playback_completed: {
    category: "playback",
    description: "Playback reached completion threshold (>=90%)",
  },
  playback_abandoned: {
    category: "playback",
    description: "Playback ended before completion threshold",
  },
  playback_stopped: { category: "playback", description: "Playback explicitly stopped" },
  playback_error: { category: "playback", description: "Sanitized player or stream failure" },
  buffering_started: { category: "playback", description: "Playback stalled for buffering" },
  buffering_ended: { category: "playback", description: "Buffering resolved and playback resumed" },
  quality_changed: {
    category: "playback",
    description: "Stream resolution or bitrate level changed",
  },
  playback_recovered: {
    category: "playback",
    description: "Playback recovered after fallback or stall",
  },
  fullscreen_changed: { category: "playback", description: "Player fullscreen state toggled" },
  subtitles_changed: {
    category: "playback",
    description: "Subtitles/captions toggled or switched",
  },
  pip_changed: { category: "playback", description: "Picture-in-picture state toggled" },
  web_vital: {
    category: "performance",
    description: "Core Web Vital measurement (LCP, INP, CLS, FCP, TTFB)",
  },
};

export const DeviceTypeSchema = z.enum(["desktop", "mobile", "tablet", "unknown"]);
export type DeviceType = z.infer<typeof DeviceTypeSchema>;

export const ContentTypeSchema = z.enum(["movie", "tv"]);
export type ContentType = z.infer<typeof ContentTypeSchema>;

export const IncomingAnalyticsEventSchema = z.object({
  event_id: z.string().min(8).max(128),
  event_name: z.enum(ANALYTICS_EVENT_NAMES),
  client_ts: z.number().int().positive().optional(),
  visitor_id: z.string().min(8).max(128),
  session_id: z.string().min(8).max(128),
  page_path: z.string().min(1).max(512),
  page_title: z.string().max(256).optional(),
  referrer: z.string().max(1024).optional(),
  utm_source: z.string().max(128).optional(),
  utm_medium: z.string().max(128).optional(),
  utm_campaign: z.string().max(128).optional(),
  utm_content: z.string().max(128).optional(),
  utm_term: z.string().max(128).optional(),
  screen_width: z.number().int().min(0).max(16384).optional(),
  screen_height: z.number().int().min(0).max(16384).optional(),
  viewport_width: z.number().int().min(0).max(16384).optional(),
  viewport_height: z.number().int().min(0).max(16384).optional(),
  content_id: z.string().max(64).optional(),
  content_type: ContentTypeSchema.optional(),
  content_title: z.string().max(256).optional(),
  season_number: z.number().int().min(0).max(1000).optional(),
  episode_number: z.number().int().min(0).max(10000).optional(),
  playback_session_id: z.string().max(128).optional(),
  is_internal: z.boolean().optional(),
  is_admin: z.boolean().optional(),
  is_test: z.boolean().optional(),
  properties: z.record(z.string(), z.unknown()).optional(),
});

export type IncomingAnalyticsEvent = z.infer<typeof IncomingAnalyticsEventSchema>;

export const IngestBatchSchema = z.object({
  events: z.array(IncomingAnalyticsEventSchema).min(1).max(50),
});

export type IngestBatchPayload = z.infer<typeof IngestBatchSchema>;

export interface AnalyticsSettings {
  enabled: boolean;
  trackingMode: "standard" | "consent_required" | "essential_only";
  excludeInternalTraffic: boolean;
  excludeAdminTraffic: boolean;
  botFiltering: boolean;
  sessionTimeoutMinutes: number;
  heartbeatIntervalSeconds: number;
  retentionDays: number;
  sampleRateWebVitals: number;
  sampleRateEvents: number;
  timezone: string;
  geoResolution: "country" | "region" | "city";
  searchPrivacyMode: "normalized" | "disabled" | "full";
  realtimeRefreshSeconds: number;
}

export const DEFAULT_ANALYTICS_SETTINGS: AnalyticsSettings = {
  enabled: true,
  trackingMode: "standard",
  excludeInternalTraffic: true,
  excludeAdminTraffic: true,
  botFiltering: true,
  sessionTimeoutMinutes: 30,
  heartbeatIntervalSeconds: 20,
  retentionDays: 90,
  sampleRateWebVitals: 1.0,
  sampleRateEvents: 1.0,
  timezone: "UTC",
  geoResolution: "city",
  searchPrivacyMode: "normalized",
  realtimeRefreshSeconds: 10,
};

/**
 * Documented Metric Definitions:
 * - Pageview: A valid `page_view` event on a non-excluded session.
 * - Visitor: Distinct `visitor_id` within the reporting period.
 * - Session: Group of events sharing a `session_id` (30-min default inactivity timeout).
 * - Engaged Session: Session with >= 2 pageviews OR duration >= 10s OR >= 1 playback_started.
 * - Bounce Rate: Percentage of sessions that are NOT engaged.
 * - Play Attempt: A `playback_requested` event.
 * - Successful Playback: A playback session that emitted `playback_started` or `first_frame_rendered`.
 * - Valid View: A playback session with >= 5 seconds of verified watch time (or >= 10% progress).
 * - Watch Time: Sum of verified active playback intervals (excluding pauses, hidden tabs, and seeks).
 * - Completion: Playback session reaching >= 90% progress or emitting `playback_completed`.
 */
export const METRIC_DEFINITIONS = {
  pageview: "A valid page_view event recorded on a non-excluded session.",
  visitor: "Distinct anonymous visitor_id active during the selected period.",
  session: "A group of interactions under the configured inactivity timeout (default 30 min).",
  engagedSession: "A session with >= 2 pageviews, >= 10s duration, or a started playback.",
  bounceRate: "Percentage of sessions that were not engaged (single-page, <10s, no playback).",
  playAttempt: "A playback_requested event when a user/player initiates a stream.",
  successfulPlayback: "A playback session that reached active playback_started.",
  validView: "A playback session with >= 5s of verified watch time.",
  watchTime: "Verified active playback seconds (excludes paused time, hidden tabs, and seeks).",
  completion: "Playback session reaching >= 90% of content duration or playback_completed.",
  activeViewer: "A playback session with verified playback heartbeat/start within the last 60s.",
} as const;
