/**
 * V19 Hosting pre-deploy command: one command that runs before a new release takes traffic, like Render's
 * pre-deploy command and Heroku's release phase. The usual use is database migrations (`npx prisma migrate deploy`).
 * Pure rules, safe in the browser; saved by hostingRoutingStore.ts, sent to the server by hostingStore.ts.
 *
 * - It runs once per release, in a throwaway container of the new version with the same variables and secrets as the
 *   app, on the app's private network, after the build and before the first copy starts.
 * - Exit code 0 moves on to starting the new version. Anything else, or running past the time limit, fails the
 *   deploy and the version already live keeps serving. Changes the command made before it stopped stay made.
 * - Only releases run it (environments, rollbacks and gradual rollouts). Pull request and branch previews, folder
 *   uploads and release addresses never do: they get no secrets, and a migration must not run from a preview.
 * - If the server restarts while it runs, the release is tried again and the command runs again, so it should be
 *   safe to repeat (migration tools are).
 * The setting lives in the app's routing JSON (`routing.preDeploy = { command, timeoutMinutes }`).
 */

export const MAX_PRE_DEPLOY_LENGTH = 1000;
export const DEFAULT_PRE_DEPLOY_MINUTES = 10;
export const MAX_PRE_DEPLOY_MINUTES = 30;

export interface PreDeploy { command: string; timeoutMinutes: number }

/** What the server receives with a release to apply. */
export interface AgentPreDeploy { command: string; timeoutSeconds: number }

export type PreDeployError = "pre_deploy_invalid" | "pre_deploy_too_long" | "pre_deploy_timeout_invalid";

// Printable text, tabs and line breaks; no other control characters (they hide what actually runs).
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

function commandOk(c: unknown): c is string {
  return typeof c === "string" && c.trim().length > 0 && c.length <= MAX_PRE_DEPLOY_LENGTH && !CONTROL.test(c);
}

function minutesOk(m: unknown): m is number {
  return typeof m === "number" && Number.isInteger(m) && m >= 1 && m <= MAX_PRE_DEPLOY_MINUTES;
}

/** What was saved, or null when the app has no pre-deploy command. */
export function preDeployOf(routing: unknown): PreDeploy | null {
  const r = routing && typeof routing === "object" && !Array.isArray(routing) ? (routing as Record<string, unknown>).preDeploy : null;
  if (!r || typeof r !== "object" || Array.isArray(r)) return null;
  const o = r as Record<string, unknown>;
  if (!commandOk(o.command)) return null;
  return { command: o.command.trim(), timeoutMinutes: minutesOk(o.timeoutMinutes) ? o.timeoutMinutes : DEFAULT_PRE_DEPLOY_MINUTES };
}

/** A form's input: an empty command switches it off (`value: null`). */
export function validatePreDeploy(raw: unknown): { ok: true; value: PreDeploy | null } | { ok: false; error: PreDeployError } {
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
  if (!o) return { ok: false, error: "pre_deploy_invalid" };
  const command = o.command === undefined || o.command === null ? "" : o.command;
  if (typeof command !== "string") return { ok: false, error: "pre_deploy_invalid" };
  const trimmed = command.trim();
  if (!trimmed) return { ok: true, value: null };
  if (trimmed.length > MAX_PRE_DEPLOY_LENGTH) return { ok: false, error: "pre_deploy_too_long" };
  if (CONTROL.test(trimmed)) return { ok: false, error: "pre_deploy_invalid" };
  const minutes = o.timeoutMinutes === undefined || o.timeoutMinutes === null || o.timeoutMinutes === "" ? DEFAULT_PRE_DEPLOY_MINUTES : Number(o.timeoutMinutes);
  if (!minutesOk(minutes)) return { ok: false, error: "pre_deploy_timeout_invalid" };
  return { ok: true, value: { command: trimmed, timeoutMinutes: minutes } };
}

/** The routing JSON's preDeploy entry, or nothing when it is off. */
export function preDeployJson(p: PreDeploy | null): Record<string, unknown> {
  return p ? { preDeploy: { command: p.command, timeoutMinutes: p.timeoutMinutes } } : {};
}

/** Only releases run it: previews, folder uploads and release addresses never get it. */
export function preDeployFor(p: PreDeploy | null, kind: string): AgentPreDeploy | null {
  return p && kind === "release" ? { command: p.command, timeoutSeconds: p.timeoutMinutes * 60 } : null;
}

export function describePreDeploy(p: PreDeploy | null): string {
  return p ? `runs "${p.command.length > 80 ? `${p.command.slice(0, 77)}…` : p.command}" before each release takes traffic (up to ${p.timeoutMinutes} minute${p.timeoutMinutes === 1 ? "" : "s"})` : "runs nothing before a release takes traffic";
}

/** The reason the server reports when the command fails; hostingFailure.ts reads it back. */
export const PRE_DEPLOY_REASON_RE = /^pre-deploy command (failed \(exit code (\d+)\)|ran past (\d+) minutes?|could not start)/i;
