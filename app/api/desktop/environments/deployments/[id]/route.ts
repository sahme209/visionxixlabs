import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { parseRepositoryFullName, resolveTenantScopedToken } from "@/lib/connectors/github/resolveTenantScopedToken";
import { getWorkflowRun } from "@/lib/connectors/github/githubWriteClient";
import { serializeDeploymentExecution, type DeploymentExecutionRepo } from "@/lib/releaseops/deploymentExecutionResponder";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { boundCommitTime } from "@/lib/releaseops/commitLeadTime";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, {
    requiredScope: "pipeline:read",
    route: "GET /api/desktop/environments/deployments/:id",
    allowApiKey: false,
  });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });

  const { id } = await params;
  const organizationId = String(session.organizationId);
  const repo = prisma as unknown as DeploymentExecutionRepo;
  const execution = await repo.deploymentExecution.findFirst({ where: { id, organizationId } });
  if (!execution) return NextResponse.json({ ok: false, error: "deployment_execution_not_found" }, { status: 404 });
  if (!execution.workflowRunId) {
    return NextResponse.json({ ok: true, data: serializeDeploymentExecution(execution) });
  }

  const repository = parseRepositoryFullName(execution.repositoryFullName);
  if (!repository) return NextResponse.json({ ok: false, error: "deployment_repository_invalid" }, { status: 422 });
  const token = await resolveTenantScopedToken(organizationId, repository);
  if (!token.ok) return NextResponse.json({ ok: false, error: token.error }, { status: 409 });
  const observed = await getWorkflowRun({
    owner: repository.owner,
    repo: repository.repo,
    workflowRunId: execution.workflowRunId,
    installationToken: token.token,
  });
  if (!observed.ok) return NextResponse.json({ ok: false, error: "deployment_observation_failed" }, { status: 502 });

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
    if (!current) return NextResponse.json({ ok: false, error: "deployment_execution_not_found" }, { status: 404 });
    return NextResponse.json({ ok: true, data: serializeDeploymentExecution(current) });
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
          : observed.data.status === "completed"
          ? `Workflow ${observed.data.conclusion ?? "completed"}; rollback step ${observed.data.rollback}; artifact, application health and image recovery unverified.`
          : `Workflow is ${observed.data.status}; rollback step ${observed.data.rollback}; artifact, application health and image recovery unverified.`,
        actorUserId: String(session.userId),
        correlationId: request.headers.get("x-correlation-id"),
        detailJson: {
          repositoryFullName: execution.repositoryFullName,
          environmentId: execution.environmentId,
          workflowRunId: execution.workflowRunId,
          workflowUrl: observed.data.htmlUrl,
        },
      });
    } catch { /* observation remains available even if secondary audit storage is unavailable */ }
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
  return NextResponse.json({ ok: true, data: serializeDeploymentExecution(refreshed) });
}
