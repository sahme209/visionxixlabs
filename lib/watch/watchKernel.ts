/**
 * V19 Watch, pure: no I/O.
 *
 * Watch is V19's own release-health signal. A watched service is a repository deployed to an environment. Its HTTP
 * checks run every few minutes and each result is tied to the release that was live when it ran, so V19 can say how
 * each release behaves: failed checks, slow answers and (for V19 Hosting apps) real 5xx errors and latency. One
 * verdict comes out of it (healthy, degraded, failing or unknown) with plain reasons. A failing release inside the
 * watch window can notify, or start the governed rollback to the last good release.
 *
 * Honesty rules: too little data is "unknown", never "healthy"; an hour with no check run is "not checked" on a status
 * page; built-in latency alone never rolls anything back. Metric checks (metricVerification.ts) compare the team's own
 * Prometheus, Datadog or CloudWatch metric with the release before; only one the team gave a failing threshold, and
 * that V19 could read, can make a release failing. An unreadable metric is said, never counted as a pass.
 */
import { isPrivateAddress } from "../hosting/hostingAlerts";

// ---------- settings ----------

export const ROLLBACK_MODES = ["off", "notify", "rollback"] as const;
export type RollbackMode = (typeof ROLLBACK_MODES)[number];
export const ROLLBACK_MODE_LABEL: Record<RollbackMode, string> = {
  off: "Show the verdict only",
  notify: "Tell us when a release fails",
  rollback: "Roll back a failing release",
};
export const CHECK_INTERVALS = [5, 15, 60] as const;
export const MAX_SERVICES = 50;
export const MAX_CHECKS_PER_SERVICE = 10;
export const MIN_WINDOW_MINUTES = 10;
export const MAX_WINDOW_MINUTES = 240;
/** Samples older than this are removed; status pages show 90 days. */
export const SAMPLE_RETENTION_DAYS = 90;

const NAME_RE = /^[^\u0000-\u001f<>]{1,80}$/;
const REPO_RE = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export interface ServiceInput { name: string; environmentId: string; repositoryFullName: string; hostingAppId: string | null; rollbackMode: RollbackMode; windowMinutes: number }
export type ServiceInputError = "name_invalid" | "environment_invalid" | "repository_invalid" | "hosting_app_invalid" | "rollback_mode_invalid" | "window_invalid";

export function validateService(raw: Record<string, unknown>): { ok: true; value: ServiceInput } | { ok: false; error: ServiceInputError } {
  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  if (!NAME_RE.test(name)) return { ok: false, error: "name_invalid" };
  if (typeof raw.environmentId !== "string" || !ID_RE.test(raw.environmentId)) return { ok: false, error: "environment_invalid" };
  const repo = typeof raw.repositoryFullName === "string" ? raw.repositoryFullName.trim() : "";
  if (!REPO_RE.test(repo)) return { ok: false, error: "repository_invalid" };
  const app = raw.hostingAppId ?? null;
  if (app !== null && app !== "" && (typeof app !== "string" || !ID_RE.test(app))) return { ok: false, error: "hosting_app_invalid" };
  const mode = raw.rollbackMode ?? "notify";
  if (!ROLLBACK_MODES.includes(mode as RollbackMode)) return { ok: false, error: "rollback_mode_invalid" };
  const windowMinutes = raw.windowMinutes ?? 30;
  if (typeof windowMinutes !== "number" || !Number.isInteger(windowMinutes) || windowMinutes < MIN_WINDOW_MINUTES || windowMinutes > MAX_WINDOW_MINUTES) return { ok: false, error: "window_invalid" };
  return { ok: true, value: { name, environmentId: raw.environmentId, repositoryFullName: repo, hostingAppId: app ? (app as string) : null, rollbackMode: mode as RollbackMode, windowMinutes } };
}

export interface CheckInput { name: string; url: string; method: "GET" | "HEAD"; expectStatusMin: number; expectStatusMax: number; mustContain: string | null; timeoutMs: number; intervalMinutes: number }
export type CheckInputError = "name_invalid" | "url_invalid" | "method_invalid" | "status_range_invalid" | "must_contain_invalid" | "timeout_invalid" | "interval_invalid";

