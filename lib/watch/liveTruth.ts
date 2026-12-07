/**
 * Live truth (pure). V19 knows which commit it deployed last to an environment (the "claimed" commit). Live truth
 * asks the running service which commit it is actually serving, from a version address the team registers on a
 * V19 Watch service (for example https://api.example.com/version), and compares the two.
 *
 * Honesty rules: a commit is only "serving" when the answer names exactly one commit; no answer, a failed answer,
 * an answer with no commit or more than one, an answer older than the release, or an answer older than
 * STALE_MINUTES is "not known", never a match.
 */
import { checkUrlOk } from "./watchKernel";

export const STALE_MINUTES = 15;
export const CHECK_EVERY_MINUTES = 5;
export const CHECK_NOW_MIN_SECONDS = 60;
export const READING_RETENTION_DAYS = 30;
export const MAX_BODY_BYTES = 16 * 1024;

// ---------- the version address ----------

export interface SourceInput { versionUrl: string; headerName: string | null }
export type SourceInputError = "url_invalid" | "header_invalid";
const HEADER_RE = /^[A-Za-z0-9-]{1,64}$/;

export function validateSource(raw: Record<string, unknown>): { ok: true; value: SourceInput } | { ok: false; error: SourceInputError } {
  const versionUrl = typeof raw.versionUrl === "string" ? raw.versionUrl.trim() : "";
  if (!checkUrlOk(versionUrl)) return { ok: false, error: "url_invalid" };
  const h = typeof raw.headerName === "string" ? raw.headerName.trim() : "";
  if (h && !HEADER_RE.test(h)) return { ok: false, error: "header_invalid" };
  return { ok: true, value: { versionUrl, headerName: h ? h.toLowerCase() : null } };
}

// ---------- reading the commit out of an answer ----------

export const READ_FAILURES = ["timeout", "connection_failed", "blocked_address", "invalid_url", "unexpected_status", "no_commit_found", "more_than_one_commit"] as const;
export type ReadFailure = (typeof READ_FAILURES)[number];
export const READ_FAILURE_LABEL: Record<ReadFailure, string> = {
  timeout: "the version address did not answer in time",
  connection_failed: "the version address could not be reached",
  blocked_address: "the version address points to a private network",
  invalid_url: "the version address is not valid",
  unexpected_status: "the version address answered with an error",
  no_commit_found: "the answer did not name a commit",
  more_than_one_commit: "the answer named more than one commit",
};

export type VersionAnswer =
  | { kind: "response"; status: number; header: string | null; body: string | null }
  | { kind: "error"; failure: "timeout" | "connection_failed" | "blocked_address" | "invalid_url" };

const SHA_RE = /^[0-9a-f]{7,40}$/i;
const SHA_SCAN_RE = /(?<![0-9a-z])[0-9a-f]{7,40}(?![0-9a-z])/gi;
const JSON_KEYS = ["commit", "commitSha", "commit_sha", "sha", "gitSha", "git_sha", "gitCommit", "git_commit", "revision", "version"];

/** Distinct commits in a text, folded so that a short and a long spelling of the same commit count once. */
function distinctShas(found: readonly string[]): string[] {
  const out: string[] = [];
  for (const raw of found.map((s) => s.toLowerCase()).sort((a, b) => b.length - a.length)) {
    if (!out.some((o) => o.startsWith(raw))) out.push(raw);
  }
  return out;
}

/** A hex token only counts when it has a digit and a letter or is long enough, so words like "deadbeef" or numbers like "2026120" are not commits. */
function looksLikeSha(s: string): boolean {
  return SHA_RE.test(s) && /[0-9]/.test(s) && (/[a-f]/i.test(s) || s.length >= 12);
}

function fromJson(body: string): string[] | null {
  let parsed: unknown;
  try { parsed = JSON.parse(body); } catch { return null; }
  const found: string[] = [];
  const visit = (v: unknown, depth: number) => {
    if (depth > 3 || !v || typeof v !== "object") return;
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      if (typeof val === "string" && JSON_KEYS.includes(k) && looksLikeSha(val.trim())) found.push(val.trim());
      else if (val && typeof val === "object") visit(val, depth + 1);
    }
  };
  visit(parsed, 0);
  return found;
}

export function readCommit(answer: VersionAnswer, headerName: string | null): { servedSha: string | null; failure: ReadFailure | null } {
  if (answer.kind === "error") return { servedSha: null, failure: answer.failure };
  if (answer.status < 200 || answer.status > 299) return { servedSha: null, failure: "unexpected_status" };
  let candidates: string[];
  if (headerName) {
    candidates = (answer.header ?? "").match(SHA_SCAN_RE)?.filter(looksLikeSha) ?? [];
  } else {
    const body = (answer.body ?? "").slice(0, MAX_BODY_BYTES);
    candidates = fromJson(body) ?? body.match(SHA_SCAN_RE)?.filter(looksLikeSha) ?? [];
  }
  const shas = distinctShas(candidates);
  if (shas.length === 0) return { servedSha: null, failure: "no_commit_found" };
  if (shas.length > 1) return { servedSha: null, failure: "more_than_one_commit" };
  return { servedSha: shas[0]!, failure: null };
}

// ---------- comparing claimed and served ----------

/** The same commit when the shorter spelling (at least 7 characters) starts the longer one. */
export function sameCommit(a: string | null, b: string | null): boolean {
  if (!a || !b) return false;
  const x = a.toLowerCase(), y = b.toLowerCase();
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  return short.length >= 7 && long.startsWith(short);
}

