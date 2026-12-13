/** Canonical public site used for shared links. */
const rawSiteUrl =
  (typeof import.meta !== "undefined" && import.meta.env?.VITE_SITE_URL?.trim()) ||
  (typeof process !== "undefined" && process.env?.SITE_URL?.trim()) ||
  (typeof window !== "undefined" && window.location?.origin) ||
  "https://meowmovies.example.com";

export const SITE_URL = rawSiteUrl.replace(/\/$/, "");

/** Turn a route path or local/hash URL into the canonical public share URL. */
export function toShareUrl(pathOrUrl: string): string {
  if (pathOrUrl.startsWith(SITE_URL)) return pathOrUrl;

  let path = pathOrUrl;
  if (/^https?:\/\//.test(path)) {
    try {
      const url = new URL(path);
      path = url.hash.startsWith("#/") ? url.hash.slice(1) : `${url.pathname}${url.search}`;
    } catch {
      return pathOrUrl;
    }
  }

  if (path.startsWith("#")) path = path.slice(1);
  if (!path.startsWith("/")) path = `/${path}`;
  return `${SITE_URL}${path}`;
}
