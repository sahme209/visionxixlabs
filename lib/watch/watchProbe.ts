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

export type Prober = (check: { url: string; method: string; timeoutMs: number; mustContain: string | null }) => Promise<ProbeResult>;

export const probe: Prober = (check) => new Promise<ProbeResult>((resolve) => {
  if (!checkUrlOk(check.url)) return resolve({ kind: "error", failure: "invalid_url", latencyMs: null });
  const started = performance.now();
  let settled = false;
  const done = (r: ProbeResult) => { if (!settled) { settled = true; resolve(r); } };
  const req = request(check.url, { method: check.method, lookup: guardedLookup, headers: { "User-Agent": WATCH_USER_AGENT, Accept: "*/*" }, timeout: check.timeoutMs }, (res) => {
    const status = res.statusCode ?? 0;
    if (!check.mustContain || check.method === "HEAD") {
      res.resume();
      done({ kind: "response", status, latencyMs: performance.now() - started, body: null });
      req.destroy();
      return;
    }
    const chunks: Buffer[] = []; let size = 0;
    res.on("data", (c: Buffer) => {
      chunks.push(c); size += c.length;
      if (size >= MAX_BODY) { done({ kind: "response", status, latencyMs: performance.now() - started, body: Buffer.concat(chunks).subarray(0, MAX_BODY).toString("utf8") }); req.destroy(); }
    });
    res.on("end", () => done({ kind: "response", status, latencyMs: performance.now() - started, body: Buffer.concat(chunks).toString("utf8") }));
    res.on("error", () => done({ kind: "error", failure: "connection_failed", latencyMs: null }));
  });
  req.on("timeout", () => { done({ kind: "error", failure: "timeout", latencyMs: check.timeoutMs }); req.destroy(); });
  req.on("error", (e) => done({ kind: "error", failure: e instanceof BlockedAddress || (e as Error).message === "blocked_address" ? "blocked_address" : "connection_failed", latencyMs: null }));
  // A whole-run deadline as well: a slow trickle of body bytes must not keep the run going.
  setTimeout(() => { done({ kind: "error", failure: "timeout", latencyMs: check.timeoutMs }); req.destroy(); }, check.timeoutMs + 500).unref();
  req.end();
});
