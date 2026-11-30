/**
 * The caller's IP address for API-key IP allowlists and rate limits.
 *
 * X-Forwarded-For is a list that every proxy appends to, and a client can put anything at the
 * front. On Vercel the platform overwrites the header with the real client address, so the first
 * entry is trustworthy there. Anywhere else (a self-hosted server), only the entries added by your
 * own proxies can be trusted: set V19_TRUSTED_PROXY_HOPS to how many proxies sit in front of V19
 * (default 1) and V19 reads the address that many hops from the right. With 0 it ignores the
 * header and uses X-Real-IP only.
 */
export function clientIp(req: { headers: { get(name: string): string | null } }): string | null {
  const forwarded = req.headers.get("x-forwarded-for");
  const realIp = req.headers.get("x-real-ip")?.trim() || null;
  const entries = forwarded ? forwarded.split(",").map((e) => e.trim()).filter(Boolean) : [];
  if (process.env.VERCEL) return entries[0] ?? realIp;
  const hops = Number.parseInt(process.env.V19_TRUSTED_PROXY_HOPS ?? "1", 10);
  if (!Number.isFinite(hops) || hops <= 0) return realIp;
  return entries.length >= hops ? entries[entries.length - hops] : realIp;
}
