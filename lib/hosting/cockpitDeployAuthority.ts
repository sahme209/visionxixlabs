import "server-only";
/**
 * Deploys and rollbacks started from the cockpit (Hosting): the signed-in person deploys as themselves, with the
 * same capabilities their workspace role gives them in the desktop app (after any custom-role restriction).
 * The emergency bypass is never available here: it stays a desktop-only, audited action.
 */
import type { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { capabilitiesForRole, type DesktopWorkspaceRole } from "@/lib/desktop/desktopAuthorization";
import { restrictCapabilities } from "@/lib/desktop/customRoleCapabilities";
import { createCustomRoleRestrictionReader, type CustomRoleRepo } from "@/lib/desktop/customRoleRestrictionReader";
import { assertNoGovernanceEnrollmentForMutation, type GovernanceEnrollmentMetadataRepo } from "@/lib/governance/intelligence/enrollmentMetadata";
import { resolveTenantScopedToken, type InstallationRepo, type RepoRef } from "@/lib/connectors/github/resolveTenantScopedToken";
import { withGithubAbort } from "@/lib/connectors/github/boundedGithubRead";
import type { GovernedDeployActor, GithubWriteGuard } from "@/lib/releaseops/governedDeploy";

const ROLES: readonly DesktopWorkspaceRole[] = ["owner", "admin", "operator", "security_reviewer", "finance_viewer", "read_only"];

export type CockpitDeployActorResult = { ok: true; actor: GovernedDeployActor } | { ok: false; status: 403 | 503; error: "workspace_membership_required" | "deploy_permission_required" | "workspace_unavailable" };

/** The signed-in member, if their accepted membership lets them deploy. */
export async function resolveCockpitDeployActor(organizationId: string, userId: string): Promise<CockpitDeployActorResult> {
  const membership = await prisma.orgMembership.findFirst({ where: { organizationId, userId, acceptedAt: { not: null } }, select: { role: true } }).catch(() => undefined);
  if (membership === undefined) return { ok: false, status: 503, error: "workspace_unavailable" };
  if (!membership || !ROLES.includes(membership.role as DesktopWorkspaceRole)) return { ok: false, status: 403, error: "workspace_membership_required" };
  const restriction = await createCustomRoleRestrictionReader(prisma as unknown as CustomRoleRepo)(userId, organizationId);
  if (restriction === "unavailable") return { ok: false, status: 503, error: "workspace_unavailable" };
  const capabilities = restrictCapabilities(capabilitiesForRole(membership.role as DesktopWorkspaceRole), restriction.removed).filter((c) => c !== "deploy:production_bypass");
  if (!capabilities.includes("deploy:execute")) return { ok: false, status: 403, error: "deploy_permission_required" };
  return { ok: true, actor: { organizationId, userId, capabilities, via: "cockpit" } };
}

/**
 * Current-authority check before every GitHub read or write made for a cockpit deploy: the person is still a
 * member who can deploy, one GitHub installation is pinned, and Governance-enrolled workspaces are refused,
 * within a 15-second deadline. The emergency-bypass profile always refuses.
 */
export function createCockpitGithubWriteGuard(request: NextRequest, bound: { organizationId: string; userId: string }, profile: "deployment_dispatch" | "production_bypass_dispatch" = "deployment_dispatch"): GithubWriteGuard {
  const repo = prisma as unknown as GovernanceEnrollmentMetadataRepo & InstallationRepo;
  const started = Date.now(), deadline = started + 15_000;
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(15_000)]);
  let pinned: { id: string; githubInstallationId: string; updatedAt: Date } | undefined;
  const ready = () => { signal.throwIfAborted(); const at = Date.now(); if (at < started || at >= deadline) throw Error("github_write_authority_unavailable"); };
  async function current() {
    ready();
    if (profile !== "deployment_dispatch") throw Error("github_write_authority_unavailable");
    const actor = await withGithubAbort(resolveCockpitDeployActor(bound.organizationId, bound.userId), signal);
    if (!actor.ok) throw Error("github_write_authority_unavailable");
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
