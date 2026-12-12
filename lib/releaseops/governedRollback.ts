/**
 * Governed rollback, shared by the desktop app (POST /api/desktop/environments/rollback) and the cockpit
 * (POST /api/control/hosting/apps/<id>/rollback). Body: { executionId }   Header: idempotency-key
 *
 * Rolls an environment back by redeploying an EARLIER successful deployment of the same repository
 * in the same environment: the same commit and, when it had one, the same signed build-once digest.
 * Nothing is rebuilt and nothing new is admitted: the chosen deployment already passed every gate
 * when it first ran. It works for every digest-pinned target (V19 image targets and the customer's
 * own workflow targets), not only inside templates.
 *
 * What still applies, because a rollback is still a production change:
 * - the environment's approval rule (two-person control): an approval for exactly that commit,
 *   which the person rolling back can't have given themselves;
 * - the current deploy workflow must exist (workflow targets) or match V19's template byte for byte
 *   (image targets) at the branch head that runs it;
 * - Governance write coverage and the single in-flight deployment reservation.
 * The run is checked against the head commit whose workflow was verified (dispatchCommitSha), so a
 * branch that moves between verification and dispatch is still recorded as a source mismatch.
 * Change windows and freezes do NOT block a rollback: returning to a known-good release lowers risk.
 * The rollback is audited with both executions and announced to webhook subscribers.
 */
import "server-only";
import { environmentScopeRefusal } from "@/lib/iam/environmentScopeServer";
import { abandonLaneClaim, attachLaneExecution, enterLaneForV19Deploy } from "@/lib/deployLanes/laneStore";
import { changeTicketGate } from "@/lib/releaseops/changeTicketStore";
import { archivedTenantOf } from "@/lib/releaseops/archivedTenant";
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import type { GithubWriteGuard } from "@/lib/releaseops/governedDeploy";
import { observeDeploymentExecution } from "@/lib/releaseops/observeDeploymentExecution";
import { parseRepositoryFullName } from "@/lib/connectors/github/resolveTenantScopedToken";
import { dispatchWorkflow, resolveGitReference } from "@/lib/connectors/github/githubWriteClient";
import { isDefiniteWorkflowDispatchRejection } from "@/lib/connectors/github/workflowDispatchOutcome";
import { AWS_ECS_IMAGE_DEPLOY_WORKFLOW_FILENAME } from "@/lib/releaseops/awsEcsImageDeployWorkflowTemplate";
import { verifyImageWorkflowAtCommit, workflowFileAtCommit } from "@/lib/releaseops/imageWorkflowVerification";
import { explainWorkflowDispatchFailure } from "@/lib/releaseops/workflowDispatchFit";
import { pinnedImage } from "@/lib/releaseops/serviceTargets";
import { findUsableApproval, markApprovalUsed, releaseApprovalClaim, requiredApprovalsFor } from "@/lib/releaseops/deployApprovals";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { serializeDeploymentExecution } from "@/lib/releaseops/deploymentExecutionResponder";
import { deploymentEvidence } from "@/lib/releaseops/deploymentEvidence";
import { hostingTargetFor, startHostedRollout } from "@/lib/hosting/hostingStore";
import { runnerTargetFor, startRunnerDeploy } from "@/lib/runnerDeploy/runnerDeployStore";
import { deployPipeline, readStoredPipeline } from "@/lib/runnerDeploy/runnerDeployKernel";
import { dispatchWebhookEvent } from "@/lib/webhooks/dispatchWebhookEvent";
import { encodeWorkflowVariables, recordDeploymentConfigSnapshot, resolveDeploymentVariables, snapshotVariables, workflowVariablesEnabled, type ConfigSnapshotRepo } from "@/lib/releaseops/deploymentConfigSnapshot";
import type { ResolvedVariable } from "@/lib/releaseops/scopedVariables";
import { blockedReleaseFor, blockedReleaseRefusal } from "@/lib/releaseops/blockedReleases";
import {
  releaseDeploymentDispatch,
  reserveDeploymentDispatch,
  settleDeploymentDispatch,
  type DeploymentReservationRepo,
} from "@/lib/billing/deploymentDispatchReservation";


