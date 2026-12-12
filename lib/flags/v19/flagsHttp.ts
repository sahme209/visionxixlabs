import "server-only";

import { cancelFlip, createFlag, readFlags, requestFlip, type FlagsCaller, type FlagsResult } from "./flagStore";

/**
 * V19 Flags over HTTP for signed-in people, shared by the cockpit (/api/control/flags) and, next, the
 * desktop app, so both apply the same rules.
 *   read    every flag with what each environment serves and any change in flight (any member)
 *   create  { action: "create", key, name, description?, type?, variants?, defaultOnVariant?, defaultOffVariant? }
 *   flip    { action: "flip", flagKey, environment, enabled, onVariant?, offVariant?, steps?, stepMinutes?, autoRevert?, scheduledFor?, reason, targeting? }
 *   cancel  { action: "cancel", flipId }
 * Creating and changing flags needs the owner, admin or operator role; every change still passes the
 * environment's gates and approvals.
 */

export interface FlagsHttpOut { status: number; body: unknown }

const CHANGE_ROLES = new Set(["owner", "admin", "operator"]);
export function canChangeFlags(roles: readonly string[]): boolean { return roles.some((r) => CHANGE_ROLES.has(r)); }

function out<T>(r: FlagsResult<T>, status = 200): FlagsHttpOut {
  return r.ok ? { status, body: { ok: true, data: r.value } } : { status: r.status, body: { ok: false, error: r.error, ...(r.detail ? { detail: r.detail } : {}) } };
}

export async function readFlagsHttp(ctx: FlagsCaller): Promise<FlagsHttpOut> {
  const r = await readFlags(ctx.organizationId);
  return r.ok ? { status: 200, body: { ok: true, data: { canChange: ctx.canChange, flags: r.value } } } : out(r);
}

export async function writeFlagsHttp(ctx: FlagsCaller, body: Record<string, unknown> | null): Promise<FlagsHttpOut> {
  switch (body?.action) {
    case "create": return out(await createFlag(ctx, body), 201);
    case "flip": return out(await requestFlip(ctx, { flagKey: body.flagKey, environment: body.environment, enabled: body.enabled, onVariant: body.onVariant, offVariant: body.offVariant, steps: body.steps, stepMinutes: body.stepMinutes, autoRevert: body.autoRevert, scheduledFor: body.scheduledFor, reason: body.reason, targeting: body.targeting }), 201);
    case "cancel": return out(await cancelFlip(ctx, body.flipId));
    default: return { status: 422, body: { ok: false, error: "action_invalid" } };
  }
}
