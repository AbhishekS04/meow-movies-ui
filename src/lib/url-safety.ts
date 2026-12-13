/**
 * url-safety.ts
 * Shared SSRF and URL/host validation helpers (zero Node-only imports;
 * safe across Node, Bun, Cloudflare Workers, and browser bundles).
 */

const MULTI_LABEL_HOST_RE =
  /^[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(\.[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;

const IPV4_DECIMAL_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const NUMERIC_LABEL_RE = /^(?:0x[0-9a-f]+|0[0-7]*|\d+)$/i;

function isPrivateOrReservedIpv4Tuple(a: number, b: number, c: number, d: number): boolean {
  if (a > 255 || b > 255 || c > 255 || d > 255) return true;
  if (a === 0 || a === 10 || a === 127) return true; // "this" network, RFC1918, loopback
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT (RFC 6598)
  if (a === 169 && b === 254) return true; // link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true; // IETF protocol / TEST-NET-1
  if (a === 192 && b === 168) return true; // RFC1918
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
  if (a >= 224) return true; // multicast & reserved (224.0.0.0/4+)
  return false;
}

/**
 * Returns true if the hostname is loopback, private, link-local, metadata,
 * single-label intranet, shorthand/obfuscated IP, or otherwise unsafe for outbound server fetches.
 */
export function isPrivateOrLoopbackHost(
  hostname: string,
  allowLocalhostInNonProd = false,
): boolean {
  const h = hostname
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.+$/, "");
  if (!h) return true;

  const isProd = typeof process !== "undefined" && process.env?.NODE_ENV === "production";
  if (h === "localhost" && allowLocalhostInNonProd && !isProd) {
    return false;
  }

  if (
    h === "localhost" ||
    h === "0.0.0.0" ||
    h === "::1" ||
    h === "::" ||
    h.endsWith(".local") ||
    h.endsWith(".internal") ||
    h.endsWith(".localhost") ||
    h.endsWith(".localdomain")
  ) {
    return true;
  }

  // IPv6 literals (including IPv4-mapped ::ffff:a.b.c.d, ::ffff:7f00:1, and IPv4-compatible ::a.b.c.d)
  if (h.includes(":")) {
    const cleanV6 = h.split("%")[0] ?? h;
    if (/^(?:0+:){0,7}0*1?$/.test(cleanV6) || cleanV6 === "::" || cleanV6 === "::1") {
      return true;
    }
    const v4Suffix = cleanV6.match(/^::(?:ffff:)?(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (v4Suffix) {
      return isPrivateOrReservedIpv4Tuple(
        Number(v4Suffix[1]),
        Number(v4Suffix[2]),
        Number(v4Suffix[3]),
        Number(v4Suffix[4]),
      );
    }
    const v4HexSuffix = cleanV6.match(/^::(?:ffff:)?([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (v4HexSuffix) {
      const hi = parseInt(v4HexSuffix[1], 16);
      const lo = parseInt(v4HexSuffix[2], 16);
      return isPrivateOrReservedIpv4Tuple((hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff, lo & 0xff);
    }
    if (
      cleanV6.startsWith("fc") ||
      cleanV6.startsWith("fd") ||
      /^fe[89ab]/.test(cleanV6) ||
      cleanV6.startsWith("ff")
    ) {
      return true;
    }
    return false;
  }

  // Block single-label hosts (including decimal/hex/octal IPs like 2130706433 or 0x7f000001)
  if (!h.includes(".")) {
    return true;
  }

  // Canonical IPv4 dotted decimal
  const ipv4 = h.match(IPV4_DECIMAL_RE);
  if (ipv4) {
    // Reject leading zeros (octal ambiguity)
    if ([ipv4[1], ipv4[2], ipv4[3], ipv4[4]].some((seg) => seg.length > 1 && seg.startsWith("0"))) {
      return true;
    }
    return isPrivateOrReservedIpv4Tuple(
      Number(ipv4[1]),
      Number(ipv4[2]),
      Number(ipv4[3]),
      Number(ipv4[4]),
    );
  }

  // Block shorthand / hex / octal IPv4 forms like 127.1 or 0x7f.0.0.1
  const labels = h.split(".");
  if (labels.every((l) => NUMERIC_LABEL_RE.test(l))) {
    return true;
  }

  return false;
}

export function isValidPublicHttpUrl(
  value: string,
  options: {
    requireHttps?: boolean;
    allowLocalhostInNonProd?: boolean;
    maxLength?: number;
  } = {},
): boolean {
  const maxLength = options.maxLength ?? 512;
  if (!value || typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLength) return false;
  try {
    const u = new URL(trimmed);
    if (options.requireHttps) {
      if (u.protocol !== "https:") return false;
    } else if (u.protocol !== "http:" && u.protocol !== "https:") {
      return false;
    }
    if (u.username || u.password) return false;
    if (isPrivateOrLoopbackHost(u.hostname, Boolean(options.allowLocalhostInNonProd))) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function isTrustedYouTubeOrigin(origin: string): boolean {
  if (!origin) return false;
  try {
    const u = new URL(origin);
    if (u.protocol !== "https:") return false;
    const host = u.hostname.toLowerCase();
    return (
      host === "youtube.com" ||
      host.endsWith(".youtube.com") ||
      host === "youtube-nocookie.com" ||
      host.endsWith(".youtube-nocookie.com")
    );
  } catch {
    return false;
  }
}

export function isValidPublicHost(host: string): boolean {
  if (!host || typeof host !== "string") return false;
  const trimmed = host.trim();
  if (!trimmed || trimmed.length > 253) return false;

  const colonIdx = trimmed.lastIndexOf(":");
  let hostname = trimmed;
  if (colonIdx !== -1) {
    hostname = trimmed.slice(0, colonIdx);
    const portStr = trimmed.slice(colonIdx + 1);
    if (!/^\d{1,5}$/.test(portStr)) return false;
    const port = Number(portStr);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return false;
  }

  if (!MULTI_LABEL_HOST_RE.test(hostname)) return false;
  const tld = hostname.split(".").pop() ?? "";
  if (/^\d+$/.test(tld)) return false;
  return !isPrivateOrLoopbackHost(hostname, false);
}
