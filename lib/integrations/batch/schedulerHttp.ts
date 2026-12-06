import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import { unsafeAddress } from "@/lib/integrations/airflow/airflowClient";

/**
 * One HTTPS transport for every batch scheduler adapter.
 *
 * - HTTPS only, no redirects followed, 20 s deadline, 2 MiB response cap.
 * - The address is checked at CONNECT time (not only at save time), so a DNS
 *   answer that changes to a private address is refused before any byte is sent.
 * - An optional PEM CA bundle lets a Kubernetes API server with its own CA be
 *   verified instead of switching verification off (which is never possible).
 *
 * Tests and the live harness inject their own transport through the same type.
 */
export type SchedulerRequest = { method: "GET" | "POST" | "PUT" | "PATCH"; url: string; headers?: Record<string, string>; body?: unknown };
export type SchedulerTransport = (request: SchedulerRequest) => Promise<{ status: number; body: unknown }>;

const MAX_BYTES = 2 * 1024 * 1024;
const TIMEOUT_MS = 20_000;

function safeLookup(hostname: string, options: object, callback: (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void) {
  dnsLookup(hostname, { ...options, all: true, verbatim: true }, (err, addresses) => {
    if (err) return callback(err, "");
    const list = addresses as LookupAddress[];
    if (list.length === 0 || list.some((a) => unsafeAddress(a.address))) return callback(Object.assign(new Error("scheduler_private_host_blocked"), { code: "EPRIVATE" }), "");
    if ((options as { all?: boolean }).all) return callback(null, list);
    callback(null, list[0].address, list[0].family);
  });
}

export function httpsTransport(options: { ca?: string } = {}): SchedulerTransport {
  return (req) => new Promise((resolve, reject) => {
    let url: URL;
    try { url = new URL(req.url); } catch { return reject(new Error("scheduler_url_invalid")); }
    if (url.protocol !== "https:" || url.username || url.password) return reject(new Error("scheduler_https_url_required"));
    if (isIP(url.hostname) && unsafeAddress(url.hostname)) return reject(new Error("scheduler_private_host_blocked"));
    const payload = req.body === undefined ? undefined : Buffer.from(JSON.stringify(req.body));
    const r = httpsRequest(url, {
      method: req.method,
      headers: { accept: "application/json", ...(payload ? { "content-type": "application/json", "content-length": String(payload.length) } : {}), ...req.headers },
      lookup: safeLookup as never,
      ...(options.ca ? { ca: options.ca } : {}),
      timeout: TIMEOUT_MS,
    }, (res) => {
      const chunks: Buffer[] = []; let size = 0;
      res.on("data", (c: Buffer) => { size += c.length; if (size > MAX_BYTES) { r.destroy(new Error("scheduler_response_too_large")); return; } chunks.push(c); });
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let body: unknown = null;
        if (text) { try { body = JSON.parse(text); } catch { body = null; } }
        resolve({ status: res.statusCode ?? 0, body });
      });
      res.on("error", reject);
    });
    r.on("timeout", () => r.destroy(new Error("scheduler_timeout")));
    r.on("error", (e) => reject(e instanceof Error && /^scheduler_/.test(e.message) ? e : new Error("scheduler_unreachable")));
    if (payload) r.write(payload);
    r.end();
  });
}

/** Turns a provider HTTP status into a stable error code; 2xx returns the body. */
export async function call(transport: SchedulerTransport, prefix: string, req: SchedulerRequest): Promise<unknown> {
  const { status, body } = await transport(req);
  if (status === 401 || status === 403) throw new Error(`${prefix}_access_denied:${status}`);
  if (status === 404) throw new Error(`${prefix}_not_found:404`);
  if (status === 429) throw new Error(`${prefix}_rate_limited:429`);
  if (status < 200 || status >= 300) throw new Error(`${prefix}_api_failed:${status}`);
  return body;
}

/** Validates a public HTTPS base URL. `path` decides which paths are allowed; the result has no trailing slash. */
export async function validateSchedulerUrl(value: string, prefix: string, path: RegExp, resolve: (host: string) => Promise<string[]>): Promise<string> {
  let url: URL;
  try { url = new URL(value); } catch { throw new Error(`${prefix}_url_invalid`); }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) throw new Error(`${prefix}_https_url_required`);
  const raw = value.match(/^https:\/\/[^\\/?#\s]+([^?#\s]*)$/i);
  if (!raw || !path.test(raw[1])) throw new Error(`${prefix}_base_url_invalid`);
  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (hostname === "localhost" || /\.(localhost|local|internal|svc|cluster\.local)$/.test(hostname)) throw new Error(`${prefix}_private_host_blocked`);
  const addresses = isIP(hostname) ? [hostname] : await resolve(hostname);
  if (addresses.length === 0 || addresses.some(unsafeAddress)) throw new Error(`${prefix}_private_host_blocked`);
  return `${url.origin}${raw[1].replace(/\/$/, "")}`;
}

export const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
export const str = (v: unknown, max = 200): string | null => (typeof v === "string" && v.length > 0 && v.length <= max ? v : null);
export const isoTime = (v: unknown): string | null => {
  if (typeof v === "number" && Number.isFinite(v) && v > 0) return new Date(v).toISOString();
  return typeof v === "string" && v.length <= 40 && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null;
};
