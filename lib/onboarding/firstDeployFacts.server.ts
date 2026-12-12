/**
 * Reads the facts behind the first-deploy steps from real workspace records. Null when any read
 * fails, so a step is never shown as done on a guess.
 *
 * A source host counts when an active GitHub App installation exists, a GitLab repository is
 * recorded, or V19 Code (Forgejo) is connected. Chat and ticket connections (Slack, Teams,
 * Linear) do not count: they cannot deploy anything.
 */
import "server-only";
import { prisma } from "@/lib/db";
import type { FirstDeployFacts } from "./firstDeploySteps";
import { PERSONAL_WORKSPACE_NAME } from "@/lib/workspace/workspaceUse";
import type { SetupDetails } from "./setupGuide";
import type { FirstDeploy } from "./firstReceipt";
import { deploymentOutcomeLabel } from "@/lib/releaseops/deploymentOutcomeLabel";
import type { PendingInvite } from "@/lib/members/pendingInvites";
import { readPendingWorkspaceInvites } from "@/lib/members/pendingInvites.server";
import { otherProductionApprovers, readProductionApprovers } from "./productionApprovers.server";

/**
 * viewerUserId is the person looking (and deploying): they never count as their own approver, so
 * the team step is done once someone else can approve Production.
 */
export async function readFirstDeployFacts(organizationId: string, viewerUserId?: string | null): Promise<FirstDeployFacts | null> {
  try {
    const [github, gitlab, forgejo, environments, deployments, production] = await Promise.all([
      prisma.gitHubInstallation.count({ where: { organizationId, status: "active" } }),
      prisma.repository.count({ where: { organizationId, provider: "gitlab" } }),
      prisma.tenantIntegrationConnection.count({ where: { organizationId, provider: "forgejo", status: "active" } }),
      prisma.environment.count({ where: { organizationId } }),
      prisma.deploymentExecution.count({ where: { organizationId } }),
      readProductionApprovers(organizationId),
    ]);
    const approvers = production.pool.length;
    const otherApprovers = viewerUserId ? otherProductionApprovers(production, viewerUserId) : undefined;
    // A one-person workspace can approve its own deploys (lib/releaseops/soloSelfApproval.ts): the
    // same rule as the approval itself, so the step is done exactly when self-approval is allowed.
    const members = await prisma.orgMembership.findMany({ where: { organizationId, acceptedAt: { not: null } }, take: 2, select: { role: true } });
    const soloOwner = members.length === 1 && members[0].role === "owner";
    // "A company" at sign-up names the workspace; "Just me" keeps "Personal workspace" (workspaceUse.ts).
    const profile = await prisma.workspaceProfile.findUnique({ where: { organizationId }, select: { name: true } });
    const company = Boolean(profile?.name?.trim()) && profile!.name.trim() !== PERSONAL_WORKSPACE_NAME;
    return { sourceConnections: github + gitlab + forgejo, environments, deployments, approvers, ...(otherApprovers === undefined ? {} : { otherApprovers }), soloOwner, company };
  } catch {
    return null;
  }
}