/**
 * HTTPS on the standard port, a public host name or address, no credentials in the URL. The address the name
 * resolves to is checked again before every run (see `addressAllowed`), so DNS cannot point a check inside a network.
 */
export function checkUrlOk(url: string): boolean {
  if (url.length > 500) return false;
  let u: URL;
  try { u = new URL(url); } catch { return false; }
  if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443")) return false;
  const host = u.hostname.toLowerCase();
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal") || isPrivateAddress(host)) return false;
  return host.includes(".") || host.includes(":");
}

/** Every address the host resolved to must be public; one private answer refuses the run. */
export function addressAllowed(addresses: readonly string[]): boolean {
  return addresses.length > 0 && addresses.every((a) => !isPrivateAddress(a));
}

export function validateCheck(raw: Record<string, unknown>): { ok: true; value: CheckInput } | { ok: false; error: CheckInputError } {
  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  if (!NAME_RE.test(name)) return { ok: false, error: "name_invalid" };
  const url = typeof raw.url === "string" ? raw.url.trim() : "";
  if (!checkUrlOk(url)) return { ok: false, error: "url_invalid" };
  const method = raw.method ?? "GET";
  if (method !== "GET" && method !== "HEAD") return { ok: false, error: "method_invalid" };
  const min = raw.expectStatusMin ?? 200, max = raw.expectStatusMax ?? 399;
  if (typeof min !== "number" || typeof max !== "number" || !Number.isInteger(min) || !Number.isInteger(max) || min < 100 || max > 599 || min > max) return { ok: false, error: "status_range_invalid" };
  const text = raw.mustContain === undefined || raw.mustContain === null ? "" : raw.mustContain;
  if (typeof text !== "string" || text.length > 100 || /[\u0000-\u001f]/.test(text) || (text && method === "HEAD")) return { ok: false, error: "must_contain_invalid" };
  const timeoutMs = raw.timeoutMs ?? 5000;
  if (typeof timeoutMs !== "number" || !Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 10_000) return { ok: false, error: "timeout_invalid" };
  const interval = raw.intervalMinutes ?? 5;
  if (!CHECK_INTERVALS.includes(interval as (typeof CHECK_INTERVALS)[number])) return { ok: false, error: "interval_invalid" };
  return { ok: true, value: { name, url, method, expectStatusMin: min, expectStatusMax: max, mustContain: text || null, timeoutMs, intervalMinutes: interval as number } };
}

/** A check is due when it never ran, or its interval has passed (a minute of slack for the 5-minute run). */
export function checkDue(check: { enabled: boolean; lastRunAt: Date | null; intervalMinutes: number }, now: Date): boolean {
  if (!check.enabled) return false;
  if (!check.lastRunAt) return true;
  return now.getTime() - check.lastRunAt.getTime() >= (check.intervalMinutes - 1) * 60_000;
}

// ---------- one run ----------

export const FAILURES = ["timeout", "connection_failed", "unexpected_status", "missing_text", "blocked_address", "invalid_url", "too_slow", "forbidden_text", "json_mismatch", "certificate_expiring", "headers_unreadable"] as const;
export type CheckFailure = (typeof FAILURES)[number];
export const FAILURE_LABEL: Record<CheckFailure, string> = {
  timeout: "No answer in time",
  connection_failed: "Couldn't connect",
  unexpected_status: "Unexpected status",
  missing_text: "Expected text missing",
  blocked_address: "Address not allowed",
  invalid_url: "Address not valid",
  too_slow: "Slower than the limit",
  forbidden_text: "Text that must not appear",
  json_mismatch: "JSON value not as expected",
  certificate_expiring: "Certificate expiring soon",
  headers_unreadable: "Saved headers can't be opened",
};

export type ProbeResult =
  | { kind: "response"; status: number; latencyMs: number; body: string | null; certValidTo?: Date | null }
  | { kind: "error"; failure: "timeout" | "connection_failed" | "blocked_address" | "invalid_url"; latencyMs: number | null };

