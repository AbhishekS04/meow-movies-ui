/**
 * app-cache.ts
 *
 * Central caching layer for MeowMovies' TMDB integration.
 *
 * Provides:
 *  1. LRU caches with configurable TTL + capacity (+ stale fallback)
 *  2. Single-flight request deduplication (100 users → 1 TMDB call)
 *  3. Circuit breaker (stops hammering TMDB during outages, single-trial half-open)
 *  4. Global observability counters
 *  5. Bounded token-bucket rate limiter
 */

// ── Types ─────────────────────────────────────────────────────────────────────

export interface CacheEntry<T> {
  data: T;
  at: number; // epoch ms when stored
  staleAt: number; // epoch ms when data becomes stale (triggers bg refresh)
  ttl: number; // full TTL in ms
}

export interface CacheStats {
  hits: number;
  misses: number;
  size: number;
  hitRate: string;
}

// ── LRU Cache ─────────────────────────────────────────────────────────────────

export class LruCache<T> {
  private map = new Map<string, CacheEntry<T>>();
  private hits = 0;
  private misses = 0;

  constructor(
    private readonly maxSize: number,
    private readonly ttlMs: number,
    private readonly staleTtlMs?: number, // optional early-stale window for SWR
  ) {}

  get(key: string): CacheEntry<T> | null {
    const entry = this.map.get(key);
    if (!entry) {
      this.misses++;
      return null;
    }
    // Expired — evict
    if (Date.now() - entry.at > entry.ttl) {
      this.map.delete(key);
      this.misses++;
      return null;
    }
    // LRU: move to end (most-recently-used)
    this.map.delete(key);
    this.map.set(key, entry);
    this.hits++;
    return entry;
  }

  /**
   * Read entry even if its TTL has expired (e.g. circuit-breaker emergency fallback).
   * Does not evict on expiration.
   */
  getAllowExpired(key: string): CacheEntry<T> | null {
    const entry = this.map.get(key);
    if (!entry) return null;
    return entry;
  }

  set(key: string, data: T): void {
    if (this.map.has(key)) {
      this.map.delete(key);
    } else if (this.map.size >= this.maxSize) {
      const oldest = this.map.keys().next().value;
      if (oldest !== undefined) this.map.delete(oldest);
    }
    const now = Date.now();
    const staleMs = this.staleTtlMs ?? this.ttlMs;
    this.map.set(key, {
      data,
      at: now,
      staleAt: now + staleMs,
      ttl: this.ttlMs,
    });
  }

  has(key: string): boolean {
    return this.get(key) !== null;
  }

  delete(key: string): void {
    this.map.delete(key);
  }

  clear(): void {
    this.map.clear();
  }

  get size(): number {
    return this.map.size;
  }

  stats(): CacheStats {
    const total = this.hits + this.misses;
    return {
      hits: this.hits,
      misses: this.misses,
      size: this.map.size,
      hitRate: total > 0 ? `${((this.hits / total) * 100).toFixed(1)}%` : "0%",
    };
  }
}

// ── Single-Flight Deduplication ────────────────────────────────────────────────
// Prevents N identical concurrent TMDB requests (e.g. 100 users open same movie)

const inflightMap = new Map<string, Promise<unknown>>();
const SINGLE_FLIGHT_MAX_MS = 35_000;

export async function singleFlight<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const existing = inflightMap.get(key);
  if (existing) return existing as Promise<T>;

  let timer: ReturnType<typeof setTimeout> | null = null;
  const p = new Promise<T>((resolve, reject) => {
    timer = setTimeout(() => {
      inflightMap.delete(key);
      reject(new Error(`singleFlight timed out after ${SINGLE_FLIGHT_MAX_MS}ms for ${key}`));
    }, SINGLE_FLIGHT_MAX_MS);
    if (
      typeof timer === "object" &&
      timer &&
      "unref" in timer &&
      typeof timer.unref === "function"
    ) {
      timer.unref();
    }

    Promise.resolve()
      .then(() => fn())
      .then(resolve, reject);
  }).finally(() => {
    if (timer) clearTimeout(timer);
    inflightMap.delete(key);
  });

  inflightMap.set(key, p as Promise<unknown>);
  return p;
}

// ── Circuit Breaker ────────────────────────────────────────────────────────────
// Opens after N consecutive failures; auto-resets after cooldown with a single half-open trial.

type CircuitState = "closed" | "open" | "half-open";

export class TmdbNotFoundError extends Error {
  constructor(message = "Title not found") {
    super(message);
    this.name = "TmdbNotFoundError";
  }
}