const DIGEST_RE = /^sha256:[a-f0-9]{64}$/;
const COMMIT_RE = /^[a-f0-9]{40}$/;

function refuse(error: string, status: number, extra: Record<string, unknown> = {}) {
  return NextResponse.json({ ok: false, error, ...extra }, { status });
}

/** Who is rolling back (already authenticated with deploy rights) and the GitHub write guard for that person. */
export interface GovernedRollbackActor { organizationId: string; userId: string; source: "desktop" | "dashboard" }

export async function runGovernedRollback(request: NextRequest, session: GovernedRollbackActor, writeGuard: () => GithubWriteGuard): Promise<Response> {

  const body = (await request.json().catch(() => null)) as { executionId?: unknown; changeTicket?: unknown } | null;
  const executionId = typeof body?.executionId === "string" ? body.executionId.trim() : "";
  const changeTicket = typeof body?.changeTicket === "string" ? body.changeTicket.trim().slice(0, 40) || null : null;
  if (!executionId || executionId.length > 64) return refuse("invalid_payload", 400);
  const idempotencyKey = request.headers.get("idempotency-key")?.trim() ?? "";
  if (idempotencyKey.length < 8 || idempotencyKey.length > 200) return refuse("idempotency_key_required", 400);
  const organizationId = String(session.organizationId);
  const actorUserId = String(session.userId);

  // The deployment to return to: an earlier success of this repository in this environment.
  const chosen = await prisma.deploymentExecution.findUnique({ where: { id: executionId } }).catch(() => undefined);
  if (chosen === undefined) return refuse("deployments_unavailable", 503);
  if (!chosen || chosen.organizationId !== organizationId) return refuse("rollback_target_not_found", 404);
  if (chosen.status !== "completed" || chosen.conclusion !== "success") return refuse("rollback_target_not_successful", 409);
  if (chosen.deployMode !== "image" && chosen.deployMode !== "workflow" && chosen.deployMode !== "hosted" && chosen.deployMode !== "runner") return refuse("rollback_target_not_pinned", 409);
  const commitSha = chosen.sourceCommitSha ?? "";
  const digest = chosen.artifactDigest ?? null;
  const sourceRef = chosen.sourceRef ?? "";
  const sourceKind = chosen.sourceKind === "tag" ? "tag" : chosen.sourceKind === "branch" ? "branch" : null;
  if (!COMMIT_RE.test(commitSha) || !sourceRef || !sourceKind) return refuse("rollback_target_not_pinned", 409);
  if (digest !== null && !DIGEST_RE.test(digest)) return refuse("rollback_target_not_pinned", 409);
  if ((chosen.deployMode === "image" || chosen.deployMode === "hosted") && !digest) return refuse("rollback_target_not_pinned", 409);

  const { environmentId, repositoryFullName } = chosen;
  // A custom role limited to chosen environments covers rollbacks too.
  const outsideRole = await environmentScopeRefusal(organizationId, actorUserId, environmentId);
  if (outsideRole) return refuse(outsideRole.error, outsideRole.status, { message: outsideRole.message });
  // Rolling back to a commit that has since been blocked would redeploy known-bad code.
  const block = await blockedReleaseFor(organizationId, repositoryFullName, commitSha);
  if (block === undefined) return refuse("blocked_releases_unavailable", 503);
  if (block) return refuse("release_blocked", 409, { commitSha, message: blockedReleaseRefusal(commitSha, block).message });
  const repo = parseRepositoryFullName(repositoryFullName);
  if (!repo) return refuse("invalid_repository_full_name", 409);

  // Record the outcome of newer deployments nobody has opened yet, so "what is running now" is current.
  const unsettled = await Promise.resolve().then(() => prisma.deploymentExecution.findMany({
    where: { organizationId, environmentId, repositoryFullName, createdAt: { gt: chosen.createdAt }, status: { not: "completed" }, workflowRunId: { not: null } },
    select: { id: true }, orderBy: { createdAt: "desc" }, take: 5,
  })).catch(() => []);
  for (const row of unsettled) await observeDeploymentExecution({ organizationId, id: row.id, actorUserId }).catch(() => null);

  // It must be older than what is running now, or there is nothing to roll back to.
  const latest = await prisma.deploymentExecution.findFirst({
    where: { organizationId, environmentId, repositoryFullName, status: "completed", conclusion: "success" },
    orderBy: { createdAt: "desc" },
    select: { id: true, sourceCommitSha: true, artifactDigest: true },
  }).catch(() => undefined);
  if (latest === undefined) return refuse("deployments_unavailable", 503);
  // After a failed or cancelled deployment, what runs may be broken or half-changed, so redeploying the
  // last good release is a real recovery, not a no-op.
  const newestAttempt = await prisma.deploymentExecution.findFirst({
    where: { organizationId, environmentId, repositoryFullName, status: "completed" },
    orderBy: { createdAt: "desc" },
    select: { id: true, conclusion: true },
  }).catch(() => undefined);
  if (newestAttempt === undefined) return refuse("deployments_unavailable", 503);
  const failedSinceLastGood = Boolean(newestAttempt && newestAttempt.conclusion !== "success" && latest && newestAttempt.id !== latest.id);
  if (!latest || (latest.id === chosen.id && !failedSinceLastGood)) return refuse("rollback_target_is_current", 409);
  if (!failedSinceLastGood && latest.sourceCommitSha === commitSha && (latest.artifactDigest ?? null) === digest) return refuse("rollback_target_is_current", 409);

  const environment = await prisma.environment.findUnique({ where: { id: environmentId } });
  if (!environment || environment.organizationId !== organizationId) return refuse("environment_not_found", 404);
  const archived = await archivedTenantOf(organizationId, environment.tags).catch(() => undefined);
  if (archived === undefined) return refuse("tenants_unavailable", 503);
  if (archived) return refuse("tenant_archived", 409, { tenant: archived });

  // The target type must be the one the chosen deployment used; a failed lookup never falls back.
  const lowered = repositoryFullName.toLowerCase();
  const key = { environmentId_repositoryFullName: { environmentId, repositoryFullName: lowered } };
  const lookup = await Promise.resolve().then(async () => ({
    ok: true as const,
    image: chosen.deployMode === "image" ? await prisma.serviceDeploymentTarget.findUnique({ where: key }) : null,
    workflow: chosen.deployMode === "workflow" ? await prisma.workflowDeploymentTarget.findUnique({ where: key }) : null,
    hosted: chosen.deployMode === "hosted" ? await hostingTargetFor(organizationId, environmentId, repositoryFullName) : null,
    runner: chosen.deployMode === "runner" ? await runnerTargetFor(organizationId, environmentId, repositoryFullName) : null,
    runnerJob: chosen.deployMode === "runner" ? await prisma.runnerDeployJob.findFirst({ where: { executionId: chosen.id }, orderBy: [{ batch: "asc" }, { createdAt: "asc" }], select: { pipeline: true, organizationId: true } }) : null,
  })).catch(() => ({ ok: false as const }));
  if (!lookup.ok) return refuse("deployment_targets_unavailable", 503);
  const imageTarget = lookup.image && lookup.image.organizationId === organizationId ? lookup.image : null;
  const workflowTarget = lookup.workflow && lookup.workflow.organizationId === organizationId ? lookup.workflow : null;
  const hostedTarget = lookup.hosted ?? null;
  const runnerTarget = lookup.runner ?? null;
  if (!imageTarget && !workflowTarget && !hostedTarget && !runnerTarget) return refuse("deployment_target_not_configured", 409);
  if (runnerTarget && !runnerTarget.serverReady) return refuse("runner_server_not_ready", 409);
  // A runner rollback runs exactly the steps and settings the chosen deployment ran, recorded when it was sent:
  // never today's .v19/deploy.json. Without that record there is nothing exact to restore.
  const recordedRunner = runnerTarget && lookup.runnerJob && lookup.runnerJob.organizationId === organizationId ? readStoredPipeline(lookup.runnerJob.pipeline) : null;
  if (runnerTarget && !recordedRunner?.ok) return refuse("rollback_target_not_pinned", 409);
  if (hostedTarget && hostedTarget.serverStatus !== "active") return refuse("hosting_server_not_connected", 409);
  // A server-built app rolls back to the exact image the server built for that deployment (sha256 image ID).
  const hostedImage = hostedTarget ? (hostedTarget.buildMode === "dockerfile" ? (digest && DIGEST_RE.test(digest) ? digest : null) : pinnedImage(hostedTarget.imageRepository, digest ?? "")) : null;
  if (hostedTarget && !hostedImage) return refuse("artifact_digest_required", 409);
  if (imageTarget && !pinnedImage(imageTarget.imageRepository, digest ?? "")) return refuse("artifact_digest_required", 409);

  const installation = await prisma.gitHubInstallation.findFirst({ where: { organizationId, status: "active", revokedAt: null, suspendedAt: null }, select: { id: true } }).catch(() => null);
  if (!installation) return refuse("github_not_connected", 409, { message: "Connect the V19 GitHub App to this workspace before rolling back." });

  const beforeWrite = writeGuard();
  try { await beforeWrite(); } catch { return refuse("governance_execution_coverage_unavailable", 409); }
  const tokenResult = await beforeWrite.resolveToken(repo);
  if (!tokenResult.ok) return refuse(tokenResult.error, 409);

  // The workflow that will run is the one at the head of the original branch or tag.
  const head = await resolveGitReference({ owner: repo.owner, repo: repo.repo, ref: sourceRef, kind: sourceKind, installationToken: tokenResult.token });
  if (!head.ok) return refuse(head.error, 409);
  if (imageTarget) {
    const workflow = await verifyImageWorkflowAtCommit({ owner: repo.owner, repo: repo.repo, commitSha: head.data.commitSha, installationToken: tokenResult.token });
    if (!workflow.ok) return refuse(workflow.error, workflow.error === "image_workflow_unavailable" ? 503 : 409);
  } else if (workflowTarget) {
    const present = await workflowFileAtCommit({ owner: repo.owner, repo: repo.repo, commitSha: head.data.commitSha, workflowFile: workflowTarget.workflowFile, installationToken: tokenResult.token });
    if (present !== "present") return refuse(present === "missing" ? "workflow_file_missing" : "workflow_file_unavailable", present === "missing" ? 409 : 503, { workflowFile: workflowTarget.workflowFile });
  }

  // A rollback is a change too: when the environment requires a change ticket, it needs an approved one.
  const ticket = await changeTicketGate({ organizationId, changeTicketRule: environment.changeTicketRule, environmentSlug: environment.slug, ticketKey: changeTicket, commitSha, now: new Date(), actorUserId, environmentId });
  if (!ticket.ok) return refuse(ticket.error, ticket.error === "change_tickets_unavailable" ? 503 : 409, "ticketKey" in ticket ? { ticketKey: ticket.ticketKey } : {});
  // Two-person control still applies: an approval for exactly the commit being restored.
  const requiredApprovals = await requiredApprovalsFor(organizationId, environmentId).catch(() => -1);
  if (requiredApprovals < 0) return refuse("deploy_approvals_unavailable", 503);
  let usableApproval: { id: string } | null = null;
  if (requiredApprovals > 0) {
    usableApproval = await findUsableApproval({ organizationId, environmentId, repositoryFullName, commitSha, now: new Date(), deployerUserId: actorUserId, requiredApprovals }).catch(() => null);
    if (!usableApproval) return refuse("deploy_approval_required", 409, { requiredApprovals, commitSha });
  }

  // workflow-variables:on: a rollback restores the configuration the chosen deployment ran with, when it
  // was recorded, so code and variables go back together; otherwise today's variables are passed.
  let workflowVariables: { resolved: ResolvedVariable[]; json: string } | null = null;
  if ((workflowTarget && workflowVariablesEnabled(environment.tags)) || hostedTarget || runnerTarget) {
    const recorded = snapshotVariables(chosen.configSnapshot);
    const resolved = recorded ?? await resolveDeploymentVariables(prisma as unknown as ConfigSnapshotRepo, { organizationId, environmentId }).catch(() => null);
    if (!resolved) return refuse("workflow_variables_unavailable", 503);
    const json = encodeWorkflowVariables(resolved);
    if (json === null) return refuse("workflow_variables_too_large", 409);
    workflowVariables = { resolved, json };
  }

  // Deploy lane: a rollback still waits for the deploy that is running, but goes ahead of ordinary deploys in line.
  const lane = await enterLaneForV19Deploy({ organizationId, environmentId, userId: actorUserId, repositoryFullName, ref: sourceRef, commitSha, isRollback: true });
  if (!lane.ok) return NextResponse.json(lane.body, { status: lane.status });
  const laneClaimId = lane.claimId;

  const reservationRepo = prisma as unknown as DeploymentReservationRepo;
  const reservation = await reserveDeploymentDispatch(reservationRepo, {
    organizationId, idempotencyKey, environmentId, repositoryFullName, sourceRef, sourceKind,
    sourceCommitSha: commitSha, branchPolicyId: null, promotedFromExecutionId: null, pullRequestUrl: null,
    source: session.source, triggeredByUserId: actorUserId,
  });
  if (!reservation.ok) {
    await abandonLaneClaim(organizationId, environmentId, laneClaimId);
    const status = reservation.error === "deployment_already_in_progress" || reservation.error === "idempotency_key_conflict" ? 409 : 503;
    return refuse(reservation.error, status);
  }
  const evidence = deploymentEvidence(imageTarget ? "image_deploy" : hostedTarget ? "hosted_deploy" : runnerTarget ? "runner_deploy" : "workflow_deploy", digest);
  if (reservation.reused) {
    await abandonLaneClaim(organizationId, environmentId, laneClaimId);
    return NextResponse.json({ ok: true, data: { dispatched: true, rollback: true, rolledBackTo: chosen.id, evidence, execution: serializeDeploymentExecution(reservation.reservation), replayed: true } });
  }
  await attachLaneExecution(laneClaimId, reservation.reservation.id);
  // Record what this rollback restores and which head commit's workflow runs it BEFORE dispatch:
  // observation checks the run against that head, so without it the run could never count.
  const marked = await prisma.deploymentExecution.updateMany({ where: { id: reservation.reservation.id, organizationId }, data: { rollbackOfExecutionId: chosen.id, dispatchCommitSha: head.data.commitSha, ...(changeTicket && ticket.ticketKey ? { changeTicket: ticket.ticketKey } : {}) } }).then((r) => r.count === 1, () => false);
  if (!marked) {
    await releaseDeploymentDispatch(reservationRepo, organizationId, reservation.reservation.id);
    await abandonLaneClaim(organizationId, environmentId, laneClaimId);
    return refuse("deployments_unavailable", 503);
  }
  if (usableApproval && !(await markApprovalUsed(usableApproval.id, reservation.reservation.id).catch(() => false))) {
    await releaseDeploymentDispatch(reservationRepo, organizationId, reservation.reservation.id);
    await abandonLaneClaim(organizationId, environmentId, laneClaimId);
    return refuse("deploy_approval_already_used", 409);
  }
  await recordDeploymentConfigSnapshot(prisma as unknown as ConfigSnapshotRepo, { organizationId, environmentId, executionId: reservation.reservation.id, ...(workflowVariables ? { resolved: workflowVariables.resolved } : {}) });

  if (runnerTarget && recordedRunner?.ok) {
    // The V19 Runner runs the earlier commit with the exact process and settings that deployment ran.
    const rebuilt = deployPipeline(recordedRunner.pipeline, [], { environmentSlug: environment.slug, commitSha, executionId: reservation.reservation.id, repositoryFullName, rollbackOf: chosen.id });
    const jobId = await startRunnerDeploy({ organizationId, executionId: reservation.reservation.id, target: runnerTarget, owner: repo.owner, name: repo.repo, commitSha, pipeline: rebuilt.pipeline, skippedVariables: [], rollbackOf: chosen.id, triggeredByUserId: actorUserId });
    if (!jobId) {
      await releaseDeploymentDispatch(reservationRepo, organizationId, reservation.reservation.id);
      await abandonLaneClaim(organizationId, environmentId, laneClaimId);
      if (usableApproval) await releaseApprovalClaim(usableApproval.id, reservation.reservation.id).catch(() => undefined);
      return refuse("runner_deploys_unavailable", 503);
    }
    const summary = `Rolled ${repositoryFullName} in ${environment.slug} back to deployment ${chosen.id} (${commitSha}) on the V19 Runner ${runnerTarget.serverName}${runnerTarget.servers.length > 1 ? ` (${runnerTarget.rolloutLabel.charAt(0).toLowerCase()}${runnerTarget.rolloutLabel.slice(1)})` : ""}, with the exact steps and settings it ran, replacing ${latest.id}.`;
    try { await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind: "release.rollback_triggered", subjectKind: "environment", subjectId: environmentId, summary, actorUserId, detailJson: { rollbackExecutionId: reservation.reservation.id, rolledBackTo: chosen.id, replaced: latest.id, commitSha, repositoryFullName, runner: true, runnerJobId: jobId } }); } catch { /* best-effort */ }
    try { await dispatchWebhookEvent({ organizationId, eventKind: "deployment.rolled_back", data: { environmentId, repositoryFullName, executionId: reservation.reservation.id, rolledBackTo: chosen.id, replaced: latest.id, commitSha, digest }, fireImmediately: true }); } catch { /* best-effort */ }
    let execution = null;
    try { execution = serializeDeploymentExecution({ ...reservation.reservation, status: "queued", updatedAt: new Date() }); } catch { /* recorded; shown on the next read */ }
    return NextResponse.json({ ok: true, data: { dispatched: true, rollback: true, rolledBackTo: chosen.id, replaced: latest.id, evidence, execution, trackingAvailable: true, runnerJobId: jobId } });
  }

  if (hostedTarget) {
    // The hosting server's agent runs the earlier image again; no workflow is involved.
    const started = await startHostedRollout({ organizationId, executionId: reservation.reservation.id, target: hostedTarget, image: hostedImage!, digest: digest!, commitSha, config: workflowVariables ? workflowVariables.resolved.map((v) => [v.key, v.value] as [string, string]) : null, branch: sourceKind === "branch" ? sourceRef : null, triggeredByUserId: actorUserId, restoreConfig: true });
    if (!started) {
      await releaseDeploymentDispatch(reservationRepo, organizationId, reservation.reservation.id);
      await abandonLaneClaim(organizationId, environmentId, laneClaimId);
      if (usableApproval) await releaseApprovalClaim(usableApproval.id, reservation.reservation.id).catch(() => undefined);
      return refuse("hosting_unavailable", 503);
    }
    const summary = `Rolled ${repositoryFullName} in ${environment.slug} back to deployment ${chosen.id} (${commitSha}, ${digest}) on hosting slot ${hostedTarget.slot}, replacing ${latest.id}.`;
    try { await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind: "release.rollback_triggered", subjectKind: "environment", subjectId: environmentId, summary, actorUserId, detailJson: { rollbackExecutionId: reservation.reservation.id, rolledBackTo: chosen.id, replaced: latest.id, commitSha, digest, repositoryFullName, hosted: true } }); } catch { /* best-effort */ }
    try { await dispatchWebhookEvent({ organizationId, eventKind: "deployment.rolled_back", data: { environmentId, repositoryFullName, executionId: reservation.reservation.id, rolledBackTo: chosen.id, replaced: latest.id, commitSha, digest }, fireImmediately: true }); } catch { /* best-effort */ }
    let execution = null;
    try { execution = serializeDeploymentExecution({ ...reservation.reservation, status: "queued", updatedAt: new Date() }); } catch { /* recorded; shown on the next read */ }
    return NextResponse.json({ ok: true, data: { dispatched: true, rollback: true, rolledBackTo: chosen.id, replaced: latest.id, evidence, execution, trackingAvailable: true } });
  }

  const dispatchResult = await dispatchWorkflow({
    owner: repo.owner,
    repo: repo.repo,
    workflowFile: imageTarget ? AWS_ECS_IMAGE_DEPLOY_WORKFLOW_FILENAME : workflowTarget!.workflowFile,
    ref: sourceRef,
    inputs: imageTarget ? {
      role_arn: imageTarget.roleArn,
      region: imageTarget.region,
      cluster: imageTarget.ecsCluster,
      service: imageTarget.ecsService,
      container: imageTarget.containerName,
      image: pinnedImage(imageTarget.imageRepository, digest!) ?? "",
    } : {
      environment: environment.slug,
      commit: commitSha,
      digest: digest ?? "",
      v19_execution: reservation.reservation.id,
      ...(workflowVariables ? { v19_variables: workflowVariables.json } : {}),
    },
    installationToken: tokenResult.token,
    beforeWrite,
  });
  if (!dispatchResult.ok) {
    if (!isDefiniteWorkflowDispatchRejection(dispatchResult.error)) {
      return refuse("deployment_outcome_unknown", 502, { hint: "The provider may have accepted this rollback. Its reservation is retained; review the external outcome before retrying." });
    }
    await releaseDeploymentDispatch(reservationRepo, organizationId, reservation.reservation.id);
    await abandonLaneClaim(organizationId, environmentId, laneClaimId);
    if (usableApproval) await releaseApprovalClaim(usableApproval.id, reservation.reservation.id).catch(() => undefined);
    return refuse("dispatch_failed", 502, { hint: dispatchResult.error, message: explainWorkflowDispatchFailure(dispatchResult.error, imageTarget ? AWS_ECS_IMAGE_DEPLOY_WORKFLOW_FILENAME : workflowTarget!.workflowFile) });
  }

  let execution = null;
  try {
    const settled = await settleDeploymentDispatch(reservationRepo, organizationId, reservation.reservation.id, { workflowRunId: dispatchResult.data.workflowRunId, workflowUrl: dispatchResult.data.htmlUrl });
    if (settled) {
      execution = serializeDeploymentExecution({ ...reservation.reservation, workflowRunId: dispatchResult.data.workflowRunId, workflowUrl: dispatchResult.data.htmlUrl, status: dispatchResult.data.workflowRunId ? "queued" : "tracking_unavailable", updatedAt: new Date() });
    }
  } catch { /* the external dispatch happened; report tracking loss honestly */ }
  await prisma.deploymentExecution.updateMany({ where: { id: reservation.reservation.id, organizationId }, data: { deployMode: imageTarget ? "image" : "workflow", artifactDigest: digest } }).catch(() => undefined);

  const summary = `Rolled ${repositoryFullName} in ${environment.slug} back to deployment ${chosen.id} (${commitSha}${digest ? `, ${digest}` : ""}), replacing ${latest.id}.`;
  try {
    await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind: "release.rollback_triggered", subjectKind: "environment", subjectId: environmentId, summary, actorUserId, detailJson: { rollbackExecutionId: reservation.reservation.id, rolledBackTo: chosen.id, replaced: latest.id, commitSha, digest, repositoryFullName } });
  } catch { /* best-effort */ }
  try {
    await dispatchWebhookEvent({ organizationId, eventKind: "deployment.rolled_back", data: { environmentId, repositoryFullName, executionId: reservation.reservation.id, rolledBackTo: chosen.id, replaced: latest.id, commitSha, digest }, fireImmediately: true });
  } catch { /* best-effort */ }

  return NextResponse.json({ ok: true, data: { dispatched: true, rollback: true, rolledBackTo: chosen.id, replaced: latest.id, evidence, execution, trackingAvailable: Boolean(execution && dispatchResult.data.workflowRunId) } });
}
