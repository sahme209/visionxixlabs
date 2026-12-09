import "server-only";

import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { listCommitRules } from "./commitRulesServer";
import { deployTargetsFromTags, parseDeployRuleInput, sameDeployTargets, withDeployTargetTags, type DeployRuleInputError } from "./deployRule";

/**
 * Owners and admins choose, per environment, where a V19 Code pull request's
 * head commit must deploy successfully before it merges (tags
 * `merge:deployed:<slug>` and `merge:deployed:preview`). Audited
 * `forgejo.deploy_rule_changed` with the old and new targets.
 */

export interface DeployRuleRow {
  environmentId: string;
  environment: string;
  slug: string;
  targets: string[];
  branches: string[];
}

export interface DeployRuleChoice { slug: string; name: string }

export async function listDeployRules(organizationId: string): Promise<{ environments: DeployRuleRow[]; choices: DeployRuleChoice[] }> {
  const rows = await listCommitRules(organizationId);
  if (rows.length === 0) return { environments: [], choices: [] };
  const envs = await prisma.environment.findMany({ where: { organizationId }, select: { id: true, slug: true, name: true, tags: true }, orderBy: [{ displayOrder: "asc" }, { name: "asc" }], take: 200 });
  return {
    environments: rows.map((row) => {
      const env = envs.find((entry) => entry.id === row.environmentId);
      return { environmentId: row.environmentId, environment: row.environment, slug: env?.slug ?? "", targets: deployTargetsFromTags(env?.tags ?? []), branches: row.branches };
    }),
    choices: envs.map((env) => ({ slug: env.slug, name: env.name })),
  };
}

export async function setDeployRule(
  ctx: { organizationId: string; userId: string },
  environmentId: string,
  input: unknown,
): Promise<{ ok: true; changed: boolean } | { ok: false; error: "not_found" | DeployRuleInputError }> {
  const env = await prisma.environment.findFirst({ where: { id: environmentId, organizationId: ctx.organizationId }, select: { id: true, slug: true, name: true, tags: true } });
  if (!env) return { ok: false, error: "not_found" };
  const slugs = (await prisma.environment.findMany({ where: { organizationId: ctx.organizationId }, select: { slug: true }, take: 200 })).map((row) => row.slug);
  const parsed = parseDeployRuleInput(input, { slugs, self: env.slug });
  if (!parsed.ok) return parsed;
  const before = deployTargetsFromTags(env.tags);
  if (sameDeployTargets(before, parsed.targets)) return { ok: true, changed: false };
  await prisma.environment.update({ where: { id: env.id }, data: { tags: withDeployTargetTags(env.tags, parsed.targets) } });
  try {
    await appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId: ctx.organizationId,
      kind: "forgejo.deploy_rule_changed",
      subjectKind: "environment",
      subjectId: env.id,
      outcome: "ok",
      summary: parsed.targets.length > 0
        ? `V19 Code pull requests deploying to ${env.name} must now deploy first to: ${parsed.targets.join(", ")}`
        : `V19 Code pull requests deploying to ${env.name} no longer need to deploy anywhere first`,
      actorUserId: ctx.userId,
      detailJson: { environment: env.name, before, after: parsed.targets },
    });
  } catch { /* best-effort */ }
  return { ok: true, changed: true };
}
