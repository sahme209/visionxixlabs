/**
 * V19 Hosting runtime logs, like Vercel's runtime logs: what each live app printed, searchable by level, environment,
 * time and text, and the lines printed around one request. Pure; hostingRuntimeLogStore.ts reads.
 *
 * Honesty: every minute the server keeps up to 60 lines per app environment (errors first, secrets masked) and says
 * how many it left out; those "left out" markers are always shown, so the view never implies it holds every line.
 */
import { REQUEST_RANGES, type RequestCursor, type RequestRange } from "@/lib/hosting/hostingRequestLog";

export const RUNTIME_PAGE = 200;
/** How far either side of a request "around this request" looks. */
export const AROUND_MS = 30_000;
export type RuntimeLevelFilter = "all" | "error" | "warn";
export type RuntimeFilters = {
  range: RequestRange;
  level: RuntimeLevelFilter;
  environment: string | "all";
  find: string;
  before: RequestCursor | null;
  /** A request's time (ms): only lines within 30 s of it, from `slot` when given. */
  around: number | null;
  slot: string | null;
  /** Only the lines of one issue (hostingErrorGroups.fingerprint). */
  issue: string | null;
};

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const SLOT_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;

/** Reads the filters from a query string, falling back to safe defaults for anything odd. */
export function parseRuntimeFilters(q: URLSearchParams, now = Date.now()): RuntimeFilters {
  const r = q.get("range");
  const lv = q.get("level");
  const env = q.get("environment");
  const before = q.get("before");
  const m = before ? /^(\d{1,15})_(\d{1,19})$/.exec(before) : null;
  const aroundRaw = Number(q.get("around"));
  const around = Number.isFinite(aroundRaw) && aroundRaw > 0 && aroundRaw <= now + 120_000 && aroundRaw >= now - REQUEST_RANGES["3d"] - AROUND_MS ? Math.floor(aroundRaw) : null;
  const slot = q.get("slot");
  const issue = q.get("issue");
  return {
    range: r && r in REQUEST_RANGES ? (r as RequestRange) : "24h",
    level: lv === "error" || lv === "warn" ? lv : "all",
    environment: env && (env === "all" || env === "previews" || ID_RE.test(env)) ? env : "all",
    find: (q.get("find") ?? "").replace(/[^\x20-\x7E]/g, "").trim().slice(0, 120),
    before: m ? { at: Number(m[1]), id: BigInt(m[2]!) } : null,
    around,
    slot: around !== null && slot && SLOT_RE.test(slot) ? slot : null,
    issue: issue && /^[0-9a-f]{16}$/.test(issue) ? issue : null,
  };
}

/** The words a search must all contain (case-insensitive), at most 6. */
export function findWords(find: string): string[] {
  return find.split(/\s+/).filter(Boolean).slice(0, 6);
}

/** The time window the filters read: the range, or 30 s either side of one request. */
export function runtimeWindow(f: RuntimeFilters, now: number): { from: Date; to: Date | null } {
  if (f.around !== null) return { from: new Date(f.around - AROUND_MS), to: new Date(f.around + AROUND_MS) };
  return { from: new Date(now - REQUEST_RANGES[f.range]), to: null };
}

export type RuntimeCounts = { error: number; warn: number; info: number; dropped: number; droppedLines: number };

/** One sentence on what the log holds for the period, honest about the 60-a-minute cap. */
export function runtimeSentence(c: RuntimeCounts, label: string): string {
  const total = c.error + c.warn + c.info;
  if (!total && !c.dropped) return `Nothing was printed in the ${label}; servers older than agent 0.10.0 don't send runtime logs yet.`;
  const parts: string[] = [];
  if (c.error) parts.push(plural(c.error, "error"));
  if (c.warn) parts.push(plural(c.warn, "warning"));
  parts.push(plural(c.info, "other line"));
  const left = c.droppedLines ? ` ${plural(c.droppedLines, "more line")} ${c.droppedLines === 1 ? "was" : "were"} left out in busy minutes (at most 60 a minute are kept, errors first).` : " Nothing was left out.";
  return `Holds ${parts.join(", ")} in the ${label}.${left}`;
}

/** The count a "left out" marker line carries ("12 more lines this minute…"). */
export function droppedCount(text: string): number {
  const m = /^(\d{1,7}) more line/.exec(text);
  return m ? Number(m[1]) : 0;
}

/** Said without a clock time: the page shows times in the viewer's zone, the server doesn't know it. */
export function aroundLabel(): string {
  return "30 seconds either side of this request";
}

function plural(n: number, word: string): string {
  return `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`;
}
