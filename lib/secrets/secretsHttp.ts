import "server-only";

import { cancelSecretChange, markSecretLeaked, readSecrets, requestSecretChange, setSecretPolicy, type SecretsCaller, type SecretsResult } from "./secretsStore";

/**
 * V19 Secrets over HTTP for signed-in people, shared by the cockpit (/api/control/secrets) and the desktop app
 * (/api/desktop/secrets), so both apply the same rules.
 *   read     every secret's scope, version, fingerprint, rotation, history and which workloads use which version
 *   request  { action: "request", change: "set" | "rollback" | "delete", name, environmentId?, value?, rollbackToVersion?, reason }
 *   cancel   { action: "cancel", requestId }
 *   policy   { action: "policy", id, rotateEveryDays, description? }
 *   leak     { action: "leak", id, note } marks the current value as leaked; { action: "leak", id, clear: true } takes it back
 * Changing secrets needs the owner or admin role; every change passes the environment's change intake.
 * No action ever returns a value.
 */

export interface SecretsHttpOut { status: number; body: unknown }

const MANAGE_ROLES = new Set(["owner", "admin"]);
export function canManageSecrets(roles: readonly string[]): boolean { return roles.some((r) => MANAGE_ROLES.has(r)); }

function out<T>(r: SecretsResult<T>, status = 200): SecretsHttpOut {
  return r.ok ? { status, body: { ok: true, data: r.value } } : { status: r.status, body: { ok: false, error: r.error, ...(r.detail ? { detail: r.detail } : {}) } };
}

export async function readSecretsHttp(ctx: SecretsCaller): Promise<SecretsHttpOut> {
  return out(await readSecrets(ctx));
}

export async function writeSecretsHttp(ctx: SecretsCaller, body: Record<string, unknown> | null): Promise<SecretsHttpOut> {
  switch (body?.action) {
    case "request": return out(await requestSecretChange(ctx, { action: body.change, name: body.name, environmentId: body.environmentId, value: body.value, rollbackToVersion: body.rollbackToVersion, reason: body.reason }), 201);
    case "cancel": return out(await cancelSecretChange(ctx, body.requestId));
    case "policy": return out(await setSecretPolicy(ctx, { id: body.id, rotateEveryDays: body.rotateEveryDays, description: body.description }));
    case "leak": return out(await markSecretLeaked(ctx, { id: body.id, note: body.note, clear: body.clear }));
    default: return { status: 422, body: { ok: false, error: "action_invalid" } };
  }
}
