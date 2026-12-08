/**
 * V19 Hosting request logs, like Vercel's request logs: each request an app answered with an error or slowly, plus a
 * sample of the rest, searchable by status, path, environment and time. Pure; hostingRequestLogStore.ts reads.
 *
 * Honesty: every minute the server keeps up to 30 server errors, 10 client errors and 10 slow requests per app
 * environment and samples 10 of the rest, so the view says how many of the period's errors it actually holds
 * (from the per-minute traffic counts) instead of implying it shows every request.
 */
import type { RequestLogKind } from "@/lib/hosting/hostingOps";

export const REQUEST_RANGES = { "1h": 3_600_000, "24h": 86_400_000, "3d": 3 * 86_400_000 } as const;
export type RequestRange = keyof typeof REQUEST_RANGES;
export type RequestStatusFilter = "all" | "5xx" | "4xx" | "slow";
export const REQUEST_PAGE = 200;

export type RequestFilters = { range: RequestRange; status: RequestStatusFilter; environment: string | "all"; find: string; before: RequestCursor | null };
/** Where the next page starts: the last line shown, by time then id (lines are newest first). */
export type RequestCursor = { at: number; id: bigint };
export const cursorOf = (at: Date, id: bigint) => `${at.getTime()}_${id}`;

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** Reads the filters from a query string, falling back to safe defaults for anything odd. */
export function parseRequestFilters(q: URLSearchParams): RequestFilters {
  const r = q.get("range");
  const st = q.get("status");
  const env = q.get("environment");
  const before = q.get("before");
  return {
    range: r && r in REQUEST_RANGES ? (r as RequestRange) : "24h",
    status: st === "5xx" || st === "4xx" || st === "slow" ? st : "all",
    environment: env && (env === "all" || env === "previews" || ID_RE.test(env)) ? env : "all",
    find: (q.get("find") ?? "").replace(/[^\x21-\x7E ]/g, "").trim().slice(0, 120),
    before: parseCursor(before),
  };
}

/** What a typed search means: a status code ("502", "5xx"), a method ("POST"), or text in the path. */
export function searchTerms(find: string): { status: number | null; statusClass: number | null; method: string | null; path: string | null } {
  const out = { status: null as number | null, statusClass: null as number | null, method: null as string | null, path: null as string | null };
  const rest: string[] = [];
  for (const w of find.split(/\s+/).filter(Boolean)) {
    if (/^[1-5]\d\d$/.test(w)) out.status = Number(w);
    else if (/^[1-5]xx$/i.test(w)) out.statusClass = Number(w[0]);
    else if (/^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/i.test(w)) out.method = w.toUpperCase();
    else rest.push(w);
  }
  if (rest.length) out.path = rest.join(" ");
  return out;
}

export type KindCounts = Record<RequestLogKind, number>;

/**
 * One sentence on how much of the period the log holds. `kept` counts the log's lines per kind; `served` is what the
 * traffic counts say the app answered in the same period and environments (null when they couldn't be read).
 */
function parseCursor(v: string | null): RequestCursor | null {
  const m = v ? /^(\d{1,15})_(\d{1,19})$/.exec(v) : null;
  return m ? { at: Number(m[1]), id: BigInt(m[2]!) } : null;
}

export function coverageSentence(kept: KindCounts, served: { requests: number; status5xx: number; status4xx: number } | null, rangeLabel: string): string {
  const total = kept.error + kept.client + kept.slow + kept.sample;
  if (!total && (!served || !served.requests)) return `No requests in the ${rangeLabel}.`;
  if (!total) return `No requests were logged in the ${rangeLabel}; servers older than agent 0.9.0 don't send request logs yet.`;
  const parts: string[] = [];
  // Served totals come from the per-minute traffic counts; they can trail the logged lines by a minute, so a
  // logged line always counts even when the totals don't show it yet.
  const errorsServed = Math.max(served?.status5xx ?? 0, kept.error);
  const clientServed = Math.max(served?.status4xx ?? 0, kept.client);
  if (errorsServed > 0) parts.push(kept.error >= errorsServed ? `all ${plural(errorsServed, "server error")}` : `${kept.error.toLocaleString("en-US")} of ${plural(errorsServed, "server error")} (at most 30 a minute are kept)`);
  else if (served) parts.push("no server errors");
  if (clientServed > 0) parts.push(kept.client >= clientServed ? `all ${plural(clientServed, "client error")}` : `${kept.client.toLocaleString("en-US")} of ${plural(clientServed, "client error")}`);
  if (kept.slow) parts.push(plural(kept.slow, "slow request"));
  const sample = kept.sample ? `, plus a sample of ${plural(kept.sample, "other request")}` : "";
  const of = served && served.requests ? ` out of ${served.requests.toLocaleString("en-US")} served` : "";
  return `Holds ${parts.join(", ") || plural(total, "request")}${sample}${of} in the ${rangeLabel}.`;
}

function plural(n: number, word: string): string {
  return `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`;
}

export const RANGE_LABEL: Record<RequestRange, string> = { "1h": "last hour", "24h": "last 24 hours", "3d": "last 3 days" };
