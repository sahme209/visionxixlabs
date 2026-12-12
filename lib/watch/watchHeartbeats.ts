/**
 * V19 Watch heartbeat checks, pure rules. A scheduled job (cron, backup, batch run) calls its heartbeat address when
 * it finishes; V19 says it is late when no good ping arrived within its schedule plus grace, and failed when the job
 * reported a failure after its last good ping. No I/O here.
 */

export const HEARTBEAT_EVERY_MIN = 1;
export const HEARTBEAT_EVERY_MAX = 43_200; // 30 days
export const HEARTBEAT_GRACE_MIN = 1;
export const HEARTBEAT_GRACE_MAX = 1_440;
export const HEARTBEATS_PER_SERVICE = 10;
/** Pings closer together than this are answered but not stored (a job in a tight loop must not fill the table). */
export const PING_GAP_MS = 5_000;

export type HeartbeatState = "waiting" | "up" | "late" | "failed";
export type PingKind = "ok" | "fail" | "start";
export const STATE_WORDS: Record<HeartbeatState, string> = { waiting: "Waiting for the first ping", up: "On time", late: "Late", failed: "Reported a failure" };

export interface HeartbeatInput { name: string; everyMinutes: number; graceMinutes: number; enabled: boolean }
export type HeartbeatError = "name_invalid" | "every_invalid" | "grace_invalid";

export function validateHeartbeat(raw: Record<string, unknown>): { ok: true; value: HeartbeatInput } | { ok: false; error: HeartbeatError } {
  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  if (!name || name.length > 80 || /[\r\n]/.test(name)) return { ok: false, error: "name_invalid" };
  const every = Number(raw.everyMinutes);
  if (!Number.isInteger(every) || every < HEARTBEAT_EVERY_MIN || every > HEARTBEAT_EVERY_MAX) return { ok: false, error: "every_invalid" };
  const grace = Number(raw.graceMinutes);
  if (!Number.isInteger(grace) || grace < HEARTBEAT_GRACE_MIN || grace > HEARTBEAT_GRACE_MAX) return { ok: false, error: "grace_invalid" };
  return { ok: true, value: { name, everyMinutes: every, graceMinutes: grace, enabled: raw.enabled !== false } };
}

export function pingKind(raw: string | null | undefined): PingKind | null {
  if (raw == null || raw === "" || raw === "ok" || raw === "success") return "ok";
  if (raw === "fail" || raw === "failure" || raw === "failed") return "fail";
  if (raw === "start") return "start";
  return null;
}

export interface HeartbeatFacts { createdAt: Date; lastOkAt: Date | null; lastFailAt: Date | null; everyMinutes: number; graceMinutes: number }

/** When the next good ping is due at the latest (schedule plus grace after the last good one, or after it was made). */
export function dueBy(f: HeartbeatFacts): Date {
  return new Date((f.lastOkAt ?? f.createdAt).getTime() + (f.everyMinutes + f.graceMinutes) * 60_000);
}

export function heartbeatState(f: HeartbeatFacts, now: Date): HeartbeatState {
  if (f.lastFailAt && (!f.lastOkAt || f.lastFailAt.getTime() > f.lastOkAt.getTime())) return "failed";
  if (now.getTime() > dueBy(f).getTime()) return "late";
  return f.lastOkAt ? "up" : "waiting";
}

const bad = (s: HeartbeatState) => s === "late" || s === "failed";
/** Alert once going bad, once coming back. Late to failed (or back) is the same stretch: no second alert. */
export function heartbeatStep(previous: HeartbeatState, next: HeartbeatState): "down" | "recovered" | "none" {
  if (!bad(previous) && bad(next)) return "down";
  if (bad(previous) && next === "up") return "recovered";
  return "none";
}

export function everyWords(minutes: number): string {
  if (minutes % 1440 === 0) return minutes === 1440 ? "every day" : `every ${minutes / 1440} days`;
  if (minutes % 60 === 0) return minutes === 60 ? "every hour" : `every ${minutes / 60} hours`;
  return minutes === 1 ? "every minute" : `every ${minutes} minutes`;
}

export interface HeartbeatAlertInput { id: string; state: "down" | "recovered"; reason: HeartbeatState; service: string; environment: string; heartbeat: string; everyMinutes: number; graceMinutes: number; lastOkAt: Date | null; url: string; at: Date }

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const slackEsc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Same words by email, Slack and signed webhook. Says what V19 saw (pings), never why the job stopped. */
export function renderHeartbeatAlert(i: HeartbeatAlertInput) {
  const where = `${i.service} in ${i.environment}`;
  const subject = i.state === "recovered" ? `Recovered: ${where} · ${i.heartbeat} checked in again` : i.reason === "failed" ? `Failed: ${where} · ${i.heartbeat} reported a failure` : `Late: ${where} · ${i.heartbeat} did not check in`;
  const last = i.lastOkAt ? `Last good ping ${i.lastOkAt.toISOString().replace("T", " ").slice(0, 16)} UTC.` : "No good ping yet.";
  const summary = i.state === "recovered" ? `${i.heartbeat} sent a good ping again.`
    : i.reason === "failed" ? `${i.heartbeat} called its heartbeat address with a failure. ${last}`
    : `${i.heartbeat} runs ${everyWords(i.everyMinutes)} and gets ${i.graceMinutes} min of grace, but no good ping arrived. ${last}`;
  const foot = "You get this because V19 Watch alerts are on for this workspace. Change them in the cockpit under Watch → Alerts.";
  const icon = i.state === "recovered" ? ":large_green_circle:" : ":red_circle:";
  return {
    subject,
    text: `${subject}\n\n${summary}\n\nOpen in V19: ${i.url}\n\n${foot}`,
    html: `<p style="font:600 15px system-ui,sans-serif;margin:0 0 8px">${esc(subject)}</p><p style="font:14px system-ui,sans-serif;margin:0 0 12px">${esc(summary)}</p><p style="font:14px system-ui,sans-serif"><a href="${esc(i.url)}">Open in V19</a></p><p style="font:12px system-ui,sans-serif;color:#71717a">${esc(foot)}</p>`,
    slack: { text: `${icon} *${slackEsc(subject)}*\n${slackEsc(summary)}\n<${i.url}|Open in V19>` },
    webhook: { type: "watch.heartbeat", id: i.id, state: i.state, reason: i.reason, service: i.service, environment: i.environment, heartbeat: i.heartbeat, lastOkAt: i.lastOkAt ? i.lastOkAt.toISOString() : null, summary, url: i.url, at: i.at.toISOString() },
  };
}

/** The address a job calls. The token is the only secret; V19 keeps its SHA-256 only. */
export function pingUrl(origin: string, token: string): string {
  return `${origin}/api/watch/heartbeat/${token}`;
}
export const TOKEN_RE = /^hb_[A-Za-z0-9_-]{32,64}$/;
