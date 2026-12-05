/**
 * Log drains: forward an app's build, deploy and runtime log lines to an HTTPS endpoint the customer runs (or a
 * log service's HTTP intake), as NDJSON with an HMAC signature, like Vercel's log drains. Pure.
 */
import { createHmac } from "node:crypto";
import { webhookUrlOk } from "@/lib/hosting/hostingAlerts";

export type DrainStream = "build" | "deploy" | "app";
export const DRAIN_STREAMS: readonly DrainStream[] = ["build", "deploy", "app"];
/** Lines per request; the rest of a large batch goes in the next request of the same check-in. */
export const DRAIN_MAX_LINES = 500;

export interface StoredDrain {
  /** Encrypted at rest; plain only inside the store while delivering. */
  url: string | null;
  secret: string | null;
  streams: DrainStream[];
  /** Whether the last delivery worked, so the cockpit can say so; changes are written only when it flips. */
  lastOk: boolean | null;
  lastError: string | null;
  lastAt: string | null;
}

export const EMPTY_DRAIN: StoredDrain = { url: null, secret: null, streams: [...DRAIN_STREAMS], lastOk: null, lastError: null, lastAt: null };

export function drainOf(raw: unknown): StoredDrain {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const streams = Array.isArray(o.streams) ? DRAIN_STREAMS.filter((s) => (o.streams as unknown[]).includes(s)) : [...DRAIN_STREAMS];
  return {
    url: typeof o.url === "string" && o.url ? o.url : null,
    secret: typeof o.secret === "string" && o.secret ? o.secret : null,
    streams,
    lastOk: typeof o.lastOk === "boolean" ? o.lastOk : null,
    lastError: typeof o.lastError === "string" ? o.lastError.slice(0, 200) : null,
    lastAt: typeof o.lastAt === "string" ? o.lastAt : null,
  };
}

export type DrainInputError = "invalid_drain_url" | "invalid_drain_streams";

/** `url`: a new https address, null to remove the drain, undefined to keep it. Streams must name at least one. */
export function applyDrainInput(current: StoredDrain, raw: Record<string, unknown>): { ok: true; drain: StoredDrain; urlChanged: boolean } | { ok: false; error: DrainInputError } {
  let url = current.url;
  let urlChanged = false;
  if (raw.url === null || raw.url === "") { url = null; urlChanged = current.url !== null; }
  else if (raw.url !== undefined) {
    if (typeof raw.url !== "string" || !webhookUrlOk(raw.url.trim())) return { ok: false, error: "invalid_drain_url" };
    url = raw.url.trim();
    urlChanged = true;
  }
  let streams = current.streams;
  if (raw.streams !== undefined) {
    if (!Array.isArray(raw.streams) || !raw.streams.every((s) => (DRAIN_STREAMS as readonly unknown[]).includes(s))) return { ok: false, error: "invalid_drain_streams" };
    streams = DRAIN_STREAMS.filter((s) => (raw.streams as unknown[]).includes(s));
    if (!streams.length) return { ok: false, error: "invalid_drain_streams" };
  }
  return { ok: true, drain: { ...current, url, streams, ...(urlChanged ? { lastOk: null, lastError: null, lastAt: null } : {}) }, urlChanged };
}

export interface DrainLine { rolloutId: string; stream: DrainStream; text: string; slot: string; environment: string | null; commitSha: string; kind: string }

/** NDJSON body, oldest first: one JSON object per line, with V19's identifiers and the log line itself. */
export function drainBody(app: { id: string; slug: string }, lines: DrainLine[], at: Date): string {
  return lines.map((l) => JSON.stringify({
    timestamp: at.toISOString(), source: "v19-hosting", app: app.slug, appId: app.id, environment: l.environment, slot: l.slot,
    deploymentId: l.rolloutId, kind: l.kind, commit: l.commitSha, stream: l.stream, message: l.text,
  })).join("\n") + "\n";
}

/** Signature header value: hex HMAC-SHA256 of the exact body, like the alert webhooks. */
export function drainSignature(body: string, secret: string): string {
  return `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
}

export function drainView(d: StoredDrain, hint: (url: string | null) => string | null) {
  return { url: hint(d.url), streams: d.streams, lastOk: d.lastOk, lastError: d.lastError, lastAt: d.lastAt };
}