export function judgeProbe(check: { expectStatusMin: number; expectStatusMax: number; mustContain: string | null }, r: ProbeResult): { ok: boolean; statusCode: number | null; latencyMs: number | null; failure: CheckFailure | null } {
  if (r.kind === "error") return { ok: false, statusCode: null, latencyMs: r.latencyMs, failure: r.failure };
  const latencyMs = Math.max(0, Math.round(r.latencyMs));
  if (r.status < check.expectStatusMin || r.status > check.expectStatusMax) return { ok: false, statusCode: r.status, latencyMs, failure: "unexpected_status" };
  if (check.mustContain && !(r.body ?? "").includes(check.mustContain)) return { ok: false, statusCode: r.status, latencyMs, failure: "missing_text" };
  return { ok: true, statusCode: r.status, latencyMs, failure: null };
}

// ---------- release health ----------

export interface ProbeSample { at: Date; checkId: string; ok: boolean; latencyMs: number | null }
export interface Traffic { requests: number; errors: number; p95Ms: number | null }
export const VERDICTS = ["healthy", "degraded", "failing", "unknown"] as const;
export type WatchVerdict = (typeof VERDICTS)[number];
export const VERDICT_LABEL: Record<WatchVerdict, string> = { healthy: "Healthy", degraded: "Degraded", failing: "Failing", unknown: "Not enough data yet" };

/** Below this many real requests, error rates and latency say too little to act on (same bar as Hosting canaries). */
export const MIN_REQUESTS_TO_JUDGE = 30;
export const MIN_RUNS_TO_JUDGE = 2;

export interface ProbeSummary { runs: number; failed: number; p95Ms: number | null }
export interface ReleaseHealth {
  verdict: WatchVerdict;
  reasons: string[];
  probes: ProbeSummary;
  baselineProbes: ProbeSummary | null;
  traffic: Traffic | null;
  baselineTraffic: Traffic | null;
  /** The newest result of each metric check for this release; empty without metric checks. */
  metrics: MetricLine[];
}
/** One metric check's newest comparison for a release (see metricVerification.ts). */
export interface MetricLine { name: string; verdict: "pass" | "degraded" | "failing" | "unknown"; reason: string }

export function p95(values: readonly number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil(s.length * 0.95) - 1)]!;
}

export function summarizeProbes(samples: readonly ProbeSample[]): ProbeSummary {
  return { runs: samples.length, failed: samples.filter((s) => !s.ok).length, p95Ms: p95(samples.filter((s) => s.ok && s.latencyMs !== null).map((s) => s.latencyMs!)) };
}

const pct = (n: number) => `${Math.round(n * 1000) / 10}%`;
const slower = (now: number | null, before: number | null) => now !== null && before !== null && now >= before * 1.5 + 100;

/**
 * The verdict for one release from its own check runs and traffic, compared with the release before it.
 * Failing: a check failed its last two runs, half or more of the runs failed, or real traffic has 5% or more 5xx
 * (at least 5) and at least twice the earlier rate. Degraded: any failed run, a higher 5xx rate, or p95 at least
 * 1.5x + 100 ms slower than before. Unknown: fewer than two runs and too little traffic.
 */
