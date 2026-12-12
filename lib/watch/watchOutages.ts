/**
 * V19 Watch outages, pure part: when a check counts as down, when it is back, what the alert says, and uptime.
 * No I/O; watchOutageStore.ts stores outages and delivers alerts by email, Slack and signed webhook.
 *
 * A check is down once its newest runs failed `afterFailures` times in a row (default 2, so one blip never
 * alerts), and it is back at its first good run. One open outage per check. This is separate from the release
 * verdict: an outage alerts at any time, not only in the window after a release.
 */
import { slackUrlOk, webhookUrlOk, type RenderedAlert } from "@/lib/hosting/hostingAlerts";

export const AFTER_FAILURES_MIN = 1;
export const AFTER_FAILURES_MAX = 5;
export const AFTER_FAILURES_DEFAULT = 2;
/** Choices for "Mute alerts": minutes. 0 turns alerts back on. */
export const MUTE_MINUTES = [0, 60, 240, 1440] as const;

export type OutageStep = "open" | "resolve" | "none";

/** What the newest run means for the check's outage. `recentOk` is newest first and includes the run just stored. */
export function outageStep(input: { hasOpen: boolean; recentOk: readonly boolean[]; afterFailures: number }): OutageStep {
  const newest = input.recentOk[0];
  if (newest === undefined) return "none";
  if (newest) return input.hasOpen ? "resolve" : "none";
  if (input.hasOpen) return "none";
  const need = Math.min(AFTER_FAILURES_MAX, Math.max(AFTER_FAILURES_MIN, Math.trunc(input.afterFailures) || AFTER_FAILURES_DEFAULT));
  if (input.recentOk.length < need) return "none";
  return input.recentOk.slice(0, need).every((ok) => !ok) ? "open" : "none";
}

export const FAILURE_WORDS: Record<string, string> = {
  timeout: "it did not answer in time",
  connection_failed: "the connection failed",
  unexpected_status: "it answered with an unexpected status",
  missing_text: "the page did not contain the expected text",
  blocked_address: "its address now points somewhere V19 does not call",
  invalid_url: "its address is not valid",
  too_slow: "it answered slower than its limit",
  forbidden_text: "the page contained text that must not appear",
  json_mismatch: "a JSON value in the answer was not as expected",
  certificate_expiring: "its certificate expires soon",
  headers_unreadable: "its saved request headers could not be opened, so it was not sent",
};

/** "it answered with status 503" or the plain words for the failure. Never a guess: unknown kinds say so. */
export function failureWords(failure: string | null, statusCode: number | null): string {
  if (failure === "unexpected_status" && statusCode) return `it answered with status ${statusCode}`;
  return FAILURE_WORDS[failure ?? ""] ?? "the check failed";
}

/** "45 seconds", "12 minutes", "3 hours 5 minutes", "2 days 4 hours". */
export function durationWords(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  const unit = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  if (s < 60) return unit(s, "second");
  const m = Math.round(s / 60);
  if (m < 60) return unit(m, "minute");
  if (m < 1440) { const h = Math.floor(m / 60), rest = m % 60; return rest ? `${unit(h, "hour")} ${unit(rest, "minute")}` : unit(h, "hour"); }
  const d = Math.floor(m / 1440), h = Math.round((m % 1440) / 60);
  return h ? `${unit(d, "day")} ${unit(h, "hour")}` : unit(d, "day");
}

/** Share of runs that passed, to two decimals, floored so 99.999 never shows as 100. Null without runs: never a guess. */
export function uptimePercent(runs: number, failed: number): number | null {
  if (runs <= 0) return null;
  return Math.floor(((runs - Math.min(failed, runs)) / runs) * 10_000) / 100;
}

function esc(s: string): string { return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string); }
function slackEsc(s: string): string { return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }

export interface OutageMessageInput {
  id: string;
  state: "down" | "recovered" | "test";
  service: string;
  environment: string;
  check: string;
  /** Host only: a check address can carry a path the team would not want in a chat channel. */
  host: string;
  failure: string | null;
  statusCode: number | null;
  failedRuns: number;
  startedAt: Date;
  resolvedAt: Date | null;
  /** The commit live when it started, when V19 deployed it. */
  commitSha: string | null;
  url: string;
  at: Date;
}

