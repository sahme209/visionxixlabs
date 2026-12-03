import "server-only";
import { prisma } from "@/lib/db";
import { parseRepositoryFullName, resolveTenantScopedToken } from "@/lib/connectors/github/resolveTenantScopedToken";
import { getWorkflowRun } from "@/lib/connectors/github/githubWriteClient";
import type { DeploymentExecutionRepo } from "@/lib/releaseops/deploymentExecutionResponder";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { boundCommitTime } from "@/lib/releaseops/commitLeadTime";
import { announceDeploymentOutcome } from "@/lib/releaseops/deploymentOutcomeEvents";
import { mirrorDeploymentToGithub } from "@/lib/releaseops/githubDeploymentMirror";
import { autoRetryFailedDeployment } from "@/lib/releaseops/autoRetryDeployment";
import { deploymentObservationSummary } from "@/lib/releaseops/deploymentActivityWording";
import { recordFailedDeploymentIncident, type FailedDeploymentIncidentRepo } from "@/lib/releaseops/failedDeploymentIncident";

type Execution = NonNullable<Awaited<ReturnType<DeploymentExecutionRepo["deploymentExecution"]["findFirst"]>>>;
export type ObserveResult = { ok: true; execution: Execution } | { ok: false; error: string; status: number };

/**
 * Read a deployment's GitHub workflow run and record its outcome on the execution row (status,
 * conclusion, rollback step), audited when it changes. Used when someone opens a deployment, and
 * before decisions that depend on the latest outcome (rollback, promotion), so an outcome nobody
 * has looked at yet is never treated as "still running" or missing.
 */
