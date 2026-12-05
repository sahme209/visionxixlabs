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
import type { SetupDetails } from "./setupGuide";
import type { FirstDeploy } from "./firstReceipt";
import { deploymentOutcomeLabel } from "@/lib/releaseops/deploymentOutcomeLabel";
import { INVITE_LIFETIME_DAYS, pendingInvites, type PendingInvite } from "@/lib/members/pendingInvites";

export async function readFirstDeployFacts(organizationId: string): Promise<FirstDeployFacts | null> {
  try {
    const [github, gitlab, forgejo, environments, deployments, approvers] = await Promise.all([
      prisma.gitHubInstallation.count({ where: { organizationId, status: "active" } }),
      prisma.repository.count({ where: { organizationId, provider: "gitlab" } }),
      prisma.tenantIntegrationConnection.count({ where: { organizationId, provider: "forgejo", status: "active" } }),
      prisma.environment.count({ where: { organizationId } }),
      prisma.deploymentExecution.count({ where: { organizationId } }),
      prisma.orgMembership.count({ where: { organizationId, acceptedAt: { not: null }, role: { in: ["owner", "admin"] } } }),
    ]);
    return { sourceConnections: github + gitlab + forgejo, environments, deployments, approvers };
  } catch {
    return null;
  }
}

/** What the setup guide shows under each step: the actual records, not a summary of them. */
export async function readSetupDetails(organizationId: string): Promise<SetupDetails | null> {
  try {
    const [github, gitlabRepos, forgejo, environments, lastDeploy, members] = await Promise.all([
      prisma.gitHubInstallation.findFirst({ where: { organizationId, status: "active" }, orderBy: { installedAt: "desc" }, select: { accountLogin: true, repositorySelection: true } }),
      prisma.repository.count({ where: { organizationId, provider: "gitlab" } }),
      prisma.tenantIntegrationConnection.count({ where: { organizationId, provider: "forgejo", status: "active" } }),
      prisma.environment.findMany({ where: { organizationId }, orderBy: [{ displayOrder: "asc" }, { name: "asc" }], take: 12, select: { name: true, tier: true } }),
      prisma.deploymentExecution.findFirst({ where: { organizationId }, orderBy: { createdAt: "desc" }, select: { repositoryFullName: true, environmentId: true, status: true, createdAt: true } }),
      prisma.orgMembership.findMany({ where: { organizationId, acceptedAt: { not: null } }, take: 50, select: { role: true } }),
    ]);
    const pendingApprovers = (await readPendingAdminInvites(organizationId)).length;
    const lastEnv = lastDeploy ? await prisma.environment.findFirst({ where: { organizationId, id: lastDeploy.environmentId }, select: { name: true } }) : null;
    return {
      source: github
        ? { kind: "github", account: github.accountLogin, allRepositories: github.repositorySelection === "all" }
        : gitlabRepos > 0 ? { kind: "gitlab", repositories: gitlabRepos }
        : forgejo > 0 ? { kind: "forgejo" }
        : null,
      environments: environments.map((e) => ({ name: e.name, tier: String(e.tier) })),
      lastDeploy: lastDeploy ? { repository: lastDeploy.repositoryFullName, environment: lastEnv?.name ?? null, status: lastDeploy.status, at: lastDeploy.createdAt.toISOString() } : null,
      members: members.length,
      approvers: members.filter((m) => m.role === "owner" || m.role === "admin").length,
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
    const since = new Date(now.getTime() - INVITE_LIFETIME_DAYS * 86_400_000);
    const [rows, memberships, voids] = await Promise.all([
      prisma.secureAuditRecord.findMany({ where: { organizationId, action: "members.invite", outcome: "success", occurredAt: { gte: since } }, orderBy: { occurredAt: "desc" }, take: 200, select: { occurredAt: true, detail: true } }),
      prisma.orgMembership.findMany({ where: { organizationId }, take: 500, select: { userId: true } }),
      prisma.auditEvent.findMany({ where: { organizationId, kind: { in: ["member.removed", "invite.revoked"] }, createdAt: { gte: since } }, orderBy: { createdAt: "asc" }, take: 200, select: { subjectId: true, createdAt: true } }),
    ]);
    const users = memberships.length ? await prisma.user.findMany({ where: { id: { in: memberships.map((m) => m.userId) } }, select: { email: true } }) : [];
    const emails = users.map((u) => u.email).filter((e): e is string => Boolean(e));
    return pendingInvites(rows, emails, now, new Map(voids.map((v) => [v.subjectId, v.createdAt] as const))).filter((i) => i.role === "owner" || i.role === "admin");
  } catch {
    return [];
  }
}

/** The workspace's first recorded deploy that has a commit, or null (also when it cannot be read). */
export async function readFirstDeploy(organizationId: string): Promise<FirstDeploy | null> {
  try {
    const row = await prisma.deploymentExecution.findFirst({ where: { organizationId, sourceCommitSha: { not: null } }, orderBy: { createdAt: "asc" }, select: { repositoryFullName: true, sourceCommitSha: true, environmentId: true, status: true, conclusion: true, createdAt: true } });
    if (!row) return null;
    const env = await prisma.environment.findFirst({ where: { organizationId, id: row.environmentId }, select: { name: true } });
    return { repository: row.repositoryFullName, commit: row.sourceCommitSha, environment: env?.name ?? null, outcome: deploymentOutcomeLabel(row.status, row.conclusion).label, at: row.createdAt.toISOString() };
  } catch {
    return null;
  }
}
