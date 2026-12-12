import "server-only";

import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { nameRulesFromTags, sameNameRules, withNameRuleTags, type NameRuleSettings } from "./nameRules";

/**
 * Owners and admins set the pull request title and branch name rules for V19
 * Code pull requests per environment (tags `merge:pull-title:<rule>`,
 * `merge:branch-name:<pattern>`). They apply to pull requests into any branch
 * of a V19 Code repository with a deploy rule for that environment. Audited
 * `forgejo.name_rules_changed` with the old and new settings.
 */

export interface NameRulesRow {
  environmentId: string;
  environment: string;
  settings: NameRuleSettings;
  /** "owner/name: branch pattern" of the V19 Code deploy rules that feed it. */
  branches: string[];
}

export async function listNameRules(organizationId: string): Promise<NameRulesRow[]> {
  const repositories = await prisma.repository.findMany({ where: { organizationId, provider: "forgejo" }, select: { id: true, remoteOwner: true, remoteName: true }, take: 100 });
  if (repositories.length === 0) return [];
  const policies = await prisma.branchEnvironmentPolicy.findMany({
    where: { organizationId, enabled: true, repositoryId: { in: repositories.map((repository) => repository.id) } },
    select: { branchPattern: true, repositoryId: true, environment: { select: { id: true, name: true, tags: true } } },
    take: 500,
  });
  const rows = new Map<string, NameRulesRow>();
  for (const policy of policies) {
    const repository = repositories.find((entry) => entry.id === policy.repositoryId);
    if (!repository) continue;
    const row = rows.get(policy.environment.id) ?? { environmentId: policy.environment.id, environment: policy.environment.name, settings: nameRulesFromTags(policy.environment.tags ?? []), branches: [] };
    row.branches.push(`${repository.remoteOwner}/${repository.remoteName}: ${policy.branchPattern}`);
    rows.set(policy.environment.id, row);
  }
  return [...rows.values()].map((row) => ({ ...row, branches: [...new Set(row.branches)].sort() })).sort((a, b) => a.environment.localeCompare(b.environment));
}

export async function setNameRules(
  ctx: { organizationId: string; userId: string },
  environmentId: string,
  settings: NameRuleSettings,
): Promise<{ ok: true; changed: boolean } | { ok: false; error: "not_found" }> {
  const env = await prisma.environment.findFirst({ where: { id: environmentId, organizationId: ctx.organizationId }, select: { id: true, name: true, tags: true } });
  if (!env) return { ok: false, error: "not_found" };
  const before = nameRulesFromTags(env.tags);
  if (sameNameRules(before, settings)) return { ok: true, changed: false };
  await prisma.environment.update({ where: { id: env.id }, data: { tags: withNameRuleTags(env.tags, settings) } });
  try {
    await appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId: ctx.organizationId,
      kind: "forgejo.name_rules_changed",
      subjectKind: "environment",
      subjectId: env.id,
      outcome: "ok",
      summary: `Changed the pull request title and branch name rules for V19 Code pull requests deploying to ${env.name}`,
      actorUserId: ctx.userId,
      detailJson: { environment: env.name, before, after: settings },
    });
  } catch { /* best-effort */ }
  return { ok: true, changed: true };
}
