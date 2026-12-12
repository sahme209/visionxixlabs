import { commitFileCountOk } from "@/lib/connectors/github/fileDeletes";
import {assertNoGovernanceEnrollmentForMutation,type GovernanceEnrollmentMetadataRepo} from '@/lib/governance/intelligence/enrollmentMetadata';
import { deploymentEvidence } from "@/lib/releaseops/deploymentEvidence";
/**
 * Executes an approved AgentActionProposal. This is the only place the
 * agent runtime ever calls a write function — and only after a human
 * has explicitly approved, via POST /api/desktop/agent/actions/[id]/approve.
 * Reuses the exact same githubWriteClient / dispatchWorkflow functions
 * the dedicated desktop routes (app/api/desktop/github/**,
 * app/api/desktop/environments/deploy) already call — no new execution
 * logic, just a second, agent-originated caller of the same audited path.
 */

import "server-only";
import { captureRestartTarget, matchesRestartTarget } from "./restartTargetReview";
import { isSensitiveRepositoryEvidencePath } from "./repositoryEvidencePolicy";

import { resolveTenantScopedToken, parseRepositoryFullName } from "@/lib/connectors/github/resolveTenantScopedToken";
import { createBranch, commitFile, commitFiles, createPullRequest, dispatchWorkflow, getRepositoryDefaultBranch } from "@/lib/connectors/github/githubWriteClient";
import { AWS_ECS_DEPLOY_WORKFLOW_FILENAME } from "@/lib/releaseops/awsEcsDeployWorkflowTemplate";
import { isDefiniteWorkflowDispatchRejection } from "@/lib/connectors/github/workflowDispatchOutcome";
import { buildEnvironmentCreateResponse, type EnvironmentCreateRepo } from "@/lib/releaseops/environmentCreateResponder";
import { buildDeploymentTargetUpsertResponse, type DeploymentTargetRepo } from "@/lib/releaseops/deploymentTargetResponder";
import { buildIdentityProviderCreateResponse, type IdentityProviderRepo } from "@/lib/identity/identityProviderResponder";
import { githubFileReviewFromArgs, githubFilesReviewFromArgs } from "@/lib/axiom/agentRuntime/proposalReview";
import { serializeDeploymentExecution, type DeploymentExecutionRepo } from "@/lib/releaseops/deploymentExecutionResponder";
import { evaluateDeploymentPolicy, type DeploymentPolicyRepo } from "@/lib/releaseops/deploymentPolicyGuard";
import {
  releaseDeploymentDispatch,
  reserveDeploymentDispatch,
  settleDeploymentDispatch,
  type DeploymentReservationRepo,
} from "@/lib/billing/deploymentDispatchReservation";

export interface ActionExecutionRepo extends GovernanceEnrollmentMetadataRepo {
  $transaction?: DeploymentReservationRepo["$transaction"];
  tenantBillingPlan?: DeploymentReservationRepo["tenantBillingPlan"];
  deploymentExecution?: DeploymentExecutionRepo["deploymentExecution"] & DeploymentReservationRepo["deploymentExecution"];
  environment: {
    findUnique(args: { where: { id: string } }): Promise<{ id: string; organizationId: string; tier: string } | null>;
  };
  deploymentTarget: {
    findUnique(args: { where: { environmentId: string } }): Promise<{ id?: string; provider?: string; updatedAt?: Date; organizationId: string; roleArn: string; region: string; ecsCluster: string; ecsService: string } | null>;
  };
  repository: DeploymentPolicyRepo["repository"];
  branchEnvironmentPolicy: DeploymentPolicyRepo["branchEnvironmentPolicy"];
}

export type ActionExecutionResult = { ok: true; result: unknown } | { ok: false; error: string };

