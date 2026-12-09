import "server-only";

import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { listConversationRules } from "./conversationRuleServer";
import { secretRuleFromTags, withSecretRuleTag } from "./secretRule";

/**
 * Owners and admins switch secret protection on or off per environment (the
 * `merge:secrets-block` tag): V19 Code pull requests into a branch that deploys
 * there then fail V19's merge check while any commit adds a credential.
 * Audited `forgejo.secret_rule_on|off`.
 */

export interface SecretRuleRow {
  environmentId: string;
  environment: string;
  on: boolean;
  branches: string[];
}

export async function listSecretRules(organizationId: string): Promise<SecretRuleRow[]> {
  const rows = await listConversationRules(organizationId);
  if (rows.length === 0) return [];
  const envs = await prisma.environment.findMany({ where: { organizationId, id: { in: rows.map((row) => row.environmentId) } }, select: { id: true, tags: true }, take: 200 });
  return rows.map((row) => ({
    environmentId: row.environmentId,
    environment: row.environment,
    on: secretRuleFromTags(envs.find((env) => env.id === row.environmentId)?.tags ?? []),
    branches: row.branches,
  }));
}

export async function setSecretRule(
  ctx: { organizationId: string; userId: string },
  environmentId: string,
  on: boolean,
): Promise<{ ok: true; changed: boolean } | { ok: false; error: "not_found" }> {
  const env = await prisma.environment.findFirst({ where: { id: environmentId, organizationId: ctx.organizationId }, select: { id: true, name: true, tags: true } });
  if (!env) return { ok: false, error: "not_found" };
  if (secretRuleFromTags(env.tags) === on) return { ok: true, changed: false };
  await prisma.environment.update({ where: { id: env.id }, data: { tags: withSecretRuleTag(env.tags, on) } });
  try {
    await appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId: ctx.organizationId,
      kind: on ? "forgejo.secret_rule_on" : "forgejo.secret_rule_off",
      subjectKind: "environment",
      subjectId: env.id,
      outcome: "ok",
      summary: `${on ? "Switched on" : "Switched off"} "block credentials in pull requests" for V19 Code pull requests deploying to ${env.name}`,
      actorUserId: ctx.userId,
      detailJson: { environment: env.name, on },
    });
  } catch { /* best-effort */ }
  return { ok: true, changed: true };
}