export class CircuitBreaker {
  private state: CircuitState = "closed";
  private failures = 0;
  private openedAt = 0;
  private halfOpenProbeInFlight = false;
  private halfOpenStartedAt = 0;
  private readonly halfOpenProbeTimeoutMs = 30_000;

  constructor(
    private readonly threshold = 3, // failures before opening
    private readonly cooldownMs = 300_000, // 5 min cooldown
  ) {}

  get isOpen(): boolean {
    if (this.state === "closed") return false;
    const now = Date.now();
    if (this.state === "open") {
      if (now - this.openedAt > this.cooldownMs) {
        this.state = "half-open";
        this.halfOpenProbeInFlight = true;
        this.halfOpenStartedAt = now;
        return false; // allow a single trial request
      }
      return true;
    }
    // half-open: permit only one trial request at a time, with a safety timeout so
    // an aborted or non-settling probe can never deadlock the circuit permanently.
    if (!this.halfOpenProbeInFlight || now - this.halfOpenStartedAt > this.halfOpenProbeTimeoutMs) {
      this.halfOpenProbeInFlight = true;
      this.halfOpenStartedAt = now;
      return false;
    }
    return true;
  }

  get currentState(): CircuitState {
    return this.state;
  }

  success(): void {
    this.failures = 0;
    this.state = "closed";
    this.halfOpenProbeInFlight = false;
    this.halfOpenStartedAt = 0;
  }

  releaseHalfOpenProbe(): void {
    if (this.state === "half-open") {
      this.halfOpenProbeInFlight = false;
      this.halfOpenStartedAt = 0;
    }
  }

  failure(): void {
    this.halfOpenProbeInFlight = false;
    this.halfOpenStartedAt = 0;
    this.failures++;
    if (this.state === "half-open" || this.failures >= this.threshold) {
      this.state = "open";
      this.openedAt = Date.now();
    }
  }
}

// ── Global Cache Instances ─────────────────────────────────────────────────────

/** Search results: 24h TTL, stale after 12h (SWR background refresh), 500 entries */
export const searchCache = new LruCache<unknown>(500, 24 * 60 * 60_000, 12 * 60 * 60_000);

/** Movie details: 30-day TTL, stale after 7 days (SWR), 2000 entries */
export const detailCache = new LruCache<unknown>(
  2_000,
  30 * 24 * 60 * 60_000,
  7 * 24 * 60 * 60_000,
);

/** Trending/popular catalog pages: 2h TTL, stale after 20min (SWR), 100 entries */
export const trendingCache = new LruCache<unknown>(100, 2 * 60 * 60_000, 20 * 60_000);

/** Full catalog preload snapshot: 6h TTL, stale after 15min (SWR) */
export const catalogCache = new LruCache<unknown>(5, 6 * 60 * 60_000, 15 * 60_000);

/** Shared circuit breaker for all TMDB calls */
export const tmdbCircuit = new CircuitBreaker(3, 5 * 60_000);

const extraCacheClearers = new Set<() => void>();

export function registerCacheClearer(fn: () => void): void {
  extraCacheClearers.add(fn);
}

export function clearAllAppCaches(): void {
  searchCache.clear();
  detailCache.clear();
  trendingCache.clear();
  catalogCache.clear();
  for (const fn of extraCacheClearers) {
    try {
      fn();
    } catch {
      /* ignore */
    }
  }
}

