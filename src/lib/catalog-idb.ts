/**
 * catalog-idb.ts
 *
 * IndexedDB wrapper for the MeowMovies client-side catalog store.
 *
 * Stores a compact snapshot of every title seen (movies + TV shows) so:
 *  1. Local fuzzy search has ALL titles, not just the SSR-seeded ones.
 *  2. The background preloader can sync incrementally without re-fetching.
 *  3. Poster URLs are available for SW pre-warming.
 *
 * Schema:
 *   DB name:   meow-catalog-v1
 *   Store:     "titles"  — keyPath: "uid" (= "{mediaType}:{tmdbId}")
 *   Index:     "byAdded" on "addedAt" (for cursor-based incremental sync)
 *
 * Entry shape (compact — no full overview/cast/etc):
 *   uid        string   "{movie|tv}:12345"
 *   id         string   "12345"
 *   title      string
 *   year       number
 *   poster     string   full TMDB image URL
 *   genres     string[]
 *   mediaType  "movie"|"tv"
 *   rating     number
 *   addedAt    number   epoch ms (for sync cursor)
 */

export type IdbTitle = {
  uid: string;
  id: string;
  title: string;
  year: number;
  poster: string;
  genres: string[];
  mediaType: "movie" | "tv";
  rating: number;
  addedAt: number;
};

const DB_NAME = "meow-catalog-v1";
const DB_VERSION = 1;
const STORE = "titles";

// ── Singleton DB promise ─────────────────────────────────────────────────────

let _db: IDBDatabase | null = null;
let _dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (_db) return Promise.resolve(_db);
  if (_dbPromise) return _dbPromise;

  _dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB not available"));
      return;
    }

    const req = indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = (e) => {
      const db = (e.target as IDBOpenDBRequest).result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: "uid" });
        store.createIndex("byAdded", "addedAt", { unique: false });
      }
    };

    req.onsuccess = (e) => {
      _db = (e.target as IDBOpenDBRequest).result;
      // Handle unexpected close (e.g. browser clears storage)
      _db.onclose = () => {
        _db = null;
        _dbPromise = null;
      };
      resolve(_db);
    };

    req.onerror = () => {
      _dbPromise = null;
      reject(req.error);
    };
  });

  return _dbPromise;
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function tx(
  db: IDBDatabase,
  mode: IDBTransactionMode,
): { store: IDBObjectStore; done: Promise<void> } {
  const transaction = db.transaction(STORE, mode);
  const store = transaction.objectStore(STORE);
  const done = new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(new Error("IDB transaction aborted"));
  });
  return { store, done };
}

function promisifyRequest<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

// ── Storage Cap (200 MB budget) ──────────────────────────────────────────────

/** 200 MB user-side storage / memory budget cap */
export const MAX_CATALOG_BYTES = 200 * 1024 * 1024;

/** Check if current browser storage usage has reached the 200 MB cap */
export async function isStorageCapExceeded(): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.storage?.estimate) {
    try {
      const { usage } = await navigator.storage.estimate();
      if (usage && usage >= MAX_CATALOG_BYTES) {
        return true;
      }
    } catch {
      // ignore
    }
  }
  return false;
}

/** Get estimated browser storage usage */
export async function getStorageUsage(): Promise<{
  usage: number;
  quota: number;
  capped: boolean;
}> {
  if (typeof navigator !== "undefined" && navigator.storage?.estimate) {
    try {
      const est = await navigator.storage.estimate();
      const usage = est.usage || 0;
      const quota = est.quota || 0;
      return { usage, quota, capped: usage >= MAX_CATALOG_BYTES };
    } catch {
      // Storage estimation unsupported or permission denied
      return { usage: 0, quota: 0, capped: false };
    }
  }
  return { usage: 0, quota: 0, capped: false };
}

// ── Public API ───────────────────────────────────────────────────────────────

/**
 * Upsert a batch of titles into IDB.
 * Respects the 200 MB storage cap.
 * Uses a single readwrite transaction for the whole batch for efficiency.
 * Returns the number of entries actually written.
 */
