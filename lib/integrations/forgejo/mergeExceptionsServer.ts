import "server-only";

import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { listV19CodeEnvironmentSwitches, type ConversationRuleRow } from "./conversationRuleServer";
import { exceptionsAllowed, MERGE_EXCEPTION_KIND, withExceptionsTag } from "./mergeExceptions";

/**
 * Owners and admins allow or stop exceptions to V19 Code merge rules per environment
 * (the `merge:exceptions` tag). Stopping them voids every open exception for that
 * environment at once, and the merge check stops counting approved ones.
 * Audited `forgejo.merge_exceptions_on|off`.
 */

export type MergeExceptionsRow = ConversationRuleRow;

export function listMergeExceptionSwitches(organizationId: string): Promise<MergeExceptionsRow[]> {
  return listV19CodeEnvironmentSwitches(organizationId, exceptionsAllowed);
}

export async function setMergeExceptions(
  ctx: { organizationId: string; userId: string },
  environmentId: string,
  on: boolean,
): Promise<{ ok: true; changed: boolean; voided: number } | { ok: false; error: "not_found" }> {
  const env = await prisma.environment.findFirst({ where: { id: environmentId, organizationId: ctx.organizationId }, select: { id: true, name: true, tags: true } });
  if (!env) return { ok: false, error: "not_found" };
  if (exceptionsAllowed(env.tags) === on) return { ok: true, changed: false, voided: 0 };
  await prisma.environment.update({ where: { id: env.id }, data: { tags: withExceptionsTag(env.tags, on) } });
  const voided = on ? 0 : (await prisma.deployApprovalRequest.updateMany({
    where: { organizationId: ctx.organizationId, environmentId: env.id, kind: MERGE_EXCEPTION_KIND, status: { in: ["pending", "approved"] } },
    data: { status: "voided", decidedNote: "Voided by V19: exceptions to merge rules were switched off for this environment." },
  })).count;
  try {
    await appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId: ctx.organizationId,
      kind: on ? "forgejo.merge_exceptions_on" : "forgejo.merge_exceptions_off",
      subjectKind: "environment",
      subjectId: env.id,
      outcome: "ok",
      summary: `${on ? "Allowed" : "Stopped"} exceptions to V19 Code merge rules for pull requests deploying to ${env.name}${voided > 0 ? ` (${voided} open exception${voided === 1 ? "" : "s"} voided)` : ""}`,
      actorUserId: ctx.userId,
      detailJson: { environment: env.name, on, voided },
    });
  } catch { /* best-effort */ }
  return { ok: true, changed: true, voided };
}
