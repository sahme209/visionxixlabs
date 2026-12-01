import "server-only";

import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { parseRepositoryFullName } from "@/lib/connectors/github/resolveTenantScopedToken";
import { cancelWorkflowRun, rerunFailedJobs } from "@/lib/connectors/github/githubWriteClient";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { changeWindowGate } from "@/lib/releaseops/releaseGates";
import { archivedTenantOf } from "@/lib/releaseops/archivedTenant";
import { observeDeploymentExecution } from "@/lib/releaseops/observeDeploymentExecution";
import { dispatchWebhookEvent } from "@/lib/webhooks/dispatchWebhookEvent";
import type { GovernedDeployActor, GithubWriteGuard } from "@/lib/releaseops/governedDeploy";

export type RunControl = "cancel" | "retry";

/** A retry re-runs the exact same commit and inputs; past this age, deploy again instead. */
export const RETRY_WINDOW_HOURS = 24;

/** Pure: may this deployment be cancelled or retried in its current state? */
export function runControlDecision(action: RunControl, execution: { status: string; conclusion: string | null; workflowRunId: string | null; createdAt: Date }, now: Date): { ok: true } | { ok: false; error: string } {
  if (!execution.workflowRunId) return { ok: false, error: "deployment_not_tracked" };
  if (action === "cancel") return execution.status === "completed" ? { ok: false, error: "deployment_already_finished" } : { ok: true };
  if (execution.status !== "completed") return { ok: false, error: "deployment_still_running" };
  if (execution.conclusion !== "failure" && execution.conclusion !== "timed_out") return { ok: false, error: "deployment_did_not_fail" };
  if (now.getTime() - execution.createdAt.getTime() > RETRY_WINDOW_HOURS * 3_600_000) return { ok: false, error: "retry_window_passed" };
  return { ok: true };
}

/**
 * Cancel a running deployment, or retry the failed jobs of a failed one, through the same
 * current-authority guard as a deploy. A retry re-checks the environment's change window and freeze
 * and archived tenant first (time has passed since the original gates ran), and never moves the commit.
 */
export async function controlDeploymentRun(input: { action: RunControl; executionId: string; actor: GovernedDeployActor; writeGuard: () => GithubWriteGuard; now?: Date }): Promise<NextResponse> {
  const now = input.now ?? new Date();
  const { organizationId, userId } = input.actor;
  const observed = await observeDeploymentExecution({ organizationId, id: input.executionId, actorUserId: userId }).catch(() => null);
  if (!observed) return NextResponse.json({ ok: false, error: "deployments_unavailable" }, { status: 503 });
  if (!observed.ok) return NextResponse.json({ ok: false, error: observed.error }, { status: observed.status });
  const execution = observed.execution as { id: string; environmentId: string; repositoryFullName: string; sourceRef: string; sourceCommitSha: string; status: string; conclusion: string | null; workflowRunId: string | null; createdAt: Date };
  const decision = runControlDecision(input.action, execution, now);
  if (!decision.ok) return NextResponse.json({ ok: false, error: decision.error }, { status: 409 });
  const repo = parseRepositoryFullName(execution.repositoryFullName);
  if (!repo) return NextResponse.json({ ok: false, error: "invalid_repository_full_name" }, { status: 409 });

  if (input.action === "retry") {
    const environment = await prisma.environment.findFirst({ where: { id: execution.environmentId, organizationId }, select: { tags: true, changeWindowRuleJson: true } }).catch(() => undefined);
    if (environment === undefined) return NextResponse.json({ ok: false, error: "environments_unavailable" }, { status: 503 });
    if (!environment) return NextResponse.json({ ok: false, error: "environment_not_found" }, { status: 404 });
    const archived = await archivedTenantOf(organizationId, environment.tags).catch(() => undefined);
    if (archived === undefined) return NextResponse.json({ ok: false, error: "tenants_unavailable" }, { status: 503 });
    if (archived) return NextResponse.json({ ok: false, error: "tenant_archived", tenant: archived }, { status: 409 });
    const window = changeWindowGate(environment.changeWindowRuleJson, now);
    if (!window.ok) return NextResponse.json({ ...window, ok: false }, { status: 409 });
  }

  const guard = input.writeGuard();
  const token = await guard.resolveToken(repo);
  if (!token.ok) return NextResponse.json({ ok: false, error: token.error }, { status: 409 });
  const args = { owner: repo.owner, repo: repo.repo, workflowRunId: execution.workflowRunId!, installationToken: token.token, beforeWrite: guard };
  const result = input.action === "cancel" ? await cancelWorkflowRun(args) : await rerunFailedJobs(args);
  if (!result.ok) return NextResponse.json({ ok: false, error: result.error === "action_outcome_unknown" ? "action_outcome_unknown" : `${input.action}_failed`, hint: result.error }, { status: 502 });
  if (input.action === "cancel" && "cancelled" in result.data && !result.data.cancelled) return NextResponse.json({ ok: false, error: "deployment_already_finished" }, { status: 409 });
  if (input.action === "retry") await prisma.deploymentExecution.updateMany({ where: { id: execution.id, organizationId, status: "completed" }, data: { status: "queued", conclusion: null, completedAt: null } }).catch(() => undefined);

  const via = input.actor.via === "api_key" ? ` with API key ${input.actor.apiKeyId}` : "";
  const verb = input.action === "cancel" ? "Cancelled" : "Retried the failed jobs of";
  try { await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind: input.action === "cancel" ? "release.deploy_cancelled" : "release.deploy_retried", subjectKind: "environment", subjectId: execution.environmentId, outcome: "success", summary: `${verb} deployment ${execution.id} of ${execution.repositoryFullName}@${execution.sourceCommitSha.slice(0, 12)}${via}`, actorUserId: userId, detailJson: { deploymentExecutionId: execution.id, workflowRunId: execution.workflowRunId } }); } catch { /* best-effort */ }
  try { await dispatchWebhookEvent({ organizationId, eventKind: input.action === "cancel" ? "deployment.cancelled" : "deployment.retried", data: { deploymentExecutionId: execution.id, environmentId: execution.environmentId, repositoryFullName: execution.repositoryFullName, commitSha: execution.sourceCommitSha }, fireImmediately: true }); } catch { /* best-effort */ }
  return NextResponse.json({ ok: true, data: { id: execution.id, action: input.action, status: input.action === "cancel" ? "cancelling" : "queued" } });
}