export function releaseHealth(input: { probes: readonly ProbeSample[]; baselineProbes: readonly ProbeSample[]; traffic: Traffic | null; baselineTraffic: Traffic | null; metrics?: readonly MetricLine[] }): ReleaseHealth {
  const probes = summarizeProbes(input.probes);
  const baselineProbes = input.baselineProbes.length ? summarizeProbes(input.baselineProbes) : null;
  const traffic = input.traffic && input.traffic.requests > 0 ? input.traffic : null;
  const baselineTraffic = input.baselineTraffic && input.baselineTraffic.requests > 0 ? input.baselineTraffic : null;
  const judgeTraffic = traffic !== null && traffic.requests >= MIN_REQUESTS_TO_JUDGE;
  const metrics = [...(input.metrics ?? [])];
  const judgedMetrics = metrics.filter((m) => m.verdict !== "unknown");
  const unreadMetrics = metrics.filter((m) => m.verdict === "unknown").map((m) => m.reason);
  const base = { probes, baselineProbes, traffic, baselineTraffic, metrics };
  if (probes.runs < MIN_RUNS_TO_JUDGE && !judgeTraffic && !judgedMetrics.length) {
    return { verdict: "unknown", reasons: [probes.runs === 0 ? "No check has run since this release went live." : "Only one check run since this release went live.", ...unreadMetrics], ...base };
  }
  const reasons: string[] = [];
  let level = 0;
  const raise = (n: number, why: string) => { level = Math.max(level, n); reasons.push(why); };

  // Checks that failed their last two runs: the service is down for them right now.
  const byCheck = new Map<string, ProbeSample[]>();
  for (const s of [...input.probes].sort((a, b) => a.at.getTime() - b.at.getTime())) (byCheck.get(s.checkId) ?? byCheck.set(s.checkId, []).get(s.checkId)!).push(s);
  const downNow = [...byCheck.values()].filter((list) => list.length >= 2 && !list[list.length - 1]!.ok && !list[list.length - 2]!.ok).length;
  if (downNow > 0) raise(2, `${downNow} ${downNow === 1 ? "check has" : "checks have"} failed the last two runs.`);
  if (probes.runs >= MIN_RUNS_TO_JUDGE && probes.failed / probes.runs >= 0.5) raise(2, `${probes.failed} of ${probes.runs} check runs failed since this release went live.`);
  else if (probes.failed > 0 && downNow === 0) raise(1, `${probes.failed} of ${probes.runs} check runs failed since this release went live.`);

  if (judgeTraffic && traffic) {
    const rate = traffic.errors / traffic.requests;
    const before = baselineTraffic && baselineTraffic.requests >= MIN_REQUESTS_TO_JUDGE ? baselineTraffic.errors / baselineTraffic.requests : null;
    if (traffic.errors >= 5 && rate >= 0.05 && (before === null || rate >= before * 2)) raise(2, `${pct(rate)} of requests returned server errors (${traffic.errors} of ${traffic.requests})${before !== null ? `, up from ${pct(before)}` : ""}.`);
    else if (traffic.errors >= 3 && before !== null && rate > before * 1.5 && rate - before >= 0.005) raise(1, `Server errors rose to ${pct(rate)} of requests, from ${pct(before)}.`);
    if (slower(traffic.p95Ms, baselineTraffic?.p95Ms ?? null)) raise(1, `Requests got slower: p95 ${traffic.p95Ms} ms, was ${baselineTraffic!.p95Ms} ms.`);
  }
  if (slower(probes.p95Ms, baselineProbes?.p95Ms ?? null)) raise(1, `Checks got slower: p95 ${probes.p95Ms} ms, was ${baselineProbes!.p95Ms} ms.`);
  for (const m of judgedMetrics) if (m.verdict === "failing") raise(2, m.reason); else if (m.verdict === "degraded") raise(1, m.reason);

  const verdict: WatchVerdict = level === 2 ? "failing" : level === 1 ? "degraded" : "healthy";
  if (!reasons.length) {
    const metricsOk = judgedMetrics.length ? " Metric checks are in line with before this release." : "";
    reasons.push(probes.runs >= MIN_RUNS_TO_JUDGE || judgeTraffic ? `${traffic ? "Checks pass and server errors and latency are in line with the release before." : "Every check run since this release went live passed."}${metricsOk}` : metricsOk.trim());
  }
  reasons.push(...unreadMetrics);
  return { verdict, reasons, ...base };
}

// ---------- acting on a failing release ----------

export type TriggerDecision = { action: "none"; why: "healthy" | "mode_off" | "outside_window" | "already_acted" | "no_release" } | { action: "notify" | "rollback" };

