/**
 * V19 Hosting alerts, pure part: settings, which rules fire or resolve from traffic samples, and what each
 * message says. No I/O; hostingAlertsStore.ts stores alerts and delivers them by email, Slack and webhook.
 *
 * Kinds:
 *   down            the health path failed two minutes in a row (resolves when it answers again)
 *   error_rate      5xx share over the last 5 minutes above the app's threshold (resolves below it)
 *   slow            request-weighted p95 over the last 5 minutes above the app's threshold (resolves below it)
 *   crashed         a copy stopped unexpectedly (a notice; nothing to resolve)
 *   out_of_memory   a copy went over its memory limit (a notice)
 *   deploy_failed   a deploy to the environment failed (a notice)
 *   canary_rolled_back  V19 rolled a gradual rollout back on its own because the new version was worse (a notice)
 *   new_error       an error the app printed that it never printed before, or one marked resolved came back (a notice)
 *   release_worse   30 minutes after going live, a release prints clearly more errors or 5xx than the one before (a notice)
 *   job_failed        a scheduled or manual job run failed; resolved once the latest run of every job succeeded
 *   job_missed        a scheduled job did not start within 10 minutes of its time; resolved once every job starts on time
 *   deploy_succeeded  a release went live in the environment (a notice; off by default; after a gradual rollout, when it serves all traffic)
 *   usage_limit     the app's requests or data sent this month reached 50%, 75% or 100% of the limit set (a notice, once per step per month)
 */

import { previousCronRun } from "./hostingOps";

export type AlertKind = "down" | "error_rate" | "slow" | "crashed" | "out_of_memory" | "deploy_failed" | "canary_rolled_back" | "new_error" | "release_worse" | "usage_limit" | "deploy_succeeded" | "job_failed" | "job_missed" | "disk_low";
export const ALERT_KINDS: readonly AlertKind[] = ["down", "error_rate", "slow", "crashed", "out_of_memory", "deploy_failed", "canary_rolled_back", "new_error", "release_worse", "usage_limit", "deploy_succeeded", "job_failed", "job_missed", "disk_low"];
export const CONDITION_KINDS: readonly AlertKind[] = ["down", "error_rate", "slow"];
export type AlertState = "firing" | "resolved" | "notice";
export type AlertEnvironments = "all" | "not_dev" | "production";

export interface AlertRules {
  down: boolean;
  crashes: boolean;
  deployFailed: boolean;
  /** A new kind of error shows up in what the app prints, or a resolved one comes back. */
  newErrors: boolean;
  /** A release is clearly worse than the one before it, half an hour after going live. */
  releaseWorse: boolean;
  /** A release went live (all traffic). Off by default: good news, for teams that want every deploy in a channel. */
  deploySucceeded: boolean;
  jobFailed: boolean;
  jobMissed: boolean;
  /** The server running this environment is 90% full or has under 2 GB free (hostingStorage.ts). */
  diskLow: boolean;
  /** Percent of requests that are 5xx over 5 minutes; null turns the rule off. */
  errorRatePct: number | null;
  /** Milliseconds; null turns the rule off. */
  p95Ms: number | null;
  /** Requests a calendar month (UTC), all environments and previews together; null means no limit. A heads-up only. */
  monthlyRequests: number | null;
  /** GB (1024³ bytes) sent a calendar month (UTC); null means no limit. A heads-up only. */
  monthlyGb: number | null;
}

/** As stored on HostingApp.alerts. Destination URLs and the signing secret are encrypted by the store. */
export interface StoredAlertSettings {
  email: boolean;
  slackUrl: string | null;
  webhookUrl: string | null;
  webhookSecret: string | null;
  environments: AlertEnvironments;
  rules: AlertRules;
}

export const DEFAULT_RULES: AlertRules = { down: true, crashes: true, deployFailed: true, newErrors: true, releaseWorse: true, deploySucceeded: false, jobFailed: true, jobMissed: true, diskLow: true, errorRatePct: 5, p95Ms: null, monthlyRequests: null, monthlyGb: null };
export const DEFAULT_SETTINGS: StoredAlertSettings = { email: true, slackUrl: null, webhookUrl: null, webhookSecret: null, environments: "all", rules: DEFAULT_RULES };

/** Requests needed in the 5-minute window before error-rate and latency rules judge anything. */
export const MIN_REQUESTS = 50;
export const WINDOW_SAMPLES = 5;
/** A notice of the same kind for the same environment is not repeated within this time. */
export const NOTICE_QUIET_MS = 10 * 60_000;

const ENVS: readonly AlertEnvironments[] = ["all", "not_dev", "production"];
const PROD_TIERS = new Set(["prod", "production"]);

