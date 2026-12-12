/**
 * V19 Secrets: pure rules (docs/product/v19-secrets.md). No I/O.
 *
 * V19 Secrets builds on the built-in secrets store (lib/releaseops/releaseSecrets.ts). What it adds:
 *   - every change of a value is a governed `secret` change, so a production secret changes only through the
 *     environment's freezes, change window and approvals, like a deployment;
 *   - every value is a numbered version with a keyed fingerprint, and every workload that receives a secret
 *     records which version it got, so a release can be tied to the exact secret versions it ran with;
 *   - rotation is finished only when no workload still runs the old version, and reminders fire when it's due.
 * Values are never shown to people: not after saving, not to admins, not in logs.
 */

export const SECRETS_KILL_SWITCH = "V19_SECRETS";
/** V19 Secrets is on unless V19_SECRETS=off (the store then behaves as before: direct saves, no versions). */
export function secretsEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return (env[SECRETS_KILL_SWITCH] ?? "").trim().toLowerCase() !== "off";
}

/** A retired version keeps its encrypted value this long, so it can be restored; after that only its fingerprint. */
export const SECRET_ROLLBACK_DAYS = 30;
/** Workloads that read a secret within this many days count as still using it. */
export const SECRET_USE_LOOKBACK_DAYS = 30;
export const MIN_ROTATE_DAYS = 1;
export const MAX_ROTATE_DAYS = 730;
/** A reminder is "due soon" this many days ahead. */
export const DUE_SOON_DAYS = 7;
export const SECRET_SUBMITTER = "v19-secrets";

export const SECRET_ACTIONS = ["set", "rollback", "delete"] as const;
export type SecretAction = (typeof SECRET_ACTIONS)[number];
export const SECRET_REQUEST_STATUSES = ["awaiting_approval", "applied", "blocked", "canceled"] as const;
export type SecretRequestStatus = (typeof SECRET_REQUEST_STATUSES)[number];
export const CONSUMER_KINDS = ["deployment", "hosting", "batch", "runner"] as const;
export type ConsumerKind = (typeof CONSUMER_KINDS)[number];

/** The governed-change target for a secret. Values never appear in it. */
export function secretTarget(name: string): string { return `secret:${name}`; }

/** The fingerprint context: one per workspace, so the same value has the same fingerprint in every environment. */
export function secretFingerprintContext(organizationId: string): string { return `secret-fp:${organizationId}`; }

/** The encryption context of a value waiting for approval. Bound to the request, so it can't be moved. */
export function secretPendingContext(organizationId: string, requestId: string): string { return `secret-pending:${organizationId}:${requestId}`; }

/**
 * The content a secret change submits to change intake. It names the version by fingerprint, never by value, so
 * restoring an earlier version has the same content (and hash) as the change that first set it: intake then
 * treats it as returning to approved content.
 */
export function secretChangeContent(input: { name: string; environmentSlug: string; action: SecretAction; fingerprint: string }): string {
  return JSON.stringify({ v: 1, secret: input.name, environment: input.environmentSlug, ...(input.action === "delete" ? { delete: true } : { fingerprint: input.fingerprint }) });
}

export type ReasonCheck = { ok: true; value: string } | { ok: false; error: "reason_required" };
export function checkReason(raw: unknown): ReasonCheck {
  const value = typeof raw === "string" ? raw.trim().slice(0, 1000) : "";
  return value.length >= 10 ? { ok: true, value } : { ok: false, error: "reason_required" };
}

export function checkRotateEveryDays(raw: unknown): { ok: true; value: number | null } | { ok: false; error: "rotate_days_invalid" } {
  if (raw === null || raw === undefined || raw === "" || raw === 0 || raw === "0") return { ok: true, value: null };
  const n = typeof raw === "string" ? Number(raw) : raw;
  return typeof n === "number" && Number.isInteger(n) && n >= MIN_ROTATE_DAYS && n <= MAX_ROTATE_DAYS ? { ok: true, value: n } : { ok: false, error: "rotate_days_invalid" };
}

export interface EnvironmentLike { id: string; slug: string; name: string; tier: string }

/**
 * The environment whose rules govern a change. A secret for one environment follows that environment. A secret
 * shared by every environment reaches production too, so it follows the strictest one: the first production
 * environment, else the first environment. Null only when the workspace has no environments.
 */
export function governingEnvironment<T extends EnvironmentLike>(environments: readonly T[], environmentId: string): T | null {
  if (environmentId) return environments.find((e) => e.id === environmentId) ?? null;
  return environments.find((e) => e.tier === "prod") ?? environments[0] ?? null;
}

export type RotationStatus = "no_policy" | "ok" | "due_soon" | "overdue";
export interface RotationState { status: RotationStatus; dueAt: Date | null; daysLeft: number | null }

/** When a secret is due for rotation, counted from when its current value was set. */
export function rotationState(input: { rotatedAt: Date | null; createdAt: Date; rotateEveryDays: number | null }, now: Date): RotationState {
  if (!input.rotateEveryDays) return { status: "no_policy", dueAt: null, daysLeft: null };
  const from = input.rotatedAt ?? input.createdAt;
  const dueAt = new Date(from.getTime() + input.rotateEveryDays * 86_400_000);
  const daysLeft = Math.floor((dueAt.getTime() - now.getTime()) / 86_400_000);
  return { status: dueAt <= now ? "overdue" : daysLeft < DUE_SOON_DAYS ? "due_soon" : "ok", dueAt, daysLeft };
}

