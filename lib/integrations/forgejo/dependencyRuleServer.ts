import "server-only";

import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { DEP_RULE_IDS, type DepAction, type DepRule } from "@/lib/depReview/depReviewRules";
import { listConversationRules } from "./conversationRuleServer";
import { dependencyActions, dependencyPolicyTags, dependencyRuleFromTags, withDependencyActions, withDependencyRuleTag } from "./dependencyRule";

/**
 * Owners and admins switch dependency review before merging on or off per environment (the
 * `merge:deps-review` tag) and choose what each dependency rule does there (`dep-block|warn|off:<rule>`
 * tags, shared with the dependency review on that environment's deploy approvals). Audited
 * `forgejo.dependency_rule_changed` with before and after.
 */

export interface DependencyRuleRow {
  environmentId: string;
  environment: string;
  on: boolean;
  actions: Record<DepRule, DepAction>;
  /** Registries listed with dep-registry: tags (read only here). */
  registries: string[];
  branches: string[];
}

export async function listDependencyRules(organizationId: string): Promise<DependencyRuleRow[]> {
  const rows = await listConversationRules(organizationId);
  if (rows.length === 0) return [];
  const envs = await prisma.environment.findMany({ where: { organizationId, id: { in: rows.map((row) => row.environmentId) } }, select: { id: true, tags: true }, take: 200 });
  return rows.map((row) => {
    const tags = envs.find((env) => env.id === row.environmentId)?.tags ?? [];
    return {
      environmentId: row.environmentId,
      environment: row.environment,
      on: dependencyRuleFromTags(tags),
      actions: dependencyActions(tags),
      registries: dependencyPolicyTags(tags).filter((tag) => tag.startsWith("dep-registry:")).map((tag) => tag.slice("dep-registry:".length)),
      branches: row.branches,
    };
  });
}

export function parseDependencyActions(value: unknown): Partial<Record<DepRule, DepAction>> | null {
  if (value === undefined) return {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const out: Partial<Record<DepRule, DepAction>> = {};
  for (const [rule, action] of Object.entries(value as Record<string, unknown>)) {
    if (!(DEP_RULE_IDS as string[]).includes(rule)) return null;
    if (action !== "block" && action !== "warn" && action !== "off") return null;
    out[rule as DepRule] = action;
  }
  return out;
}

export async function setDependencyRule(
  ctx: { organizationId: string; userId: string },
  environmentId: string,
  change: { on: boolean; actions: Partial<Record<DepRule, DepAction>> },
): Promise<{ ok: true; changed: boolean } | { ok: false; error: "not_found" }> {
  const env = await prisma.environment.findFirst({ where: { id: environmentId, organizationId: ctx.organizationId }, select: { id: true, name: true, tags: true } });
  if (!env) return { ok: false, error: "not_found" };
  const next = withDependencyActions(withDependencyRuleTag(env.tags, change.on), change.actions);
  const before = { on: dependencyRuleFromTags(env.tags), policy: dependencyPolicyTags(env.tags) };
  const after = { on: dependencyRuleFromTags(next), policy: dependencyPolicyTags(next) };
  if (before.on === after.on && before.policy.join(",") === after.policy.join(",")) return { ok: true, changed: false };
  await prisma.environment.update({ where: { id: env.id }, data: { tags: next } });
  try {
    await appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId: ctx.organizationId,
      kind: "forgejo.dependency_rule_changed",
      subjectKind: "environment",
      subjectId: env.id,
      outcome: "ok",
      summary: `${after.on ? "Dependency review before merging is on" : "Dependency review before merging is off"} for V19 Code pull requests deploying to ${env.name}${before.policy.join(",") !== after.policy.join(",") ? "; dependency policy changed" : ""}`,
      actorUserId: ctx.userId,
      detailJson: { environment: env.name, before, after },
    });
  } catch { /* best-effort */ }
  return { ok: true, changed: true };
}
