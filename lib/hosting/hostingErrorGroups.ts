/**
 * V19 Hosting errors grouped into issues, like Vercel's and Sentry's issue lists: error lines an app printed that
 * differ only in ids, numbers, times, quoted values or addresses become one issue, with how often, first and last
 * seen, and which release printed it. Pure; hostingErrorGroupStore.ts reads and writes.
 *
 * Honesty: issues come only from runtime log lines (at most 60 a minute per environment, errors first), so a count
 * is "at least"; stack-frame lines ("at foo (file.js:1:2)") belong to the error above them and never start an issue.
 */
import { createHash } from "node:crypto";

export type IssueStatus = "open" | "resolved" | "ignored";
export const ISSUE_STATUSES: readonly IssueStatus[] = ["open", "resolved", "ignored"];
/** An issue nobody has seen for this long is forgotten (its lines are already gone after 3 days). */
export const ISSUE_RETENTION_MS = 30 * 86_400_000;
/** An issue first seen within this time is shown as new. */
export const NEW_ISSUE_MS = 24 * 3_600_000;
export const ISSUE_PAGE = 50;

const STACK_FRAME = /^\s*(at\s+\S|File\s+"|\.\.\.\s*\d+\s+more|Traceback\b|goroutine\s+\d+\s+\[|\^+\s*$|[|│]\s)/;

/** A stack frame or traceback header continues the error above it; it is not an issue of its own. */
export function isStackFrame(text: string): boolean {
  return STACK_FRAME.test(text);
}

const LEADING_TIME = /^\s*[[(]?\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?[\])]?\s*/;
const LEADING_CLOCK = /^\s*[[(]?\d{2}:\d{2}:\d{2}(\.\d+)?[\])]?\s*/;

/** The part of a line worth reading: a JSON log's message (with its error's name), else the line without its time. */
export function messageOf(text: string): string {
  const t = String(text).trim();
  if (t.startsWith("{") && t.endsWith("}")) {
    try {
      const j = JSON.parse(t) as Record<string, unknown>;
      const err = (obj(j.err) ?? obj(j.error)) as Record<string, unknown> | null;
      const msg = str(j.msg) ?? str(j.message) ?? (err ? str(err.message) : null) ?? (typeof j.error === "string" ? j.error : null);
      const name = err ? str(err.type) ?? str(err.name) : null;
      if (msg) return (name && !msg.startsWith(name) ? `${name}: ${msg}` : msg).slice(0, 500);
    } catch { /* not JSON after all */ }
  }
  return t.replace(LEADING_TIME, "").replace(LEADING_CLOCK, "").trim();
}

/** What stays the same when the same error happens again: ids, numbers, quoted values, addresses and times removed. */
export function normalizeError(text: string): string {
  return messageOf(text)
    .toLowerCase()
    .replace(/https?:\/\/[^\s"'<>]+/g, (u) => u.replace(/[?#].*$/, "").replace(/\/[^/\s]*\d[^/\s]*/g, "/<id>"))
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/g, "<id>")
    .replace(/\b\d{4}-\d{2}-\d{2}[t ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(z|[+-]\d{2}:?\d{2})?/g, "<time>")
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}(:\d+)?\b/g, "<ip>")
    .replace(/\b(?:[0-9a-f]{1,4}:){2,7}[0-9a-f]{1,4}\b/g, "<ip>")
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "<email>")
    .replace(/"(?:[^"\\]|\\.){0,200}"|'(?:[^'\\]|\\.){0,200}'|`[^`]{0,200}`/g, "<str>")
    // Ids like evt_1QxYz2AbCdEf or 9f3k2m1q8z: long word-like tokens mixing letters and digits.
    .replace(/[0-9a-z_-]{10,}/g, (t) => (/\d/.test(t) && /[a-z]/.test(t) ? "<id>" : t))
    .replace(/\b0x[0-9a-f]+\b|\b[0-9a-f]{8,}\b/g, "<id>")
    .replace(/\d+(\.\d+)?/g, "<n>")
    .replace(/(<(?:n|id|str)>[\s,]*){2,}/g, "$1")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 300);
}

/** 16 hex characters naming the issue a line belongs to; null for stack frames and lines with nothing left. */
export function fingerprint(text: string): string | null {
  if (isStackFrame(text)) return null;
  const n = normalizeError(text);
  if (!n || /^(<\w+>|\W)*$/.test(n)) return null;
  return createHash("sha256").update(n).digest("hex").slice(0, 16);
}

