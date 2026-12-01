import "server-only";

import type { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { capabilitiesForRole, hasDesktopCapability, type DesktopWorkspaceRole } from "./desktopAuthorization";
import { restrictCapabilities } from "./customRoleCapabilities";
import { createCustomRoleRestrictionReader, type CustomRoleRepo } from "./customRoleRestrictionReader";
import { resolveApiKeyOwner } from "@/lib/security/apiKeyOwner";
import { assertNoGovernanceEnrollmentForMutation, type GovernanceEnrollmentMetadataRepo } from "@/lib/governance/intelligence/enrollmentMetadata";
import { resolveTenantScopedToken, type InstallationRepo, type RepoRef } from "@/lib/connectors/github/resolveTenantScopedToken";
import { withGithubAbort } from "@/lib/connectors/github/boundedGithubRead";
import type { GovernedDeployActor, GithubWriteGuard } from "@/lib/releaseops/governedDeploy";

const ROLES: readonly DesktopWorkspaceRole[] = ["owner", "admin", "operator", "security_reviewer", "finance_viewer", "read_only"];

/** A key may deploy only with an explicit deploy scope; the catch-all `*` is not enough for production writes. */
export function hasExplicitDeployScope(scopes: readonly string[]): boolean {
  return scopes.includes("deploy:request") || scopes.includes("deploy:*");
}

export type ApiKeyDeployActorResult =
  | { ok: true; actor: GovernedDeployActor }
  | { ok: false; status: 403 | 503; error: "api_key_owner_not_member" | "deploy_not_permitted" | "api_key_owner_unavailable" };

/**
 * The person an API key deploys as: its creator, still an accepted member whose role (after any custom
 * role restriction) can deploy. An API key never gets the emergency bypass, whatever the owner's role.
 */
export async function resolveApiKeyDeployActor(organizationId: string, apiKeyId: string): Promise<ApiKeyDeployActorResult> {
  const owner = await resolveApiKeyOwner(organizationId, apiKeyId);
  if (owner === undefined) return { ok: false, status: 503, error: "api_key_owner_unavailable" };
  if (!owner || !ROLES.includes(owner.role as DesktopWorkspaceRole)) return { ok: false, status: 403, error: "api_key_owner_not_member" };
  const role = owner.role as DesktopWorkspaceRole;
  const restriction = await createCustomRoleRestrictionReader(prisma as unknown as CustomRoleRepo)(owner.userId, organizationId);
  if (restriction === "unavailable") return { ok: false, status: 503, error: "api_key_owner_unavailable" };
  const capabilities = restrictCapabilities(capabilitiesForRole(role), restriction.removed).filter((c) => c !== "deploy:production_bypass");
  if (!hasDesktopCapability(role, "deploy:execute") || !capabilities.includes("deploy:execute")) return { ok: false, status: 403, error: "deploy_not_permitted" };
  return { ok: true, actor: { organizationId, userId: owner.userId, capabilities, via: "api_key", apiKeyId } };
}

/**
 * Current-authority check before every GitHub write made for an API-key deployment. Each call re-reads
 * the key (not revoked, not expired, still holding an explicit deploy scope), re-resolves its owner
 * (still a member who can deploy, same person), pins one GitHub installation and refuses Governance-
 * enrolled workspaces, within a 15-second deadline. The emergency-bypass profile always refuses.
 */
export function createApiKeyGithubWriteGuard(
  request: NextRequest,
  bound: { organizationId: string; apiKeyId: string; userId: string },
  repo: GovernanceEnrollmentMetadataRepo & InstallationRepo,
  profile: "deployment_dispatch" | "production_bypass_dispatch",
): GithubWriteGuard {
  const started = Date.now(), deadline = started + 15_000;
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(15_000)]);
  let pinned: { id: string; githubInstallationId: string; updatedAt: Date } | undefined;
  const ready = () => { signal.throwIfAborted(); const at = Date.now(); if (at < started || at >= deadline) throw Error("github_write_authority_unavailable"); };

  async function current() {
    ready();
    if (profile !== "deployment_dispatch") throw Error("github_write_authority_unavailable");
    const key = await withGithubAbort(prisma.apiKey.findFirst({ where: { id: bound.apiKeyId, organizationId: bound.organizationId }, select: { revokedAt: true, expiresAt: true, scopes: true } }), signal);
    const scopes = Array.isArray(key?.scopes) ? (key!.scopes as unknown[]).filter((s): s is string => typeof s === "string") : [];
    if (!key || key.revokedAt !== null || (key.expiresAt && key.expiresAt.getTime() <= Date.now()) || !hasExplicitDeployScope(scopes)) throw Error("github_write_authority_unavailable");
    const actor = await withGithubAbort(resolveApiKeyDeployActor(bound.organizationId, bound.apiKeyId), signal);
    if (!actor.ok || actor.actor.userId !== bound.userId) throw Error("github_write_authority_unavailable");
    ready();
  }
  async function installation() {
    ready();
    const row = await withGithubAbort(repo.gitHubInstallation.findFirst({ where: { organizationId: bound.organizationId, status: "active" }, orderBy: { installedAt: "desc" }, select: { id: true, githubInstallationId: true, updatedAt: true, revokedAt: true, suspendedAt: true } }), signal);
    if (!row || !row.id || !/^[1-9][0-9]*$/.test(row.githubInstallationId) || !(row.updatedAt instanceof Date) || row.revokedAt !== null || row.suspendedAt !== null) throw Error("github_write_authority_unavailable");
    if (pinned && (row.id !== pinned.id || row.githubInstallationId !== pinned.githubInstallationId || row.updatedAt.getTime() !== pinned.updatedAt.getTime())) throw Error("github_write_authority_unavailable");
    pinned ??= Object.freeze({ id: row.id, githubInstallationId: row.githubInstallationId, updatedAt: new Date(row.updatedAt.getTime()) });
    ready();
  }
  const beforeWrite = async () => {
    await current();
    await installation();
    await assertNoGovernanceEnrollmentForMutation(repo, bound.organizationId, signal);
    await current();
    ready();
  };
  return Object.assign(beforeWrite, {
    async resolveToken(repository: RepoRef) {
      try {
        await beforeWrite();
        if (!pinned) throw Error("github_write_authority_unavailable");
        const result = await withGithubAbort(resolveTenantScopedToken(bound.organizationId, { owner: repository.owner, repo: repository.repo }, { ...pinned, updatedAt: new Date(pinned.updatedAt.getTime()), signal }, repo), signal);
        if (!result.ok) return result;
        await beforeWrite();
        return result;
      } catch {
        return { ok: false as const, error: "github_write_authority_unavailable" as const };
      }
    },
  });
}