export async function executeApprovedAction(
  repo: ActionExecutionRepo,
  organizationId: string,
  toolName: string,
  args: Record<string, unknown>,
  actorUserId = "agent-approver",
  operationId?: string,
): Promise<ActionExecutionResult> {
  const governanceSignal=AbortSignal.timeout(15000);
  const beforeWrite=()=>assertNoGovernanceEnrollmentForMutation(repo,organizationId,governanceSignal);
  const supportedWrites=['create_github_branch','commit_github_file','commit_github_files','open_github_pull_request','trigger_aws_deploy','create_environment','configure_deployment_target','connect_identity_provider'];
  if(supportedWrites.includes(toolName))try{await beforeWrite()}catch{return{ok:false,error:'governance_execution_coverage_unavailable'}}
  const repositoryFullName = typeof args.repositoryFullName === "string" ? args.repositoryFullName : "";
  const parsed = parseRepositoryFullName(repositoryFullName);

  if (toolName === "create_github_branch") {
    if (!parsed) return { ok: false, error: "invalid_repository_full_name" };
    const baseBranch = typeof args.baseBranch === "string" ? args.baseBranch : "";
    const newBranchName = typeof args.newBranchName === "string" ? args.newBranchName : "";
    if (!baseBranch || !newBranchName) return { ok: false, error: "invalid_payload" };
    const token = await resolveTenantScopedToken(organizationId, parsed);
    if (!token.ok) return { ok: false, error: token.error };
    const result = await createBranch({ owner: parsed.owner, repo: parsed.repo, baseBranch, newBranchName, beforeWrite, installationToken: token.token });
    return result.ok ? { ok: true, result: result.data } : { ok: false, error: result.error };
  }

  if (toolName === "commit_github_file") {
    if (!parsed) return { ok: false, error: "invalid_repository_full_name" };
    const branch = typeof args.branch === "string" ? args.branch : "";
    const path = typeof args.path === "string" ? args.path : "";
    const content = typeof args.content === "string" ? args.content : "";
    const message = typeof args.message === "string" ? args.message : "";
    const review = githubFileReviewFromArgs(args);
    if (!branch || !path || !content || !message) return { ok: false, error: "invalid_payload" };
    if (isSensitiveRepositoryEvidencePath(path)) return { ok: false, error: "sensitive_repository_file" };
    if (!review) return { ok: false, error: "file_review_required" };
    const token = await resolveTenantScopedToken(organizationId, parsed);
    if (!token.ok) return { ok: false, error: token.error };
    const defaultBranch = await getRepositoryDefaultBranch({ owner: parsed.owner, repo: parsed.repo, installationToken: token.token });
    if (!defaultBranch.ok) return { ok: false, error: defaultBranch.error };
    if (branch === defaultBranch.data) return { ok: false, error: "github_pull_request_cycle_required" };
    const result = await commitFile({
      owner: parsed.owner, repo: parsed.repo, branch, path, content, message,
      beforeWrite, installationToken: token.token,
      expectedSha: review.baseSha,
    });
    return result.ok ? { ok: true, result: result.data } : { ok: false, error: result.error };
  }

  if (toolName === "commit_github_files") {
    if (!parsed) return { ok: false, error: "invalid_repository_full_name" };
    const branch = typeof args.branch === "string" ? args.branch : "";
    const message = typeof args.message === "string" ? args.message : "";
    const proposed = Array.isArray(args.files) ? args.files : [];
    const review = githubFilesReviewFromArgs(args);
    if (!branch || !message || !commitFileCountOk(proposed) || !review || review.files.length !== proposed.length) return { ok: false, error: "invalid_payload" };
    const files = proposed.flatMap((value, index) => {
      if (typeof value !== "object" || value === null) return [];
      const file = value as Record<string, unknown>;
      const reviewed = review.files[index];
      if (!reviewed || typeof file.path !== "string" || file.path !== reviewed.path || typeof file.content !== "string") return [];
      if (file.delete !== undefined && (file.delete !== true || file.content !== "" || reviewed.baseSha === null)) return [];
      return [{ path: file.path, content: file.content, expectedSha: reviewed.baseSha, ...(file.delete === true ? { delete: true } : {}) }];
    });
    if (files.length !== proposed.length) return { ok: false, error: "invalid_payload" };
    if (files.some((file) => isSensitiveRepositoryEvidencePath(file.path))) return { ok: false, error: "sensitive_repository_file" };
    const token = await resolveTenantScopedToken(organizationId, parsed);
    if (!token.ok) return { ok: false, error: token.error };
    const defaultBranch = await getRepositoryDefaultBranch({ owner: parsed.owner, repo: parsed.repo, installationToken: token.token });
    if (!defaultBranch.ok) return { ok: false, error: defaultBranch.error };
    if (branch === defaultBranch.data) return { ok: false, error: "github_pull_request_cycle_required" };
    const result = await commitFiles({ owner: parsed.owner, repo: parsed.repo, branch, files, message, beforeWrite, installationToken: token.token });
    return result.ok ? { ok: true, result: result.data } : { ok: false, error: result.error };
  }

  if (toolName === "open_github_pull_request") {
    if (!parsed) return { ok: false, error: "invalid_repository_full_name" };
    const head = typeof args.head === "string" ? args.head : "";
    const base = typeof args.base === "string" ? args.base : "";
    const title = typeof args.title === "string" ? args.title : "";
    const body = typeof args.body === "string" ? args.body : undefined;
    if (!head || !base || !title) return { ok: false, error: "invalid_payload" };
    const token = await resolveTenantScopedToken(organizationId, parsed);
    if (!token.ok) return { ok: false, error: token.error };
    const result = await createPullRequest({ owner: parsed.owner, repo: parsed.repo, head, base, title, body, beforeWrite, installationToken: token.token });
    return result.ok ? { ok: true, result: result.data } : { ok: false, error: result.error };
  }

  if (toolName === "trigger_aws_deploy") {
    if (!parsed) return { ok: false, error: "invalid_repository_full_name" };
    const environmentId = typeof args.environmentId === "string" ? args.environmentId : "";
    const sourceRef = typeof args.sourceRef === "string" ? args.sourceRef.trim() : "main";
    const sourceKind = args.sourceKind === undefined || args.sourceKind === "branch"
      ? "branch"
      : args.sourceKind === "tag" ? "tag" : null;
    const pullRequestNumber = typeof args.pullRequestNumber === "number" ? args.pullRequestNumber : undefined;
    const promotedFromExecutionId = typeof args.promotedFromExecutionId === "string" ? args.promotedFromExecutionId.trim() || undefined : undefined;
    if (!environmentId || !sourceKind
      || (args.pullRequestNumber !== undefined && (!Number.isInteger(pullRequestNumber) || (pullRequestNumber ?? 0) <= 0))) {
      return { ok: false, error: "invalid_payload" };
    }
    const environment = await repo.environment.findUnique({ where: { id: environmentId } });
    if (!environment || environment.organizationId !== organizationId) return { ok: false, error: "environment_not_found" };
    const target = await repo.deploymentTarget.findUnique({ where: { environmentId } });
    if (!target || target.organizationId !== organizationId) return { ok: false, error: "deployment_target_not_configured" };
    let reviewedTarget;
    try { reviewedTarget = await captureRestartTarget(repo, organizationId, environmentId); }
    catch { return { ok: false, error: "deployment_target_review_unavailable" }; }
    if (!reviewedTarget || !matchesRestartTarget(args._review, reviewedTarget)) return { ok: false, error: "deployment_target_review_stale" };
    const token = await resolveTenantScopedToken(organizationId, parsed);
    if (!token.ok) return { ok: false, error: token.error };
    const policyRepo: DeploymentPolicyRepo = {
      repository: repo.repository,
      branchEnvironmentPolicy: repo.branchEnvironmentPolicy,
      // Promotion is fail-closed: if execution storage isn't wired in for
      // this call site, any promotion-required policy denies rather than
      // silently skipping the check.
      deploymentExecution: { findFirst: repo.deploymentExecution?.findFirst ?? (async () => null) },
    };
    const policy = await evaluateDeploymentPolicy(policyRepo, {
      requestedCapability: "legacy_ecs_restart",
      organizationId,
      environmentId,
      owner: parsed.owner,
      repo: parsed.repo,
      sourceRef,
      sourceKind,
      ...(pullRequestNumber !== undefined ? { pullRequestNumber } : {}),
      ...(promotedFromExecutionId ? { promotedFromExecutionId } : {}),
      ...(reviewedTarget.environmentTier === "prod" ? { requiredControlSet: "production" as const } : {}),
      installationToken: token.token,
    });
    if (!policy.ok) return { ok: false, error: policy.error };
    if (!operationId) return { ok: false, error: "deployment_idempotency_key_required" };
    const reservationRepo = repo as unknown as DeploymentReservationRepo;
    const reservation = await reserveDeploymentDispatch(reservationRepo, {
      organizationId,
      idempotencyKey: operationId,
      environmentId,
      repositoryFullName,
      sourceRef,
      sourceKind,
      sourceCommitSha: policy.sourceCommitSha,
      branchPolicyId: policy.policyId,
      promotedFromExecutionId: promotedFromExecutionId ?? null,
      pullRequestUrl: policy.pullRequestUrl,
      source: "agent",
      triggeredByUserId: actorUserId,
    });
    if (!reservation.ok) return { ok: false, error: reservation.error };
    if (reservation.reused) {
      return {
        ok: true,
        result: {
          dispatched: true,
          evidence: deploymentEvidence("service_restart"),
          execution: serializeDeploymentExecution(reservation.reservation),
          trackingAvailable: Boolean(reservation.reservation.workflowRunId),
          policyId: reservation.reservation.branchPolicyId,
          sourceRef: reservation.reservation.sourceRef,
          sourceKind: reservation.reservation.sourceKind,
          replayed: true,
        },
      };
    }
    // Policy and reservation involve IO. Re-read configuration before dispatch;
    // a reconfigured target requires a fresh, separately reviewed proposal.
    let latestTarget;
    try { latestTarget = await captureRestartTarget(repo, organizationId, environmentId); }
    catch {
      await releaseDeploymentDispatch(reservationRepo, organizationId, reservation.reservation.id);
      return { ok: false, error: "deployment_target_review_unavailable" };
    }
    if (!latestTarget || !matchesRestartTarget(args._review, latestTarget)) {
      await releaseDeploymentDispatch(reservationRepo, organizationId, reservation.reservation.id);
      return { ok: false, error: "deployment_target_review_stale" };
    }
    const result = await dispatchWorkflow({
      owner: parsed.owner, repo: parsed.repo, workflowFile: AWS_ECS_DEPLOY_WORKFLOW_FILENAME, ref: sourceRef,
      inputs: { role_arn: reviewedTarget.roleArn, region: reviewedTarget.region, cluster: reviewedTarget.ecsCluster, service: reviewedTarget.ecsService },
      beforeWrite, installationToken: token.token,
    });
    if (!result.ok) {
      if (!isDefiniteWorkflowDispatchRejection(result.error)) return { ok: false, error: "deployment_outcome_unknown" };
      await releaseDeploymentDispatch(reservationRepo, organizationId, reservation.reservation.id);
      return { ok: false, error: result.error };
    }
    let execution = null;
    try {
      const settled = await settleDeploymentDispatch(reservationRepo, organizationId, reservation.reservation.id, {
        workflowRunId: result.data.workflowRunId,
        workflowUrl: result.data.htmlUrl,
      });
      if (settled) {
        execution = serializeDeploymentExecution({
          ...reservation.reservation,
          workflowRunId: result.data.workflowRunId,
          workflowUrl: result.data.htmlUrl,
          status: result.data.workflowRunId ? "queued" : "tracking_unavailable",
          updatedAt: new Date(),
        });
      }
    } catch { /* dispatch already happened; preserve the truthful outcome */ }
    return {
      ok: true,
      result: {
        dispatched: true,
          evidence: deploymentEvidence("service_restart"),
        execution,
        trackingAvailable: Boolean(execution && result.data.workflowRunId),
        policyId: policy.policyId,
        sourceRef,
        sourceKind,
      },
    };
  }

  if (toolName === "create_environment") {
    try{await beforeWrite()}catch{return{ok:false,error:'governance_execution_coverage_unavailable'}}
    const result = await buildEnvironmentCreateResponse(repo as unknown as EnvironmentCreateRepo, {
      organizationId,
      slug: typeof args.slug === "string" ? args.slug : "",
      name: typeof args.name === "string" ? args.name : "",
      tier: typeof args.tier === "string" ? args.tier : "",
    });
    return result.body.ok ? { ok: true, result: result.body.data } : { ok: false, error: result.body.error };
  }

  if (toolName === "configure_deployment_target") {
    try{await beforeWrite()}catch{return{ok:false,error:'governance_execution_coverage_unavailable'}}
    const result = await buildDeploymentTargetUpsertResponse(repo as unknown as DeploymentTargetRepo, {
      organizationId,
      environmentId: typeof args.environmentId === "string" ? args.environmentId : "",
      roleArn: typeof args.roleArn === "string" ? args.roleArn : "",
      region: typeof args.region === "string" ? args.region : "",
      ecsCluster: typeof args.ecsCluster === "string" ? args.ecsCluster : "",
      ecsService: typeof args.ecsService === "string" ? args.ecsService : "",
    });
    return result.body.ok ? { ok: true, result: result.body.data } : { ok: false, error: result.body.error };
  }

  if (toolName === "connect_identity_provider") {
    try{await beforeWrite()}catch{return{ok:false,error:'governance_execution_coverage_unavailable'}}
    const result = await buildIdentityProviderCreateResponse(repo as unknown as IdentityProviderRepo, {
      organizationId,
      actorUserId,
      protocol: typeof args.protocol === "string" ? args.protocol : "",
      issuerOrEntityId: typeof args.issuerOrEntityId === "string" ? args.issuerOrEntityId : "",
      metadataDocument: typeof args.metadataDocument === "string" ? args.metadataDocument : "",
      managedDomains: Array.isArray(args.managedDomains) ? args.managedDomains.filter((value): value is string => typeof value === "string") : [],
      roleMapping: Array.isArray(args.roleMapping) ? args.roleMapping as Array<{ claimKey: string; claimValue: string; role: "owner" | "admin" | "operator" | "security_reviewer" | "finance_viewer" | "read_only" }> : [],
      requireMfaClaim: args.requireMfaClaim === true,
    });
    return result.body.ok ? { ok: true, result: result.body.data } : { ok: false, error: result.body.error };
  }

  return { ok: false, error: `unknown_write_tool: ${toolName}` };
}