export async function observeDeploymentExecution(input: { organizationId: string; id: string; actorUserId: string | null; correlationId?: string | null }): Promise<ObserveResult> {
  const { organizationId, id } = input;
  const repo = prisma as unknown as DeploymentExecutionRepo;
  const execution = await repo.deploymentExecution.findFirst({ where: { id, organizationId } });
  if (!execution) return { ok: false, error: "deployment_execution_not_found", status: 404 };
  if (!execution.workflowRunId) return { ok: true, execution };

  const repository = parseRepositoryFullName(execution.repositoryFullName);
  if (!repository) return { ok: false, error: "deployment_repository_invalid", status: 422 };
  const token = await resolveTenantScopedToken(organizationId, repository);
  if (!token.ok) return { ok: false, error: token.error, status: 409 };
  const observed = await getWorkflowRun({
    owner: repository.owner,
    repo: repository.repo,
    workflowRunId: execution.workflowRunId,
    installationToken: token.token,
  });
  if (!observed.ok) return { ok: false, error: "deployment_observation_failed", status: 502 };

  // The run must have built the commit V19 checked. If the branch moved between the checks and the
  // dispatch, the run built something else: record it as a source mismatch, never as a success, so
  // it can't satisfy promotion, rings or rollback targets.
  // A rollback runs the verified workflow at the branch head (dispatchCommitSha) to redeploy an older
  // commit; that head is what the run must have run.
  const expectedRunSha = execution.dispatchCommitSha ?? execution.sourceCommitSha;
  const sourceMismatch = Boolean(observed.data.headSha && expectedRunSha && observed.data.headSha !== expectedRunSha);
  if (sourceMismatch) observed.data = { ...observed.data, conclusion: observed.data.conclusion ? "source_mismatch" : observed.data.conclusion };
  const completedAt = observed.data.status === "completed" ? new Date(observed.data.updatedAt) : null;
  const committedAt = boundCommitTime({ sourceCommitSha: execution.sourceCommitSha, observedHeadSha: observed.data.headSha, observedHeadCommitAt: observed.data.headCommitAt, runCreatedAt: observed.data.createdAt });
  // An overlapping observation may have settled this row while provider reads
  // were in flight. Publish only against the exact snapshot that we read.
  const persisted = await repo.deploymentExecution.updateMany({
    where: {
      id, organizationId,
      updatedAt: execution.updatedAt,
      lastObservedAt: execution.lastObservedAt,
      workflowRunId: execution.workflowRunId,
      status: execution.status,
      conclusion: execution.conclusion,
      rollbackStatus: execution.rollbackStatus,
    },
    data: {
      status: observed.data.status,
      conclusion: observed.data.conclusion,
      rollbackStatus: observed.data.rollback,
      workflowUrl: observed.data.htmlUrl,
      lastObservedAt: new Date(),
      completedAt,
      ...(committedAt ? { sourceCommittedAt: committedAt } : {}),
    },
  });
  if (persisted.count !== 1) {
    const current = await repo.deploymentExecution.findFirst({ where: { id, organizationId } });
    if (!current) return { ok: false, error: "deployment_execution_not_found", status: 404 };
    return { ok: true, execution: current };
  }
  if (
    execution.status !== observed.data.status
    || execution.conclusion !== observed.data.conclusion
    || execution.rollbackStatus !== observed.data.rollback
  ) {
    try {
      await appendAuditEvent(prisma as unknown as AuditEventRepo, {
        organizationId,
        kind: sourceMismatch ? "release.deploy_source_mismatch" : observed.data.status === "completed" ? "release.deploy_completed" : "release.deploy_observed",
        subjectKind: "deployment_execution",
        subjectId: execution.id,
        outcome: observed.data.conclusion === "success" ? "ok" : observed.data.conclusion ? "error" : "ok",
        summary: sourceMismatch
          ? `The workflow ran commit ${String(observed.data.headSha).slice(0, 12)}, not the checked commit ${String(execution.sourceCommitSha).slice(0, 12)}; it is not counted as a successful deployment.`
          : deploymentObservationSummary(observed.data.status, observed.data.conclusion, observed.data.rollback),
        actorUserId: input.actorUserId,
        correlationId: input.correlationId ?? null,
        detailJson: {
          repositoryFullName: execution.repositoryFullName,
          environmentId: execution.environmentId,
          workflowRunId: execution.workflowRunId,
          workflowUrl: observed.data.htmlUrl,
        },
      });
    } catch { /* observation remains available even if secondary audit storage is unavailable */ }
    // Exactly once per finished deployment: this observation won the snapshot update above.
    if (observed.data.status === "completed" && execution.status !== "completed") {
      // An environment tagged auto-retry:N re-runs a failed deployment before anyone is told it failed;
      // the outcome is announced once the last attempt finishes.
      const retry = observed.data.conclusion === "success" || sourceMismatch
        ? { retried: false as const }
        : await autoRetryFailedDeployment({ execution, conclusion: observed.data.conclusion, owner: repository.owner, repo: repository.repo, installationToken: token.token }).catch(() => ({ retried: false as const }));
      if (retry.retried) {
        const current = await repo.deploymentExecution.findFirst({ where: { id, organizationId } }).catch(() => null);
        if (current) return { ok: true, execution: current };
      } else {
        await announceDeploymentOutcome({ ...execution, workflowUrl: observed.data.htmlUrl }, observed.data.conclusion).catch(() => undefined);
        await mirrorDeploymentToGithub({ execution: { ...execution, workflowUrl: observed.data.htmlUrl }, conclusion: observed.data.conclusion, owner: repository.owner, repo: repository.repo, installationToken: token.token }).catch(() => undefined);
        // A failed run (or one whose rollback step ran) opens a deployment incident so it shows on Tickets.
        await recordFailedDeploymentIncident(prisma as unknown as FailedDeploymentIncidentRepo, { execution, conclusion: observed.data.conclusion, rollback: observed.data.rollback, workflowUrl: observed.data.htmlUrl }).catch(() => undefined);
      }
    }
  }
  const refreshed: typeof execution = {
    ...execution,
    status: observed.data.status,
    conclusion: observed.data.conclusion,
    rollbackStatus: observed.data.rollback,
    workflowUrl: observed.data.htmlUrl,
    lastObservedAt: new Date(),
    completedAt,
  };
  return { ok: true, execution: refreshed };
}
