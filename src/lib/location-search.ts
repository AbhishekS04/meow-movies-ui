/**
 * Query-string helpers that work with both browser history and the hash history
 * used by the mobile build (`#/watch/tv/1399?s=1&e=2`).
 */

export function getLocationSearch(): URLSearchParams {
  if (typeof window === "undefined") return new URLSearchParams();

  const hash = window.location.hash;
  const queryStart = hash.indexOf("?");
  if (hash.startsWith("#/") && queryStart !== -1) {
    return new URLSearchParams(hash.slice(queryStart + 1));
  }
  return new URLSearchParams(window.location.search);
}

export function replaceLocationSearch(updates: Record<string, string | number | undefined>): void {
  if (typeof window === "undefined") return;

  const params = getLocationSearch();
  for (const [key, value] of Object.entries(updates)) {
    if (value === undefined || value === "") {
      params.delete(key);
    } else {
      params.set(key, String(value));
    }
  }
  const query = params.toString();

  if (window.location.hash.startsWith("#/")) {
    const path = window.location.hash.slice(1).split("?")[0] || "/";
    window.history.replaceState(window.history.state, "", `#${path}${query ? `?${query}` : ""}`);
    return;
  }

  const url = new URL(window.location.href);
  url.search = query;
  window.history.replaceState(window.history.state, "", url.toString());
}
