import "server-only";
import { abandonLaneClaim, attachLaneExecution, enterLaneForV19Deploy } from "@/lib/deployLanes/laneStore";
import { deploymentEvidence } from "@/lib/releaseops/deploymentEvidence";
import { hostingTargetFor, reusableBuiltImage, startHostedRollout } from "@/lib/hosting/hostingStore";
/**
 * Governed deploy, shared by POST /api/desktop/environments/deploy (desktop session) and
 * POST /api/v1/deployments (API key, acting as the key's owner).
 *
 * Originally POST /api/desktop/environments/deploy
 * Body: { repositoryFullName, environmentId, sourceRef?, sourceKind?, pullRequestNumber?, promotedFromExecutionId? }
 *
 * promotedFromExecutionId links this deploy to the prior-environment
 * DeploymentExecution it promotes. Required whenever the matched
 * BranchEnvironmentPolicy sets requirePromotionFromEnvironmentId — see
 * lib/releaseops/deploymentPolicyGuard.ts.
 *
 * The real deploy trigger, desktop-native: dispatches the tenant's own
 * axiom-deploy-aws-ecs.yml GitHub Actions workflow (see
 * lib/releaseops/awsEcsDeployWorkflowTemplate.ts) via workflow_dispatch,
 * using a token scoped to exactly the given repository. Unlike the
 * dashboard's /api/dashboard/release-deploy, this does not depend on the
 * web-only ReleaseOps Release lifecycle. The selected environment resolves
 * the exact tenant-owned target, and production remains policy-gated unless
 * an owner/admin records an explicit emergency bypass.
 */

import { verifyImageWorkflowAtCommit } from "@/lib/releaseops/imageWorkflowVerification";
import { observeDeploymentExecution } from "@/lib/releaseops/observeDeploymentExecution";
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { parseRepositoryFullName } from "@/lib/connectors/github/resolveTenantScopedToken";
import { encodeWorkflowVariables, recordDeploymentConfigSnapshot, resolveDeploymentVariables, workflowVariablesEnabled, type ConfigSnapshotRepo } from "@/lib/releaseops/deploymentConfigSnapshot";
import type { ResolvedVariable } from "@/lib/releaseops/scopedVariables";
import type { DeploymentCheckGateRepo } from "@/lib/releaseops/deploymentCheckGateStore";
import type { RingGateRepo } from "@/lib/releaseops/ringGate";
import { changeWindowGate, commitGates } from "@/lib/releaseops/releaseGates";
import { readStabilityWarning, type StabilityRepo } from "@/lib/releaseops/stabilityWarning";
import { readErrorBudget } from "@/lib/slo/sloSampleStore";
import { guardCheckedSummary, guardEvidence, guardGateDecision, guardPolicyFor } from "@/lib/guard/guardKernel";
import { guardReport } from "@/lib/guard/guardServer";
import { assessDeployRisk, deployApprovalsRequired, type DeployRiskAssessment } from "@/lib/releaseops/deployRisk";
import { dispatchWebhookEvent } from "@/lib/webhooks/dispatchWebhookEvent";
import { bypassAgreement, findUsableApproval, markApprovalUsed, releaseApprovalClaim } from "@/lib/releaseops/deployApprovals";
import { buildOnceDigestFor } from "@/lib/releaseops/buildOnceDigest";
import { changeTicketGate } from "@/lib/releaseops/changeTicketStore";
import { decideSlotGate, slotGateEnabled } from "@/lib/deployCalendar/slotGate";
import { slotsNearNow } from "@/lib/deployCalendar/calendarStore";
import { archivedTenantOf } from "@/lib/releaseops/archivedTenant";
import { PREVIEW_CLOSED_TAG } from "@/lib/releaseops/previewEnvironments";
import { decideVersionRule } from "@/lib/releaseops/versionRule";
import { blockedReleaseFor, blockedReleaseRefusal } from "@/lib/releaseops/blockedReleases";
import { decideSecretScanGate, secretScanGateEnabled } from "@/lib/releaseops/secretScanGate";
import { certGateEnabled, decideCertificateGate } from "@/lib/certificates/certificateInventory";
import { decideRepoHardeningGate, repoHardeningEnabled } from "@/lib/releaseops/repoHardeningGate";
import { BYPASS_REASON_MIN_LENGTH } from "@/lib/releaseops/bypassReason";
import { environmentScopeRefusal } from "@/lib/iam/environmentScopeServer";

/** Refuse a deployment at a release gate and tell subscribed endpoints (best-effort; never changes the refusal). */
async function gateRefusal(organizationId: string, environmentId: string, repositoryFullName: string, body: { error: string } & Record<string, unknown>, status: number, actorUserId?: string, detail?: Record<string, unknown>): Promise<NextResponse> {
  try {
    await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind: "release.gate_refused", subjectKind: "environment", subjectId: environmentId, outcome: "rejected", summary: `Deployment of ${repositoryFullName} refused at a release gate: ${body.error}`, actorUserId: actorUserId ?? null, detailJson: { ...(detail ?? {}), reason: body.error, repositoryFullName } });
  } catch { /* best-effort */ }
  try {
    await dispatchWebhookEvent({ organizationId, eventKind: "deployment.blocked", data: { environmentId, repositoryFullName, reason: body.error, ...(typeof body.nextOpen === "object" && body.nextOpen ? { nextOpen: body.nextOpen } : {}), ...(typeof body.freezeReason === "string" ? { freezeReason: body.freezeReason } : {}) }, fireImmediately: true });
  } catch { /* best-effort */ }
  return NextResponse.json({ ok: false, ...body }, { status });
}
import { dispatchWorkflow, getOpenSecretScanningAlerts, getRepositoryHardeningFacts, resolveGitReference } from "@/lib/connectors/github/githubWriteClient";
import { isDefiniteWorkflowDispatchRejection } from "@/lib/connectors/github/workflowDispatchOutcome";
import { AWS_ECS_IMAGE_DEPLOY_WORKFLOW_FILENAME } from "@/lib/releaseops/awsEcsImageDeployWorkflowTemplate";
import { pinnedImage } from "@/lib/releaseops/serviceTargets";
import { workflowFileAtCommit } from "@/lib/releaseops/imageWorkflowVerification";
import { explainWorkflowDispatchFailure } from "@/lib/releaseops/workflowDispatchFit";
import { AWS_ECS_DEPLOY_WORKFLOW_FILENAME } from "@/lib/releaseops/awsEcsDeployWorkflowTemplate";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { readReleaseRequestId } from "@/lib/releaseops/releaseRequestLink";
import { checkReleaseRequestLink } from "@/lib/releaseops/releaseRequestLinkServer";
import { serializeDeploymentExecution } from "@/lib/releaseops/deploymentExecutionResponder";
import { checkLegacyEcsPromotionRequirement, evaluateDeploymentPolicy, type DeploymentPolicyRepo } from "@/lib/releaseops/deploymentPolicyGuard";
import { checkSeparation } from "@/lib/releaseops/independentApprovalGate";
import { describeAgents } from "@/lib/releaseops/agentAuthorship";
import { runnerTargetFor, readDeployProcessAt, startRunnerDeploy } from "@/lib/runnerDeploy/runnerDeployStore";
import { DEPLOY_PROCESS_PATH, deployPipeline, deployProcessMessage, runnerServersNotReadyMessage } from "@/lib/runnerDeploy/runnerDeployKernel";
import { rolloutPlatformMismatch } from "@/lib/runnerDeploy/windowsSteps";
import type { CiPipeline } from "@/lib/ci/ciKernel";
import {
  releaseDeploymentDispatch,
  reserveDeploymentDispatch,
  settleDeploymentDispatch,
  type DeploymentReservationRepo,
} from "@/lib/billing/deploymentDispatchReservation";


/** Who is deploying. An API key acts as its owner (a current workspace member), never as a new identity. */
export interface GovernedDeployActor {
  organizationId: string;
  userId: string;
  capabilities: readonly string[];
  via: "desktop_session" | "api_key" | "cockpit";
  apiKeyId?: string;
}

const viaLabel = (session: GovernedDeployActor) => session.via === "api_key" ? `API key ${session.apiKeyId}` : session.via === "cockpit" ? "the cockpit" : "desktop";

