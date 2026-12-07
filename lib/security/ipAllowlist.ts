/**
 * API key IP allowlists. A key with allowed ranges authenticates only from a source IP inside
 * one of them; a key without ranges works from anywhere, as before. Uses Node's BlockList for
 * IPv4 and IPv6 CIDR matching. An IPv4 address seen as IPv4-mapped IPv6 (::ffff:a.b.c.d) is
 * matched as IPv4.
 */
import { BlockList, isIP } from "node:net";

import { MAX_ALLOWED_CIDRS } from "./ipAllowlistLimits";
export { MAX_ALLOWED_CIDRS };

export type ParsedCidrs = { ok: true; cidrs: string[] } | { ok: false; error: "allowed_ips_invalid"; entry?: string };

/** Accepts a list or a comma/space/newline separated string; a bare address becomes /32 or /128. */
export function parseAllowedCidrs(input: unknown): ParsedCidrs {
  if (input === undefined || input === null || input === "") return { ok: true, cidrs: [] };
  const parts = Array.isArray(input) ? input : typeof input === "string" ? input.split(/[\s,]+/) : null;
  if (!parts) return { ok: false, error: "allowed_ips_invalid" };
  const out: string[] = [];
  for (const raw of parts) {
    if (typeof raw !== "string") return { ok: false, error: "allowed_ips_invalid" };
    const entry = raw.trim();
    if (!entry) continue;
    const m = /^([^/]+)(?:\/(\d{1,3}))?$/.exec(entry);
    const family = m ? isIP(m[1]) : 0;
    if (!m || !family) return { ok: false, error: "allowed_ips_invalid", entry: entry.slice(0, 64) };
    const max = family === 4 ? 32 : 128;
    const prefix = m[2] === undefined ? max : Number(m[2]);
    if (prefix < (family === 4 ? 8 : 16) || prefix > max) return { ok: false, error: "allowed_ips_invalid", entry: entry.slice(0, 64) };
    const normalized = `${m[1].toLowerCase()}/${prefix}`;
    if (!out.includes(normalized)) out.push(normalized);
  }
  if (out.length > MAX_ALLOWED_CIDRS) return { ok: false, error: "allowed_ips_invalid" };
  return { ok: true, cidrs: out };
}

/** True when the key has no ranges, or the source IP is inside one. A missing or unparsable IP never matches a restricted key. */
export function ipAllowed(cidrs: readonly string[], sourceIp: string | null): boolean {
  if (cidrs.length === 0) return true;
  if (!sourceIp) return false;
  let ip = sourceIp.trim();
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(ip);
  if (mapped) ip = mapped[1];
  const family = isIP(ip);
  if (!family) return false;
  const list = new BlockList();
  for (const c of cidrs) {
    const [addr, bits] = c.split("/");
    const f = isIP(addr);
    if (!f) continue;
    try { list.addSubnet(addr, Number(bits), f === 4 ? "ipv4" : "ipv6"); } catch { /* skip a malformed stored entry */ }
  }
  return list.check(ip, family === 4 ? "ipv4" : "ipv6");
}
