import "server-only";

/**
 * Reads and saves a workspace's own API key policy (rules in apiKeyWorkspacePolicy.ts).
 * A missing table (the migration not yet applied) reads as no policy; any other failed read is null,
 * and every mint path refuses with api_key_policy_unavailable rather than skip the policy.
 */
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { NO_API_KEY_POLICY, policyLoosened, policySentence, type ApiKeyWorkspacePolicy } from "./apiKeyWorkspacePolicy";

const missingTable = (e: unknown) => typeof e === "object" && e !== null && (e as { code?: unknown }).code === "P2021";

export async function readApiKeyWorkspacePolicy(organizationId: string): Promise<ApiKeyWorkspacePolicy | null> {
  try {
    const row = await prisma.workspaceApiKeyPolicy.findUnique({ where: { organizationId }, select: { maxDays: true, requireCidrsLive: true } });
    return row ? { maxDays: row.maxDays, requireCidrsLive: row.requireCidrsLive } : NO_API_KEY_POLICY;
  } catch (e) {
    return missingTable(e) ? NO_API_KEY_POLICY : null;
  }
}

export type SavePolicyResult = { ok: true; policy: ApiKeyWorkspacePolicy; changed: boolean } | { ok: false; error: "api_key_policy_unavailable" };

/** Saves the policy and records who changed what. Loosening it is its own audit kind, which raises a security alert. */
export async function saveApiKeyWorkspacePolicy(input: { organizationId: string; policy: ApiKeyWorkspacePolicy; actorUserId: string; actorEmail: string }): Promise<SavePolicyResult> {
  const before = await readApiKeyWorkspacePolicy(input.organizationId);
  if (!before) return { ok: false, error: "api_key_policy_unavailable" };
  const after = input.policy;
  if (before.maxDays === after.maxDays && before.requireCidrsLive === after.requireCidrsLive) return { ok: true, policy: after, changed: false };
  try {
    await prisma.workspaceApiKeyPolicy.upsert({
      where: { organizationId: input.organizationId },
      create: { organizationId: input.organizationId, maxDays: after.maxDays, requireCidrsLive: after.requireCidrsLive, updatedBy: input.actorEmail },
      update: { maxDays: after.maxDays, requireCidrsLive: after.requireCidrsLive, updatedBy: input.actorEmail },
    });
  } catch {
    return { ok: false, error: "api_key_policy_unavailable" };
  }
  const loosened = policyLoosened(before, after);
  await appendAuditEvent(prisma as unknown as AuditEventRepo, {
    organizationId: input.organizationId, kind: loosened ? "api_key.policy_loosened" : "api_key.policy_tightened", subjectKind: "workspace", subjectId: input.organizationId,
    summary: `${input.actorEmail} changed the API key policy. Before: ${policySentence(before)} Now: ${policySentence(after)}`,
    actorUserId: input.actorUserId, detailJson: { before, after },
  }).catch(() => undefined);
  return { ok: true, policy: after, changed: true };
}