/** What the setup guide shows under each step: the actual records, not a summary of them. */
export async function readSetupDetails(organizationId: string, viewerUserId?: string | null): Promise<SetupDetails | null> {
  try {
    const [github, gitlabRepos, forgejo, environments, lastDeploy, members, production] = await Promise.all([
      prisma.gitHubInstallation.findFirst({ where: { organizationId, status: "active" }, orderBy: { installedAt: "desc" }, select: { accountLogin: true, repositorySelection: true } }),
      prisma.repository.count({ where: { organizationId, provider: "gitlab" } }),
      prisma.tenantIntegrationConnection.count({ where: { organizationId, provider: "forgejo", status: "active" } }),
      prisma.environment.findMany({ where: { organizationId }, orderBy: [{ displayOrder: "asc" }, { name: "asc" }], take: 12, select: { name: true, tier: true } }),
      prisma.deploymentExecution.findFirst({ where: { organizationId }, orderBy: { createdAt: "desc" }, select: { repositoryFullName: true, environmentId: true, status: true, createdAt: true } }),
      prisma.orgMembership.count({ where: { organizationId, acceptedAt: { not: null } } }),
      readProductionApprovers(organizationId),
    ]);
    const pendingApprovers = (await readPendingApproverInvites(organizationId)).length;
    const lastEnv = lastDeploy ? await prisma.environment.findFirst({ where: { organizationId, id: lastDeploy.environmentId }, select: { name: true } }) : null;
    return {
      source: github
        ? { kind: "github", account: github.accountLogin, allRepositories: github.repositorySelection === "all" }
        : gitlabRepos > 0 ? { kind: "gitlab", repositories: gitlabRepos }
        : forgejo > 0 ? { kind: "forgejo" }
        : null,
      environments: environments.map((e) => ({ name: e.name, tier: String(e.tier) })),
      lastDeploy: lastDeploy ? { repository: lastDeploy.repositoryFullName, environment: lastEnv?.name ?? null, status: lastDeploy.status, at: lastDeploy.createdAt.toISOString() } : null,
      members,
      approvers: production.pool.length,
      ...(viewerUserId ? { otherApprovers: otherProductionApprovers(production, viewerUserId) } : {}),
      approverGroup: production.groupName,
      candidates: production.candidates,
      pendingApprovers,
    };
  } catch {
    return null;
  }
}

/**
 * Owner and admin invitations sent in the last week and not yet accepted, newest first. An invite
 * makes no membership row until accepted, so these come from the invite audit records (as on
 * Members). Empty when they cannot be read: an unread invite is never counted as an approver.
 */
export async function readPendingAdminInvites(organizationId: string, now = new Date()): Promise<PendingInvite[]> {
  try {
    return (await readPendingWorkspaceInvites(organizationId, now)).filter((i) => i.role === "owner" || i.role === "admin");
  } catch {
    return [];
  }
}

/**
 * Invitations that will make someone able to approve once accepted: owner, admin, or the Approver
 * template (security_reviewer, which the owner then lets approve Production). Empty when unreadable.
 */
export async function readPendingApproverInvites(organizationId: string, now = new Date()): Promise<PendingInvite[]> {
  try {
    return (await readPendingWorkspaceInvites(organizationId, now)).filter((i) => i.role === "owner" || i.role === "admin" || i.role === "security_reviewer");
  } catch {
    return [];
  }
}

/** The workspace's first recorded deploy that has a commit, or null (also when it cannot be read). */
export async function readFirstDeploy(organizationId: string): Promise<FirstDeploy | null> {
  try {
    const row = await prisma.deploymentExecution.findFirst({ where: { organizationId, sourceCommitSha: { not: null } }, orderBy: { createdAt: "asc" }, select: { repositoryFullName: true, sourceCommitSha: true, environmentId: true, status: true, conclusion: true, createdAt: true } });
    if (!row) return null;
    const [env, owner] = await Promise.all([
      prisma.environment.findFirst({ where: { organizationId, id: row.environmentId }, select: { name: true } }),
      // Sign-up = the first owner joining (the same "created" the founder funnel uses). Best-effort.
      readSignedUpAt(organizationId),
    ]);
    return { repository: row.repositoryFullName, commit: row.sourceCommitSha, environment: env?.name ?? null, outcome: deploymentOutcomeLabel(row.status, row.conclusion).label, at: row.createdAt.toISOString(), signedUpAt: owner };
  } catch {
    return null;
  }
}

/** When the workspace's first owner joined (its sign-up), or null when it cannot be read. */
export async function readSignedUpAt(organizationId: string): Promise<string | null> {
  try {
    const owner = await prisma.orgMembership.findFirst({ where: { organizationId, role: "owner" }, orderBy: { createdAt: "asc" }, select: { createdAt: true } });
    return owner?.createdAt.toISOString() ?? null;
  } catch {
    return null;
  }
}