/** The same words by email, Slack and webhook. Says what V19 measured and from where, nothing about the cause. */
export function renderOutage(input: OutageMessageInput): RenderedAlert {
  const where = `${input.service} in ${input.environment}`;
  const subject = input.state === "test" ? `[Test] V19 Watch alerts reach you`
    : input.state === "recovered" ? `Recovered: ${where} · ${input.check} is answering again`
    : `Down: ${where} · ${input.check}`;
  const summary = input.state === "test" ? "This is a test from V19 Watch. Real alerts look like this and say which check is down and why."
    : input.state === "recovered"
      ? `${input.check} (${input.host}) passed again after ${durationWords((input.resolvedAt ?? input.at).getTime() - input.startedAt.getTime())} down.`
      : `${input.check} (${input.host}) failed ${input.failedRuns} ${input.failedRuns === 1 ? "run" : "runs"} in a row: ${failureWords(input.failure, input.statusCode)}.${input.commitSha ? ` Live commit ${input.commitSha.slice(0, 7)}.` : ""} Checked from V19's servers in one region.`;
  const foot = "You get this because V19 Watch alerts are on for this workspace. Change them in the cockpit under Watch → Alerts.";
  const icon = input.state === "recovered" ? ":large_green_circle:" : input.state === "down" ? ":red_circle:" : ":warning:";
  return {
    subject,
    text: `${subject}\n\n${summary}\n\nOpen in V19: ${input.url}\n\n${foot}`,
    html: `<p style="font:600 15px system-ui,sans-serif;margin:0 0 8px">${esc(subject)}</p><p style="font:14px system-ui,sans-serif;margin:0 0 12px">${esc(summary)}</p><p style="font:14px system-ui,sans-serif"><a href="${esc(input.url)}">Open in V19</a></p><p style="font:12px system-ui,sans-serif;color:#71717a">${esc(foot)}</p>`,
    slack: { text: `${icon} *${slackEsc(subject)}*\n${slackEsc(summary)}\n<${input.url}|Open in V19>` },
    webhook: {
      type: "watch.alert", id: input.id, state: input.state, service: input.service, environment: input.environment, check: input.check, host: input.host,
      failure: input.state === "down" ? input.failure : null, statusCode: input.state === "down" ? input.statusCode : null,
      startedAt: input.startedAt.toISOString(), resolvedAt: input.resolvedAt ? input.resolvedAt.toISOString() : null, commitSha: input.commitSha, summary, url: input.url, at: input.at.toISOString(),
    },
  };
}

export interface AlertSettingsInput { email: boolean; slackUrl: string | null | undefined; webhookUrl: string | null | undefined; afterFailures: number }
export type AlertSettingsError = "invalid_slack_url" | "invalid_webhook_url" | "invalid_after_failures";

/**
 * Reads the alert form. A URL left out (undefined) keeps what is saved; an empty string removes it.
 * URLs are write-only: the cockpit never gets them back, only a hint.
 */
export function validateAlertSettings(raw: Record<string, unknown>): { ok: true; value: AlertSettingsInput } | { ok: false; error: AlertSettingsError } {
  const url = (v: unknown) => (v === undefined ? undefined : typeof v === "string" && v.trim() ? v.trim() : null);
  const slackUrl = url(raw.slackUrl), webhookUrl = url(raw.webhookUrl);
  if (slackUrl && !slackUrlOk(slackUrl)) return { ok: false, error: "invalid_slack_url" };
  if (webhookUrl && !webhookUrlOk(webhookUrl)) return { ok: false, error: "invalid_webhook_url" };
  const after = raw.afterFailures === undefined ? AFTER_FAILURES_DEFAULT : Number(raw.afterFailures);
  if (!Number.isInteger(after) || after < AFTER_FAILURES_MIN || after > AFTER_FAILURES_MAX) return { ok: false, error: "invalid_after_failures" };
  return { ok: true, value: { email: raw.email !== false, slackUrl, webhookUrl, afterFailures: after } };
}

/** Whether alerts for a service are muted at `now`. */
export function muted(until: Date | null | undefined, now: Date): boolean {
  return Boolean(until && until.getTime() > now.getTime());
}