function bool(v: unknown, fallback: boolean): boolean { return typeof v === "boolean" ? v : fallback; }
function str(v: unknown): string | null { return typeof v === "string" && v ? v : null; }

/** Read whatever is stored, filling defaults. Unknown shapes become the defaults. */
export function storedSettingsOf(raw: unknown): StoredAlertSettings {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ...DEFAULT_SETTINGS, rules: { ...DEFAULT_RULES } };
  const r = raw as Record<string, unknown>;
  const rules = (r.rules && typeof r.rules === "object" ? r.rules : {}) as Record<string, unknown>;
  const num = (v: unknown, fallback: number | null) => (v === null ? null : typeof v === "number" && Number.isFinite(v) && v > 0 ? v : fallback);
  return {
    email: bool(r.email, true),
    slackUrl: str(r.slackUrl),
    webhookUrl: str(r.webhookUrl),
    webhookSecret: str(r.webhookSecret),
    environments: ENVS.includes(r.environments as AlertEnvironments) ? (r.environments as AlertEnvironments) : "all",
    rules: {
      down: bool(rules.down, DEFAULT_RULES.down),
      crashes: bool(rules.crashes, DEFAULT_RULES.crashes),
      deployFailed: bool(rules.deployFailed, DEFAULT_RULES.deployFailed),
      newErrors: bool(rules.newErrors, DEFAULT_RULES.newErrors),
      releaseWorse: bool(rules.releaseWorse, DEFAULT_RULES.releaseWorse),
      deploySucceeded: bool(rules.deploySucceeded, DEFAULT_RULES.deploySucceeded),
      jobFailed: bool(rules.jobFailed, DEFAULT_RULES.jobFailed),
      jobMissed: bool(rules.jobMissed, DEFAULT_RULES.jobMissed),
      diskLow: bool(rules.diskLow, DEFAULT_RULES.diskLow),
      errorRatePct: num(rules.errorRatePct, DEFAULT_RULES.errorRatePct),
      p95Ms: num(rules.p95Ms, DEFAULT_RULES.p95Ms),
      monthlyRequests: num(rules.monthlyRequests, DEFAULT_RULES.monthlyRequests),
      monthlyGb: num(rules.monthlyGb, DEFAULT_RULES.monthlyGb),
    },
  };
}

// ---------- destinations ----------

const SLACK_RE = /^https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9]+\/[A-Za-z0-9]+\/[A-Za-z0-9]+$/;

export function slackUrlOk(url: string): boolean {
  return url.length <= 300 && SLACK_RE.test(url);
}

/** A literal IP that must never receive a webhook (loopback, private, link-local, metadata, unique-local). */
export function isPrivateAddress(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, "").toLowerCase();
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224;
  }
  if (h.includes(":")) {
    if (h === "::" || h === "::1") return true;
    if (h.startsWith("fc") || h.startsWith("fd") || h.startsWith("fe8") || h.startsWith("fe9") || h.startsWith("fea") || h.startsWith("feb")) return true;
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(h);
    return mapped ? isPrivateAddress(mapped[1]) : false;
  }
  return false;
}

/** HTTPS, a public host name or address, no credentials, standard port. DNS is checked again when sending. */
export function webhookUrlOk(url: string): boolean {
  if (url.length > 500) return false;
  let u: URL;
  try { u = new URL(url); } catch { return false; }
  if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443")) return false;
  const host = u.hostname.toLowerCase();
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal") || isPrivateAddress(host)) return false;
  return host.includes(".") || host.includes(":");
}

/** "hooks.slack.com/…/AbCd" style hint so a saved URL can be recognised without showing it. */
export function destinationHint(url: string | null): string | null {
  if (!url) return null;
  try { const u = new URL(url); const tail = u.pathname.replace(/\/+$/, "").slice(-4).replace(/^\/+/, ""); return `${u.hostname}/…${tail ? `/${tail}` : ""}`; } catch { return "saved"; }
}

export type AlertInputError = "invalid_slack_url" | "invalid_webhook_url" | "invalid_threshold" | "invalid_environments";

/**
 * Apply an edit from the cockpit. slackUrl / webhookUrl: undefined keeps the saved one, null or "" removes it.
 * Returns the plain (not yet encrypted) settings and whether the webhook needs a new signing secret.
 */
