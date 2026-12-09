import "server-only";

import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { listV19CodeEnvironmentSwitches, type ConversationRuleRow } from "./conversationRuleServer";
import { upToDateRuleOn, withUpToDateTag } from "./upToDateRule";

/**
 * Owners and admins switch "require branches to be up to date before merging"
 * on or off per environment (the `merge:up-to-date` tag). It applies to V19 Code
 * pull requests into any branch with a deploy rule for that environment.
 * Audited `forgejo.up_to_date_rule_on|off`.
 */

export type UpToDateRuleRow = ConversationRuleRow;

export function listUpToDateRules(organizationId: string): Promise<UpToDateRuleRow[]> {
  return listV19CodeEnvironmentSwitches(organizationId, upToDateRuleOn);
}

export async function setUpToDateRule(
  ctx: { organizationId: string; userId: string },
  environmentId: string,
  on: boolean,
): Promise<{ ok: true; changed: boolean } | { ok: false; error: "not_found" }> {
  const env = await prisma.environment.findFirst({ where: { id: environmentId, organizationId: ctx.organizationId }, select: { id: true, name: true, tags: true } });
  if (!env) return { ok: false, error: "not_found" };
  if (upToDateRuleOn(env.tags) === on) return { ok: true, changed: false };
  await prisma.environment.update({ where: { id: env.id }, data: { tags: withUpToDateTag(env.tags, on) } });
  try {
    await appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId: ctx.organizationId,
      kind: on ? "forgejo.up_to_date_rule_on" : "forgejo.up_to_date_rule_off",
      subjectKind: "environment",
      subjectId: env.id,
      outcome: "ok",
      summary: `${on ? "Switched on" : "Switched off"} "require branches to be up to date before merging" for V19 Code pull requests deploying to ${env.name}`,
      actorUserId: ctx.userId,
      detailJson: { environment: env.name, on },
    });
  } catch { /* best-effort */ }
  return { ok: true, changed: true };
}