/** The current-authority check run before every GitHub write, plus the token it resolves. */
export type GithubWriteGuard = (() => Promise<void>) & {
  resolveToken(repository: { owner: string; repo: string }): Promise<{ ok: true; token: string } | { ok: false; error: string }>;
};

/**
 * Internal only (never read from the request body): a deploy process release hands its compiled steps for this
 * environment and the commit it pinned. The steps replace `.v19/deploy.json`; every gate still runs.
 */
export interface ProcessReleaseDeploy {
  runnerPipeline: CiPipeline;
  releaseId: string;
  releaseVersion: string;
  segment: number;
  /** The commit the release pinned: the ref must still point at it. */
  commitSha: string;
}

export async function runGovernedDeploy(request: NextRequest, session: GovernedDeployActor, writeGuard: (profile: "deployment_dispatch" | "production_bypass_dispatch") => GithubWriteGuard, opts: { processRelease?: ProcessReleaseDeploy } = {}): Promise<NextResponse> {
  const body = (await request.json().catch(() => null)) as {
    repositoryFullName?: unknown;
    environmentId?: unknown;
    sourceRef?: unknown;
    sourceKind?: unknown;
    pullRequestNumber?: unknown;
    promotedFromExecutionId?: unknown;
    emergencyBypass?: unknown;
    bypassReason?: unknown;
    stabilityReason?: unknown;
    guardFixReason?: unknown;
    changeTicket?: unknown;
    releaseRequestId?: unknown;
  } | null;
  const repositoryFullName = typeof body?.repositoryFullName === "string" ? body.repositoryFullName.trim() : "";
  const environmentId = typeof body?.environmentId === "string" ? body.environmentId : "";
  const sourceRef = typeof body?.sourceRef === "string" ? body.sourceRef.trim() : "main";
  const sourceKind = body?.sourceKind === undefined || body.sourceKind === "branch"
    ? "branch"
    : body.sourceKind === "tag" ? "tag" : null;
  const pullRequestNumber = typeof body?.pullRequestNumber === "number" ? body.pullRequestNumber : undefined;
  const promotedFromExecutionId = typeof body?.promotedFromExecutionId === "string" ? body.promotedFromExecutionId.trim() || undefined : undefined;
  // The deployment being promoted may have finished without anyone opening it: record its outcome first.
  if (promotedFromExecutionId) await observeDeploymentExecution({ organizationId: String(session.organizationId), id: promotedFromExecutionId, actorUserId: String(session.userId) }).catch(() => null);
  const emergencyBypass = body?.emergencyBypass === true;
  const bypassReason = typeof body?.bypassReason === "string" ? body.bypassReason.trim() : "";
  const changeTicket = typeof body?.changeTicket === "string" ? body.changeTicket.trim().slice(0, 40) || null : null;
  const releaseRequestId = readReleaseRequestId(body?.releaseRequestId);
  if (releaseRequestId === null) return NextResponse.json({ ok: false, error: "invalid_release_request_id" }, { status: 400 });
  if (!repositoryFullName || !environmentId || !sourceKind
    || (body?.pullRequestNumber !== undefined && (!Number.isInteger(pullRequestNumber) || (pullRequestNumber ?? 0) <= 0))) {
    return NextResponse.json({ ok: false, error: "invalid_payload" }, { status: 400 });
  }
  const repo = parseRepositoryFullName(repositoryFullName);
  if (!repo) return NextResponse.json({ ok: false, error: "invalid_repository_full_name" }, { status: 400 });

  const organizationId = String(session.organizationId);
  const idempotencyKey = request.headers.get("idempotency-key")?.trim() ?? "";
  if (idempotencyKey.length < 8 || idempotencyKey.length > 200) {
    return NextResponse.json({ ok: false, error: "idempotency_key_required" }, { status: 400 });
  }

  const environment = await prisma.environment.findUnique({ where: { id: environmentId } });
  if (!environment || environment.organizationId !== organizationId) {
    return NextResponse.json({ ok: false, error: "environment_not_found" }, { status: 404 });
  }
  // A custom role limited to chosen environments covers deploys, emergency bypasses included.
  const outsideRole = await environmentScopeRefusal(organizationId, String(session.userId), environmentId);
  if (outsideRole) {
    const body = { error: outsideRole.error, message: outsideRole.message };
    return outsideRole.status === 503 ? NextResponse.json({ ok: false, ...body }, { status: 503 }) : gateRefusal(organizationId, environmentId, repositoryFullName, body, 403, String(session.userId));
  }
  // A retired (archived) tenant's environments take no new deployments, not even an emergency bypass.
  const archived = await archivedTenantOf(organizationId, environment.tags).catch(() => undefined);
  if (archived === undefined) return NextResponse.json({ ok: false, error: "tenants_unavailable" }, { status: 503 });
  if (archived) return NextResponse.json({ ok: false, error: "tenant_archived", tenant: archived }, { status: 409 });
  // A closed preview environment (its pull request closed, or it expired) keeps its history but takes no new deployments.
  if (environment.tags?.includes(PREVIEW_CLOSED_TAG)) return NextResponse.json({ ok: false, error: "preview_environment_closed" }, { status: 409 });
  // A version rule (version-rule:<range>) only lets matching Git tags through, even on an emergency bypass.
  const versionRule = decideVersionRule(environment.tags, sourceKind, sourceRef);
  if (!versionRule.ok) return NextResponse.json(versionRule, { status: 409 });
  // A deploy that names a release request must belong to it: a submitted, open request covering this repository.
  if (releaseRequestId) {
    const link = await checkReleaseRequestLink(organizationId, releaseRequestId, repositoryFullName).catch(() => undefined);
    if (!link) return NextResponse.json({ ok: false, error: "release_requests_unavailable" }, { status: 503 });
    if (!link.ok) return NextResponse.json(link, { status: link.error === "release_request_not_found" ? 404 : 409 });
  }
  if (emergencyBypass) {
    if (environment.tier !== "prod") {
      return NextResponse.json({ ok: false, error: "production_bypass_only" }, { status: 400 });
    }
    if (!session.capabilities.includes("deploy:production_bypass")) {
      return NextResponse.json({ ok: false, error: "production_bypass_forbidden" }, { status: 403 });
    }
    if (bypassReason.length < BYPASS_REASON_MIN_LENGTH) {
      return NextResponse.json({ ok: false, error: "production_bypass_reason_required" }, { status: 400 });
    }
  }

  // Change windows and freezes on the environment. An audited emergency bypass skips them, as it skips
  // branch policy; an unreadable rule fails closed rather than silently allowing the deployment.
  if (!emergencyBypass) {
    const windowGate = changeWindowGate(environment.changeWindowRuleJson, new Date());
    if (!windowGate.ok) return gateRefusal(organizationId, environmentId, repositoryFullName, windowGate, 409, String(session.userId));
  }
  // Deploy calendar (slot-gate:on): this environment takes deploys only inside the deployer's own booked
  // slot. Off by default; the emergency bypass skips it like change windows; unreadable slots fail closed.
  let deploySlotId: string | null = null;
  if (!emergencyBypass && slotGateEnabled(environment.tags)) {
    const slots = await slotsNearNow(organizationId, environmentId, new Date());
    if (!slots) return NextResponse.json({ ok: false, error: "deploy_slots_unavailable" }, { status: 503 });
    const slotGate = decideSlotGate({ enabled: true, environmentId, environmentName: environment.name, slots, userId: String(session.userId), now: new Date() });
    if (!slotGate.ok) return gateRefusal(organizationId, environmentId, repositoryFullName, { ...slotGate }, 409, String(session.userId));
    deploySlotId = slotGate.slotId;
  }
  // Stability early warning: while recent changes fail far more often than usual, a production
  // deployment needs a stated reason. Advisory slowdown: if it cannot be read, nothing is blocked.
  const stabilityReason = typeof body?.stabilityReason === "string" ? body.stabilityReason.trim().slice(0, 500) : "";
  let stabilityAcknowledged = false;
  if (!emergencyBypass && environment.tier === "prod") {
    const stability = await readStabilityWarning(prisma as unknown as StabilityRepo, organizationId, new Date());
    if (stability?.level === "elevated") {
      if (stabilityReason.length < 10) return gateRefusal(organizationId, environmentId, repositoryFullName, { error: "stability_warning_active", message: stability.message }, 409, String(session.userId));
      stabilityAcknowledged = true;
    }
  }
  // Error budget (Google SRE policy): when any service has spent its whole budget for the window,
  // production takes no more feature deployments until it recovers. An audited emergency bypass still
  // works. Opt in with an `slo:<percent>` tag; `slo-gate:off` reports without blocking. Unreadable
  // samples fail closed for an environment that opted in.
  if (!emergencyBypass && environment.tier === "prod") {
    const budget = await readErrorBudget(organizationId, environment, new Date());
    if (budget === undefined) return NextResponse.json({ ok: false, error: "slo_storage_unavailable" }, { status: 503 });
    if (budget && budget.policy.gate && budget.evaluation.verdict === "exhausted") {
      return gateRefusal(organizationId, environmentId, repositoryFullName, { error: "error_budget_exhausted", services: budget.evaluation.exhausted, message: `${budget.evaluation.exhausted.join(", ")} spent the whole ${(budget.policy.target * 100).toFixed(3).replace(/\.?0+$/, "")}% error budget for the last ${budget.policy.windowDays} days. Ship reliability fixes through an emergency bypass, or wait for the budget to recover.` }, 409, String(session.userId));
    }
  }

  // A service target for this repository makes this a build-once image deploy (exact digest);
  // otherwise the environment's default target restarts its service as before.
  // A failed lookup must not silently turn an image deploy into a restart.
  const serviceTargetLookup = await Promise.resolve().then(() => prisma.serviceDeploymentTarget.findUnique({ where: { environmentId_repositoryFullName: { environmentId, repositoryFullName: repositoryFullName.toLowerCase() } } })).then((row) => ({ ok: true as const, row }), () => ({ ok: false as const }));
  if (!serviceTargetLookup.ok) return NextResponse.json({ ok: false, error: "service_targets_unavailable" }, { status: 503 });
  const serviceTarget = serviceTargetLookup.row;
  const imageTarget = serviceTarget && serviceTarget.organizationId === organizationId ? serviceTarget : null;
  // Otherwise a workflow target runs the customer's own GitHub Actions workflow (any cloud).
  const workflowLookup = imageTarget ? { ok: true as const, row: null } : await Promise.resolve().then(() => prisma.workflowDeploymentTarget.findUnique({ where: { environmentId_repositoryFullName: { environmentId, repositoryFullName: repositoryFullName.toLowerCase() } } })).then((row) => ({ ok: true as const, row }), () => ({ ok: false as const }));
  if (!workflowLookup.ok) return NextResponse.json({ ok: false, error: "workflow_targets_unavailable" }, { status: 503 });
  const workflowTarget = workflowLookup.row && workflowLookup.row.organizationId === organizationId ? workflowLookup.row : null;
  // Otherwise a hosting target runs the exact image on a V19 hosting server (the server's agent pulls it).
  const hostingLookup = imageTarget || workflowTarget ? { ok: true as const, row: null } : await hostingTargetFor(organizationId, environmentId, repositoryFullName).then((row) => ({ ok: true as const, row }), () => ({ ok: false as const }));
  if (!hostingLookup.ok) return NextResponse.json({ ok: false, error: "hosting_targets_unavailable" }, { status: 503 });
  const hostedTarget = hostingLookup.row;
  if (hostedTarget && hostedTarget.serverStatus !== "active") return NextResponse.json({ ok: false, error: "hosting_server_not_connected", message: "This environment's hosting server has no connected agent. Install the agent on the server, or reconnect it, before deploying." }, { status: 409 });
  // Otherwise a V19 Runner target runs the repository's own .v19/deploy.json on a workspace server.
  const runnerLookup = imageTarget || workflowTarget || hostedTarget ? { ok: true as const, row: null } : await runnerTargetFor(organizationId, environmentId, repositoryFullName).then((row) => ({ ok: true as const, row }), () => ({ ok: false as const }));
  if (!runnerLookup.ok) return NextResponse.json({ ok: false, error: "runner_targets_unavailable" }, { status: 503 });
  const runnerTarget = runnerLookup.row;
  if (runnerTarget && !runnerTarget.serverReady) return NextResponse.json({ ok: false, error: "runner_server_not_ready", message: `${runnerServersNotReadyMessage(runnerTarget.notReady)} Nothing was deployed.` }, { status: 409 });
  const defaultTarget = imageTarget || workflowTarget || hostedTarget || runnerTarget ? null : await prisma.deploymentTarget.findUnique({ where: { environmentId } });
  if (!imageTarget && !workflowTarget && !hostedTarget && !runnerTarget && (!defaultTarget || defaultTarget.organizationId !== organizationId)) {
    return NextResponse.json({ ok: false, error: "deployment_target_not_configured" }, { status: 409 });
  }
  const target = defaultTarget;

  // Say the common cause plainly: without an active GitHub App installation nothing can be dispatched.
  const installation = await prisma.gitHubInstallation.findFirst({ where: { organizationId, status: "active", revokedAt: null, suspendedAt: null }, select: { id: true } }).catch(() => null);
  if (!installation) {
    return NextResponse.json({ ok: false, error: "github_not_connected", message: "Connect the V19 GitHub App to this workspace before deploying." }, { status: 409 });
  }

  // Emergency deployment policy bypass does not bypass Governance enrollment.
  const beforeWrite = writeGuard(emergencyBypass ? "production_bypass_dispatch" : "deployment_dispatch");
  try { await beforeWrite(); }
  catch {
    return NextResponse.json({ ok: false, error: "governance_execution_coverage_unavailable" }, { status: 409 });
  }

  const tokenResult = await beforeWrite.resolveToken(repo);
  if (!tokenResult.ok) {
    return NextResponse.json({ ok: false, error: tokenResult.error }, { status: 409 });
  }

  // Restarts can't prove which bytes run, so only image deploys can promote a verified artifact.
  if (promotedFromExecutionId && !imageTarget && !workflowTarget && !hostedTarget) return NextResponse.json({ ok: false, error: "branch_policy_promotion_artifact_unverified" }, { status: 409 });
  // Promoting means "the same release that succeeded there": never from a failed or unrelated deployment.
  let promotionSource: { sourceCommitSha: string | null; artifactDigest: string | null } | null = null;
  if (promotedFromExecutionId) {
    const source = await Promise.resolve().then(() => prisma.deploymentExecution.findFirst({ where: { id: promotedFromExecutionId, organizationId: String(session.organizationId) }, select: { status: true, conclusion: true, repositoryFullName: true, sourceCommitSha: true, artifactDigest: true } })).catch(() => undefined);
    if (source === undefined) return NextResponse.json({ ok: false, error: "deployments_unavailable" }, { status: 503 });
    if (!source) return NextResponse.json({ ok: false, error: "branch_policy_promotion_execution_not_found" }, { status: 409 });
    if (source.status !== "completed" || source.conclusion !== "success") return NextResponse.json({ ok: false, error: "branch_policy_promotion_not_successful" }, { status: 409 });
    if (source.repositoryFullName.toLowerCase() !== repositoryFullName.toLowerCase()) return NextResponse.json({ ok: false, error: "branch_policy_promotion_execution_not_found" }, { status: 409 });
    promotionSource = { sourceCommitSha: source.sourceCommitSha ?? null, artifactDigest: source.artifactDigest ?? null };
  }

  // Image deploys: the digest comes from the build-once check result CI reported for this commit.
  let artifactDigest: string | null = null;
  let artifactSigned = false;
  let digestCommit: string | null = null;
  if (imageTarget) {
    const reference = await resolveGitReference({ owner: repo.owner, repo: repo.repo, ref: sourceRef, kind: sourceKind, installationToken: tokenResult.token });
    if (!reference.ok) return NextResponse.json({ ok: false, error: reference.error }, { status: 409 });
    digestCommit = reference.data.commitSha;
    const digest = await buildOnceDigestFor(organizationId, digestCommit);
    if (!digest.ok) return digest.error === "artifact_digest_unavailable" ? NextResponse.json({ ok: false, error: digest.error, commitSha: digestCommit }, { status: 503 }) : gateRefusal(organizationId, environmentId, repositoryFullName, { error: digest.error, commitSha: digestCommit }, 409, String(session.userId));
    artifactDigest = digest.digest; artifactSigned = digest.signed;
    if (!pinnedImage(imageTarget.imageRepository, artifactDigest)) return NextResponse.json({ ok: false, error: "artifact_digest_required", commitSha: digestCommit }, { status: 409 });
    const workflow = await verifyImageWorkflowAtCommit({ owner: repo.owner, repo: repo.repo, commitSha: digestCommit, installationToken: tokenResult.token });
    if (!workflow.ok) return NextResponse.json({ ok: false, error: workflow.error }, { status: workflow.error === "image_workflow_unavailable" ? 503 : 409 });
  } else if (workflowTarget) {
    // The customer's workflow must exist at the commit being deployed. When CI reported a build-once
    // digest it is passed on, and promotion then requires that same digest.
    const reference = await resolveGitReference({ owner: repo.owner, repo: repo.repo, ref: sourceRef, kind: sourceKind, installationToken: tokenResult.token });
    if (!reference.ok) return NextResponse.json({ ok: false, error: reference.error }, { status: 409 });
    digestCommit = reference.data.commitSha;
    const present = await workflowFileAtCommit({ owner: repo.owner, repo: repo.repo, commitSha: digestCommit, workflowFile: workflowTarget.workflowFile, installationToken: tokenResult.token });
    if (present !== "present") return NextResponse.json({ ok: false, error: present === "missing" ? "workflow_file_missing" : "workflow_file_unavailable", workflowFile: workflowTarget.workflowFile }, { status: present === "missing" ? 409 : 503 });
    const digest = await buildOnceDigestFor(organizationId, digestCommit);
    if (digest.ok) { artifactDigest = digest.digest; artifactSigned = digest.signed; }
    else if (digest.error === "artifact_digest_unavailable") return NextResponse.json({ ok: false, error: digest.error, commitSha: digestCommit }, { status: 503 });
    else if (digest.error !== "artifact_digest_required") return gateRefusal(organizationId, environmentId, repositoryFullName, { error: digest.error, commitSha: digestCommit }, 409, String(session.userId));
  } else if (hostedTarget && hostedTarget.buildMode === "dockerfile") {
    // The hosting server builds this exact commit from the repository's Dockerfile, once: when the same commit
    // was already built and ran healthy on that server (a promotion or redeploy), its image is reused as is.
    const reference = await resolveGitReference({ owner: repo.owner, repo: repo.repo, ref: sourceRef, kind: sourceKind, installationToken: tokenResult.token });
    if (!reference.ok) return NextResponse.json({ ok: false, error: reference.error }, { status: 409 });
    digestCommit = reference.data.commitSha;
    const reuse = await reusableBuiltImage(organizationId, hostedTarget.serverId, digestCommit).catch(() => undefined);
    if (reuse === undefined) return NextResponse.json({ ok: false, error: "hosting_unavailable" }, { status: 503 });
    artifactDigest = reuse;
  } else if (hostedTarget) {
    // Hosted deploys always run pinned bytes: the build-once digest CI reported for this commit.
    const reference = await resolveGitReference({ owner: repo.owner, repo: repo.repo, ref: sourceRef, kind: sourceKind, installationToken: tokenResult.token });
    if (!reference.ok) return NextResponse.json({ ok: false, error: reference.error }, { status: 409 });
    digestCommit = reference.data.commitSha;
    const digest = await buildOnceDigestFor(organizationId, digestCommit);
    if (!digest.ok) return digest.error === "artifact_digest_unavailable" ? NextResponse.json({ ok: false, error: digest.error, commitSha: digestCommit }, { status: 503 }) : gateRefusal(organizationId, environmentId, repositoryFullName, { error: digest.error, commitSha: digestCommit }, 409, String(session.userId));
    artifactDigest = digest.digest; artifactSigned = digest.signed;
    if (!pinnedImage(hostedTarget.imageRepository, artifactDigest)) return NextResponse.json({ ok: false, error: "artifact_digest_required", commitSha: digestCommit }, { status: 409 });
  }

  // Promoting means the same commit (and, when both recorded one, the same digest) that succeeded
  // there, whether or not the target environment's policy requires promotion: if the ref has moved
  // on since, nothing newer slips through under the earlier deployment's name.
  if (promotionSource) {
    if (!promotionSource.sourceCommitSha || promotionSource.sourceCommitSha !== digestCommit) return NextResponse.json({ ok: false, error: "branch_policy_promotion_commit_mismatch", commitSha: digestCommit }, { status: 409 });
    if (promotionSource.artifactDigest && artifactDigest && promotionSource.artifactDigest !== artifactDigest) return NextResponse.json({ ok: false, error: "branch_policy_promotion_digest_mismatch", commitSha: digestCommit }, { status: 409 });
  }

  if (emergencyBypass) {
    const promotion = await checkLegacyEcsPromotionRequirement(prisma as unknown as DeploymentPolicyRepo, {organizationId,environmentId,owner:repo.owner,repo:repo.repo,sourceRefs:[sourceRef]});
    if (!promotion.ok) return NextResponse.json({ok:false,error:promotion.error}, {status:409});
  }

  const policy = emergencyBypass
    ? await resolveGitReference({
        owner: repo.owner,
        repo: repo.repo,
        ref: sourceRef,
        kind: sourceKind,
        installationToken: tokenResult.token,
      }).then((reference) => reference.ok
        ? { ok: true as const, policyId: null, sourceCommitSha: reference.data.commitSha, pullRequestUrl: null }
        : { ok: false as const, error: reference.error })
    : await evaluateDeploymentPolicy(prisma as unknown as DeploymentPolicyRepo, {
      // Digest-pinned deploys (image targets, or workflow targets with a build-once digest) can promote
      // a verified artifact; anything else can't prove which bytes run.
      requestedCapability: imageTarget || hostedTarget || (workflowTarget && artifactDigest) ? "ecs_image_deploy" : "legacy_ecs_restart",
        ...(artifactDigest ? { artifactDigest } : {}),
        organizationId,
        environmentId,
        owner: repo.owner,
        repo: repo.repo,
        sourceRef,
        sourceKind,
        ...(pullRequestNumber !== undefined ? { pullRequestNumber } : {}),
        ...(promotedFromExecutionId ? { promotedFromExecutionId } : {}),
        ...(environment.tier === "prod" ? { requiredControlSet: "production" as const } : {}),
        installationToken: tokenResult.token,
      });
  // Policy refusals (signed commits, PRs, tests, promotion) are audited and announced like other gates.
  if (!policy.ok) {
    return gateRefusal(organizationId, environmentId, repositoryFullName, { error: policy.error, policyId: policy.policyId ?? null, ...("message" in policy && policy.message ? { message: policy.message } : {}) }, 409, String(session.userId));
  }
  // The branch can't have moved between finding the digest and checking policy.
  if (digestCommit && policy.sourceCommitSha !== digestCommit) return NextResponse.json({ ok: false, error: "source_ref_moved" }, { status: 409 });
  // A blocked release never deploys, not even on an emergency bypass.
  const block = await blockedReleaseFor(organizationId, repositoryFullName, policy.sourceCommitSha);
  if (block === undefined) return NextResponse.json({ ok: false, error: "blocked_releases_unavailable" }, { status: 503 });
  if (block) return gateRefusal(organizationId, environmentId, repositoryFullName, blockedReleaseRefusal(policy.sourceCommitSha, block), 409, String(session.userId));
  // The environment's default target runs V19's ECS deploy workflow. Say plainly when the repository
  // doesn't have it at this commit, before a place in line or a reservation, so Deploy can offer to
  // point the environment at a workflow the repository does have (GitHub's own 404 says much less).
  if (!imageTarget && !workflowTarget && !hostedTarget) {
    const present = await workflowFileAtCommit({ owner: repo.owner, repo: repo.repo, commitSha: policy.sourceCommitSha, workflowFile: AWS_ECS_DEPLOY_WORKFLOW_FILENAME, installationToken: tokenResult.token });
    if (present === "missing") return NextResponse.json({ ok: false, error: "ecs_workflow_missing", workflowFile: AWS_ECS_DEPLOY_WORKFLOW_FILENAME }, { status: 409 });
  }

  // Production guard (guard:strict): the release is watched, proven below production for the soak time, production
  // is not already on fire (a stated fix may go out) and someone is on call. Anything unreadable holds the deploy.
  // An audited emergency bypass skips it, as it skips the other gates; rollbacks never pass through here.
  const guardPolicy = !emergencyBypass && environment.tier === "prod" ? guardPolicyFor(environment.tags, environment.tier) : null;
  if (guardPolicy) {
    const guardFixReason = typeof body?.guardFixReason === "string" ? body.guardFixReason.trim().slice(0, 500) : "";
    const report = await guardReport(environment, { repositoryFullName, commitSha: policy.sourceCommitSha }).catch(() => null);
    const decision = guardGateDecision(report, guardFixReason);
    // What the guard saw is kept with the commit, so the release evidence pack can show it (round 6).
    const evidence = guardEvidence(report, guardPolicy.soakMinutes, policy.sourceCommitSha);
    if (!decision.ok) return gateRefusal(organizationId, environmentId, repositoryFullName, { error: decision.error, message: decision.message, guardRules: decision.rules }, decision.error === "guard_unavailable" ? 503 : 409, String(session.userId), { ...evidence });
    try { await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind: "guard.release_checked", subjectKind: "environment", subjectId: environmentId, summary: guardCheckedSummary(environment.slug, repositoryFullName, policy.sourceCommitSha, decision.fixForward), actorUserId: String(session.userId), detailJson: { ...evidence, repositoryFullName, decision: decision.fixForward ? "fix_forward" : "clear", ...(decision.fixForward ? { reason: guardFixReason } : {}) } }); } catch { /* best-effort */ }
    if (decision.fixForward) {
      try { await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind: "guard.fix_forward", subjectKind: "environment", subjectId: environmentId, summary: `Fix forward into unhealthy ${environment.slug}: ${repositoryFullName}@${policy.sourceCommitSha.slice(0, 12)}. Reason: ${guardFixReason}`, actorUserId: String(session.userId), detailJson: { repositoryFullName, commitSha: policy.sourceCommitSha, reason: guardFixReason } }); } catch { /* best-effort */ }
    }
  }

  // Blocking deployment checks for earlier stages must have passed in CI for this exact commit.
  // An audited emergency bypass skips them, as it skips branch policy.
  let usableApproval: { id: string; approverUserIds: string[] } | null = null;
  // The change ticket this deploy is made under: only one the environment's rule checked is recorded.
  let acceptedTicket: string | null = null;
  let riskAssessment: DeployRiskAssessment | null = null;
  if (!emergencyBypass) {
    // Ring N also waits for a successful deployment of this commit in ring N-1 (environment tags).
    const gates = await commitGates(prisma as unknown as DeploymentCheckGateRepo & RingGateRepo, { organizationId, environmentId, repositoryFullName, commitSha: policy.sourceCommitSha, now: new Date() });
    if (!gates.ok) {
      if (gates.error === "deployment_checks_unavailable" || gates.error === "ring_gate_unavailable") return NextResponse.json(gates, { status: 503 });
      return gateRefusal(organizationId, environmentId, repositoryFullName, gates, 409, String(session.userId));
    }
    // Leaked credentials: with secret-scan-gate:on, open GitHub secret-scanning alerts block the deploy.
    if (secretScanGateEnabled(environment.tags)) {
      const secrets = decideSecretScanGate(repositoryFullName, await getOpenSecretScanningAlerts({ owner: repo.owner, repo: repo.repo, installationToken: tokenResult.token }).catch(() => ({ ok: false as const, error: "github_unavailable" })));
      if (!secrets.ok) {
        if (secrets.error === "secret_scanning_unavailable") return NextResponse.json(secrets, { status: 503 });
        return gateRefusal(organizationId, environmentId, repositoryFullName, secrets, 409, String(session.userId));
      }
    }
    // Repository hardening: with repo-hardening:on, the deployed branch must require review and refuse
    // force pushes, Actions must not allow every action, and push protection must be on.
    if (repoHardeningEnabled(environment.tags)) {
      const facts = await getRepositoryHardeningFacts({ owner: repo.owner, repo: repo.repo, branch: sourceKind === "branch" ? sourceRef : null, installationToken: tokenResult.token }).catch(() => ({ ok: false as const, error: "github_unavailable" }));
      if (!facts.ok) {
        if (facts.error.startsWith("github_403")) return gateRefusal(organizationId, environmentId, repositoryFullName, { error: "repository_hardening_permission_missing", message: "V19's GitHub App needs read access to repository administration to check branch protection. Approve the permission for the installation in GitHub, then deploy." }, 409, String(session.userId));
        return NextResponse.json({ ok: false, error: "repository_hardening_unavailable" }, { status: 503 });
      }
      const hardening = decideRepoHardeningGate(repositoryFullName, facts.data);
      if (!hardening.ok) return gateRefusal(organizationId, environmentId, repositoryFullName, hardening, 409, String(session.userId));
    }
    // Certificates: with cert-gate:on, no deploy while an environment certificate is expired or expires
    // within a week (a deploy onto an expiring certificate is an outage waiting to happen).
    if (certGateEnabled(environment.tags)) {
      const certs = await prisma.certificate.findMany({ where: { organizationId, environment: environment.slug, archivedAt: null }, select: { name: true, notAfter: true } }).catch(() => undefined);
      if (certs === undefined) return NextResponse.json({ ok: false, error: "certificates_unavailable" }, { status: 503 });
      const certGate = decideCertificateGate(environment.slug, certs, new Date());
      if (!certGate.ok) return gateRefusal(organizationId, environmentId, repositoryFullName, certGate, 409, String(session.userId));
    }
    // Change management: when the environment requires one, an approved Jira or ServiceNow ticket
    // recorded by the customer's ITSM automation, covering this environment and commit.
    const ticket = await changeTicketGate({ organizationId, changeTicketRule: environment.changeTicketRule, environmentSlug: environment.slug, ticketKey: changeTicket, commitSha: policy.sourceCommitSha, now: new Date(), actorUserId: String(session.userId), environmentId });
    if (!ticket.ok) {
      if (ticket.error === "change_tickets_unavailable") return NextResponse.json({ ok: false, error: ticket.error }, { status: 503 });
      return gateRefusal(organizationId, environmentId, repositoryFullName, { ...ticket }, 409, String(session.userId));
    }
    acceptedTicket = ticket.ticketKey;
    // The environment's approval rule, raised by deploy risk when the environment enforces it
    // (risk-gate:on): an approved request for exactly this commit is required.
    const approvalRule = await deployApprovalsRequired(organizationId, environment, new Date()).catch(() => ({ required: -1, assessment: null }));
    riskAssessment = approvalRule.assessment;
    const requiredApprovals = approvalRule.required;
    if (requiredApprovals < 0) return NextResponse.json({ ok: false, error: "deploy_approvals_unavailable" }, { status: 503 });
    if (requiredApprovals > 0) {
      usableApproval = await findUsableApproval({ organizationId, environmentId, repositoryFullName, commitSha: policy.sourceCommitSha, now: new Date(), deployerUserId: String(session.userId), requiredApprovals }).catch(() => null);
      if (!usableApproval) {
        return gateRefusal(organizationId, environmentId, repositoryFullName, { error: "deploy_approval_required", requiredApprovals, commitSha: policy.sourceCommitSha, ...(riskAssessment && riskAssessment.riskApprovals >= requiredApprovals ? { risk: { level: riskAssessment.risk.level, reasons: riskAssessment.risk.reasons } } : {}) }, 409, String(session.userId));
      }
    }
    // Separation of duties (deploy rules "independent approver" and "AI agent changes"): nobody who wrote,
    // committed or opened the change may be the approval that lets it through; for the agent rule, only
    // when an AI coding agent worked on it. The rules need an approval rule to act on.
    const separationRules = { independentApprover: "requireIndependentApprover" in policy && policy.requireIndependentApprover === true, agentChanges: "requireHumanReviewForAgentChanges" in policy && policy.requireHumanReviewForAgentChanges === true };
    if (separationRules.independentApprover || separationRules.agentChanges) {
      const separation = await checkSeparation({ organizationId, environmentId, owner: repo.owner, repo: repo.repo, commitSha: policy.sourceCommitSha, rules: separationRules, approverUserIds: usableApproval?.approverUserIds ?? [], requiredApprovals, installationToken: tokenResult.token });
      const agents = separation.agents?.map((a) => a.vendor) ?? [];
      if (!separation.ok) {
        if (separation.error === "change_writers_unverifiable") return NextResponse.json({ ok: false, error: separation.error, message: separation.message }, { status: 503 });
        return gateRefusal(organizationId, environmentId, repositoryFullName, { error: separation.error, message: separation.message, ...(agents.length ? { agents } : {}), ...("conflicts" in separation ? { conflicts: separation.conflicts.map((c) => ({ userId: c.userId, roles: c.roles })) } : {}) }, 409, String(session.userId));
      }
      if (separation.agents?.length) {
        await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind: "release.agent_change_reviewed", subjectKind: "environment", subjectId: environmentId, summary: `AI coding agent change ${repositoryFullName}@${policy.sourceCommitSha.slice(0, 12)} cleared for deploy with ${"notRequired" in separation ? "no separate approval required" : "an approval from someone who didn't work on it"}: ${describeAgents(separation.agents)}`, actorUserId: String(session.userId), detailJson: { agents: separation.agents, approvalId: usableApproval?.id ?? null } }).catch(() => undefined);
      }
    }
  }

  // Two-person emergency bypass: a second owner or admin must have agreed to this exact commit within
  // the last hour (single-owner workspaces excepted, and recorded as such).
  let bypassApprovalId: string | null = null;
  let bypassSoleAdmin = false;
  if (emergencyBypass) {
    const agreement = await bypassAgreement({ organizationId, environmentId, repositoryFullName, commitSha: policy.sourceCommitSha, deployerUserId: String(session.userId), now: new Date() }).catch(() => null);
    if (!agreement) return NextResponse.json({ ok: false, error: "deploy_approvals_unavailable" }, { status: 503 });
    if (!agreement.ok) return NextResponse.json({ ok: false, error: agreement.error, commitSha: policy.sourceCommitSha }, { status: 409 });
    bypassApprovalId = agreement.approvalId;
    bypassSoleAdmin = agreement.soleAdmin;
  }

  if (emergencyBypass) {
    const bypassRecorded = await appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId,
      kind: "release.production_bypass_authorized",
      subjectKind: "environment",
      subjectId: environmentId,
      summary: `Authorized emergency production bypass for ${repositoryFullName}@${sourceRef} (${policy.sourceCommitSha})${bypassSoleAdmin ? " by the workspace's only owner or admin" : bypassApprovalId ? ` with a second owner or admin's agreement (${bypassApprovalId})` : ""}. Reason: ${bypassReason}`,
      actorUserId: String(session.userId),
    });
    if (!bypassRecorded) {
      return NextResponse.json({ ok: false, error: "production_bypass_audit_unavailable" }, { status: 503 });
    }
  }

  // A runner deploy runs the repository's own .v19/deploy.json, read at the exact approved commit before anything
  // is reserved: a missing or invalid file refuses the deploy and leaves nothing to release.
  let runnerProcess: CiPipeline | null = null;
  const processRelease = opts.processRelease ?? null;
  if (processRelease) {
    if (!runnerTarget) return NextResponse.json({ ok: false, error: "deploy_process_needs_runner_target", message: "A deploy process release runs on a V19 Runner: set one for this repository and environment in Settings → Environments." }, { status: 409 });
    if (policy.sourceCommitSha !== processRelease.commitSha) return NextResponse.json({ ok: false, error: "release_commit_moved", message: `${sourceRef} now points at ${policy.sourceCommitSha.slice(0, 12)}, not the commit release ${processRelease.releaseVersion} pinned (${processRelease.commitSha.slice(0, 12)}). Create a new release.` }, { status: 409 });
    runnerProcess = processRelease.runnerPipeline;
  } else if (runnerTarget) {
    const process = await readDeployProcessAt(tokenResult.token, repo.owner, repo.repo, policy.sourceCommitSha).catch(() => ({ ok: false as const, error: "deploy_process_unreadable" as const }));
    if (!process.ok) return NextResponse.json({ ok: false, error: process.error.startsWith("deploy_process_invalid") ? "deploy_process_invalid" : process.error, message: deployProcessMessage(process.error) }, { status: process.error === "deploy_process_unreadable" ? 502 : 409 });
    const mismatch = rolloutPlatformMismatch(process.pipeline.os ?? "linux", runnerTarget.servers);
    if (mismatch) return NextResponse.json({ ok: false, error: "runner_platform_mismatch", message: mismatch }, { status: 409 });
    runnerProcess = process.pipeline;
  }

  // workflow-variables:on hands the environment's resolved variables to the workflow as one JSON input,
  // v19_variables. Resolved before reserving, so a failure leaves nothing to release.
  let workflowVariables: { resolved: ResolvedVariable[]; json: string } | null = null;
  // Hosted apps always receive the environment's plain variables as their container settings.
  if ((workflowTarget && workflowVariablesEnabled(environment.tags)) || hostedTarget || runnerTarget) {
    const resolved = await resolveDeploymentVariables(prisma as unknown as ConfigSnapshotRepo, { organizationId, environmentId }).catch(() => null);
    if (!resolved) return NextResponse.json({ ok: false, error: "workflow_variables_unavailable" }, { status: 503 });
    const json = encodeWorkflowVariables(resolved);
    if (json === null) return NextResponse.json({ ok: false, error: "workflow_variables_too_large", message: "This environment's variables are too large to pass to the workflow (over 60,000 characters)." }, { status: 409 });
    workflowVariables = { resolved, json };
  }

  // Deploy lane: with one-at-a-time on for this environment, wait for the deploy already running (and
  // anyone ahead in line) instead of deploying over it. Last gate before dispatch, so a refusal above
  // never takes a place in line.
  const lane = await enterLaneForV19Deploy({ organizationId, environmentId, userId: String(session.userId), repositoryFullName, ref: sourceRef, commitSha: policy.sourceCommitSha });
  // Waiting in line is not a gate refusal: the place in line is the record (Deployments → Who's deploying).
  if (!lane.ok) return NextResponse.json(lane.body, { status: lane.status });
  const laneClaimId = lane.claimId;

  const reservationRepo = prisma as unknown as DeploymentReservationRepo;
  const reservation = await reserveDeploymentDispatch(reservationRepo, {
    organizationId,
    idempotencyKey,
    environmentId,
    repositoryFullName,
    sourceRef,
    sourceKind,
    sourceCommitSha: policy.sourceCommitSha,
    branchPolicyId: policy.policyId,
    promotedFromExecutionId: promotedFromExecutionId ?? null,
    pullRequestUrl: policy.pullRequestUrl,
    source: session.via === "api_key" ? "api" : session.via === "cockpit" ? "dashboard" : "desktop",
    triggeredByUserId: String(session.userId),
  });
  if (!reservation.ok) {
    await abandonLaneClaim(organizationId, environmentId, laneClaimId);
    const status = reservation.error === "deployment_already_in_progress" || reservation.error === "idempotency_key_conflict" ? 409 : 503;
    return NextResponse.json({ ok: false, error: reservation.error, quota: reservation }, { status });
  }
  if (reservation.reused) {
    await abandonLaneClaim(organizationId, environmentId, laneClaimId);
    return NextResponse.json({
      ok: true,
      data: {
        dispatched: true,
          evidence: imageTarget ? deploymentEvidence("image_deploy", artifactDigest, artifactSigned) : workflowTarget ? deploymentEvidence("workflow_deploy", artifactDigest, artifactSigned) : hostedTarget ? deploymentEvidence("hosted_deploy", artifactDigest, artifactSigned) : runnerTarget ? deploymentEvidence("runner_deploy") : deploymentEvidence("service_restart"),
        execution: serializeDeploymentExecution(reservation.reservation),
        trackingAvailable: Boolean(reservation.reservation.workflowRunId),
        policyId: reservation.reservation.branchPolicyId,
        sourceRef: reservation.reservation.sourceRef,
        sourceKind: reservation.reservation.sourceKind,
        governanceMode: emergencyBypass ? "emergency_bypass" : "policy_enforced",
        replayed: true,
      },
    });
  }

  await attachLaneExecution(laneClaimId, reservation.reservation.id);
  // Claim the approval before dispatch so two deploys can't spend the same one.
  if (usableApproval && !(await markApprovalUsed(usableApproval.id, reservation.reservation.id).catch(() => false))) {
    await releaseDeploymentDispatch(reservationRepo, organizationId, reservation.reservation.id);
    await abandonLaneClaim(organizationId, environmentId, laneClaimId);
    return NextResponse.json({ ok: false, error: "deploy_approval_already_used" }, { status: 409 });
  }
  if (bypassApprovalId && !(await markApprovalUsed(bypassApprovalId, reservation.reservation.id).catch(() => false))) {
    await releaseDeploymentDispatch(reservationRepo, organizationId, reservation.reservation.id);
    await abandonLaneClaim(organizationId, environmentId, laneClaimId);
    return NextResponse.json({ ok: false, error: "deploy_approval_already_used" }, { status: 409 });
  }

  if (acceptedTicket) await prisma.deploymentExecution.updateMany({ where: { id: reservation.reservation.id, organizationId }, data: { changeTicket: acceptedTicket } }).catch(() => undefined);
  // The link to the release request is the record of which deploy carried it out: without it, don't dispatch.
  if (releaseRequestId) {
    const linked = await prisma.deploymentExecution.updateMany({ where: { id: reservation.reservation.id, organizationId }, data: { releaseRequestId } }).then((r) => r.count === 1).catch(() => false);
    if (!linked) {
      await releaseDeploymentDispatch(reservationRepo, organizationId, reservation.reservation.id);
      await abandonLaneClaim(organizationId, environmentId, laneClaimId);
      return NextResponse.json({ ok: false, error: "release_requests_unavailable" }, { status: 503 });
    }
  }
  // Evidence only: which configuration this environment resolved to at dispatch (exactly what the workflow
  // received, when it receives variables). Never blocks the deployment.
  await recordDeploymentConfigSnapshot(prisma as unknown as ConfigSnapshotRepo, { organizationId, environmentId, executionId: reservation.reservation.id, ...(workflowVariables ? { resolved: workflowVariables.resolved } : {}) });

  if (hostedTarget && (artifactDigest || hostedTarget.buildMode === "dockerfile")) {
    // Gates passed and the deploy is reserved: hand the exact image (or the exact commit to build) to the hosting server's agent.
    const started = await startHostedRollout({
      organizationId, executionId: reservation.reservation.id, target: hostedTarget,
      image: hostedTarget.buildMode === "dockerfile" ? (artifactDigest ?? "") : pinnedImage(hostedTarget.imageRepository, artifactDigest!)!, digest: artifactDigest, commitSha: policy.sourceCommitSha,
      config: workflowVariables ? workflowVariables.resolved.map((v) => [v.key, v.value] as [string, string]) : null,
      branch: sourceKind === "branch" ? sourceRef : null, triggeredByUserId: String(session.userId),
    });
    if (!started) {
      await releaseDeploymentDispatch(reservationRepo, organizationId, reservation.reservation.id);
      await abandonLaneClaim(organizationId, environmentId, laneClaimId);
      if (usableApproval) await releaseApprovalClaim(usableApproval.id, reservation.reservation.id).catch(() => undefined);
      if (bypassApprovalId) await releaseApprovalClaim(bypassApprovalId, reservation.reservation.id).catch(() => undefined);
      return NextResponse.json({ ok: false, error: "hosting_unavailable" }, { status: 503 });
    }
    try {
      await appendAuditEvent(prisma as unknown as AuditEventRepo, {
        organizationId, kind: "release.deploy_triggered", subjectKind: "environment", subjectId: environmentId,
        summary: `Sent ${repositoryFullName}@${sourceRef} (${artifactDigest ?? `commit ${policy.sourceCommitSha.slice(0, 12)}, built on the server`}) to hosting slot ${hostedTarget.slot} for ${environment.slug} from ${viaLabel(session)}${policy.policyId ? ` under branch policy ${policy.policyId}` : ""}${releaseRequestId ? `. Carries out release request ${releaseRequestId}` : ""}${deploySlotId ? ". In the deployer's booked slot" : ""}`,
        actorUserId: String(session.userId),
        ...(deploySlotId ? { detailJson: { deploySlotId } } : {}),
      });
    } catch { /* best-effort */ }
    if (emergencyBypass) {
      try {
        await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind: "release.production_bypass_used", subjectKind: "environment", subjectId: environmentId, summary: `Emergency production bypass for ${repositoryFullName}@${sourceRef} (${policy.sourceCommitSha}). Reason: ${bypassReason}`, actorUserId: String(session.userId) });
      } catch { /* best-effort */ }
    }
    let hostedExecution = null;
    try { hostedExecution = serializeDeploymentExecution({ ...reservation.reservation, status: "queued", updatedAt: new Date() }); } catch { /* recorded; shown on the next read */ }
    return NextResponse.json({
      ok: true,
      data: {
        dispatched: true,
        evidence: deploymentEvidence("hosted_deploy", artifactDigest, artifactSigned),
        execution: hostedExecution,
        trackingAvailable: true,
        policyId: policy.policyId,
        sourceRef,
        sourceKind,
        governanceMode: emergencyBypass ? "emergency_bypass" : "policy_enforced",
      },
    });
  }

  if (runnerTarget && runnerProcess) {
    // Gates passed and the deploy is reserved: hand the exact commit and its deploy steps to the server's V19 Runner.
    const built = deployPipeline(runnerProcess, workflowVariables ? workflowVariables.resolved.map((v) => [v.key, v.value] as const) : [], { environmentSlug: environment.slug, commitSha: policy.sourceCommitSha, executionId: reservation.reservation.id, repositoryFullName });
    const jobId = await startRunnerDeploy({
      organizationId, executionId: reservation.reservation.id, target: runnerTarget, owner: repo.owner, name: repo.repo, commitSha: policy.sourceCommitSha,
      pipeline: built.pipeline, skippedVariables: built.skipped, triggeredByUserId: String(session.userId),
    });
    if (!jobId) {
      await releaseDeploymentDispatch(reservationRepo, organizationId, reservation.reservation.id);
      await abandonLaneClaim(organizationId, environmentId, laneClaimId);
      if (usableApproval) await releaseApprovalClaim(usableApproval.id, reservation.reservation.id).catch(() => undefined);
      if (bypassApprovalId) await releaseApprovalClaim(bypassApprovalId, reservation.reservation.id).catch(() => undefined);
      return NextResponse.json({ ok: false, error: "runner_deploys_unavailable" }, { status: 503 });
    }
    try {
      await appendAuditEvent(prisma as unknown as AuditEventRepo, {
        organizationId, kind: "release.deploy_triggered", subjectKind: "environment", subjectId: environmentId,
        summary: `Sent ${repositoryFullName}@${sourceRef} (commit ${policy.sourceCommitSha.slice(0, 12)}, ${built.pipeline.steps.length} step${built.pipeline.steps.length === 1 ? "" : "s"} from ${processRelease ? `deploy process release ${processRelease.releaseVersion}${processRelease.segment ? `, part ${processRelease.segment + 1}` : ""}` : DEPLOY_PROCESS_PATH}) to the V19 Runner on ${runnerTarget.serverName}${runnerTarget.servers.length > 1 ? ` (${runnerTarget.rolloutLabel.charAt(0).toLowerCase()}${runnerTarget.rolloutLabel.slice(1)})` : ""} for ${environment.slug} from ${viaLabel(session)}${policy.policyId ? ` under branch policy ${policy.policyId}` : ""}${built.skipped.length ? `. Variables left out (not valid environment names): ${built.skipped.slice(0, 10).join(", ")}` : ""}${releaseRequestId ? `. Carries out release request ${releaseRequestId}` : ""}${deploySlotId ? ". In the deployer's booked slot" : ""}`,
        actorUserId: String(session.userId),
        detailJson: { runnerJobId: jobId, serverId: runnerTarget.serverId, serverIds: runnerTarget.servers.map((server) => server.id), rolloutWindow: runnerTarget.rolloutWindow, ...(processRelease ? { processRelease: { releaseId: processRelease.releaseId, segment: processRelease.segment } } : {}), steps: built.pipeline.steps.map((step) => step.name), image: built.pipeline.image, ...(deploySlotId ? { deploySlotId } : {}) },
      });
    } catch { /* best-effort */ }
    if (emergencyBypass) {
      try {
        await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind: "release.production_bypass_used", subjectKind: "environment", subjectId: environmentId, summary: `Emergency production bypass for ${repositoryFullName}@${sourceRef} (${policy.sourceCommitSha}). Reason: ${bypassReason}`, actorUserId: String(session.userId) });
      } catch { /* best-effort */ }
    }
    let runnerExecution = null;
    try { runnerExecution = serializeDeploymentExecution({ ...reservation.reservation, status: "queued", updatedAt: new Date() }); } catch { /* recorded; shown on the next read */ }
    return NextResponse.json({
      ok: true,
      data: {
        dispatched: true,
        evidence: deploymentEvidence("runner_deploy"),
        execution: runnerExecution,
        trackingAvailable: true,
        runnerJobId: jobId,
        policyId: policy.policyId,
        sourceRef,
        sourceKind,
        governanceMode: emergencyBypass ? "emergency_bypass" : "policy_enforced",
      },
    });
  }

  const dispatchResult = await dispatchWorkflow({
    owner: repo.owner,
    repo: repo.repo,
    workflowFile: imageTarget ? AWS_ECS_IMAGE_DEPLOY_WORKFLOW_FILENAME : workflowTarget ? workflowTarget.workflowFile : AWS_ECS_DEPLOY_WORKFLOW_FILENAME,
    ref: sourceRef,
    inputs: workflowTarget ? {
      environment: environment.slug,
      commit: policy.sourceCommitSha,
      digest: artifactDigest ?? "",
      v19_execution: reservation.reservation.id,
      ...(workflowVariables ? { v19_variables: workflowVariables.json } : {}),
    } : imageTarget && artifactDigest ? {
      role_arn: imageTarget.roleArn,
      region: imageTarget.region,
      cluster: imageTarget.ecsCluster,
      service: imageTarget.ecsService,
      container: imageTarget.containerName,
      image: pinnedImage(imageTarget.imageRepository, artifactDigest) ?? "",
    } : {
      role_arn: target!.roleArn,
      region: target!.region,
      cluster: target!.ecsCluster,
      service: target!.ecsService,
    },
    installationToken: tokenResult.token,
    beforeWrite,
  });
  if (!dispatchResult.ok) {
    if (!isDefiniteWorkflowDispatchRejection(dispatchResult.error)) {
      return NextResponse.json({ ok: false, error: "deployment_outcome_unknown", hint: "The provider may have accepted this deployment. Its reservation is retained; review the external outcome before retrying." }, { status: 502 });
    }
    await releaseDeploymentDispatch(reservationRepo, organizationId, reservation.reservation.id);
    await abandonLaneClaim(organizationId, environmentId, laneClaimId);
    if (usableApproval) await releaseApprovalClaim(usableApproval.id, reservation.reservation.id).catch(() => undefined);
    if (bypassApprovalId) await releaseApprovalClaim(bypassApprovalId, reservation.reservation.id).catch(() => undefined);
    return NextResponse.json({ ok: false, error: "dispatch_failed", hint: dispatchResult.error, message: explainWorkflowDispatchFailure(dispatchResult.error, workflowTarget ? workflowTarget.workflowFile : imageTarget ? AWS_ECS_IMAGE_DEPLOY_WORKFLOW_FILENAME : AWS_ECS_DEPLOY_WORKFLOW_FILENAME) }, { status: 502 });
  }

  let execution = null;
  try {
    const settled = await settleDeploymentDispatch(reservationRepo, organizationId, reservation.reservation.id, {
      workflowRunId: dispatchResult.data.workflowRunId,
      workflowUrl: dispatchResult.data.htmlUrl,
    });
    if (settled) {
      execution = serializeDeploymentExecution({
        ...reservation.reservation,
        workflowRunId: dispatchResult.data.workflowRunId,
        workflowUrl: dispatchResult.data.htmlUrl,
        status: dispatchResult.data.workflowRunId ? "queued" : "tracking_unavailable",
        updatedAt: new Date(),
      });
    }
  } catch { /* the external dispatch happened; report tracking loss honestly */ }
  if ((imageTarget && artifactDigest) || workflowTarget) {
    await prisma.deploymentExecution.updateMany({ where: { id: reservation.reservation.id, organizationId }, data: { deployMode: imageTarget ? "image" : "workflow", artifactDigest } }).catch(() => undefined);
  }

  // Risk is shown and audited on every deployment, enforced or not.
  const assessedRisk = riskAssessment ?? await assessDeployRisk(organizationId, environment, new Date()).catch(() => null);
  // Shown only when every fact was read; a guess would mislead.
  const deployRisk = assessedRisk?.complete ? assessedRisk.risk : null;
  try {
    await appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId,
      kind: "release.deploy_triggered",
      subjectKind: "environment",
      subjectId: environmentId,
      summary: `Dispatched ${workflowTarget ? `.github/workflows/${workflowTarget.workflowFile}` : "AWS ECS deploy"} from ${viaLabel(session)} for ${repositoryFullName}@${sourceRef} → ${workflowTarget ? environment.slug : imageTarget ? `${imageTarget.ecsCluster}/${imageTarget.ecsService} (${imageTarget.region})` : `${target!.ecsCluster}/${target!.ecsService} (${target!.region})`}${policy.policyId ? ` under branch policy ${policy.policyId}` : ""}${execution ? " with live observation" : " without durable observation"}${stabilityAcknowledged ? `. Deployed during a stability warning. Reason: ${stabilityReason}` : ""}${deployRisk ? `. Risk ${deployRisk.level}${deployRisk.reasons.length ? ` (${deployRisk.reasons.join("; ")})` : ""}` : ""}${releaseRequestId ? `. Carries out release request ${releaseRequestId}` : ""}${deploySlotId ? ". In the deployer's booked slot" : ""}`,
      actorUserId: String(session.userId),
      ...(deployRisk || releaseRequestId || deploySlotId ? { detailJson: { ...(deployRisk ? { risk: { level: deployRisk.level, score: deployRisk.score, reasons: deployRisk.reasons } } : {}), ...(releaseRequestId ? { releaseRequestId } : {}), ...(deploySlotId ? { deploySlotId } : {}) } } : {}),
    });
  } catch { /* best-effort */ }

  if (emergencyBypass) {
    try {
      await appendAuditEvent(prisma as unknown as AuditEventRepo, {
        organizationId,
        kind: "release.production_bypass_used",
        subjectKind: "environment",
        subjectId: environmentId,
        summary: `Emergency production bypass for ${repositoryFullName}@${sourceRef} (${policy.sourceCommitSha}). Reason: ${bypassReason}`,
        actorUserId: String(session.userId),
      });
    } catch { /* the dispatch remains authoritative; audit persistence is separately monitored */ }
  }

  return NextResponse.json({
    ok: true,
    data: {
      dispatched: true,
          evidence: imageTarget ? deploymentEvidence("image_deploy", artifactDigest, artifactSigned) : workflowTarget ? deploymentEvidence("workflow_deploy", artifactDigest, artifactSigned) : deploymentEvidence("service_restart"),
      execution,
      trackingAvailable: Boolean(execution && dispatchResult.data.workflowRunId),
      policyId: policy.policyId,
      sourceRef,
      sourceKind,
      governanceMode: emergencyBypass ? "emergency_bypass" : "policy_enforced",
      ...(deployRisk ? { risk: { level: deployRisk.level, score: deployRisk.score, reasons: deployRisk.reasons } } : {}),
    },
  });
}