/** Act once per release, only while the release is new enough that it is most likely the cause. */
export function triggerDecision(input: { verdict: WatchVerdict; mode: RollbackMode; windowMinutes: number; liveSince: Date | null; alreadyActed: boolean; now: Date }): TriggerDecision {
  if (input.verdict !== "failing") return { action: "none", why: "healthy" };
  if (input.mode === "off") return { action: "none", why: "mode_off" };
  if (!input.liveSince) return { action: "none", why: "no_release" };
  if (input.now.getTime() - input.liveSince.getTime() > input.windowMinutes * 60_000) return { action: "none", why: "outside_window" };
  if (input.alreadyActed) return { action: "none", why: "already_acted" };
  return { action: input.mode };
}

export const TRIGGER_OUTCOMES = ["notified", "rollback_started", "rollback_waiting_approval", "rollback_refused", "no_earlier_release", "actor_unavailable"] as const;
export type TriggerOutcome = (typeof TRIGGER_OUTCOMES)[number];
export const TRIGGER_OUTCOME_LABEL: Record<TriggerOutcome, string> = {
  notified: "Told subscribers (no rollback set)",
  rollback_started: "Rollback started",
  rollback_waiting_approval: "Rollback needs an approval first",
  rollback_refused: "Rollback refused by a gate",
  no_earlier_release: "No earlier good release to roll back to",
  actor_unavailable: "Rollback owner can no longer deploy",
};

// ---------- the signal other products read ----------

/** The one-line health signal V19 Flags, V19 On-call, pipelines and the API read. */
export interface WatchSignal {
  serviceId: string;
  service: string;
  environmentId: string;
  repositoryFullName: string;
  verdict: WatchVerdict;
  reasons: string[];
  release: { executionId: string; commitSha: string | null; liveSince: string } | null;
  probes: ProbeSummary;
  traffic: Traffic | null;
  checkedAt: string;
}

/** Worst verdict first: failing, degraded, unknown, healthy. */
export function worstVerdict(verdicts: readonly WatchVerdict[]): WatchVerdict {
  const order: WatchVerdict[] = ["failing", "degraded", "unknown", "healthy"];
  for (const v of order) if (verdicts.includes(v)) return v;
  return "unknown";
}

// ---------- the board: urgent first, one next action in place ----------

const URGENCY: Record<WatchVerdict, number> = { failing: 0, degraded: 1, unknown: 2, healthy: 3 };
/** Sort key: failing first, then degraded, not enough data, healthy; ties keep their order. */
export function urgencyRank(verdict: WatchVerdict): number { return URGENCY[verdict]; }

/** A past release's verdict from its own check runs only (traffic is judged on the live release). */
export function releaseRowVerdict(row: { runs: number; failed: number }): WatchVerdict {
  if (row.runs < MIN_RUNS_TO_JUDGE) return "unknown";
  if (row.failed === 0) return "healthy";
  return row.failed * 2 >= row.runs ? "failing" : "degraded";
}

/** A person can run a check by hand at most this often, so "Run now" can't be used to hammer a site. */
export const RUN_NOW_COOLDOWN_MS = 30_000;
export function canRunNow(lastRunAt: Date | null, now: Date): boolean {
  return !lastRunAt || now.getTime() - lastRunAt.getTime() >= RUN_NOW_COOLDOWN_MS;
}

export type NextAction =
  | { kind: "roll_back"; label: string; detail: string }
  | { kind: "rollback_in_progress"; label: string; detail: string }
  | { kind: "add_check"; label: string; detail: string }
  | { kind: "resume_checks"; label: string; detail: string }
  | { kind: "none" };

/**
 * The one thing to do next for a watched service, shown where the eye already is. Rolling back is offered only when
 * the live release is failing or degraded and there is an earlier release to go back to; once Watch or a person has
 * started a rollback for this release it says so instead of offering a second one.
 */
