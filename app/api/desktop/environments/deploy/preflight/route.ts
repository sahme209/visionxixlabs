import { changeTicketGate } from "@/lib/releaseops/changeTicketStore";
import { archivedTenantOf } from "@/lib/releaseops/archivedTenant";
import { parseChangeTicketRule } from "@/lib/releaseops/changeTickets";
import { readDatabaseChangeEvidence, type LastDeploymentRepo } from "@/lib/releaseops/databaseChangeEvidence";
import { deploymentEvidence } from "@/lib/releaseops/deploymentEvidence";
/**
 * Read-only deployment readiness check. It resolves the same tenant-scoped
 * GitHub token and runs the same live policy guard as the write route, but
 * never dispatches a workflow or creates a deployment record.
 */

import { deployWorkflowFit, verifyImageWorkflowAtCommit, workflowFileAtCommit } from "@/lib/releaseops/imageWorkflowVerification";
import { v19WorkflowInputs, workflowFitMessage } from "@/lib/releaseops/workflowDispatchFit";
import { AWS_ECS_DEPLOY_WORKFLOW_FILENAME } from "@/lib/releaseops/awsEcsDeployWorkflowTemplate";
import { workflowVariablesEnabled } from "@/lib/releaseops/deploymentConfigSnapshot";
import { observeDeploymentExecution } from "@/lib/releaseops/observeDeploymentExecution";
import { readDeployProcessAt, runnerTargetFor } from "@/lib/runnerDeploy/runnerDeployStore";
import { deployProcessMessage, runnerServersNotReadyMessage } from "@/lib/runnerDeploy/runnerDeployKernel";
import { rolloutPlatformMismatch } from "@/lib/runnerDeploy/windowsSteps";
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { prisma } from "@/lib/db";
import { parseRepositoryFullName, resolveTenantScopedToken } from "@/lib/connectors/github/resolveTenantScopedToken";
import { checkLegacyEcsPromotionRequirement, evaluateDeploymentPolicy, type DeploymentPolicyRepo } from "@/lib/releaseops/deploymentPolicyGuard";
import { resolveGitReference } from "@/lib/connectors/github/githubWriteClient";
import { buildOnceDigestFor, type BuildProvenance } from "@/lib/releaseops/buildOnceDigest";
import { readSbomChange } from "@/lib/supplyChain/sbomDiffStore";
import { changeWindowGate, commitGates, describeBlockedChecks } from "@/lib/releaseops/releaseGates";
import type { DeploymentCheckGateRepo } from "@/lib/releaseops/deploymentCheckGateStore";
import type { RingGateRepo } from "@/lib/releaseops/ringGate";
import { readStabilityWarning, type StabilityRepo } from "@/lib/releaseops/stabilityWarning";
import { approvalRequestStatus, bypassAgreement, findUsableApproval } from "@/lib/releaseops/deployApprovals";
import { checkSeparation, separationRequiredBeforeApproval } from "@/lib/releaseops/independentApprovalGate";
import { describeAgents } from "@/lib/releaseops/agentAuthorship";
import { assessDeployRisk, deployApprovalsRequired } from "@/lib/releaseops/deployRisk";
import { readErrorBudget } from "@/lib/slo/sloSampleStore";
import { guardGateDecision, guardPolicyFor, type GuardReport } from "@/lib/guard/guardKernel";
import { guardReport } from "@/lib/guard/guardServer";
import { decideVersionRule } from "@/lib/releaseops/versionRule";
import { readReleaseRequestId } from "@/lib/releaseops/releaseRequestLink";
import { checkReleaseRequestLink } from "@/lib/releaseops/releaseRequestLinkServer";
import { blockedReleaseFor, blockedReleaseRefusal } from "@/lib/releaseops/blockedReleases";
import { certGateEnabled, decideCertificateGate } from "@/lib/certificates/certificateInventory";
import { BYPASS_REASON_MIN_LENGTH } from "@/lib/releaseops/bypassReason";
import { decideSlotGate, slotGateEnabled } from "@/lib/deployCalendar/slotGate";
import { slotsNearNow } from "@/lib/deployCalendar/calendarStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: NextRequest): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, {
    requiredScope: "pipeline:read",
    route: "POST /api/desktop/environments/deploy/preflight",
    allowApiKey: false,
    requiredCapability: "deploy:execute",
  });
  if (!session) {
    // Signed in but without deploy rights (read-only, finance viewer, custom role): say so instead of a bare sign-in error.
    const signedIn = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "POST /api/desktop/environments/deploy/preflight", allowApiKey: false, recordHeartbeat: false });
    return signedIn ? NextResponse.json({ ok: false, error: "deploy_permission_required" }, { status: 403 }) : NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  }

  const body = (await request.json().catch(() => null)) as {
    repositoryFullName?: unknown;
    environmentId?: unknown;
    sourceRef?: unknown;
    sourceKind?: unknown;
    pullRequestNumber?: unknown;
    promotedFromExecutionId?: unknown;
    emergencyBypass?: unknown;
    bypassReason?: unknown;
    changeTicket?: unknown;
    releaseRequestId?: unknown;
  } | null;
  const repositoryFullName = typeof body?.repositoryFullName === "string" ? body.repositoryFullName.trim() : "";
  const environmentId = typeof body?.environmentId === "string" ? body.environmentId : "";
  // Same defaults as the deploy route, so a request that deploys also checks.
  const sourceRef = body?.sourceRef === undefined ? "main" : typeof body.sourceRef === "string" ? body.sourceRef.trim() : "";
  const sourceKind = body?.sourceKind === undefined ? "branch" : body.sourceKind === "branch" || body.sourceKind === "tag" ? body.sourceKind : null;
  const pullRequestNumber = typeof body?.pullRequestNumber === "number" ? body.pullRequestNumber : undefined;
  const promotedFromExecutionId = typeof body?.promotedFromExecutionId === "string" ? body.promotedFromExecutionId.trim() || undefined : undefined;
  // The deployment being promoted may have finished without anyone opening it: record its outcome first.
  if (promotedFromExecutionId) await observeDeploymentExecution({ organizationId: String(session.organizationId), id: promotedFromExecutionId, actorUserId: String(session.userId) }).catch(() => null);
  const emergencyBypass = body?.emergencyBypass === true;
  const bypassReason = typeof body?.bypassReason === "string" ? body.bypassReason.trim() : "";
  const changeTicket = typeof body?.changeTicket === "string" ? body.changeTicket.trim().slice(0, 40) || null : null;
  const releaseRequestId = readReleaseRequestId(body?.releaseRequestId);
  if (!repositoryFullName || !environmentId || !sourceRef || !sourceKind
    || (body?.pullRequestNumber !== undefined && (!Number.isInteger(pullRequestNumber) || (pullRequestNumber ?? 0) <= 0))) {
    return NextResponse.json({ ok: false, error: "invalid_payload" }, { status: 400 });
  }

  const parsed = parseRepositoryFullName(repositoryFullName);
  if (!parsed) return NextResponse.json({ ok: false, error: "invalid_repository_full_name" }, { status: 400 });
  const organizationId = String(session.organizationId);
  const [environment, target, serviceTarget] = await Promise.all([
    prisma.environment.findUnique({ where: { id: environmentId } }),
    prisma.deploymentTarget.findUnique({ where: { environmentId } }),
    Promise.resolve().then(() => prisma.serviceDeploymentTarget.findUnique({ where: { environmentId_repositoryFullName: { environmentId, repositoryFullName: repositoryFullName.toLowerCase() } } })).then((row) => ({ ok: true as const, row }), () => ({ ok: false as const })),
  ]);
  if (!serviceTarget.ok) return NextResponse.json({ ok: false, error: "service_targets_unavailable" }, { status: 503 });
  const imageTarget = serviceTarget.row && serviceTarget.row.organizationId === organizationId ? serviceTarget.row : null;
  const workflowLookup = imageTarget ? { ok: true as const, row: null } : await Promise.resolve().then(() => prisma.workflowDeploymentTarget.findUnique({ where: { environmentId_repositoryFullName: { environmentId, repositoryFullName: repositoryFullName.toLowerCase() } } })).then((row) => ({ ok: true as const, row }), () => ({ ok: false as const }));
  if (!workflowLookup.ok) return NextResponse.json({ ok: false, error: "workflow_targets_unavailable" }, { status: 503 });
  const workflowTarget = workflowLookup.row && workflowLookup.row.organizationId === organizationId ? workflowLookup.row : null;
  const runnerLookup = imageTarget || workflowTarget ? { ok: true as const, row: null } : await runnerTargetFor(organizationId, environmentId, repositoryFullName).then((row) => ({ ok: true as const, row }), () => ({ ok: false as const }));
  if (!runnerLookup.ok) return NextResponse.json({ ok: false, error: "runner_targets_unavailable" }, { status: 503 });
  const runnerTarget = runnerLookup.row;
  if (!environment || environment.organizationId !== organizationId) {
    return NextResponse.json({ ok: false, error: "environment_not_found" }, { status: 404 });
  }
  if (!imageTarget && !workflowTarget && !runnerTarget && (!target || target.organizationId !== organizationId)) {
    return NextResponse.json({ ok: false, error: "deployment_target_not_configured" }, { status: 409 });
  }
  if (runnerTarget && !runnerTarget.serverReady) return NextResponse.json({ ok: false, error: "runner_server_not_ready", message: runnerServersNotReadyMessage(runnerTarget.notReady) }, { status: 409 });
  const archived = await archivedTenantOf(organizationId, environment.tags).catch(() => undefined);
  if (archived === undefined) return NextResponse.json({ ok: false, error: "tenants_unavailable" }, { status: 503 });
  if (archived) return NextResponse.json({ ok: false, error: "tenant_archived", tenant: archived }, { status: 409 });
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

  // Change windows and freezes refuse exactly as the deploy does, before any GitHub call.
  if (!emergencyBypass) {
    const windowGate = changeWindowGate(environment.changeWindowRuleJson, new Date());
    if (!windowGate.ok) return NextResponse.json(windowGate, { status: 409 });
  }

  const token = await resolveTenantScopedToken(organizationId, parsed);
  if (!token.ok) return NextResponse.json({ ok: false, error: token.error }, { status: 409 });
  if (promotedFromExecutionId && !imageTarget && !workflowTarget) return NextResponse.json({ ok: false, error: "branch_policy_promotion_artifact_unverified" }, { status: 409 });
  // Promoting means "the same release that succeeded there": never from a failed or unrelated deployment.
  if (promotedFromExecutionId) {
    const source = await Promise.resolve().then(() => prisma.deploymentExecution.findFirst({ where: { id: promotedFromExecutionId, organizationId: String(session.organizationId) }, select: { status: true, conclusion: true, repositoryFullName: true } })).catch(() => undefined);
    if (source === undefined) return NextResponse.json({ ok: false, error: "deployments_unavailable" }, { status: 503 });
    if (!source) return NextResponse.json({ ok: false, error: "branch_policy_promotion_execution_not_found" }, { status: 409 });
    if (source.status !== "completed" || source.conclusion !== "success") return NextResponse.json({ ok: false, error: "branch_policy_promotion_not_successful" }, { status: 409 });
    if (source.repositoryFullName.toLowerCase() !== repositoryFullName.toLowerCase()) return NextResponse.json({ ok: false, error: "branch_policy_promotion_execution_not_found" }, { status: 409 });
  }
  let artifactDigest: string | null = null;
  let artifactSigned = false;
  let provenance: BuildProvenance | null = null;
  if (imageTarget) {
    const reference = await resolveGitReference({ owner: parsed.owner, repo: parsed.repo, ref: sourceRef, kind: sourceKind, installationToken: token.token });
    if (!reference.ok) return NextResponse.json({ ok: false, error: reference.error }, { status: 409 });
    const digest = await buildOnceDigestFor(organizationId, reference.data.commitSha);
    if (!digest.ok) return NextResponse.json({ ok: false, error: digest.error, commitSha: reference.data.commitSha }, { status: digest.error === "artifact_digest_unavailable" ? 503 : 409 });
    artifactDigest = digest.digest; artifactSigned = digest.signed; provenance = digest.provenance ?? null;
    const workflow = await verifyImageWorkflowAtCommit({ owner: parsed.owner, repo: parsed.repo, commitSha: reference.data.commitSha, installationToken: token.token });
    if (!workflow.ok) return NextResponse.json({ ok: false, error: workflow.error }, { status: workflow.error === "image_workflow_unavailable" ? 503 : 409 });
  } else if (workflowTarget) {
    const reference = await resolveGitReference({ owner: parsed.owner, repo: parsed.repo, ref: sourceRef, kind: sourceKind, installationToken: token.token });
    if (!reference.ok) return NextResponse.json({ ok: false, error: reference.error }, { status: 409 });
    const present = await workflowFileAtCommit({ owner: parsed.owner, repo: parsed.repo, commitSha: reference.data.commitSha, workflowFile: workflowTarget.workflowFile, installationToken: token.token });
    if (present !== "present") return NextResponse.json({ ok: false, error: present === "missing" ? "workflow_file_missing" : "workflow_file_unavailable", workflowFile: workflowTarget.workflowFile }, { status: present === "missing" ? 409 : 503 });
    // GitHub refuses the whole run when the file can't take V19's inputs: say so now, not after Deploy.
    const fit = await deployWorkflowFit({ owner: parsed.owner, repo: parsed.repo, commitSha: reference.data.commitSha, workflowFile: workflowTarget.workflowFile, installationToken: token.token, sent: v19WorkflowInputs({ environmentSlug: environment.slug, commitSha: reference.data.commitSha, variables: workflowVariablesEnabled(environment.tags) }) }).catch(() => "unknown" as const);
    if (fit !== "unknown" && fit.length) return NextResponse.json({ ok: false, error: "workflow_inputs_mismatch", message: workflowFitMessage(fit, workflowTarget.workflowFile), workflowFile: workflowTarget.workflowFile, problems: fit }, { status: 409 });
    const digest = await buildOnceDigestFor(organizationId, reference.data.commitSha);
    if (digest.ok) { artifactDigest = digest.digest; artifactSigned = digest.signed; provenance = digest.provenance ?? null; }
    else if (digest.error !== "artifact_digest_required") return NextResponse.json({ ok: false, error: digest.error, commitSha: reference.data.commitSha }, { status: digest.error === "artifact_digest_unavailable" ? 503 : 409 });
  }

  if (emergencyBypass) {
    const promotion = await checkLegacyEcsPromotionRequirement(prisma as unknown as DeploymentPolicyRepo, {organizationId,environmentId,owner:parsed.owner,repo:parsed.repo,sourceRefs:[sourceRef]});
    if (!promotion.ok) return NextResponse.json({ok:false,error:promotion.error}, {status:409});
  }
  let runnerSteps: string[] | null = null;
  if (runnerTarget) {
    // The same .v19/deploy.json the deploy will run, read at the same commit: a missing or invalid file is said now.
    const reference = await resolveGitReference({ owner: parsed.owner, repo: parsed.repo, ref: sourceRef, kind: sourceKind, installationToken: token.token });
    if (!reference.ok) return NextResponse.json({ ok: false, error: reference.error }, { status: 409 });
    const process = await readDeployProcessAt(token.token, parsed.owner, parsed.repo, reference.data.commitSha);
    if (!process.ok) return NextResponse.json({ ok: false, error: process.error.startsWith("deploy_process_invalid") ? "deploy_process_invalid" : process.error, message: deployProcessMessage(process.error) }, { status: process.error === "deploy_process_unreadable" ? 503 : 409 });
    const mismatch = rolloutPlatformMismatch(process.pipeline.os ?? "linux", runnerTarget.servers);
    if (mismatch) return NextResponse.json({ ok: false, error: "runner_platform_mismatch", message: mismatch }, { status: 409 });
    runnerSteps = process.pipeline.steps.map((step) => step.name);
  }
  if (!imageTarget && !workflowTarget && !runnerTarget) {
    // Default target: V19's ECS deploy workflow must be in the repository at this commit (same check as Deploy).
    const reference = await resolveGitReference({ owner: parsed.owner, repo: parsed.repo, ref: sourceRef, kind: sourceKind, installationToken: token.token });
    if (reference.ok) {
      const present = await workflowFileAtCommit({ owner: parsed.owner, repo: parsed.repo, commitSha: reference.data.commitSha, workflowFile: AWS_ECS_DEPLOY_WORKFLOW_FILENAME, installationToken: token.token });
      if (present === "missing") return NextResponse.json({ ok: false, error: "ecs_workflow_missing", workflowFile: AWS_ECS_DEPLOY_WORKFLOW_FILENAME }, { status: 409 });
    }
  }

  const decision = emergencyBypass
    ? await resolveGitReference({
        owner: parsed.owner,
        repo: parsed.repo,
        ref: sourceRef,
        kind: sourceKind,
        installationToken: token.token,
      }).then((reference) => reference.ok
        ? { ok: true as const, policyId: null, sourceCommitSha: reference.data.commitSha, pullRequestUrl: null }
        : { ok: false as const, error: reference.error })
    : await evaluateDeploymentPolicy(prisma as unknown as DeploymentPolicyRepo, {
      requestedCapability: imageTarget || (workflowTarget && artifactDigest) ? "ecs_image_deploy" : "legacy_ecs_restart",
        ...(artifactDigest ? { artifactDigest } : {}),
        organizationId,
        environmentId,
        owner: parsed.owner,
        repo: parsed.repo,
        sourceRef,
        sourceKind,
        ...(pullRequestNumber !== undefined ? { pullRequestNumber } : {}),
        ...(promotedFromExecutionId ? { promotedFromExecutionId } : {}),
        ...(environment.tier === "prod" ? { requiredControlSet: "production" as const } : {}),
        installationToken: token.token,
      });
  if (!decision.ok) {
    return NextResponse.json({ ok: false, error: decision.error, policyId: decision.policyId ?? null, ...("message" in decision && decision.message ? { message: decision.message } : {}) }, { status: 409 });
  }

  // What else the deploy will check, reported here so "ready" means the deploy would go ahead.
  // The commit is still returned when blocked, so an approval can be requested for it.
  const blockers: Array<{ error: string; message?: string; requiredApprovals?: number }> = [];
  /** AI coding agents seen in the change, when a separation rule made V19 look. */
  let agentsInChange: string[] = [];
  /** The production guard's rules for this deploy, when the environment has the guard on. */
  let guard: GuardReport | null = null;
  // Same version rule and blocked-release checks the deploy applies, bypass or not.
  const versionRule = decideVersionRule(environment.tags, sourceKind, sourceRef);
  if (!versionRule.ok) blockers.push({ error: versionRule.error, message: versionRule.message });
  if (releaseRequestId === null) blockers.push({ error: "invalid_release_request_id" });
  else if (releaseRequestId) {
    const link = await checkReleaseRequestLink(organizationId, releaseRequestId, repositoryFullName).catch(() => undefined);
    if (!link) blockers.push({ error: "release_requests_unavailable" });
    else if (!link.ok) blockers.push({ error: link.error, message: link.message });
  }
  const block = await blockedReleaseFor(organizationId, repositoryFullName, decision.sourceCommitSha);
  if (block === undefined) blockers.push({ error: "blocked_releases_unavailable" });
  else if (block) blockers.push({ error: "release_blocked", message: blockedReleaseRefusal(decision.sourceCommitSha, block).message });
  // Same "needs a booked slot" rule the deploy applies (slot-gate:on), skipped by the emergency bypass.
  if (!emergencyBypass && slotGateEnabled(environment.tags)) {
    const slots = await slotsNearNow(organizationId, environmentId, new Date());
    if (!slots) blockers.push({ error: "deploy_slots_unavailable" });
    else {
      const slotGate = decideSlotGate({ enabled: true, environmentId, environmentName: environment.name, slots, userId: String(session.userId), now: new Date() });
      if (!slotGate.ok) blockers.push({ error: slotGate.error, message: slotGate.message });
    }
  }
  if (!emergencyBypass) {
    const gates = await commitGates(prisma as unknown as DeploymentCheckGateRepo & RingGateRepo, { organizationId, environmentId, repositoryFullName, commitSha: decision.sourceCommitSha, now: new Date() });
    if (!gates.ok) {
      const message = "message" in gates && typeof gates.message === "string" ? gates.message
        : gates.error === "deployment_checks_blocking" ? describeBlockedChecks(gates.blocked)
        : gates.error === "previous_ring_not_deployed" ? gates.detail : undefined;
      blockers.push({ error: gates.error, ...(message ? { message } : {}) });
    }
    const ticket = await changeTicketGate({ organizationId, changeTicketRule: environment.changeTicketRule, environmentSlug: environment.slug, ticketKey: changeTicket, commitSha: decision.sourceCommitSha, now: new Date(), actorUserId: String(session.userId), environmentId });
    if (!ticket.ok) blockers.push({ error: ticket.error, ...("state" in ticket && ticket.state ? { message: `The ticket is ${ticket.state}.` } : {}) });
    const requiredApprovals = (await deployApprovalsRequired(organizationId, environment, new Date()).catch(() => ({ required: -1 }))).required;
    if (requiredApprovals < 0) blockers.push({ error: "deploy_approvals_unavailable" });
    else if (requiredApprovals > 0) {
      const approval = await findUsableApproval({ organizationId, environmentId, repositoryFullName, commitSha: decision.sourceCommitSha, now: new Date(), deployerUserId: String(session.userId), requiredApprovals }).catch(() => null);
      if (!approval) blockers.push({ error: "deploy_approval_required", requiredApprovals, message: await approvalRequestStatus({ organizationId, environmentId, repositoryFullName, commitSha: decision.sourceCommitSha, deployerUserId: String(session.userId), requiredApprovals, now: new Date() }).catch(() => undefined) });
    }
    // Same separation-of-duties rules as the deploy (independent approver; AI agent changes).
    const separationRules = { independentApprover: "requireIndependentApprover" in decision && decision.requireIndependentApprover === true, agentChanges: "requireHumanReviewForAgentChanges" in decision && decision.requireHumanReviewForAgentChanges === true };
    if (requiredApprovals >= 0 && (separationRules.independentApprover || separationRules.agentChanges)) {
      const approval = requiredApprovals > 0 ? await findUsableApproval({ organizationId, environmentId, repositoryFullName, commitSha: decision.sourceCommitSha, now: new Date(), deployerUserId: String(session.userId), requiredApprovals }).catch(() => null) : null;
      if (requiredApprovals === 0 || approval) {
        const separation = await checkSeparation({ organizationId, environmentId, owner: parsed.owner, repo: parsed.repo, commitSha: decision.sourceCommitSha, rules: separationRules, approverUserIds: approval?.approverUserIds ?? [], requiredApprovals, installationToken: token.token });
        agentsInChange = separation.agents?.map((a) => a.vendor) ?? [];
        if (!separation.ok) blockers.push({ error: separation.error, message: separation.message });
      } else {
        // Still waiting for an approval: say up front when an AI agent's work means it must come from someone else.
        const pending = await separationRequiredBeforeApproval({ organizationId, environmentId, owner: parsed.owner, repo: parsed.repo, commitSha: decision.sourceCommitSha, rules: separationRules, installationToken: token.token });
        agentsInChange = pending.agents.map((a) => a.vendor);
        if (pending.needed === null) blockers.push({ error: "change_writers_unverifiable", message: "V19 couldn't read the whole change from GitHub to check who worked on it (it reads up to 250 commits)." });
        else if (pending.needed) {
          const waiting = blockers.find((b) => b.error === "deploy_approval_required");
          const note = pending.agents.length ? `An AI coding agent worked on this change (${describeAgents(pending.agents)}), so the approval must come from someone who didn't write, commit or open it.` : "The approval must come from someone who didn't write, commit or open the change.";
          if (waiting) waiting.message = waiting.message ? `${waiting.message} ${note}` : note;
        }
      }
    }
    // Same certificate gate the deploy applies (cert-gate:on), so readiness doesn't promise a deploy
    // that will be refused after an approval was spent on it.
    if (certGateEnabled(environment.tags)) {
      const certs = await prisma.certificate.findMany({ where: { organizationId, environment: environment.slug, archivedAt: null }, select: { name: true, notAfter: true } }).catch(() => undefined);
      if (certs === undefined) blockers.push({ error: "certificates_unavailable" });
      else {
        const certGate = decideCertificateGate(environment.slug, certs, new Date());
        if (!certGate.ok) blockers.push({ error: certGate.error, message: certGate.message });
      }
    }
    if (environment.tier === "prod") {
      const stability = await readStabilityWarning(prisma as unknown as StabilityRepo, organizationId, new Date()).catch(() => null);
      if (stability?.level === "elevated") blockers.push({ error: "stability_reason_required", message: stability.message });
    }
    if (environment.tier === "prod") {
      const budget = await readErrorBudget(organizationId, environment, new Date());
      if (budget === undefined) blockers.push({ error: "slo_storage_unavailable" });
      else if (budget && budget.policy.gate && budget.evaluation.verdict === "exhausted") blockers.push({ error: "error_budget_exhausted", message: `${budget.evaluation.exhausted.join(", ")} spent the whole error budget for the last ${budget.policy.windowDays} days.` });
    }
    // Production guard: the same rules the deploy applies. A fire alone asks for a fix-forward reason at deploy time.
    if (environment.tier === "prod" && guardPolicyFor(environment.tags, environment.tier)) {
      guard = await guardReport(environment, { repositoryFullName, commitSha: decision.sourceCommitSha }).catch(() => null);
      const verdict = guardGateDecision(guard, "");
      if (!verdict.ok) blockers.push({ error: verdict.error, message: verdict.message });
    }
  }

  const ticketRule = parseChangeTicketRule(environment.changeTicketRule);
  let bypassAgreed: { soleAdmin: boolean; expiresAt?: string | null } | null = null;
  if (emergencyBypass) {
    const agreement = await bypassAgreement({ organizationId, environmentId, repositoryFullName, commitSha: decision.sourceCommitSha, deployerUserId: String(session.userId), now: new Date() }).catch(() => null);
    if (!agreement) blockers.push({ error: "deploy_approvals_unavailable" });
    else if (!agreement.ok) blockers.push({ error: agreement.error });
    else bypassAgreed = agreement.soleAdmin ? { soleAdmin: true } : { soleAdmin: false, expiresAt: agreement.expiresAt ?? null };
  }

  // Advisory: what changes in the software bill of materials versus the image running now.
  const sbomChange = (imageTarget || workflowTarget) && artifactDigest ? await readSbomChange({ organizationId, environmentId, repositoryFullName: repositoryFullName.toLowerCase(), candidateDigest: artifactDigest }) : null;

  // Advisory evidence only; it never changes readiness.
  const databaseChanges = await readDatabaseChangeEvidence(prisma as unknown as LastDeploymentRepo, { organizationId, environmentId, owner: parsed.owner, repo: parsed.repo, commitSha: decision.sourceCommitSha, installationToken: token.token });

  // Advisory unless the environment enforces it (then it is already counted in the approvals above).
  const assessed = await assessDeployRisk(organizationId, environment, new Date()).catch(() => null);
  const risk = assessed?.complete ? assessed.risk : null;

  return NextResponse.json({
    ok: true,
    data: {
      ...(risk ? { risk: { level: risk.level, reasons: risk.reasons } } : {}),
      ready: blockers.filter((b) => b.error !== "stability_reason_required" && b.error !== "guard_fix_reason_required").length === 0,
      ...(guard ? { guard } : {}),
      blockers,
      ...(bypassAgreed ? { bypassAgreed } : {}),
      databaseChanges,
      deployMode: imageTarget ? "image" : workflowTarget ? "workflow" : runnerTarget ? "runner" : "restart",
      ...(runnerTarget && runnerSteps ? { runner: { server: runnerTarget.serverName, steps: runnerSteps, ...(runnerTarget.servers.length > 1 ? { servers: runnerTarget.servers.map((server) => server.name), rollout: runnerTarget.rolloutLabel } : {}) } } : {}),
      ...(ticketRule && ticketRule !== "unreadable" ? { changeTicketRequired: ticketRule.provider } : {}),
      ...(workflowTarget ? { workflowFile: workflowTarget.workflowFile } : {}),
      ...(sbomChange ? { sbomChange } : {}),
      ...(agentsInChange.length ? { agentsInChange } : {}),
      ...(artifactDigest ? { artifactDigest } : {}),
      // Where the build came from, from its verified Sigstore attestation (advisory; the signer check already enforced it).
      ...(provenance ? { provenance } : {}),
      evidence: imageTarget ? deploymentEvidence("image_deploy", artifactDigest, artifactSigned) : workflowTarget ? deploymentEvidence("workflow_deploy", artifactDigest, artifactSigned) : runnerTarget ? deploymentEvidence("runner_deploy") : deploymentEvidence("service_restart"),
      policyId: decision.policyId,
      sourceCommitSha: decision.sourceCommitSha,
      pullRequestUrl: decision.pullRequestUrl,
      governanceMode: emergencyBypass ? "emergency_bypass" : "policy_enforced",
    },
  });
}
