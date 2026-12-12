import "server-only";

import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { conversationRuleOn, withConversationTag } from "./conversationRule";

/**
 * Owners and admins switch "resolve every conversation before merging" on or
 * off per environment (the `merge:conversations-resolved` tag). It applies to
 * V19 Code pull requests into any branch with a deploy rule for that
 * environment. Audited `forgejo.conversation_rule_on|off`.
 */

export interface ConversationRuleRow {
  environmentId: string;
  environment: string;
  on: boolean;
  /** "owner/name: branch pattern" of the V19 Code deploy rules that feed it. */
  branches: string[];
}

/** Environments that V19 Code repositories deploy to, with the rule's state. */
export async function listConversationRules(organizationId: string): Promise<ConversationRuleRow[]> {
  return listV19CodeEnvironmentSwitches(organizationId, conversationRuleOn);
}

/** Environments that V19 Code repositories deploy to, with whether `isOn` holds for each one's tags. */
export async function listV19CodeEnvironmentSwitches(organizationId: string, isOn: (tags: readonly string[]) => boolean): Promise<ConversationRuleRow[]> {
  const repositories = await prisma.repository.findMany({ where: { organizationId, provider: "forgejo" }, select: { id: true, remoteOwner: true, remoteName: true }, take: 100 });
  if (repositories.length === 0) return [];
  const policies = await prisma.branchEnvironmentPolicy.findMany({
    where: { organizationId, enabled: true, repositoryId: { in: repositories.map((repository) => repository.id) } },
    select: { branchPattern: true, repositoryId: true, environment: { select: { id: true, name: true, tags: true } } },
    take: 500,
  });
  const rows = new Map<string, ConversationRuleRow>();
  for (const policy of policies) {
    const repository = repositories.find((entry) => entry.id === policy.repositoryId);
    if (!repository) continue;
    const row = rows.get(policy.environment.id) ?? { environmentId: policy.environment.id, environment: policy.environment.name, on: isOn(policy.environment.tags ?? []), branches: [] };
    row.branches.push(`${repository.remoteOwner}/${repository.remoteName}: ${policy.branchPattern}`);
    rows.set(policy.environment.id, row);
  }
  return [...rows.values()].map((row) => ({ ...row, branches: [...new Set(row.branches)].sort() })).sort((a, b) => a.environment.localeCompare(b.environment));
}

export async function setConversationRule(
  ctx: { organizationId: string; userId: string },
  environmentId: string,
  on: boolean,
): Promise<{ ok: true; changed: boolean } | { ok: false; error: "not_found" }> {
  const env = await prisma.environment.findFirst({ where: { id: environmentId, organizationId: ctx.organizationId }, select: { id: true, name: true, tags: true } });
  if (!env) return { ok: false, error: "not_found" };
  const tags = withConversationTag(env.tags, on);
  if (conversationRuleOn(env.tags) === on) return { ok: true, changed: false };
  await prisma.environment.update({ where: { id: env.id }, data: { tags } });
  try {
    await appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId: ctx.organizationId,
      kind: on ? "forgejo.conversation_rule_on" : "forgejo.conversation_rule_off",
      subjectKind: "environment",
      subjectId: env.id,
      outcome: "ok",
      summary: `${on ? "Switched on" : "Switched off"} "resolve every conversation before merging" for V19 Code pull requests deploying to ${env.name}`,
      actorUserId: ctx.userId,
      detailJson: { environment: env.name, on },
    });
  } catch { /* best-effort */ }
  return { ok: true, changed: true };
}
