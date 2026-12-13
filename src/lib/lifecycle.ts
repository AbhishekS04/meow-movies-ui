/**
 * lifecycle.ts
 * Tracks server shutdown state for readiness probes (/api/ping?ready=1)
 * without Node-only imports so it is safe across Node, Bun, and Edge runtimes.
 */

let _shuttingDown = false;

export function isServerShuttingDown(): boolean {
  return _shuttingDown;
}

export function markServerShuttingDown(value = true): void {
  _shuttingDown = value;
}