export async function upsertTitles(titles: IdbTitle[]): Promise<number> {
  if (!titles.length) return 0;
  if (await isStorageCapExceeded()) {
    console.warn("[catalog-idb] 200 MB memory/storage cap reached — stopping further sync.");
    return 0;
  }
  try {
    const db = await openDb();
    const { store, done } = tx(db, "readwrite");
    for (const t of titles) {
      store.put(t);
    }
    await done;
    return titles.length;
  } catch {
    return 0;
  }
}

/**
 * Get all stored titles.
 * On 700 users × 2,000 entries this is ~600KB per user — fast to read.
 */
export async function getAllTitles(): Promise<IdbTitle[]> {
  try {
    const db = await openDb();
    const { store } = tx(db, "readonly");
    return promisifyRequest<IdbTitle[]>(store.getAll() as IDBRequest<IdbTitle[]>);
  } catch {
    return [];
  }
}

/**
 * Get titles added after a given cursor (for incremental sync display).
 * Returns titles sorted by addedAt ascending.
 */
export async function getTitlesAfter(cursor: number, limit = 500): Promise<IdbTitle[]> {
  try {
    const db = await openDb();
    const { store } = tx(db, "readonly");
    const index = store.index("byAdded");
    const range = IDBKeyRange.lowerBound(cursor, true); // exclusive
    return new Promise<IdbTitle[]>((resolve, reject) => {
      const results: IdbTitle[] = [];
      const req = index.openCursor(range, "next");
      req.onsuccess = () => {
        const c = req.result;
        if (c && results.length < limit) {
          results.push(c.value as IdbTitle);
          c.continue();
        } else {
          resolve(results);
        }
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

/**
 * Get total count of stored titles.
 */
export async function getTitleCount(): Promise<number> {
  try {
    const db = await openDb();
    const { store } = tx(db, "readonly");
    return promisifyRequest<number>(store.count() as IDBRequest<number>);
  } catch {
    return 0;
  }
}

/**
 * Get the most recent addedAt value (the sync cursor).
 * The preloader uses this to know where it left off.
 */
export async function getLatestAddedAt(): Promise<number> {
  try {
    const db = await openDb();
    const { store } = tx(db, "readonly");
    const index = store.index("byAdded");
    return new Promise<number>((resolve) => {
      const req = index.openCursor(null, "prev");
      req.onsuccess = () => {
        const c = req.result;
        resolve(c ? (c.value as IdbTitle).addedAt : 0);
      };
      req.onerror = () => resolve(0);
    });
  } catch {
    return 0;
  }
}

/**
 * Check if a specific uid already exists (to avoid re-fetching known titles).
 */
export async function hasTitle(uid: string): Promise<boolean> {
  try {
    const db = await openDb();
    const { store } = tx(db, "readonly");
    const result = await promisifyRequest(store.getKey(uid));
    return result !== undefined;
  } catch {
    return false;
  }
}

/**
 * Clear the entire catalog (used by settings "Clear cache" action).
 */
export async function clearCatalog(): Promise<void> {
  try {
    const db = await openDb();
    const { store, done } = tx(db, "readwrite");
    store.clear();
    await done;
  } catch {
    // non-fatal
  }
}

/**
 * Get a sample of poster URLs (for SW pre-warming).
 * Returns up to `limit` poster URLs from the most recently added titles.
 */
export async function getRecentPosterUrls(limit = 200): Promise<string[]> {
  try {
    const db = await openDb();
    const { store } = tx(db, "readonly");
    const index = store.index("byAdded");
    return new Promise<string[]>((resolve) => {
      const results: string[] = [];
      const req = index.openCursor(null, "prev"); // newest first
      req.onsuccess = () => {
        const c = req.result;
        if (c && results.length < limit) {
          const t = c.value as IdbTitle;
          if (t.poster) results.push(t.poster);
          c.continue();
        } else {
          resolve(results);
        }
      };
      req.onerror = () => resolve([]);
    });
  } catch {
    return [];
  }
}