/** Whether a reminder should be sent now: due, and none sent since it became due. */
export function reminderDue(input: { rotatedAt: Date | null; createdAt: Date; rotateEveryDays: number | null; lastReminderAt: Date | null }, now: Date): boolean {
  const state = rotationState(input, now);
  if (state.status !== "overdue" || !state.dueAt) return false;
  return !input.lastReminderAt || input.lastReminderAt < state.dueAt;
}

export interface UseLike { consumerKind: string; consumerKey: string; consumerLabel: string; consumerId: string; version: number; createdAt: Date }
export interface ConsumerState { consumerKind: string; consumerKey: string; label: string; lastRunId: string; version: number; lastUsedAt: Date; current: boolean }

/**
 * Each workload's latest read of a secret, newest first. A workload whose latest read got an older version than
 * the current one still runs with the old value: rotation isn't finished until it redeploys or reruns.
 */
export function consumersOf(uses: readonly UseLike[], currentVersion: number, now: Date): ConsumerState[] {
  const cutoff = now.getTime() - SECRET_USE_LOOKBACK_DAYS * 86_400_000;
  const latest = new Map<string, UseLike>();
  for (const u of uses) {
    if (u.createdAt.getTime() < cutoff) continue;
    const key = `${u.consumerKind}\u0000${u.consumerKey}`;
    const seen = latest.get(key);
    if (!seen || u.createdAt > seen.createdAt) latest.set(key, u);
  }
  return [...latest.values()]
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .map((u) => ({ consumerKind: u.consumerKind, consumerKey: u.consumerKey, label: u.consumerLabel, lastRunId: u.consumerId, version: u.version, lastUsedAt: u.createdAt, current: u.version >= currentVersion }));
}

/** Rotation is complete when every workload seen since the value changed has read the current version. */
export function rotationComplete(consumers: readonly ConsumerState[]): boolean {
  return consumers.every((c) => c.current);
}

/**
 * Secrets whose production value is the same as a non-production one (same fingerprint in the same workspace).
 * A value that also lives in development is as exposed as development is. Returns the names, sorted.
 */
export function valuesReusedAcrossTiers(rows: ReadonlyArray<{ name: string; environmentId: string; fingerprint: string }>, tierOf: (environmentId: string) => string | null): string[] {
  const prodFps = new Map<string, string>();
  const otherFps = new Set<string>();
  for (const r of rows) {
    if (!r.fingerprint || !r.environmentId) continue;
    if (tierOf(r.environmentId) === "prod") prodFps.set(r.fingerprint, r.name);
    else otherFps.add(r.fingerprint);
  }
  return [...new Set([...prodFps].filter(([fp]) => otherFps.has(fp)).map(([, name]) => name))].sort();
}

/** One line for the audit log and the governed change. Never contains a value. */
export function describeSecretChange(input: { action: SecretAction; name: string; scope: string; fingerprint?: string; rollbackToVersion?: number | null; reason: string }): string {
  const what = input.action === "delete" ? `Delete secret ${input.name}`
    : input.action === "rollback" ? `Restore secret ${input.name} to version ${input.rollbackToVersion}`
    : `Set a new value for secret ${input.name}`;
  return `${what} (${input.scope}${input.fingerprint && input.action !== "delete" ? `, fingerprint ${input.fingerprint}` : ""}): ${input.reason}`.slice(0, 2000);
}

/**
 * Masks secret values in a line of workload output before it is stored or shown. Values shorter than 4
 * characters are left alone (too likely to match ordinary text) but such values are refused when saved anyway.
 */
export function maskSecretValues(line: string, values: readonly string[]): string {
  let out = line;
  for (const v of [...values].filter((x) => x.length >= 4).sort((a, b) => b.length - a.length)) out = out.split(v).join("***");
  return out;
}

/**
 * A secret nothing has received for the whole look-back window (and that has existed at least that long) is
 * unused: days since its last read, or since it was created when it was never read. Otherwise null.
 */
export function unusedDays(input: { createdAt: Date; lastReadAt: Date | null; recentConsumers: number }, now: Date): number | null {
  if (input.recentConsumers > 0) return null;
  const since = input.lastReadAt && input.lastReadAt > input.createdAt ? input.lastReadAt : input.createdAt;
  const days = Math.floor((now.getTime() - since.getTime()) / 86_400_000);
  return days >= SECRET_USE_LOOKBACK_DAYS ? days : null;
}

/**
 * A leak mark says: every version up to `leakedVersion` is exposed. The leak is "live" while the current value is
 * one of them, "running" while a workload seen in the look-back window still holds one, and "contained" once the
 * value was replaced and nothing seen still runs an exposed version. V19 can't revoke the credential at its
 * provider: contained means V19's workloads moved on, not that the old value stopped working.
 */
export type LeakStatus = "live" | "running" | "contained";
export function leakStatus(input: { version: number; leakedVersion: number | null }, consumers: ReadonlyArray<{ version: number }>): { status: LeakStatus; exposedWorkloads: number } | null {
  if (input.leakedVersion == null) return null;
  const exposedWorkloads = consumers.filter((c) => c.version <= input.leakedVersion!).length;
  if (input.version <= input.leakedVersion) return { status: "live", exposedWorkloads };
  return { status: exposedWorkloads > 0 ? "running" : "contained", exposedWorkloads };
}

export function checkLeakNote(raw: unknown): { ok: true; value: string } | { ok: false; error: "leak_note_required" } {
  const value = typeof raw === "string" ? raw.trim().slice(0, 300) : "";
  return value.length >= 10 ? { ok: true, value } : { ok: false, error: "leak_note_required" };
}
