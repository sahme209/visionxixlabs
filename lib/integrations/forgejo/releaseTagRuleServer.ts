import "server-only";

import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { listConversationRules } from "./conversationRuleServer";
import { loadCodeWorkspace } from "./forgejoCode";
import { createForgejoCodeClient } from "./forgejoCodeClient";
import {
  combineReleaseTagPatterns,
  normalizeReleaseTagPattern,
  planTagProtection,
  protectionState,
  releaseTagPatternsFromTags,
  withReleaseTagPatterns,
  MAX_RELEASE_TAG_PATTERNS,
  type ProtectionState,
} from "./releaseTagRule";

/**
 * Release tags only through V19: owners and admins name tag patterns per
 * environment; V19 keeps a server-side tag protection for each pattern on
 * every V19 Code repository deploying there (V19's account alone), and its own
 * tag and release forms only tag commits already on the default branch.
 * Audited `forgejo.release_tag_rule_changed`, `forgejo.tag_protection_added|removed`.
 */

export const RULE_CHANGED_KIND = "forgejo.release_tag_rule_changed";
export const PROTECTION_ADDED_KIND = "forgejo.tag_protection_added";
export const PROTECTION_REMOVED_KIND = "forgejo.tag_protection_removed";

export interface ReleaseTagRuleRow {
  environmentId: string;
  environment: string;
  patterns: string[];
  branches: string[];
}

export interface RepositoryTagProtection {
  repository: string;
  /** Null state: the server's rules couldn't be read. */
  patterns: Array<{ pattern: string; state: ProtectionState | null }>;
}

async function audit(organizationId: string, userId: string | null, kind: string, subjectKind: string, subjectId: string, summary: string, detailJson: Record<string, unknown>) {
  try {
    await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind, subjectKind, subjectId, outcome: "ok", summary, ...(userId ? { actorUserId: userId } : {}), detailJson });
  } catch { /* best-effort */ }
}

/** Release tag patterns for one repository: every environment an enabled deploy rule of it names. Throws when unreadable. */
export async function releaseTagPatternsForRepository(organizationId: string, repositoryId: string): Promise<string[]> {
  const policies = await prisma.branchEnvironmentPolicy.findMany({
    where: { organizationId, repositoryId, enabled: true },
    select: { environment: { select: { tags: true } } },
    take: 200,
  });
  return combineReleaseTagPatterns(policies.map((policy) => releaseTagPatternsFromTags(policy.environment.tags ?? [])));
}

/** Patterns per V19 Code repository id. */
async function patternsByRepository(organizationId: string, repositoryIds: readonly string[]): Promise<Map<string, string[]>> {
  const policies = await prisma.branchEnvironmentPolicy.findMany({
    where: { organizationId, enabled: true, repositoryId: { in: [...repositoryIds] } },
    select: { repositoryId: true, environment: { select: { tags: true } } },
    take: 500,
  });
  const lists = new Map<string, string[][]>();
  for (const policy of policies) {
    const list = lists.get(policy.repositoryId) ?? [];
    list.push(releaseTagPatternsFromTags(policy.environment.tags ?? []));
    lists.set(policy.repositoryId, list);
  }
  return new Map([...lists].map(([id, list]) => [id, combineReleaseTagPatterns(list)]));
}

export async function listReleaseTagRules(organizationId: string): Promise<ReleaseTagRuleRow[]> {
  const rows = await listConversationRules(organizationId);
  if (rows.length === 0) return [];
  const envs = await prisma.environment.findMany({ where: { organizationId, id: { in: rows.map((row) => row.environmentId) } }, select: { id: true, tags: true }, take: 200 });
  return rows.map((row) => ({
    environmentId: row.environmentId,
    environment: row.environment,
    patterns: releaseTagPatternsFromTags(envs.find((env) => env.id === row.environmentId)?.tags ?? []),
    branches: row.branches,
  }));
}

/** How the server protects each repository's release tag patterns, read now. Null when V19 Code isn't connected. */
export async function readTagProtection(organizationId: string, fetchImpl?: typeof fetch): Promise<RepositoryTagProtection[] | null> {
  const workspace = await loadCodeWorkspace(organizationId);
  if (!workspace) return null;
  const repositories = workspace.repositories.slice(0, 25);
  const wanted = await patternsByRepository(organizationId, repositories.map((repository) => repository.id));
  const withPatterns = repositories.filter((repository) => (wanted.get(repository.id) ?? []).length > 0);
  if (withPatterns.length === 0) return [];
  const self = createForgejoCodeClient(workspace.credential, { owner: withPatterns[0]!.owner, name: withPatterns[0]!.name }, fetchImpl ? { fetchImpl } : {});
  const login = await self.selfLogin().catch(() => null);
  return Promise.all(withPatterns.map(async (repository) => {
    const patterns = wanted.get(repository.id) ?? [];
    const client = createForgejoCodeClient(workspace.credential, { owner: repository.owner, name: repository.name }, fetchImpl ? { fetchImpl } : {});
    const rules = login ? await client.listTagProtections().catch(() => null) : null;
    return {
      repository: `${repository.owner}/${repository.name}`,
      patterns: patterns.map((pattern) => ({ pattern, state: rules && login ? protectionState(pattern, rules, login) : null })),
    };
  }));
}

