import "server-only";

import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { commitRulesFromTags, sameCommitRules, withCommitRuleTags, type CommitRuleSettings } from "./commitRules";

/**
 * Owners and admins set the review and commit rules for V19 Code pull requests
 * per environment (tags `merge:approvals:<n>`, `merge:commit-message:<rule>`,
 * `merge:author-domain:<domain>`). They apply to pull requests into any branch
 * of a V19 Code repository with a deploy rule for that environment. Audited
 * `forgejo.commit_rules_changed` with the old and new settings.
 */

export interface CommitRulesRow {
  environmentId: string;
  environment: string;
  settings: CommitRuleSettings;
  /** "owner/name: branch pattern" of the V19 Code deploy rules that feed it. */
  branches: string[];
}

export async function listCommitRules(organizationId: string): Promise<CommitRulesRow[]> {
  const repositories = await prisma.repository.findMany({ where: { organizationId, provider: "forgejo" }, select: { id: true, remoteOwner: true, remoteName: true }, take: 100 });
  if (repositories.length === 0) return [];
  const policies = await prisma.branchEnvironmentPolicy.findMany({
    where: { organizationId, enabled: true, repositoryId: { in: repositories.map((repository) => repository.id) } },
    select: { branchPattern: true, repositoryId: true, environment: { select: { id: true, name: true, tags: true } } },
    take: 500,
  });
  const rows = new Map<string, CommitRulesRow>();
  for (const policy of policies) {
    const repository = repositories.find((entry) => entry.id === policy.repositoryId);
    if (!repository) continue;
    const row = rows.get(policy.environment.id) ?? { environmentId: policy.environment.id, environment: policy.environment.name, settings: commitRulesFromTags(policy.environment.tags ?? []), branches: [] };
    row.branches.push(`${repository.remoteOwner}/${repository.remoteName}: ${policy.branchPattern}`);
    rows.set(policy.environment.id, row);
  }
  return [...rows.values()].map((row) => ({ ...row, branches: [...new Set(row.branches)].sort() })).sort((a, b) => a.environment.localeCompare(b.environment));
}

export async function setCommitRules(
  ctx: { organizationId: string; userId: string },
  environmentId: string,
  settings: CommitRuleSettings,
): Promise<{ ok: true; changed: boolean } | { ok: false; error: "not_found" }> {
  const env = await prisma.environment.findFirst({ where: { id: environmentId, organizationId: ctx.organizationId }, select: { id: true, name: true, tags: true } });
  if (!env) return { ok: false, error: "not_found" };
  const before = commitRulesFromTags(env.tags);
  if (sameCommitRules(before, settings)) return { ok: true, changed: false };
  await prisma.environment.update({ where: { id: env.id }, data: { tags: withCommitRuleTags(env.tags, settings) } });
  try {
    await appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId: ctx.organizationId,
      kind: "forgejo.commit_rules_changed",
      subjectKind: "environment",
      subjectId: env.id,
      outcome: "ok",
      summary: `Changed the review and commit rules for V19 Code pull requests deploying to ${env.name}`,
      actorUserId: ctx.userId,
      detailJson: { environment: env.name, before, after: settings },
    });
  } catch { /* best-effort */ }
  return { ok: true, changed: true };
}
