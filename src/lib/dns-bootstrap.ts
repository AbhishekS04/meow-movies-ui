/**
 * dns-bootstrap.ts
 *
 * Bulletproof DNS Resolver for Node.js environments (Local Dev + Production SSR).
 * Intercepts Node's default DNS lookups and routes external queries directly
 * through Cloudflare (1.1.1.1, 1.0.0.1) and Google (8.8.8.8, 8.8.4.4).
 *
 * This bypasses ISP DNS blocks/poisoning (common on Indian ISPs for TMDB)
 * without requiring OS-level sudo access or router changes.
 */

/* eslint-disable @typescript-eslint/no-explicit-any -- dns.lookup has overloaded native signatures */

import dns from "node:dns";
import net from "node:net";

const BULLETPROOF_SERVERS = ["1.1.1.1", "1.0.0.1", "8.8.8.8", "8.8.4.4"];
const DNS_CACHE_TTL_MS = 5 * 60 * 1000;
const DNS_CACHE_MAX_ENTRIES = 256;

let initialized = false;

export function initBulletproofDns(): void {
  if (initialized) return;
  if (typeof process === "undefined" || !process.versions?.node) return;
  if (typeof (globalThis as Record<string, unknown>).Bun !== "undefined") return;
  // Cloud serverless environments (Netlify, Vercel, AWS Lambda) have native unrestricted DNS;
  // overriding dns.lookup with raw UDP 1.1.1.1/8.8.8.8 can fail or stall inside Lambda sandboxes.
  if (process.env.NETLIFY || process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME) {
    initialized = true;
    return;
  }

  try {
    const resolver = new dns.promises.Resolver({ timeout: 1500, tries: 2 });
    resolver.setServers(BULLETPROOF_SERVERS);

    const dnsCache = new Map<string, { addrs: string[]; at: number }>();
    const inflight = new Map<string, Promise<string[]>>();

    async function resolveCached(hostname: string, family: 4 | 6): Promise<string[]> {
      const key = `${family}:${hostname}`;
      const now = Date.now();
      const cached = dnsCache.get(key);
      if (cached && now - cached.at < DNS_CACHE_TTL_MS) {
        return cached.addrs;
      }

      const pending = inflight.get(key);
      if (pending) return pending;

      const p = (async () => {
        const addrs =
          family === 6 ? await resolver.resolve6(hostname) : await resolver.resolve4(hostname);
        if (addrs && addrs.length > 0) {
          if (dnsCache.has(key)) dnsCache.delete(key);
          else if (dnsCache.size >= DNS_CACHE_MAX_ENTRIES) {
            const oldest = dnsCache.keys().next().value;
            if (oldest !== undefined) dnsCache.delete(oldest);
          }
          dnsCache.set(key, { addrs, at: Date.now() });
        }
        return addrs;
      })().finally(() => {
        inflight.delete(key);
      });

      inflight.set(key, p);
      return p;
    }

    // Prefer IPv4 first to prevent 3-5s IPv6 timeout stalls on restricted networks
    if (dns.setDefaultResultOrder) {
      dns.setDefaultResultOrder("ipv4first");
    }

    const origLookup = dns.lookup.bind(dns);

    // Intercept dns.lookup (used by fetch, http.request, https.request, undici, and Vite dev proxy)
    // @ts-expect-error - overriding native dns.lookup with compatible signature
    dns.lookup = function (
      hostname: string,
      options: any,
      callback: (err: NodeJS.ErrnoException | null, address: any, family?: number) => void,
    ) {
      let cb = callback;
      let opts = options;
      if (typeof options === "function") {
        cb = options;
        opts = {};
      }

      // Bypass custom resolver for localhost, single-label internal hostnames, local domains, and raw IPs
      if (
        !hostname ||
        hostname === "localhost" ||
        !hostname.includes(".") ||
        hostname.endsWith(".localhost") ||
        hostname.endsWith(".local") ||
        hostname.endsWith(".internal") ||
        net.isIP(hostname)
      ) {
        return origLookup(hostname, opts, cb);
      }

      const requestedFamily =
        typeof opts === "number"
          ? opts
          : opts && typeof opts === "object"
            ? opts.family
            : undefined;
      const returnAll = Boolean(opts && typeof opts === "object" && opts.all);

      // If IPv6 is specifically requested
      if (requestedFamily === 6) {
        resolveCached(hostname, 6)
          .then((addrs) => {
            if (!addrs || addrs.length === 0) return origLookup(hostname, opts, cb);
            if (returnAll) {
              cb(
                null,
                addrs.map((a) => ({ address: a, family: 6 })),
              );
            } else {
              cb(null, addrs[0], 6);
            }
          })
          .catch(() => origLookup(hostname, opts, cb));
        return;
      }

      // Default: resolve IPv4 via Cloudflare / Google DNS with single-flight + 5m cache
      resolveCached(hostname, 4)
        .then((addrs) => {
          if (!addrs || addrs.length === 0) {
            return origLookup(hostname, opts, cb);
          }
          if (returnAll) {
            cb(
              null,
              addrs.map((a) => ({ address: a, family: 4 })),
            );
          } else {
            cb(null, addrs[0], 4);
          }
        })
        .catch(() => {
          // If custom DNS fails (e.g. offline or private intranet), fallback cleanly to OS resolver
          origLookup(hostname, opts, cb);
        });
    };

    initialized = true;
    console.log("[meowmovies] Bulletproof DNS active (Cloudflare 1.1.1.1 + Google 8.8.8.8)");
  } catch {
    // Fail gracefully so app still runs even in unusual runtime environments
  }
}

// Auto-initialize when imported in a Node.js process
initBulletproofDns();