function fnv1aHash(str: string): string {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

/**
 * Serializes JSON once and supports conditional HTTP 304 Not Modified via weak ETag.
 */
export function jsonWithEtag(
  request: Request,
  data: unknown,
  headers: Record<string, string>,
  etagSeed?: string,
): Response {
  const body = JSON.stringify(data);
  const tag = etagSeed
    ? `W/"${body.length.toString(36)}-${fnv1aHash(etagSeed)}"`
    : `W/"${body.length.toString(36)}-${fnv1aHash(body.slice(0, 512) + body.slice(-256))}"`;

  const ifNoneMatch = request.headers.get("if-none-match");
  if (ifNoneMatch && (ifNoneMatch === tag || ifNoneMatch === "*")) {
    return new Response(null, {
      status: 304,
      headers: {
        ...headers,
        etag: tag,
      },
    });
  }

  return new Response(body, {
    status: 200,
    headers: {
      "content-type": "application/json; charset=utf-8",
      ...headers,
      etag: tag,
    },
  });
}

// ── Global Observability Counters ──────────────────────────────────────────────

export const metrics = {
  tmdbRequests: 0,
  tmdb429s: 0,
  tmdbErrors: 0,
  startedAt: Date.now(),

  incRequest() {
    this.tmdbRequests++;
  },
  inc429() {
    this.tmdb429s++;
  },
  incError() {
    this.tmdbErrors++;
  },

  snapshot() {
    return {
      search_cache: searchCache.stats(),
      detail_cache: detailCache.stats(),
      trending_cache: trendingCache.stats(),
      tmdb_requests: this.tmdbRequests,
      tmdb_429s: this.tmdb429s,
      tmdb_errors: this.tmdbErrors,
      circuit_breaker: tmdbCircuit.currentState,
      uptime_ms: Date.now() - this.startedAt,
      inflight_count: inflightMap.size,
    };
  },
};

// ── Popular Search Preload List ────────────────────────────────────────────────

export const POPULAR_SEARCH_QUERIES = [
  "marvel",
  "batman",
  "superman",
  "avengers",
  "spider-man",
  "harry potter",
  "star wars",
  "jurassic",
  "fast furious",
  "iron man",
] as const;

// ── Token Bucket Rate Limiter for outbound TMDB calls ─────────────────────────
// 40 tokens, refill 5/s, bounded queue so floods fail fast instead of leaking memory.

const SEARCH_RATE_TOKENS = 40;
const SEARCH_REFILL_PER_SEC = 5;
const MAX_SEARCH_QUEUE = 100;
const MAX_QUEUE_WAIT_MS = 5_000;

let searchTokens = SEARCH_RATE_TOKENS;
let lastRefillAt = Date.now();
type SearchWaiter = { resolve: () => void; cancel: () => void };
const searchQueue: SearchWaiter[] = [];
let drainTimer: ReturnType<typeof setTimeout> | null = null;

function refillTokens(): void {
  const now = Date.now();
  const elapsed = now - lastRefillAt;
  if (elapsed > 0) {
    searchTokens = Math.min(
      SEARCH_RATE_TOKENS,
      searchTokens + (elapsed / 1_000) * SEARCH_REFILL_PER_SEC,
    );
    lastRefillAt = now;
  }
}

function scheduleDrain(): void {
  if (drainTimer || searchQueue.length === 0) return;
  refillTokens();
  if (searchTokens >= 1) {
    while (searchTokens >= 1 && searchQueue.length > 0) {
      searchTokens -= 1;
      const next = searchQueue.shift();
      next?.resolve();
    }
  }
  if (searchQueue.length > 0) {
    const waitMs = Math.max(50, Math.ceil(((1 - searchTokens) / SEARCH_REFILL_PER_SEC) * 1_000));
    drainTimer = setTimeout(() => {
      drainTimer = null;
      scheduleDrain();
    }, waitMs);
    if (
      typeof drainTimer === "object" &&
      drainTimer &&
      "unref" in drainTimer &&
      typeof drainTimer.unref === "function"
    ) {
      drainTimer.unref();
    }
  }
}

/** Acquire a search rate-limit token. Queues up to MAX_SEARCH_QUEUE callers with bounded wait & abort support. */
export function acquireSearchToken(
  signal?: AbortSignal,
  timeoutMs = MAX_QUEUE_WAIT_MS,
): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new Error("Search request aborted"));
  }
  refillTokens();
  if (searchTokens >= 1 && searchQueue.length === 0) {
    searchTokens -= 1;
    return Promise.resolve();
  }
  if (searchQueue.length >= MAX_SEARCH_QUEUE) {
    return Promise.reject(new Error("Search rate-limit queue full"));
  }
  return new Promise((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      if (waitTimer) clearTimeout(waitTimer);
      if (signal) signal.removeEventListener("abort", onAbort);
    };
    const waiter: SearchWaiter = {
      resolve: () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve();
      },
      cancel: () => {
        if (settled) return;
        settled = true;
        cleanup();
      },
    };
    const removeWaiter = () => {
      const idx = searchQueue.indexOf(waiter);
      if (idx !== -1) searchQueue.splice(idx, 1);
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      removeWaiter();
      cleanup();
      reject(new Error("Search request aborted"));
    };
    const waitTimer = setTimeout(() => {
      if (settled) return;
      settled = true;
      removeWaiter();
      cleanup();
      reject(new Error("Search rate-limit queue timeout"));
    }, timeoutMs);
    if (
      typeof waitTimer === "object" &&
      waitTimer &&
      "unref" in waitTimer &&
      typeof waitTimer.unref === "function"
    ) {
      waitTimer.unref();
    }
    if (signal) signal.addEventListener("abort", onAbort, { once: true });
    searchQueue.push(waiter);
    scheduleDrain();
  });
}
