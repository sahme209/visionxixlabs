import "server-only";
import { rotatedKeyOwner } from "@/lib/iam/serviceAccounts";

/**
 * Rotate an API key (cockpit API keys page and desktop Settings → API keys). The workspace comes from
 * the caller's session, never the request. The old key is claimed first, so two clicks never make two
 * replacements; if minting the replacement fails, the claim is undone and nothing changes.
 */
import { prisma } from "@/lib/db";
import { mintApiKeyRecord } from "./mintApiKeyRecord";
import { MAX_ACTIVE_KEYS } from "./selfServiceApiKeyPolicy";
import { planRotation } from "./apiKeyRotation";
import { workspaceUnenrolled } from "@/lib/governance/intelligence/enrolledRefusal";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { dispatchWebhookEvent } from "@/lib/webhooks/dispatchWebhookEvent";
import type { ApiKeyEnv } from "./apiKeyCrypto";
import { narrowerScopes } from "./keyScopeUse";
import { capExpiry } from "./apiKeyWorkspacePolicy";
import { readApiKeyWorkspacePolicy } from "./apiKeyWorkspacePolicyServer";

export type RotateError = "not_found" | "overlap_invalid" | "scopes_not_narrower" | "key_revoked" | "key_expired" | "key_already_rotated" | "too_many_keys" | "governance_enrolled_credential_increase" | "api_keys_unavailable" | "api_key_policy_unavailable";

export type RotateResult =
  | { ok: true; apiKey: { id: string; prefix: string; env: string; scopes: readonly string[]; expiresAt: Date | null; plaintext: string; allowedCidrs: string[] }; oldKeyEndsAt: Date }
  | { ok: false; error: RotateError; status: number };

const STATUS: Record<RotateError, number> = {
  not_found: 404, overlap_invalid: 400, scopes_not_narrower: 400, key_revoked: 409, key_expired: 409, key_already_rotated: 409, too_many_keys: 409,
  governance_enrolled_credential_increase: 409, api_keys_unavailable: 503, api_key_policy_unavailable: 503,
};
const fail = (error: RotateError): RotateResult => ({ ok: false, error, status: STATUS[error] });

export async function rotateApiKey(input: { organizationId: string; apiKeyId: string; overlapHours: unknown; /** Optional: keep only these permissions (each must be one the old key allows). */ scopes?: unknown; actorUserId: string; actorEmail: string; surface: "cockpit" | "desktop" }): Promise<RotateResult> {
  const now = new Date();
  const key = await prisma.apiKey.findFirst({
    where: { id: input.apiKeyId, organizationId: input.organizationId },
    select: { id: true, name: true, prefix: true, env: true, scopes: true, allowedCidrs: true, createdAt: true, expiresAt: true, revokedAt: true, rotatedAt: true, createdBy: true },
  });
  if (!key) return fail("not_found");
  const plan = planRotation(key, input.overlapHours, now);
  if (!plan.ok) return fail(plan.error);
  const oldScopes = Array.isArray(key.scopes) ? key.scopes.map(String) : [];
  // A rotation may narrow what the key can do, never widen it.
  const narrowed = input.scopes === undefined || input.scopes === null ? null : narrowerScopes(oldScopes, input.scopes);
  if (narrowed && !narrowed.ok) return fail("scopes_not_narrower");
  const newScopes: readonly unknown[] = narrowed?.ok ? narrowed.scopes : oldScopes;
  const removed = narrowed?.ok ? oldScopes.filter((s) => !narrowed.scopes.includes(s as never)) : [];
  // The replacement lasts no longer than the workspace's own policy allows (never longer than the old key was given).
  const policy = await readApiKeyWorkspacePolicy(input.organizationId);
  if (!policy) return fail("api_key_policy_unavailable");
  const newExpiresAt = capExpiry(plan.newExpiresAt, policy, now);
  // With an overlap, both keys work for a while: that is one more live credential.
  if (!plan.revokeOldNow) {
    const active = await prisma.apiKey.count({ where: { organizationId: input.organizationId, revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] } });
    if (active >= MAX_ACTIVE_KEYS) return fail("too_many_keys");
    if (!await workspaceUnenrolled(input.organizationId)) return fail("governance_enrolled_credential_increase");
  }
  const claimed = await prisma.apiKey.updateMany({ where: { id: key.id, organizationId: input.organizationId, revokedAt: null, rotatedAt: null }, data: { rotatedAt: now } });
  if (claimed.count !== 1) return fail("key_already_rotated");

  let minted: Awaited<ReturnType<typeof mintApiKeyRecord>>;
  try {
    minted = await mintApiKeyRecord({
      organizationId: input.organizationId, name: key.name, scopes: newScopes, env: key.env as ApiKeyEnv,
      createdBy: rotatedKeyOwner(key.createdBy, input.actorEmail), expiresAt: newExpiresAt, allowedCidrs: key.allowedCidrs, correlationId: `${input.surface}_apikey_rotate_${key.id}`,
    });
  } catch {
    await prisma.apiKey.updateMany({ where: { id: key.id, rotatedAt: now }, data: { rotatedAt: null } }).catch(() => undefined);
    return fail("api_keys_unavailable");
  }

  // The replacement exists; from here the old key's end is recorded, and only then is the change announced.
  await prisma.apiKey.update({
    where: { id: key.id },
    data: plan.revokeOldNow
      ? { replacedById: minted.apiKeyId, revokedAt: now, revokedReason: "rotated" }
      : { replacedById: minted.apiKeyId, expiresAt: plan.oldExpiresAt },
  });
  if (plan.revokeOldNow) {
    // Same as a revoke: what the old key asked for and hasn't started can no longer proceed.
    await prisma.agentGatewayRequest.updateMany({
      where: { organizationId: input.organizationId, apiKeyId: key.id, status: { in: ["pending", "approved"] }, outcome: null },
      data: { status: "rejected", decisionNote: "Cancelled: the agent's API key was rotated with no overlap." },
    }).catch(() => undefined);
  }
  const overlapText = plan.revokeOldNow ? "the old key stopped working at once" : `the old key works until ${plan.oldExpiresAt.toISOString()}`;
  await appendAuditEvent(prisma as unknown as AuditEventRepo, {
    organizationId: input.organizationId, kind: "api_key.rotated", subjectKind: "api_key", subjectId: key.id,
    summary: `Rotated API key "${key.name}" (${key.prefix}…) to ${minted.prefix}…; ${overlapText}${removed.length ? `; the new key no longer has ${removed.join(", ")}` : ""}`, actorUserId: input.actorUserId,
  }).catch(() => false);
  try {
    await dispatchWebhookEvent({
      organizationId: input.organizationId, eventKind: "api_key.rotated",
      data: { apiKeyId: key.id, name: key.name, prefix: key.prefix, newApiKeyId: minted.apiKeyId, newPrefix: minted.prefix, oldKeyEndsAt: plan.oldExpiresAt.toISOString(), newKeyExpiresAt: newExpiresAt.toISOString(), rotatedBy: input.actorEmail, newScopes: minted.scopes, removedScopes: removed },
    });
  } catch { /* best-effort */ }
  return {
    ok: true,
    apiKey: { id: minted.apiKeyId, prefix: minted.prefix, env: minted.env, scopes: minted.scopes, expiresAt: minted.expiresAt, plaintext: minted.plaintext, allowedCidrs: key.allowedCidrs },
    oldKeyEndsAt: plan.oldExpiresAt,
  };
}