export function applyAlertInput(current: StoredAlertSettings, raw: Record<string, unknown>):
  | { ok: true; settings: StoredAlertSettings; newWebhookSecret: boolean }
  | { ok: false; error: AlertInputError } {
  const next: StoredAlertSettings = { ...current, rules: { ...current.rules } };
  if (raw.email !== undefined) next.email = Boolean(raw.email);
  if (raw.environments !== undefined) {
    if (!ENVS.includes(raw.environments as AlertEnvironments)) return { ok: false, error: "invalid_environments" };
    next.environments = raw.environments as AlertEnvironments;
  }
  if (raw.slackUrl !== undefined) {
    const v = typeof raw.slackUrl === "string" ? raw.slackUrl.trim() : "";
    if (v && !slackUrlOk(v)) return { ok: false, error: "invalid_slack_url" };
    next.slackUrl = v || null;
  }
  let newWebhookSecret = false;
  if (raw.webhookUrl !== undefined) {
    const v = typeof raw.webhookUrl === "string" ? raw.webhookUrl.trim() : "";
    if (v && !webhookUrlOk(v)) return { ok: false, error: "invalid_webhook_url" };
    if (v && (v !== current.webhookUrl || !current.webhookSecret)) newWebhookSecret = true;
    next.webhookUrl = v || null;
    if (!v) next.webhookSecret = null;
  }
  if (raw.rotateWebhookSecret === true && next.webhookUrl) newWebhookSecret = true;
  const rules = raw.rules && typeof raw.rules === "object" ? (raw.rules as Record<string, unknown>) : null;
  if (rules) {
    for (const k of ["down", "crashes", "deployFailed", "newErrors", "releaseWorse", "deploySucceeded", "jobFailed", "jobMissed", "diskLow"] as const) if (rules[k] !== undefined) next.rules[k] = Boolean(rules[k]);
    if (rules.errorRatePct !== undefined) {
      const v = rules.errorRatePct;
      if (v === null || v === "") next.rules.errorRatePct = null;
      else if (typeof v === "number" && Number.isFinite(v) && v >= 0.1 && v <= 100) next.rules.errorRatePct = Math.round(v * 10) / 10;
      else return { ok: false, error: "invalid_threshold" };
    }
    if (rules.p95Ms !== undefined) {
      const v = rules.p95Ms;
      if (v === null || v === "") next.rules.p95Ms = null;
      else if (typeof v === "number" && Number.isInteger(v) && v >= 50 && v <= 60_000) next.rules.p95Ms = v;
      else return { ok: false, error: "invalid_threshold" };
    }
    if (rules.monthlyRequests !== undefined) {
      const v = rules.monthlyRequests;
      if (v === null || v === "") next.rules.monthlyRequests = null;
      else if (typeof v === "number" && Number.isInteger(v) && v >= 1000 && v <= 1e12) next.rules.monthlyRequests = v;
      else return { ok: false, error: "invalid_threshold" };
    }
    if (rules.monthlyGb !== undefined) {
      const v = rules.monthlyGb;
      if (v === null || v === "") next.rules.monthlyGb = null;
      else if (typeof v === "number" && Number.isFinite(v) && v >= 0.1 && v <= 1e6) next.rules.monthlyGb = Math.round(v * 10) / 10;
      else return { ok: false, error: "invalid_threshold" };
    }
  }
  return { ok: true, settings: next, newWebhookSecret };
}

// ---------- which environments and kinds ----------

export function environmentWatched(setting: AlertEnvironments, tier: string): boolean {
  if (setting === "all") return true;
  if (setting === "production") return PROD_TIERS.has(tier);
  return tier !== "dev";
}

// ---------- jobs ----------

export interface JobRunFact { name: string; status: string; finishedAt: Date | null }

/** Names of jobs whose latest finished run failed, sorted. Runs still going don't count either way. */
export function failingJobs(runs: JobRunFact[]): string[] {
  const latest = new Map<string, JobRunFact>();
  for (const r of runs) {
    if (!r.finishedAt || (r.status !== "failed" && r.status !== "succeeded")) continue;
    const seen = latest.get(r.name);
    if (!seen || seen.finishedAt!.getTime() < r.finishedAt.getTime()) latest.set(r.name, r);
  }
  return [...latest.values()].filter((r) => r.status === "failed").map((r) => r.name).sort();
}

/** "Job nightly-report failed (exit 1, scheduled run)." Never the job's output: it can hold anything. */
export function jobFailedSummary(input: { name: string; exitCode: number | null; trigger: string }): string {
  const how = input.trigger === "manual" ? "run by hand" : "scheduled run";
  return `Job ${input.name} failed (${input.exitCode === null ? "no exit code" : `exit ${input.exitCode}`}, ${how}). Its log is on the Jobs tab.`;
}

/** How long after its time a scheduled run may start before it counts as missed. */
export const JOB_MISSED_GRACE_MS = 10 * 60_000;

