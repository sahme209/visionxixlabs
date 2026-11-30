import { isIP } from "node:net";

/**
 * The IPv4 address inside an IPv4-mapped IPv6 address, in either spelling: "::ffff:127.0.0.1" or
 * the form URL parsing produces, "::ffff:7f00:1". Null for anything else.
 */
export function mappedIpv4(ip: string): string | null {
  const x = ip.toLowerCase();
  // IPv4-mapped (::ffff:a.b.c.d) and NAT64 well-known prefix (64:ff9b::a.b.c.d) both carry an
  // IPv4 address a gateway may connect to.
  const prefix = x.startsWith("::ffff:") ? "::ffff:" : x.startsWith("64:ff9b::") ? "64:ff9b::" : null;
  if (!prefix) return null;
  const rest = x.slice(prefix.length);
  if (isIP(rest) === 4) return rest;
  const m = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(rest);
  if (!m) return null;
  const hi = parseInt(m[1], 16); const lo = parseInt(m[2], 16);
  return [hi >> 8, hi & 255, lo >> 8, lo & 255].join(".");
}

/** True for addresses an outside server must never make V19 call: private, loopback, link-local, CGNAT, multicast, unspecified. */
export function isNonPublicAddress(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) {
    const [a, b] = ip.split(".").map(Number);
    const c = Number(ip.split(".")[2]);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224
      // Special-use ranges (RFC 6890): protocol assignments, documentation, benchmarking, 6to4 relay.
      || (a === 192 && b === 0 && (c === 0 || c === 2)) || (a === 192 && b === 88 && c === 99)
      || (a === 198 && (b === 18 || b === 19)) || (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113);
  }
  if (v === 6) {
    const x = ip.toLowerCase();
    if (x === "::1" || x === "::") return true;
    const mapped = mappedIpv4(x);
    if (mapped) return isNonPublicAddress(mapped);
    if (x.startsWith("::ffff:") || x.startsWith("64:ff9b:")) return true;
    if (x.startsWith("2002:")) return true; // 6to4 embeds an IPv4 address; never a webhook target
    if (x.startsWith("2001:0:") || x.startsWith("2001::")) return true; // Teredo embeds an IPv4 address
    if (x.startsWith("2001:db8:") || x.startsWith("2001:db8::") || x.startsWith("100::") || x.startsWith("100:0:")) return true; // documentation, discard
    return /^f[cd]/.test(x) || /^fe[89ab]/.test(x) || x.startsWith("ff");
  }
  return true;
}

/** Loopback or unspecified: 127.0.0.0/8, 0.0.0.0/8, ::1, ::, and their IPv4-mapped forms. */
export function isLoopbackAddress(ip: string): boolean {
  const x = ip.toLowerCase();
  if (isIP(x) === 4) return x.startsWith("127.") || x.startsWith("0.");
  if (x === "::1" || x === "::") return true;
  const mapped = mappedIpv4(x);
  return mapped !== null && isLoopbackAddress(mapped);
}
