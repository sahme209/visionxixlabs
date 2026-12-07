import "server-only";
/**
 * Reads a Live truth version address once: HTTPS only, GET, redirects not followed, the same public-address guard as
 * V19 Watch checks (watchProbe.ts), at most 16 KB of body and one named header. Nothing else from the answer is kept.
 */
import { request } from "node:https";
import { checkUrlOk } from "./watchKernel";
import { BlockedAddress, guardedLookup, WATCH_USER_AGENT } from "./watchProbe";
import { MAX_BODY_BYTES, type VersionAnswer } from "./liveTruth";

export type VersionProber = (source: { versionUrl: string; headerName: string | null; timeoutMs?: number }) => Promise<VersionAnswer>;

export const readVersion: VersionProber = ({ versionUrl, headerName, timeoutMs = 5000 }) => new Promise<VersionAnswer>((resolve) => {
  if (!checkUrlOk(versionUrl)) return resolve({ kind: "error", failure: "invalid_url" });
  let settled = false;
  const done = (r: VersionAnswer) => { if (!settled) { settled = true; resolve(r); } };
  const req = request(versionUrl, { method: "GET", lookup: guardedLookup, headers: { "User-Agent": WATCH_USER_AGENT, Accept: "application/json, text/plain;q=0.9, */*;q=0.1" }, timeout: timeoutMs }, (res) => {
    const status = res.statusCode ?? 0;
    const raw = headerName ? res.headers[headerName] : undefined;
    const header = Array.isArray(raw) ? raw.join(",") : raw ?? null;
    if (headerName) { res.resume(); done({ kind: "response", status, header: header ? header.slice(0, 200) : null, body: null }); req.destroy(); return; }
    const chunks: Buffer[] = []; let size = 0;
    res.on("data", (c: Buffer) => {
      chunks.push(c); size += c.length;
      if (size >= MAX_BODY_BYTES) { done({ kind: "response", status, header: null, body: Buffer.concat(chunks).subarray(0, MAX_BODY_BYTES).toString("utf8") }); req.destroy(); }
    });
    res.on("end", () => done({ kind: "response", status, header: null, body: Buffer.concat(chunks).toString("utf8") }));
    res.on("error", () => done({ kind: "error", failure: "connection_failed" }));
  });
  req.on("timeout", () => { done({ kind: "error", failure: "timeout" }); req.destroy(); });
  req.on("error", (e) => done({ kind: "error", failure: e instanceof BlockedAddress || (e as Error).message === "blocked_address" ? "blocked_address" : "connection_failed" }));
  setTimeout(() => { done({ kind: "error", failure: "timeout" }); req.destroy(); }, timeoutMs + 500).unref();
  req.end();
});