export const LIVE_TRUTH_VERDICTS = ["matches", "serving_previous", "serving_other", "not_known"] as const;
export type LiveTruthVerdict = (typeof LIVE_TRUTH_VERDICTS)[number];
export const LIVE_TRUTH_LABEL: Record<LiveTruthVerdict, string> = {
  matches: "Serving what V19 deployed",
  serving_previous: "Still serving the release before",
  serving_other: "Serving a different commit",
  not_known: "Not known",
};

export type NotKnownReason = "no_release" | "release_has_no_commit" | "no_reading" | "reading_before_release" | "stale" | ReadFailure;

export interface ClaimedRelease { executionId: string; commitSha: string | null; liveSince: Date }
export interface Reading { at: Date; servedSha: string | null; failure: ReadFailure | null }

export interface LiveTruth {
  verdict: LiveTruthVerdict;
  reason: NotKnownReason | null;
  claimedSha: string | null;
  servedSha: string | null;
  checkedAt: Date | null;
  sentence: string;
}

const short = (s: string | null) => (s ? s.slice(0, 7) : "?");

function ago(from: Date, now: Date): string {
  const m = Math.max(0, Math.round((now.getTime() - from.getTime()) / 60_000));
  return m < 1 ? "just now" : m === 1 ? "1 minute ago" : m < 120 ? `${m} minutes ago` : `${Math.round(m / 60)} hours ago`;
}

export function liveTruth(input: { claimed: ClaimedRelease | null; previous: ClaimedRelease | null; reading: Reading | null; now: Date; staleMinutes?: number }): LiveTruth {
  const { claimed, previous, reading, now } = input;
  const staleMs = (input.staleMinutes ?? STALE_MINUTES) * 60_000;
  const base = { claimedSha: claimed?.commitSha ?? null, servedSha: reading?.servedSha ?? null, checkedAt: reading?.at ?? null };
  const notKnown = (reason: NotKnownReason, sentence: string): LiveTruth => ({ ...base, verdict: "not_known", reason, sentence });

  if (!claimed) return notKnown("no_release", "V19 has no successful deploy of this repository to this environment yet, so there is nothing to compare.");
  if (!claimed.commitSha) return notKnown("release_has_no_commit", "V19's last deploy here did not record a commit, so there is nothing to compare.");
  if (!reading) return notKnown("no_reading", `V19 deployed ${short(claimed.commitSha)}. The version address has not been read yet.`);
  if (reading.at.getTime() < claimed.liveSince.getTime()) return notKnown("reading_before_release", `V19 deployed ${short(claimed.commitSha)} ${ago(claimed.liveSince, now)}. The last answer from the version address is older than that release.`);
  if (now.getTime() - reading.at.getTime() > staleMs) return notKnown("stale", `V19 deployed ${short(claimed.commitSha)}. The last answer from the version address is from ${ago(reading.at, now)}, too old to rely on.`);
  if (reading.failure || !reading.servedSha) {
    const f = reading.failure ?? "no_commit_found";
    return notKnown(f, `V19 deployed ${short(claimed.commitSha)}. Which commit is serving is not known: ${READ_FAILURE_LABEL[f]} (${ago(reading.at, now)}).`);
  }
  if (sameCommit(claimed.commitSha, reading.servedSha)) {
    return { ...base, verdict: "matches", reason: null, sentence: `Serving ${short(reading.servedSha)}, the commit V19 deployed (checked ${ago(reading.at, now)}).` };
  }
  if (previous?.commitSha && sameCommit(previous.commitSha, reading.servedSha)) {
    return { ...base, verdict: "serving_previous", reason: null, sentence: `V19 deployed ${short(claimed.commitSha)} ${ago(claimed.liveSince, now)}, but the service still answers ${short(reading.servedSha)}, the release before (checked ${ago(reading.at, now)}).` };
  }
  return { ...base, verdict: "serving_other", reason: null, sentence: `V19 deployed ${short(claimed.commitSha)}, but the service answers ${short(reading.servedSha)}, a commit V19 did not deploy last (checked ${ago(reading.at, now)}).` };
}

/** Due for the background run when never read or last read CHECK_EVERY_MINUTES ago or more. */
export function readingDue(lastAt: Date | null, now: Date): boolean {
  return !lastAt || now.getTime() - lastAt.getTime() >= CHECK_EVERY_MINUTES * 60_000 - 15_000;
}

/** A person's "Check now" runs at most once a minute per service. */
export function canCheckNow(lastAt: Date | null, now: Date): boolean {
  return !lastAt || now.getTime() - lastAt.getTime() >= CHECK_NOW_MIN_SECONDS * 1000;
}

/** A mismatch is recorded once per release: when this reading mismatches and the one before for the same release did not. */
export function isNewMismatch(current: LiveTruthVerdict, before: LiveTruthVerdict | null): boolean {
  const bad = (v: LiveTruthVerdict | null) => v === "serving_previous" || v === "serving_other";
  return bad(current) && !bad(before);
}

// ---------- what the screens read ----------

export interface LiveTruthRow {
  serviceId: string; service: string; environmentId: string; environmentName: string; repositoryFullName: string;
  source: { host: string; versionUrl: string; headerName: string | null } | null;
  truth: LiveTruth;
  claimedSince: Date | null;
  history: Array<{ at: Date; verdict: LiveTruthVerdict; servedSha: string | null; claimedSha: string | null }>;
}

/** The same row after JSON: dates arrive as ISO strings. */
export type LiveTruthRowJson = Omit<LiveTruthRow, "truth" | "claimedSince" | "history"> & {
  truth: Omit<LiveTruth, "checkedAt"> & { checkedAt: string | null };
  claimedSince: string | null;
  history: Array<{ at: string; verdict: LiveTruthVerdict; servedSha: string | null; claimedSha: string | null }>;
};
