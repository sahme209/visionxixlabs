import "server-only";

import { prisma } from "@/lib/db";
import { rerunFailedJobs } from "@/lib/connectors/github/githubWriteClient";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { changeWindowGate } from "@/lib/releaseops/releaseGates";
import { archivedTenantOf } from "@/lib/releaseops/archivedTenant";
import { dispatchWebhookEvent } from "@/lib/webhooks/dispatchWebhookEvent";
import { capabilitiesForRole, hasDesktopCapability, type DesktopWorkspaceRole } from "@/lib/desktop/desktopAuthorization";
import { restrictCapabilities } from "@/lib/desktop/customRoleCapabilities";
import { createCustomRoleRestrictionReader, type CustomRoleRepo } from "@/lib/desktop/customRoleRestrictionReader";
import { assertNoGovernanceEnrollmentForMutation, type GovernanceEnrollmentMetadataRepo } from "@/lib/governance/intelligence/enrollmentMetadata";
import { autoRetryDecision, autoRetryLimit } from "./autoRetry";

const ROLES: readonly DesktopWorkspaceRole[] = ["owner", "admin", "operator", "security_reviewer", "finance_viewer", "read_only"];

export type AutoRetryExecution = {
  id: string; organizationId: string; environmentId: string; repositoryFullName: string;
  sourceCommitSha: string | null; workflowRunId: string | null; triggeredByUserId: string;
  autoRetryCount?: number | null; createdAt: Date;
};

export type AutoRetryOutcome = { retried: true; attempt: number } | { retried: false; reason: string };

/** The requester still belongs to the workspace and (after any custom role restriction) can deploy. */
async function requesterCanDeploy(organizationId: string, userId: string): Promise<boolean> {
  const membership = await prisma.orgMembership.findFirst({ where: { organizationId, userId, acceptedAt: { not: null } }, select: { role: true } });
  if (!membership || !ROLES.includes(membership.role as DesktopWorkspaceRole)) return false;
  const role = membership.role as DesktopWorkspaceRole;
  const restriction = await createCustomRoleRestrictionReader(prisma as unknown as CustomRoleRepo)(userId, organizationId);
  if (restriction === "unavailable") return false;
  return hasDesktopCapability(role, "deploy:execute") && restrictCapabilities(capabilitiesForRole(role), restriction.removed).includes("deploy:execute");
}

/**
 * Called once when a deployment is first seen to have failed. When its environment allows automatic
 * retries and every check passes again, re-run the failed jobs of the same workflow run and report
 * `retried: true`: the caller then holds the failure announcement until the final attempt finishes.
 * Any check that can't be read refuses the retry, so the failure is announced as usual.
 */
export async function autoRetryFailedDeployment(input: { execution: AutoRetryExecution; conclusion: string | null; owner: string; repo: string; installationToken: string; now?: Date }): Promise<AutoRetryOutcome> {
  const now = input.now ?? new Date();
  const e = input.execution;
  const attempts = e.autoRetryCount ?? 0;
  try {
    const environment = await prisma.environment.findFirst({ where: { id: e.environmentId, organizationId: e.organizationId }, select: { slug: true, tags: true, changeWindowRuleJson: true } });
    if (!environment) return { retried: false, reason: "environment_not_found" };
    const decision = autoRetryDecision({ limit: autoRetryLimit(environment.tags), attempts, conclusion: input.conclusion, workflowRunId: e.workflowRunId, createdAt: e.createdAt, now });
    if (!decision.retry) return { retried: false, reason: decision.reason };

    const refusal = await (async (): Promise<string | null> => {
      if (await archivedTenantOf(e.organizationId, environment.tags)) return "tenant_archived";
      if (!changeWindowGate(environment.changeWindowRuleJson, now).ok) return "change_window_closed";
      if (!(await requesterCanDeploy(e.organizationId, e.triggeredByUserId))) return "requester_cannot_deploy";
      return null;
    })();
    if (refusal) {
      await record(e, "release.deploy_auto_retry_skipped", "error", `Did not retry deployment ${e.id} automatically: ${refusal.replaceAll("_", " ")}.`, { reason: refusal, attempt: decision.attempt });
      return { retried: false, reason: refusal };
    }

    // Claim the attempt first, so two observers can never both re-run the same failure.
    const claimed = await prisma.deploymentExecution.updateMany({
      where: { id: e.id, organizationId: e.organizationId, status: "completed", autoRetryCount: attempts },
      data: { autoRetryCount: decision.attempt, status: "queued", conclusion: null, completedAt: null },
    });
    if (claimed.count !== 1) return { retried: false, reason: "already_handled" };

    const beforeWrite = async () => {
      await assertNoGovernanceEnrollmentForMutation(prisma as unknown as GovernanceEnrollmentMetadataRepo, e.organizationId);
      if (!(await requesterCanDeploy(e.organizationId, e.triggeredByUserId))) throw Error("github_write_authority_unavailable");
    };
    const result = await rerunFailedJobs({ owner: input.owner, repo: input.repo, workflowRunId: e.workflowRunId!, installationToken: input.installationToken, beforeWrite });
    if (!result.ok) {
      // Restore the failed outcome. An unknown outcome is left queued: the next observation reads the run.
      if (result.error !== "action_outcome_unknown") {
        await prisma.deploymentExecution.updateMany({ where: { id: e.id, organizationId: e.organizationId, status: "queued", autoRetryCount: decision.attempt }, data: { autoRetryCount: attempts, status: "completed", conclusion: input.conclusion, completedAt: now } }).catch(() => undefined);
        await record(e, "release.deploy_auto_retry_skipped", "error", `Automatic retry of deployment ${e.id} failed to start (${result.error}).`, { reason: result.error, attempt: decision.attempt });
        return { retried: false, reason: "rerun_failed" };
      }
    }

    await record(e, "release.deploy_auto_retried", "ok", `Automatically retried the failed jobs of deployment ${e.id} of ${e.repositoryFullName}@${(e.sourceCommitSha ?? "").slice(0, 12)} in ${environment.slug} (attempt ${decision.attempt}, same commit).`, { attempt: decision.attempt, conclusion: input.conclusion });
    try {
      await dispatchWebhookEvent({ organizationId: e.organizationId, eventKind: "deployment.retried", data: { deploymentExecutionId: e.id, environmentId: e.environmentId, repositoryFullName: e.repositoryFullName, commitSha: e.sourceCommitSha, automatic: true, attempt: decision.attempt, failedConclusion: input.conclusion }, fireImmediately: true });
    } catch { /* best-effort */ }
    return { retried: true, attempt: decision.attempt };
  } catch {
    return { retried: false, reason: "auto_retry_unavailable" };
  }
}

async function record(e: AutoRetryExecution, kind: string, outcome: "ok" | "error", summary: string, detail: Record<string, unknown>): Promise<void> {
  try {
    await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: e.organizationId, kind, subjectKind: "deployment_execution", subjectId: e.id, outcome, summary, actorUserId: null, detailJson: { deploymentExecutionId: e.id, environmentId: e.environmentId, workflowRunId: e.workflowRunId, requestedBy: e.triggeredByUserId, ...detail } });
  } catch { /* best-effort */ }
}