/** The issue's name: the first readable part of the line, at most 160 characters. */
export function issueTitle(text: string): string {
  const m = messageOf(text).replace(/\s+/g, " ").trim();
  return m.length > 160 ? `${m.slice(0, 157)}…` : m || "Error";
}

export interface IssueLine { slot: string; text: string; at: Date; rolloutId: string | null }
export interface IssueBatch { slot: string; fingerprint: string; title: string; sample: string; count: number; firstAt: Date; lastAt: Date; rolloutId: string | null }

/** This minute's error lines, one entry per environment and issue, in the order each issue first appeared. */
export function groupErrorLines(lines: IssueLine[]): IssueBatch[] {
  const out = new Map<string, IssueBatch>();
  for (const l of lines) {
    const fp = fingerprint(l.text);
    if (!fp) continue;
    const key = `${l.slot}|${fp}`;
    const g = out.get(key);
    if (!g) { out.set(key, { slot: l.slot, fingerprint: fp, title: issueTitle(l.text), sample: l.text.slice(0, 500), count: 1, firstAt: l.at, lastAt: l.at, rolloutId: l.rolloutId }); continue; }
    g.count++;
    if (l.at < g.firstAt) g.firstAt = l.at;
    if (l.at >= g.lastAt) { g.lastAt = l.at; g.rolloutId = l.rolloutId ?? g.rolloutId; }
  }
  return [...out.values()];
}

export type IssueChange = "new" | "regressed" | "seen";

/** What one more sighting means: a new issue, one that came back after being marked resolved, or just another one. */
export function sightingChange(existing: { status: IssueStatus } | null): IssueChange {
  if (!existing) return "new";
  return existing.status === "resolved" ? "regressed" : "seen";
}

/** Whether a sighting should tell people: new or back, and not ignored. */
export function sightingAlerts(change: IssueChange, status: IssueStatus | null): boolean {
  return change !== "seen" && status !== "ignored";
}

export function issueAlertSummary(change: "new" | "regressed", title: string, commit: string | null, more: number): string {
  const head = change === "new" ? "A new error appeared" : "An error marked resolved came back";
  const release = commit ? ` in release ${commit}` : "";
  const rest = more > 0 ? ` (and ${more} more this minute; see Logs → Errors)` : "";
  return `${head}${release}: ${title}${rest}`;
}

export type IssueSort = "last" | "count" | "first";
export interface IssueFilters { status: IssueStatus | "all"; environment: string | "all"; find: string; sort: IssueSort }

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export function parseIssueFilters(q: URLSearchParams): IssueFilters {
  const s = q.get("status");
  const env = q.get("environment");
  const sort = q.get("sort");
  return {
    status: s === "all" || (ISSUE_STATUSES as readonly string[]).includes(s ?? "") ? (s as IssueStatus | "all") : "open",
    environment: env && (env === "all" || ID_RE.test(env)) ? env : "all",
    find: (q.get("find") ?? "").replace(/[^\x20-\x7E]/g, "").trim().slice(0, 120),
    sort: sort === "count" || sort === "first" ? sort : "last",
  };
}

export const FINGERPRINT_RE = /^[0-9a-f]{16}$/;

/** One sentence for the top of the Errors view. */
export function issuesSentence(c: { open: number; resolved: number; ignored: number; newToday: number }): string {
  const total = c.open + c.resolved + c.ignored;
  if (!total) return "No errors in the last 30 days. Errors the app prints show up here, grouped so the same error with different ids counts once.";
  const parts = [`${plural(c.open, "open issue")}`];
  if (c.newToday) parts.push(`${c.newToday.toLocaleString("en-US")} new in the last 24 hours`);
  if (c.resolved) parts.push(`${c.resolved.toLocaleString("en-US")} resolved`);
  if (c.ignored) parts.push(`${c.ignored.toLocaleString("en-US")} ignored`);
  return `${parts.join(", ")}. Counts are at least this many: at most 60 lines a minute are kept per environment, errors first.`;
}

function plural(n: number, word: string): string { return `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`; }
function str(v: unknown): string | null { return typeof v === "string" && v.trim() ? v.trim() : null; }
function obj(v: unknown): Record<string, unknown> | null { return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null; }
