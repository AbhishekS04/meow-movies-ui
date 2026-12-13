import { metrics, TmdbNotFoundError } from "@/lib/app-cache";
import { getTmdbApiBase } from "@/lib/tmdb-api-base";
import { addTmdbApiKey, getTmdbHeaders } from "@/lib/tmdb-config";

const MAX_429_RETRIES = 2;
const MAX_NETWORK_RETRIES = 2;

function buildTmdbUrl(path: string, params: Record<string, string> = {}): string {
  const url = new URL(`${getTmdbApiBase()}/${path}`);
  Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));
  addTmdbApiKey(url);
  return url.toString();
}

function parseRetryAfterMs(headerVal: string | null): number {
  const parsed = Number(headerVal ?? 2);
  const seconds = Number.isFinite(parsed) && parsed > 0 ? parsed : 2;
  const jitter = Math.floor(Math.random() * 250);
  return Math.min(seconds, 5) * 1000 + jitter;
}

/** Server-side TMDB JSON fetch with bounded 429, 5xx, and transient network retries. */
export async function tmdbServerGet<T>(
  path: string,
  params: Record<string, string> = {},
  attempt = 0,
  deadlineAt = Date.now() + 12_000,
): Promise<T> {
  const remainingMs = Math.max(1_000, deadlineAt - Date.now());
  try {
    const res = await fetch(buildTmdbUrl(path, params), {
      headers: getTmdbHeaders(),
      signal: AbortSignal.timeout(Math.min(10_000, remainingMs)),
    });

    if (res.status === 429) {
      metrics.inc429();
      void res.body?.cancel().catch(() => {});
      if (attempt < MAX_429_RETRIES && Date.now() + 1_500 < deadlineAt) {
        const waitMs = Math.min(
          parseRetryAfterMs(res.headers.get("retry-after")),
          Math.max(200, deadlineAt - Date.now() - 1_000),
        );
        await new Promise((r) => setTimeout(r, waitMs));
        return tmdbServerGet<T>(path, params, attempt + 1, deadlineAt);
      }
      throw new Error(`TMDB 429: rate limited for ${path}`);
    }

    if (res.status === 404) {
      void res.body?.cancel().catch(() => {});
      throw new TmdbNotFoundError(`TMDB 404 for ${path}`);
    }

    if (res.status >= 500 && attempt < MAX_NETWORK_RETRIES && Date.now() + 800 < deadlineAt) {
      void res.body?.cancel().catch(() => {});
      const waitMs = 250 * Math.pow(2, attempt) + Math.floor(Math.random() * 150);
      await new Promise((r) => setTimeout(r, waitMs));
      return tmdbServerGet<T>(path, params, attempt + 1, deadlineAt);
    }

    if (!res.ok) {
      void res.body?.cancel().catch(() => {});
      throw new Error(`TMDB ${res.status} for ${path}`);
    }

    return res.json() as Promise<T>;
  } catch (err) {
    if (err instanceof TmdbNotFoundError) throw err;
    const msg = err instanceof Error ? err.message : "";
    if (msg.startsWith("TMDB 4")) throw err;
    if (attempt < MAX_NETWORK_RETRIES && Date.now() + 800 < deadlineAt) {
      const waitMs = 250 * Math.pow(2, attempt) + Math.floor(Math.random() * 150);
      await new Promise((r) => setTimeout(r, waitMs));
      return tmdbServerGet<T>(path, params, attempt + 1, deadlineAt);
    }
    throw err;
  }
}