export function nextAction(input: { verdict: WatchVerdict; checks: number; enabledChecks: number; hasPrevious: boolean; previousCommit: string | null; currentOutcome: TriggerOutcome | null; canManage: boolean }): NextAction {
  if (input.currentOutcome === "rollback_started") return { kind: "rollback_in_progress", label: "Rollback started", detail: "Watch keeps checking the release that comes back." };
  if (input.currentOutcome === "rollback_waiting_approval") return { kind: "rollback_in_progress", label: "Rollback waits for an approval", detail: "An approver decides it in Approvals; nothing else is needed from Watch." };
  if ((input.verdict === "failing" || input.verdict === "degraded") && input.hasPrevious && input.canManage) {
    const to = input.previousCommit ? input.previousCommit.slice(0, 7) : "the previous release";
    return { kind: "roll_back", label: `Roll back to ${to}`, detail: "Runs the governed rollback as you: approvals, change tickets and freezes still apply." };
  }
  if (input.checks === 0) return input.canManage ? { kind: "add_check", label: "Add the first check", detail: "Watch needs one address to check before it can judge a release." } : { kind: "none" };
  if (input.enabledChecks === 0) return input.canManage ? { kind: "resume_checks", label: "Every check is paused", detail: "Turn one back on so new releases are judged." } : { kind: "none" };
  return { kind: "none" };
}

// ---------- status pages (V19's own /status engine) ----------

export type HourVerdict = "operational" | "degraded" | "down";

/**
 * One verdict per hour that had check runs, for lib/status/statusHistory.ts dailyBars: down when every run in the
 * hour failed, degraded when some did. Hours with no run produce no sample, so they show as "not checked".
 */
export function hourlyVerdicts(samples: readonly { at: Date; ok: boolean }[]): Array<{ takenAt: Date; overall: HourVerdict }> {
  const byHour = new Map<string, { runs: number; failed: number }>();
  for (const s of samples) {
    const h = s.at.toISOString().slice(0, 13);
    const b = byHour.get(h) ?? byHour.set(h, { runs: 0, failed: 0 }).get(h)!;
    b.runs += 1; if (!s.ok) b.failed += 1;
  }
  return [...byHour.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([h, b]) => ({ takenAt: new Date(`${h}:00:00.000Z`), overall: b.failed === 0 ? "operational" : b.failed === b.runs ? "down" : "degraded" }));
}

/** Hour verdicts from per-hour run counts (the status page reads counts, not every sample). */
export function hourVerdictsFromCounts(rows: readonly { hour: Date; runs: number; failed: number }[]): Array<{ takenAt: Date; overall: HourVerdict }> {
  return rows.filter((r) => r.runs > 0).map((r) => ({ takenAt: r.hour, overall: r.failed === 0 ? "operational" : r.failed >= r.runs ? "down" : "degraded" }));
}

/** Current verdict for a status page component from the watch verdict. */
export function componentStatus(verdict: WatchVerdict): "operational" | "degraded" | "down" | "unknown" {
  return verdict === "healthy" ? "operational" : verdict === "degraded" ? "degraded" : verdict === "failing" ? "down" : "unknown";
}

const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,46}[a-z0-9])$/;
const RESERVED_SLUGS = new Set(["admin", "api", "status", "v19", "visionxixlabs", "axiom", "www", "app", "new", "edit", "badge"]);
export type StatusPageInputError = "slug_invalid" | "title_invalid" | "services_invalid";
export function validateStatusPage(raw: Record<string, unknown>, ownServiceIds: readonly string[]): { ok: true; value: { slug: string; title: string; serviceIds: string[]; published: boolean } } | { ok: false; error: StatusPageInputError } {
  const slug = typeof raw.slug === "string" ? raw.slug.trim().toLowerCase() : "";
  if (!SLUG_RE.test(slug) || RESERVED_SLUGS.has(slug)) return { ok: false, error: "slug_invalid" };
  const title = typeof raw.title === "string" ? raw.title.trim() : "";
  if (!NAME_RE.test(title)) return { ok: false, error: "title_invalid" };
  const ids = raw.serviceIds;
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > 20 || ids.some((id) => typeof id !== "string" || !ownServiceIds.includes(id)) || new Set(ids).size !== ids.length) return { ok: false, error: "services_invalid" };
  return { ok: true, value: { slug, title, serviceIds: ids as string[], published: raw.published === true } };
}