export interface MissedJob { name: string; expectedAt: Date }

/**
 * Scheduled jobs whose latest due run (at least JOB_MISSED_GRACE_MS ago) has not started. `lastScheduledStart` is
 * the newest start of a scheduled run per job. A due time at or before `notBefore` (the app's last save, when a
 * schedule may have been added or changed) is never counted, so a new or edited job is only judged by later runs.
 */
export function missedJobs(jobs: ReadonlyArray<{ name: string; schedule: string }>, lastScheduledStart: ReadonlyMap<string, Date>, now: Date, notBefore: Date): MissedJob[] {
  const out: MissedJob[] = [];
  for (const job of jobs) {
    const due = previousCronRun(job.schedule, new Date(now.getTime() - JOB_MISSED_GRACE_MS));
    if (!due || due.getTime() <= notBefore.getTime()) continue;
    const started = lastScheduledStart.get(job.name);
    // The agent starts a run during its minute; a minute of slack covers clocks a little apart.
    if (started && started.getTime() >= due.getTime() - 60_000) continue;
    out.push({ name: job.name, expectedAt: due });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

const hhmm = (d: Date) => `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")} UTC`;

/** "Job nightly-report did not start at 03:00 UTC." plus how long the server has been silent, when it has. */
export function jobMissedSummary(missed: MissedJob[], serverSilentMinutes: number | null): string {
  const first = missed[0];
  const more = missed.length > 1 ? ` (and ${missed.length - 1} more job${missed.length > 2 ? "s" : ""})` : "";
  const silent = serverSilentMinutes !== null && serverSilentMinutes >= 5 ? ` Its server last checked in ${serverSilentMinutes >= 120 ? `${Math.round(serverSilentMinutes / 60)} hours` : `${serverSilentMinutes} minutes`} ago.` : "";
  return `Job ${first.name} did not start at ${hhmm(first.expectedAt)}${more}.${silent} The Jobs tab shows its runs.`;
}

export function ruleEnabled(rules: AlertRules, kind: AlertKind): boolean {
  switch (kind) {
    case "down": return rules.down;
    case "crashed": case "out_of_memory": return rules.crashes;
    case "deploy_failed": case "canary_rolled_back": return rules.deployFailed;
    case "error_rate": return rules.errorRatePct !== null;
    case "slow": return rules.p95Ms !== null;
    case "new_error": return rules.newErrors;
    case "release_worse": return rules.releaseWorse;
    case "deploy_succeeded": return rules.deploySucceeded;
    case "job_failed": return rules.jobFailed;
    case "job_missed": return rules.jobMissed;
    case "disk_low": return rules.diskLow;
    case "usage_limit": return rules.monthlyRequests !== null || rules.monthlyGb !== null;
  }
}

// ---------- traffic evaluation ----------

export interface AlertSample { requests: number; status5xx: number; p95Ms: number | null; probeOk: boolean | null }

/**
 * Given the newest samples for one environment (oldest first) and which condition alerts are open, say what
 * fires and what resolves. Down needs two failed health checks in a row; error rate and latency need
 * MIN_REQUESTS in the window and resolve once back under the threshold.
 */
export function evaluateSamples(samples: AlertSample[], rules: AlertRules, open: ReadonlySet<AlertKind>):
  { fire: Array<{ kind: AlertKind; summary: string }>; resolve: Array<{ kind: AlertKind; summary: string }> } {
  const fire: Array<{ kind: AlertKind; summary: string }> = [];
  const resolve: Array<{ kind: AlertKind; summary: string }> = [];
  const window = samples.slice(-WINDOW_SAMPLES);
  const last = window[window.length - 1];
  if (!last) return { fire, resolve };

  const probes = window.filter((s) => s.probeOk !== null);
  const lastTwo = probes.slice(-2);
  if (rules.down && lastTwo.length === 2 && lastTwo.every((s) => s.probeOk === false) && !open.has("down")) fire.push({ kind: "down", summary: "The health path failed two checks in a row." });
  if (open.has("down") && (probes[probes.length - 1]?.probeOk === true || !rules.down)) resolve.push({ kind: "down", summary: "The health path is answering again." });

  const requests = window.reduce((a, s) => a + s.requests, 0);
  const errors = window.reduce((a, s) => a + s.status5xx, 0);
  const rate = requests ? (errors / requests) * 100 : 0;
  const thr = rules.errorRatePct;
  if (thr !== null && requests >= MIN_REQUESTS && rate > thr && !open.has("error_rate")) fire.push({ kind: "error_rate", summary: `${fmt(rate)}% of ${requests} requests in the last 5 minutes were server errors (threshold ${fmt(thr)}%).` });
  if (open.has("error_rate") && (thr === null || rate <= thr)) resolve.push({ kind: "error_rate", summary: thr === null ? "The error-rate rule was turned off." : `Server errors are back to ${fmt(rate)}%.` });

  const weighted = window.filter((s) => s.p95Ms !== null && s.requests > 0);
  const wReq = weighted.reduce((a, s) => a + s.requests, 0);
  const p95 = wReq ? Math.round(weighted.reduce((a, s) => a + (s.p95Ms as number) * s.requests, 0) / wReq) : null;
  const lim = rules.p95Ms;
  if (lim !== null && p95 !== null && wReq >= MIN_REQUESTS && p95 > lim && !open.has("slow")) fire.push({ kind: "slow", summary: `Responses are slow: p95 ${p95} ms over the last 5 minutes (threshold ${lim} ms).` });
  if (open.has("slow") && (lim === null || p95 === null || p95 <= lim)) resolve.push({ kind: "slow", summary: lim === null ? "The latency rule was turned off." : `p95 is back to ${p95 ?? 0} ms.` });

  return { fire, resolve };
}

function fmt(n: number): string { return n >= 10 ? n.toFixed(0) : n.toFixed(1).replace(/\.0$/, ""); }

// ---------- messages ----------

export const KIND_TITLE: Record<AlertKind, string> = {
  down: "is down", error_rate: "has a high error rate", slow: "is responding slowly", crashed: "crashed", out_of_memory: "ran out of memory", deploy_failed: "deploy failed", canary_rolled_back: "rollout was rolled back", new_error: "has a new error", release_worse: "release looks worse than the one before", usage_limit: "is nearing or past its monthly limit", deploy_succeeded: "deployed", job_failed: "job failed", job_missed: "job did not start", disk_low: "server is running out of disk space",
};

export interface RenderedAlert { subject: string; text: string; html: string; slack: { text: string }; webhook: Record<string, unknown> }

function esc(s: string): string { return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string); }
function slackEsc(s: string): string { return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }

export function renderAlert(input: { id: string; kind: AlertKind; state: AlertState; appName: string; environmentName: string; summary: string; url: string; at: Date; test?: boolean }): RenderedAlert {
  const what = `${input.environmentName} ${KIND_TITLE[input.kind]}`;
  const head = input.state === "resolved" ? `Resolved: ${input.appName} ${input.environmentName} is healthy again` : `${input.appName}: ${what}`;
  const subject = `${input.test ? "[Test] " : ""}${head}`;
  const text = `${subject}\n\n${input.summary}\n\nOpen in V19: ${input.url}\n\nYou get this because alerts are on for ${input.appName} in V19 Hosting. Change them under the app's Settings tab.`;
  const html = `<p style="font:600 15px system-ui,sans-serif;margin:0 0 8px">${esc(subject)}</p><p style="font:14px system-ui,sans-serif;margin:0 0 12px">${esc(input.summary)}</p><p style="font:14px system-ui,sans-serif"><a href="${esc(input.url)}">Open in V19</a></p><p style="font:12px system-ui,sans-serif;color:#71717a">You get this because alerts are on for ${esc(input.appName)} in V19 Hosting. Change them under the app's Settings tab.</p>`;
  const icon = input.state === "resolved" || input.kind === "deploy_succeeded" ? (input.kind === "deploy_succeeded" ? ":white_check_mark:" : ":large_green_circle:") : input.state === "firing" ? ":red_circle:" : ":warning:";
  return {
    subject, text, html,
    slack: { text: `${icon} *${slackEsc(subject)}*\n${slackEsc(input.summary)}\n<${input.url}|Open in V19>` },
    webhook: { type: "hosting.alert", id: input.id, kind: input.kind, state: input.state, app: input.appName, environment: input.environmentName, summary: input.summary, url: input.url, at: input.at.toISOString(), test: Boolean(input.test) },
  };
}

/** What a "deploy went live" notice says. Commit and branch only; never who (no email addresses) or any value. */
export function deployLiveSummary(input: { commitSha: string; branch: string | null; gradual?: boolean; rollback?: boolean }): string {
  const commit = `Commit ${input.commitSha.slice(0, 7)}${input.branch ? ` from ${input.branch}` : ""}`;
  if (input.rollback) return `${commit} is live again after a rollback. It serves all traffic.`;
  return input.gradual ? `${commit} finished its gradual rollout and now serves all traffic.` : `${commit} is live and serves all traffic. The previous version stopped.`;
}