export interface TagProtectionSync {
  added: number;
  removed: number;
  /** Repositories V19 couldn't read or change. */
  failed: string[];
}

/**
 * Adds a V19-only tag protection for every wanted pattern the server lacks;
 * with `dropped`, removes V19-only rules for patterns no environment asks for
 * any more. Rules someone else made are never changed. Best-effort per repository.
 */
export async function syncTagProtection(
  organizationId: string,
  opts: { repositoryIds?: readonly string[]; dropped?: readonly string[]; actorUserId?: string | null; fetchImpl?: typeof fetch } = {},
): Promise<TagProtectionSync | null> {
  const workspace = await loadCodeWorkspace(organizationId);
  if (!workspace) return null;
  const repositories = workspace.repositories
    .filter((repository) => !opts.repositoryIds || opts.repositoryIds.includes(repository.id))
    .slice(0, 25);
  const summary: TagProtectionSync = { added: 0, removed: 0, failed: [] };
  if (repositories.length === 0) return summary;
  const wanted = await patternsByRepository(organizationId, repositories.map((repository) => repository.id));
  const dropped = opts.dropped ?? [];
  const relevant = repositories.filter((repository) => (wanted.get(repository.id) ?? []).length > 0 || dropped.length > 0);
  if (relevant.length === 0) return summary;
  const options = opts.fetchImpl ? { fetchImpl: opts.fetchImpl } : {};
  const login = await createForgejoCodeClient(workspace.credential, { owner: relevant[0]!.owner, name: relevant[0]!.name }, options).selfLogin().catch(() => null);
  if (!login) return { ...summary, failed: relevant.map((repository) => `${repository.owner}/${repository.name}`) };
  for (const repository of relevant) {
    const fullName = `${repository.owner}/${repository.name}`;
    const client = createForgejoCodeClient(workspace.credential, { owner: repository.owner, name: repository.name }, options);
    try {
      const rules = await client.listTagProtections();
      if (rules === null) { summary.failed.push(fullName); continue; }
      const plan = planTagProtection({ wanted: wanted.get(repository.id) ?? [], protections: rules, v19Login: login, dropped });
      for (const pattern of plan.create) {
        await client.createTagProtection(pattern, [login]);
        summary.added += 1;
        await audit(organizationId, opts.actorUserId ?? null, PROTECTION_ADDED_KIND, "repository", repository.id, `Protected ${pattern} tags of ${fullName}: only V19 can create or delete them`, { repository: fullName, pattern, allowed: [login] });
      }
      for (const rule of plan.remove) {
        await client.deleteTagProtection(rule.id);
        summary.removed += 1;
        await audit(organizationId, opts.actorUserId ?? null, PROTECTION_REMOVED_KIND, "repository", repository.id, `Removed V19's protection of ${rule.pattern} tags of ${fullName}`, { repository: fullName, pattern: rule.pattern });
      }
    } catch {
      summary.failed.push(fullName);
    }
  }
  return summary;
}

export type SetReleaseTagRuleResult =
  | { ok: true; changed: boolean; sync: TagProtectionSync | null }
  | { ok: false; error: "not_found" | "invalid_pattern" | "too_many_patterns" };

export async function setReleaseTagRule(
  ctx: { organizationId: string; userId: string },
  environmentId: string,
  input: readonly string[],
): Promise<SetReleaseTagRuleResult> {
  const patterns: string[] = [];
  for (const raw of input) {
    if (!raw.trim()) continue;
    const pattern = normalizeReleaseTagPattern(raw);
    if (!pattern) return { ok: false, error: "invalid_pattern" };
    if (!patterns.includes(pattern)) patterns.push(pattern);
  }
  if (patterns.length > MAX_RELEASE_TAG_PATTERNS) return { ok: false, error: "too_many_patterns" };
  const env = await prisma.environment.findFirst({ where: { id: environmentId, organizationId: ctx.organizationId }, select: { id: true, name: true, tags: true } });
  if (!env) return { ok: false, error: "not_found" };
  const before = releaseTagPatternsFromTags(env.tags);
  if (before.length === patterns.length && before.every((pattern, index) => pattern === patterns[index])) return { ok: true, changed: false, sync: null };
  await prisma.environment.update({ where: { id: env.id }, data: { tags: withReleaseTagPatterns(env.tags, patterns) } });
  await audit(ctx.organizationId, ctx.userId, RULE_CHANGED_KIND, "environment", env.id,
    patterns.length > 0
      ? `Release tags ${patterns.join(", ")} of V19 Code repositories deploying to ${env.name} can now only be made through V19, from merged code`
      : `Release tags of V19 Code repositories deploying to ${env.name} are no longer limited to V19`,
    { environment: env.name, before, after: patterns });
  const policies = await prisma.branchEnvironmentPolicy.findMany({ where: { organizationId: ctx.organizationId, environmentId: env.id, enabled: true }, select: { repositoryId: true }, take: 200 }).catch(() => []);
  const repositoryIds = [...new Set(policies.map((policy) => policy.repositoryId))];
  let sync: TagProtectionSync | null = null;
  if (repositoryIds.length > 0) {
    sync = await syncTagProtection(ctx.organizationId, { repositoryIds, dropped: before.filter((pattern) => !patterns.includes(pattern)), actorUserId: ctx.userId }).catch(() => null);
  }
  return { ok: true, changed: true, sync };
}
