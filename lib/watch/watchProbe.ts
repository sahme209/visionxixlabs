import "server-only";
/**
 * One V19 Watch HTTP check run. HTTPS only, redirects are not followed (a 3xx is the answer), the body is read up to
 * 64 KB and only when the check looks for text. The host name is resolved inside the connection and every address
 * must be public, so a DNS answer that changes between saving and running can never reach a private network.
 */
import { request } from "node:https";
import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import type { LookupFunction } from "node:net";
import { addressAllowed, checkUrlOk, type ProbeResult } from "./watchKernel";

const MAX_BODY = 64 * 1024;
export const WATCH_USER_AGENT = "V19-Watch/1.0 (+https://visionxixlabs.com)";

export class BlockedAddress extends Error {}

export const guardedLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (err, addresses: LookupAddress[]) => {
    if (err) return callback(err, "", 4);
    if (!addressAllowed(addresses.map((a) => a.address))) return callback(new BlockedAddress("blocked_address"), "", 4);
    if (options && (options as { all?: boolean }).all) return (callback as unknown as (e: null, a: LookupAddress[]) => void)(null, addresses);
    callback(null, addresses[0]!.address, addresses[0]!.family);
  });
};

export type Prober = (check: { url: string; method: string; timeoutMs: number; mustContain: string | null; headers?: ReadonlyArray<{ name: string; value: string }>; readBody?: boolean }) => Promise<ProbeResult>;

/** When the server's certificate stops being valid, read from the TLS connection itself. Null when not readable. */
function certValidTo(res: { socket?: unknown }): Date | null {
  try {
    const sock = res.socket as { getPeerCertificate?: () => { valid_to?: string } } | undefined;
    const raw = sock?.getPeerCertificate?.()?.valid_to;
    const at = raw ? new Date(raw) : null;
    return at && !Number.isNaN(at.getTime()) ? at : null;
  } catch { return null; }
}

export const probe: Prober = (check) => new Promise<ProbeResult>((resolve) => {
  if (!checkUrlOk(check.url)) return resolve({ kind: "error", failure: "invalid_url", latencyMs: null });
  const started = performance.now();
  let settled = false;
  const done = (r: ProbeResult) => { if (!settled) { settled = true; resolve(r); } };
  // The person's headers first, V19's own User-Agent last unless they set one.
  const headers: Record<string, string> = { Accept: "*/*" };
  for (const h of check.headers ?? []) headers[h.name] = h.value;
  if (!Object.keys(headers).some((k) => k.toLowerCase() === "user-agent")) headers["User-Agent"] = WATCH_USER_AGENT;
  const req = request(check.url, { method: check.method, lookup: guardedLookup, headers, timeout: check.timeoutMs }, (res) => {
    const status = res.statusCode ?? 0;
    const cert = certValidTo(res);
    if (!(check.readBody ?? Boolean(check.mustContain)) || check.method === "HEAD") {
      res.resume();
      done({ kind: "response", status, latencyMs: performance.now() - started, body: null, certValidTo: cert });
      req.destroy();
      return;
    }
    const chunks: Buffer[] = []; let size = 0;
    res.on("data", (c: Buffer) => {
      chunks.push(c); size += c.length;
      if (size >= MAX_BODY) { done({ kind: "response", status, latencyMs: performance.now() - started, body: Buffer.concat(chunks).subarray(0, MAX_BODY).toString("utf8"), certValidTo: cert }); req.destroy(); }
    });
    res.on("end", () => done({ kind: "response", status, latencyMs: performance.now() - started, body: Buffer.concat(chunks).toString("utf8"), certValidTo: cert }));
    res.on("error", () => done({ kind: "error", failure: "connection_failed", latencyMs: null }));
  });
  req.on("timeout", () => { done({ kind: "error", failure: "timeout", latencyMs: check.timeoutMs }); req.destroy(); });
  req.on("error", (e) => done({ kind: "error", failure: e instanceof BlockedAddress || (e as Error).message === "blocked_address" ? "blocked_address" : "connection_failed", latencyMs: null }));
  // A whole-run deadline as well: a slow trickle of body bytes must not keep the run going.
  setTimeout(() => { done({ kind: "error", failure: "timeout", latencyMs: check.timeoutMs }); req.destroy(); }, check.timeoutMs + 500).unref();
  req.end();
});
